<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { type Utente } from '../types'
import { testoErrore } from '../utili'

export default defineComponent({
  data() {
    const utente = JSON.parse(localStorage.getItem('utente') || 'null') as Utente
    return { utente, nickname: utente.nickname, attuale: '', nuova: '', ripeti: '', esito: '', errore: '' }
  },
  methods: {
    async esegui(azione: () => Promise<string>) {
      this.esito = ''
      this.errore = ''
      try {
        this.esito = await azione()
      } catch (err) {
        this.errore = testoErrore(err)
      }
    },
    salvaNickname() {
      this.esegui(async () => {
        const res = await axios.put<{ nickname: string }>('/api/profilo', { nickname: this.nickname })
        this.utente.nickname = res.data.nickname
        localStorage.setItem('utente', JSON.stringify(this.utente))
        return 'Nickname aggiornato'
      })
    },
    salvaPassword() {
      if (this.nuova !== this.ripeti) {
        this.esito = ''
        this.errore = 'Le due password non coincidono'
        return
      }
      this.esegui(async () => {
        await axios.put('/api/profilo/password', { attuale: this.attuale, nuova: this.nuova })
        this.attuale = this.nuova = this.ripeti = ''
        return 'Password aggiornata: gli altri dispositivi sono stati disconnessi'
      })
    }
  }
})
</script>

<template>
  <main class="container py-4" style="max-width: 440px;">
    <router-link to="/chat" class="btn btn-outline-secondary btn-sm rounded-pill mb-3">← Torna alla chat</router-link>
    <h1 class="h4 fw-bold">Il tuo profilo</h1>
    <p class="text-muted">Username: {{ utente.username }}</p>
    <div v-if="errore" class="alert alert-danger py-2 small" role="alert">{{ errore }}</div>
    <div v-if="esito" class="alert alert-success py-2 small" role="status">{{ esito }}</div>

    <form class="chat-card p-4 mb-3" @submit.prevent="salvaNickname">
      <label for="nickname" class="form-label fw-medium">Nickname visualizzato</label>
      <input id="nickname" v-model="nickname" class="form-control mb-3" maxlength="30" required />
      <button type="submit" class="btn btn-navy">Salva nickname</button>
    </form>

    <form class="chat-card p-4" @submit.prevent="salvaPassword">
      <h2 class="h6 fw-bold">Cambia password</h2>
      <label for="attuale" class="form-label small">Password attuale</label>
      <input id="attuale" v-model="attuale" type="password" class="form-control mb-2" autocomplete="current-password"
        required />
      <label for="nuova" class="form-label small">Nuova password (almeno 8 caratteri)</label>
      <input id="nuova" v-model="nuova" type="password" class="form-control mb-2" minlength="8"
        autocomplete="new-password" required />
      <label for="ripeti" class="form-label small">Ripeti la nuova password</label>
      <input id="ripeti" v-model="ripeti" type="password" class="form-control mb-3" autocomplete="new-password" required />
      <button type="submit" class="btn btn-navy">Cambia password</button>
    </form>
  </main>
</template>
