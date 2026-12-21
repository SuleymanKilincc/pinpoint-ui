// Verification runs in the browser (only the page can measure its elements), but the agent asks
// for it here. verify_pins queues a request; the overlay, which waits on GET /verify/next while
// its pins are with the agent, measures the elements again and posts the report back.

export interface VerifyRequest {
  id: number
  /** The agent's expectations, passed to the overlay as they came (it validates them) */
  expect: unknown[]
}

export interface VerifySummary {
  changed: number
  unchanged: number
  missing: number
  passed: number
  failed: number
}

export interface VerifyResult {
  /** The request this answers; missing when the user pressed Verify themselves */
  id?: number
  /** The report as the agent reads it */
  text: string
  summary?: VerifySummary
  url: string
  receivedAt: string
}

export interface VerifyAnswer {
  /** The overlay's answer to this request */
  result?: VerifyResult
  /** When nothing answered: the newest report there is, if any */
  latest?: VerifyResult
}

/** Where verify_pins asks: this process's hub, or another server's over HTTP */
export interface VerifySource {
  ask(expect: unknown[], timeoutMs: number, signal?: AbortSignal): Promise<VerifyAnswer>
}

export const MAX_EXPECTATIONS = 50
export const MAX_REPORT_CHARS = 64_000

/** Checks the expectations the agent passed: a list of small objects, nothing else */
export function cleanExpectations(value: unknown): unknown[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('"expect" must be a list')
  return value.slice(0, MAX_EXPECTATIONS).filter(item => item && typeof item === 'object' && !Array.isArray(item) && JSON.stringify(item).length <= 1000)
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

/** Reads what the overlay posted to /verify/report. Throws on anything that is not a report. */
export function parseReport(body: unknown, now: Date): VerifyResult {
  if (!body || typeof body !== 'object') throw new Error('Expected a JSON object')
  const data = body as Record<string, unknown>
  if (typeof data.text !== 'string' || !data.text.trim()) throw new Error('"text" must be a non-empty string')
  const s = data.summary && typeof data.summary === 'object' ? (data.summary as Record<string, unknown>) : undefined
  return {
    id: typeof data.id === 'number' && Number.isInteger(data.id) ? data.id : undefined,
    text: data.text.trim().slice(0, MAX_REPORT_CHARS),
    summary: s && { changed: count(s.changed), unchanged: count(s.unchanged), missing: count(s.missing), passed: count(s.passed), failed: count(s.failed) },
    url: typeof data.url === 'string' ? data.url.slice(0, 2048) : '',
    receivedAt: now.toISOString(),
  }
}

export class VerifyHub implements VerifySource {
  private queue: VerifyRequest[] = []
  private nextId = 1
  /** verify_pins calls waiting for their report, by request id */
  private answers = new Map<number, (result: VerifyResult) => void>()
  /** Overlays waiting for a request */
  private listeners = new Set<() => void>()
  latest?: VerifyResult

  private readonly now: () => Date
  constructor(now: () => Date = () => new Date()) {
    this.now = now
  }

  /** How many requests no overlay has picked up yet */
  get pending(): number {
    return this.queue.length
  }

  ask(expect: unknown[], timeoutMs: number, signal?: AbortSignal): Promise<VerifyAnswer> {
    const request: VerifyRequest = { id: this.nextId++, expect }
    return new Promise(resolve => {
      const finish = (result?: VerifyResult) => {
        clearTimeout(timer)
        this.answers.delete(request.id)
        // Not picked up in time: no overlay should measure for a call that has given up
        this.queue = this.queue.filter(item => item !== request)
        signal?.removeEventListener('abort', cancel)
        resolve(result ? { result } : { latest: this.latest })
      }
      const cancel = () => finish()
      const timer = setTimeout(() => finish(), Math.max(0, timeoutMs))
      this.answers.set(request.id, result => finish(result))
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted) return finish()
      this.queue.push(request)
      for (const wake of [...this.listeners]) wake()
    })
  }

  /** For the overlay: the next request, as soon as there is one, or undefined after timeoutMs */
  next(timeoutMs: number, signal?: AbortSignal): Promise<VerifyRequest | undefined> {
    const take = () => this.queue.shift()
    if (this.queue.length || timeoutMs <= 0 || signal?.aborted) return Promise.resolve(take())
    return new Promise(resolve => {
      const finish = (taking: boolean) => {
        clearTimeout(timer)
        this.listeners.delete(wake)
        signal?.removeEventListener('abort', cancel)
        resolve(taking ? take() : undefined)
      }
      const wake = () => finish(true)
      const cancel = () => finish(false)
      const timer = setTimeout(() => finish(false), timeoutMs)
      this.listeners.add(wake)
      signal?.addEventListener('abort', cancel, { once: true })
    })
  }

  /** Takes a report from the overlay. Answers the waiting call it belongs to, and is kept as the latest. */
  report(result: VerifyResult): boolean {
    this.latest = result
    if (result.id === undefined) return false
    const answer = this.answers.get(result.id)
    answer?.(result)
    return Boolean(answer)
  }
}

/** The text verify_pins returns */
export function formatAnswer(answer: VerifyAnswer, seconds: number, status: string): string {
  if (answer.result) return answer.result.text
  const help = `No page with the pinpoint overlay answered within ${seconds} seconds. The overlay answers once its pins were sent with Send; after that the user can also press Verify in its panel (Alt+Shift+P). (${status})`
  if (!answer.latest) return help
  const time = new Date(answer.latest.receivedAt).toLocaleTimeString('en-GB', { hour12: false })
  return `${help}\n\nThe newest report there is, from ${time}${answer.latest.url ? ` on ${answer.latest.url}` : ''}, may be from before your edit:\n\n${answer.latest.text}`
}
