import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { offline } from './scripts/offline.ts'
import { syncHere } from './scripts/sync-here.ts'
import site from './vercel.json' with { type: 'json' }

// PORT lets several chats run the app at once
const port = Number(process.env.PORT) || 5178

export default defineConfig({
  plugins: [react(), syncHere(), offline()],
  // Other chats' copies of the project sit in .claude, and a change there is no reason to reload this one
  server: { port, watch: { ignored: ['**/.claude/**'] } },
  // The finished copy opens with the website's own security rules
  preview: { port, headers: Object.fromEntries(site.headers[0].headers.map((h) => [h.key, h.value])) },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  test: { dir: 'src' },
})
