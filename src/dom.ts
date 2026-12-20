// Where an element sits inside a root: a selector that finds exactly that element, a readable
// path from the root down to it, and a short description (tag, text, classes).

export function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/[^a-zA-Z0-9_-]/g, ch => `\\${ch}`)
}

function quote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function tagOf(el: Element): string {
  return el.tagName.toLowerCase()
}

// Attributes that usually name an element on purpose, in the order they are tried
const ATTRIBUTE_HINTS = ['data-testid', 'data-test', 'data-id', 'name', 'aria-label', 'for', 'role']

function attributeHint(el: Element): string {
  for (const name of ATTRIBUTE_HINTS) {
    const value = el.getAttribute(name)
    if (value && value.length <= 40) return `[${name}=${quote(value)}]`
  }
  const type = el.getAttribute('type')
  if (type && (el.tagName === 'INPUT' || el.tagName === 'BUTTON')) return `[type=${quote(type)}]`
  return ''
}

function positionAmongSameTag(el: Element): { index: number; count: number } {
  const parent = el.parentElement
  if (!parent) return { index: 1, count: 1 }
  const same = Array.from(parent.children).filter(child => child.tagName === el.tagName)
  return { index: same.indexOf(el) + 1, count: same.length }
}

function segment(el: Element, alwaysNth: boolean, name = attributeHint(el)): string {
  const { index, count } = positionAmongSameTag(el)
  const nth = count > 1 && (alwaysNth || !name) ? `:nth-of-type(${index})` : ''
  return `${tagOf(el)}${name}${nth}`
}

// Classes that read cleanly in a selector, without escapes; variants such as hover:… are left out
const PLAIN_CLASS = /^-?[a-zA-Z_][a-zA-Z0-9_-]*$/

/**
 * The element's own class that the fewest elements of its kind share inside `root`, so a bare
 * `button` becomes `button.bg-indigo-600`: still short, but it names this button and can be found
 * in the source. Plain class names are preferred; ties go to the class written first.
 */
function distinctiveClass(el: Element, root: ParentNode): string {
  const classes = Array.from(el.classList).filter(name => !name.includes(':'))
  const candidates = classes.filter(name => PLAIN_CLASS.test(name))
  let best = ''
  let fewest = Infinity
  for (const name of candidates.length ? candidates : classes) {
    const selector = `.${cssEscape(name)}`
    let shared: number
    try {
      shared = root.querySelectorAll(`${tagOf(el)}${selector}`).length
    } catch {
      continue
    }
    if (shared < fewest) {
      best = selector
      fewest = shared
    }
  }
  return best
}

/** The element's own step: a naming attribute when it has one, otherwise its most telling class */
function ownSegment(el: Element, root: ParentNode, alwaysNth: boolean): string {
  return segment(el, alwaysNth, attributeHint(el) || distinctiveClass(el, root))
}

function findsOnly(root: ParentNode, selector: string, el: Element): boolean {
  try {
    const found = root.querySelectorAll(selector)
    return found.length === 1 && found[0] === el
  } catch {
    return false
  }
}

function uniqueId(el: Element, root: ParentNode): string | undefined {
  if (!el.id) return undefined
  const selector = `#${cssEscape(el.id)}`
  return findsOnly(root, selector, el) ? selector : undefined
}

function withClasses(el: Element, alwaysNth: boolean): string {
  const classes = Array.from(el.classList)
    .slice(0, 2)
    .map(name => `.${cssEscape(name)}`)
    .join('')
  const { index, count } = positionAmongSameTag(el)
  const nth = count > 1 && alwaysNth ? `:nth-of-type(${index})` : ''
  return `${tagOf(el)}${classes}${nth}`
}

/**
 * The shortest selector, built from the element upwards, that matches only this element inside
 * `root`. A unique id wins. The element itself is named by a naming attribute or, failing that,
 * by its most telling class, so the selector never ends in a bare tag that only works because the
 * root happens to hold one of them. Ancestors add tag names, naming attributes and :nth-of-type,
 * and at the top level the outermost element's first classes. If nothing shorter is unique, the
 * chain is anchored to the root with :scope.
 */
export function uniqueSelector(el: Element, root: Element): string {
  const own = uniqueId(el, root)
  if (own) return own

  for (const alwaysNth of [false, true]) {
    const parts: string[] = []
    let current: Element | null = el
    while (current && current !== root) {
      const anchor = current !== el ? uniqueId(current, root) : undefined
      parts.unshift(anchor ?? (current === el ? ownSegment(el, root, alwaysNth) : segment(current, alwaysNth)))
      const selector = parts.join(' > ')
      if (findsOnly(root, selector, el)) return selector
      // A unique ancestor id that still does not single the element out: try numbering every level
      if (anchor) break
      if (current.parentElement === root) {
        // At the top: name the outermost element by its classes as well
        const named = [withClasses(current, alwaysNth), ...parts.slice(1)].join(' > ')
        if (findsOnly(root, named, el)) return named
      }
      current = current.parentElement
    }
  }
  return `:scope > ${fullChain(el, root)}`
}

function fullChain(el: Element, root: Element): string {
  const parts: string[] = []
  let current: Element | null = el
  while (current && current !== root) {
    parts.unshift(segment(current, true))
    current = current.parentElement
  }
  return parts.join(' > ')
}

function readableStep(el: Element): string {
  const id = el.id ? `#${el.id}` : ''
  const classes = Array.from(el.classList).slice(0, 2)
  return `${tagOf(el)}${id}${classes.map(name => `.${name}`).join('')}`
}

/** The way down from the root, e.g. `main.flex > section > button.rounded-lg` */
export function domPath(el: Element, root: Element, maxSteps = 7): string {
  const steps: string[] = []
  let current: Element | null = el
  while (current && current !== root) {
    steps.unshift(readableStep(current))
    current = current.parentElement
  }
  if (steps.length > maxSteps) {
    return [...steps.slice(0, 2), '…', ...steps.slice(-(maxSteps - 3))].join(' > ')
  }
  return steps.join(' > ')
}

/** What a person would call the element: its visible text, or a form field's label text */
export function visibleText(el: Element, max = 60): string {
  const field = el as HTMLInputElement
  const raw =
    el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'
      ? field.placeholder || field.value || ''
      : el.getAttribute('aria-label') || el.textContent || ''
  const text = raw.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function classList(el: Element, max = 16): string {
  const classes = Array.from(el.classList)
  const shown = classes.slice(0, max).join(' ')
  return classes.length > max ? `${shown} …` : shown
}
