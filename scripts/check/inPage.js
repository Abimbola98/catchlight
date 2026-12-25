// Runs in every page a check opens, after the visit's own `before` and ahead of the page's own scripts.
// `browsers.ts` calls it. It must do no harm in a page that isn't the app.
({ kept, maps, outside, drawing }) => {
  // Once for each visit: after a reload, the page finds what it saved itself
  if (kept !== null && !sessionStorage.getItem('check')) localStorage.setItem('catchlight:1', kept)
  sessionStorage.setItem('check', 'opened')

  let changes = 0, answers = 0 // how often the page has changed, and how many answers it is waiting for
  new MutationObserver(() => changes++).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })

  // The check's own server asks the map services, once. Any other address is left as it is, for the browser to refuse.
  const real = window.fetch
  const ask = (what, how) => {
    const asked = what instanceof Request ? what : null
    const url = new URL(asked ? asked.url : what, location.href)
    if (!maps.includes(url.host)) return real(what, how)
    const here = outside + url.host + url.pathname + url.search
    return real(asked ? new Request(here, asked) : here, how)
  }
  window.fetch = async (what, how) => {
    answers++
    try {
      return await ask(what, how)
    } finally {
      answers--
    }
  }

  // Four of these at once would keep the graphics chip from everything else, and only the drawing page is there for the photo
  if (!drawing) {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const photo = this.ariaLabel === 'Picture of the subject under this lighting'
      return photo && /webgl/.test(kind) ? null : get.call(this, kind, ...rest)
    }
    // The map and the 3D place clear their canvas each time they draw, and nothing else in the page shows that they did
    for (const { prototype } of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const { clear } = prototype
      prototype.clear = function (what) {
        changes++
        clear.call(this, what)
      }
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
  const TURN = 25
  // Without a time to be done by, a step waits however long it takes: giving up is then for `visit`, which tries again.
  // One that sets `M.end` can still say what kept it, when `visit` would only know that it hung.
  const late = () => performance.now() > M.end
  const visible = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const plain = (text) => text.replace(/\s+/g, ' ').trim()

  /** Waits for something that is only there once the page has got so far, and hands it over. */
  async function until(what, look) {
    for (;;) {
      // All that `Boundary.tsx` leaves when the app itself breaks. Nothing will come of that any more.
      const stopped = !find('.top') && find('[role=alert]')
      if (stopped) throw new Error(plain(stopped.innerText))
      const found = look()
      if (found) return found
      if (late()) throw new Error(`${what} never came`)
      await wait(TURN)
    }
  }
  /** Waits for the app to be there. */
  const up = () => until('The app', () => find('.top') && find('.col-gear'))
  /** Waits for the app, and until it has drawn itself. */
  async function ready() {
    await up()
    await document.fonts.ready
    await settle()
  }
  /** The button that says just this. */
  const button = (words) => [...document.querySelectorAll('button')].find((b) => plain(b.textContent) === words && visible(b))
  const press = async (words) => (await until(`A button that says “${words}”`, () => button(words))).click()

  /** What isn't finished yet, in words. */
  function unfinished() {
    if (answers) return 'it was still waiting for an answer'
    if (document.fonts.status !== 'loaded') return 'its letters were still on their way'
    if ([...document.images].some((image) => !image.complete)) return 'a picture was still on its way'
    if (document.getAnimations().some((a) => a.playState === 'running')) return 'something in it still moved or faded'
    // So the app ends whatever it says while it is at work
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (words.nextNode()) if (/…\s*$/.test(words.currentNode.data) && visible(words.currentNode.parentElement)) return `it still said “${plain(words.currentNode.parentElement.textContent)}”`
    return null
  }
  /** Waits until nothing has changed for so long. That is counted in turns the page has had: one that is too busy to take any isn't still. */
  async function rest(ms) {
    for (let still = 0, last = changes; still < ms; still += TURN) {
      await wait(TURN)
      const why = last === changes ? unfinished() : 'it was still changing'
      last = changes
      if (!why) continue
      if (late()) throw Object.assign(new Error(why), { kind: 'restless' })
      still = -TURN
    }
  }

  /** Lays the whole page out again. Where things stand can depend, by a hair, on the order in which letters and numbers arrived. */
  function afresh() {
    const at = scrollY, { style } = document.body
    style.display = 'none'
    document.body.getBoundingClientRect() // or the two would cancel out
    style.display = ''
    scrollTo(0, at)
  }

  const wide = (b) => b.right - b.left
  const high = (b) => b.bottom - b.top
  const none = (b) => wide(b) < 1 || high(b) < 1
  const box = (e) => {
    const { left, top, right, bottom } = e.getBoundingClientRect()
    return { left, top, right, bottom }
  }
  const both = (a, b) => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) })
  const round = (all) => ({ left: Math.min(...all.map((b) => b.left)), top: Math.min(...all.map((b) => b.top)), right: Math.max(...all.map((b) => b.right)), bottom: Math.max(...all.map((b) => b.bottom)) })

  const UNSEEN = 'script, style, template, noscript, option, optgroup, datalist, title, desc, defs, metadata'
  const DRAWN = 'img, canvas, video, input, select, textarea, button, progress, meter'
  const TYPED = 'textarea, input:not([type=range], [type=color], [type=checkbox], [type=radio], [type=file])'

  /** Where something stands in the page, for a developer to find it by. */
  function path(e) {
    const names = []
    for (let x = e; x && x !== document.body && names.length < 3; x = x.parentElement) names.unshift(x.localName + (x.classList.length ? `.${x.classList[0]}` : ''))
    return names.join('>')
  }

  /** The words that an element holds itself. React writes a sentence in pieces, so those side by side are one run. */
  function runs(e) {
    const found = []
    let nodes = []
    for (const node of [...e.childNodes, null]) {
      if (node?.nodeType === Node.TEXT_NODE) nodes.push(node)
      if (node && node.nodeType !== Node.ELEMENT_NODE) continue
      const words = plain(nodes.map((n) => n.data).join(''))
      if (words) found.push({ words, nodes })
      nodes = []
    }
    return found
  }

  function lines(nodes) {
    const range = document.createRange()
    range.setStartBefore(nodes[0])
    range.setEndAfter(nodes.at(-1))
    return [...range.getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom })).filter((b) => !none(b))
  }

  /** The elements that hide what reaches out of them, from the inside out. What hangs from further out isn't hidden by those in between. */
  function hiders(e) {
    const found = []
    let hangs = ''
    for (let x = e; x && x !== document.body; x = x.parentElement) {
      const s = getComputedStyle(x)
      if (hangs === 'fixed' || (hangs === 'absolute' && s.position === 'static')) continue
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') found.push({ e: x, s, at: box(x) })
      hangs = /absolute|fixed/.exec(s.position)?.[0] ?? ''
    }
    return found
  }

  // Letters often stand a little proud of a box that is just as tall as their line
  const SIDES = [['left', 'right', 'overflowX', 1], ['top', 'bottom', 'overflowY', 2]]
  const scrolls = (how) => /auto|scroll/.test(how)
  /** What is left of a box: `now`, and `ever`, once everything that scrolls has been scrolled. */
  function left(whole, e) {
    const now = { ...whole }, ever = { ...whole }, all = hiders(e)
    let cut = false
    let block = e
    while (getComputedStyle(block).display === 'inline') block = block.parentElement
    for (const [from, to, flow, proud] of SIDES) {
      let reachable = false
      for (const { e: hider, s, at } of all) {
        if (s[flow] === 'visible') continue
        now[from] = Math.max(now[from], at[from])
        now[to] = Math.min(now[to], at[to])
        reachable ||= scrolls(s[flow])
        if (reachable) continue
        ever[from] = Math.max(ever[from], at[from])
        ever[to] = Math.min(ever[to], at[to])
        const dots = hider === block && (from === 'left' ? s.textOverflow === 'ellipsis' : (s.webkitLineClamp ?? 'none') !== 'none')
        if (!dots) cut ||= whole[from] < at[from] - proud || whole[to] > at[to] + proud
      }
    }
    const scroller = all.find(({ s }) => scrolls(s.overflowX) || scrolls(s.overflowY))?.e
    return { now, ever, cut, scroller, forReaders: all.some(({ at }) => wide(at) <= 2 && high(at) <= 2) }
  }

  /** What lies over the page, and covers it on purpose: an open list, a dialog, a bar that stays while the page scrolls. */
  function layer(e) {
    for (let x = e; x; x = x.parentElement) {
      const { position } = getComputedStyle(x)
      if (position === 'fixed' || (position === 'sticky' && scrollY > 0)) return x
    }
    return null
  }

  const CLEAR = /^rgba.*, 0\)$|\/ 0\)$/ // a colour that nothing is seen of
  /** Something without words that is there to be seen. */
  function painted(e) {
    if (e.matches(DRAWN)) return true
    const s = getComputedStyle(e)
    return s.backgroundImage !== 'none' || !CLEAR.test(s.backgroundColor) || s.boxShadow !== 'none' || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderBottomWidth) > 0
      || ['::before', '::after'].some((p) => !/^(none|normal)$/.test(getComputedStyle(e, p).content))
  }

  /** What a person sees of the page, and what is wrong with it. `compare` in `sums/layout.ts` sets one version's beside the other's. */
  function seen() {
    const parts = [], wrong = [], words = []
    const add = (e, b, said) => parts.push({ path: path(e), box: [b.left + scrollX, b.top + scrollY, wide(b), high(b)].map((n) => Math.round(n * 100) / 100), words: said })

    function read(e) {
      for (const run of runs(e)) {
        const all = lines(run.nodes)
        if (!all.length) continue
        const { now, ever, cut, scroller, forReaders } = left(round(all), e)
        if (forReaders) continue
        const say = (what) => wrong.push(`${what} | ${path(e)} | ${run.words}`)
        if (none(ever)) {
          say('hidden altogether')
          continue
        }
        if (now.right > innerWidth + 1 || now.left < -1) say('off the window')
        else if (cut) say('cut')
        add(e, ever, run.words)
        words.push({ e, said: run.words, lines: all, now, ever, scroller, layer: layer(e) })
      }
    }
    function walk(e) {
      if (e.matches(UNSEEN)) return
      const before = parts.length, shows = visible(e)
      if (e.localName === 'svg' && shows) add(e, left(box(e), e.parentElement).ever, '')
      if (!e.matches(TYPED) && e.localName !== 'select') {
        if (shows && !e.matches('details:not([open])')) read(e)
        for (const child of e.children) walk(child)
      }
      if (parts.length > before || !shows || e.ownerSVGElement || !painted(e)) return
      const { ever, forReaders } = left(box(e), e.parentElement)
      if (none(ever) || forReaders) return
      add(e, ever, plain(e.localName === 'select' ? e.selectedOptions[0]?.text ?? '' : e.matches(TYPED) ? e.value || e.placeholder : ''))
    }
    // What lies under a dialog is out of reach until it is closed
    walk([...document.querySelectorAll(':modal')].at(-1) ?? document.body)

    if (document.documentElement.scrollWidth > innerWidth + 1) wrong.push('wider than the window | html | ')
    words.forEach((a, i) => {
      for (const b of words.slice(i + 1)) {
        if (a.layer !== b.layer || a.e.contains(b.e) || b.e.contains(a.e)) continue
        // Two in the same scroller move together, so they lie over each other even where that is out of sight
        const at = a.scroller === b.scroller ? 'ever' : 'now'
        const over = a.lines.some((x) => b.lines.some((y) => {
          const shared = both(both(x, a[at]), both(y, b[at]))
          return wide(shared) > 2 && high(shared) > 4
        }))
        if (over) wrong.push(`over each other | ${path(a.e)} / ${path(b.e)} | ${a.said} / ${b.said}`)
      }
    })
    return { parts, wrong }
  }

  window.M = { wait, frame, settle, until, up, ready, button, press, rest, afresh, seen, end: Infinity, leaving: false }
  // Known before the page has gone, so that the next step can wait for the one that takes its place
  window.navigation?.addEventListener('navigate', (e) => {
    if (!e.destination.sameDocument && e.downloadRequest == null) window.M.leaving = true
  })
}
