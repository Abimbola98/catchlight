/**
 * `npm run dev` and `npm run preview` do not run the website's function, so this answers in its place. It keeps things in
 * memory until it stops, and never reaches the real store.
 */

import type { Connect, Plugin, PreviewServer, ViteDevServer } from 'vite'
import { type Store, answer } from '../src/sync/answer.ts'

export function syncHere(): Plugin {
  let kept: { text: string; mark: string } | null = null
  const store: Store = {
    read: async () => kept,
    write: async (text, mark) => {
      if (mark !== (kept?.mark ?? null)) return false
      kept = { text, mark: crypto.randomUUID() }
      return true
    },
  }
  const reply: Connect.NextHandleFunction = async (req, res) => {
    const sent: Uint8Array[] = []
    for await (const part of req) sent.push(part)
    const type = req.headers['content-type']
    const r = await answer(new Request('http://localhost/api/sync', { method: req.method, headers: type ? { 'content-type': type } : {}, body: sent.length ? Buffer.concat(sent) : undefined }), store)
    res.writeHead(r.status, Object.fromEntries(r.headers))
    res.end(await r.text())
  }
  const serve = (server: ViteDevServer | PreviewServer) => void server.middlewares.use('/api/sync', reply)
  return { name: 'sync-here', configureServer: serve, configurePreviewServer: serve }
}
