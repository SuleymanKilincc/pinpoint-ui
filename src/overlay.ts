// A drop-in overlay for any running app: press the hotkey, click elements to pin them, write what
// should change, copy one prompt. It lives in its own shadow root so the app's CSS cannot reach
// it and it never shows up in the app's markup, selectors or token counts.

import { buildPrompt, pageUsesTailwind, snapshotPin, type PromptLanguage } from './prompt.ts'
import { formatSource, type SourceInfo } from './source.ts'
import { resolveReactSource, sameOriginFetch, type FetchText } from './sourcemap.ts'
import { estimateTokens, savingsPercent } from './tokens.ts'
import { uniqueSelector } from './dom.ts'
import { canCaptureTab, estimateImageTokens, fitImages, ScreenshotError, startTabCapture, type PinImage, type ScreenshotProblem, type TabCapture } from './screenshot.ts'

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
  onSend?: (prompt: string, images: PinImage[]) => void
  /** How the tab is captured for screenshots. Default: startTabCapture (the browser's getDisplayMedia) */
  captureTab?: () => Promise<TabCapture>
  /**
   * Send a cropped screenshot of each pinned element with the prompt (Send only; Copy stays
   * text). The browser asks once to share this tab. Off by default: images cost tokens.
   */
  screenshots?: boolean
  /** Whether the app uses Tailwind CSS, which the prompt then names. Default: read from the page's styles */
  tailwind?: boolean
}

export const DEFAULT_AGENT = 'http://127.0.0.1:7337'

export interface OverlayHandle {
  readonly active: boolean
  setActive(on: boolean): void
  toggle(): void
  /** The prompt for the current pins, read from the live page now */
  prompt(): string
  /**
   * Sends the prompt to the agent's server, with screenshots when they are on (call it from a
   * click: sharing the tab needs a user gesture). Resolves false when nothing took it.
   */
  send(): Promise<boolean>
  pinCount(): number
  clear(): void
  destroy(): void
}

