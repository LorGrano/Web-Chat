import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import 'bootstrap/dist/css/bootstrap.min.css'
import App from './App.vue'
import Login from './pages/Login.vue'
import Chat from './pages/Chat.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/chat' },
    { path: '/login', component: Login },
    { path: '/chat', component: Chat, meta: { requiresAuth: true } }
  ]
})

router.beforeEach((to, _from, next) => {
  const utente = localStorage.getItem('utente')
  if (to.meta.requiresAuth && !utente) {
    next('/login')
  } else {
    next()
  }
})

createApp(App).use(router).mount('#app')
