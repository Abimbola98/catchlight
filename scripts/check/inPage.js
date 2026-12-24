// Runs in every page a check opens, after the visit's own `before` and ahead of the page's own scripts.
// `browsers.ts` calls it. It must do no harm in a page that isn't the app.
({ kept, maps, outside, drawing }) => {
  // Once for each visit: after a reload, the page finds what it saved itself
  if (kept !== null && !sessionStorage.getItem('check')) localStorage.setItem('catchlight:1', kept)
  sessionStorage.setItem('check', 'opened')

  // The check's own server asks the map services, once. Any other address is left as it is, for the browser to refuse.
  const real = window.fetch
  window.fetch = async (what, how) => {
    const asked = what instanceof Request ? what : null
    const url = new URL(asked ? asked.url : what, location.href)
    if (!maps.includes(url.host)) return real(what, how)
    const here = outside + url.host + url.pathname + url.search
    return real(asked ? new Request(here, asked) : here, how)
  }

  // Four of these at once would keep the graphics chip from everything else, and only the drawing page is there for the photo
  if (!drawing) {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const photo = this.ariaLabel === 'Picture of the subject under this lighting'
      return photo && /webgl/.test(kind) ? null : get.call(this, kind, ...rest)
    }
  }

  // Or a step that presses Copy would take the place of what the person at this Mac has just copied
  const refused = async () => { throw new DOMException('Nothing is copied during a check', 'NotAllowedError') }
  if (window.Clipboard) Object.assign(Clipboard.prototype, { write: refused, writeText: refused })

  const find = (selector) => document.querySelector(selector)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()))
  /** Long enough for the page to see its new size, draw again, and lay itself out. */
  async function settle(ms = 90) {
    await frame()
    await frame()
    await wait(ms)
    await frame()
    await frame()
  }
  /** Waits for the app, however long it takes: giving up is for `visit`, which then tries again. */
  async function ready() {
    while (!find('.top') || !find('.col-gear')) {
      // All that `Boundary.tsx` leaves when the app itself breaks
      const stopped = !find('.top') && find('[role=alert]')
      if (stopped) throw new Error(stopped.innerText.replace(/\s+/g, ' ').trim())
      await wait(25)
    }
    await document.fonts.ready
    await settle()
  }

  window.M = { wait, frame, settle, ready, leaving: false }
  // Known before the page has gone, so that the next step can wait for the one that takes its place
  window.navigation?.addEventListener('navigate', (e) => {
    if (!e.destination.sameDocument && e.downloadRequest == null) window.M.leaving = true
  })
}
