<script lang="ts">
import { defineComponent } from 'vue'

// Usa l'elemento nativo <dialog>: il browser gestisce il focus, il tasto Esc
// e restituisce il focus al pulsante di partenza alla chiusura
export default defineComponent({
  props: { titolo: { type: String, required: true } },
  emits: ['chiudi'],
  mounted() {
    (this.$refs.dialog as HTMLDialogElement).showModal()
  },
  beforeUnmount() {
    (this.$refs.dialog as HTMLDialogElement).close()
  }
})
</script>

<template>
  <dialog ref="dialog" class="chat-card chat-dialog p-4 shadow-lg" aria-labelledby="titolo-dialog"
    @cancel.prevent="$emit('chiudi')">
    <div class="d-flex justify-content-between align-items-center mb-3">
      <h2 id="titolo-dialog" class="h5 fw-bold mb-0">{{ titolo }}</h2>
      <button type="button" class="btn-close" aria-label="Chiudi" @click="$emit('chiudi')"></button>
    </div>
    <slot />
  </dialog>
</template>
