import express, { type Request, type Response } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import { DatabaseSync } from 'node:sqlite';

const PORT = process.env.PORT || 3000;

const app = express();
const server = createServer(app);
const io = new Server(server);

app.use(express.json());

// Directory persistente per database e file caricati
const dataDir = process.platform === 'linux' ? '/var/lib/webchat' : import.meta.dirname;
const uploadsDir = path.join(dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

// Espone i file caricati su /uploads/...
app.use('/uploads', express.static(uploadsDir));

// Configurazione Multer per upload immagini e documenti (max 10 MB)
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    const uniqueName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    cb(null, uniqueName);
  }
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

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

function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

function generaCodiceInvito(): string {
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

// ==========================================
// AUTENTICAZIONE
// ==========================================

app.post('/api/register', (req: Request, res: Response) => {
  const { username, password, nickname } = req.body;
  if (!username || !password || !nickname) {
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
      nickname: nickname.trim()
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
  const { username, password } = req.body;
  if (!username || !password) {
    res.status(400).json({ error: 'Inserisci username e password' });
    return;
  }

  const utente = db.prepare('SELECT id, username, nickname FROM utenti WHERE username = ? AND password = ?')
    .get(username.trim(), hashPassword(password)) as { id: number; username: string; nickname: string } | undefined;

  if (!utente) {
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }

  db.prepare('INSERT OR IGNORE INTO partecipazioni (utente_id, stanza_id) VALUES (?, 1)').run(utente.id);
  res.json(utente);
});

// ==========================================
// STANZE, INVITI E ARCHIVIO
// ==========================================

app.get('/api/stanze', (req: Request, res: Response) => {
  const utenteId = Number(req.query.utente_id);
  if (!utenteId) {
    res.status(400).json({ error: 'utente_id mancante' });
    return;
  }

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
  const { nome, descrizione, is_privata, utente_id } = req.body;
  if (!nome?.trim() || !utente_id) {
    res.status(400).json({ error: 'Nome stanza e utente obbligatori' });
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
  const { codice, utente_id } = req.body;
  if (!codice?.trim() || !utente_id) {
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
  const { utente_id, archiviata } = req.body;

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
  const utenteId = Number(req.query.utente_id) || 0;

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

app.post('/api/messaggi', upload.single('allegato'), (req: Request, res: Response) => {
  try {
    const { stanza_id, utente_id, testo } = req.body;
    const targetStanza = Number(stanza_id) || 1;
    const file = req.file;

    if (!utente_id || (!testo?.trim() && !file)) {
      res.status(400).json({ error: 'Inserisci un messaggio o allega un file' });
      return;
    }

    const allegatoUrl = file ? `/uploads/${file.filename}` : null;
    const allegatoNome = file ? file.originalname : null;
    const allegatoTipo = file ? (file.mimetype.startsWith('image/') ? 'image' : 'file') : null;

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
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/messaggi/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { testo } = req.body;
  if (!testo?.trim()) {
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
  const esistente = db.prepare('SELECT stanza_id FROM messaggi WHERE id = ?').get(id) as { stanza_id: number } | undefined;
  if (!esistente) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  db.prepare('DELETE FROM messaggi WHERE id = ?').run(id);
  io.to(`stanza-${esistente.stanza_id}`).emit('messaggio eliminato', id);
  res.json({ success: true, id });
});

app.post('/api/messaggi/:id/preferito', (req: Request, res: Response) => {
  const messaggioId = Number(req.params.id);
  const { utente_id } = req.body;
  const uid = Number(utente_id);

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
  io.to(`stanza-${stanzaId}`).emit('users list', membri);
}

io.on('connection', (socket) => {
  socket.on('join room', ({ nickname, stanzaId }: { nickname: string; stanzaId: number }) => {
    const precedente = utentiOnline.get(socket.id);
    if (precedente) {
      socket.leave(`stanza-${precedente.stanzaId}`);
      aggiornaListaStanza(precedente.stanzaId);
    }

    const targetId = Number(stanzaId) || 1;
    socket.join(`stanza-${targetId}`);
    utentiOnline.set(socket.id, { nickname, stanzaId: targetId });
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

app.use(express.static(path.join(import.meta.dirname, 'public')));
app.use((_req: Request, res: Response) => {
  res.sendFile(path.join(import.meta.dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`Server backend attivo su http://localhost:${PORT}`);
});
