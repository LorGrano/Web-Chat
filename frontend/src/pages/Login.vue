<script lang="ts">
import { defineComponent } from 'vue'
import axios from 'axios'
import { type Utente } from '../types'
import { testoErrore } from '../utili'

export default defineComponent({
  data() {
    return {
      isRegister: false,
      username: '',
      password: '',
      nickname: '',
      conferma: '',
      errore: '',
      isDark: localStorage.getItem('theme') === 'dark'
    }
  },
  methods: {
    toggleTheme() {
      this.isDark = !this.isDark
      const theme = this.isDark ? 'dark' : 'light'
      document.documentElement.setAttribute('data-bs-theme', theme)
      localStorage.setItem('theme', theme)
    },
    async handleSubmit() {
      this.errore = ''
      if (this.isRegister && this.password !== this.conferma) {
        this.errore = 'Le due password non coincidono'
        return
      }
      try {
        const endpoint = this.isRegister ? '/api/register' : '/api/login'
        const payload = this.isRegister
          ? { username: this.username, password: this.password, nickname: this.nickname }
          : { username: this.username, password: this.password }

        const res = await axios.post<Utente>(endpoint, payload)
        localStorage.setItem('utente', JSON.stringify(res.data))
        this.$router.push('/chat')
      } catch (err) {
        this.errore = testoErrore(err)
      }
    }
  }
})
</script>

<template>
  <main class="container py-5" style="max-width: 440px;">
    <div class="d-flex justify-content-end mb-3">
      <button @click="toggleTheme" class="btn btn-outline-secondary btn-sm rounded-pill px-3" aria-label="Cambia tema">
        {{ isDark ? '☀️ Modalità Chiara' : '🌙 Modalità Scura' }}
      </button>
    </div>

    <div class="chat-card p-4 shadow-sm">
      <h1 class="h4 fw-bold text-center mb-1">WebChat Exam</h1>
      <p class="text-muted text-center small mb-4">Accedi o crea un nuovo account</p>

      <div class="btn-group w-100 mb-4" role="group" aria-label="Scegli modalità accesso">
        <button
          type="button"
          class="btn"
          :class="!isRegister ? 'btn-navy' : 'btn-outline-secondary'"
          @click="isRegister = false"
        >
          Accedi
        </button>
        <button
          type="button"
          class="btn"
          :class="isRegister ? 'btn-navy' : 'btn-outline-secondary'"
          @click="isRegister = true"
        >
          Registrati
        </button>
      </div>

      <div v-if="errore" class="alert alert-danger py-2 small" role="alert">{{ errore }}</div>

      <form @submit.prevent="handleSubmit">
        <div class="mb-3">
          <label for="username" class="form-label small fw-medium">Username o Telefono</label>
          <input id="username" v-model="username" type="text" class="form-control" required />
        </div>

        <div v-if="isRegister" class="mb-3">
          <label for="nickname" class="form-label small fw-medium">Nickname visualizzato</label>
          <input id="nickname" v-model="nickname" type="text" class="form-control" required />
        </div>

        <div class="mb-4">
          <label for="password" class="form-label small fw-medium">Password</label>
          <input id="password" v-model="password" type="password" class="form-control" required
            :minlength="isRegister ? 8 : undefined" :autocomplete="isRegister ? 'new-password' : 'current-password'"
            :aria-describedby="isRegister ? 'aiuto-password' : undefined" />
          <div v-if="isRegister" id="aiuto-password" class="form-text">Almeno 8 caratteri.</div>
        </div>

        <div v-if="isRegister" class="mb-4">
          <label for="conferma" class="form-label small fw-medium">Ripeti la password</label>
          <input id="conferma" v-model="conferma" type="password" class="form-control" autocomplete="new-password"
            required />
        </div>

        <button type="submit" class="btn btn-navy w-100 fw-medium py-2">
          {{ isRegister ? 'Crea Account' : 'Accedi alla Chat' }}
        </button>
      </form>
    </div>
  </main>
</template>
