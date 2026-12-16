import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' lets the built site live in any sub-folder (e.g. GitHub Pages /tbl-studio/)
export default defineConfig({
  plugins: [react()],
  base: './',
})
