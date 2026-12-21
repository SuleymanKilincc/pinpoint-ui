// The MCP server's parts without stdio: the pin store, which pages may send pins, the HTTP
// endpoint the overlay posts to, and the MCP messages the agent sends.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PinStore, MAX_BATCHES, MAX_BATCHES_WITH_IMAGES, formatBatches } from '../mcp/src/store.ts'
import { createPinServer, isAllowedOrigin, isLocalHost, listen, MAX_BODY_BYTES, MAX_IMAGE_BASE64, MAX_IMAGES } from '../mcp/src/http.ts'
import { createMcpHandler, handleLine } from '../mcp/src/protocol.ts'

const batch = (prompt: string) => ({ prompt, url: 'http://localhost:5173/', title: 'Shop', count: 1 })

test('store: take removes pins unless keep, and old sends drop off past the cap', async () => {
  const store = new PinStore()
  store.add(batch('one'))
  assert.equal((await store.take(true)).length, 1)
  assert.equal((await store.take()).length, 1)
  assert.equal((await store.take()).length, 0)
  for (let i = 0; i < MAX_BATCHES + 5; i++) store.add(batch(`p${i}`))
  const kept = await store.take()
  assert.equal(kept.length, MAX_BATCHES)
  assert.equal(kept[0].prompt, 'p5')
})

test('store: wait resolves when pins arrive, times out empty, and a cancelled wait keeps the pins', async () => {
  const store = new PinStore()
  const waiting = store.wait(5000)
  setTimeout(() => store.add(batch('late')), 20)
  assert.equal((await waiting)[0].prompt, 'late')

  assert.deepEqual(await store.wait(20), [])

  const abort = new AbortController()
  const cancelled = store.wait(5000, abort.signal)
  abort.abort()
  assert.deepEqual(await cancelled, [])
  store.add(batch('kept'))
  assert.equal((await store.take()).length, 1)
})

test('formatBatches says where each prompt came from', () => {
  const text = formatBatches([{ ...batch('PROMPT'), id: 1, receivedAt: '2026-12-20T18:30:00.000Z' }])
  assert.match(text, /^Pinned on http:\/\/localhost:5173\/ \(Shop\) at \d\d:\d\d:\d\d:\n\nPROMPT$/)
})

