<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { type Utente } from '../types'

export default defineComponent({
  data() {
    return {
      isRegister: false,
      username: '',
      password: '',
      nickname: '',
      errore: ''
    }
  },
  methods: {
    async handleSubmit() {
      this.errore = ''
      try {
        const endpoint = this.isRegister ? '/api/register' : '/api/login'
        const payload = this.isRegister
          ? { username: this.username, password: this.password, nickname: this.nickname }
          : { username: this.username, password: this.password }

        const res = await axios.post<Utente>(endpoint, payload)
        localStorage.setItem('utente', JSON.stringify(res.data))
        this.$router.push('/chat')
      } catch (err: any) {
        this.errore = err.response?.data?.error || 'Errore durante l’autenticazione'
      }
    }
  }
})
</script>

<template>
  <main class="container py-5" style="max-width: 420px;">
    <h1 class="h3 mb-4 text-center">{{ isRegister ? 'Registrazione' : 'Accedi alla Chat' }}</h1>

    <div v-if="errore" class="alert alert-danger" role="alert">{{ errore }}</div>

    <form @submit.prevent="handleSubmit" class="card p-4 shadow-sm">
      <div class="mb-3">
        <label for="username" class="form-label">Username / Telefono</label>
        <input id="username" v-model="username" type="text" class="form-control" required />
      </div>

      <div v-if="isRegister" class="mb-3">
        <label for="nickname" class="form-label">Nickname visualizzato</label>
        <input id="nickname" v-model="nickname" type="text" class="form-control" required />
      </div>

      <div class="mb-3">
        <label for="password" class="form-label">Password</label>
        <input id="password" v-model="password" type="password" class="form-control" required />
      </div>

      <button type="submit" class="btn btn-primary w-100">
        {{ isRegister ? 'Registrati' : 'Entra' }}
      </button>
    </form>

    <button @click="isRegister = !isRegister" class="btn btn-link w-100 mt-2">
      {{ isRegister ? 'Hai già un account? Accedi' : 'Non hai un account? Registrati' }}
    </button>
  </main>
</template>
