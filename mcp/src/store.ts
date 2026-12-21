// Pins the overlay sent and the agent has not read yet. One "batch" is one press of Send in the
// overlay: the prompt it built in the browser plus the page it came from.

/** A cropped screenshot of one pinned element, as the overlay captured it */
export interface PinImage {
  /** The pin's number in the prompt: [1], [2] ... */
  pin: number
  mimeType: 'image/webp' | 'image/png' | 'image/jpeg'
  /** Base64 */
  data: string
  width: number
  height: number
}

export interface PinBatch {
  id: number
  /** The prompt the overlay built, exactly as Copy would have copied it */
  prompt: string
  url: string
  title: string
  /** How many elements were pinned */
  count: number
  /** Screenshots of the pinned elements, when the user turned them on */
  images?: PinImage[]
  /** When the server received it, ISO 8601 */
  receivedAt: string
}

export type NewBatch = Omit<PinBatch, 'id' | 'receivedAt'>

/** Where the MCP tools read pins from: this process's store, or another server's over HTTP */
export interface PinSource {
  /** The pending batches. Removes them unless keep is true. */
  take(keep?: boolean): Promise<PinBatch[]>
  /** Resolves with the next batches as soon as any are pending, or [] after timeoutMs. Removes them. */
  wait(timeoutMs: number, signal?: AbortSignal): Promise<PinBatch[]>
  clear(): Promise<number>
}

export const MAX_BATCHES = 20
/** Only the newest sends keep their screenshots, so memory stays small if nobody reads */
export const MAX_BATCHES_WITH_IMAGES = 5

export class PinStore implements PinSource {
  private batches: PinBatch[] = []
  private nextId = 1
  private waiters = new Set<() => void>()

  private readonly now: () => Date
  constructor(now: () => Date = () => new Date()) {
    this.now = now
  }

  get size(): number {
    return this.batches.length
  }

  add(batch: NewBatch): PinBatch {
    const stored: PinBatch = { ...batch, id: this.nextId++, receivedAt: this.now().toISOString() }
    this.batches.push(stored)
    // Keep memory bounded if nobody reads: the oldest sends go first
    if (this.batches.length > MAX_BATCHES) this.batches.splice(0, this.batches.length - MAX_BATCHES)
    this.batches.slice(0, -MAX_BATCHES_WITH_IMAGES).forEach(old => delete old.images)
    for (const wake of [...this.waiters]) wake()
    return stored
  }

  async take(keep = false): Promise<PinBatch[]> {
    const out = [...this.batches]
    if (!keep) this.batches = []
    return out
  }

  async clear(): Promise<number> {
    const count = this.batches.length
    this.batches = []
    return count
  }

  wait(timeoutMs: number, signal?: AbortSignal): Promise<PinBatch[]> {
    if (signal?.aborted) return Promise.resolve([])
    if (this.batches.length > 0 || timeoutMs <= 0) return this.take()
    return new Promise(resolve => {
      const finish = (take: boolean) => {
        clearTimeout(timer)
        this.waiters.delete(wake)
        signal?.removeEventListener('abort', cancel)
        // A cancelled wait leaves the pins for the next reader instead of dropping them
        resolve(take ? this.take() : [])
      }
      const wake = () => finish(true)
      const cancel = () => finish(false)
      const timer = setTimeout(wake, timeoutMs)
      this.waiters.add(wake)
      signal?.addEventListener('abort', cancel, { once: true })
    })
  }
}

/**
 * The text the agent reads for one send: its prompt under a line saying where and when it was
 * pinned. `images` says how its screenshots are mentioned: 'follow' when they come right after
 * this text (get_pins), 'waiting' when they are not included (the resource).
 */
export function formatBatch(batch: PinBatch, images: 'follow' | 'waiting' = 'follow'): string {
  const time = new Date(batch.receivedAt).toLocaleTimeString('en-GB', { hour12: false })
  const page = batch.title ? `${batch.url} (${batch.title})` : batch.url
  const pins = batch.images?.map(image => `[${image.pin}]`).join(', ')
  const note = !pins
    ? ''
    : images === 'follow'
      ? `\n\nScreenshots of ${pins} follow, cropped to each element with 8px around it.`
      : `\n\nScreenshots of ${pins} are waiting too; get_pins returns them.`
  return `Pinned on ${page || 'an unknown page'} at ${time}:\n\n${batch.prompt}${note}`
}

/** Every send's text, one after another */
export function formatBatches(batches: PinBatch[], images: 'follow' | 'waiting' = 'follow'): string {
  return batches.map(batch => formatBatch(batch, images)).join('\n\n---\n\n')
}