test('only pages served from this machine may send pins', () => {
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:5173', 'http://[::1]:8080', 'https://app.localhost', 'http://localhost']) {
    assert.ok(isAllowedOrigin(origin), origin)
  }
  for (const origin of ['https://example.com', 'http://localhost.evil.com', 'http://127.0.0.1.nip.io', 'null', 'file://', 'chrome-extension://abc']) {
    assert.ok(!isAllowedOrigin(origin), origin)
  }
  assert.ok(isAllowedOrigin('http://192.168.1.20:5173', ['http://192.168.1.20:5173']))
  assert.ok(isLocalHost('127.0.0.1:7337') && isLocalHost('localhost') && isLocalHost('[::1]:7337'))
  assert.ok(!isLocalHost('evil.com:7337') && !isLocalHost(undefined))
})

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let data = ''
      res.on('data', chunk => (data += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

test('HTTP: the overlay posts pins from a localhost page; other sites, hosts and reads from pages are refused', async () => {
  const store = new PinStore()
  const server = createPinServer({ store, version: '9.9.9' })
  const port = await listen(server, 0)
  assert.equal((server.address() as AddressInfo).address, '127.0.0.1')
  const json = { 'content-type': 'application/json' }
  const page = { origin: 'http://localhost:5173' }
  try {
    const health = await call(port, 'GET', '/health')
    assert.deepEqual(JSON.parse(health.body), { ok: true, name: 'pinpoint-ui-mcp', version: '9.9.9', pending: 0 })

    const preflight = await call(port, 'OPTIONS', '/pins', { ...page, 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers['access-control-allow-origin'], 'http://localhost:5173')
    assert.equal(preflight.headers['access-control-allow-private-network'], 'true')

    const posted = await call(port, 'POST', '/pins', { ...json, ...page }, JSON.stringify({ ...batch('Edit 1 UI element'), extra: 'ignored' }))
    assert.equal(posted.status, 201)
    assert.equal(posted.headers['access-control-allow-origin'], 'http://localhost:5173')
    assert.equal(store.size, 1)

    assert.equal((await call(port, 'POST', '/pins', { ...json, origin: 'https://example.com' }, JSON.stringify(batch('x')))).status, 403)
    assert.equal((await call(port, 'OPTIONS', '/pins', { origin: 'https://example.com' })).status, 403)
    assert.equal((await call(port, 'POST', '/pins', { ...json, ...page, host: 'evil.com:7337' }, JSON.stringify(batch('x')))).status, 403, 'DNS rebinding')
    assert.equal((await call(port, 'POST', '/pins', { 'content-type': 'text/plain', ...page }, JSON.stringify(batch('x')))).status, 415)
    assert.equal((await call(port, 'POST', '/pins', { ...json, ...page }, '{not json')).status, 400)
    assert.equal((await call(port, 'POST', '/pins', { ...json, ...page }, JSON.stringify({ prompt: '  ' }))).status, 400)
    assert.equal((await call(port, 'POST', '/pins', { ...json, ...page }, JSON.stringify(batch('x'.repeat(MAX_BODY_BYTES))))).status, 413)
    assert.equal(store.size, 1, 'nothing refused was stored')

    // A page may not read or clear pins, even a localhost one; the agent (no Origin) may
    assert.equal((await call(port, 'GET', '/pins', page)).status, 403)
    assert.equal((await call(port, 'DELETE', '/pins', page)).status, 403)
    const read = JSON.parse((await call(port, 'GET', '/pins?keep=1')).body)
    assert.equal(read.batches[0].prompt, 'Edit 1 UI element')
    assert.equal(JSON.parse((await call(port, 'DELETE', '/pins')).body).cleared, 1)
  } finally {
    server.close()
  }
})

test('MCP: initialize, list, and the tools, prompt and resource read the pins', async () => {
  const store = new PinStore()
  const { handle } = createMcpHandler({ source: () => store, status: () => 'listening', version: '1.2.3' })
  const rpc = async (method: string, params: Record<string, unknown> = {}, id = 1) => (await handle({ jsonrpc: '2.0', id, method, params }))!

  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  assert.equal((init.result as { protocolVersion: string }).protocolVersion, '2025-06-18')
  const unknownVersion = await rpc('initialize', { protocolVersion: '1999-01-01' })
  assert.equal((unknownVersion.result as { protocolVersion: string }).protocolVersion, '2025-11-25')
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), undefined)

  const tools = (await rpc('tools/list')).result as { tools: { name: string }[] }
  assert.deepEqual(tools.tools.map(t => t.name), ['get_pins', 'wait_for_pins', 'clear_pins'])

  const text = (response: { result?: unknown }) => (response.result as { content: { text: string }[] }).content[0].text
  assert.match(text(await rpc('tools/call', { name: 'get_pins', arguments: {} })), /^No pins are waiting\. .*\(listening\)$/)

  store.add(batch('PROMPT A'))
  const resource = (await rpc('resources/read', { uri: 'pinpoint://pins' })).result as { contents: { text: string }[] }
  assert.match(resource.contents[0].text, /PROMPT A/)
  assert.match(text(await rpc('tools/call', { name: 'get_pins', arguments: { keep: true } })), /PROMPT A/)
  assert.match(text(await rpc('tools/call', { name: 'get_pins', arguments: {} })), /PROMPT A/)
  assert.match(text(await rpc('tools/call', { name: 'get_pins', arguments: {} })), /^No pins/)

  store.add(batch('PROMPT B'))
  const prompt = (await rpc('prompts/get', { name: 'pins' })).result as { messages: { role: string; content: { text: string } }[] }
  assert.equal(prompt.messages[0].role, 'user')
  assert.match(prompt.messages[0].content.text, /PROMPT B/)

  const waiting = rpc('tools/call', { name: 'wait_for_pins', arguments: { timeout_seconds: 5 } }, 7)
  setTimeout(() => store.add(batch('PROMPT C')), 20)
  assert.match(text(await waiting), /PROMPT C/)

  store.add(batch('PROMPT D'))
  assert.equal(text(await rpc('tools/call', { name: 'clear_pins', arguments: {} })), 'Cleared 1 waiting send.')

  assert.equal((await rpc('tools/call', { name: 'nope' })).error?.code, -32602)
  assert.equal((await rpc('no/such/method')).error?.code, -32601)
  assert.equal((await rpc('ping')).result && true, true)
})

test('MCP: a cancelled wait_for_pins returns and leaves the pins for the next read', async () => {
  const store = new PinStore()
  const { handle } = createMcpHandler({ source: () => store, status: () => 'listening', version: '1' })
  const waiting = handle({ jsonrpc: '2.0', id: 'w', method: 'tools/call', params: { name: 'wait_for_pins', arguments: { timeout_seconds: 60 } } })
  await handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'w' } })
  const result = (await waiting)!.result as { content: { text: string }[] }
  assert.match(result.content[0].text, /^No pins arrived/)
})

