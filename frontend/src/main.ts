import { createApp } from 'vue'
import axios from 'axios'
import { createRouter, createWebHistory } from 'vue-router'
import 'bootstrap/dist/css/bootstrap.min.css'
import './assets/theme.css'
import App from './App.vue'
import Login from './pages/Login.vue'
import Chat from './pages/Chat.vue'
import Profile from './pages/Profile.vue'

// Ripristina il tema chiaro/scuro salvato
const savedTheme = localStorage.getItem('theme') || 'light'
document.documentElement.setAttribute('data-bs-theme', savedTheme)

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/chat' },
    { path: '/login', component: Login },
    { path: '/chat', component: Chat, meta: { requiresAuth: true } },
    { path: '/profilo', component: Profile, meta: { requiresAuth: true } }
  ]
})

router.beforeEach((to, _from, next) => {
  const utente = JSON.parse(localStorage.getItem('utente') || 'null')
  if (to.meta.requiresAuth && !utente?.token) {
    next('/login')
  } else {
    next()
  }
})

// Aggiunge il token di sessione a ogni richiesta
axios.interceptors.request.use((config) => {
  const token = JSON.parse(localStorage.getItem('utente') || 'null')?.token
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Sessione scaduta o non valida: torna al login
axios.interceptors.response.use(undefined, (err) => {
  if (err.response?.status === 401 && err.config?.url !== '/api/login') {
    localStorage.removeItem('utente')
    router.push('/login')
  }
  return Promise.reject(err)
})

createApp(App).use(router).mount('#app')
