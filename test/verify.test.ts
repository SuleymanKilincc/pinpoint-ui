// Verification: the before/after comparison, finding elements again after a re-render, the
// agent's expectations, the overlay's Verify button and the MCP round trip (verify_pins asks,
// the overlay measures and answers).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mount } from './setup.ts'
import {
  diffStyles,
  findAgain,
  formatReport,
  mountOverlay,
  parseBaselines,
  parseExpectations,
  summarizeReport,
  takeBaseline,
  verifyPins,
} from '../src/index.ts'
import { VerifyHub, formatAnswer, parseReport } from '../mcp/src/verify.ts'
import { PinStore } from '../mcp/src/store.ts'
import { createPinServer, listen } from '../mcp/src/http.ts'
import { createMcpHandler } from '../mcp/src/protocol.ts'

const PAGE = `<section class="p-6">
  <h2 style="font-size: 20px">Pricing</h2>
  <button class="rounded-lg bg-indigo-600 px-4" style="background-color: rgb(79, 70, 229); padding: 8px 16px">Save</button>
  <p>Cancel any time.</p>
</section>`

const now = () => new Date('2026-12-21T17:00:00.000Z')

test('a pin nobody touched reads as unchanged; a restyled one lists each style before → after', () => {
  const root = mount(PAGE)
  const button = root.querySelector('button')!
  const heading = root.querySelector('h2')!
  const baselines = [takeBaseline(button, root, 'Make it red', 1), takeBaseline(heading, root, '', 2)]
  assert.equal(baselines[0].selector, 'button.rounded-lg')

  // The agent's edit: a new background class and colour, more padding
  button.classList.replace('bg-indigo-600', 'bg-red-600')
  button.style.backgroundColor = 'rgb(220, 38, 38)'
  button.style.padding = '12px 20px'

  const report = verifyPins(baselines, root, { live: new Map([[1, button], [2, heading]]), now })
  const [first, second] = report.pins
  assert.equal(first.status, 'changed')
  assert.equal(first.foundBy, 'same')
  assert.deepEqual(first.changes, [
    { name: 'padding', before: '8px 16px', after: '12px 20px' },
    { name: 'bg', before: '#4f46e5', after: '#dc2626' },
  ])
  assert.deepEqual(first.classesAdded, ['bg-red-600'])
  assert.deepEqual(first.classesRemoved, ['bg-indigo-600'])
  assert.equal(second.status, 'unchanged')
  assert.deepEqual([report.changed, report.unchanged, report.missing], [1, 1, 0])
  assert.equal(report.at, '2026-12-21T17:00:00.000Z')
})

test('after a re-render the element is found again: by selector, by text, then by position', () => {
  const root = mount(PAGE)
  const baseline = takeBaseline(root.querySelector('button')!, root, '', 1)

  // React replaced the node but kept its markup
  root.innerHTML = PAGE
  assert.equal(findAgain(baseline, root)?.by, 'selector')

  // The class the selector used is gone (the agent swapped it), but the text is the same
  root.querySelector('button')!.className = 'bg-red-600 px-4'
  const byText = findAgain(baseline, root)
  assert.equal(byText?.by, 'text')
  assert.equal(byText?.el, root.querySelector('button'))

  // Both changed: the selector without its classes still points at the one button
  root.querySelector('button')!.textContent = 'Save changes'
  const byPosition = findAgain(baseline, root)
  assert.equal(byPosition?.by, 'structure')

  // Gone altogether
  root.querySelector('button')!.remove()
  assert.equal(findAgain(baseline, root), undefined)
  const report = verifyPins([baseline], root, { expect: [{ pin: 1, hasClass: 'bg-red-600' }] })
  assert.equal(report.pins[0].status, 'missing')
  assert.deepEqual([report.missing, report.failed], [1, 1])
  assert.equal(report.pins[0].checks[0].actual, 'element not found')
})

