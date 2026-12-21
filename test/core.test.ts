import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mount } from './setup.ts'
import {
  buildPrompt,
  domPath,
  estimateTokens,
  sanitizeMarkup,
  savingsPercent,
  snapshotPin,
  toHex,
  uniqueSelector,
} from '../src/index.ts'

const CARD = `<div class="flex p-6">
  <div class="w-72 rounded-2xl">
    <div class="relative h-44"><span class="absolute">-20%</span></div>
    <div class="p-5">
      <p class="text-xs">Accessories</p>
      <h3 class="text-lg">Canvas Weekender Bag</h3>
      <div class="flex gap-2"><span>$96</span><span class="line-through">$120</span></div>
      <button class="mt-4 w-full bg-gray-900 text-white">Add to cart</button>
    </div>
  </div>
</div>
<form><input name="email" type="email" placeholder="jane@example.com" /><button type="submit">Send</button></form>`

test('every element gets a selector that matches only that element', () => {
  const root = mount(CARD)
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const selector = uniqueSelector(el, root)
    const found = root.querySelectorAll(selector)
    assert.equal(found.length, 1, selector)
    assert.equal(found[0], el, selector)
  }
})

test('naming attributes and ids make short selectors', () => {
  const root = mount(`${CARD}<section id="pricing"><a href="#">Plans</a></section>`)
  assert.equal(uniqueSelector(root.querySelector('input')!, root), 'input[name="email"]')
  assert.equal(uniqueSelector(root.querySelector('#pricing')!, root), '#pricing')
  assert.equal(uniqueSelector(root.querySelector('form button')!, root), 'button[type="submit"]')
})

test('the element itself is named by a class, not by a bare tag', () => {
  const root = mount(`<div class="p-6">
    <h1 class="text-xl">Overview</h1>
    <button class="rounded-lg bg-indigo-600 hover:bg-indigo-700">Export</button>
    <ul><li class="row">One</li><li class="row active">Two</li><li>Three</li></ul>
  </div>`)
  // The only button: still named by its first class, so it can be found in the source
  assert.equal(uniqueSelector(root.querySelector('button')!, root), 'button.rounded-lg')
  // The class no other item shares wins over the one they all share
  assert.equal(uniqueSelector(root.querySelector('li.active')!, root), 'li.active')
  // No class at all: position among its siblings, as before
  assert.equal(uniqueSelector(root.querySelectorAll('li')[2], root), 'li:nth-of-type(3)')
  // Variant classes such as hover:… never name an element
  const hoverOnly = mount('<p>a</p><p class="hover:underline">b</p>')
  assert.doesNotMatch(uniqueSelector(hoverOnly.querySelectorAll('p')[1], hoverOnly), /hover/)
})

test('the DOM path reads from the root down', () => {
  const root = mount(CARD)
  const button = root.querySelector('.p-5 > button')!
  assert.equal(domPath(button, root), 'div.flex.p-6 > div.w-72.rounded-2xl > div.p-5 > button.mt-4.w-full')
})

test('sanitizing removes scripts, handlers and script links', () => {
  const { markup, nodes } = sanitizeMarkup(
    '<p onclick="steal()">hi<script>alert(1)</script><a href=" java\tscript:alert(1)">x</a><img src="data:text/html,x"><img src="data:image/png;base64,AA"><iframe></iframe></p>',
  )
  assert.equal(markup, '<p>hi<a>x</a><img><img src="data:image/png;base64,AA"></p>')
  assert.equal(nodes.length, 1)
})

test('colours become short hex', () => {
  assert.equal(toHex('rgb(79, 70, 229)'), '#4f46e5')
  assert.equal(toHex('rgb(255 255 255)'), '#fff')
  assert.equal(toHex('rgba(0, 0, 0, 0.5)'), '#00000080')
  assert.equal(toHex('rgba(0, 0, 0, 0)'), 'transparent')
  assert.equal(toHex('oklch(0.6 0.2 250)'), 'oklch(0.6 0.2 250)')
})

test('the prompt has one block per pin, with the note', () => {
  const root = mount(CARD)
  const button = root.querySelector('.p-5 > button')!
  const prompt = buildPrompt([snapshotPin(button, root, 'Make it dark blue')], 'en')
  assert.match(prompt, /^Edit 1 UI element/)
  assert.match(prompt, /\[1\] <button> "Add to cart"/)
  assert.match(prompt, /selector: .+/)
  assert.match(prompt, /classes: mt-4 w-full bg-gray-900 text-white/)
  assert.match(prompt, /change: Make it dark blue/)
  assert.equal(buildPrompt([], 'en'), '')
  assert.match(buildPrompt([snapshotPin(button, root, '')], 'tr'), /değişiklik: \(not yok/)
})

test('token estimates are in a sensible range and savings are never negative', () => {
  const sentence = estimateTokens('Edit 1 UI element in this HTML + Tailwind CSS page.')
  assert.ok(sentence >= 10 && sentence <= 18, String(sentence))
  assert.equal(savingsPercent(120, 900), 87)
  assert.equal(savingsPercent(900, 100), 0)
  assert.equal(savingsPercent(10, 0), 0)
})

test('several pins with the same look say "same as [n]" instead of repeating it', () => {
  const root = mount(`<nav><a class="px-3 py-2 text-sm font-medium text-gray-700" href="/a">Docs</a><a class="px-3 py-2 text-sm font-medium text-gray-700" href="/b">Blog</a></nav>`)
  const [docs, blog] = Array.from(root.querySelectorAll('a'))
  const prompt = buildPrompt([snapshotPin(docs, root, 'Bold'), snapshotPin(blog, root, 'Bold too')], 'en')
  assert.match(prompt, /\[1\] <a> "Docs"[\s\S]*classes: px-3 py-2 text-sm font-medium text-gray-700\n/)
  assert.match(prompt, /\[2\] <a> "Blog"[\s\S]*classes: same as \[1\]\nstyles: same as \[1\]\n/)
  assert.match(buildPrompt([snapshotPin(docs, root, ''), snapshotPin(blog, root, '')], 'tr'), /classes: \[1\] ile aynı/)
})
