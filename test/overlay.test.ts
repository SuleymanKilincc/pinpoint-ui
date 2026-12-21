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

function hover(target: Element) {
  target.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, composed: true }))
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('several pins: reorder them, keep them through a re-render, and leave out ones that are gone', () => {
  const root = mount('<ul><li class="one">One</li><li class="two">Two</li><li class="three">Three</li></ul>')
  const overlay = mountOverlay({ root, reactSource: false, active: true })
  for (const item of Array.from(root.querySelectorAll('li'))) click(item)
  assert.equal(overlay.pinCount(), 3)

  const ups = panelOf().querySelectorAll<HTMLButtonElement>('button.up')
  assert.equal(ups[0].disabled, true, 'the first pin cannot move up')
  ups[2].click()
  assert.match(overlay.prompt(), /\[1\] <li> "One"[\s\S]*\[2\] <li> "Three"[\s\S]*\[3\] <li> "Two"/)
  assert.deepEqual(Array.from(panelOf().querySelectorAll('.num'), n => n.textContent), ['1', '2', '3'])

  // React replaces the node on re-render: the pin follows its selector to the new one
  const fresh = document.createElement('li')
  fresh.className = 'one'
  fresh.textContent = 'One'
  fresh.setAttribute('data-new', '')
  root.querySelector('li.one')!.replaceWith(fresh)
  assert.equal(overlay.pinCount(), 3)
  assert.match(overlay.prompt(), /\[1\] <li> "One"/)

  // An element that left the page drops out of the prompt, and the others are numbered without it
  root.querySelector('li.two')!.remove()
  assert.equal(overlay.pinCount(), 2)
  assert.match(overlay.prompt(), /^Edit 2 UI elements/)
  assert.doesNotMatch(overlay.prompt(), /"Two"/)
  panelOf().querySelector<HTMLButtonElement>('button.ghost[aria-label="Türkçe"]')!.click()
  assert.deepEqual(Array.from(panelOf().querySelectorAll('.num'), n => n.textContent), ['1', '2', '–'])
  assert.match(panelOf().querySelector('.pin.gone .where')!.textContent!, /sayfada yok/)

  // Removing a pin by its × button
  panelOf().querySelectorAll<HTMLButtonElement>('button.remove')[0].click()
  assert.equal(overlay.pinCount(), 1)
  overlay.destroy()
})

test('↑ picks the parent of the hovered element, ↓ goes back, Enter pins it', () => {
  const root = mount('<div class="card"><p class="body"><b>Hi</b> there</p></div>')
  const overlay = mountOverlay({ root, reactSource: false, active: true })
  hover(root.querySelector('b')!)
  press({ key: 'ArrowUp', code: 'ArrowUp' })
  press({ key: 'ArrowUp', code: 'ArrowUp' })
  press({ key: 'ArrowUp', code: 'ArrowUp' }) // the root itself is never picked
  press({ key: 'ArrowDown', code: 'ArrowDown' })
  press({ key: 'Enter', code: 'Enter' })
  assert.match(overlay.prompt(), /\[1\] <p> "Hi there"/)

  // A click while a parent is picked acts on the parent: here it unpins it again
  click(root.querySelector('b')!)
  assert.equal(overlay.pinCount(), 0)

  // In a note, plain arrows stay with the text
  hover(root.querySelector('b')!)
  click(root.querySelector('b')!)
  const note = panelOf().querySelector('textarea')!
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true, composed: true }))
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, composed: true }))
  assert.equal(overlay.pinCount(), 1)
  assert.match(overlay.prompt(), /\[1\] <b> "Hi"/)
  overlay.destroy()
})

