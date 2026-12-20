// Before untrusted markup is shown, anything that could run code is taken out first:
// script-like tags, on* handlers and javascript: links. The cleaned nodes are imported as they
// are, never turned back into a string and parsed again.

const BLOCKED_TAGS = ['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'link', 'meta', 'base', 'noscript']
const URL_ATTRIBUTES = ['href', 'src', 'action', 'formaction', 'xlink:href', 'poster', 'background', 'ping']

function unsafeUrl(value: string): boolean {
  const compact = value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase()
  if (compact.startsWith('javascript:') || compact.startsWith('vbscript:')) return true
  return compact.startsWith('data:') && !compact.startsWith('data:image/')
}

export interface CleanMarkup {
  /** Nodes ready to append, owned by a detached document */
  nodes: Node[]
  /** The cleaned markup as text, e.g. the "paste everything" baseline for token counts */
  markup: string
}

export function sanitizeMarkup(html: string): CleanMarkup {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html')
  const body = doc.body

  body.querySelectorAll(BLOCKED_TAGS.join(',')).forEach(node => node.remove())
  body.querySelectorAll('*').forEach(el => {
    Array.from(el.attributes).forEach(attribute => {
      const name = attribute.name.toLowerCase()
      if (name.startsWith('on') || name === 'srcdoc') el.removeAttribute(attribute.name)
      else if (URL_ATTRIBUTES.includes(name) && unsafeUrl(attribute.value)) el.removeAttribute(attribute.name)
    })
  })

  return { nodes: Array.from(body.childNodes), markup: body.innerHTML.trim() }
}
