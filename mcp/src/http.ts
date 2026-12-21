// The local HTTP side: the overlay in the browser posts pins here. It only listens on 127.0.0.1
// and only takes pins from pages served from this machine (localhost dev servers), so a website
// you happen to visit cannot push text into your agent's context.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { PinStore, type NewBatch, type PinBatch } from './store.ts'
import { VerifyHub, cleanExpectations, parseReport, type VerifyResult } from './verify.ts'

export const DEFAULT_PORT = 7337
export const MAX_BODY_BYTES = 256 * 1024
export const MAX_WAIT_MS = 600_000
const NAME = 'pinpoint-ui-mcp'

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Pages allowed to send pins: anything served from this machine (localhost, 127.0.0.1, [::1],
 * *.localhost on any port), plus exact origins listed in `extra` (PINPOINT_ALLOWED_ORIGINS).
 */
export function isAllowedOrigin(origin: string, extra: readonly string[] = []): boolean {
  if (extra.includes(origin)) return true
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  return LOCAL_HOSTNAMES.has(url.hostname) || url.hostname.endsWith('.localhost')
}

/** The Host header must name this machine; anything else is a DNS-rebinding attempt or a proxy */
export function isLocalHost(host: string | undefined): boolean {
  if (!host) return false
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  return LOCAL_HOSTNAMES.has(name.toLowerCase())
}

