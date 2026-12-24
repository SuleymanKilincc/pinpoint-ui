// Element screenshots with nothing but the browser: the Screen Capture API (getDisplayMedia)
// shares this tab as a video stream, one frame is drawn to a canvas and each pinned element is
// cut out of it. The browser asks the user once which tab to share; nothing is downloaded and no
// library draws the page again. The cost is that permission prompt, so screenshots are opt-in.
//
// Images cost tokens too. Claude counts one visual token per 28×28 pixel patch, so a crop is kept
// at CSS-pixel size (never the 2× retina size) and its long side is capped.

export interface PinImage {
  /** The pin's number in the prompt: [1], [2] ... */
  pin: number
  mimeType: 'image/webp' | 'image/png' | 'image/jpeg'
  /** Base64, without the data: prefix */
  data: string
  width: number
  height: number
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface CropPlan {
  /** The area to cut from the video frame, in frame pixels */
  sx: number
  sy: number
  sw: number
  sh: number
  /** The image's size */
  width: number
  height: number
}

export interface CropOptions {
  /** Room around the element, in CSS pixels, so the agent sees what it sits next to. Default 8 */
  padding?: number
  /** The image's long side is at most this many pixels. Default 800 */
  maxSide?: number
}

export interface ShotOptions extends CropOptions {
  /**
   * A `performance.now()` time: only a frame the browser captured after it is used, so the shot
   * cannot show the page as it was before the overlay hid itself. Default: when shoot is called.
   */
  after?: number
  /**
   * When no frame newer than `after` comes within a second (the page did not change, so the
   * browser sent none), a frame captured after this earlier time is still right.
   */
  orAfter?: number
}

export const DEFAULT_PADDING = 8
export const DEFAULT_MAX_SIDE = 800
/** What the pinpoint MCP server takes per send; the overlay leaves out what would go past it */
export const MAX_IMAGES = 12
export const MAX_IMAGE_BASE64 = 512 * 1024
export const MAX_IMAGES_BASE64_TOTAL = 5 * 1024 * 1024

/** The screenshots that fit the server's limits, in pin order, and whether any were left out */
export function fitImages(images: PinImage[]): { images: PinImage[]; dropped: number } {
  const kept: PinImage[] = []
  let total = 0
  for (const image of images) {
    if (kept.length >= MAX_IMAGES || image.data.length > MAX_IMAGE_BASE64 || total + image.data.length > MAX_IMAGES_BASE64_TOTAL) continue
    kept.push(image)
    total += image.data.length
  }
  return { images: kept, dropped: images.length - kept.length }
}

/** Claude's image cost: one visual token per 28×28 pixel patch */
export function imageTokens(width: number, height: number): number {
  if (width <= 0 || height <= 0) return 0
  return Math.ceil(width / 28) * Math.ceil(height / 28)
}

/**
 * Where an element's box lands in a captured frame, and how big its image will be.
 * `rect` is in CSS pixels relative to the viewport; `frame` is the video frame's size, which is
 * the viewport times the device pixel ratio when the whole tab is captured.
 * Returns undefined when nothing of the element is on screen.
 */
export function planCrop(rect: Box, viewport: { width: number; height: number }, frame: { width: number; height: number }, options: CropOptions = {}): CropPlan | undefined {
  const padding = options.padding ?? DEFAULT_PADDING
  const maxSide = options.maxSide ?? DEFAULT_MAX_SIDE
  const left = Math.max(0, rect.left - padding)
  const top = Math.max(0, rect.top - padding)
  const right = Math.min(viewport.width, rect.left + rect.width + padding)
  const bottom = Math.min(viewport.height, rect.top + rect.height + padding)
  if (right - left < 1 || bottom - top < 1 || viewport.width <= 0 || viewport.height <= 0) return undefined

  const scaleX = frame.width / viewport.width
  const scaleY = frame.height / viewport.height
  const cssWidth = right - left
  const cssHeight = bottom - top
  const shrink = Math.min(1, maxSide / Math.max(cssWidth, cssHeight))
  return {
    sx: Math.round(left * scaleX),
    sy: Math.round(top * scaleY),
    sw: Math.max(1, Math.round(cssWidth * scaleX)),
    sh: Math.max(1, Math.round(cssHeight * scaleY)),
    width: Math.max(1, Math.round(cssWidth * shrink)),
    height: Math.max(1, Math.round(cssHeight * shrink)),
  }
}

/** What an element's screenshot will cost, from its box alone (before anything is captured) */
export function estimateImageTokens(rect: Box, viewport: { width: number; height: number }, options: CropOptions = {}): number {
  // Off-screen elements are scrolled into view first, so measure them as if they were at 0,0
  // Copied field by field: a DOMRect keeps width and height on its prototype, so spreading it
  // (`{ ...rect }`) loses them and the estimate reads NaN in a real browser
  const { width, height } = rect
  const onScreen = { width, height, left: Math.max(0, Math.min(rect.left, viewport.width - width)), top: Math.max(0, Math.min(rect.top, viewport.height - height)) }
  const plan = planCrop(onScreen, viewport, viewport, options)
  return plan ? imageTokens(plan.width, plan.height) : 0
}

export type ScreenshotProblem = 'unsupported' | 'denied' | 'wrong-surface' | 'too-big' | 'refused' | 'failed'

export class ScreenshotError extends Error {
  readonly problem: ScreenshotProblem
  constructor(problem: ScreenshotProblem, message: string) {
    super(message)
    this.name = 'ScreenshotError'
    this.problem = problem
  }
}

export function canCaptureTab(view: Window): boolean {
  return typeof view.navigator?.mediaDevices?.getDisplayMedia === 'function'
}

export interface TabCapture {
  /** False once the user stopped sharing (the browser's "Stop sharing" button) */
  readonly live: boolean
  /** Waits for a frame captured after `options.after` (default: now), then crops `el` out of it */
  shoot(el: Element, pin: number, options?: ShotOptions): Promise<PinImage | undefined>
  stop(): void
}

const nextPaint = (view: Window) =>
  new Promise<void>(resolve => (typeof view.requestAnimationFrame === 'function' ? view.requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)))

