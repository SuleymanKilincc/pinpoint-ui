// Verification: after the agent edited the code, measure the pinned elements again and say what
// actually changed. A "baseline" is what an element looked like when its pin was copied or sent;
// the report compares it with the live page, and optional expectations ("background-color should
// be #dc2626") turn the comparison into pass or fail.

import { uniqueSelector, visibleText } from './dom.ts'
import { compactStyles, toHex, type StyleEntry } from './styles.ts'
import type { PromptLanguage } from './prompt.ts'

export interface Baseline {
  /** The pin's number in the prompt it went out with: [1], [2] ... */
  pin: number
  tag: string
  text: string
  selector: string
  classes: string[]
  styles: StyleEntry[]
  note: string
}

/** What the agent meant to achieve for one pin. Give one of property + equals, hasClass, lacksClass or text. */
export interface Expectation {
  pin: number
  /** A CSS property (background-color, font-size) or a name from the prompt's styles line (bg, radius, padding) */
  property?: string
  equals?: string
  hasClass?: string
  lacksClass?: string
  /** The element's visible text should contain this */
  text?: string
}

/** How the element was found again: the same node, its selector, its tag and text, or its selector without classes */
export type FoundBy = 'same' | 'selector' | 'text' | 'structure'

export interface StyleChange {
  name: string
  /** Missing when the style was not set before (a default the prompt leaves out) */
  before?: string
  after?: string
}

export interface CheckResult {
  expectation: Expectation
  pass: boolean
  /** What the page shows now, in the same form as the expectation */
  actual: string
}

export interface PinVerdict {
  pin: number
  tag: string
  /** Visible text when the pin was made */
  text: string
  note: string
  status: 'changed' | 'unchanged' | 'missing'
  foundBy?: FoundBy
  changes: StyleChange[]
  classesAdded: string[]
  classesRemoved: string[]
  /** Visible text now, only when it differs */
  textAfter?: string
  checks: CheckResult[]
}

export interface VerifyReport {
  /** When the page was measured, ISO 8601 */
  at: string
  pins: PinVerdict[]
  changed: number
  unchanged: number
  missing: number
  passed: number
  failed: number
}

const splitClasses = (value: string) => value.split(/\s+/).filter(Boolean)

/** Records how a pinned element looks now, so it can be compared after the agent's edit */
export function takeBaseline(el: Element, root: Element, note: string, pin: number): Baseline {
  return {
    pin,
    tag: el.tagName.toLowerCase(),
    text: visibleText(el),
    selector: uniqueSelector(el, root),
    classes: Array.from(el.classList),
    styles: compactStyles(el),
    note: note.trim(),
  }
}

function only(root: Element, selector: string): Element | undefined {
  try {
    const found = root.querySelectorAll(selector)
    return found.length === 1 ? found[0] : undefined
  } catch {
    return undefined
  }
}

// A class step in a selector, escapes included: `.bg-indigo-600`, `.hover\:bg-red-500`
const CLASS_STEP = /\.(?:\\.|[A-Za-z0-9_-])+/g

/**
 * Finds the pinned element on the page as it is now. The node itself is used while it is still
 * there (React keeps nodes across most hot reloads). Otherwise the stored selector, then the same
 * tag with the same text, then the selector without its classes, since the class that named the
 * element is often the very one the agent changed. Each must match exactly one element.
 */
export function findAgain(baseline: Baseline, root: Element, live?: Element): { el: Element; by: FoundBy } | undefined {
  if (live && live.isConnected && root.contains(live) && live !== root) return { el: live, by: 'same' }
  const bySelector = only(root, baseline.selector)
  if (bySelector) return { el: bySelector, by: 'selector' }
  if (baseline.text) {
    const sameText = Array.from(root.querySelectorAll(baseline.tag)).filter(el => visibleText(el) === baseline.text)
    if (sameText.length === 1) return { el: sameText[0], by: 'text' }
  }
  const relaxed = baseline.selector.replace(CLASS_STEP, '')
  if (relaxed !== baseline.selector) {
    const byStructure = only(root, relaxed)
    if (byStructure && byStructure.tagName.toLowerCase() === baseline.tag) return { el: byStructure, by: 'structure' }
  }
  return undefined
}

