import express, { type Request, type Response } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';

const PORT = process.env.PORT || 3000;

const app = express();
const server = createServer(app);
const io = new Server(server);

// Middleware per leggere i body JSON delle chiamate Axios
app.use(express.json());

// 1. Inizializzazione database SQLite (crea chat.db nella stessa cartella)
const dbPath = path.join(import.meta.dirname, 'chat.db');
const db = new DatabaseSync(dbPath);

// Creazione tabelle Utenti e Messaggi
db.exec(`
  CREATE TABLE IF NOT EXISTS utenti (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    nickname TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messaggi (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    utente_id INTEGER NOT NULL,
    testo TEXT NOT NULL,
    modificato INTEGER DEFAULT 0,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (utente_id) REFERENCES utenti(id)
  );
`);


function hashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// ==========================================
// ROTTE REST API (JSON per Vue + Axios)
// ==========================================

// POST /api/register - Registrazione nuovo utente
app.post('/api/register', (req: Request, res: Response) => {
  const { username, password, nickname } = req.body;
  if (!username || !password || !nickname) {
    res.status(400).json({ error: 'Tutti i campi sono obbligatori' });
    return;
  }

  try {
    const stmt = db.prepare('INSERT INTO utenti (username, password, nickname) VALUES (?, ?, ?)');
    const result = stmt.run(username.trim(), hashPassword(password), nickname.trim());
    res.status(201).json({
      id: Number(result.lastInsertRowid),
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

// POST /api/login - Autenticazione utente
app.post('/api/login', (req: Request, res: Response) => {
  const { username, password } = req.body;
  if (!username || !password) {
    res.status(400).json({ error: 'Inserisci username e password' });
    return;
  }

  const stmt = db.prepare('SELECT id, username, nickname FROM utenti WHERE username = ? AND password = ?');
  const utente = stmt.get(username.trim(), hashPassword(password)) as
    | { id: number; username: string; nickname: string }
    | undefined;

  if (!utente) {
    res.status(401).json({ error: 'Credenziali non valide' });
    return;
  }

  res.json(utente);
});

// GET /api/messaggi - Lettura storico messaggi (READ)
app.get('/api/messaggi', (_req: Request, res: Response) => {
  const stmt = db.prepare(`
    SELECT m.id, m.utente_id, u.nickname, m.testo, m.modificato, m.timestamp
    FROM messaggi m
    JOIN utenti u ON m.utente_id = u.id
    ORDER BY m.id ASC
  `);
  const messaggi = stmt.all();
  res.json(messaggi);
});

// POST /api/messaggi - Creazione nuovo messaggio (CREATE)
app.post('/api/messaggi', (req: Request, res: Response) => {
  const { utente_id, testo } = req.body;
  if (!utente_id || !testo?.trim()) {
    res.status(400).json({ error: 'Dati del messaggio mancanti' });
    return;
  }

  const insertStmt = db.prepare('INSERT INTO messaggi (utente_id, testo) VALUES (?, ?)');
  const info = insertStmt.run(Number(utente_id), testo.trim());

  const selectStmt = db.prepare(`
    SELECT m.id, m.utente_id, u.nickname, m.testo, m.modificato, m.timestamp
    FROM messaggi m
    JOIN utenti u ON m.utente_id = u.id
    WHERE m.id = ?
  `);
  const nuovoMessaggio = selectStmt.get(Number(info.lastInsertRowid));

  io.emit('messaggio creato', nuovoMessaggio);
  res.status(201).json(nuovoMessaggio);
});

// PUT /api/messaggi/:id - Modifica messaggio esistente (UPDATE)
app.put('/api/messaggi/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { testo } = req.body;
  if (!testo?.trim()) {
    res.status(400).json({ error: 'Il testo non può essere vuoto' });
    return;
  }

  const updateStmt = db.prepare('UPDATE messaggi SET testo = ?, modificato = 1 WHERE id = ?');
  const result = updateStmt.run(testo.trim(), id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const selectStmt = db.prepare(`
    SELECT m.id, m.utente_id, u.nickname, m.testo, m.modificato, m.timestamp
    FROM messaggi m
    JOIN utenti u ON m.utente_id = u.id
    WHERE m.id = ?
  `);
  const messaggioAggiornato = selectStmt.get(id);

  io.emit('messaggio modificato', messaggioAggiornato);
  res.json(messaggioAggiornato);
});

// DELETE /api/messaggi/:id - Eliminazione messaggio (DELETE)
app.delete('/api/messaggi/:id', (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const deleteStmt = db.prepare('DELETE FROM messaggi WHERE id = ?');
  const result = deleteStmt.run(id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  io.emit('messaggio eliminato', id);
  res.json({ success: true, id });
});

// ==========================================
// SOCKET.IO (Utenti online e stato digitazione)
// ==========================================

const utentiOnline = new Map<string, string>();

io.on('connection', (socket) => {
  socket.on('join', (utente: { nickname: string }) => {
    if (utente?.nickname) {
      utentiOnline.set(socket.id, utente.nickname);
      io.emit('users list', Array.from(utentiOnline.values()));
    }
  });

  socket.on('typing', () => {
    const nickname = utentiOnline.get(socket.id);
    if (nickname) {
      socket.broadcast.emit('typing', nickname);
    }
  });

  socket.on('stop typing', () => {
    socket.broadcast.emit('stop typing');
  });

  socket.on('disconnect', () => {
    if (utentiOnline.delete(socket.id)) {
      io.emit('users list', Array.from(utentiOnline.values()));
    }
    socket.broadcast.emit('stop typing');
  });
});

// ==========================================
// FILE STATICI FRONTEND (Vue compilato in public/)
// ==========================================

app.use(express.static(path.join(import.meta.dirname, 'public')));

// Fallback per Vue Router (compatibile con Express 5)
app.use((_req: Request, res: Response) => {
  res.sendFile(path.join(import.meta.dirname, 'public', 'index.html'));
});

server.listen(PORT, () => {
  console.log(`Server backend attivo su http://localhost:${PORT}`);
});

app.use(express.static(path.join(import.meta.dirname, 'public')));

app.use((_req: Request, res: Response) => {
  res.sendFile(path.join(import.meta.dirname, 'public', 'index.html'));
});
