// The overlay in jsdom: the hotkey, pinning by click without the app seeing the click, notes,
// the prompt, and removal. jsdom has no layout, so positions are not checked here.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mount } from './setup.ts'
import { matchesHotkey, mountOverlay, parseHotkey } from '../src/index.ts'

function press(init: KeyboardEventInit) {
  window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }))
}

function click(target: Element) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true }))
}

function panelOf(): ShadowRoot {
  return document.querySelector('pinpoint-overlay')!.shadowRoot!
}

test('hotkeys match the physical key, so Alt+Shift+P works when Alt changes the letter', () => {
  const hotkey = parseHotkey('Alt+Shift+P')
  assert.ok(matchesHotkey(new KeyboardEvent('keydown', { key: 'Π', code: 'KeyP', altKey: true, shiftKey: true }), hotkey))
  assert.ok(!matchesHotkey(new KeyboardEvent('keydown', { key: 'P', code: 'KeyP', shiftKey: true }), hotkey))
  assert.ok(matchesHotkey(new KeyboardEvent('keydown', { key: 'F2', code: 'F2' }), parseHotkey('F2')))
})

test('pin mode: clicks pin elements and never reach the app', () => {
  const root = mount('<header class="flex"><h1>Shop</h1><button class="cta">Export</button></header>')
  let appClicks = 0
  root.querySelector('button')!.addEventListener('click', () => appClicks++)
  const copied: string[] = []
  const overlay = mountOverlay({ root, reactSource: false, onCopy: prompt => copied.push(prompt) })

  click(root.querySelector('button')!)
  assert.equal(appClicks, 1, 'pin mode is off at first')
  assert.equal(overlay.pinCount(), 0)

  press({ key: 'P', code: 'KeyP', altKey: true, shiftKey: true })
  assert.equal(overlay.active, true)
  click(root.querySelector('button')!)
  click(root.querySelector('h1')!)
  assert.equal(appClicks, 1, 'the app did not see the pinning clicks')
  assert.equal(overlay.pinCount(), 2)

  const notes = panelOf().querySelectorAll('textarea')
  assert.equal(notes.length, 2)
  notes[0].value = 'Align it right'
  notes[0].dispatchEvent(new Event('input'))
  const prompt = overlay.prompt()
  assert.match(prompt, /^Edit 2 UI elements in this HTML/)
  assert.match(prompt, /\[1\] <button> "Export"\nselector: button\.cta\n/)
  assert.match(prompt, /change: Align it right/)
  assert.match(panelOf().querySelector('.stats')!.textContent!, /≈\d+ tokens · \d+% fewer than the page markup/)

  // Clicking a pinned element again removes it; clicks inside the overlay pin nothing
  click(root.querySelector('h1')!)
  assert.equal(overlay.pinCount(), 1)
  click(panelOf().querySelector('.title')!)
  assert.equal(overlay.pinCount(), 1)

  press({ key: 'Escape', code: 'Escape' })
  assert.equal(overlay.active, false)
  click(root.querySelector('button')!)
  assert.equal(appClicks, 2)

  overlay.destroy()
  assert.equal(document.querySelector('pinpoint-overlay'), null)
})

test('the panel switches to Turkish and the prompt follows', () => {
  const root = mount('<button>Kaydet</button>')
  const overlay = mountOverlay({ root, reactSource: false, active: true, language: 'tr' })
  click(root.querySelector('button')!)
  assert.match(overlay.prompt(), /^Bu HTML \+ Tailwind CSS sayfasında 1 arayüz öğesini/)
  assert.match(panelOf().querySelector('.stats')!.textContent!, /token · sayfa kodundan %\d+ az/)
  overlay.destroy()
})

test('Send hands the prompt to the pinpoint MCP server, and reports false when none is running', async () => {
  const { PinStore } = await import('../mcp/src/store.ts')
  const { createPinServer, listen } = await import('../mcp/src/http.ts')
  const store = new PinStore()
  const server = createPinServer({ store })
  const port = await listen(server, 0)
  const root = mount('<button class="cta">Pay</button>')
  const sent: string[] = []
  const overlay = mountOverlay({ root, reactSource: false, active: true, agent: `http://127.0.0.1:${port}/`, onSend: prompt => sent.push(prompt) })
  try {
    click(root.querySelector('button')!)
    const sendButton = panelOf().querySelector<HTMLButtonElement>('button.send')!
    assert.equal(sendButton.textContent, 'Send')
    assert.equal(await overlay.send(), true)
    const [batch] = await store.take()
    assert.equal(batch.prompt, overlay.prompt())
    assert.equal(batch.url, 'http://localhost:5173/')
    assert.equal(batch.count, 1)
    assert.deepEqual(sent, [overlay.prompt()])
  } finally {
    overlay.destroy()
    server.close()
  }

  const offline = mountOverlay({ root, reactSource: false, active: true, agent: `http://127.0.0.1:${port}` })
  click(root.querySelector('button')!)
  assert.equal(await offline.send(), false)
  offline.destroy()

  const hidden = mountOverlay({ root, reactSource: false, active: true, agent: false })
  click(root.querySelector('button')!)
  assert.equal(panelOf().querySelector('button.send'), null)
  assert.equal(await hidden.send(), false)
  hidden.destroy()
})
