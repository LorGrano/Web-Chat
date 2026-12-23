// Messaggi: lettura, invio, modifica, eliminazione e preferiti
import { Router } from 'express';
import { db, SELECT_MESSAGGIO, testoValido } from '../db.ts';
import { messaggioAccessibile, puoAccedere } from '../auth.ts';
import { eliminaFile, IMMAGINE, motivoRifiuto, upload } from '../allegati.ts';
import { io } from '../socket.ts';

export const messaggi = Router();

const leggiMessaggio = (id: number) =>
  db.prepare(`${SELECT_MESSAGGIO} WHERE m.id = ?`).get(id) as unknown as { stanza_id: number };

messaggi.get('/messaggi', (req, res) => {
  const stanzaId = Number(req.query.stanza_id) || 1;
  const { id } = res.locals.utente;
  if (!puoAccedere(id, stanzaId)) {
    res.status(403).json({ error: 'Non puoi accedere a questa stanza' });
    return;
  }
  res.json(db.prepare(`
    SELECT t.*, EXISTS (SELECT 1 FROM preferiti p WHERE p.messaggio_id = t.id AND p.utente_id = ?) AS preferito
    FROM (${SELECT_MESSAGGIO} WHERE m.stanza_id = ?) t ORDER BY t.id
  `).all(id, stanzaId));
});

messaggi.post('/messaggi', upload.single('allegato'), (req, res) => {
  const { id } = res.locals.utente;
  const stanzaId = Number(req.body?.stanza_id) || 1;
  const file = req.file;
  const vocale = !!file && req.body.vocale === '1';
  const testo: string = typeof req.body?.testo === 'string' ? req.body.testo.trim() : '';
  // Si può rispondere solo a un messaggio della stessa stanza
  const rispondiA = Number(req.body?.rispondi_a) || null;

  let errore = '';
  if (!puoAccedere(id, stanzaId)) errore = 'Non puoi accedere a questa stanza';
  else if (file) errore = motivoRifiuto(file, vocale);
  else if (!testo) errore = 'Inserisci un messaggio o allega un file';
  if (testo.length > 4000) errore = 'Messaggio troppo lungo (massimo 4000 caratteri)';
  if (rispondiA && messaggioAccessibile(id, rispondiA)?.stanza_id !== stanzaId) errore = 'Messaggio citato non trovato';

  if (errore) {
    if (file) eliminaFile(file.filename); // non conservare file di richieste rifiutate
    res.status(400).json({ error: errore });
    return;
  }

  const info = db.prepare(`
    INSERT INTO messaggi (stanza_id, utente_id, testo, allegato_url, allegato_nome, allegato_tipo, rispondi_a)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    stanzaId, id, testo,
    file ? `/uploads/${file.filename}` : null,
    vocale ? 'Messaggio vocale' : file?.originalname ?? null,
    vocale ? 'audio' : file ? (IMMAGINE.test(file.filename) ? 'image' : 'file') : null,
    rispondiA
  );
  const nuovo = { ...leggiMessaggio(Number(info.lastInsertRowid)), preferito: 0 };
  io.to(`stanza-${stanzaId}`).emit('messaggio creato', nuovo);
  res.status(201).json(nuovo);
});

messaggi.put('/messaggi/:id', (req, res) => {
  const id = Number(req.params.id);
  if (messaggioAccessibile(res.locals.utente.id, id)?.utente_id !== res.locals.utente.id) {
    res.status(403).json({ error: 'Puoi modificare solo i tuoi messaggi' });
    return;
  }
  const testo = testoValido(req.body?.testo, 4000);
  if (!testo) {
    res.status(400).json({ error: 'Il testo deve avere da 1 a 4000 caratteri' });
    return;
  }
  db.prepare('UPDATE messaggi SET testo = ?, modificato = 1 WHERE id = ?').run(testo, id);
  const aggiornato = leggiMessaggio(id);
  io.to(`stanza-${aggiornato.stanza_id}`).emit('messaggio modificato', aggiornato);
  res.json(aggiornato);
});

messaggi.delete('/messaggi/:id', (req, res) => {
  const id = Number(req.params.id);
  const msg = messaggioAccessibile(res.locals.utente.id, id);
  if (msg?.utente_id !== res.locals.utente.id) {
    res.status(403).json({ error: 'Puoi eliminare solo i tuoi messaggi' });
    return;
  }
  db.prepare('DELETE FROM messaggi WHERE id = ?').run(id);
  eliminaFile(msg.allegato_url);
  io.to(`stanza-${msg.stanza_id}`).emit('messaggio eliminato', id);
  res.json({ success: true, id });
});

messaggi.post('/messaggi/:id/preferito', (req, res) => {
  const messaggioId = Number(req.params.id);
  const { id } = res.locals.utente;
  if (!messaggioAccessibile(id, messaggioId)) {
    res.status(403).json({ error: 'Messaggio non accessibile' });
    return;
  }
  const rimosso = db.prepare('DELETE FROM preferiti WHERE utente_id = ? AND messaggio_id = ?').run(id, messaggioId).changes;
  if (!rimosso) db.prepare('INSERT INTO preferiti (utente_id, messaggio_id) VALUES (?, ?)').run(id, messaggioId);
  res.json({ messaggio_id: messaggioId, preferito: rimosso ? 0 : 1 });
});

// Preferiti di tutte le stanze accessibili
messaggi.get('/preferiti', (_req, res) => {
  const { id } = res.locals.utente;
  const righe = db.prepare(`
    SELECT m.id, m.stanza_id, u.nickname, m.testo, m.allegato_nome, s.nome AS stanza_nome
    FROM preferiti p
    JOIN messaggi m ON m.id = p.messaggio_id
    JOIN utenti u ON u.id = m.utente_id
    JOIN stanze s ON s.id = m.stanza_id
    WHERE p.utente_id = ?
    ORDER BY m.id DESC
  `).all(id) as unknown as { stanza_id: number }[];
  res.json(righe.filter((r) => puoAccedere(id, r.stanza_id)));
});
