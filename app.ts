import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

const PORT = process.env.PORT || 3000;

const app = express();
const server = createServer(app);
const io = new Server(server);

// 1. Inizializzazione database SQLite (crea chat.db nella stessa cartella se non esiste)
const dbPath = path.join(import.meta.dirname, 'chat.db');
const db = new DatabaseSync(dbPath);

// Crea la tabella al primo avvio
db.exec(`
  CREATE TABLE IF NOT EXISTS dispositivi (
    device_id TEXT PRIMARY KEY,
    phone TEXT NOT NULL,
    ultimo_accesso DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Query preparate per prestazioni ottimali
const getDispositivoStmt = db.prepare('SELECT phone FROM dispositivi WHERE device_id = ?');
const upsertDispositivoStmt = db.prepare(`
  INSERT INTO dispositivi (device_id, phone, ultimo_accesso)
  VALUES (?, ?, CURRENT_TIMESTAMP)
  ON CONFLICT(device_id) DO UPDATE SET
    phone = excluded.phone,
    ultimo_accesso = CURRENT_TIMESTAMP
`);

interface Utente {
  deviceId: string;
  phone: string;
  nickname: string;
}

// Mappa in RAM solo per chi è connesso in questo preciso momento
const utentiOnline = new Map<string, Utente>();

app.get('/', (req, res) => {
  res.sendFile(path.join(import.meta.dirname, 'index.html'));
});

io.on('connection', (socket) => {
  // Controlla su SQLite se il dispositivo è già associato a un numero
  socket.on('check device', (deviceId: string) => {
    const row = getDispositivoStmt.get(deviceId) as { phone: string } | undefined;
    socket.emit('device status', {
      registered: Boolean(row),
      phone: row ? row.phone : null
    });
  });

  // Registra/aggiorna telefono su SQLite e salva nickname per la sessione corrente
  socket.on('login', ({ deviceId, phone, nickname }: Utente) => {
    if (!deviceId || !nickname) return;

    // Cerca prima su SQLite; se non c'è, usa il numero inviato dal client
    const row = getDispositivoStmt.get(deviceId) as { phone: string } | undefined;
    const telefonoAssociato = row ? row.phone : phone;

    if (!telefonoAssociato) return;

    // Salva o aggiorna l'associazione nel file chat.db
    upsertDispositivoStmt.run(deviceId, telefonoAssociato);

    // Registra l'utente tra quelli attualmente online
    utentiOnline.set(socket.id, {
      deviceId,
      phone: telefonoAssociato,
      nickname
    });

    io.emit('users list', Array.from(utentiOnline.values()).map((u) => u.nickname));
  });

  // Invio messaggio
  socket.on('chat message', (msg: string) => {
    const utente = utentiOnline.get(socket.id);
    const nickname = utente ? utente.nickname : 'Anonimo';
    io.emit('chat message', { nickname, msg });
  });

  // Notifica "sta scrivendo"
  socket.on('typing', () => {
    const utente = utentiOnline.get(socket.id);
    if (utente) {
      socket.broadcast.emit('typing', utente.nickname);
    }
  });

  socket.on('stop typing', () => {
    socket.broadcast.emit('stop typing');
  });

  // Disconnessione
  socket.on('disconnect', () => {
    if (utentiOnline.delete(socket.id)) {
      io.emit('users list', Array.from(utentiOnline.values()).map((u) => u.nickname));
    }
    socket.broadcast.emit('stop typing');
  });
});

server.listen(PORT, () => {
  console.log(`Server in ascolto sulla porta ${PORT}`);
});
