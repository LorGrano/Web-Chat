export interface Utente {
  id: number;
  username: string;
  nickname: string;
}

export interface Messaggio {
  id: number;
  utente_id: number;
  nickname: string;
  testo: string;
  modificato: number;
  timestamp: string;
}

