// The MCP side, written by hand so the server has no dependencies: JSON-RPC 2.0 messages, one per
// line on stdin/stdout (the MCP stdio transport). It offers three tools, one prompt (a slash
// command in Claude Code) and one resource, all reading the pins the overlay sent.

import { formatBatches, type PinSource } from './store.ts'
import { cleanExpectations, formatAnswer, type VerifySource } from './verify.ts'

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
export const DEFAULT_WAIT_SECONDS = 120
export const MAX_WAIT_SECONDS = 600
export const DEFAULT_VERIFY_SECONDS = 20
export const MAX_VERIFY_SECONDS = 120
const RESOURCE_URI = 'pinpoint://pins'

type Id = string | number
export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: Id | null
  method: string
  params?: Record<string, unknown>
}
export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: Id | null
  result?: unknown
  error?: { code: number; message: string }
}

class RpcError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

export interface McpOptions {
  /** Where pins are read from; a function because it can change (see cli.ts) */
  source: () => PinSource | Promise<PinSource>
  /** Where verify_pins asks the overlay to measure again. Without it the tool is not offered. */
  verifier?: () => VerifySource | Promise<VerifySource>
  /** One line on how the overlay reaches this server, shown when no pins are waiting */
  status: () => string
  version: string
}

const INSTRUCTIONS = `pinpoint-ui lets the user click UI elements in their running app (overlay hotkey Alt+Shift+P) and send them here. Each pin says exactly where the element is: CSS selector, DOM path, React component and source file:line when known, current classes and computed styles, and the user's note on what should change.
Call get_pins when the user says they pinned, marked, selected or clicked something, mentions pinpoint, or asks you to fix "this" or "what I sent" in the UI. Call wait_for_pins when they say they are about to pin something. Edit the source files the pins point to; the selectors help you find the element when no file is given.
After your edit has reloaded in the browser, call verify_pins to measure the same elements again: it reports which styles, classes and text changed, and checks the exact result you aimed for when you pass expect.`