test('expectations pass or fail on what the page shows now', () => {
  const root = mount(PAGE)
  const button = root.querySelector('button')!
  const baselines = [takeBaseline(button, root, 'Make it red, rounder', 1)]
  button.style.backgroundColor = 'rgb(220, 38, 38)'
  button.textContent = 'Save changes'

  const report = verifyPins(baselines, root, {
    live: new Map([[1, button]]),
    expect: [
      { pin: 1, property: 'bg', equals: '#DC2626' },
      { pin: 1, property: 'background-color', equals: 'rgb(220, 38, 38)' },
      { pin: 1, property: 'padding', equals: '8px 16px' },
      { pin: 1, property: 'padding-top', equals: '8' },
      { pin: 1, hasClass: 'rounded-lg' },
      { pin: 1, lacksClass: 'bg-indigo-600' },
      { pin: 1, text: 'save CHANGES' },
      { pin: 1, property: 'radius', equals: '12px' },
    ],
  })
  const checks = report.pins[0].checks
  assert.deepEqual(checks.map(check => check.pass), [true, true, true, true, true, false, true, false])
  assert.equal(checks[5].actual, 'present')
  assert.equal(checks[7].actual, '0px', 'a style the prompt leaves out reads as its default')
  assert.deepEqual([report.passed, report.failed], [6, 2])
})

test('the report reads before → after per pin, in English and Turkish', () => {
  const root = mount(PAGE)
  const button = root.querySelector('button')!
  const baselines = [takeBaseline(button, root, 'Make it red', 1), takeBaseline(root.querySelector('p')!, root, 'Bigger', 2)]
  button.classList.replace('bg-indigo-600', 'bg-red-600')
  button.style.backgroundColor = 'rgb(220, 38, 38)'
  const report = verifyPins(baselines, root, { live: new Map([[1, button]]), expect: [{ pin: 1, property: 'bg', equals: '#dc2626' }, { pin: 2, property: 'font-size', equals: '18px' }] })

  assert.equal(
    formatReport(report, 'en'),
    [
      'Verification of 2 pinned elements, measured on the live page after the edit:',
      '[1] <button> "Save": changed\n  asked: Make it red\n  bg: #4f46e5 → #dc2626\n  classes: +bg-red-600 -bg-indigo-600\n  ✓ bg = #dc2626',
      // jsdom has no font sizes, so the check reads (not set) there
      '[2] <p> "Cancel any time.": unchanged\n  asked: Bigger\n  ✗ font-size = 18px (now: (not set))',
      '1 changed · 1 unchanged · checks 1/2 passed',
    ].join('\n\n'),
  )
  assert.match(formatReport(report, 'tr'), /^2 işaretli öğenin doğrulaması/)
  assert.match(formatReport(report, 'tr'), /\[1\] <button> "Save": değişti\n  istenen: Make it red/)
  assert.equal(summarizeReport(report, 'tr'), '1 değişti · 1 değişmedi · kontroller 1/2 geçti')
})

test('diffStyles lists styles that appeared or went away', () => {
  assert.deepEqual(diffStyles([['display', 'block'], ['shadow', 'yes']], [['display', 'flex'], ['radius', '8px']]), [
    { name: 'display', before: 'block', after: 'flex' },
    { name: 'shadow', before: 'yes', after: undefined },
    { name: 'radius', before: undefined, after: '8px' },
  ])
})

test('expectations and stored baselines from untrusted JSON are checked', () => {
  assert.deepEqual(
    parseExpectations([{ pin: 1, property: 'bg', equals: '#fff' }, { pin: 0, hasClass: 'x' }, { pin: 2 }, 'junk', { pin: 3, equals: 4, property: 'opacity' }, { pin: 2, text: 'Hi', extra: true }]),
    [{ pin: 1, property: 'bg', equals: '#fff' }, { pin: 3, property: 'opacity', equals: '4' }, { pin: 2, text: 'Hi' }],
  )
  assert.deepEqual(parseExpectations('nope'), [])

  const root = mount(PAGE)
  const baseline = takeBaseline(root.querySelector('button')!, root, 'note', 1)
  assert.deepEqual(parseBaselines(JSON.parse(JSON.stringify([baseline, { pin: 'x' }, null]))), [baseline])
})

