import axios from 'axios'

// Messaggio di errore leggibile, preso dalla risposta del server quando c'è
export function testoErrore(err: unknown): string {
  const dalServer = axios.isAxiosError<{ error?: string }>(err) ? err.response?.data?.error : undefined
  return dalServer || 'Operazione non riuscita, controlla la connessione'
}

export function cambiaTema(scuro: boolean) {
  const tema = scuro ? 'dark' : 'light'
  document.documentElement.setAttribute('data-bs-theme', tema)
  localStorage.setItem('theme', tema)
}