export interface PinServerOptions {
  store: PinStore
  allowedOrigins?: readonly string[]
  version?: string
  /** Called after a batch arrives, e.g. to log it */
  onPins?: (batch: PinBatch) => void
  /** Where verify_pins requests wait for the overlay. Default: a new hub. */
  verify?: VerifyHub
  /** Called after the overlay posts a verification report */
  onReport?: (result: VerifyResult) => void
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

/** Checks what the overlay sent. Throws HttpError(400) when it is not a pin batch. */
export function parseBatch(body: unknown): NewBatch {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Expected a JSON object')
  const data = body as Record<string, unknown>
  if (typeof data.prompt !== 'string' || !data.prompt.trim()) throw new HttpError(400, '"prompt" must be a non-empty string')
  const count = typeof data.count === 'number' && Number.isFinite(data.count) ? Math.max(0, Math.floor(data.count)) : 0
  return {
    prompt: data.prompt.trim(),
    url: text(data.url, 2048),
    title: text(data.title, 300),
    count,
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const tooLarge = () => new HttpError(413, `Body is larger than ${MAX_BODY_BYTES} bytes`)
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
      req.resume()
      reject(tooLarge())
      return
    }
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      // Keep reading (and dropping) the rest, so the client gets the 413 instead of a reset
      if (size > MAX_BODY_BYTES) reject(tooLarge())
      else chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** The request handler, separate from listen() so tests can drive it */
export function createPinHandler(options: PinServerOptions) {
  const { store, allowedOrigins = [], version = '0.0.0', onPins, verify = new VerifyHub(), onReport } = options

  async function readJson(req: IncomingMessage): Promise<unknown> {
    const type = req.headers['content-type'] ?? ''
    if (!type.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Send JSON with content-type: application/json')
    try {
      return JSON.parse(await readBody(req))
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(400, 'Body is not valid JSON')
    }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!isLocalHost(req.headers.host)) throw new HttpError(403, 'Host must be localhost')
      const origin = req.headers.origin
      const url = new URL(req.url ?? '/', 'http://localhost')

      // Browsers always send Origin on cross-origin requests. Without one, the caller is a
      // local process (another pinpoint server, curl), which can read the store anyway.
      if (origin !== undefined) {
        if (!isAllowedOrigin(origin, allowedOrigins)) throw new HttpError(403, `Origin ${origin} may not send pins. Add it to PINPOINT_ALLOWED_ORIGINS to allow it.`)
        res.setHeader('access-control-allow-origin', origin)
        res.setHeader('vary', 'Origin')
      }

      if (req.method === 'OPTIONS') {
        res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
        res.setHeader('access-control-allow-headers', 'content-type')
        res.setHeader('access-control-max-age', '600')
        // Chrome asks before a public page may reach a local address
        if (req.headers['access-control-request-private-network'] === 'true') res.setHeader('access-control-allow-private-network', 'true')
        res.statusCode = 204
        res.end()
        return
      }

      if (url.pathname === '/health' && req.method === 'GET') {
        send(res, 200, { ok: true, name: NAME, version, pending: store.size })
        return
      }

      if (url.pathname === '/pins' && req.method === 'POST') {
        const type = req.headers['content-type'] ?? ''
        if (!type.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Send JSON with content-type: application/json')
        let body: unknown
        try {
          body = JSON.parse(await readBody(req))
        } catch (error) {
          if (error instanceof HttpError) throw error
          throw new HttpError(400, 'Body is not valid JSON')
        }
        const batch = store.add(parseBatch(body))
        onPins?.(batch)
        send(res, 201, { ok: true, id: batch.id, pending: store.size })
        return
      }

      // Verification: the overlay waits for the agent's request, measures, and posts the report
      if (url.pathname === '/verify/next' && req.method === 'GET') {
        const timeout = Math.min(Math.max(Number(url.searchParams.get('timeout')) || 0, 0), MAX_WAIT_MS)
        const abort = new AbortController()
        res.on('close', () => abort.abort())
        const request = await verify.next(timeout, abort.signal)
        if (request) send(res, 200, request)
        else if (!res.writableEnded) {
          res.statusCode = 204
          res.end()
        }
        return
      }
      if (url.pathname === '/verify/report' && req.method === 'POST') {
        let result: VerifyResult
        try {
          result = parseReport(await readJson(req), new Date())
        } catch (error) {
          if (error instanceof HttpError) throw error
          throw new HttpError(400, error instanceof Error ? error.message : String(error))
        }
        const answered = verify.report(result)
        onReport?.(result)
        send(res, 201, { ok: true, answered })
        return
      }
      // A second pinpoint server (another Claude Code session) asking this one to verify
      if (url.pathname === '/verify/ask' && req.method === 'POST') {
        if (origin !== undefined) throw new HttpError(403, 'Only the agent can ask for a verification')
        const body = (await readJson(req)) as { expect?: unknown; timeout?: unknown } | null
        let expect: unknown[]
        try {
          expect = cleanExpectations(body?.expect)
        } catch (error) {
          throw new HttpError(400, error instanceof Error ? error.message : String(error))
        }
        const timeout = Math.min(Math.max(Number(body?.timeout) || 0, 0), MAX_WAIT_MS)
        const abort = new AbortController()
        res.on('close', () => abort.abort())
        send(res, 200, await verify.ask(expect, timeout, abort.signal))
        return
      }

      // Reading and clearing are for the agent's side only, never for a web page
      if (url.pathname === '/pins' || url.pathname === '/pins/wait') {
        if (origin !== undefined) throw new HttpError(403, 'Pins can only be read by the agent')
        if (url.pathname === '/pins' && req.method === 'GET') {
          send(res, 200, { batches: await store.take(url.searchParams.get('keep') === '1') })
          return
        }
        if (url.pathname === '/pins' && req.method === 'DELETE') {
          send(res, 200, { cleared: await store.clear() })
          return
        }
        if (url.pathname === '/pins/wait' && req.method === 'GET') {
          const timeout = Math.min(Math.max(Number(url.searchParams.get('timeout')) || 0, 0), MAX_WAIT_MS)
          const abort = new AbortController()
          res.on('close', () => abort.abort())
          send(res, 200, { batches: await store.wait(timeout, abort.signal) })
          return
        }
        throw new HttpError(405, 'Method not allowed')
      }

      throw new HttpError(404, 'Not found')
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      send(res, status, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

export function createPinServer(options: PinServerOptions): Server {
  const handler = createPinHandler(options)
  return createServer((req, res) => void handler(req, res))
}

/** Starts listening on 127.0.0.1. Rejects with the listen error (EADDRINUSE when the port is taken). */
export function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.off('error', onError)
      const address = server.address()
      resolve(typeof address === 'object' && address ? address.port : port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
}
