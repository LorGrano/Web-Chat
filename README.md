# WebChat

Chat in tempo reale con stanze pubbliche e private, allegati, messaggi vocali e preferiti.
Vue 3 + TypeScript (client), Node + Express + Socket.IO (server), SQLite (dati).

## Avvio (Node 22.13 o successivo)
    cd backend && npm install && npm start

## Sviluppo del frontend (con il backend avviato)
    cd frontend && npm install && npm run dev

`npm run build` (in `frontend/`) controlla i tipi e aggiorna `backend/public`.
`npm run typecheck` (in `backend/`) controlla i tipi del server.

## Struttura del server (`backend/`)
- `app.ts` avvio e collegamento delle parti
- `db.ts` tabelle · `auth.ts` password, sessioni, permessi · `allegati.ts` file
- `socket.ts` tempo reale · `routes/` API REST (account, stanze, messaggi)

## Struttura del client (`frontend/src/`)
- `pages/` Login, Chat, Profile
- `components/` elenco stanze, messaggi, barra di invio, membri, finestre di dialogo
