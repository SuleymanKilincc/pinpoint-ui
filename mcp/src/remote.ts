// When a second Claude Code session starts its own pinpoint server, the port is already taken by
// the first one. The second then reads pins from the first over HTTP instead of failing, so both
// sessions can use the tools (whichever reads first gets the pins).

import type { PinBatch, PinSource } from './store.ts'
import type { VerifyAnswer, VerifySource } from './verify.ts'

export interface Health {
  ok: boolean
  name: string
  version: string
  pending: number
}

/** Asks whatever listens on the port whether it is a pinpoint server */
export async function probe(port: number, timeoutMs = 1000): Promise<Health | undefined> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return undefined
    const body = (await res.json()) as Health
    return body?.name === 'pinpoint-ui-mcp' ? body : undefined
  } catch {
    return undefined
  }
}

export class RemoteSource implements PinSource, VerifySource {
  readonly port: number
  constructor(port: number) {
    this.port = port
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`http://127.0.0.1:${this.port}${path}`, init)
    if (!res.ok) throw new Error(`pinpoint server on port ${this.port} answered ${res.status}`)
    return (await res.json()) as T
  }

  async take(keep = false): Promise<PinBatch[]> {
    return (await this.call<{ batches: PinBatch[] }>(`/pins${keep ? '?keep=1' : ''}`)).batches
  }

  async wait(timeoutMs: number, signal?: AbortSignal): Promise<PinBatch[]> {
    try {
      return (await this.call<{ batches: PinBatch[] }>(`/pins/wait?timeout=${Math.round(timeoutMs)}`, { signal })).batches
    } catch (error) {
      if (signal?.aborted) return []
      throw error
    }
  }

  async clear(): Promise<number> {
    return (await this.call<{ cleared: number }>('/pins', { method: 'DELETE' })).cleared
  }

  async ask(expect: unknown[], timeoutMs: number, signal?: AbortSignal): Promise<VerifyAnswer> {
    try {
      return await this.call<VerifyAnswer>('/verify/ask', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expect, timeout: Math.round(timeoutMs) }),
        signal,
      })
    } catch (error) {
      if (signal?.aborted) return {}
      throw error
    }
  }
}
