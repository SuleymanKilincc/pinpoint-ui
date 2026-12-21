// The local HTTP side: the overlay in the browser posts pins here. It only listens on 127.0.0.1
// and only takes pins from pages served from this machine (localhost dev servers), so a website
// you happen to visit cannot push text into your agent's context.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { PinStore, type NewBatch, type PinBatch, type PinImage } from './store.ts'

export const DEFAULT_PORT = 7337
export const MAX_BODY_BYTES = 6 * 1024 * 1024
/** Text-only sends stay small; only screenshots need the larger body */
export const MAX_PROMPT_CHARS = 200_000
export const MAX_IMAGES = 12
export const MAX_IMAGE_BASE64 = 512 * 1024
/** The first bytes of each image type, so what is stored really is a picture of that type */
const SIGNATURES: Record<string, (bytes: Buffer) => boolean> = {
  'image/png': bytes => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/webp': bytes => bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
}

/** Strict base64 that decodes to an image of the stated type */
export function isImageData(data: string, mimeType: string): boolean {
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false
  const bytes = Buffer.from(data, 'base64')
  // Node ignores bad padding and stray bits; encoding back must give the same text
  if (bytes.toString('base64') !== data) return false
  return Object.hasOwn(SIGNATURES, mimeType) && SIGNATURES[mimeType](bytes)
}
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

function parseImages(value: unknown): PinImage[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new HttpError(400, '"images" must be an array')
  if (value.length > MAX_IMAGES) throw new HttpError(400, `At most ${MAX_IMAGES} images per send`)
  const images = value.map((item, index): PinImage => {
    const image = (item ?? {}) as Record<string, unknown>
    const where = `images[${index}]`
    if (typeof image.mimeType !== 'string' || !Object.hasOwn(SIGNATURES, image.mimeType)) throw new HttpError(400, `${where}.mimeType must be image/webp, image/png or image/jpeg`)
    if (typeof image.data !== 'string' || !image.data || image.data.length > MAX_IMAGE_BASE64 || !isImageData(image.data, image.mimeType)) {
      throw new HttpError(400, `${where}.data must be a base64 ${image.mimeType} image, at most ${MAX_IMAGE_BASE64} characters`)
    }
    const whole = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
    return { pin: whole(image.pin), mimeType: image.mimeType as PinImage['mimeType'], data: image.data, width: whole(image.width), height: whole(image.height) }
  })
  return images.length ? images : undefined
}

/** Checks what the overlay sent. Throws HttpError(400) when it is not a pin batch. */
export function parseBatch(body: unknown): NewBatch {
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Expected a JSON object')
  const data = body as Record<string, unknown>
  if (typeof data.prompt !== 'string' || !data.prompt.trim()) throw new HttpError(400, '"prompt" must be a non-empty string')
  if (data.prompt.length > MAX_PROMPT_CHARS) throw new HttpError(400, `"prompt" is longer than ${MAX_PROMPT_CHARS} characters`)
  const images = parseImages(data.images)
  const count = typeof data.count === 'number' && Number.isFinite(data.count) ? Math.max(0, Math.floor(data.count)) : 0
  return {
    prompt: data.prompt.trim(),
    url: text(data.url, 2048),
    title: text(data.title, 300),
    count,
    ...(images ? { images } : {}),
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
  const { store, allowedOrigins = [], version = '0.0.0', onPins } = options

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
