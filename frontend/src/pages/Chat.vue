<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { io, type Socket } from 'socket.io-client'
import { type Filtro, type Messaggio, type Preferito, type Stanza, type Utente } from '../types'
import { cambiaTema, testoErrore } from '../utili'
import ModalDialog from '../components/ModalDialog.vue'
import RoomDialog from '../components/RoomDialog.vue'
import RoomSidebar from '../components/RoomSidebar.vue'
import MembersPanel from '../components/MembersPanel.vue'
import MessageList from '../components/MessageList.vue'
import MessageInput from '../components/MessageInput.vue'

type Conferma = { titolo: string; testo: string; azione: () => Promise<unknown> }

export default defineComponent({
  components: { ModalDialog, RoomDialog, RoomSidebar, MembersPanel, MessageList, MessageInput },
  data() {
    return {
      utente: JSON.parse(localStorage.getItem('utente') || 'null') as Utente | null,
      socket: null as Socket | null,
      stanze: [] as Stanza[],
      stanzaAttiva: null as Stanza | null,
      messaggi: [] as Messaggio[],
      preferitiTutti: [] as Preferito[],
      utentiOnline: [] as string[],
      chiScrive: '',
      annuncio: '', // letto dagli screen reader
      risposta: null as Messaggio | null,
      errore: '',
      filtro: 'tutte' as Filtro,
      soloPreferiti: false,
      ricerca: '',
      cercaAperta: false, // campo di ricerca su telefono
      isDark: localStorage.getItem('theme') === 'dark',
      pannello: null as 'stanze' | 'info' | null, // pannelli a scomparsa su schermi piccoli
      dialogStanza: null as 'nuova' | 'modifica' | null,
      conferma: null as Conferma | null
    }
  },
  computed: {
    preferitiStanza(): Messaggio[] {
      return this.messaggi.filter((m) => m.preferito)
    },
    messaggiFiltrati(): Messaggio[] {
      const q = this.ricerca.trim().toLowerCase()
      const lista = this.soloPreferiti ? this.preferitiStanza : this.messaggi
      if (!q) return lista
      return lista.filter((m) =>
        [m.testo, m.allegato_nome, m.nickname].some((campo) => campo?.toLowerCase().includes(q)))
    }
  },
  errorCaptured(err) {
    this.errore = testoErrore(err)
    return false
  },
  async mounted() {
    if (!this.utente) return
    const socket = io({ auth: { token: this.utente.token } })
    this.socket = socket

    socket.on('users list', (lista: string[]) => (this.utentiOnline = lista))
    socket.on('typing', (nickname: string) => (this.chiScrive = `${nickname} sta scrivendo...`))
    socket.on('stop typing', () => (this.chiScrive = ''))
    socket.on('messaggio creato', (msg: Messaggio) => {
      if (msg.stanza_id !== this.stanzaAttiva?.id) return
      this.messaggi.push(msg)
      if (msg.utente_id !== this.utente?.id) {
        this.annuncio = `Nuovo messaggio da ${msg.nickname}: ${msg.testo || msg.allegato_nome}`
      }
    })
    socket.on('messaggio modificato', (nuovo: Messaggio) => {
      this.messaggi = this.messaggi.map((m) => (m.id === nuovo.id ? { ...nuovo, preferito: m.preferito } : m))
    })
    socket.on('messaggio eliminato', (id: number) => {
      this.messaggi = this.messaggi.filter((m) => m.id !== id)
      if (this.risposta?.id === id) this.risposta = null
    })
    socket.on('stanze cambiate', () => this.caricaStanze())
    // A ogni (ri)connessione rientra nella stanza e recupera i messaggi persi
    socket.on('connect', () => {
      if (!this.stanzaAttiva) return
      socket.emit('join room', { stanzaId: this.stanzaAttiva.id })
      this.caricaMessaggi()
    })
    socket.on('connect_error', (err) => {
      if (err.message !== 'Accesso richiesto') return
      localStorage.removeItem('utente')
      this.$router.push('/login')
    })

    await this.caricaStanze()
  },
  beforeUnmount() {
    this.socket?.disconnect()
  },
  methods: {
    // Esegue un'azione mostrando l'eventuale errore
    async prova(azione: () => Promise<unknown>) {
      this.errore = ''
      try {
        await azione()
      } catch (err) {
        this.errore = testoErrore(err)
      }
    },
    async apriRicerca() {
      this.cercaAperta = !this.cercaAperta
      if (!this.cercaAperta) this.ricerca = ''
      else {
        this.pannello = null
        await this.$nextTick()
        ;(this.$refs.campoRicerca as HTMLInputElement).focus()
      }
    },
    cambiaTema() {
      this.isDark = !this.isDark
      cambiaTema(this.isDark)
    },
    apriPannello(nome: 'stanze' | 'info') {
      this.pannello = this.pannello === nome ? null : nome
    },

    // Ricarica l'elenco; se la stanza aperta non esiste più passa alla prima
    async caricaStanze() {
      await this.prova(async () => {
        this.stanze = (await axios.get<Stanza[]>('/api/stanze')).data
        const attuale = this.stanze.find((s) => s.id === this.stanzaAttiva?.id)
        if (attuale) this.stanzaAttiva = attuale
        else if (this.stanze[0]) await this.selezionaStanza(this.stanze[0])
      })
    },
    async selezionaStanza(stanza: Stanza) {
      this.stanzaAttiva = stanza
      this.pannello = null
      this.messaggi = []
      this.utentiOnline = []
      this.chiScrive = ''
      this.risposta = null
      this.errore = ''
      this.socket?.emit('join room', { stanzaId: stanza.id })
      await this.caricaMessaggi()
    },
    async caricaMessaggi() {
      const id = this.stanzaAttiva?.id
      if (!id) return
      await this.prova(async () => {
        const res = await axios.get<Messaggio[]>('/api/messaggi', { params: { stanza_id: id } })
        // Ignora la risposta se nel frattempo è stata scelta un'altra stanza
        if (id === this.stanzaAttiva?.id) this.messaggi = res.data
      })
    },

    async filtra(filtro: Filtro) {
      this.filtro = filtro
      if (filtro === 'tutte') this.soloPreferiti = false
      if (filtro === 'preferiti') await this.caricaPreferiti()
    },
    async caricaPreferiti() {
      await this.prova(async () => {
        this.preferitiTutti = (await axios.get<Preferito[]>('/api/preferiti')).data
      })
    },
    async apriPreferito(stanzaId: number) {
      const stanza = this.stanze.find((s) => s.id === stanzaId)
      if (!stanza) return
      this.soloPreferiti = true
      await this.selezionaStanza(stanza)
    },
    async togglePreferito(msg: Messaggio) {
      await this.prova(async () => {
        const res = await axios.post<{ preferito: number }>(`/api/messaggi/${msg.id}/preferito`)
        msg.preferito = res.data.preferito
        if (this.filtro === 'preferiti') await this.caricaPreferiti()
      })
    },

    async entra(codice: string) {
      await this.prova(async () => {
        const res = await axios.post<Stanza>('/api/stanze/join', { codice })
        await this.caricaStanze()
        this.filtro = 'tutte'
        await this.selezionaStanza(res.data)
      })
    },
    async stanzaSalvata(stanza: Stanza) {
      const nuova = this.dialogStanza === 'nuova'
      this.dialogStanza = null
      await this.caricaStanze()
      if (nuova) {
        this.filtro = 'tutte'
        await this.selezionaStanza(stanza)
      }
    },
    async archivia() {
      const stanza = this.stanzaAttiva
      if (!stanza) return
      await this.prova(async () => {
        const archiviata = stanza.archiviata ? 0 : 1
        await axios.put(`/api/stanze/${stanza.id}/archivia`, { archiviata })
        stanza.archiviata = archiviata
      })
    },

    chiediEliminaMessaggio(msg: Messaggio) {
      this.conferma = {
        titolo: 'Eliminare il messaggio?',
        testo: 'L’operazione non si può annullare.',
        azione: () => axios.delete(`/api/messaggi/${msg.id}`)
      }
    },
    chiediEliminaStanza() {
      const stanza = this.stanzaAttiva!
      this.conferma = {
        titolo: `Eliminare la stanza «${stanza.nome}»?`,
        testo: 'Verranno cancellati per tutti anche i messaggi e gli allegati.',
        azione: () => axios.delete(`/api/stanze/${stanza.id}`)
      }
    },
    chiediAbbandona() {
      const stanza = this.stanzaAttiva!
      this.conferma = {
        titolo: `Abbandonare «${stanza.nome}»?`,
        testo: 'Per rientrare servirà di nuovo il codice invito.',
        azione: async () => {
          await axios.delete(`/api/stanze/${stanza.id}/partecipazione`)
          await this.caricaStanze()
        }
      }
    },
    async confermato() {
      const azione = this.conferma?.azione
      this.conferma = null
      this.pannello = null
      if (azione) await this.prova(azione)
    },

    async logout() {
      // Anche se il server non risponde, l'uscita locale avviene comunque
      await axios.post('/api/logout').catch(() => {})
      localStorage.removeItem('utente')
      this.$router.push('/login')
    }
  }
})
</script>

