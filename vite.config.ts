import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // En desarrollo, /api/* va al Worker local (`npx wrangler dev`, puerto 8787).
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
})
