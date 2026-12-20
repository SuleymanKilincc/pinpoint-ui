// A browser-like document for the tests. jsdom has no layout, so sizes read as 0 there;
// selectors, paths, sanitizing and the prompt's shape do not depend on layout.
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5173/' })
const scope = globalThis as Record<string, unknown>
for (const name of ['window', 'document', 'DOMParser', 'Element', 'Node', 'HTMLElement', 'Event', 'MouseEvent', 'KeyboardEvent']) {
  scope[name] = (dom.window as unknown as Record<string, unknown>)[name]
}

/** A root element holding `html`, inside a shadow root like the one a preview uses */
export function mount(html: string): HTMLElement {
  const host = document.createElement('div')
  document.body.append(host)
  const root = document.createElement('div')
  host.attachShadow({ mode: 'open' }).append(root)
  root.innerHTML = html
  return root
}