interface Pin {
  el: Element
  /** Found again by this when the app re-renders and replaces the element */
  selector: string
  /** How the element and its parent looked when pinned, to check a node found again is the same one */
  looks: string
  parentLooks: string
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
.pin.gone .name, .pin.gone .where { color: #a3a3a3; text-decoration: line-through; }
button:disabled { opacity: 0.4; cursor: default; }
`

const TEXT = {
  en: {
    on: 'Click to pin. ↑ (Alt+↑ while typing) picks the parent. Esc stops.',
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
    moveUp: 'Move up',
    gone: 'not on the page now; left out of the prompt',
    close: 'Close',
    pinMode: 'Pin',
    shots: 'Images',
    shotsTitle: 'Send a screenshot of each pinned element too. Your browser asks once to share this tab.',
    imageTokens: (tokens: number) => ` · images ≈${tokens.toLocaleString('en')} more`,
    sentNoImages: 'Sent · no images',
    shotProblem: {
      unsupported: 'This browser cannot share a tab, so no images were sent.',
      denied: 'Tab sharing was not allowed, so no images were sent.',
      'wrong-surface': 'Share this tab (not another tab, a window or the screen) to send images.',
      'too-big': 'Some screenshots were too large or too many, so they were left out.',
      refused: 'The server did not take the images, so only the text was sent.',
      failed: 'The screenshots failed, so no images were sent.',
    } satisfies Record<ScreenshotProblem, string>,
    // Odd entries are shown in bold
    tokens: (prompt: number, baseline: number, saving: number) => [
      '≈', prompt.toLocaleString('en'), ' tokens · ', `${saving}%`, ` fewer than the page markup (≈${baseline.toLocaleString('en')})`,
    ],
  },
  tr: {
    on: 'Tıklayıp işaretle. ↑ (yazarken Alt+↑) üst öğeyi seçer. Esc ile çık.',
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
    moveUp: 'Yukarı taşı',
    gone: 'şu an sayfada yok; prompta eklenmiyor',
    close: 'Kapat',
    pinMode: 'İşaretle',
    shots: 'Görsel',
    shotsTitle: 'Her işaretli öğenin ekran görüntüsünü de gönder. Tarayıcı bir kez bu sekmeyi paylaşmak için izin ister.',
    imageTokens: (tokens: number) => ` · görseller ≈${tokens.toLocaleString('tr')} ek`,
    sentNoImages: 'Gönderildi · görselsiz',
    shotProblem: {
      unsupported: 'Bu tarayıcı sekme paylaşamıyor, görsel gönderilmedi.',
      denied: 'Sekme paylaşımına izin verilmedi, görsel gönderilmedi.',
      'wrong-surface': 'Görsel için bu sekmeyi paylaş (başka sekme, pencere ya da ekran değil).',
      'too-big': 'Bazı ekran görüntüleri çok büyük ya da çok fazlaydı, gönderilmedi.',
      refused: 'Sunucu görselleri almadı, yalnızca metin gönderildi.',
      failed: 'Ekran görüntüsü alınamadı, görsel gönderilmedi.',
    } satisfies Record<ScreenshotProblem, string>,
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

const squash = (text: string | null | undefined, max: number) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** How a pin is named in the panel: its tag and the start of its text */
function rowName(node: Element): string {
  const text = squash(node.textContent, 40)
  return `<${node.tagName.toLowerCase()}>${text ? ` "${text}"` : ''}`
}

/** Tag, classes and text: enough to tell whether a node found again is the element that was pinned */
function looksOf(node: Element | null): string {
  if (!node) return ''
  return `${node.tagName}|${squash(node.getAttribute('class'), 300)}|${squash(node.textContent, 200)}`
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
  // What the pointer is over, and the children left behind by ↑ (so ↓ can go back)
  let pointed: Element | undefined
  const trail: Element[] = []
  const pins: Pin[] = []
  const captureTab = options.captureTab ?? (() => startTabCapture(view as Window & typeof globalThis))
  const canShoot = Boolean(agent) && (Boolean(options.captureTab) || canCaptureTab(view))
  let screenshots = canShoot && options.screenshots === true
  let capture: TabCapture | undefined
  // Counts Images-off and destroy, so a share that finishes after them is stopped at once
  let captureGeneration = 0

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

  /**
   * The pin's element now: the same node, or the one its selector finds after a re-render, if that
   * one is plainly the same element. The element itself must be named (a class, an id, an
   * attribute), not only counted among its siblings, and look as it did: same tag, classes and
   * text. When the selector counts siblings further up, the parent must look the same too, so a
   * removed card never hands its pin to the next card's identical button.
   */
  function live(pin: Pin): Element | undefined {
    if (pin.el.isConnected && root.contains(pin.el)) return pin.el
    const own = pin.selector.split(' > ').pop() ?? ''
    if (!pin.selector || own.includes(':nth-of-type(')) return undefined
    const matches = root.querySelectorAll(pin.selector)
    const found = matches.length === 1 ? matches[0] : undefined
    if (!found || found === root || pins.some(other => other !== pin && other.el === found)) return undefined
    if (looksOf(found) !== pin.looks) return undefined
    if (pin.selector.includes(':nth-of-type(') && looksOf(found.parentElement) !== pin.parentLooks) return undefined
    pin.el = found
    return found
  }

  /** The pins whose element is on the page now, numbered [1], [2] ... as the prompt numbers them */
  const present = () => pins.filter(pin => live(pin))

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
      ...present().map((pin, index) => {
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
  /** What the panel shows for the pins, so a re-render that changes it (nodes, text) redraws it */
  let shownState = ''
  const nodeIds = new WeakMap<Element, number>()
  let nextNodeId = 1
  function panelState(): string {
    return pins
      .map(pin => {
        const node = live(pin)
        if (!node) return '-'
        if (!nodeIds.has(node)) nodeIds.set(node, nextNodeId++)
        return `${nodeIds.get(node)}:${rowName(node)}`
      })
      .join('\n')
  }
  function pinsChanged(): boolean {
    const now = panelState()
    const changed = now !== shownState
    shownState = now
    return changed
  }

  function schedulePlace() {
    if (frame) return
    frame = nextFrame(() => {
      frame = undefined
      if (pinsChanged() && panelOpen) renderPanel(true)
      placeMarks()
      placeBox(hovered)
    })
  }

  // The app re-renders: pins may now point at new nodes or none, or change text, class or size, so
  // markers and the panel follow. Calls are batched to one per frame.
  const observer = typeof view.MutationObserver === 'function' ? new view.MutationObserver(() => pins.length && schedulePlace()) : undefined
  observer?.observe(root, { childList: true, subtree: true, attributes: true, characterData: true })

  // ---- panel ---------------------------------------------------------------------------

  let copyLabelTimer: ReturnType<typeof setTimeout> | undefined
  let sendLabelTimer: ReturnType<typeof setTimeout> | undefined

  /**
   * Posts the prompt to the pinpoint MCP server. Never throws: 'offline' means nothing answered,
   * 'refused' that the server answered but did not take it.
   */
  async function sendPrompt(prompt: string, images: PinImage[] = []): Promise<'sent' | 'refused' | 'offline'> {
    const post = typeof view.fetch === 'function' ? view.fetch.bind(view) : globalThis.fetch
    if (!agent || !post) return 'offline'
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), 3000)
    try {
      const res = await post(`${agent}/pins`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, url: view.location?.href ?? '', title: doc.title, count: present().length, language, ...(images.length ? { images } : {}) }),
        signal: abort.signal,
      })
      if (res.ok) options.onSend?.(prompt, images)
      return res.ok ? 'sent' : 'refused'
    } catch {
      return 'offline'
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Crops each pinned element out of the shared tab. The first call asks to share the tab, so it
   * must run inside the click: startTabCapture is called before anything is awaited.
   */
  async function captureImages(shown: Pin[]): Promise<PinImage[]> {
    if (!capture?.live) {
      // Images may be turned off, or the overlay removed, while the browser's picker is open:
      // then the stream that arrives is stopped at once instead of staying shared
      const ask = captureGeneration
      const started = await captureTab()
      if (ask !== captureGeneration || !screenshots) {
        started.stop()
        throw new ScreenshotError('failed', 'Images were turned off while the tab was being shared')
      }
      capture = started
    }
    const current = capture
    // Images off or the overlay removed during a shot: nothing taken from this share goes out
    const generation = captureGeneration
    const stillOn = () => {
      if (generation !== captureGeneration || !screenshots) throw new ScreenshotError('failed', 'Images were turned off')
    }
    // Scrolling a pin into view can move the window and any scrolling panel around it: put them back
    const scrolled = new Map<Element | Window, [number, number]>([[view, [view.scrollX, view.scrollY]]])
    // The highlight, the numbers and the panel stay out of the pictures
    layer.style.visibility = 'hidden'
    const now = () => view.performance?.now() ?? Date.now()
    // Frames captured before this still show the overlay
    const hidden = now()
    const images: PinImage[] = []
    try {
      for (const [index, pin] of shown.entries()) {
        const target = live(pin)
        if (!target) continue
        let after = hidden
        const rect = target.getBoundingClientRect()
        if (rect.top < 0 || rect.left < 0 || rect.bottom > view.innerHeight || rect.right > view.innerWidth) {
          const boxes: (Element | Window)[] = [view]
          for (let box = target.parentElement; box; box = box.parentElement) {
            if (box.scrollTop || box.scrollLeft || box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth) {
              boxes.push(box)
              if (!scrolled.has(box)) scrolled.set(box, [box.scrollLeft, box.scrollTop])
            }
          }
          const where = () => boxes.map(box => (box === view ? `${view.scrollX},${view.scrollY}` : `${(box as Element).scrollLeft},${(box as Element).scrollTop}`)).join(';')
          const before = where()
          target.scrollIntoView?.({ block: 'center', inline: 'center' })
          // A frame from before the scroll would be cropped at the pin's new place: only one
          // captured after the scroll will do. When nothing moved, the earlier frames are right.
          if (where() !== before) after = now()
        }
        const image = await current.shoot(target, index + 1, { after })
        stillOn()
        if (image) images.push(image)
      }
    } finally {
      for (const [box, [x, y]] of scrolled) {
        if (box === view) {
          if (view.scrollX !== x || view.scrollY !== y) view.scrollTo(x, y)
        } else {
          const el = box as Element
          if (el.scrollLeft !== x) el.scrollLeft = x
          if (el.scrollTop !== y) el.scrollTop = y
        }
      }
      layer.style.visibility = ''
    }
    return images
  }

  function stopCapture() {
    captureGeneration++
    capture?.stop()
    capture = undefined
  }

  /** Send with screenshots when they are on. A failed screenshot never stops the text going out. */
  async function sendNow(prompt: string): Promise<{ sent: boolean; problem?: ScreenshotProblem }> {
    let images: PinImage[] = []
    let problem: ScreenshotProblem | undefined
    if (screenshots) {
      try {
        // Only what the server takes: one image too many would make it refuse the text too
        const fitted = fitImages(await captureImages(present()))
        images = fitted.images
        if (fitted.dropped) problem = 'too-big'
      } catch (error) {
        problem = error instanceof ScreenshotError ? error.problem : 'failed'
      }
    }
    // Turned off after the shots were taken: send the text alone
    if (!screenshots) images = []
    let result = await sendPrompt(prompt, images)
    if (result === 'refused' && images.length) {
      // An older server, or images it would not take: the text still goes
      result = await sendPrompt(prompt)
      if (result === 'sent') problem = 'refused'
    }
    // When even the text was not taken, that is what the button reports, not the images
    return { sent: result === 'sent', problem: result === 'sent' ? problem : undefined }
  }
  // The line under each pin that shows its source, updated in place when a source map resolves
  const whereLines = new Map<Pin, HTMLElement>()
  const stats = el(doc, 'div', 'stats')

  function promptNow(): string {
    // Read the elements again now: styles change (hover, state) after a pin is made
    const snapshots = present().map(pin => snapshotPin(pin.el, root, pin.note, options.reactSource === false ? null : pin.source))
    return buildPrompt(snapshots, language, { tailwind: options.tailwind ?? pageUsesTailwind(doc) })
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
    if (screenshots) {
      // Measured from the boxes as they are now; the real crops are the same size or smaller
      const viewport = { width: view.innerWidth, height: view.innerHeight }
      const images = present().reduce((sum, pin) => sum + estimateImageTokens(pin.el.getBoundingClientRect(), viewport), 0)
      stats.append(doc.createTextNode(TEXT[language].imageTokens(images)))
    }
  }

  /** The note box of each pin, so a redraw while typing can put the cursor back */
  const noteBoxes = new Map<Pin, HTMLTextAreaElement>()

  function renderPanel(keepFocus = false) {
    const words = TEXT[language]
    panel.classList.toggle('open', panelOpen)
    if (!panelOpen) return
    const typing = keepFocus ? [...noteBoxes].find(([, box]) => box === shadow.activeElement) : undefined
    const caret = typing ? [typing[1].selectionStart, typing[1].selectionEnd] : undefined
    noteBoxes.clear()
    const shown = present()
    shownState = panelState()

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
      // Numbers match the prompt and the markers; a pin whose element left the page has none
      const number = shown.indexOf(pin) + 1
      const item = el(doc, 'div', number ? 'pin' : 'pin gone')
      const row = el(doc, 'div', 'row')
      row.append(el(doc, 'span', 'num', number ? String(number) : '–'), el(doc, 'span', 'name', rowName(pin.el)))
      const up = el(doc, 'button', 'ghost up', '↑')
      up.setAttribute('aria-label', words.moveUp)
      up.disabled = index === 0
      up.addEventListener('click', () => movePin(index, index - 1))
      const remove = el(doc, 'button', 'ghost remove', '×')
      remove.setAttribute('aria-label', words.remove)
      remove.addEventListener('click', () => removePin(pin))
      row.append(up, remove)
      const where = el(doc, 'div', 'where', number ? formatSource(pin.source) || pin.selector : words.gone)
      whereLines.set(pin, where)
      const note = el(doc, 'textarea')
      note.placeholder = words.placeholder
      note.value = pin.note
      note.addEventListener('input', () => {
        pin.note = note.value
        updateStats()
      })
      noteBoxes.set(pin, note)
      item.append(row, where, note)
      list.append(item)
    })

    const foot = el(doc, 'div', 'foot')
    const actions = el(doc, 'div', 'actions')
    const copy = el(doc, 'button', 'primary', words.copy)
    copy.disabled = shown.length === 0
    copy.addEventListener('click', async () => {
      const prompt = promptNow()
      if (!prompt) return
      if (await copyText(doc, prompt, shadow)) {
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
      sendButton.disabled = shown.length === 0
      sendButton.addEventListener('click', async () => {
        const prompt = promptNow()
        if (!prompt) return
        sendButton.disabled = true
        const { sent, problem } = await sendNow(prompt)
        // Nothing took it: copy instead, so the pins are never lost
        const copied = !sent && (await copyText(doc, prompt, shadow))
        if (copied) options.onCopy?.(prompt)
        sendButton.disabled = false
        sendButton.textContent = sent ? (problem ? words.sentNoImages : words.sent) : copied ? words.notSent : words.send
        sendButton.title = sent ? (problem ? words.shotProblem[problem] : words.sendTitle(agent)) : copied ? words.notSentTitle(agent) : words.sendTitle(agent)
        clearTimeout(sendLabelTimer)
        sendLabelTimer = setTimeout(() => {
          sendButton.textContent = words.send
          sendButton.title = words.sendTitle(agent)
        }, sent && !problem ? 1500 : 4000)
      })
      actions.append(sendButton)
    }
    if (canShoot) {
      const shots = el(doc, 'button', 'shots', words.shots)
      shots.title = words.shotsTitle
      shots.setAttribute('aria-pressed', String(screenshots))
      shots.addEventListener('click', () => {
        screenshots = !screenshots
        if (!screenshots) stopCapture()
        renderPanel()
      })
      actions.append(shots)
    }
    const clearButton = el(doc, 'button', undefined, words.clear)
    clearButton.addEventListener('click', () => clear())
    actions.append(clearButton)
    foot.append(stats, actions)

    panel.replaceChildren(head, list, foot)
    updateStats()
    const again = typing && noteBoxes.get(typing[0])
    if (again && caret) {
      again.focus({ preventScroll: true })
      again.setSelectionRange(caret[0] ?? 0, caret[1] ?? 0)
    }
  }

  // ---- pins ----------------------------------------------------------------------------

  function refresh() {
    baselineTokens = estimateTokens(root.outerHTML)
    renderPanel()
    schedulePlace()
  }

  function addPin(target: Element) {
    const pin: Pin = { el: target, selector: uniqueSelector(target, root), looks: looksOf(target), parentLooks: looksOf(target.parentElement), note: '' }
    pins.push(pin)
    panelOpen = true
    refresh()
    if (options.reactSource !== false) {
      resolveReactSource(target, fetchText)
        .then(source => {
          if (!source || !pins.includes(pin)) return
          pin.source = source
          const where = whereLines.get(pin)
          if (where && live(pin)) where.textContent = formatSource(source) || pin.selector
          updateStats()
        })
        .catch(() => undefined)
    }
    // Put the cursor in the new note, unless the user is pinning several in a row
    const notes = panel.querySelectorAll('textarea')
    notes[notes.length - 1]?.focus({ preventScroll: true })
  }

  function removePin(pin: Pin) {
    const index = pins.indexOf(pin)
    if (index >= 0) pins.splice(index, 1)
    refresh()
  }

  function movePin(from: number, to: number) {
    if (to < 0 || to >= pins.length) return
    const [pin] = pins.splice(from, 1)
    pins.splice(to, 0, pin)
    refresh()
  }

  function togglePin(target: Element) {
    const pinned = pins.find(pin => live(pin) === target)
    if (pinned) removePin(pinned)
    else addPin(target)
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
    const target = ours(event) ? undefined : targetOf(event)
    // Small moves over the same element keep a parent picked with ↑
    if (target !== pointed) {
      pointed = target
      hovered = target
      trail.length = 0
    }
    schedulePlace()
  }

  const onClick = (event: Event) => {
    if (!active || ours(event)) return
    const target = targetOf(event)
    if (!target) return
    event.preventDefault()
    event.stopImmediatePropagation()
    // A parent picked with ↑ wins over the element under the pointer
    togglePin(hovered && hovered.contains(target) ? hovered : target)
    // The next pick starts again from what is under the pointer
    pointed = hovered = target
    trail.length = 0
  }

  const onKey = (event: KeyboardEvent) => {
    if (matchesHotkey(event, hotkey)) {
      event.preventDefault()
      setActive(!active)
    } else if (event.key === 'Escape' && active) {
      setActive(false)
    } else if (active && hovered && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      // ↑ / ↓ walk up to the parent and back, Enter pins. In a note they need Alt, so typing works.
      const typing = ours(event)
      if (typing !== event.altKey) return
      if (event.key === 'ArrowUp') {
        const parent = hovered.parentElement
        if (!parent || parent === root || !root.contains(parent)) return
        trail.push(hovered)
        hovered = parent
      } else if (event.key === 'ArrowDown') {
        const child = trail.pop()
        if (!child) return
        hovered = child
      } else if (event.key === 'Enter' && !typing) {
        togglePin(hovered)
      } else {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      schedulePlace()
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
    else {
      hovered = undefined
      pointed = undefined
      trail.length = 0
    }
    doc.documentElement.style.cursor = on ? 'crosshair' : ''
    renderPanel()
    schedulePlace()
  }

  if (options.active) setActive(true)

  return {
    get active() {
      return active
    },
    setActive,
    toggle: () => setActive(!active),
    prompt: promptNow,
    send: async () => {
      const prompt = promptNow()
      return prompt ? (await sendNow(prompt)).sent : false
    },
    pinCount: () => present().length,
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
      stopCapture()
      observer?.disconnect()
      host.remove()
    },
  }
}
