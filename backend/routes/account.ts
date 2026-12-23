// Registrazione, login, logout e profilo
import { Router } from 'express';
import { db, testoValido } from '../db.ts';
import {
  azzeraTentativi, creaSessione, hashPassword, hashToken, opzioniCookie, registraFallimento,
  richiediLogin, tokenDaRichiesta, troppiTentativi, verificaPassword, type Utente
} from '../auth.ts';
import { aggiornaNickname, io } from '../socket.ts';

export const account = Router();

const passwordValida = (p: unknown): p is string => typeof p === 'string' && p.length >= 8 && p.length <= 200;
const ERRORE_PASSWORD = 'La password deve avere almeno 8 caratteri';

account.post('/register', (req, res) => {
  const username = testoValido(req.body?.username, 40);
  const nickname = testoValido(req.body?.nickname, 30);
  const password: unknown = req.body?.password;
  if (!username || username.length < 3 || !nickname) {
    res.status(400).json({ error: 'Username (3-40 caratteri) e nickname (massimo 30) sono obbligatori' });
    return;
  }
  if (!passwordValida(password)) {
    res.status(400).json({ error: ERRORE_PASSWORD });
    return;
  }
  if (db.prepare('SELECT 1 FROM utenti WHERE username = ?').get(username)) {
    res.status(409).json({ error: 'Username già registrato' });
    return;
  }
  const info = db.prepare('INSERT INTO utenti (username, password, nickname) VALUES (?, ?, ?)')
    .run(username, hashPassword(password), nickname);
  const id = Number(info.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO partecipazioni (utente_id, stanza_id) VALUES (?, 1)').run(id);
  res.status(201).json({ id, username, nickname, token: creaSessione(req, res, id) });
});

account.post('/login', (req, res) => {
  const username = testoValido(req.body?.username, 40);
  const password: unknown = req.body?.password;
  if (!username || typeof password !== 'string' || !password) {
    res.status(400).json({ error: 'Inserisci username e password' });
    return;
  }
  const chiave = `${req.ip}|${username}`;
  if (troppiTentativi(chiave)) {
    res.status(429).json({ error: 'Troppi tentativi, riprova tra qualche minuto' });
    return;
  }
  const riga = db.prepare('SELECT id, username, nickname, password FROM utenti WHERE username = ?')
    .get(username) as unknown as (Utente & { password: string }) | undefined;
  if (!riga || !verificaPassword(password, riga.password)) {
    registraFallimento(chiave);
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }
  azzeraTentativi(chiave);
  if (!riga.password.startsWith('scrypt$')) {
    db.prepare('UPDATE utenti SET password = ? WHERE id = ?').run(hashPassword(password), riga.id);
  }
  db.prepare('INSERT OR IGNORE INTO partecipazioni (utente_id, stanza_id) VALUES (?, 1)').run(riga.id);
  res.json({ id: riga.id, username: riga.username, nickname: riga.nickname, token: creaSessione(req, res, riga.id) });
});

account.post('/logout', richiediLogin, (req, res) => {
  const hash = hashToken(tokenDaRichiesta(req)!);
  db.prepare('DELETE FROM sessioni WHERE token_hash = ?').run(hash);
  io.in(`sessione-${hash}`).disconnectSockets(true);
  res.clearCookie('sessione', opzioniCookie(req));
  res.json({ success: true });
});

account.put('/profilo', richiediLogin, (req, res) => {
  const nickname = testoValido(req.body?.nickname, 30);
  if (!nickname) {
    res.status(400).json({ error: 'Il nickname è obbligatorio (massimo 30 caratteri)' });
    return;
  }
  const { id } = res.locals.utente;
  db.prepare('UPDATE utenti SET nickname = ? WHERE id = ?').run(nickname, id);
  aggiornaNickname(id, nickname);
  res.json({ nickname });
});

account.put('/profilo/password', richiediLogin, (req, res) => {
  const { attuale, nuova } = req.body ?? {};
  const { id } = res.locals.utente;
  const chiave = `password|${id}`;
  if (troppiTentativi(chiave)) {
    res.status(429).json({ error: 'Troppi tentativi, riprova tra qualche minuto' });
    return;
  }
  const riga = db.prepare('SELECT password FROM utenti WHERE id = ?').get(id) as unknown as { password: string };
  if (typeof attuale !== 'string' || !verificaPassword(attuale, riga.password)) {
    registraFallimento(chiave);
    res.status(400).json({ error: 'La password attuale non è corretta' });
    return;
  }
  if (!passwordValida(nuova)) {
    res.status(400).json({ error: ERRORE_PASSWORD });
    return;
  }
  db.prepare('UPDATE utenti SET password = ? WHERE id = ?').run(hashPassword(nuova), id);
  // Chiude le altre sessioni: chi conosceva la vecchia password viene disconnesso
  const corrente = hashToken(tokenDaRichiesta(req)!);
  const altre = db.prepare('SELECT token_hash FROM sessioni WHERE utente_id = ? AND token_hash <> ?')
    .all(id, corrente) as unknown as { token_hash: string }[];
  db.prepare('DELETE FROM sessioni WHERE utente_id = ? AND token_hash <> ?').run(id, corrente);
  altre.forEach((s) => io.in(`sessione-${s.token_hash}`).disconnectSockets(true));
  res.json({ success: true });
});
