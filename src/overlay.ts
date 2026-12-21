// A drop-in overlay for any running app: press the hotkey, click elements to pin them, write what
// should change, copy one prompt. It lives in its own shadow root so the app's CSS cannot reach
// it and it never shows up in the app's markup, selectors or token counts.

import { buildPrompt, snapshotPin, type PromptLanguage } from './prompt.ts'
import { formatSource, type SourceInfo } from './source.ts'
import { resolveReactSource, sameOriginFetch, type FetchText } from './sourcemap.ts'
import { estimateTokens, savingsPercent } from './tokens.ts'
import { uniqueSelector } from './dom.ts'
import { formatReport, parseBaselines, parseExpectations, summarizeReport, takeBaseline, verifyPins, type Baseline, type Expectation, type VerifyReport } from './verify.ts'

export interface OverlayOptions {
  /** Toggles pin mode. Letters and digits match the physical key, so Alt+Shift+P works on a Mac too. */
  hotkey?: string
  language?: PromptLanguage
  /** Selectors and the "paste the page" baseline are relative to this element. Default: document.body */
  root?: Element
  /** Start in pin mode */
  active?: boolean
  /** Look up React component names and source lines (dev builds only). Default: true */
  reactSource?: boolean
  /** How source maps are read. Default: fetch(), same origin only */
  fetchText?: FetchText
  /** Called with the prompt after it was copied */
  onCopy?: (prompt: string) => void
  /**
   * Where the Send button posts pins: the pinpoint MCP server (pinpoint-ui-mcp), which hands them
   * to Claude Code. Default: http://127.0.0.1:7337. false hides the button.
   */
  agent?: string | false
  /** Called with the prompt after the agent's server took it */
  onSend?: (prompt: string) => void
  /** Called with every verification report, from the Verify button or the agent's verify_pins */
  onVerify?: (report: VerifyReport) => void
  /**
   * Where the pins last copied or sent are kept, so Verify still works after a full page reload.
   * Default: sessionStorage. null keeps them in memory only.
   */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
}

export const DEFAULT_AGENT = 'http://127.0.0.1:7337'

export interface OverlayHandle {
  readonly active: boolean
  setActive(on: boolean): void
  toggle(): void
  /** The prompt for the current pins, read from the live page now */
  prompt(): string
  /** Sends the prompt to the agent's server. Resolves false when nothing took it (server not running). */
  send(): Promise<boolean>
  pinCount(): number
  /**
   * Measures the elements that were last copied or sent again and compares them with how they
   * looked then. Expectations turn the comparison into pass or fail. Undefined when nothing was
   * copied or sent yet.
   */
  verify(expect?: Expectation[]): VerifyReport | undefined
  clear(): void
  destroy(): void
}

interface Pin {
  el: Element
  note: string
  source?: SourceInfo
}

interface Hotkey {
  alt: boolean
  shift: boolean
  ctrl: boolean
  meta: boolean
  key: string
}

export function parseHotkey(text: string): Hotkey {
  const parts = text.split('+').map(part => part.trim().toLowerCase())
  const key = parts.pop() ?? ''
  return {
    alt: parts.includes('alt') || parts.includes('option'),
    shift: parts.includes('shift'),
    ctrl: parts.includes('ctrl') || parts.includes('control'),
    meta: parts.includes('meta') || parts.includes('cmd'),
    key,
  }
}

