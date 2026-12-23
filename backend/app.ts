// Punto di avvio del server: collega le rotte, i file statici e Socket.IO
import { createServer } from 'node:http';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { richiediLogin } from './auth.ts';
import { scaricaAllegato } from './allegati.ts';
import { io } from './socket.ts';
import { account } from './routes/account.ts';
import { stanze } from './routes/stanze.ts';
import { messaggi } from './routes/messaggi.ts';

const PORT = process.env.PORT || 3000;
const app = express();
const server = createServer(app);
io.attach(server);

app.set('trust proxy', 'loopback'); // IP e HTTPS corretti dietro un reverse proxy locale
app.use(express.json());

app.get('/uploads/:file', scaricaAllegato);
app.use('/api', account); // registrazione e login sono pubbliche
app.use('/api/stanze', richiediLogin, stanze);
app.use('/api', richiediLogin, messaggi);

// Errori di upload e imprevisti: risposta JSON leggibile dal frontend
app.use((err: { code?: string; status?: number }, _req: Request, res: Response, next: NextFunction) => {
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
