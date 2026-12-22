import { useState } from 'react'

const KEY = 'catchlight:google-key'

export function readKey() {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}
export function keepKey(key: string) {
  try {
    if (key) localStorage.setItem(KEY, key)
    else localStorage.removeItem(KEY)
  } catch { /* storage blocked: the key lasts until the page closes */ }
}

/** How to switch on Google's photographed city. */
export function KeyForm({ onKey, onBack }: { onKey: (k: string) => void; onBack: () => void }) {
  const [text, setText] = useState('')
  const key = text.trim()
  return (
    <div className="key-form">
      <form onSubmit={(e) => { e.preventDefault(); if (key) onKey(key) }}>
        <h2>See the real place</h2>
        <p>Google’s photographed 3D city, under the same sun and through the same lens. It needs a Google key of your own.</p>
        <ol>
          <li>In <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud</a>, make a project and add billing details.</li>
          <li>Switch on the <a href="https://developers.google.com/maps/documentation/tile/3d-tiles" target="_blank" rel="noreferrer">Map Tiles API</a>.</li>
          <li>Create an API key. Limit it to the Map Tiles API and to the website <code>{location.origin}/*</code></li>
        </ol>
        <div className="key-row">
          <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Google key" placeholder="Paste your key" autoComplete="off" spellCheck={false} />
          <button type="submit" className="btn primary" disabled={!key}>Show the city</button>
          <button type="button" className="btn" onClick={onBack}>Not now</button>
        </div>
        <p className="hint">The key stays in this browser and goes only to Google. The first 1,000 loads each month are free, then Google charges $6 per 1,000. Switching to Google after opening the app is one load, good for about three hours.</p>
      </form>
    </div>
  )
}
