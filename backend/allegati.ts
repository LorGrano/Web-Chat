// File caricati: limiti di spazio, scadenza dei vocali e download protetto
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import multer from 'multer';
import { db, uploadsDir } from './db.ts';
import { puoAccedere, utenteDaToken } from './auth.ts';

const SPAZIO_MASSIMO = (Number(process.env.SPAZIO_MASSIMO_MB) || 2048) * 1024 * 1024;
const PESO_MASSIMO_VOCALE = 4 * 1024 * 1024; // abbondante per 2 minuti
const GIORNI_VOCALI = 30;
export const IMMAGINE = /\.(png|jpe?g|gif|webp)$/i;

export const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${path.extname(file.originalname)}`)
  }),
  defParamCharset: 'utf8',
  limits: { fileSize: 10 * 1024 * 1024 }
});

export function eliminaFile(url: string | null) {
  if (url) fs.rmSync(path.join(uploadsDir, path.basename(url)), { force: true });
}

const spazioOccupato = () => fs.readdirSync(uploadsDir)
  .reduce((tot, f) => tot + (fs.statSync(path.join(uploadsDir, f), { throwIfNoEntry: false })?.size ?? 0), 0);

// Restituisce il motivo del rifiuto, oppure una stringa vuota
export function motivoRifiuto(file: Express.Multer.File, vocale: boolean): string {
  if (vocale && (!file.mimetype.startsWith('audio/') || !/\.(webm|mp4|ogg)$/i.test(file.filename))) {
    return 'Formato del vocale non supportato';
  }
  if (vocale && file.size > PESO_MASSIMO_VOCALE) return 'Vocale troppo lungo';
  // Il file è già su disco, quindi è contato
  return spazioOccupato() > SPAZIO_MASSIMO ? 'Spazio per gli allegati esaurito' : '';
}

// I vocali scadono: si cancella il file, resta il messaggio con la dicitura "scaduto"
function eliminaVocaliScaduti() {
  const scaduti = db.prepare(`
    SELECT id, allegato_url FROM messaggi
    WHERE allegato_tipo = 'audio' AND timestamp < datetime('now', ?)
  `).all(`-${GIORNI_VOCALI} days`) as unknown as { id: number; allegato_url: string }[];
  for (const v of scaduti) {
    eliminaFile(v.allegato_url);
    db.prepare("UPDATE messaggi SET allegato_url = NULL, allegato_tipo = 'scaduto' WHERE id = ?").run(v.id);
  }
}
eliminaVocaliScaduti();
setInterval(eliminaVocaliScaduti, 60 * 60 * 1000);

// GET /uploads/:file, solo per chi può vedere la stanza del messaggio
export function scaricaAllegato(req: Request, res: Response) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)sessione=([a-f0-9]+)/)?.[1];
  const utente = utenteDaToken(token);
  const nome = path.basename(String(req.params.file));
  const msg = db.prepare('SELECT stanza_id, allegato_nome, allegato_tipo FROM messaggi WHERE allegato_url = ?')
    .get(`/uploads/${nome}`) as unknown as { stanza_id: number; allegato_nome: string; allegato_tipo: string } | undefined;
  if (!utente || !msg || !puoAccedere(utente.id, msg.stanza_id)) {
    res.sendStatus(404);
    return;
  }

  const percorso = path.join(uploadsDir, nome);
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache' });
  // Solo immagini raster e vocali si aprono nel browser, tutto il resto viene scaricato
  if (msg.allegato_tipo === 'audio') {
    res.type(`audio/${path.extname(percorso).slice(1)}`);
    res.sendFile(percorso);
  } else if (IMMAGINE.test(percorso)) {
    res.sendFile(percorso);
  } else {
    res.set('Content-Security-Policy', 'sandbox');
    res.download(percorso, msg.allegato_nome);
  }
}
