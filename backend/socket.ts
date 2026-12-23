// Comunicazione in tempo reale: utenti online e "sta scrivendo"
import { Server } from 'socket.io';
import { hashToken, puoAccedere, utenteDaToken } from './auth.ts';

export const io = new Server();

const utentiOnline = new Map<string, { utenteId: number; nickname: string; stanzaId: number }>();

function aggiornaListaStanza(stanzaId: number) {
  const membri = [...utentiOnline.values()].filter((u) => u.stanzaId === stanzaId).map((u) => u.nickname);
  io.to(`stanza-${stanzaId}`).emit('users list', [...new Set(membri)]);
}

// Usata quando un utente abbandona una stanza: smette subito di ricevere i messaggi
export function escludiDaStanza(utenteId: number, stanzaId: number) {
  for (const [socketId, info] of utentiOnline) {
    if (info.utenteId !== utenteId || info.stanzaId !== stanzaId) continue;
    io.in(socketId).socketsLeave(`stanza-${stanzaId}`);
    utentiOnline.delete(socketId);
  }
  aggiornaListaStanza(stanzaId);
}

export function aggiornaNickname(utenteId: number, nickname: string) {
  for (const info of utentiOnline.values()) {
    if (info.utenteId === utenteId) info.nickname = nickname;
  }
  new Set([...utentiOnline.values()].map((u) => u.stanzaId)).forEach(aggiornaListaStanza);
}

io.use((socket, next) => {
  if (!utenteDaToken(socket.handshake.auth.token)) return next(new Error('Accesso richiesto'));
  next();
});

io.on('connection', (socket) => {
  socket.join(`sessione-${hashToken(socket.handshake.auth.token)}`);

  const esci = () => {
    const info = utentiOnline.get(socket.id);
    if (!info) return;
    socket.to(`stanza-${info.stanzaId}`).emit('stop typing');
    socket.leave(`stanza-${info.stanzaId}`);
    utentiOnline.delete(socket.id);
    aggiornaListaStanza(info.stanzaId);
  };

  socket.on('join room', (dati: { stanzaId?: number }) => {
    // Ricontrolla la sessione (potrebbe essere scaduta)
    const utente = utenteDaToken(socket.handshake.auth.token);
    if (!utente) return socket.disconnect(true);
    esci();
    const stanzaId = Number(dati?.stanzaId) || 1;
    if (!puoAccedere(utente.id, stanzaId)) return;
    socket.join(`stanza-${stanzaId}`);
    utentiOnline.set(socket.id, { utenteId: utente.id, nickname: utente.nickname, stanzaId });
    aggiornaListaStanza(stanzaId);
  });

  for (const evento of ['typing', 'stop typing']) {
    socket.on(evento, () => {
      const info = utentiOnline.get(socket.id);
      if (info) socket.to(`stanza-${info.stanzaId}`).emit(evento, info.nickname);
    });
  }

  socket.on('disconnect', esci);
});
