#!/usr/bin/env node
// pinpoint-ui-mcp: started by Claude Code (or any MCP client) over stdio. It also listens on
// 127.0.0.1 so the overlay's Send button can hand pins over without copy and paste.
//
//   claude mcp add pinpoint -- npx -y pinpoint-ui-mcp
//
// PINPOINT_PORT            port to listen on (default 7337; the overlay's `agent` option must match)
// PINPOINT_ALLOWED_ORIGINS comma-separated extra page origins allowed to send pins, e.g. http://192.168.1.20:5173

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { Server } from 'node:http'
import { DEFAULT_PORT, createPinServer, listen } from './http.ts'
import { handleLine, createMcpHandler } from './protocol.ts'
import { probe, RemoteSource } from './remote.ts'
import { PinStore, type PinSource } from './store.ts'
import { VerifyHub, type VerifySource } from './verify.ts'

const log = (message: string) => process.stderr.write(`[pinpoint] ${message}\n`)

function readVersion(): string {
  try {
    return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
}

const version = readVersion()
const requestedPort = process.env.PINPOINT_PORT === undefined ? DEFAULT_PORT : Number(process.env.PINPOINT_PORT)
if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
  log(`PINPOINT_PORT must be a port number, got "${process.env.PINPOINT_PORT}"`)
  process.exit(1)
}
const allowedOrigins = (process.env.PINPOINT_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map(origin => origin.trim().replace(/\/$/, ''))
  .filter(Boolean)

const store = new PinStore()
const verifyHub = new VerifyHub()
let server: Server | undefined
let port = requestedPort
let mode: 'hub' | 'remote' | 'blocked' = 'blocked'
let remote: RemoteSource | undefined

/** Listens on the port, or finds the pinpoint server that already does */
async function connect(): Promise<void> {
  const candidate = createPinServer({
    store,
    allowedOrigins,
    version,
    onPins: batch => log(`received ${batch.count} pin${batch.count === 1 ? '' : 's'} from ${batch.url || 'a page'}`),
    verify: verifyHub,
    onReport: result => log(`received a verification report from ${result.url || 'a page'}`),
  })
  try {
    port = await listen(candidate, requestedPort)
    server = candidate
    mode = 'hub'
    remote = undefined
    // The listening line is what the tests read to find a random port
    log(`listening on http://127.0.0.1:${port}`)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
  }
  if (await probe(requestedPort)) {
    mode = 'remote'
    remote = new RemoteSource(requestedPort)
    log(`another pinpoint server already listens on port ${requestedPort}; reading pins from it`)
  } else {
    mode = 'blocked'
    log(`port ${requestedPort} is used by another program, so the overlay cannot reach this server. Set PINPOINT_PORT to a free port and the overlay's agent option to match.`)
  }
}

async function source(): Promise<PinSource> {
  // If the server we were reading from has gone (its session ended), take over its port
  if (mode === 'remote' && !(await probe(requestedPort))) await connect()
  else if (mode === 'blocked') await connect()
  return mode === 'remote' && remote ? remote : store
}

async function verifier(): Promise<VerifySource> {
  await source()
  return mode === 'remote' && remote ? remote : verifyHub
}

function status(): string {
  if (mode === 'hub') return `pinpoint is listening on http://127.0.0.1:${port}`
  if (mode === 'remote') return `pins are read from the pinpoint server on port ${requestedPort}`
  return `port ${requestedPort} is used by another program, so the overlay cannot reach pinpoint; set PINPOINT_PORT to a free port`
}

const mcp = createMcpHandler({ source, verifier, status, version })

function write(message: unknown) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

async function main() {
  await connect()
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  // Lines are handled concurrently: a long wait_for_pins must not hold up other requests
  const pending = new Set<Promise<unknown>>()
  input.on('line', line => {
    const job = handleLine(line, mcp.handle)
      .then(response => response && write(response))
      .catch(error => log(`error: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => pending.delete(job))
    pending.add(job)
  })
  // The client closed stdin: answer what is quick, then stop (a long wait is not worth keeping)
  input.on('close', () => {
    const timer = setTimeout(shutdown, 1000)
    Promise.allSettled([...pending]).then(() => {
      clearTimeout(timer)
      shutdown()
    })
  })
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

function shutdown() {
  server?.close()
  server?.closeAllConnections?.()
  process.exit(0)
}

main().catch(error => {
  log(`could not start: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
