<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import axios from 'axios'
import { type Messaggio } from '../types'

export default defineComponent({
  props: {
    messaggi: { type: Array as PropType<Messaggio[]>, required: true }, // già filtrati
    tutti: { type: Array as PropType<Messaggio[]>, required: true }, // per trovare i messaggi citati
    utenteId: { type: Number, required: true }
  },
  emits: ['rispondi', 'preferito', 'elimina'],
  data() {
    return { inModifica: null as number | null, testoModificato: '', aperto: null as number | null }
  },
  computed: {
    ultimoId(): number | undefined {
      return this.messaggi[this.messaggi.length - 1]?.id
    }
  },
  watch: {
    // Scorre in fondo quando arriva un nuovo messaggio
    ultimoId() {
      this.$nextTick(this.scorriInFondo)
    }
  },
  methods: {
    scorriInFondo() {
      const area = this.$refs.area as HTMLElement | undefined
      if (area) area.scrollTop = area.scrollHeight
    },
    citato(id: number): string {
      const m = this.tutti.find((x) => x.id === id)
      return m ? `${m.nickname}: ${m.testo || m.allegato_nome}` : 'Messaggio eliminato'
    },
    // Il database salva l'ora in UTC senza indicarlo: con la Z il browser la converte in ora locale
    data_(msg: Messaggio): Date {
      return new Date(msg.timestamp.replace(' ', 'T') + 'Z')
    },
    ora(msg: Messaggio): string {
      return this.data_(msg).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })
    },
    giorno(msg: Messaggio): string {
      const data = this.data_(msg)
      const ieri = new Date()
      ieri.setDate(ieri.getDate() - 1)
      if (data.toDateString() === new Date().toDateString()) return 'Oggi'
      if (data.toDateString() === ieri.toDateString()) return 'Ieri'
      return data.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    },
    avviaModifica(msg: Messaggio) {
      this.aperto = null
      this.inModifica = msg.id
      this.testoModificato = msg.testo
    },
    async salvaModifica(id: number) {
      if (!this.testoModificato.trim()) return
      await axios.put(`/api/messaggi/${id}`, { testo: this.testoModificato })
      this.inModifica = null
    }
  }
})
</script>

<template>
  <!-- tabindex: l'area si può scorrere anche da tastiera -->
  <div ref="area" class="flex-grow-1 p-3 p-md-4 overflow-auto area-messaggi" tabindex="0" role="region"
    aria-label="Messaggi">
    <p v-if="messaggi.length === 0" class="text-center text-muted small my-5">
      Nessun messaggio da mostrare con i filtri attuali.
    </p>

    <template v-for="(msg, i) in messaggi" :key="msg.id">
      <div v-if="i === 0 || giorno(msg) !== giorno(messaggi[i - 1]!)" class="text-center text-muted small fw-medium my-3">
        {{ giorno(msg) }}
      </div>

      <div class="d-flex flex-column mb-3" :class="msg.utente_id === utenteId ? 'align-items-end' : 'align-items-start'">
        <div class="small text-muted px-1 d-flex align-items-center gap-2">
          <strong v-if="msg.utente_id !== utenteId">{{ msg.nickname }}</strong>
          <time :datetime="data_(msg).toISOString()">{{ ora(msg) }}</time>
          <span v-if="msg.modificato" class="fst-italic">modificato</span>
          <span v-if="msg.preferito" class="stella-piena" role="img" aria-label="Nei preferiti">★</span>
          <button type="button" class="btn-altro" :aria-expanded="aperto === msg.id"
            :aria-label="`Azioni sul messaggio di ${msg.nickname}`"
            @click="aperto = aperto === msg.id ? null : msg.id">⋯</button>
        </div>

        <article class="p-3 shadow-sm chat-bolla"
          :class="msg.utente_id === utenteId ? 'chat-card chat-msg-mine' : 'chat-card'">
          <blockquote v-if="msg.rispondi_a" class="citazione small mb-2">{{ citato(msg.rispondi_a) }}</blockquote>

          <a v-if="msg.allegato_url && msg.allegato_tipo === 'image'" :href="msg.allegato_url" target="_blank"
            rel="noopener" class="d-block mb-2">
            <img :src="msg.allegato_url" :alt="msg.allegato_nome || 'Immagine allegata'" class="img-fluid rounded-2"
              style="max-height: 220px;" @load="scorriInFondo" />
          </a>
          <audio v-else-if="msg.allegato_url && msg.allegato_tipo === 'audio'" :src="msg.allegato_url" controls
            preload="metadata" class="d-block mb-2" style="width: 240px; max-width: 100%;"
            :aria-label="`Messaggio vocale di ${msg.nickname}`"></audio>
          <div v-else-if="msg.allegato_tipo === 'scaduto'" class="mb-2 small fst-italic">🎤 Vocale scaduto</div>
          <div v-else-if="msg.allegato_url" class="mb-2">
            <a :href="msg.allegato_url" :download="msg.allegato_nome" class="fw-medium small text-reset">
              📄 {{ msg.allegato_nome }} (scarica)
            </a>
          </div>

          <form v-if="inModifica === msg.id" class="d-flex gap-2" @submit.prevent="salvaModifica(msg.id)">
            <input v-model="testoModificato" class="form-control form-control-sm" aria-label="Testo del messaggio"
              maxlength="4000" @keydown.esc="inModifica = null" />
            <button type="submit" class="btn btn-success btn-sm">Salva</button>
            <button type="button" class="btn btn-secondary btn-sm" @click="inModifica = null">Annulla</button>
          </form>
          <p v-else-if="msg.testo" class="mb-0 testo-messaggio">{{ msg.testo }}</p>

        </article>

        <div v-if="aperto === msg.id" class="azioni chat-card mt-1 d-flex flex-wrap" role="group"
          aria-label="Azioni sul messaggio">
          <button type="button" @click="aperto = null; $emit('rispondi', msg)">↩ Rispondi</button>
          <button type="button" @click="aperto = null; $emit('preferito', msg)">
            {{ msg.preferito ? '☆ Togli' : '★ Salva' }}</button>
          <button v-if="msg.utente_id === utenteId && msg.testo" type="button" @click="avviaModifica(msg)">
            ✏️ Modifica</button>
          <button v-if="msg.utente_id === utenteId" type="button" class="text-danger-emphasis"
            @click="aperto = null; $emit('elimina', msg)">🗑 Elimina</button>
        </div>
      </div>
    </template>
  </div>
</template>
