// Turns pinned elements into one prompt for a coding agent. Every pin becomes a short block:
// where the element is (selector and path), what it is (tag, text, classes), how it looks now
// (computed styles) and what should change (the note). Labels the agent reads stay terse.

import { classList, domPath, uniqueSelector, visibleText } from './dom.ts'
import { compactStyles, formatStyles, type StyleEntry } from './styles.ts'
import { formatSource, reactSource, type SourceInfo } from './source.ts'

export type PromptLanguage = 'en' | 'tr'

export interface PinSnapshot {
  tag: string
  text: string
  selector: string
  path: string
  classes: string
  styles: StyleEntry[]
  note: string
  /** React component and source line, when the page is a React dev build */
  source?: SourceInfo
}

/**
 * Reads everything the prompt needs from a live element, at the moment the prompt is built.
 * `source` defaults to what React's dev build knows without fetching anything (see reactSource);
 * pass the result of resolveReactSource for source-mapped lines, or null to leave it out.
 */
export function snapshotPin(el: Element, root: Element, note: string, source?: SourceInfo | null): PinSnapshot {
  return {
    tag: el.tagName.toLowerCase(),
    text: visibleText(el),
    selector: uniqueSelector(el, root),
    path: domPath(el, root),
    classes: classList(el),
    styles: compactStyles(el),
    note: note.trim(),
    source: source === null ? undefined : (source ?? reactSource(el)),
  }
}

const copy = {
  en: {
    intro: (count: number, react: boolean, tailwind: boolean) =>
      `Edit ${count} UI element${count === 1 ? '' : 's'} in this ${react ? 'React' : 'HTML'}${tailwind ? ' + Tailwind CSS' : ''} ${react ? 'app' : 'page'}. Each block says where the element is and how it looks now.`,
    change: 'change',
    noNote: '(no note: ask before changing it)',
    sameAs: (n: number) => `same as [${n}]`,
    rules: (tailwind: boolean) =>
      `Change only these elements and keep everything else as it is. ${tailwind ? 'Prefer Tailwind utilities over inline styles.' : 'Keep to the way the app already styles things.'} Reply with the edited markup or a minimal diff.`,
  },
  tr: {
    intro: (count: number, react: boolean, tailwind: boolean) =>
      `Bu ${react ? 'React' : 'HTML'}${tailwind ? ' + Tailwind CSS' : ''} ${react ? 'uygulamasında' : 'sayfasında'} ${count} arayüz öğesini düzenle. Her blok öğenin nerede olduğunu ve şu an nasıl göründüğünü söylüyor.`,
    change: 'değişiklik',
    noNote: '(not yok: değiştirmeden önce sor)',
    sameAs: (n: number) => `[${n}] ile aynı`,
    rules: (tailwind: boolean) =>
      `Yalnızca bu öğeleri değiştir, geri kalan her şeyi olduğu gibi bırak. ${tailwind ? 'Satır içi stil yerine Tailwind sınıfları kullan.' : 'Uygulamanın mevcut stil yöntemine uy.'} Düzenlenmiş kodu ya da en küçük farkı (diff) döndür.`,
  },
} satisfies Record<PromptLanguage, unknown>

/**
 * Several pins often share a lot (three links in a nav, the same heading on three cards). A block
 * whose source, path, classes or styles repeat an earlier block's says "same as [n]" instead.
 * The selector is always written out: it is what tells the elements apart.
 */
function block(pin: PinSnapshot, index: number, earlier: PinSnapshot[], language: PromptLanguage): string {
  const words = copy[language]
  // Short values stay: "same as [1]" would cost about as much as the value itself
  const repeat = (value: string, of: (other: PinSnapshot) => string) => {
    const match = value.length > 24 ? earlier.findIndex(other => of(other) === value) : -1
    return match >= 0 ? words.sameAs(match + 1) : value
  }
  const lines = [`[${index + 1}] <${pin.tag}>${pin.text ? ` "${pin.text}"` : ''}`]
  const source = formatSource(pin.source)
  if (source) lines.push(`${sourceLabel(pin)}: ${repeat(source, other => (sourceLabel(other) === sourceLabel(pin) ? formatSource(other.source) : ''))}`)
  lines.push(`selector: ${pin.selector}`)
  if (pin.path && pin.path !== pin.selector) lines.push(`path: ${repeat(pin.path, other => other.path)}`)
  if (pin.classes) lines.push(`classes: ${repeat(pin.classes, other => other.classes)}`)
  lines.push(`styles: ${repeat(formatStyles(pin.styles), other => formatStyles(other.styles))}`)
  lines.push(`${words.change}: ${pin.note || words.noNote}`)
  return lines.join('\n')
}

