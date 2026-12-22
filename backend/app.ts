import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import { DatabaseSync } from 'node:sqlite';

const PORT = process.env.PORT || 3000;

const app = express();
app.set('trust proxy', 'loopback'); // IP e HTTPS corretti dietro un reverse proxy locale
const server = createServer(app);
const io = new Server(server);

app.use(express.json());

// Directory persistente per database e file caricati
const dataDir = process.platform === 'linux' ? '/var/lib/webchat' : import.meta.dirname;
const uploadsDir = path.join(dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Configurazione Multer per upload immagini e documenti (max 10 MB)
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    cb(null, uniqueName);
  }
});
const upload = multer({ storage, defParamCharset: 'utf8', limits: { fileSize: 10 * 1024 * 1024 } });

// Limiti di spazio
const SPAZIO_MASSIMO = (Number(process.env.SPAZIO_MASSIMO_MB) || 2048) * 1024 * 1024;
const PESO_MASSIMO_VOCALE = 4 * 1024 * 1024; // abbondante per 2 minuti
const GIORNI_VOCALI = 30;

const spazioOccupato = () => fs.readdirSync(uploadsDir)
  .reduce((tot, f) => tot + (fs.statSync(path.join(uploadsDir, f), { throwIfNoEntry: false })?.size ?? 0), 0);

