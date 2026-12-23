import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import '@fontsource/barlow-semi-condensed/500.css'
import '@fontsource/barlow-semi-condensed/600.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { startSync } from './sync/client.ts'
import { Boundary } from './ui/Boundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Boundary title="Catchlight has stopped." advice="Reload the page to carry on."><App /></Boundary>
  </StrictMode>,
)

startSync()

// So that it opens with no signal. Only a finished copy, because the development one changes under it.
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => {})