const sourceLabel = (pin: PinSnapshot) => (pin.source?.file && !pin.source.compiled ? 'source' : 'component')

// Class names only Tailwind writes this way: a variant (`hover:`, `md:`), an arbitrary value
// (`w-[42px]`), a colour step on a colour utility (`bg-indigo-600`), or one of its own scales
// (`text-3xl`, `rounded-lg`, `font-semibold`)
const TAILWIND_STRONG = /:|\[|^(?:bg|text|border|ring|outline|divide|fill|stroke|from|via|to|decoration|accent|caret|placeholder)-[a-z]+-(?:50|[1-9]00|950)(?:\/\d+)?$/
const TAILWIND_CLASS = /^(?:text|rounded|blur|max-w)-(?:xs|sm|md|lg|[2-9]?xl|full|none)$|^font-(?:thin|light|normal|medium|semibold|bold|extrabold|black)$|^-?(?:px|py|pt|pb|pl|pr|mx|my|mt|mb|ml|mr|gap|space-[xy]|w|h|size)-(?:\d+(?:\.5)?|px|full|screen|auto)$|^(?:bg|text)-(?:white|black|transparent)$|^(?:min-h-screen|flex-1|items-center|justify-between|justify-center|inline-flex|antialiased|col-span-\d+|row-span-\d+)$/
// Bootstrap's own classes, which Tailwind never has
const BOOTSTRAP_CLASS = /^(?:btn|btn-[a-z-]+|col|col-(?:sm|md|lg|xl|xxl|\d+)(?:-\d+)?|row|container-fluid|d-[a-z-]+|navbar(?:-[a-z-]+)?|form-control|form-select|card-body|img-fluid|text-bg-[a-z]+|[wh]-(?:25|50|75|100))$/

/**
 * A guess from the pinned elements' classes alone, for when the page itself cannot be read
 * (see pageUsesTailwind, which the overlay uses).
 */
export function looksLikeTailwind(pins: PinSnapshot[]): boolean {
  const classes = pins.flatMap(pin => pin.classes.split(/\s+/).filter(Boolean))
  if (classes.some(name => BOOTSTRAP_CLASS.test(name))) return false
  if (classes.some(name => TAILWIND_STRONG.test(name))) return true
  return classes.filter(name => TAILWIND_CLASS.test(name)).length >= 2
}

/**
 * True when the page's styles come from Tailwind CSS. v4 puts its theme on the root
 * (`--default-font-family`, `--spacing`, `--color-…`) and v3 gives every element `--tw-…`
 * variables; the names count even when a value is empty, as `--default-font-family` is when the
 * font it points at is not loaded. Otherwise the page's own style sheets are looked through for
 * Tailwind's rules.
 */
export function pageUsesTailwind(doc: Document): boolean {
  const view = doc.defaultView
  if (!view) return false
  const isTailwind = (name: string) => name === '--default-font-family' || name === '--default-mono-font-family' || name.startsWith('--tw-')
  for (const el of [doc.documentElement, doc.body]) {
    if (!el) continue
    const style = view.getComputedStyle(el)
    for (let i = 0; i < style.length; i++) if (isTailwind(style[i])) return true
    if (style.getPropertyValue('--default-font-family').trim() || style.getPropertyValue('--tw-ring-offset-width').trim()) return true
  }
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      // Another origin's sheet cannot be read
      continue
    }
    for (let i = 0; i < Math.min(rules.length, 50); i++) {
      const text = rules[i].cssText
      if (text.includes('--tw-') || text.startsWith('@layer theme')) return true
    }
  }
  return false
}

export interface PromptOptions {
  /** Whether the app uses Tailwind CSS. Left out, it is guessed from the pinned elements' classes. */
  tailwind?: boolean
}

export function buildPrompt(pins: PinSnapshot[], language: PromptLanguage, options: PromptOptions = {}): string {
  if (pins.length === 0) return ''
  const words = copy[language]
  const react = pins.some(pin => pin.source?.component || pin.source?.file)
  const tailwind = options.tailwind ?? looksLikeTailwind(pins)
  const blocks = pins.map((pin, index) => block(pin, index, pins.slice(0, index), language))
  return [words.intro(pins.length, react, tailwind), ...blocks, words.rules(tailwind)].join('\n\n')
}
