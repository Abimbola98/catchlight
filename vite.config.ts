import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { offline } from './scripts/offline.ts'
import { standInCity } from './scripts/stand-in-city.ts'
import { syncHere } from './scripts/sync-here.ts'
import site from './vercel.json' with { type: 'json' }

// PORT lets several chats run the app at once
const port = Number(process.env.PORT) || 5178

export default defineConfig({
  plugins: [react(), syncHere(), standInCity(), offline()],
  // Leaves Vercel's word for what it is building in the page, so that it knows a test link from the live site (`src/sync/place.ts`)
  envPrefix: ['VITE_', 'VERCEL_ENV'],
  // Other chats' copies of the project sit in .claude, and a change there is no reason to reload this one
  server: { port, watch: { ignored: ['**/.claude/**'] } },
  // The finished copy opens with the website's own security rules
  preview: { port, headers: Object.fromEntries(site.headers[0].headers.map((h) => [h.key, h.value])) },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  // The longest tests take a few seconds, and several times that on a busy machine. Vitest's own limit of 5 seconds
  // would fail them there, and a failed test keeps a merge off the live site.
  test: {
    // The checking tools' pure sums run everywhere. Their `*.mac.ts` tests need this Mac, so they are asked for by name.
    include: ['src/**/*.test.{ts,tsx}', 'scripts/check/sums/*.test.ts', 'scripts/match/*.test.ts', 'scripts/stand-in-city.test.ts', ...(process.env.CHECK_MAC ? ['scripts/check/*.mac.ts'] : [])],
    testTimeout: 30_000,
  },
})