const dbPath = path.join(dataDir, 'chat.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS utenti (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    nickname TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS stanze (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    descrizione TEXT DEFAULT '',
    codice_invito TEXT UNIQUE NOT NULL,
    is_privata INTEGER DEFAULT 0,
    creatore_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS partecipazioni (
    utente_id INTEGER NOT NULL,
    stanza_id INTEGER NOT NULL,
    archiviata INTEGER DEFAULT 0,
    PRIMARY KEY (utente_id, stanza_id),
    FOREIGN KEY (utente_id) REFERENCES utenti(id),
    FOREIGN KEY (stanza_id) REFERENCES stanze(id)
  );

  CREATE TABLE IF NOT EXISTS messaggi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stanza_id INTEGER DEFAULT 1,
    utente_id INTEGER NOT NULL,
    testo TEXT DEFAULT '',
    allegato_url TEXT DEFAULT NULL,
    allegato_nome TEXT DEFAULT NULL,
    allegato_tipo TEXT DEFAULT NULL,
    modificato INTEGER DEFAULT 0,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (stanza_id) REFERENCES stanze(id),
    FOREIGN KEY (utente_id) REFERENCES utenti(id)
  );

  CREATE TABLE IF NOT EXISTS preferiti (
    utente_id INTEGER NOT NULL,
    messaggio_id INTEGER NOT NULL,
    PRIMARY KEY (utente_id, messaggio_id),
    FOREIGN KEY (utente_id) REFERENCES utenti(id),
    FOREIGN KEY (messaggio_id) REFERENCES messaggi(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sessioni (
    token_hash TEXT PRIMARY KEY,
    utente_id INTEGER NOT NULL,
    scadenza INTEGER NOT NULL,
    FOREIGN KEY (utente_id) REFERENCES utenti(id) ON DELETE CASCADE
  );
`);

function aggiungiColonnaSeManca(tabella: string, colonna: string, definizione: string) {
  const colonne = db.prepare(`PRAGMA table_info(${tabella})`).all() as { name: string }[];
  if (!colonne.some((c) => c.name === colonna)) {
    db.exec(`ALTER TABLE ${tabella} ADD COLUMN ${colonna} ${definizione}`);
  }
}
aggiungiColonnaSeManca('messaggi', 'modificato', 'INTEGER DEFAULT 0');
aggiungiColonnaSeManca('messaggi', 'stanza_id', 'INTEGER DEFAULT 1');
aggiungiColonnaSeManca('messaggi', 'allegato_url', 'TEXT DEFAULT NULL');
aggiungiColonnaSeManca('messaggi', 'allegato_nome', 'TEXT DEFAULT NULL');
aggiungiColonnaSeManca('messaggi', 'allegato_tipo', 'TEXT DEFAULT NULL');

db.exec(`
  INSERT OR IGNORE INTO stanze (id, nome, descrizione, codice_invito, is_privata)
  VALUES (1, 'generale', 'Stanza principale della chat', 'GEN001', 0);
`);

// I vocali scadono: si cancella il file, resta il messaggio con la dicitura "scaduto"
function eliminaVocaliScaduti() {
  const scaduti = db.prepare(`
    SELECT id, allegato_url FROM messaggi
    WHERE allegato_tipo = 'audio' AND timestamp < datetime('now', ?)
  `).all(`-${GIORNI_VOCALI} days`) as { id: number; allegato_url: string }[];
  for (const v of scaduti) {
    fs.rmSync(path.join(uploadsDir, path.basename(v.allegato_url)), { force: true });
    db.prepare("UPDATE messaggi SET allegato_url = NULL, allegato_tipo = 'scaduto' WHERE id = ?").run(v.id);
  }
}
eliminaVocaliScaduti();
setInterval(eliminaVocaliScaduti, 60 * 60 * 1000);

// Password con scrypt e salt casuale, formato: scrypt$salt$hash
function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')): string {
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function verificaPassword(password: string, salvata: string): boolean {
  const [tipo, salt] = salvata.split('$');
  // Il formato senza prefisso è il vecchio SHA-256, convertito al primo login
  const calcolata = tipo === 'scrypt'
    ? hashPassword(password, salt)
    : crypto.createHash('sha256').update(password).digest('hex');
  return calcolata.length === salvata.length
    && crypto.timingSafeEqual(Buffer.from(calcolata), Buffer.from(salvata));
}

// Limite ai tentativi di login falliti: 10 ogni 15 minuti per indirizzo e username
const tentativi = new Map<string, { n: number; scadenza: number }>();

function generaCodiceInvito(): string {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

// ==========================================
// AUTENTICAZIONE
// ==========================================

const DURATA_SESSIONE = 7 * 24 * 60 * 60 * 1000; // 7 giorni
type Utente = { id: number; username: string; nickname: string };

// Nel database salviamo solo l'hash del token
const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function creaSessione(utenteId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessioni WHERE scadenza < ?').run(Date.now());
  db.prepare('INSERT INTO sessioni (token_hash, utente_id, scadenza) VALUES (?, ?, ?)')
    .run(hashToken(token), utenteId, Date.now() + DURATA_SESSIONE);
  return token;
}

function inviaSessione(req: Request, res: Response, utenteId: number): string {
  const token = creaSessione(utenteId);
  impostaCookie(req, res, token);
  return token;
}

function utenteDaToken(token: unknown): Utente | undefined {
  if (typeof token !== 'string' || !token) return undefined;
  return db.prepare(`
    SELECT u.id, u.username, u.nickname FROM sessioni s
    JOIN utenti u ON u.id = s.utente_id
    WHERE s.token_hash = ? AND s.scadenza > ?
  `).get(hashToken(token), Date.now()) as Utente | undefined;
}

const tokenDaRichiesta = (req: Request) => req.headers.authorization?.replace(/^Bearer /, '');

function richiediLogin(req: Request, res: Response, next: NextFunction) {
  const utente = utenteDaToken(tokenDaRichiesta(req));
  if (!utente) {
    res.status(401).json({ error: 'Accesso richiesto' });
    return;
  }
  res.locals.utente = utente;
  impostaCookie(req, res, tokenDaRichiesta(req)!);
  next();
}

// Il cookie serve solo per gli allegati: <img> e link non inviano l'header Authorization
const opzioniCookie = (req: Request) =>
  ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/uploads' }) as const;

function impostaCookie(req: Request, res: Response, token: string) {
  res.cookie('sessione', token, { ...opzioniCookie(req), maxAge: DURATA_SESSIONE });
}

// Stanze pubbliche: tutti gli utenti loggati. Stanze private: solo i membri.
function puoAccedere(utenteId: number, stanzaId: number): boolean {
  return !!db.prepare(`
    SELECT 1 FROM stanze s
    WHERE s.id = ? AND (s.is_privata = 0 OR EXISTS (
      SELECT 1 FROM partecipazioni p WHERE p.stanza_id = s.id AND p.utente_id = ?))
  `).get(stanzaId, utenteId);
}

// Restituisce il messaggio solo se l'utente può vedere la sua stanza
function messaggioAccessibile(utenteId: number, messaggioId: number) {
  const m = db.prepare('SELECT stanza_id, utente_id FROM messaggi WHERE id = ?')
    .get(messaggioId) as { stanza_id: number; utente_id: number } | undefined;
  return m && puoAccedere(utenteId, m.stanza_id) ? m : undefined;
}

app.post('/api/register', (req: Request, res: Response) => {
  const { username, password, nickname } = req.body ?? {};
  if (![username, password, nickname].every((v) => typeof v === 'string' && v.trim())) {
    res.status(400).json({ error: 'Tutti i campi sono obbligatori' });
    return;
  }

  try {
    const result = db.prepare('INSERT INTO utenti (username, password, nickname) VALUES (?, ?, ?)')
      .run(username.trim(), hashPassword(password), nickname.trim());
    const utenteId = Number(result.lastInsertRowid);

    db.prepare('INSERT OR IGNORE INTO partecipazioni (utente_id, stanza_id) VALUES (?, 1)').run(utenteId);

    res.status(201).json({
      id: utenteId,
      username: username.trim(),
      nickname: nickname.trim(),
      token: inviaSessione(req, res, utenteId)
    });
  } catch (err: any) {
    if (err.message?.includes('UNIQUE')) {
      res.status(409).json({ error: 'Username già registrato' });
    } else {
      res.status(500).json({ error: 'Errore durante la registrazione' });
    }
  }
});

app.post('/api/login', (req: Request, res: Response) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    res.status(400).json({ error: 'Inserisci username e password' });
    return;
  }

  const chiave = `${req.ip}|${username.trim()}`;
  let t = tentativi.get(chiave);
  if (!t || t.scadenza < Date.now()) t = { n: 0, scadenza: Date.now() + 15 * 60 * 1000 };
  if (t.n >= 10) {
    res.status(429).json({ error: 'Troppi tentativi, riprova tra qualche minuto' });
    return;
  }

  const riga = db.prepare('SELECT id, username, nickname, password FROM utenti WHERE username = ?')
    .get(username.trim()) as (Utente & { password: string }) | undefined;

  if (!riga || !verificaPassword(password, riga.password)) {
    tentativi.set(chiave, { ...t, n: t.n + 1 });
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }

  tentativi.delete(chiave);
  if (!riga.password.startsWith('scrypt$')) {
    db.prepare('UPDATE utenti SET password = ? WHERE id = ?').run(hashPassword(password), riga.id);
  }
  const utente: Utente = { id: riga.id, username: riga.username, nickname: riga.nickname };

  db.prepare('INSERT OR IGNORE INTO partecipazioni (utente_id, stanza_id) VALUES (?, 1)').run(utente.id);
  res.json({ ...utente, token: inviaSessione(req, res, utente.id) });
});

// Allegati: solo per chi può vedere la stanza del messaggio
app.get('/uploads/:file', (req: Request, res: Response) => {
  const token = req.headers.cookie?.match(/(?:^|;\s*)sessione=([a-f0-9]+)/)?.[1];
  const utente = utenteDaToken(token);
  const msg = db.prepare('SELECT stanza_id, allegato_nome, allegato_tipo FROM messaggi WHERE allegato_url = ?')
    .get(`/uploads/${req.params.file}`) as { stanza_id: number; allegato_nome: string; allegato_tipo: string } | undefined;
  if (!utente || !msg || !puoAccedere(utente.id, msg.stanza_id)) {
    res.sendStatus(404);
    return;
  }

  const percorso = path.join(uploadsDir, path.basename(String(req.params.file)));
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache' });
  // Solo le immagini raster si aprono nel browser, tutto il resto viene scaricato
  if (msg.allegato_tipo === 'audio') {
    res.type(`audio/${path.extname(percorso).slice(1)}`);
    res.sendFile(percorso);
  } else if (/\.(png|jpe?g|gif|webp)$/i.test(percorso)) {
    res.sendFile(percorso);
  } else {
    res.set('Content-Security-Policy', 'sandbox');
    res.download(percorso, msg.allegato_nome);
  }
});

// Da qui in poi tutte le rotte /api richiedono il login
app.use('/api', richiediLogin);

app.post('/api/logout', (req: Request, res: Response) => {
  const hash = hashToken(tokenDaRichiesta(req)!);
  db.prepare('DELETE FROM sessioni WHERE token_hash = ?').run(hash);
  io.in(`sessione-${hash}`).disconnectSockets(true);
  res.clearCookie('sessione', opzioniCookie(req));
  res.json({ success: true });
});

// ==========================================
// STANZE, INVITI E ARCHIVIO
// ==========================================

app.get('/api/stanze', (req: Request, res: Response) => {
  const utenteId: number = res.locals.utente.id;

  const stmt = db.prepare(`
    SELECT s.id, s.nome, s.descrizione, s.codice_invito, s.is_privata,
           COALESCE(p.archiviata, 0) AS archiviata
    FROM stanze s
    LEFT JOIN partecipazioni p ON s.id = p.stanza_id AND p.utente_id = ?
    WHERE p.utente_id IS NOT NULL OR s.is_privata = 0
    ORDER BY s.id ASC
  `);
  res.json(stmt.all(utenteId));
});

app.post('/api/stanze', (req: Request, res: Response) => {
  const { nome, descrizione, is_privata } = req.body ?? {};
  const utente_id: number = res.locals.utente.id;
  if (typeof nome !== 'string' || !nome.trim()) {
    res.status(400).json({ error: 'Nome stanza obbligatorio' });
    return;
  }

  const codice = generaCodiceInvito();
  const info = db.prepare(`
    INSERT INTO stanze (nome, descrizione, codice_invito, is_privata, creatore_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(nome.trim(), (descrizione || '').trim(), codice, is_privata ? 1 : 0, Number(utente_id));
  const stanzaId = Number(info.lastInsertRowid);

  db.prepare('INSERT INTO partecipazioni (utente_id, stanza_id, archiviata) VALUES (?, ?, 0)')
    .run(Number(utente_id), stanzaId);

  const nuovaStanza = db.prepare(`
    SELECT id, nome, descrizione, codice_invito, is_privata, 0 AS archiviata
    FROM stanze WHERE id = ?
  `).get(stanzaId);

  res.status(201).json(nuovaStanza);
});

app.post('/api/stanze/join', (req: Request, res: Response) => {
  const { codice } = req.body ?? {};
  const utente_id: number = res.locals.utente.id;
  if (typeof codice !== 'string' || !codice.trim()) {
    res.status(400).json({ error: 'Codice invito mancante' });
    return;
  }

  const stanza = db.prepare('SELECT * FROM stanze WHERE UPPER(codice_invito) = ?')
    .get(codice.trim().toUpperCase()) as any;

  if (!stanza) {
    res.status(404).json({ error: 'Codice invito non valido' });
    return;
  }

  db.prepare(`
    INSERT INTO partecipazioni (utente_id, stanza_id, archiviata)
    VALUES (?, ?, 0)
    ON CONFLICT(utente_id, stanza_id) DO UPDATE SET archiviata = 0
  `).run(Number(utente_id), stanza.id);

  res.json({
    id: stanza.id,
    nome: stanza.nome,
    descrizione: stanza.descrizione,
    codice_invito: stanza.codice_invito,
    is_privata: stanza.is_privata,
    archiviata: 0
  });
});

app.put('/api/stanze/:id/archivia', (req: Request, res: Response) => {
  const stanzaId = Number(req.params.id);
  const { archiviata } = req.body ?? {};
  const utente_id: number = res.locals.utente.id;
  if (!puoAccedere(utente_id, stanzaId)) {
    res.status(403).json({ error: 'Non puoi accedere a questa stanza' });
    return;
  }

  db.prepare(`
    INSERT INTO partecipazioni (utente_id, stanza_id, archiviata)
    VALUES (?, ?, ?)
    ON CONFLICT(utente_id, stanza_id) DO UPDATE SET archiviata = excluded.archiviata
  `).run(Number(utente_id), stanzaId, archiviata ? 1 : 0);

  res.json({ stanza_id: stanzaId, archiviata: archiviata ? 1 : 0 });
});

// ==========================================
// MESSAGGI, ALLEGATI E PREFERITI
// ==========================================

app.get('/api/messaggi', (req: Request, res: Response) => {
  const stanzaId = Number(req.query.stanza_id) || 1;
  const utenteId: number = res.locals.utente.id;
  if (!puoAccedere(utenteId, stanzaId)) {
    res.status(403).json({ error: 'Non puoi accedere a questa stanza' });
    return;
  }

  const stmt = db.prepare(`
    SELECT m.id, m.stanza_id, m.utente_id, u.nickname, m.testo,
           m.allegato_url, m.allegato_nome, m.allegato_tipo,
           m.modificato, m.timestamp,
           CASE WHEN p.messaggio_id IS NOT NULL THEN 1 ELSE 0 END AS preferito
    FROM messaggi m
    JOIN utenti u ON m.utente_id = u.id
    LEFT JOIN preferiti p ON m.id = p.messaggio_id AND p.utente_id = ?
    WHERE m.stanza_id = ?
    ORDER BY m.id ASC
  `);
  res.json(stmt.all(utenteId, stanzaId));
});

// Preferiti di tutte le stanze accessibili
app.get('/api/preferiti', (_req: Request, res: Response) => {
  const utenteId: number = res.locals.utente.id;
  const righe = db.prepare(`
    SELECT m.id, m.stanza_id, u.nickname, m.testo, m.allegato_nome, s.nome AS stanza_nome
    FROM preferiti p
    JOIN messaggi m ON m.id = p.messaggio_id
    JOIN utenti u ON u.id = m.utente_id
    JOIN stanze s ON s.id = m.stanza_id
    WHERE p.utente_id = ?
    ORDER BY m.id DESC
  `).all(utenteId) as { stanza_id: number }[];
  res.json(righe.filter((r) => puoAccedere(utenteId, r.stanza_id)));
});

app.post('/api/messaggi', upload.single('allegato'), (req: Request, res: Response) => {
  try {
    const { stanza_id, testo } = req.body ?? {};
    const utente_id: number = res.locals.utente.id;
    const targetStanza = Number(stanza_id) || 1;
    const file = req.file;

    if (!puoAccedere(utente_id, targetStanza)) {
      if (file) fs.unlinkSync(file.path); // non conservare file di richieste rifiutate
      res.status(403).json({ error: 'Non puoi accedere a questa stanza' });
      return;
    }

    const vocale = !!file && req.body.vocale === '1';
    let rifiuto = '';
    if (vocale && (!/^audio\//.test(file!.mimetype) || !/\.(webm|mp4|ogg)$/i.test(file!.filename))) {
      rifiuto = 'Formato del vocale non supportato';
    } else if (vocale && file!.size > PESO_MASSIMO_VOCALE) {
      rifiuto = 'Vocale troppo lungo';
    } else if (file && spazioOccupato() > SPAZIO_MASSIMO) { // il file è già su disco, quindi è contato
      rifiuto = 'Spazio per gli allegati esaurito';
    }
    if (rifiuto) {
      fs.rmSync(file!.path, { force: true });
      res.status(400).json({ error: rifiuto });
      return;
    }

    if (!testo?.trim() && !file) {
      res.status(400).json({ error: 'Inserisci un messaggio o allega un file' });
      return;
    }

    const allegatoUrl = file ? `/uploads/${file.filename}` : null;
    const allegatoNome = vocale ? 'Messaggio vocale' : file ? file.originalname : null;
    const allegatoTipo = vocale ? 'audio' : file ? (/\.(png|jpe?g|gif|webp)$/i.test(file.filename) ? 'image' : 'file') : null;

    const info = db.prepare(`
      INSERT INTO messaggi (stanza_id, utente_id, testo, allegato_url, allegato_nome, allegato_tipo)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(targetStanza, Number(utente_id), (testo || '').trim(), allegatoUrl, allegatoNome, allegatoTipo);

    const nuovoMessaggio = db.prepare(`
      SELECT m.id, m.stanza_id, m.utente_id, u.nickname, m.testo,
             m.allegato_url, m.allegato_nome, m.allegato_tipo,
             m.modificato, m.timestamp, 0 AS preferito
      FROM messaggi m
      JOIN utenti u ON m.utente_id = u.id
      WHERE m.id = ?
    `).get(Number(info.lastInsertRowid));

    io.to(`stanza-${targetStanza}`).emit('messaggio creato', nuovoMessaggio);
    res.status(201).json(nuovoMessaggio);
  } catch (err: any) {
    console.error('Errore POST /api/messaggi:', err);
    res.status(500).json({ error: 'Errore durante l’invio del messaggio' });
  }
});

app.put('/api/messaggi/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { testo } = req.body ?? {};
  if (messaggioAccessibile(res.locals.utente.id, id)?.utente_id !== res.locals.utente.id) {
    res.status(403).json({ error: 'Puoi modificare solo i tuoi messaggi' });
    return;
  }
  if (typeof testo !== 'string' || !testo.trim()) {
    res.status(400).json({ error: 'Il testo non può essere vuoto' });
    return;
  }

  const result = db.prepare('UPDATE messaggi SET testo = ?, modificato = 1 WHERE id = ?')
    .run(testo.trim(), id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const aggiornato = db.prepare(`
    SELECT m.id, m.stanza_id, m.utente_id, u.nickname, m.testo,
           m.allegato_url, m.allegato_nome, m.allegato_tipo,
           m.modificato, m.timestamp
    FROM messaggi m
    JOIN utenti u ON m.utente_id = u.id
    WHERE m.id = ?
  `).get(id) as any;

  io.to(`stanza-${aggiornato.stanza_id}`).emit('messaggio modificato', aggiornato);
  res.json(aggiornato);
});

app.delete('/api/messaggi/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const esistente = db.prepare('SELECT stanza_id, allegato_url FROM messaggi WHERE id = ?').get(id) as { stanza_id: number; allegato_url: string | null } | undefined;
  if (!esistente) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  if (messaggioAccessibile(res.locals.utente.id, id)?.utente_id !== res.locals.utente.id) {
    res.status(403).json({ error: 'Puoi eliminare solo i tuoi messaggi' });
    return;
  }

  db.prepare('DELETE FROM messaggi WHERE id = ?').run(id);
  if (esistente.allegato_url) {
    fs.rmSync(path.join(uploadsDir, path.basename(esistente.allegato_url)), { force: true });
  }
  io.to(`stanza-${esistente.stanza_id}`).emit('messaggio eliminato', id);
  res.json({ success: true, id });
});

app.post('/api/messaggi/:id/preferito', (req: Request, res: Response) => {
  const messaggioId = Number(req.params.id);
  const uid: number = res.locals.utente.id;
  if (!messaggioAccessibile(uid, messaggioId)) {
    res.status(403).json({ error: 'Messaggio non accessibile' });
    return;
  }

  const giaPreferito = db.prepare('SELECT 1 FROM preferiti WHERE utente_id = ? AND messaggio_id = ?')
    .get(uid, messaggioId);

  if (giaPreferito) {
    db.prepare('DELETE FROM preferiti WHERE utente_id = ? AND messaggio_id = ?').run(uid, messaggioId);
    res.json({ messaggio_id: messaggioId, preferito: 0 });
  } else {
    db.prepare('INSERT INTO preferiti (utente_id, messaggio_id) VALUES (?, ?)').run(uid, messaggioId);
    res.json({ messaggio_id: messaggioId, preferito: 1 });
  }
});

// ==========================================
// SOCKET.IO
// ==========================================

const utentiOnline = new Map<string, { nickname: string; stanzaId: number }>();

function aggiornaListaStanza(stanzaId: number) {
  const membri = Array.from(utentiOnline.values())
    .filter((u) => u.stanzaId === stanzaId)
    .map((u) => u.nickname);
  io.to(`stanza-${stanzaId}`).emit('users list', [...new Set(membri)]);
}

io.use((socket, next) => {
  const utente = utenteDaToken(socket.handshake.auth.token);
  if (!utente) return next(new Error('Accesso richiesto'));
  socket.data.utente = utente;
  next();
});

io.on('connection', (socket) => {
  socket.join(`sessione-${hashToken(socket.handshake.auth.token)}`);

  socket.on('join room', (dati: { stanzaId?: number }) => {
    // Ricontrolla la sessione (potrebbe essere scaduta)
    const utente = utenteDaToken(socket.handshake.auth.token);
    if (!utente) return socket.disconnect(true);
    const precedente = utentiOnline.get(socket.id);
    if (precedente) {
      socket.leave(`stanza-${precedente.stanzaId}`);
      aggiornaListaStanza(precedente.stanzaId);
    }

    const targetId = Number(dati?.stanzaId) || 1;
    if (!puoAccedere(utente.id, targetId)) {
      utentiOnline.delete(socket.id);
      return;
    }
    socket.join(`stanza-${targetId}`);
    utentiOnline.set(socket.id, { nickname: utente.nickname, stanzaId: targetId });
    aggiornaListaStanza(targetId);
  });

  socket.on('typing', () => {
    const info = utentiOnline.get(socket.id);
    if (info) {
      socket.to(`stanza-${info.stanzaId}`).emit('typing', info.nickname);
    }
  });

  socket.on('stop typing', () => {
    const info = utentiOnline.get(socket.id);
    if (info) {
      socket.to(`stanza-${info.stanzaId}`).emit('stop typing');
    }
  });

  socket.on('disconnect', () => {
    const info = utentiOnline.get(socket.id);
    if (info) {
      utentiOnline.delete(socket.id);
      aggiornaListaStanza(info.stanzaId);
      socket.to(`stanza-${info.stanzaId}`).emit('stop typing');
    }
  });
});

// Errori di upload e imprevisti: risposta JSON leggibile dal frontend
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);
  if (err.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: 'File troppo grande (massimo 10 MB)' });
    return;
  }
  console.error(err);
  res.status(err.status || 500).json({ error: 'Richiesta non riuscita' });
});

app.use(express.static(path.join(import.meta.dirname, 'public')));
app.use((_req: Request, res: Response) => {
  res.sendFile(path.join(import.meta.dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`Server backend attivo su http://localhost:${PORT}`);
});