<template>
  <div class="container-fluid chat-app d-flex flex-column p-0">
    <header class="navbar chat-navbar border-bottom px-3 py-2 gap-2 d-none d-md-flex">
      <span class="navbar-brand mb-0 h5 fw-bold me-0"><span aria-hidden="true">💬</span> WebChat Exam</span>

      <div class="ricerca">
        <input v-model="ricerca" type="search" class="form-control form-control-sm rounded-pill px-3"
          placeholder="🔍 Cerca messaggi, file o utenti..." aria-label="Cerca messaggi, file o utenti" />
      </div>

      <div class="d-flex align-items-center gap-2">
        <button type="button" class="btn btn-outline-secondary btn-sm rounded-pill" aria-label="Modalità scura"
          :aria-pressed="isDark" @click="cambiaTema">{{ isDark ? '☀️' : '🌙' }}</button>
        <router-link to="/profilo" class="btn btn-outline-secondary btn-sm rounded-pill"
          :aria-label="`Profilo di ${utente?.nickname}`">👤<span class="d-none d-sm-inline">
            {{ utente?.nickname }}</span></router-link>
        <button type="button" class="btn btn-outline-danger btn-sm rounded-pill" @click="logout">Esci</button>
      </div>
    </header>

    <div class="d-flex flex-grow-1 overflow-hidden chat-layout">
      <aside class="chat-sidebar colonna-stanze border-end p-3 overflow-auto" :class="{ aperto: pannello === 'stanze' }">
        <div class="d-flex justify-content-between align-items-center mb-3 d-md-none">
          <span class="h5 fw-bold mb-0"><span aria-hidden="true">💬</span> WebChat</span>
          <button type="button" class="btn-close" aria-label="Chiudi e torna alla chat" @click="pannello = null"></button>
        </div>
        <RoomSidebar :stanze="stanze" :attiva="stanzaAttiva?.id ?? 0" :filtro="filtro" :preferiti="preferitiTutti"
          @seleziona="selezionaStanza" @filtra="filtra" @nuova="dialogStanza = 'nuova'" @entra="entra"
          @apri-preferito="apriPreferito" />
        <!-- Su telefono le voci dell'account stanno in fondo al menu -->
        <div class="d-md-none border-top mt-4 pt-3 d-flex flex-column gap-2">
          <router-link to="/profilo" class="voce-menu">👤 {{ utente?.nickname }}</router-link>
          <button type="button" class="voce-menu" :aria-pressed="isDark" @click="cambiaTema">
            {{ isDark ? '☀️ Tema chiaro' : '🌙 Tema scuro' }}</button>
          <button type="button" class="voce-menu text-danger-emphasis" @click="logout">🚪 Esci</button>
        </div>
      </aside>

      <main class="chat-main d-flex flex-column" :class="{ nascosto: pannello }">
        <div class="barra-stanza border-bottom px-2 px-md-3 py-2 d-flex align-items-center gap-2">
          <button type="button" class="btn-icona d-md-none" aria-label="Menu e stanze"
            :aria-expanded="pannello === 'stanze'" @click="apriPannello('stanze')">☰</button>
          <div class="flex-grow-1 text-truncate">
            <h1 class="h6 fw-bold mb-0 text-truncate">
              {{ stanzaAttiva?.is_privata ? '🔒' : '#' }} {{ stanzaAttiva?.nome }}
            </h1>
            <small class="text-muted">{{ utentiOnline.length }} online</small>
          </div>
          <button type="button" class="btn-icona d-md-none" aria-label="Cerca nella stanza" :aria-expanded="cercaAperta"
            @click="apriRicerca">🔍</button>
          <button type="button" class="btn-icona d-lg-none" aria-label="Dettagli e azioni della stanza"
            :aria-expanded="pannello === 'info'" @click="apriPannello('info')">⋮</button>
          <div class="d-none d-lg-flex gap-2">
            <button type="button" class="btn btn-sm rounded-3" :aria-pressed="soloPreferiti"
              :class="soloPreferiti ? 'btn-warning' : 'btn-outline-secondary'" @click="soloPreferiti = !soloPreferiti">
              ★ Preferiti</button>
            <button type="button" class="btn btn-outline-secondary btn-sm rounded-3" @click="archivia">
              {{ stanzaAttiva?.archiviata ? '📤 Ripristina' : '📥 Archivia' }}</button>
          </div>
        </div>

        <div v-if="cercaAperta" class="d-md-none px-3 py-2 border-bottom">
          <input ref="campoRicerca" v-model="ricerca" type="search" class="form-control rounded-pill"
            placeholder="Cerca in questa stanza..." aria-label="Cerca in questa stanza"
            @keydown.esc="apriRicerca" />
        </div>
        <button v-if="soloPreferiti" type="button" class="filtro-attivo d-lg-none" @click="soloPreferiti = false">
          ★ Solo preferiti · mostra tutti ✕</button>

        <MessageList v-if="utente" :messaggi="messaggiFiltrati" :tutti="messaggi" :utente-id="utente.id"
          @rispondi="risposta = $event" @preferito="togglePreferito" @elimina="chiediEliminaMessaggio" />

        <div class="chat-input-bar border-top p-2 p-md-3">
          <div v-if="chiScrive" class="text-muted small mb-1 fst-italic">{{ chiScrive }}</div>
          <div v-if="errore" class="alert alert-danger py-1 small" role="alert">{{ errore }}</div>
          <MessageInput v-if="stanzaAttiva" :key="stanzaAttiva.id" :stanza="stanzaAttiva" :socket="socket"
            :risposta="risposta" @annulla-risposta="risposta = null" @errore="errore = $event" />
        </div>
      </main>

      <aside class="chat-sidebar colonna-info border-start p-3 overflow-auto" :class="{ aperto: pannello === 'info' }"
        aria-label="Informazioni sulla stanza">
        <button v-if="pannello === 'info'" type="button" class="voce-menu mb-3 d-lg-none" @click="pannello = null">
          ← Torna alla chat</button>
        <div v-if="pannello === 'info'" class="d-lg-none d-flex flex-column gap-2 mb-4">
          <button type="button" class="voce-menu" :aria-pressed="soloPreferiti"
            @click="soloPreferiti = !soloPreferiti; pannello = null">
            {{ soloPreferiti ? '☆ Mostra tutti i messaggi' : '★ Mostra solo i preferiti' }}</button>
          <button type="button" class="voce-menu" @click="archivia">
            {{ stanzaAttiva?.archiviata ? '📤 Ripristina stanza' : '📥 Archivia stanza' }}</button>
        </div>
        <MembersPanel v-if="stanzaAttiva" :stanza="stanzaAttiva" :online="utentiOnline" :preferiti="preferitiStanza"
          @modifica="dialogStanza = 'modifica'" @elimina="chiediEliminaStanza" @abbandona="chiediAbbandona" />
      </aside>
    </div>

    <div class="visually-hidden" aria-live="polite">{{ annuncio }}</div>

    <RoomDialog v-if="dialogStanza" :stanza="dialogStanza === 'modifica' ? stanzaAttiva : null"
      @chiudi="dialogStanza = null" @salvata="stanzaSalvata" />

    <ModalDialog v-if="conferma" :titolo="conferma.titolo" @chiudi="conferma = null">
      <p>{{ conferma.testo }}</p>
      <div class="d-flex justify-content-end gap-2">
        <button type="button" class="btn btn-outline-secondary" autofocus @click="conferma = null">Annulla</button>
        <button type="button" class="btn btn-danger" @click="confermato">Conferma</button>
      </div>
    </ModalDialog>
  </div>
</template>