/** The styles that differ, in the order the prompt writes them */
export function diffStyles(before: StyleEntry[], after: StyleEntry[]): StyleChange[] {
  const old = new Map(before)
  const now = new Map(after)
  const names = [...new Set([...before.map(([name]) => name), ...after.map(([name]) => name)])]
  return names.filter(name => old.get(name) !== now.get(name)).map(name => ({ name, before: old.get(name), after: now.get(name) }))
}

// ---- expectations ------------------------------------------------------------------------

// The prompt's own short names, and what each reads when the prompt leaves it out
const COMPACT: Record<string, string> = {
  display: '', position: 'static', size: '', margin: '0px', padding: '0px', 'flex-direction': 'row', justify: 'normal',
  align: 'normal', columns: 'none', gap: '0px', color: '', bg: 'transparent', 'bg-image': 'none', font: '',
  'text-align': 'start', border: 'none', radius: '0px', shadow: 'none', opacity: '1',
}
const COLOR_PROPERTIES = new Set(['color', 'bg', 'background-color', 'border-color', 'border-top-color', 'outline-color', 'fill', 'stroke', 'text-decoration-color'])

function rgbToHex(value: string): string {
  const hex = value.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i)
  if (!hex) return value
  let digits = hex[1]
  if (digits.length <= 4) digits = digits.split('').map(d => d + d).join('')
  const [r, g, b] = [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16))
  const alpha = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1
  return toHex(`rgba(${r}, ${g}, ${b}, ${alpha})`)
}

