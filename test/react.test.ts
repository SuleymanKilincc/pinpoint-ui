// Component names and source lines from a real React 19 dev build, rendered in jsdom. The fixture
// is compiled by esbuild with the JSX dev transform and a source map, like a dev server does.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { mount } from './setup.ts'
import {
  appFrame,
  buildPrompt,
  cleanPath,
  formatSource,
  originalPosition,
  reactSource,
  reactSourceChain,
  resolveReactSource,
  snapshotPin,
  type FetchText,
} from '../src/index.ts'

const fixture = fileURLToPath(new URL('./fixtures/App.tsx', import.meta.url))
const outfile = fileURLToPath(new URL('./.out/app.mjs', import.meta.url))
let root: HTMLElement

/** Reads file:// URLs from disk, the way a browser would fetch from the dev server */
const readLocal: FetchText = async url => {
  try {
    return await readFile(url.startsWith('file:') ? fileURLToPath(url) : url, 'utf8')
  } catch {
    return undefined
  }
}

let fixtureText = ''
function lineOf(text: string): number {
  return fixtureText.split('\n').findIndex(line => line.includes(text)) + 1
}

before(async () => {
  fixtureText = await readFile(fixture, 'utf8')
  await build({
    entryPoints: [fixture],
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    jsxDev: true,
    external: ['react', 'react-dom'],
    sourcemap: 'linked',
    nodePaths: [fileURLToPath(new URL('./fixtures/node_modules', import.meta.url))],
    outfile,
    logLevel: 'silent',
  })
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { App } = await import(pathToFileURL(outfile).href)
  root = mount('')
  const reactRoot = createRoot(root)
  React.act(() => reactRoot.render(React.createElement(App)))
})

test('React 19: the element points at the line in the compiled file and names its component', () => {
  const badge = root.querySelector('.badge')!
  const [first] = reactSourceChain(badge)
  assert.equal(first.component, 'PricingCard')
  assert.match(first.file!, /\.out\/app\.mjs$/)
})

test('React 19: the source map gives the original file and line', async () => {
  const badge = root.querySelector('.badge')!
  const source = await resolveReactSource(badge, readLocal)
  assert.ok(source?.file?.endsWith('test/fixtures/App.tsx'), source?.file)
  assert.equal(source.line, lineOf('className="badge"'))
  assert.equal(source.component, 'PricingCard')
})

test('React 19: an element a library renders points at where the app used the library', async () => {
  const link = root.querySelector('a.fake-link')!
  const source = await resolveReactSource(link, readLocal)
  assert.ok(source?.file?.endsWith('test/fixtures/App.tsx'), source?.file)
  assert.equal(source.line, lineOf('<FakeLink href'))
  assert.equal(source.component, 'App')
})

test('the prompt gets a source line with the component', async () => {
  const button = root.querySelector('button.buy')!
  const source = await resolveReactSource(button, readLocal)
  const prompt = buildPrompt([snapshotPin(button, root, 'Make it green', source)], 'en')
  assert.match(prompt, /in this React \+ Tailwind CSS app/)
  assert.match(prompt, new RegExp(`source: .*test/fixtures/App\\.tsx:${lineOf('className="buy"')} \\(PricingCard\\)`))
})

test('React 18: _debugSource is read directly, and the owner names the component', () => {
  const host = mount('<button>Save</button>')
  const button = host.querySelector('button')!
  function Hero() {}
  Object.assign(button, {
    __reactFiber$abc: {
      type: 'button',
      _debugSource: { fileName: '/home/me/app/src/Hero.tsx', lineNumber: 12, columnNumber: 7 },
      _debugOwner: { type: Hero, return: null },
    },
  })
  assert.equal(formatSource(reactSource(button)), '/home/me/app/src/Hero.tsx:12 (Hero)')
})

