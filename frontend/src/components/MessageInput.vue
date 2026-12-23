<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import axios from 'axios'
import { type Socket } from 'socket.io-client'
import { type Messaggio, type Stanza } from '../types'
import { testoErrore } from '../utili'

const DURATA_MASSIMA_VOCALE = 120 // secondi

// Oggetti del browser che Vue non deve rendere reattivi
let registratore: MediaRecorder | null = null
let timerVocale: number | undefined
let timerDigitazione: number | undefined

// Il componente viene ricreato a ogni cambio stanza (:key), quindi bozza e registrazione non si spostano
export default defineComponent({
  props: {
    stanza: { type: Object as PropType<Stanza>, required: true },
    socket: { type: Object as PropType<Pick<Socket, 'emit'> | null>, default: null },
    risposta: { type: Object as PropType<Messaggio | null>, default: null }
  },
  emits: ['annulla-risposta', 'errore'],
  data() {
    return { testo: '', file: null as File | null, registrando: false, secondi: 0, attivo: true }
  },
  watch: {
    risposta(msg: Messaggio | null) {
      if (msg) (this.$refs.campo as HTMLInputElement).focus()
    }
  },
  beforeUnmount() {
    this.attivo = false
    clearTimeout(timerDigitazione)
    this.socket?.emit('stop typing')
    this.fermaVocale(false)
  },
  methods: {
    digita() {
      this.socket?.emit('typing')
      clearTimeout(timerDigitazione)
      timerDigitazione = window.setTimeout(() => this.socket?.emit('stop typing'), 1000)
    },
    selezionaFile(event: Event) {
      this.file = (event.target as HTMLInputElement).files?.[0] ?? null
    },
    rimuoviFile() {
      this.file = null
      const input = this.$refs.fileInput as HTMLInputElement | undefined
      if (input) input.value = ''
    },
    apriFile() {
      (this.$refs.fileInput as HTMLInputElement).click()
    },
    async spedisci(allegato: File | null, testo: string, vocale: boolean): Promise<boolean> {
      const dati = new FormData()
      dati.append('stanza_id', String(this.stanza.id))
      dati.append('testo', testo)
      if (vocale) dati.append('vocale', '1')
      if (this.risposta) dati.append('rispondi_a', String(this.risposta.id))
      if (allegato) dati.append('allegato', allegato)
      this.$emit('errore', '')
      try {
        await axios.post('/api/messaggi', dati)
        this.$emit('annulla-risposta')
        return true
      } catch (err) {
        this.$emit('errore', testoErrore(err))
        return false
      }
    },
    async invia() {
      if (!this.testo.trim() && !this.file) return
      // Se l'invio fallisce, testo e file restano per riprovare
      if (!(await this.spedisci(this.file, this.testo, false))) return
      this.socket?.emit('stop typing')
      this.testo = ''
      this.rimuoviFile()
    },
    async avviaVocale() {
      if (this.registrando) return
      if (!navigator.mediaDevices || !window.MediaRecorder) {
        this.$emit('errore', 'Il microfono funziona solo con HTTPS (o su localhost) e con un browser aggiornato')
        return
      }
      this.registrando = true
      this.secondi = 0
      let flusso: MediaStream
      try {
        flusso = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch {
        this.registrando = false
        this.$emit('errore', 'Impossibile usare il microfono: controlla i permessi del browser')
        return
      }
      const chiudiMicrofono = () => flusso.getTracks().forEach((t) => t.stop())
      // Annullato o cambiata stanza mentre il browser chiedeva il permesso
      if (!this.registrando || !this.attivo) return chiudiMicrofono()

      const formato = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
        .find((f) => MediaRecorder.isTypeSupported(f))
      const rec = new MediaRecorder(flusso, { mimeType: formato, audioBitsPerSecond: 24000 })
      const pezzi: Blob[] = []
      rec.ondataavailable = (e) => pezzi.push(e.data)
      rec.onstop = () => {
        chiudiMicrofono()
        const tipo = rec.mimeType.split(';')[0]!
        this.spedisci(new File(pezzi, `vocale.${tipo.split('/')[1]}`, { type: tipo }), '', true)
      }
      registratore = rec
      rec.start()
      timerVocale = window.setInterval(() => {
        if (++this.secondi >= DURATA_MASSIMA_VOCALE) this.fermaVocale(true)
      }, 1000)
    },
    fermaVocale(invia: boolean) {
      clearInterval(timerVocale)
      this.registrando = false
      if (!registratore) return
      const rec = registratore
      registratore = null
      if (!invia) rec.onstop = () => rec.stream.getTracks().forEach((t) => t.stop())
      rec.stop()
    }
  }
})
</script>

<template>
  <div>
    <div v-if="risposta" class="d-flex justify-content-between align-items-center chat-card px-3 py-1 mb-2 small">
      <span class="text-truncate">↩ Rispondi a <strong>{{ risposta.nickname }}</strong>:
        {{ risposta.testo || risposta.allegato_nome }}</span>
      <button type="button" class="btn-close btn-sm" aria-label="Annulla risposta"
        @click="$emit('annulla-risposta')"></button>
    </div>
    <div v-if="file" class="d-flex justify-content-between align-items-center chat-card px-3 py-1 mb-2 small">
      <span class="text-truncate">📎 <strong>{{ file.name }}</strong></span>
      <button type="button" class="btn btn-link btn-sm p-0 text-reset" @click="rimuoviFile">✕ Rimuovi</button>
    </div>

    <div v-if="registrando" class="d-flex gap-2 align-items-center">
      <span class="flex-grow-1" role="status">🔴 Registrazione
        {{ Math.floor(secondi / 60) }}:{{ String(secondi % 60).padStart(2, '0') }} / 2:00</span>
      <button type="button" class="btn btn-outline-secondary rounded-pill" @click="fermaVocale(false)">Annulla</button>
      <button type="button" class="btn btn-navy rounded-pill" @click="fermaVocale(true)">Invia vocale</button>
    </div>

    <form class="gap-2 align-items-center" :class="registrando ? 'd-none' : 'd-flex'" @submit.prevent="invia">
      <input ref="fileInput" type="file" class="d-none" @change="selezionaFile" />
      <button type="button" class="btn-icona" aria-label="Allega immagine o file" title="Allega" @click="apriFile">
        📎</button>
      <label for="chat-input" class="visually-hidden">Scrivi un messaggio</label>
      <input id="chat-input" ref="campo" v-model="testo" class="form-control rounded-pill px-3" style="min-width: 0;"
        placeholder="Messaggio" maxlength="4000" autocomplete="off" @input="digita"
        @keydown.esc="$emit('annulla-risposta')" />
      <!-- Un solo pulsante: microfono se non c'è nulla da inviare, altrimenti invio -->
      <button v-if="testo.trim() || file" type="submit" class="btn btn-navy btn-tondo" aria-label="Invia">➤</button>
      <button v-else type="button" class="btn btn-navy btn-tondo" aria-label="Registra un messaggio vocale"
        @click="avviaVocale">🎤</button>
    </form>
  </div>
</template>