/**
 * Asks to share this tab and keeps the stream open for later shots. Call it straight from a click
 * handler: browsers only show the prompt during a user gesture.
 */
export function startTabCapture(view: Window & typeof globalThis): Promise<TabCapture> {
  if (!canCaptureTab(view)) return Promise.reject(new ScreenshotError('unsupported', 'This browser cannot share a tab (no getDisplayMedia)'))
  // Capture Handle (Chrome): this page labels itself, so the shared tab can be checked to be this
  // one. The picker can return any tab, and another tab's pixels must never be sent as this page.
  const handle = labelThisTab(view)
  // Chrome-only hints are ignored elsewhere: offer this tab first and nothing but tabs
  const request = view.navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser', cursor: 'never', frameRate: 30 } as MediaTrackConstraints,
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
    monitorTypeSurfaces: 'exclude',
  } as DisplayMediaStreamOptions)
  return request.then(
    stream => setUp(view, stream, handle),
    error => {
      throw new ScreenshotError(error?.name === 'NotAllowedError' ? 'denied' : 'failed', error?.message ?? String(error))
    },
  )
}

function labelThisTab(view: Window): string | undefined {
  const media = view.navigator.mediaDevices as MediaDevices & { setCaptureHandleConfig?: (config: object) => void }
  if (typeof media.setCaptureHandleConfig !== 'function') return undefined
  const handle = `pinpoint-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
  try {
    media.setCaptureHandleConfig({ handle, exposeOrigin: false, permittedOrigins: [view.location.origin] })
    return handle
  } catch {
    // Not allowed in a frame: fall back to the size check
    return undefined
  }
}

/** False when the browser can tell the shared tab is another one */
function isThisTab(track: MediaStreamTrack, handle: string | undefined): boolean {
  const read = (track as MediaStreamTrack & { getCaptureHandle?: () => { handle?: string } | null }).getCaptureHandle
  if (!handle || typeof read !== 'function') return true
  return read.call(track)?.handle === handle
}

async function setUp(view: Window & typeof globalThis, stream: MediaStream, handle: string | undefined): Promise<TabCapture> {
  const doc = view.document
  const [track] = stream.getVideoTracks()
  const stopAll = () => stream.getTracks().forEach(t => t.stop())
  const video = doc.createElement('video')
  try {
    const surface = (track?.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface
    // A window or a whole screen does not line up with the page's coordinates
    if (!track || (surface && surface !== 'browser') || !isThisTab(track, handle)) {
      throw new ScreenshotError('wrong-surface', 'Share this tab, not another tab, a window or the screen')
    }
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    // play() and the first frame both wait on the stream: give the two together 3 seconds
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ScreenshotError('failed', 'The shared tab sent no picture')), 3000)
    })
    const ready = (async () => {
      await video.play()
      if (!video.videoWidth) await new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }))
    })()
    try {
      await Promise.race([ready, timeout])
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    // Never leave the tab shared when nothing will use it
    stopAll()
    video.srcObject = null
    throw error instanceof ScreenshotError ? error : new ScreenshotError('failed', error instanceof Error ? error.message : String(error))
  }
  let live = true
  track.addEventListener('ended', () => (live = false))

  // When the browser says when each frame was captured (Chrome does), keep the newest one's time.
  // A tab capture sends frames only when the page changes, so the newest frame can be from before
  // the overlay hid itself: a real Chrome sent such a frame, markers and all, in 2 of 12 tries.
  type FrameInfo = { captureTime?: number }
  const rvfc = (video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: (now: number, info: FrameInfo) => void) => number }).requestVideoFrameCallback
  let newest: number | undefined
  let frames = 0
  const watch = (_now: number, info: FrameInfo) => {
    frames++
    if (typeof info?.captureTime === 'number') newest = info.captureTime
    if (live) rvfc?.call(video, watch)
  }
  rvfc?.call(video, watch)
  const now = () => view.performance?.now() ?? Date.now()
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  /** Waits until the video shows a frame captured after `after` */
  async function frameAfter(after: number, orAfter: number | undefined): Promise<void> {
    const start = frames
    const deadline = now() + 1000
    while (now() < deadline) {
      if (newest === undefined ? frames > start : newest >= after) return
      // Without capture times (Firefox, Safari) one new frame or a short wait has to do
      if (newest === undefined && now() > deadline - 800) return
      await sleep(16)
    }
    if (newest !== undefined && newest < (orAfter ?? after)) {
      throw new ScreenshotError('failed', 'The shared tab sent no picture taken after the overlay hid itself')
    }
  }

  const capture: TabCapture = {
    get live() {
      return live
    },
    async shoot(el, pin, options) {
      if (!live) throw new ScreenshotError('failed', 'Tab sharing stopped')
      const after = options?.after ?? now()
      await nextPaint(view)
      await nextPaint(view)
      await frameAfter(after, options?.orAfter)
      const viewport = { width: view.innerWidth, height: view.innerHeight }
      const frame = { width: video.videoWidth, height: video.videoHeight }
      // Another tab of a different size was shared, or the user switched tabs in the browser's
      // sharing bar: stop, so the next Send asks again instead of failing the same way
      if (!isThisTab(track, handle) || Math.abs(frame.width / frame.height - viewport.width / viewport.height) > 0.03) {
        capture.stop()
        throw new ScreenshotError('wrong-surface', 'The shared tab is not this one')
      }
      const plan = planCrop(el.getBoundingClientRect(), viewport, frame, options)
      if (!plan) return undefined
      const canvas = doc.createElement('canvas')
      canvas.width = plan.width
      canvas.height = plan.height
      const context = canvas.getContext('2d')
      if (!context) throw new ScreenshotError('failed', 'No 2D canvas')
      context.drawImage(video, plan.sx, plan.sy, plan.sw, plan.sh, 0, 0, plan.width, plan.height)
      // WebP is far smaller for UI; browsers that cannot write it fall back to PNG
      const url = canvas.toDataURL('image/webp', 0.9)
      const match = url.match(/^data:(image\/(?:webp|png|jpeg));base64,(.*)$/)
      if (!match) throw new ScreenshotError('failed', 'The canvas could not be encoded')
      return { pin, mimeType: match[1] as PinImage['mimeType'], data: match[2], width: plan.width, height: plan.height }
    },
    stop() {
      live = false
      stopAll()
      video.srcObject = null
    },
  }
  return capture
}