test('memo and forwardRef wrappers still give a name; no React means no source', () => {
  const host = mount('<p>x</p><p>y</p>')
  const [inside, outside] = Array.from(host.querySelectorAll('p'))
  function Banner() {}
  Object.assign(inside, { __reactFiber$abc: { type: 'p', _debugOwner: null, return: { type: { $$typeof: 'memo', type: { render: Banner } }, return: null } } })
  assert.deepEqual(reactSource(inside), { component: 'Banner' })
  assert.equal(reactSource(outside), undefined)
  assert.equal(snapshotPin(outside, host, '').source, undefined)
})

test('production builds get no source, not a minified component name', () => {
  const host = mount('<h2>Title</h2>')
  const heading = host.querySelector('h2')!
  function _() {}
  // A production fiber: no _debugOwner, _debugSource or _debugStack, and a minified name
  Object.assign(heading, { __reactFiber$abc: { type: 'h2', return: { type: _, return: null } } })
  assert.equal(reactSource(heading), undefined)
  assert.deepEqual(reactSourceChain(heading), [])
  assert.equal(snapshotPin(heading, host, '').source, undefined)
})

test('stack frames: React and packages are skipped; bundle chunks are marked compiled', () => {
  const chrome = [
    'Error: react-stack-top-frame',
    '    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:250:30)',
    '    at Header (http://localhost:5173/src/components/Header.tsx?t=1712:21:7)',
    '    at react_stack_bottom_frame (http://localhost:5173/node_modules/.vite/deps/react-dom_client.js?v=1:1:1)',
  ].join('\n')
  assert.deepEqual(appFrame(chrome), { file: 'http://localhost:5173/src/components/Header.tsx?t=1712', line: 21, column: 7 })
  assert.equal(cleanPath('http://localhost:5173/src/components/Header.tsx?t=1712'), 'src/components/Header.tsx')

  const safari = 'Error: react-stack-top-frame\njsxDEV@http://localhost:3000/_next/static/chunks/a1b2c3._.js:1:1\nHome@http://localhost:3000/_next/static/chunks/app_page_tsx_1a2b._.js:40:12'
  assert.deepEqual(appFrame(safari), { file: 'http://localhost:3000/_next/static/chunks/app_page_tsx_1a2b._.js', line: 40, column: 12 })

  const host = mount('<h1>Hi</h1>')
  const heading = host.querySelector('h1')!
  function Home() {}
  Object.assign(heading, { __reactFiber$abc: { type: 'h1', _debugStack: { stack: safari }, _debugOwner: { type: Home, return: null } } })
  // Without its source map a chunk line means nothing to a person: keep the name only
  assert.deepEqual(reactSource(heading), { component: 'Home' })
  assert.match(buildPrompt([snapshotPin(heading, host, '')], 'en'), /\ncomponent: Home\n/)
})

test('runtime paths become readable', () => {
  assert.equal(cleanPath('webpack-internal:///(app-pages-browser)/./app/page.tsx'), 'app/page.tsx')
  assert.equal(cleanPath('webpack://_N_E/./components/Nav.tsx'), 'components/Nav.tsx')
  assert.equal(cleanPath('turbopack:///[project]/app/page.tsx'), 'app/page.tsx')
  assert.equal(cleanPath('file:///home/me/app/src/App.tsx'), '/home/me/app/src/App.tsx')
  assert.equal(cleanPath('http://localhost:5173/@fs/home/me/lib/Button.tsx'), '/home/me/lib/Button.tsx')
})

test('index source maps (sections, as Turbopack writes them) are followed', async () => {
  const map = JSON.parse(await readLocal(pathToFileURL(`${outfile}.map`).href) as string)
  const sectioned = { version: 3, sections: [{ offset: { line: 0, column: 0 }, map: { version: 3, sources: [], mappings: '' } }, { offset: { line: 100, column: 0 }, map }] }
  const plain = originalPosition(map, 5, 10, pathToFileURL(outfile).href)
  const shifted = originalPosition(sectioned, 105, 10, pathToFileURL(outfile).href)
  assert.ok(plain)
  assert.deepEqual(shifted, plain)
})