// ---- the overlay ---------------------------------------------------------------------------

function click(target: Element) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true }))
}
const panelOf = () => document.querySelector('pinpoint-overlay')!.shadowRoot!

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    data,
  }
}

test('overlay: Copy keeps a baseline, Verify shows what changed, and it survives a full reload', async () => {
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async () => undefined }, configurable: true })
  const storage = memoryStorage()
  const root = mount(PAGE)
  const reports: string[] = []
  const overlay = mountOverlay({ root, reactSource: false, active: true, agent: false, storage, onVerify: report => reports.push(summarizeReport(report)) })
  assert.equal(overlay.verify(), undefined, 'nothing to verify before anything was copied')

  click(root.querySelector('button')!)
  const note = panelOf().querySelector('textarea')!
  note.value = 'Make it red'
  note.dispatchEvent(new Event('input'))
  panelOf().querySelector<HTMLButtonElement>('button.primary')!.click()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.match(panelOf().querySelector('.verify')!.textContent!, /Last sent: 1 element/)
  assert.ok(storage.data.get('pinpoint:sent:/'))

  const button = root.querySelector('button')!
  button.style.backgroundColor = 'rgb(220, 38, 38)'
  panelOf().querySelector<HTMLButtonElement>('button.verify-button')!.click()
  assert.deepEqual(reports, ['1 changed · 0 unchanged'])
  assert.match(panelOf().querySelector('.report')!.textContent!, /bg: #4f46e5 → #dc2626/)
  overlay.destroy()

  // A full reload: new nodes, a new overlay, no pins; the baseline comes back from storage
  root.innerHTML = PAGE
  root.querySelector('button')!.style.backgroundColor = 'rgb(22, 163, 74)'
  const reloaded = mountOverlay({ root, reactSource: false, agent: false, storage })
  const report = reloaded.verify([{ pin: 1, property: 'bg', equals: '#16a34a' }])!
  assert.equal(reloaded.pinCount(), 0)
  assert.equal(report.pins[0].foundBy, 'selector')
  assert.equal(report.pins[0].note, 'Make it red')
  assert.deepEqual([report.changed, report.passed], [1, 1])
  reloaded.destroy()
})

