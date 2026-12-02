/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // The suite loads several MB of solved-strategy data and plays hundreds of hands, so a busy machine (CI, or a pre-push hook
    // while something else runs) can take well past vitest's default 5s for a test that is fine. A real hang still fails.
    testTimeout: 30000,
    hookTimeout: 120000,
  },
})
