// Database: percorsi, tabelle e query condivise
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Directory persistente per database e file caricati
const dataDir = process.platform === 'linux' ? '/var/lib/webchat' : import.meta.dirname;
export const uploadsDir = path.join(dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'chat.db'));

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

// Migrazioni per i database creati con versioni precedenti
function aggiungiColonnaSeManca(colonna: string, definizione: string) {
  const colonne = db.prepare('PRAGMA table_info(messaggi)').all() as unknown as { name: string }[];
  if (!colonne.some((c) => c.name === colonna)) {
    db.exec(`ALTER TABLE messaggi ADD COLUMN ${colonna} ${definizione}`);
  }
}
aggiungiColonnaSeManca('modificato', 'INTEGER DEFAULT 0');
aggiungiColonnaSeManca('stanza_id', 'INTEGER DEFAULT 1');
aggiungiColonnaSeManca('allegato_url', 'TEXT DEFAULT NULL');
aggiungiColonnaSeManca('allegato_nome', 'TEXT DEFAULT NULL');
aggiungiColonnaSeManca('allegato_tipo', 'TEXT DEFAULT NULL');
aggiungiColonnaSeManca('rispondi_a', 'INTEGER DEFAULT NULL');

db.exec(`
  INSERT OR IGNORE INTO stanze (id, nome, descrizione, codice_invito, is_privata)
  VALUES (1, 'generale', 'Stanza principale della chat', 'GEN001', 0);
`);

export const SELECT_MESSAGGIO = `
  SELECT m.id, m.stanza_id, m.utente_id, u.nickname, m.testo,
         m.allegato_url, m.allegato_nome, m.allegato_tipo,
         m.modificato, m.timestamp, m.rispondi_a
  FROM messaggi m
  JOIN utenti u ON m.utente_id = u.id`;

// Restituisce il testo ripulito, oppure null se manca o è troppo lungo
export function testoValido(valore: unknown, massimo: number): string | null {
  if (typeof valore !== 'string') return null;
  const testo = valore.trim();
  return testo && testo.length <= massimo ? testo : null;
}
