// Stanze: elenco, creazione, modifica, eliminazione, inviti, archivio
import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { db, testoValido } from '../db.ts';
import { puoAccedere } from '../auth.ts';
import { eliminaFile } from '../allegati.ts';
import { escludiDaStanza, io } from '../socket.ts';

export const stanze = Router();

const SELECT_STANZA = `
  SELECT s.id, s.nome, s.descrizione, s.codice_invito, s.is_privata,
         COALESCE(p.archiviata, 0) AS archiviata, COALESCE(s.creatore_id = p.utente_id, 0) AS mia
  FROM stanze s
  LEFT JOIN partecipazioni p ON s.id = p.stanza_id AND p.utente_id = ?`;

const stanzaPerUtente = (utenteId: number, stanzaId: number) =>
  db.prepare(`${SELECT_STANZA} WHERE s.id = ?`).get(utenteId, stanzaId);

// Controlla che la stanza esista e sia stata creata dall'utente; altrimenti risponde 403
function eCreatore(res: Response, stanzaId: number): boolean {
  const trovata = db.prepare('SELECT 1 FROM stanze WHERE id = ? AND creatore_id = ?')
    .get(stanzaId, res.locals.utente.id);
  if (!trovata) res.status(403).json({ error: 'Solo chi ha creato la stanza può farlo' });
  return !!trovata;
}

stanze.get('/', (_req, res) => {
  res.json(db.prepare(`${SELECT_STANZA} WHERE p.utente_id IS NOT NULL OR s.is_privata = 0 ORDER BY s.id`)
    .all(res.locals.utente.id));
});

stanze.post('/', (req, res) => {
  const nome = testoValido(req.body?.nome, 50);
  const descrizione = testoValido(req.body?.descrizione, 200) ?? '';
  if (!nome) {
    res.status(400).json({ error: 'Nome stanza obbligatorio (massimo 50 caratteri)' });
    return;
  }
  const { id } = res.locals.utente;
  const codice = crypto.randomBytes(3).toString('hex').toUpperCase();
  const info = db.prepare(`
    INSERT INTO stanze (nome, descrizione, codice_invito, is_privata, creatore_id) VALUES (?, ?, ?, ?, ?)
  `).run(nome, descrizione, codice, req.body.is_privata ? 1 : 0, id);
  const stanzaId = Number(info.lastInsertRowid);
  db.prepare('INSERT INTO partecipazioni (utente_id, stanza_id) VALUES (?, ?)').run(id, stanzaId);
  io.emit('stanze cambiate'); // nessun dettaglio: ogni client ricarica solo ciò che può vedere
  res.status(201).json(stanzaPerUtente(id, stanzaId));
});

stanze.post('/join', (req, res) => {
  const codice = testoValido(req.body?.codice, 20);
  const stanza = codice && db.prepare('SELECT id FROM stanze WHERE UPPER(codice_invito) = ?')
    .get(codice.toUpperCase()) as unknown as { id: number } | undefined;
  if (!stanza) {
    res.status(404).json({ error: 'Codice invito non valido' });
    return;
  }
  const { id } = res.locals.utente;
  db.prepare(`
    INSERT INTO partecipazioni (utente_id, stanza_id) VALUES (?, ?)
    ON CONFLICT(utente_id, stanza_id) DO UPDATE SET archiviata = 0
  `).run(id, stanza.id);
  res.json(stanzaPerUtente(id, stanza.id));
});

stanze.put('/:id', (req, res) => {
  const stanzaId = Number(req.params.id);
  if (!eCreatore(res, stanzaId)) return;
  const nome = testoValido(req.body?.nome, 50);
  if (!nome) {
    res.status(400).json({ error: 'Nome stanza obbligatorio (massimo 50 caratteri)' });
    return;
  }
  // La visibilità non si cambia: una stanza privata non deve diventare pubblica con i messaggi dentro
  db.prepare('UPDATE stanze SET nome = ?, descrizione = ? WHERE id = ?')
    .run(nome, testoValido(req.body.descrizione, 200) ?? '', stanzaId);
  io.emit('stanze cambiate');
  res.json(stanzaPerUtente(res.locals.utente.id, stanzaId));
});

stanze.delete('/:id', (req, res) => {
  const stanzaId = Number(req.params.id);
  if (!eCreatore(res, stanzaId)) return;
  const file = db.prepare('SELECT allegato_url FROM messaggi WHERE stanza_id = ?')
    .all(stanzaId) as unknown as { allegato_url: string | null }[];
  // Transazione: o si cancella tutto, o niente
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM messaggi WHERE stanza_id = ?').run(stanzaId);
    db.prepare('DELETE FROM partecipazioni WHERE stanza_id = ?').run(stanzaId);
    db.prepare('DELETE FROM stanze WHERE id = ?').run(stanzaId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  file.forEach((f) => eliminaFile(f.allegato_url));
  io.emit('stanze cambiate');
  res.json({ success: true });
});

// Abbandona una stanza privata (chi l'ha creata può solo eliminarla)
stanze.delete('/:id/partecipazione', (req, res) => {
  const stanzaId = Number(req.params.id);
  const { id } = res.locals.utente;
  const info = db.prepare(`
    DELETE FROM partecipazioni WHERE stanza_id = ? AND utente_id = ?
    AND stanza_id IN (SELECT id FROM stanze WHERE is_privata = 1 AND creatore_id IS NOT ?)
  `).run(stanzaId, id, id);
  if (!info.changes) {
    res.status(400).json({ error: 'Non puoi abbandonare questa stanza' });
    return;
  }
  escludiDaStanza(id, stanzaId);
  res.json({ success: true });
});

stanze.put('/:id/archivia', (req, res) => {
  const stanzaId = Number(req.params.id);
  const { id } = res.locals.utente;
  if (!puoAccedere(id, stanzaId)) {
    res.status(403).json({ error: 'Non puoi accedere a questa stanza' });
    return;
  }
  const archiviata = req.body?.archiviata ? 1 : 0;
  db.prepare(`
    INSERT INTO partecipazioni (utente_id, stanza_id, archiviata) VALUES (?, ?, ?)
    ON CONFLICT(utente_id, stanza_id) DO UPDATE SET archiviata = excluded.archiviata
  `).run(id, stanzaId, archiviata);
  res.json({ stanza_id: stanzaId, archiviata });
});
