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
    intro: (count: number, react: boolean) =>
      `Edit ${count} UI element${count === 1 ? '' : 's'} in this ${react ? 'React' : 'HTML'} + Tailwind CSS ${react ? 'app' : 'page'}. Each block says where the element is and how it looks now.`,
    change: 'change',
    noNote: '(no note: ask before changing it)',
    rules: 'Change only these elements and keep everything else as it is. Prefer Tailwind utilities over inline styles. Reply with the edited markup or a minimal diff.',
  },
  tr: {
    intro: (count: number, react: boolean) =>
      `Bu ${react ? 'React + Tailwind CSS uygulamasında' : 'HTML + Tailwind CSS sayfasında'} ${count} arayüz öğesini düzenle. Her blok öğenin nerede olduğunu ve şu an nasıl göründüğünü söylüyor.`,
    change: 'değişiklik',
    noNote: '(not yok: değiştirmeden önce sor)',
    rules: 'Yalnızca bu öğeleri değiştir, geri kalan her şeyi olduğu gibi bırak. Satır içi stil yerine Tailwind sınıfları kullan. Düzenlenmiş kodu ya da en küçük farkı (diff) döndür.',
  },
} satisfies Record<PromptLanguage, unknown>

function block(pin: PinSnapshot, index: number, language: PromptLanguage): string {
  const words = copy[language]
  const lines = [`[${index + 1}] <${pin.tag}>${pin.text ? ` "${pin.text}"` : ''}`]
  const source = formatSource(pin.source)
  if (source) lines.push(`${pin.source?.file && !pin.source.compiled ? 'source' : 'component'}: ${source}`)
  lines.push(`selector: ${pin.selector}`)
  if (pin.path && pin.path !== pin.selector) lines.push(`path: ${pin.path}`)
  if (pin.classes) lines.push(`classes: ${pin.classes}`)
  lines.push(`styles: ${formatStyles(pin.styles)}`)
  lines.push(`${words.change}: ${pin.note || words.noNote}`)
  return lines.join('\n')
}

export function buildPrompt(pins: PinSnapshot[], language: PromptLanguage): string {
  if (pins.length === 0) return ''
  const words = copy[language]
  const react = pins.some(pin => pin.source?.component || pin.source?.file)
  return [words.intro(pins.length, react), ...pins.map((pin, index) => block(pin, index, language)), words.rules].join('\n\n')
}