test('handleLine: parse errors, batches and notifications', async () => {
  const { handle } = createMcpHandler({ source: () => new PinStore(), status: () => '', version: '1' })
  assert.equal(((await handleLine('{oops', handle)) as { error: { code: number } }).error.code, -32700)
  assert.equal(await handleLine('   ', handle), undefined)
  const both = await handleLine(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }]), handle)
  assert.ok(Array.isArray(both) && both.length === 1)
})

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=='
const image = (pin: number) => ({ pin, mimeType: 'image/png' as const, data: PNG, width: 136, height: 56 })

test('HTTP: screenshots are checked before they are stored', async () => {
  const store = new PinStore()
  const server = createPinServer({ store })
  const port = await listen(server, 0)
  const headers = { 'content-type': 'application/json', origin: 'http://localhost:5173' }
  const post = (body: unknown) => call(port, 'POST', '/pins', headers, JSON.stringify(body))
  try {
    assert.equal((await post({ ...batch('two pins'), images: [image(1), image(2)] })).status, 201)
    const [stored] = await store.take()
    assert.deepEqual(stored.images?.map(i => i.pin), [1, 2])

    assert.equal((await post({ ...batch('x'), images: 'nope' })).status, 400)
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), mimeType: 'image/svg+xml' }] })).status, 400, 'no SVG: it can carry script')
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), data: 'not base64!' }] })).status, 400)
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), data: 'ab=' }] })).status, 400, 'bad padding')
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), mimeType: 'image/jpeg' }] })).status, 400, 'PNG bytes called JPEG')
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), data: 'aGVsbG8gd29ybGQh' }] })).status, 400, 'base64 that is not an image')
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), mimeType: 'toString' }] })).status, 400, 'an inherited name is not a type')
    assert.equal((await post({ ...batch('x'), images: Array.from({ length: MAX_IMAGES + 1 }, (_, i) => image(i + 1)) })).status, 400)
    assert.equal((await post({ ...batch('x'), images: [{ ...image(1), data: 'A'.repeat(MAX_IMAGE_BASE64 + 4) }] })).status, 400)
    assert.equal(store.size, 0)
  } finally {
    server.close()
  }
})

test('store: only the newest sends keep their screenshots', async () => {
  const store = new PinStore()
  for (let i = 0; i < MAX_BATCHES_WITH_IMAGES + 2; i++) store.add({ ...batch(`p${i}`), images: [image(1)] })
  const batches = await store.take()
  assert.deepEqual(batches.map(b => Boolean(b.images)), [false, false, ...Array(MAX_BATCHES_WITH_IMAGES).fill(true)])
})

test('MCP: get_pins and the pins prompt return each screenshot as an image after the text', async () => {
  const store = new PinStore()
  const { handle } = createMcpHandler({ source: () => store, status: () => 'listening', version: '1' })
  const rpc = async (method: string, params: Record<string, unknown> = {}) => (await handle({ jsonrpc: '2.0', id: 1, method, params }))!

  store.add({ ...batch('PROMPT'), count: 2, images: [image(1), image(2)] })
  const peek = (await rpc('resources/read', { uri: 'pinpoint://pins' })).result as { contents: { text: string }[] }
  assert.match(peek.contents[0].text, /Screenshots of \[1\], \[2\] are waiting too; get_pins returns them\.$/)

  const result = (await rpc('tools/call', { name: 'get_pins', arguments: {} })).result as { content: { type: string; text?: string; data?: string; mimeType?: string }[] }
  assert.deepEqual(result.content.map(c => c.type), ['text', 'text', 'image', 'text', 'image'])
  assert.match(result.content[0].text!, /PROMPT\n\nScreenshots of \[1\], \[2\] follow/)
  assert.equal(result.content[1].text, '[1] 136×56')
  assert.equal(result.content[2].data, PNG)
  assert.equal(result.content[2].mimeType, 'image/png')

  // Two sends that both have a [1]: each image comes right after its own prompt
  store.add({ ...batch('FIRST'), images: [image(1)] })
  store.add({ ...batch('SECOND'), images: [image(1)] })
  const both = (await rpc('tools/call', { name: 'get_pins', arguments: {} })).result as { content: { type: string; text?: string }[] }
  assert.deepEqual(both.content.map(c => c.type), ['text', 'text', 'image', 'text', 'text', 'image'])
  assert.match(both.content[0].text!, /FIRST/)
  assert.doesNotMatch(both.content[0].text!, /SECOND/)
  assert.match(both.content[3].text!, /^---\n\nPinned on .*\n\nSECOND/)

  store.add({ ...batch('AGAIN'), images: [image(1)] })
  const prompt = (await rpc('prompts/get', { name: 'pins' })).result as { messages: { role: string; content: { type: string } }[] }
  assert.deepEqual(prompt.messages.map(m => m.content.type), ['text', 'text', 'image'])
})