test('screenshots: off by default, one image per pin when on, and a failed capture still sends the text', async () => {
  const { PinStore } = await import('../mcp/src/store.ts')
  const { createPinServer, listen } = await import('../mcp/src/http.ts')
  const { ScreenshotError } = await import('../src/index.ts')
  const store = new PinStore()
  const server = createPinServer({ store })
  const port = await listen(server, 0)
  const root = mount('<button class="save">Save</button><button class="cancel">Cancel</button>')
  let stopped = 0
  let fail = false
  const shot: number[] = []
  const captureTab = async () => {
    if (fail) throw new ScreenshotError('denied', 'Permission denied')
    return {
      live: true,
      async shoot(_el: Element, pin: number) {
        shot.push(pin)
        return { pin, mimeType: 'image/png' as const, data: 'iVBORw0KGgo=', width: 136, height: 56 }
      },
      stop: () => stopped++,
    }
  }
  const overlay = mountOverlay({ root, reactSource: false, active: true, agent: `http://127.0.0.1:${port}`, captureTab })
  try {
    click(root.querySelector('.save')!)
    click(root.querySelector('.cancel')!)
    const toggle = () => panelOf().querySelector<HTMLButtonElement>('button.shots')!
    assert.equal(toggle().getAttribute('aria-pressed'), 'false')
    assert.equal(await overlay.send(), true)
    assert.equal((await store.take())[0].images, undefined, 'no images unless turned on')

    toggle().click()
    assert.equal(toggle().getAttribute('aria-pressed'), 'true')
    assert.match(panelOf().querySelector('.stats')!.textContent!, /images ≈\d+ more/)
    assert.equal(await overlay.send(), true)
    const [batch] = await store.take()
    assert.deepEqual(batch.images?.map(image => image.pin), [1, 2])
    assert.deepEqual(shot, [1, 2])

    // Turning them off stops sharing the tab
    toggle().click()
    assert.equal(stopped, 1)

    toggle().click()
    fail = true
    const sendButton = panelOf().querySelector<HTMLButtonElement>('button.send')!
    sendButton.click()
    await until(() => sendButton.textContent !== 'Send')
    assert.equal(sendButton.textContent, 'Sent · no images')
    assert.match(sendButton.title, /not allowed/)
    const [textOnly] = await store.take()
    assert.equal(textOnly.images, undefined)
    assert.equal(textOnly.count, 2)
  } finally {
    overlay.destroy()
    server.close()
  }

  // Without a way to capture the tab (jsdom has no getDisplayMedia) there is no Images button
  const plain = mountOverlay({ root, reactSource: false, active: true, agent: `http://127.0.0.1:${port}` })
  click(root.querySelector('.save')!)
  assert.equal(panelOf().querySelector('button.shots'), null)
  plain.destroy()
})

test('a pin found only by its position is not moved to the next sibling when its element goes', () => {
  const root = mount('<ul><li>One</li><li>Two</li><li>Three</li></ul>')
  const overlay = mountOverlay({ root, reactSource: false, active: true })
  click(root.querySelectorAll('li')[1])
  assert.match(overlay.prompt(), /selector: li:nth-of-type\(2\)/)
  root.querySelectorAll('li')[1].remove()
  assert.equal(overlay.pinCount(), 0, 'the pin is gone, not moved to "Three"')
  assert.equal(overlay.prompt(), '')
  overlay.destroy()
})

test('a re-render redraws the markers and the panel by itself', async () => {
  const root = mount('<div><button class="save">Save</button><button class="undo">Undo</button></div>')
  const overlay = mountOverlay({ root, reactSource: false, active: true })
  click(root.querySelector('.save')!)
  click(root.querySelector('.undo')!)
  const marks = () => panelOf().querySelectorAll('.mark').length
  await until(() => marks() === 2)
  root.querySelector('.undo')!.remove()
  await until(() => marks() === 1)
  await until(() => panelOf().querySelector('.pin.gone') !== null)
  overlay.destroy()
})

