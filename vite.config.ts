import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// base './' lets the same build work at a domain root or in a sub-folder such as /live-trip-planner/.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1300 },
  worker: { format: 'es' },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