const TOOLS = [
  {
    name: 'get_pins',
    title: 'Get pinned UI elements',
    description:
      'Returns the UI elements the user pinned in the browser with the pinpoint overlay and sent to you, as a ready-to-follow prompt: for each element its CSS selector, DOM path, React component and source file:line when known, classes, computed styles and the user\'s note. Pins are removed once read unless keep is true.',
    inputSchema: {
      type: 'object',
      properties: { keep: { type: 'boolean', description: 'Leave the pins waiting so they can be read again. Default false.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for_pins',
    title: 'Wait for the user to pin UI elements',
    description: `Waits until the user presses Send in the pinpoint overlay, then returns those pins like get_pins does. Use it when the user says they will now pin something. Gives up after timeout_seconds (default ${DEFAULT_WAIT_SECONDS}, at most ${MAX_WAIT_SECONDS}).`,
    inputSchema: {
      type: 'object',
      properties: { timeout_seconds: { type: 'number', minimum: 1, maximum: MAX_WAIT_SECONDS, description: `Default ${DEFAULT_WAIT_SECONDS}` } },
      additionalProperties: false,
    },
  },
  {
    name: 'verify_pins',
    title: 'Verify the edit on the pinned UI elements',
    description:
      `Measures the elements the user last sent again, on the live page, and reports what changed since they were pinned: each style (before → after), classes added or removed, text, and elements no longer found. Call it after your edit has reloaded in the browser. Pass expect to check the exact result you aimed for, e.g. [{"pin":1,"property":"background-color","equals":"#dc2626"},{"pin":2,"hasClass":"text-lg"}]. property takes any CSS property or a name from the prompt's styles line (bg, radius, padding, font); colours compare as hex. Waits up to timeout_seconds (default ${DEFAULT_VERIFY_SECONDS}, at most ${MAX_VERIFY_SECONDS}) for the page to answer.`,
    inputSchema: {
      type: 'object',
      properties: {
        expect: {
          type: 'array',
          maxItems: 50,
          description: 'What each pin should look like now. Give one of property + equals, hasClass, lacksClass or text per item.',
          items: {
            type: 'object',
            properties: {
              pin: { type: 'integer', minimum: 1, description: 'The pin number from the prompt: [1], [2] ...' },
              property: { type: 'string', description: 'CSS property (background-color, font-size) or a styles-line name (bg, radius)' },
              equals: { type: 'string', description: 'The value property should have, e.g. #dc2626 or 16px' },
              hasClass: { type: 'string' },
              lacksClass: { type: 'string' },
              text: { type: 'string', description: 'The visible text should contain this' },
            },
            required: ['pin'],
            additionalProperties: false,
          },
        },
        timeout_seconds: { type: 'number', minimum: 1, maximum: MAX_VERIFY_SECONDS, description: `Default ${DEFAULT_VERIFY_SECONDS}` },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clear_pins',
    title: 'Clear pinned UI elements',
    description: 'Discards every pin that is waiting, without reading it.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]

const PROMPTS = [
  {
    name: 'pins',
    title: 'Pinned UI elements',
    description: 'Inserts the UI elements you pinned and sent from the pinpoint overlay, ready for the agent to edit.',
    arguments: [],
  },
]

function negotiate(requested: unknown): string {
  return typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0]
}

export function createMcpHandler(options: McpOptions) {
  const running = new Map<Id, AbortController>()

  const emptyText = () =>
    `No pins are waiting. In the app, press Alt+Shift+P, click the elements, write what should change and press Send. (${options.status()})`

  async function readPins(keep: boolean): Promise<string> {
    const batches = await (await options.source()).take(keep)
    return batches.length ? formatBatches(batches) : emptyText()
  }

  async function callTool(name: unknown, args: Record<string, unknown>, signal: AbortSignal) {
    const source = await options.source()
    if (name === 'get_pins') {
      return { content: [{ type: 'text', text: await readPins(args.keep === true) }] }
    }
    if (name === 'wait_for_pins') {
      const requested = typeof args.timeout_seconds === 'number' && args.timeout_seconds > 0 ? args.timeout_seconds : DEFAULT_WAIT_SECONDS
      const seconds = Math.min(requested, MAX_WAIT_SECONDS)
      const batches = await source.wait(seconds * 1000, signal)
      const text = batches.length ? formatBatches(batches) : `No pins arrived within ${seconds} seconds. (${options.status()})`
      return { content: [{ type: 'text', text }] }
    }
    if (name === 'verify_pins' && options.verifier) {
      const expect = cleanExpectations(args.expect)
      const requested = typeof args.timeout_seconds === 'number' && args.timeout_seconds > 0 ? args.timeout_seconds : DEFAULT_VERIFY_SECONDS
      const seconds = Math.min(requested, MAX_VERIFY_SECONDS)
      const answer = await (await options.verifier()).ask(expect, seconds * 1000, signal)
      return { content: [{ type: 'text', text: formatAnswer(answer, seconds, options.status()) }] }
    }
    if (name === 'clear_pins') {
      const count = await source.clear()
      return { content: [{ type: 'text', text: count ? `Cleared ${count} waiting send${count === 1 ? '' : 's'}.` : 'Nothing was waiting.' }] }
    }
    throw new RpcError(-32602, `Unknown tool: ${String(name)}`)
  }

  async function dispatch(method: string, params: Record<string, unknown>, id: Id | null | undefined): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: negotiate(params.protocolVersion),
          capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: { name: 'pinpoint-ui-mcp', title: 'pinpoint-ui', version: options.version },
          instructions: INSTRUCTIONS,
        }
      case 'ping':
        return {}
      case 'tools/list':
        return { tools: options.verifier ? TOOLS : TOOLS.filter(tool => tool.name !== 'verify_pins') }
      case 'tools/call': {
        const abort = new AbortController()
        if (id !== undefined && id !== null) running.set(id, abort)
        try {
          const args = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {}
          return await callTool(params.name, args, abort.signal)
        } catch (error) {
          if (error instanceof RpcError) throw error
          // A tool that ran and failed reports it as a result, so the agent can read why
          return { content: [{ type: 'text', text: `pinpoint: ${error instanceof Error ? error.message : String(error)}` }], isError: true }
        } finally {
          if (id !== undefined && id !== null) running.delete(id)
        }
      }
      case 'prompts/list':
        return { prompts: PROMPTS }
      case 'prompts/get':
        if (params.name !== 'pins') throw new RpcError(-32602, `Unknown prompt: ${String(params.name)}`)
        return {
          description: PROMPTS[0].description,
          messages: [{ role: 'user', content: { type: 'text', text: await readPins(false) } }],
        }
      case 'resources/list':
        return { resources: [{ uri: RESOURCE_URI, name: 'pins', title: 'Pinned UI elements', description: 'The pins waiting to be read. Reading this does not remove them.', mimeType: 'text/plain' }] }
      case 'resources/templates/list':
        return { resourceTemplates: [] }
      case 'resources/read':
        if (params.uri !== RESOURCE_URI) throw new RpcError(-32002, `Resource not found: ${String(params.uri)}`)
        return { contents: [{ uri: RESOURCE_URI, mimeType: 'text/plain', text: await readPins(true) }] }
      default:
        throw new RpcError(-32601, `Method not found: ${method}`)
    }
  }

  /** Handles one message. Returns the response, or undefined for a notification. */
  async function handle(message: unknown): Promise<JsonRpcResponse | undefined> {
    if (!message || typeof message !== 'object' || (message as JsonRpcRequest).jsonrpc !== '2.0' || typeof (message as JsonRpcRequest).method !== 'string') {
      // Responses from the client (we never send requests) and junk without an id are ignored
      const id = (message as JsonRpcRequest | null)?.id
      if (message && typeof message === 'object' && !('result' in message) && !('error' in message) && id !== undefined) {
        return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'Invalid request' } }
      }
      return undefined
    }
    const request = message as JsonRpcRequest
    const params = request.params && typeof request.params === 'object' ? request.params : {}

    if (request.id === undefined) {
      if (request.method === 'notifications/cancelled') running.get(params.requestId as Id)?.abort()
      return undefined
    }
    try {
      return { jsonrpc: '2.0', id: request.id, result: await dispatch(request.method, params, request.id) }
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32603
      return { jsonrpc: '2.0', id: request.id, error: { code, message: error instanceof Error ? error.message : String(error) } }
    }
  }

  return { handle }
}

/** Parses one line of input. Batches (arrays, MCP 2025-03-26) are handled message by message. */
export async function handleLine(line: string, handle: (message: unknown) => Promise<JsonRpcResponse | undefined>): Promise<JsonRpcResponse | JsonRpcResponse[] | undefined> {
  if (!line.trim()) return undefined
  let message: unknown
  try {
    message = JSON.parse(line)
  } catch {
    return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }
  }
  if (Array.isArray(message)) {
    const responses = (await Promise.all(message.map(handle))).filter((r): r is JsonRpcResponse => r !== undefined)
    return responses.length ? responses : undefined
  }
  return handle(message)
}