export function matchesHotkey(event: KeyboardEvent, hotkey: Hotkey): boolean {
  if (event.altKey !== hotkey.alt || event.shiftKey !== hotkey.shift) return false
  if (event.ctrlKey !== hotkey.ctrl || event.metaKey !== hotkey.meta) return false
  if (/^[a-z]$/.test(hotkey.key)) return event.code === `Key${hotkey.key.toUpperCase()}`
  if (/^[0-9]$/.test(hotkey.key)) return event.code === `Digit${hotkey.key}`
  return event.key.toLowerCase() === hotkey.key
}

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; font: 12px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }
.box { position: fixed; border: 1.5px solid #4f46e5; background: #4f46e514; border-radius: 3px; display: none; }
.tip { position: fixed; display: none; max-width: 420px; padding: 3px 7px; border-radius: 4px; background: #111; color: #fff; font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mark { position: fixed; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #4f46e5; color: #fff; font: 600 11px/18px ui-sans-serif, system-ui, sans-serif; text-align: center; transform: translate(-50%, -50%); }
.panel { position: fixed; right: 16px; bottom: 16px; width: 340px; max-height: min(70vh, 560px); display: none; flex-direction: column; pointer-events: auto; background: #fff; border: 1px solid #e5e5e5; border-radius: 10px; box-shadow: 0 8px 30px #0000001f; overflow: hidden; }
.panel.open { display: flex; }
.head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid #f0f0f0; }
.title { font-weight: 600; letter-spacing: -0.01em; }
.hint { color: #737373; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.list { overflow: auto; padding: 4px 12px; }
.pin { padding: 8px 0; border-bottom: 1px solid #f5f5f5; }
.pin:last-child { border-bottom: 0; }
.row { display: flex; align-items: baseline; gap: 6px; }
.num { color: #4f46e5; font-weight: 600; }
.name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.where { margin: 2px 0 6px; color: #525252; font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
textarea { width: 100%; min-height: 38px; resize: vertical; padding: 6px 8px; border: 1px solid #e5e5e5; border-radius: 6px; font: inherit; color: inherit; background: #fff; }
textarea:focus { outline: 2px solid #4f46e533; border-color: #4f46e5; }
.foot { padding: 10px 12px; border-top: 1px solid #f0f0f0; display: grid; gap: 8px; }
.stats { color: #525252; font-variant-numeric: tabular-nums; }
.stats b { color: #111; font-weight: 600; }
.actions { display: flex; gap: 6px; }
button { font: inherit; color: inherit; background: #fff; border: 1px solid #e5e5e5; border-radius: 6px; padding: 4px 9px; cursor: pointer; }
button:hover { background: #fafafa; }
button.primary { background: #111; border-color: #111; color: #fff; flex: 1; }
button.primary:hover { background: #262626; }
button.ghost { border-color: transparent; padding: 2px 6px; color: #737373; }
button[aria-pressed="true"] { background: #eef2ff; border-color: #c7d2fe; color: #3730a3; }
.empty { color: #737373; padding: 10px 0; }
.verify { display: flex; align-items: center; gap: 8px; color: #525252; }
.verify span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.report { margin: 0; max-height: 180px; overflow: auto; padding: 8px; border-radius: 6px; background: #fafafa; border: 1px solid #f0f0f0; font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
`

const TEXT = {
  en: {
    on: 'Click elements to pin them. Esc stops.',
    off: (key: string) => `Pin mode off · ${key}`,
    empty: 'No pins yet.',
    placeholder: 'What should change?',
    copy: 'Copy prompt',
    copied: 'Copied',
    send: 'Send',
    sent: 'Sent',
    notSent: 'Not sent · copied',
    sendTitle: (url: string) => `Send to your agent through the pinpoint MCP server (${url})`,
    notSentTitle: (url: string) => `No pinpoint MCP server answered at ${url}, so the prompt was copied instead`,
    clear: 'Clear',
    remove: 'Remove pin',
    close: 'Close',
    pinMode: 'Pin',
    verify: 'Verify',
    verifyTitle: 'Measure the elements you last copied or sent again and show what changed',
    lastSent: (count: number) => `Last sent: ${count} element${count === 1 ? '' : 's'}`,
    // Odd entries are shown in bold
    tokens: (prompt: number, baseline: number, saving: number) => [
      '≈', prompt.toLocaleString('en'), ' tokens · ', `${saving}%`, ` fewer than the page markup (≈${baseline.toLocaleString('en')})`,
    ],
  },
  tr: {
    on: 'İşaretlemek için öğelere tıkla. Esc ile çık.',
    off: (key: string) => `İşaretleme kapalı · ${key}`,
    empty: 'Henüz işaret yok.',
    placeholder: 'Ne değişmeli?',
    copy: 'Promptu kopyala',
    copied: 'Kopyalandı',
    send: 'Gönder',
    sent: 'Gönderildi',
    notSent: 'Gönderilemedi · kopyalandı',
    sendTitle: (url: string) => `pinpoint MCP sunucusu üzerinden ajana gönder (${url})`,
    notSentTitle: (url: string) => `${url} adresinde pinpoint MCP sunucusu yanıt vermedi, prompt kopyalandı`,
    clear: 'Temizle',
    remove: 'İşareti kaldır',
    close: 'Kapat',
    pinMode: 'İşaretle',
    verify: 'Doğrula',
    verifyTitle: 'En son kopyalanan ya da gönderilen öğeleri yeniden ölç ve neyin değiştiğini göster',
    lastSent: (count: number) => `Son gönderilen: ${count} öğe`,
    tokens: (prompt: number, baseline: number, saving: number) => [
      '≈', prompt.toLocaleString('tr'), ' token · sayfa kodundan ', `%${saving}`, ` az (≈${baseline.toLocaleString('tr')})`,
    ],
  },
} satisfies Record<PromptLanguage, unknown>

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

async function copyText(doc: Document, text: string, fallbackParent: Node): Promise<boolean> {
  try {
    await doc.defaultView?.navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = doc.createElement('textarea')
    area.value = text
    fallbackParent.appendChild(area)
    area.select()
    const ok = doc.execCommand?.('copy') ?? false
    area.remove()
    return ok
  }
}

// How long one wait for the agent's verify_pins call lasts before the overlay asks again
const LISTEN_MS = 25_000

interface Sent {
  baselines: Baseline[]
  /** The pinned nodes, while this page still holds them */
  live?: Map<number, Element>
  /** Sent to the agent's server (not only copied), so its verify_pins calls are answered */
  viaAgent: boolean
}

function sessionStore(view: Window): Storage | undefined {
  try {
    return view.sessionStorage
  } catch {
    return undefined
  }
}

function restoreSent(storage: Pick<Storage, 'getItem'> | undefined, key: string): Sent | undefined {
  try {
    const raw = storage?.getItem(key)
    if (!raw) return undefined
    const data = JSON.parse(raw) as { baselines?: unknown; viaAgent?: unknown }
    const baselines = parseBaselines(data.baselines)
    return baselines.length ? { baselines, viaAgent: data.viaAgent === true } : undefined
  } catch {
    return undefined
  }
}

/** Adds the overlay to the page. Call once; the handle turns pin mode on and off and removes it. */
export function mountOverlay(options: OverlayOptions = {}): OverlayHandle {
  const doc = document
  const view = doc.defaultView ?? window
  const root = options.root ?? doc.body
  const hotkeyText = options.hotkey ?? 'Alt+Shift+P'
  const hotkey = parseHotkey(hotkeyText)
  const fetchText = options.fetchText ?? sameOriginFetch()
  const agent = options.agent === false ? undefined : (options.agent ?? DEFAULT_AGENT).replace(/\/+$/, '')
  let language: PromptLanguage = options.language ?? 'en'
  let active = false
  let panelOpen = false
  let hovered: Element | undefined
  const pins: Pin[] = []
  // What the last Copy or Send handed to the agent, for Verify
  const storage = options.storage === undefined ? sessionStore(view) : (options.storage ?? undefined)
  const storageKey = `pinpoint:sent:${view.location?.pathname ?? ''}`
  let sent: Sent | undefined = restoreSent(storage, storageKey)
  let lastReport: VerifyReport | undefined

  const host = doc.createElement('pinpoint-overlay')
  host.setAttribute('data-pinpoint', '')
  const shadow = host.attachShadow({ mode: 'open' })
  const sheet = el(doc, 'style', undefined, CSS)
  const layer = el(doc, 'div', 'layer')
  const box = el(doc, 'div', 'box')
  const tip = el(doc, 'div', 'tip')
  const marks = el(doc, 'div')
  const panel = el(doc, 'div', 'panel')
  panel.setAttribute('role', 'region')
  panel.setAttribute('aria-label', 'pinpoint')
  layer.append(box, tip, marks, panel)
  shadow.append(sheet, layer)
  doc.documentElement.append(host)

  const ours = (event: Event) => event.composedPath().includes(host)
  const targetOf = (event: Event): Element | undefined => {
    const first = event.composedPath()[0]
    const target = first instanceof view.Element ? first : undefined
    if (!target || !root.contains(target) || target === root) return undefined
    return target
  }

  // ---- highlight and markers -------------------------------------------------------------

  function placeBox(target: Element | undefined) {
    if (!target || !active) {
      box.style.display = 'none'
      tip.style.display = 'none'
      return
    }
    const rect = target.getBoundingClientRect()
    Object.assign(box.style, { display: 'block', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
    const pin = pins.find(p => p.el === target)
    const label = formatSource(pin?.source) || uniqueSelector(target, root)
    tip.textContent = `<${target.tagName.toLowerCase()}> ${label}`
    const top = rect.top > 26 ? rect.top - 24 : rect.bottom + 4
    Object.assign(tip.style, { display: 'block', left: `${Math.max(4, rect.left)}px`, top: `${top}px` })
  }

  function placeMarks() {
    marks.replaceChildren(
      ...pins.map((pin, index) => {
        const mark = el(doc, 'div', 'mark', String(index + 1))
        // Centred on the element's top-right corner, so the number never covers its text
        const rect = pin.el.getBoundingClientRect()
        mark.style.left = `${Math.min(rect.right, view.innerWidth - 12)}px`
        mark.style.top = `${Math.max(rect.top, 12)}px`
        return mark
      }),
    )
  }

  let frame: ReturnType<typeof setTimeout> | number | undefined
  const nextFrame = (callback: () => void) =>
    typeof view.requestAnimationFrame === 'function' ? view.requestAnimationFrame(callback) : setTimeout(callback, 16)
  function schedulePlace() {
    if (frame) return
    frame = nextFrame(() => {
      frame = undefined
      placeMarks()
      placeBox(hovered)
    })
  }

  // ---- panel ---------------------------------------------------------------------------

  let copyLabelTimer: ReturnType<typeof setTimeout> | undefined
  let sendLabelTimer: ReturnType<typeof setTimeout> | undefined

  /** Posts the prompt to the pinpoint MCP server. Never throws: false means it was not taken. */
  async function sendPrompt(prompt: string): Promise<boolean> {
    const post = typeof view.fetch === 'function' ? view.fetch.bind(view) : globalThis.fetch
    if (!agent || !post) return false
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 3000)
    try {
      const res = await post(`${agent}/pins`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, url: view.location?.href ?? '', title: doc.title, count: pins.length, language }),
        signal: abort.signal,
      })
      if (res.ok) options.onSend?.(prompt)
      return res.ok
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }
  // The line under each pin that shows its source, updated in place when a source map resolves
  const whereLines = new Map<Pin, HTMLElement>()
  const stats = el(doc, 'div', 'stats')

  function promptNow(): string {
    // Read the elements again now: styles change (hover, state) after a pin is made
    const snapshots = pins.filter(pin => pin.el.isConnected).map(pin => snapshotPin(pin.el, root, pin.note, options.reactSource === false ? null : pin.source))
    return buildPrompt(snapshots, language)
  }

  // ---- verification --------------------------------------------------------------------

  /** How the pins look right now, numbered as in the prompt, to compare against after the edit */
  function takeSent(viaAgent: boolean): Sent {
    const live = new Map<number, Element>()
    const baselines = pins
      .filter(pin => pin.el.isConnected)
      .map((pin, index) => {
        live.set(index + 1, pin.el)
        return takeBaseline(pin.el, root, pin.note, index + 1)
      })
    return { baselines, live, viaAgent }
  }

  function commitSent(next: Sent) {
    // Copied after an earlier Send: the agent's server is still the one to listen to
    sent = { ...next, viaAgent: next.viaAgent || Boolean(sent?.viaAgent) }
    lastReport = undefined
    try {
      storage?.setItem(storageKey, JSON.stringify({ baselines: sent.baselines, viaAgent: sent.viaAgent }))
    } catch {
      // Storage full or blocked: Verify still works until the page reloads
    }
    if (sent.viaAgent) void listenForChecks()
  }

  function runVerify(expect: Expectation[] = []): VerifyReport | undefined {
    if (!sent) return undefined
    const report = verifyPins(sent.baselines, root, { live: sent.live, expect })
    lastReport = report
    options.onVerify?.(report)
    renderPanel()
    return report
  }

  /** Hands a report to the agent's server: the answer to verify_pins, or the latest manual check */
  async function postReport(report: VerifyReport | undefined, id?: number): Promise<void> {
    const post = typeof view.fetch === 'function' ? view.fetch.bind(view) : globalThis.fetch
    if (!agent || !post) return
    const text = report ? formatReport(report, language) : 'Nothing was sent from this page yet, so there is nothing to verify.'
    const summary = report && { changed: report.changed, unchanged: report.unchanged, missing: report.missing, passed: report.passed, failed: report.failed }
    try {
      await post(`${agent}/verify/report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, text, summary, url: view.location?.href ?? '' }),
        signal: AbortSignal.timeout?.(3000),
      })
    } catch {
      // The server went away; the report is still on screen
    }
  }

  // While the pins are with the agent, wait for its verify_pins calls (a long poll, so the server
  // answers when the agent asks). Stops after a few failures, e.g. when the server is not running.
  let listening: AbortController | undefined
  async function listenForChecks() {
    const get = typeof view.fetch === 'function' ? view.fetch.bind(view) : globalThis.fetch
    if (!agent || !get || listening) return
    const abort = new AbortController()
    listening = abort
    const pause = (ms: number) => new Promise<void>(resolve => {
      const timer = setTimeout(resolve, ms)
      abort.signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
    })
    let failures = 0
    while (!abort.signal.aborted && failures < 3) {
      const started = Date.now()
      try {
        const res = await get(`${agent}/verify/next?timeout=${LISTEN_MS}`, { signal: abort.signal })
        if (res.status === 200) {
          const request = (await res.json()) as { id?: unknown; expect?: unknown }
          const report = runVerify(parseExpectations(request.expect))
          await postReport(report, typeof request.id === 'number' ? request.id : undefined)
          failures = 0
        } else if (res.status === 204) {
          failures = 0
        } else {
          // An older server without /verify, or one that refuses this page: stop asking
          break
        }
      } catch {
        if (abort.signal.aborted) break
        failures++
        await pause(1000 * failures)
      }
      // Never spin: an answer that came back at once waits a moment before the next ask
      if (Date.now() - started < 1000) await pause(1000)
    }
    if (listening === abort) listening = undefined
  }

  let baselineTokens = 0
  function updateStats() {
    if (pins.length === 0) {
      stats.textContent = ''
      return
    }
    const prompt = estimateTokens(promptNow())
    const baseline = baselineTokens + estimateTokens(pins.map(pin => pin.note).join('\n'))
    const parts = TEXT[language].tokens(prompt, baseline, savingsPercent(prompt, baseline))
    stats.replaceChildren(...parts.map((part, index) => (index % 2 ? el(doc, 'b', undefined, part) : doc.createTextNode(part))))
  }

  function renderPanel() {
    const words = TEXT[language]
    panel.classList.toggle('open', panelOpen)
    if (!panelOpen) return

    const head = el(doc, 'div', 'head')
    head.append(el(doc, 'span', 'title', 'pinpoint'), el(doc, 'span', 'hint', active ? words.on : words.off(hotkeyText)))
    const mode = el(doc, 'button', undefined, words.pinMode)
    mode.setAttribute('aria-pressed', String(active))
    mode.addEventListener('click', () => setActive(!active))
    const lang = el(doc, 'button', 'ghost', language === 'en' ? 'TR' : 'EN')
    lang.setAttribute('aria-label', language === 'en' ? 'Türkçe' : 'English')
    lang.addEventListener('click', () => {
      language = language === 'en' ? 'tr' : 'en'
      renderPanel()
    })
    const close = el(doc, 'button', 'ghost', '×')
    close.setAttribute('aria-label', words.close)
    close.addEventListener('click', () => {
      setActive(false)
      panelOpen = false
      renderPanel()
    })
    head.append(mode, lang, close)

    const list = el(doc, 'div', 'list')
    whereLines.clear()
    if (pins.length === 0) list.append(el(doc, 'div', 'empty', words.empty))
    pins.forEach((pin, index) => {
      const item = el(doc, 'div', 'pin')
      const row = el(doc, 'div', 'row')
      const text = (pin.el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
      row.append(el(doc, 'span', 'num', String(index + 1)), el(doc, 'span', 'name', `<${pin.el.tagName.toLowerCase()}>${text ? ` "${text}"` : ''}`))
      const remove = el(doc, 'button', 'ghost', '×')
      remove.setAttribute('aria-label', words.remove)
      remove.addEventListener('click', () => removePin(pin.el))
      row.append(remove)
      const where = el(doc, 'div', 'where', formatSource(pin.source) || uniqueSelector(pin.el, root))
      whereLines.set(pin, where)
      const note = el(doc, 'textarea')
      note.placeholder = words.placeholder
      note.value = pin.note
      note.addEventListener('input', () => {
        pin.note = note.value
        updateStats()
      })
      item.append(row, where, note)
      list.append(item)
    })

    const foot = el(doc, 'div', 'foot')
    const actions = el(doc, 'div', 'actions')
    const copy = el(doc, 'button', 'primary', words.copy)
    copy.disabled = pins.length === 0
    copy.addEventListener('click', async () => {
      const prompt = promptNow()
      if (!prompt) return
      const snapshot = takeSent(false)
      if (await copyText(doc, prompt, shadow)) {
        commitSent(snapshot)
        copy.textContent = words.copied
        clearTimeout(copyLabelTimer)
        copyLabelTimer = setTimeout(() => (copy.textContent = words.copy), 1500)
        options.onCopy?.(prompt)
      }
    })
    actions.append(copy)
    if (agent) {
      const sendButton = el(doc, 'button', 'send', words.send)
      sendButton.title = words.sendTitle(agent)
      sendButton.disabled = pins.length === 0
      sendButton.addEventListener('click', async () => {
        const prompt = promptNow()
        if (!prompt) return
        sendButton.disabled = true
        const snapshot = takeSent(true)
        const delivered = await sendPrompt(prompt)
        // Nothing took it: copy instead, so the pins are never lost
        const copied = !delivered && (await copyText(doc, prompt, shadow))
        if (copied) options.onCopy?.(prompt)
        if (delivered || copied) commitSent({ ...snapshot, viaAgent: delivered })
        sendButton.disabled = false
        sendButton.textContent = delivered ? words.sent : copied ? words.notSent : words.send
        sendButton.title = delivered || !copied ? words.sendTitle(agent) : words.notSentTitle(agent)
        clearTimeout(sendLabelTimer)
        sendLabelTimer = setTimeout(() => {
          sendButton.textContent = words.send
          sendButton.title = words.sendTitle(agent)
        }, delivered ? 1500 : 4000)
      })
      actions.append(sendButton)
    }
    const clearButton = el(doc, 'button', undefined, words.clear)
    clearButton.addEventListener('click', () => clear())
    actions.append(clearButton)
    foot.append(stats, actions)

    if (sent) {
      const row = el(doc, 'div', 'verify')
      row.append(el(doc, 'span', undefined, lastReport ? summarizeReport(lastReport, language) : words.lastSent(sent.baselines.length)))
      const verifyButton = el(doc, 'button', 'verify-button', words.verify)
      verifyButton.title = words.verifyTitle
      verifyButton.addEventListener('click', () => {
        const report = runVerify()
        if (report && sent?.viaAgent) void postReport(report)
      })
      row.append(verifyButton)
      foot.append(row)
      if (lastReport) foot.append(el(doc, 'pre', 'report', formatReport(lastReport, language)))
    }

    panel.replaceChildren(head, list, foot)
    updateStats()
  }

  // ---- pins ----------------------------------------------------------------------------

  function refresh() {
    baselineTokens = estimateTokens(root.outerHTML)
    renderPanel()
    schedulePlace()
  }

  function addPin(target: Element) {
    const pin: Pin = { el: target, note: '' }
    pins.push(pin)
    panelOpen = true
    refresh()
    if (options.reactSource !== false) {
      resolveReactSource(target, fetchText)
        .then(source => {
          if (!source || !pins.includes(pin)) return
          pin.source = source
          const where = whereLines.get(pin)
          if (where) where.textContent = formatSource(source) || uniqueSelector(pin.el, root)
          updateStats()
        })
        .catch(() => undefined)
    }
    // Put the cursor in the new note, unless the user is pinning several in a row
    const notes = panel.querySelectorAll('textarea')
    notes[notes.length - 1]?.focus({ preventScroll: true })
  }

  function removePin(target: Element) {
    const index = pins.findIndex(pin => pin.el === target)
    if (index >= 0) pins.splice(index, 1)
    refresh()
  }

  function clear() {
    pins.length = 0
    refresh()
  }

  // ---- events --------------------------------------------------------------------------

  const swallow = (event: Event) => {
    if (!active || ours(event) || !targetOf(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  const onMove = (event: Event) => {
    if (!active) return
    hovered = ours(event) ? undefined : targetOf(event)
    schedulePlace()
  }

  const onClick = (event: Event) => {
    if (!active || ours(event)) return
    const target = targetOf(event)
    if (!target) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (pins.some(pin => pin.el === target)) removePin(target)
    else addPin(target)
  }

  const onKey = (event: KeyboardEvent) => {
    if (matchesHotkey(event, hotkey)) {
      event.preventDefault()
      setActive(!active)
    } else if (event.key === 'Escape' && active) {
      setActive(false)
    }
  }

  const onScroll = () => schedulePlace()

  const blocked = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick', 'dblclick', 'contextmenu', 'submit']
  view.addEventListener('pointermove', onMove, true)
  view.addEventListener('click', onClick, true)
  blocked.forEach(type => view.addEventListener(type, swallow, true))
  view.addEventListener('keydown', onKey, true)
  view.addEventListener('scroll', onScroll, true)
  view.addEventListener('resize', onScroll)

  function setActive(on: boolean) {
    active = on
    if (on) panelOpen = true
    else hovered = undefined
    doc.documentElement.style.cursor = on ? 'crosshair' : ''
    renderPanel()
    schedulePlace()
  }

  if (options.active) setActive(true)
  // Pins were sent to the agent before a full reload: keep answering its verify_pins calls
  if (sent?.viaAgent) void listenForChecks()

  return {
    get active() {
      return active
    },
    setActive,
    toggle: () => setActive(!active),
    prompt: promptNow,
    send: async () => {
      const prompt = promptNow()
      if (!prompt) return false
      const snapshot = takeSent(true)
      const ok = await sendPrompt(prompt)
      if (ok) commitSent(snapshot)
      return ok
    },
    pinCount: () => pins.length,
    verify: expect => runVerify(expect ?? []),
    clear,
    destroy() {
      setActive(false)
      view.removeEventListener('pointermove', onMove, true)
      view.removeEventListener('click', onClick, true)
      blocked.forEach(type => view.removeEventListener(type, swallow, true))
      view.removeEventListener('keydown', onKey, true)
      view.removeEventListener('scroll', onScroll, true)
      view.removeEventListener('resize', onScroll)
      if (typeof frame === 'number' && typeof view.cancelAnimationFrame === 'function') view.cancelAnimationFrame(frame)
      else if (frame) clearTimeout(frame)
      clearTimeout(copyLabelTimer)
      clearTimeout(sendLabelTimer)
      listening?.abort()
      host.remove()
    },
  }
}
