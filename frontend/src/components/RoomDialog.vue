<script lang="ts">
import { defineComponent, type PropType } from 'vue'
import axios from 'axios'
import ModalDialog from './ModalDialog.vue'
import { type Stanza } from '../types'
import { testoErrore } from '../utili'

// Senza la prop "stanza" crea una stanza nuova, altrimenti modifica quella passata
export default defineComponent({
  components: { ModalDialog },
  props: { stanza: { type: Object as PropType<Stanza | null>, default: null } },
  emits: ['chiudi', 'salvata'],
  data() {
    return {
      nome: this.stanza?.nome ?? '',
      descrizione: this.stanza?.descrizione ?? '',
      privata: false,
      errore: ''
    }
  },
  methods: {
    async salva() {
      const dati = { nome: this.nome, descrizione: this.descrizione, is_privata: this.privata }
      try {
        const res = this.stanza
          ? await axios.put<Stanza>(`/api/stanze/${this.stanza.id}`, dati)
          : await axios.post<Stanza>('/api/stanze', dati)
        this.$emit('salvata', res.data)
      } catch (err) {
        this.errore = testoErrore(err)
      }
    }
  }
})
</script>

<template>
  <ModalDialog :titolo="stanza ? 'Modifica stanza' : 'Crea nuova stanza'" @chiudi="$emit('chiudi')">
    <form @submit.prevent="salva">
      <div v-if="errore" class="alert alert-danger py-2 small" role="alert">{{ errore }}</div>
      <div class="mb-3">
        <label for="stanza-nome" class="form-label small fw-medium">Nome stanza</label>
        <input id="stanza-nome" v-model="nome" class="form-control" maxlength="50" required autofocus />
      </div>
      <div class="mb-3">
        <label for="stanza-desc" class="form-label small fw-medium">Descrizione (opzionale)</label>
        <input id="stanza-desc" v-model="descrizione" class="form-control" maxlength="200" />
      </div>
      <div v-if="!stanza" class="form-check form-switch mb-3">
        <input id="stanza-privata" v-model="privata" class="form-check-input" type="checkbox" />
        <label class="form-check-label small" for="stanza-privata">Stanza privata (solo con codice invito)</label>
      </div>
      <div class="d-flex justify-content-end gap-2">
        <button type="button" class="btn btn-outline-secondary" @click="$emit('chiudi')">Annulla</button>
        <button type="submit" class="btn btn-navy">{{ stanza ? 'Salva' : 'Crea stanza' }}</button>
      </div>
    </form>
  </ModalDialog>
</template>
