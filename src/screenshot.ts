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

export const DEFAULT_PADDING = 8
export const DEFAULT_MAX_SIDE = 800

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
  const onScreen = { ...rect, left: Math.max(0, Math.min(rect.left, viewport.width - rect.width)), top: Math.max(0, Math.min(rect.top, viewport.height - rect.height)) }
  const plan = planCrop(onScreen, viewport, viewport, options)
  return plan ? imageTokens(plan.width, plan.height) : 0
}

export type ScreenshotProblem = 'unsupported' | 'denied' | 'wrong-surface' | 'failed'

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
  /** Waits for a frame painted after now, then crops `el` out of it */
  shoot(el: Element, pin: number, options?: CropOptions): Promise<PinImage | undefined>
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
    stream => setUp(view, stream),
    error => {
      throw new ScreenshotError(error?.name === 'NotAllowedError' ? 'denied' : 'failed', error?.message ?? String(error))
    },
  )
}

async function setUp(view: Window & typeof globalThis, stream: MediaStream): Promise<TabCapture> {
  const doc = view.document
  const [track] = stream.getVideoTracks()
  const stopAll = () => stream.getTracks().forEach(t => t.stop())
  const surface = (track?.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface
  // A window or a whole screen does not line up with the page's coordinates
  if (!track || (surface && surface !== 'browser')) {
    stopAll()
    throw new ScreenshotError('wrong-surface', 'Share this tab, not a window or the screen')
  }
  let live = true
  track.addEventListener('ended', () => (live = false))

  const video = doc.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  await video.play()
  if (!video.videoWidth) await new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }))

  /** Resolves on the next frame the stream delivers, or after a short wait when the page is still */
  const nextFrame = () =>
    new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 200)
      const rvfc = (video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback
      rvfc?.call(video, () => {
        clearTimeout(timer)
        resolve()
      })
    })

  return {
    get live() {
      return live
    },
    async shoot(el, pin, options) {
      if (!live) throw new ScreenshotError('failed', 'Tab sharing stopped')
      await nextPaint(view)
      await nextPaint(view)
      await nextFrame()
      const viewport = { width: view.innerWidth, height: view.innerHeight }
      const frame = { width: video.videoWidth, height: video.videoHeight }
      // Another tab of a different size was shared: its frame cannot be mapped onto this page
      if (Math.abs(frame.width / frame.height - viewport.width / viewport.height) > 0.03) {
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
}
