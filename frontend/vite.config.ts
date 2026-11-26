import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// API_TARGET lets a second copy (for testing) talk to a backend on another port.
const api = process.env.API_TARGET || 'http://127.0.0.1:3001'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      '/api': api,
      '/socket.io': {
        target: api,
        ws: true,
      },
    },
  },
})
