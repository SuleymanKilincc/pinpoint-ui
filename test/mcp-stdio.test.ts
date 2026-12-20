// The real server process, the way Claude Code runs it: JSON-RPC lines on stdin and stdout, the
// overlay's HTTP endpoint on 127.0.0.1, and a second session sharing the first one's port.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../mcp/src/cli.ts', import.meta.url))

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
}

class Client {
  readonly proc: ChildProcessWithoutNullStreams
  private nextId = 1
  private waiting = new Map<number, (message: { result?: any; error?: any }) => void>()
  readonly log: string[] = []

  constructor(port: number) {
    this.proc = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', CLI], {
      env: { ...process.env, PINPOINT_PORT: String(port) },
    })
    createInterface({ input: this.proc.stdout }).on('line', line => {
      const message = JSON.parse(line)
      this.waiting.get(message.id)?.(message)
      this.waiting.delete(message.id)
    })
    createInterface({ input: this.proc.stderr }).on('line', line => this.log.push(line))
  }

  /** Resolves once the server logged a line matching the pattern */
  async logged(pattern: RegExp): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const line = this.log.find(entry => pattern.test(entry))
      if (line) return line
      await new Promise(r => setTimeout(r, 50))
    }
    throw new Error(`never logged ${pattern}: ${this.log.join(' | ')}`)
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<{ result?: any; error?: any }> {
    const id = this.nextId++
    return new Promise(resolve => {
      this.waiting.set(id, resolve)
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  async init() {
    const response = await this.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
    return response
  }

  async tool(name: string, args: Record<string, unknown> = {}): Promise<string> {
    return (await this.request('tools/call', { name, arguments: args })).result.content[0].text
  }

  stop(): Promise<void> {
    return new Promise(resolve => {
      if (this.proc.exitCode !== null) return resolve()
      this.proc.once('exit', () => resolve())
      this.proc.stdin.end()
    })
  }
}

async function postPin(port: number, prompt: string) {
  const res = await fetch(`http://127.0.0.1:${port}/pins`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:5173' },
    body: JSON.stringify({ prompt, url: 'http://localhost:5173/cart', title: 'Cart', count: 1 }),
  })
  assert.equal(res.status, 201)
}

test('stdio: a pin posted by the overlay reaches the agent; a second session reads through the first and takes over its port', async () => {
  const port = await freePort()
  const first = new Client(port)
  await first.logged(/listening on http:\/\/127\.0\.0\.1:\d+/)
  const second = new Client(port)
  try {
    assert.equal((await first.init()).result.serverInfo.name, 'pinpoint-ui-mcp')
    await second.logged(/another pinpoint server already listens/)
    await second.init()

    // The agent waits; the user presses Send
    const waiting = first.tool('wait_for_pins', { timeout_seconds: 10 })
    await postPin(port, 'Edit 1 UI element in this React app')
    assert.match(await waiting, /^Pinned on http:\/\/localhost:5173\/cart \(Cart\) at [\d:]+:\n\nEdit 1 UI element/)

    // The second session reads pins sent to the first one's port
    await postPin(port, 'SECOND')
    assert.match(await second.tool('get_pins'), /SECOND/)
    assert.match(await first.tool('get_pins'), /^No pins are waiting/)

    // The first session ends; the second takes the port on its next call
    await first.stop()
    assert.match(await second.tool('get_pins'), /listening on http:\/\/127\.0\.0\.1:/)
    await postPin(port, 'THIRD')
    const prompt = await second.request('prompts/get', { name: 'pins' })
    assert.match(prompt.result.messages[0].content.text, /THIRD/)
  } finally {
    await Promise.all([first.stop(), second.stop()])
  }
})

test('stdio: when the port belongs to another program, the tools still answer and say why pins cannot arrive', async () => {
  const blocker = createServer(socket => socket.end('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n'))
  const port = await new Promise<number>(resolve => blocker.listen(0, '127.0.0.1', () => resolve((blocker.address() as { port: number }).port)))
  const client = new Client(port)
  try {
    await client.logged(/used by another program/)
    await client.init()
    assert.match(await client.tool('get_pins'), /set PINPOINT_PORT to a free port/)
  } finally {
    await client.stop()
    blocker.close()
  }
})
