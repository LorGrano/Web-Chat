<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import { type Messaggio, type Stanza } from '../types'

export default defineComponent({
  props: {
    stanza: { type: Object as PropType<Stanza>, required: true },
    online: { type: Array as PropType<string[]>, required: true },
    preferiti: { type: Array as PropType<Messaggio[]>, required: true }
  },
  emits: ['modifica', 'elimina', 'abbandona'],
  data() {
    return { esitoCopia: '' }
  },
  methods: {
    async copia() {
      // Gli appunti sono disponibili solo con HTTPS o su localhost
      try {
        await navigator.clipboard.writeText(this.stanza.codice_invito)
        this.esitoCopia = 'Copiato!'
      } catch {
        (this.$refs.codice as HTMLInputElement).select()
        this.esitoCopia = 'Codice selezionato: copialo a mano'
      }
      setTimeout(() => (this.esitoCopia = ''), 3000)
    }
  }
})
</script>

<template>
  <div class="d-flex flex-column gap-4 h-100">
    <section>
      <h2 class="h6 text-uppercase text-muted small fw-bold">Membri online ({{ online.length }})</h2>
      <ul class="list-unstyled mb-0">
        <li v-for="nick in online" :key="nick" class="small py-1"><span aria-hidden="true">🟢</span> {{ nick }}</li>
      </ul>
    </section>

    <section>
      <h2 class="h6 text-uppercase text-muted small fw-bold">Messaggi preferiti ({{ preferiti.length }})</h2>
      <p v-if="preferiti.length === 0" class="small text-muted">Usa ☆ accanto a un messaggio per salvarlo qui.</p>
      <div v-for="p in preferiti" :key="p.id" class="chat-card p-2 small mb-2">
        <strong class="d-block">{{ p.nickname }}</strong>
        <span class="text-muted text-truncate d-block">{{ p.testo || p.allegato_nome }}</span>
      </div>
    </section>

    <section class="chat-card p-3 mt-auto">
      <h2 class="h6 fw-bold mb-2">Invito stanza</h2>
      <div class="input-group input-group-sm">
        <input ref="codice" class="form-control font-monospace fw-bold" :value="stanza.codice_invito" readonly
          aria-label="Codice invito di questa stanza" />
        <button type="button" class="btn btn-navy" @click="copia">Copia</button>
      </div>
      <p class="small mb-0 mt-1" role="status">{{ esitoCopia }}</p>

      <div v-if="stanza.mia" class="d-flex gap-2 mt-3">
        <button type="button" class="btn btn-sm btn-outline-secondary" @click="$emit('modifica')">Modifica stanza</button>
        <button type="button" class="btn btn-sm btn-outline-danger" @click="$emit('elimina')">Elimina</button>
      </div>
      <button v-else-if="stanza.is_privata" type="button" class="btn btn-sm btn-outline-danger mt-3"
        @click="$emit('abbandona')">Abbandona stanza</button>
    </section>
  </div>
</template>
