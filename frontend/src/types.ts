export interface Utente {
  id: number
  username: string
  nickname: string
  token: string
}

export interface Stanza {
  id: number
  nome: string
  descrizione: string
  codice_invito: string
  is_privata: number
  archiviata: number
  mia: number // 1 se l'ha creata l'utente collegato
}

export interface Messaggio {
  id: number
  stanza_id: number
  utente_id: number
  nickname: string
  testo: string
  allegato_url: string | null
  allegato_nome: string | null
  allegato_tipo: 'image' | 'file' | 'audio' | 'scaduto' | null
  modificato: number
  preferito: number
  rispondi_a: number | null
  timestamp: string
}

export type Preferito = Pick<Messaggio, 'id' | 'stanza_id' | 'nickname' | 'testo' | 'allegato_nome'> & {
  stanza_nome: string
}

export type Filtro = 'tutte' | 'preferiti' | 'archiviate'