test('MCP round trip: verify_pins waits until the overlay measured the pins it sent', async () => {
  const store = new PinStore()
  const hub = new VerifyHub()
  const server = createPinServer({ store, verify: hub })
  const port = await listen(server, 0)
  const { handle } = createMcpHandler({ source: () => store, verifier: () => hub, status: () => 'listening', version: '1' })
  const root = mount(PAGE)
  const overlay = mountOverlay({ root, reactSource: false, active: true, agent: `http://127.0.0.1:${port}`, storage: null })
  try {
    click(root.querySelector('button')!)
    assert.equal(await overlay.send(), true)
    await store.take()

    root.querySelector('button')!.style.backgroundColor = 'rgb(220, 38, 38)'
    const response = await handle({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'verify_pins', arguments: { expect: [{ pin: 1, property: 'bg', equals: '#dc2626' }], timeout_seconds: 10 } },
    })
    const text = (response!.result as { content: { text: string }[] }).content[0].text
    assert.match(text, /^Verification of 1 pinned element/)
    assert.match(text, /bg: #4f46e5 → #dc2626\n  ✓ bg = #dc2626/)
    assert.match(panelOf().querySelector('.report')!.textContent!, /✓ bg = #dc2626/, 'the user sees the same report')
    assert.match(hub.latest!.text, /1 changed/)
  } finally {
    overlay.destroy()
    server.close()
    server.closeAllConnections()
  }
})

test('verify hub: a request nobody picks up times out with the latest report; tools/list offers verify_pins', async () => {
  const hub = new VerifyHub()
  assert.deepEqual(await hub.ask([], 20), { latest: undefined })
  assert.equal(hub.pending, 0, 'a request that gave up is not measured later')
  assert.match(formatAnswer({}, 20, 'listening'), /^No page with the pinpoint overlay answered within 20 seconds\./)

  hub.report(parseReport({ text: 'Verification of 1 pinned element: unchanged', url: 'http://localhost:5173/' }, now()))
  const answer = await hub.ask([], 10)
  assert.match(formatAnswer(answer, 10, 'listening'), /newest report there is, from \d\d:\d\d:\d\d on http:\/\/localhost:5173\/, may be from before your edit:\n\nVerification of 1/)

  // The overlay takes the request, then answers it by id
  const asked = hub.ask([{ pin: 1, hasClass: 'x' }], 5000)
  const request = await hub.next(1000)
  assert.deepEqual(request?.expect, [{ pin: 1, hasClass: 'x' }])
  assert.equal(hub.report(parseReport({ id: request!.id, text: 'REPORT' }, now())), true)
  assert.equal((await asked).result?.text, 'REPORT')
  assert.equal(await hub.next(10), undefined)
  assert.throws(() => parseReport({ text: '  ' }, now()))

  const withVerify = createMcpHandler({ source: () => new PinStore(), verifier: () => hub, status: () => '', version: '1' })
  const tools = (await withVerify.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))!.result as { tools: { name: string }[] }
  assert.deepEqual(tools.tools.map(t => t.name), ['get_pins', 'wait_for_pins', 'verify_pins', 'clear_pins'])
  const bad = await withVerify.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_pins', arguments: { expect: 'red' } } })
  assert.equal((bad!.result as { isError: boolean }).isError, true)
})

function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
      let data = ''
      res.on('data', chunk => (data += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

test('HTTP: pages on this machine wait for requests and post reports; only the agent may ask', async () => {
  const hub = new VerifyHub()
  const server = createPinServer({ store: new PinStore(), verify: hub })
  const port = await listen(server, 0)
  const json = { 'content-type': 'application/json' }
  const page = { origin: 'http://localhost:5173' }
  try {
    assert.equal((await call(port, 'GET', '/verify/next?timeout=10', page)).status, 204)
    assert.equal((await call(port, 'GET', '/verify/next?timeout=10', { origin: 'https://example.com' })).status, 403)
    assert.equal((await call(port, 'POST', '/verify/report', { ...json, origin: 'https://example.com' }, JSON.stringify({ text: 'x' }))).status, 403)
    assert.equal((await call(port, 'POST', '/verify/report', { ...json, ...page }, JSON.stringify({ text: '' }))).status, 400)
    assert.equal((await call(port, 'POST', '/verify/ask', { ...json, ...page }, JSON.stringify({ timeout: 10 }))).status, 403)

    // Another pinpoint server (no Origin) asks; a page picks the request up and answers it
    const asking = call(port, 'POST', '/verify/ask', json, JSON.stringify({ expect: [{ pin: 1, text: 'Save' }], timeout: 5000 }))
    const next = await call(port, 'GET', '/verify/next?timeout=2000', page)
    assert.equal(next.status, 200)
    const { id, expect } = JSON.parse(next.body)
    assert.deepEqual(expect, [{ pin: 1, text: 'Save' }])
    const posted = await call(port, 'POST', '/verify/report', { ...json, ...page }, JSON.stringify({ id, text: 'REPORT', summary: { changed: 1 } }))
    assert.deepEqual(JSON.parse(posted.body), { ok: true, answered: true })
    const answer = JSON.parse((await asking).body)
    assert.equal(answer.result.text, 'REPORT')
    assert.deepEqual(answer.result.summary, { changed: 1, unchanged: 0, missing: 0, passed: 0, failed: 0 })
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
