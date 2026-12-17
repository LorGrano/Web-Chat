<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { io, type Socket } from 'socket.io-client'
import { type Utente, type Messaggio } from '../types'

export default defineComponent({
  data() {
    return {
      utente: null as Utente | null,
      socket: null as Socket | null,
      messaggi: [] as Messaggio[],
      utentiOnline: [] as string[],
      nuovoMessaggio: '',
      messaggioInModifica: null as number | null,
      testoModificato: '',
      utenteCheScrive: '',
      typingTimeout: undefined as number | undefined
    }
  },
  methods: {
    async caricaMessaggi() {
      const res = await axios.get<Messaggio[]>('/api/messaggi')
      this.messaggi = res.data
    },

    async inviaMessaggio() {
      if (!this.nuovoMessaggio.trim() || !this.utente) return
      await axios.post('/api/messaggi', {
        utente_id: this.utente.id,
        testo: this.nuovoMessaggio
      })
      this.socket?.emit('stop typing')
      this.nuovoMessaggio = ''
    },

    avviaModifica(msg: Messaggio) {
      this.messaggioInModifica = msg.id
      this.testoModificato = msg.testo
    },
    async salvaModifica(id: number) {
      if (!this.testoModificato.trim()) return
      await axios.put(`/api/messaggi/${id}`, { testo: this.testoModificato })
      this.messaggioInModifica = null
    },

    async eliminaMessaggio(id: number) {
      await axios.delete(`/api/messaggi/${id}`)
    },

    gestisciDigitazione() {
      this.socket?.emit('typing')
      clearTimeout(this.typingTimeout)
      this.typingTimeout = window.setTimeout(() => {
        this.socket?.emit('stop typing')
      }, 1000)
    },

    logout() {
      this.socket?.disconnect()
      localStorage.removeItem('utente')
      this.$router.push('/login')
    }
  },
  async mounted() {
    const raw = localStorage.getItem('utente')
    if (!raw) return
    this.utente = JSON.parse(raw)

    await this.caricaMessaggi()

    this.socket = io()
    this.socket.emit('join', this.utente)

    this.socket.on('users list', (lista: string[]) => {
      this.utentiOnline = lista
    })

    this.socket.on('messaggio creato', (msg: Messaggio) => {
      this.messaggi.push(msg)
    })

    this.socket.on('messaggio modificato', (aggiornato: Messaggio) => {
      const idx = this.messaggi.findIndex((m) => m.id === aggiornato.id)
      if (idx !== -1) this.messaggi[idx] = aggiornato
    })

    this.socket.on('messaggio eliminato', (idEliminato: number) => {
      this.messaggi = this.messaggi.filter((m) => m.id !== idEliminato)
    })

    this.socket.on('typing', (nickname: string) => {
      this.utenteCheScrive = `${nickname} sta scrivendo...`
    })

    this.socket.on('stop typing', () => {
      this.utenteCheScrive = ''
    })
  },
  beforeUnmount() {
    this.socket?.disconnect()
  }
})
</script>

<template>
  <div class="container-fluid vh-100 d-flex flex-column p-0">
    <header class="navbar navbar-dark bg-dark px-3">
      <span class="navbar-brand mb-0 h1">WebChat Exam</span>
      <div class="d-flex align-items-center gap-3 text-white">
        <span>Ciao, <strong>{{ utente?.nickname }}</strong></span>
        <button @click="logout" class="btn btn-outline-light btn-sm">Esci</button>
      </div>
    </header>

    <div class="row g-0 flex-grow-1 overflow-hidden">
      <aside class="col-12 col-md-3 col-lg-2 bg-light border-end p-3 overflow-auto">
        <h2 class="h6 text-uppercase text-muted">Utenti online ({{ utentiOnline.length }})</h2>
        <ul class="list-group list-group-flush">
          <li v-for="nick in utentiOnline" :key="nick" class="list-group-item bg-transparent px-0">
            🟢 {{ nick }}
          </li>
        </ul>
      </aside>

      <main class="col-12 col-md-9 col-lg-10 d-flex flex-column h-100">
        <div class="flex-grow-1 p-3 overflow-auto">
          <article v-for="msg in messaggi" :key="msg.id" class="card mb-2"
            :class="{ 'border-primary': msg.utente_id === utente?.id }">
            <div class="card-body py-2 px-3">
              <div class="d-flex justify-content-between align-items-center">
                <strong>{{ msg.nickname }}</strong>
                <div v-if="msg.utente_id === utente?.id" class="btn-group btn-group-sm">
                  <button @click="avviaModifica(msg)" class="btn btn-outline-secondary" aria-label="Modifica messaggio">
                    Modifica
                  </button>
                  <button @click="eliminaMessaggio(msg.id)" class="btn btn-outline-danger"
                    aria-label="Elimina messaggio">
                    Elimina
                  </button>
                </div>
              </div>

              <div v-if="messaggioInModifica === msg.id" class="mt-2 d-flex gap-2">
                <input v-model="testoModificato" class="form-control form-control-sm" aria-label="Testo modificato" />
                <button @click="salvaModifica(msg.id)" class="btn btn-success btn-sm">Salva</button>
                <button @click="messaggioInModifica = null" class="btn btn-secondary btn-sm">Annulla</button>
              </div>
              <p v-else class="mb-0 mt-1">
                {{ msg.testo }}
                <small v-if="msg.modificato" class="text-muted fst-italic ms-1">(modificato)</small>
              </p>
            </div>
          </article>
        </div>

        <div class="border-top p-3 bg-white">
          <div class="text-muted small mb-1" style="min-height: 1.2rem;">{{ utenteCheScrive }}</div>
          <form @submit.prevent="inviaMessaggio" class="d-flex gap-2">
            <label for="chat-input" class="visually-hidden">Scrivi un messaggio</label>
            <input id="chat-input" v-model="nuovoMessaggio" @input="gestisciDigitazione" type="text"
              class="form-control" placeholder="Scrivi un messaggio..." required />
            <button type="submit" class="btn btn-primary">Invia</button>
          </form>
        </div>
      </main>
    </div>
  </div>
</template>
