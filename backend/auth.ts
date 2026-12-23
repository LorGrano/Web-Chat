// Password, sessioni e controllo dei permessi
import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export type Utente = { id: number; username: string; nickname: string };

declare global {
  namespace Express {
    interface Locals { utente: Utente }
  }
}

const DURATA_SESSIONE = 7 * 24 * 60 * 60 * 1000; // 7 giorni

// Password con scrypt e salt casuale, formato: scrypt$salt$hash
export function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')): string {
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

export function verificaPassword(password: string, salvata: string): boolean {
  const [tipo, salt] = salvata.split('$');
  // Il formato senza prefisso è il vecchio SHA-256, convertito al primo login
  const calcolata = tipo === 'scrypt'
    ? hashPassword(password, salt)
    : crypto.createHash('sha256').update(password).digest('hex');
  return calcolata.length === salvata.length
    && crypto.timingSafeEqual(Buffer.from(calcolata), Buffer.from(salvata));
}

// Limite: 10 password sbagliate ogni 15 minuti per chiave
const tentativi = new Map<string, { n: number; scadenza: number }>();
export function troppiTentativi(chiave: string): boolean {
  const t = tentativi.get(chiave);
  return !!t && t.scadenza > Date.now() && t.n >= 10;
}
export function registraFallimento(chiave: string) {
  const t = tentativi.get(chiave);
  if (!t || t.scadenza < Date.now()) tentativi.set(chiave, { n: 1, scadenza: Date.now() + 15 * 60 * 1000 });
  else t.n++;
}
export const azzeraTentativi = (chiave: string) => tentativi.delete(chiave);

// Nel database salviamo solo l'hash del token
export const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export const tokenDaRichiesta = (req: Request) => req.headers.authorization?.replace(/^Bearer /, '');

// Il cookie serve solo per gli allegati: <img>, <audio> e link non inviano l'header Authorization
export const opzioniCookie = (req: Request) =>
  ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/uploads' }) as const;

function impostaCookie(req: Request, res: Response, token: string) {
  res.cookie('sessione', token, { ...opzioniCookie(req), maxAge: DURATA_SESSIONE });
}

export function creaSessione(req: Request, res: Response, utenteId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessioni WHERE scadenza < ?').run(Date.now());
  db.prepare('INSERT INTO sessioni (token_hash, utente_id, scadenza) VALUES (?, ?, ?)')
    .run(hashToken(token), utenteId, Date.now() + DURATA_SESSIONE);
  impostaCookie(req, res, token);
  return token;
}

export function utenteDaToken(token: unknown): Utente | undefined {
  if (typeof token !== 'string' || !token) return undefined;
  return db.prepare(`
    SELECT u.id, u.username, u.nickname FROM sessioni s
    JOIN utenti u ON u.id = s.utente_id
    WHERE s.token_hash = ? AND s.scadenza > ?
  `).get(hashToken(token), Date.now()) as unknown as Utente | undefined;
}

export function richiediLogin(req: Request, res: Response, next: NextFunction) {
  const token = tokenDaRichiesta(req);
  const utente = utenteDaToken(token);
  if (!utente) {
    res.status(401).json({ error: 'Accesso richiesto' });
    return;
  }
  res.locals.utente = utente;
  impostaCookie(req, res, token!);
  next();
}

// Stanze pubbliche: tutti gli utenti loggati. Stanze private: solo i membri.
export function puoAccedere(utenteId: number, stanzaId: number): boolean {
  return !!db.prepare(`
    SELECT 1 FROM stanze s
    WHERE s.id = ? AND (s.is_privata = 0 OR EXISTS (
      SELECT 1 FROM partecipazioni p WHERE p.stanza_id = s.id AND p.utente_id = ?))
  `).get(stanzaId, utenteId);
}

// Restituisce il messaggio solo se l'utente può vedere la sua stanza
export function messaggioAccessibile(utenteId: number, messaggioId: number) {
  const m = db.prepare('SELECT stanza_id, utente_id, allegato_url FROM messaggi WHERE id = ?')
    .get(messaggioId) as unknown as { stanza_id: number; utente_id: number; allegato_url: string | null } | undefined;
  return m && puoAccedere(utenteId, m.stanza_id) ? m : undefined;
}
