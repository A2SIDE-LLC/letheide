import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { outDir: '../server/webdist', emptyOutDir: true, chunkSizeWarningLimit: 6000 },
  server: { port: 5380, proxy: { '/api': 'http://127.0.0.1:4380' } },
})