/** A colour the way the prompt writes it: hex, short where possible. Names are resolved by the browser. */
function normalizeColor(value: string, doc: Document): string {
  const trimmed = value.trim().toLowerCase()
  if (trimmed.startsWith('#')) return rgbToHex(trimmed)
  if (/^rgba?\(/.test(trimmed)) return toHex(trimmed)
  if (trimmed === 'transparent') return trimmed
  // A colour name such as "red": let the browser turn it into rgb()
  const view = doc.defaultView
  if (!view || !doc.body) return trimmed
  const probe = doc.createElement('span')
  probe.style.color = trimmed
  if (!probe.style.color) return trimmed
  probe.style.display = 'none'
  doc.body.append(probe)
  const computed = view.getComputedStyle(probe).color
  probe.remove()
  return /^rgba?\(/.test(computed) ? toHex(computed) : trimmed
}

const squash = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()

function sameValue(property: string, expected: string, actual: string, doc: Document): boolean {
  if (COLOR_PROPERTIES.has(property)) return normalizeColor(expected, doc) === normalizeColor(actual, doc)
  const a = squash(expected)
  const b = squash(actual)
  if (a === b) return true
  // "16px" and "16" and "16.2px" count as the same length
  const length = /^(-?\d+(?:\.\d+)?)(px)?$/
  const x = a.match(length)
  const y = b.match(length)
  return Boolean(x && y && Math.abs(Number(x[1]) - Number(y[1])) < 0.5)
}

function readProperty(el: Element, entries: StyleEntry[], property: string): string {
  const name = property.trim().toLowerCase()
  if (name in COMPACT) {
    const entry = entries.find(([key]) => key === name)
    return entry ? entry[1] : COMPACT[name]
  }
  const view = el.ownerDocument.defaultView
  const value = view ? view.getComputedStyle(el).getPropertyValue(name).trim() : ''
  return COLOR_PROPERTIES.has(name) && /^rgba?\(/.test(value) ? toHex(value) : value
}

export function checkExpectation(el: Element, entries: StyleEntry[], expectation: Expectation): CheckResult {
  const doc = el.ownerDocument
  if (expectation.property !== undefined) {
    const actual = readProperty(el, entries, expectation.property)
    const property = expectation.property.trim().toLowerCase()
    return { expectation, actual, pass: expectation.equals !== undefined && sameValue(property, expectation.equals, actual, doc) }
  }
  if (expectation.hasClass !== undefined) {
    const has = el.classList.contains(expectation.hasClass)
    return { expectation, actual: has ? 'present' : 'absent', pass: has }
  }
  if (expectation.lacksClass !== undefined) {
    const has = el.classList.contains(expectation.lacksClass)
    return { expectation, actual: has ? 'present' : 'absent', pass: !has }
  }
  const text = visibleText(el, 200)
  return { expectation, actual: text, pass: expectation.text !== undefined && squash(text).includes(squash(expectation.text)) }
}

const MAX_EXPECTATIONS = 50
const MAX_FIELD = 200

/** Reads expectations from untrusted JSON (the agent's tool call). Drops anything malformed. */
export function parseExpectations(value: unknown): Expectation[] {
  if (!Array.isArray(value)) return []
  const out: Expectation[] = []
  for (const item of value.slice(0, MAX_EXPECTATIONS)) {
    if (!item || typeof item !== 'object') continue
    const data = item as Record<string, unknown>
    const pin = Number(data.pin)
    if (!Number.isInteger(pin) || pin < 1) continue
    const field = (key: string) => (typeof data[key] === 'string' && data[key] ? (data[key] as string).slice(0, MAX_FIELD) : undefined)
    const property = field('property')
    const equals = typeof data.equals === 'number' ? String(data.equals) : field('equals')
    const hasClass = field('hasClass')
    const lacksClass = field('lacksClass')
    const text = field('text')
    if (property && equals !== undefined) out.push({ pin, property, equals })
    else if (hasClass) out.push({ pin, hasClass })
    else if (lacksClass) out.push({ pin, lacksClass })
    else if (text) out.push({ pin, text })
  }
  return out
}

// ---- the report --------------------------------------------------------------------------

export interface VerifyOptions {
  /** The pinned nodes, by pin number, when the overlay still holds them */
  live?: ReadonlyMap<number, Element>
  expect?: Expectation[]
  now?: () => Date
}

/** Measures every baseline's element again and compares. Reads the live page; changes nothing. */
export function verifyPins(baselines: Baseline[], root: Element, options: VerifyOptions = {}): VerifyReport {
  const expect = options.expect ?? []
  const pins = baselines.map((baseline): PinVerdict => {
    const verdict: PinVerdict = {
      pin: baseline.pin, tag: baseline.tag, text: baseline.text, note: baseline.note,
      status: 'missing', changes: [], classesAdded: [], classesRemoved: [], checks: [],
    }
    const found = findAgain(baseline, root, options.live?.get(baseline.pin))
    const mine = expect.filter(e => e.pin === baseline.pin)
    if (!found) {
      verdict.checks = mine.map(expectation => ({ expectation, pass: false, actual: 'element not found' }))
      return verdict
    }
    const entries = compactStyles(found.el)
    const classes = Array.from(found.el.classList)
    const text = visibleText(found.el)
    verdict.foundBy = found.by
    verdict.changes = diffStyles(baseline.styles, entries)
    verdict.classesAdded = classes.filter(name => !baseline.classes.includes(name))
    verdict.classesRemoved = baseline.classes.filter(name => !classes.includes(name))
    if (text !== baseline.text) verdict.textAfter = text
    const changed = verdict.changes.length > 0 || verdict.classesAdded.length > 0 || verdict.classesRemoved.length > 0 || verdict.textAfter !== undefined
    verdict.status = changed ? 'changed' : 'unchanged'
    verdict.checks = mine.map(expectation => checkExpectation(found.el, entries, expectation))
    return verdict
  })
  const checks = pins.flatMap(pin => pin.checks)
  return {
    at: (options.now?.() ?? new Date()).toISOString(),
    pins,
    changed: pins.filter(pin => pin.status === 'changed').length,
    unchanged: pins.filter(pin => pin.status === 'unchanged').length,
    missing: pins.filter(pin => pin.status === 'missing').length,
    passed: checks.filter(check => check.pass).length,
    failed: checks.filter(check => !check.pass).length,
  }
}

const WORDS = {
  en: {
    title: (count: number) => `Verification of ${count} pinned element${count === 1 ? '' : 's'}, measured on the live page after the edit:`,
    status: { changed: 'changed', unchanged: 'unchanged', missing: 'not found on the page' },
    foundBy: { same: '', selector: '', text: ' (found by its text)', structure: ' (found by its position)' },
    classes: 'classes',
    text: 'text',
    unset: '(not set)',
    asked: 'asked',
    expectation: (e: Expectation) =>
      e.property !== undefined ? `${e.property} = ${e.equals}` : e.hasClass ? `has class ${e.hasClass}` : e.lacksClass ? `no class ${e.lacksClass}` : `text contains "${e.text}"`,
    actual: 'now',
    summary: (r: VerifyReport) =>
      [`${r.changed} changed`, `${r.unchanged} unchanged`, r.missing ? `${r.missing} not found` : '', r.passed + r.failed ? `checks ${r.passed}/${r.passed + r.failed} passed` : '']
        .filter(Boolean)
        .join(' · '),
  },
  tr: {
    title: (count: number) => `${count} işaretli öğenin doğrulaması, düzenlemeden sonra canlı sayfada ölçüldü:`,
    status: { changed: 'değişti', unchanged: 'değişmedi', missing: 'sayfada bulunamadı' },
    foundBy: { same: '', selector: '', text: ' (metninden bulundu)', structure: ' (konumundan bulundu)' },
    classes: 'sınıflar',
    text: 'metin',
    unset: '(yok)',
    asked: 'istenen',
    expectation: (e: Expectation) =>
      e.property !== undefined ? `${e.property} = ${e.equals}` : e.hasClass ? `${e.hasClass} sınıfı var` : e.lacksClass ? `${e.lacksClass} sınıfı yok` : `metin "${e.text}" içeriyor`,
    actual: 'şu an',
    summary: (r: VerifyReport) =>
      [`${r.changed} değişti`, `${r.unchanged} değişmedi`, r.missing ? `${r.missing} bulunamadı` : '', r.passed + r.failed ? `kontroller ${r.passed}/${r.passed + r.failed} geçti` : '']
        .filter(Boolean)
        .join(' · '),
  },
} satisfies Record<PromptLanguage, unknown>

/** One line for a panel or a status bar */
export function summarizeReport(report: VerifyReport, language: PromptLanguage = 'en'): string {
  return WORDS[language].summary(report)
}

/** The report as text for the agent or the panel: one block per pin, before → after */
export function formatReport(report: VerifyReport, language: PromptLanguage = 'en'): string {
  const words = WORDS[language]
  const blocks = report.pins.map(pin => {
    const lines = [`[${pin.pin}] <${pin.tag}>${pin.text ? ` "${pin.text}"` : ''}: ${words.status[pin.status]}${pin.foundBy ? words.foundBy[pin.foundBy] : ''}`]
    if (pin.note) lines.push(`  ${words.asked}: ${pin.note}`)
    for (const change of pin.changes) lines.push(`  ${change.name}: ${change.before ?? words.unset} → ${change.after ?? words.unset}`)
    if (pin.classesAdded.length || pin.classesRemoved.length) {
      lines.push(`  ${words.classes}: ${[...pin.classesAdded.map(name => `+${name}`), ...pin.classesRemoved.map(name => `-${name}`)].join(' ')}`)
    }
    if (pin.textAfter !== undefined) lines.push(`  ${words.text}: "${pin.text}" → "${pin.textAfter}"`)
    for (const check of pin.checks) {
      lines.push(`  ${check.pass ? '✓' : '✗'} ${words.expectation(check.expectation)}${check.pass ? '' : ` (${words.actual}: ${check.actual || words.unset})`}`)
    }
    return lines.join('\n')
  })
  return [words.title(report.pins.length), ...blocks, words.summary(report)].join('\n\n')
}

/** Baselines as plain JSON for sessionStorage; anything malformed is dropped */
export function parseBaselines(value: unknown): Baseline[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): Baseline[] => {
    if (!item || typeof item !== 'object') return []
    const b = item as Record<string, unknown>
    if (!Number.isInteger(b.pin) || typeof b.tag !== 'string' || typeof b.selector !== 'string' || !Array.isArray(b.styles)) return []
    const styles = b.styles.filter((s): s is StyleEntry => Array.isArray(s) && s.length === 2 && s.every(v => typeof v === 'string'))
    return [{
      pin: b.pin as number,
      tag: b.tag,
      text: typeof b.text === 'string' ? b.text : '',
      selector: b.selector,
      classes: Array.isArray(b.classes) ? b.classes.filter((c): c is string => typeof c === 'string') : splitClasses(String(b.classes ?? '')),
      styles,
      note: typeof b.note === 'string' ? b.note : '',
    }]
  })
}