test('screenshots: too many are trimmed, a refused send goes again as text, and a late share is stopped', async () => {
  const { MAX_IMAGES } = await import('../src/index.ts')
  const html = Array.from({ length: MAX_IMAGES + 2 }, (_, i) => `<i class="n${i}">${i}</i>`).join('')
  const root = mount(html)
  const bodies: { images?: unknown[] }[] = []
  let refuseImages = false
  const fetchStub = async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body)
    bodies.push(body)
    return { ok: !(refuseImages && body.images) } as Response
  }
  const realFetch = window.fetch
  ;(window as unknown as { fetch: unknown }).fetch = fetchStub
  let release: (() => void) | undefined
  let stopped = 0
  let slow = false
  const capture = {
    live: true,
    shoot: async (_el: Element, pin: number) => ({ pin, mimeType: 'image/png' as const, data: 'iVBORw0KGgo=', width: 10, height: 10 }),
    stop: () => stopped++,
  }
  const captureTab = () => (slow ? new Promise<typeof capture>(resolve => (release = () => resolve(capture))) : Promise.resolve(capture))
  const overlay = mountOverlay({ root, reactSource: false, active: true, screenshots: true, captureTab })
  try {
    for (const item of Array.from(root.querySelectorAll('i'))) click(item)
    assert.equal(await overlay.send(), true)
    assert.equal(bodies.at(-1)!.images!.length, MAX_IMAGES)

    refuseImages = true
    assert.equal(await overlay.send(), true)
    assert.equal(bodies.at(-1)!.images, undefined, 'sent again without the images')

    // The user turns Images off while the browser's picker is still open, then shares anyway
    panelOf().querySelector<HTMLButtonElement>('button.shots')!.click()
    panelOf().querySelector<HTMLButtonElement>('button.shots')!.click()
    slow = true
    const sending = overlay.send()
    panelOf().querySelector<HTMLButtonElement>('button.shots')!.click()
    release!()
    assert.equal(await sending, true)
    assert.equal(stopped, 2, 'Images off stopped the first share, and the late one was stopped as it arrived')
  } finally {
    overlay.destroy()
    ;(window as unknown as { fetch: unknown }).fetch = realFetch
  }
})

test('a node found again must look like the pinned one, and its parent too when siblings are counted', () => {
  const root = mount('<section><div class="card"><button class="buy">Buy</button></div><div class="card"><button class="buy">Buy</button><span>B</span></div><div class="card"><button class="buy">Buy</button><span>C</span></div></section>')
  const overlay = mountOverlay({ root, reactSource: false, active: true })
  click(root.querySelectorAll('button')[1])
  const selector = /selector: (.+)/.exec(overlay.prompt())![1]
  assert.match(selector, /:nth-of-type\(2\) > button\.buy$/)
  // Card B goes: card C's identical button now matches the selector, but its card reads differently
  root.querySelectorAll('.card')[1].remove()
  assert.equal(overlay.pinCount(), 0)
  overlay.destroy()

  const again = mount('<p><a class="link">Docs</a></p>')
  const other = mountOverlay({ root: again, reactSource: false, active: true })
  click(again.querySelector('a')!)
  // Re-rendered with other text: not assumed to be the same element
  again.querySelector('p')!.innerHTML = '<a class="link">Blog</a>'
  assert.equal(other.pinCount(), 0)
  other.destroy()
})

test('screenshots: a shot that finishes after Images is turned off is not sent', async () => {
  const root = mount('<button class="go">Go</button>')
  const bodies: { images?: unknown[] }[] = []
  const realFetch = window.fetch
  ;(window as unknown as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body))
    return { ok: true } as Response
  }
  let finish: (() => void) | undefined
  const capture = {
    live: true,
    shoot: (_el: Element, pin: number) =>
      new Promise<{ pin: number; mimeType: 'image/png'; data: string; width: number; height: number }>(resolve => {
        finish = () => resolve({ pin, mimeType: 'image/png', data: 'iVBORw0KGgo=', width: 10, height: 10 })
      }),
    stop: () => undefined,
  }
  const overlay = mountOverlay({ root, reactSource: false, active: true, screenshots: true, captureTab: async () => capture })
  try {
    click(root.querySelector('.go')!)
    const sending = overlay.send()
    await until(() => finish !== undefined)
    panelOf().querySelector<HTMLButtonElement>('button.shots')!.click()
    finish!()
    assert.equal(await sending, true)
    assert.equal(bodies.at(-1)!.images, undefined, 'only the text went')
  } finally {
    overlay.destroy()
    ;(window as unknown as { fetch: unknown }).fetch = realFetch
  }
})
