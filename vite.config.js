import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Ruta del sitio en GitHub Pages: https://davoyandun.github.io/horarios-juvilus/
  base: '/horarios-juvilus/',
})
