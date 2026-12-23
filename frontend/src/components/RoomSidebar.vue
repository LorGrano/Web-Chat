<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import { type Filtro, type Preferito, type Stanza } from '../types'

export default defineComponent({
  props: {
    stanze: { type: Array as PropType<Stanza[]>, required: true },
    attiva: { type: Number, required: true },
    filtro: { type: String as PropType<Filtro>, required: true },
    preferiti: { type: Array as PropType<Preferito[]>, required: true }
  },
  emits: ['seleziona', 'filtra', 'nuova', 'entra', 'apri-preferito'],
  data() {
    return { codice: '' }
  },
  computed: {
    visibili(): Stanza[] {
      const archiviate = this.filtro === 'archiviate' ? 1 : 0
      return this.stanze.filter((s) => s.archiviata === archiviate)
    }
  },
  methods: {
    entra() {
      if (!this.codice.trim()) return
      this.$emit('entra', this.codice)
      this.codice = ''
    }
  }
})
</script>

<template>
  <nav aria-label="Stanze" class="d-flex flex-column">
    <button type="button" class="btn btn-navy w-100 fw-medium mb-2 rounded-3" @click="$emit('nuova')">
      + Nuova Stanza
    </button>

    <form class="input-group input-group-sm mb-3" @submit.prevent="entra">
      <input v-model="codice" class="form-control font-monospace" placeholder="Codice invito..."
        aria-label="Codice invito della stanza" />
      <button type="submit" class="btn btn-outline-secondary">Entra</button>
    </form>

    <div class="btn-group btn-group-sm w-100 mb-3" role="group" aria-label="Filtra stanze e preferiti">
      <button type="button" class="btn" :class="filtro === 'tutte' ? 'btn-navy' : 'btn-outline-secondary'"
        :aria-pressed="filtro === 'tutte'" @click="$emit('filtra', 'tutte')">Tutte</button>
      <button type="button" class="btn" :class="filtro === 'preferiti' ? 'btn-navy' : 'btn-outline-secondary'"
        :aria-pressed="filtro === 'preferiti'" aria-label="Messaggi preferiti"
        @click="$emit('filtra', 'preferiti')">★</button>
      <button type="button" class="btn" :class="filtro === 'archiviate' ? 'btn-navy' : 'btn-outline-secondary'"
        :aria-pressed="filtro === 'archiviate'" @click="$emit('filtra', 'archiviate')">Archivio</button>
    </div>

    <h2 class="h6 text-uppercase text-muted small fw-bold">
      {{ filtro === 'preferiti' ? 'Preferiti' : filtro === 'archiviate' ? 'Chat archiviate' : 'Stanze' }}
    </h2>

    <div v-if="filtro === 'preferiti'" class="d-flex flex-column gap-2">
      <button v-for="p in preferiti" :key="p.id" type="button" class="chat-card p-2 small text-start text-reset"
        @click="$emit('apri-preferito', p.stanza_id)">
        <strong class="d-block">{{ p.nickname }} · {{ p.stanza_nome }}</strong>
        <span class="d-block text-truncate">{{ p.testo || p.allegato_nome }}</span>
      </button>
      <p v-if="preferiti.length === 0" class="small text-muted">Nessun preferito.</p>
    </div>

    <div v-else class="list-group list-group-flush">
      <button v-for="s in visibili" :key="s.id" type="button"
        class="list-group-item list-group-item-action rounded-3 mb-1 border-0 text-start"
        :class="attiva === s.id ? 'btn-navy' : 'bg-transparent'" :aria-current="attiva === s.id ? 'page' : undefined"
        @click="$emit('seleziona', s)">
        <span class="d-block fw-semibold">{{ s.is_privata ? '🔒' : '#' }} {{ s.nome }}</span>
        <small class="d-block text-truncate">{{ s.descrizione || 'Nessuna descrizione' }}</small>
      </button>
      <p v-if="visibili.length === 0" class="small text-muted mt-2">Nessuna stanza in questa sezione.</p>
    </div>
  </nav>
</template>
