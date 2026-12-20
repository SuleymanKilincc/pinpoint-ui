// The computed styles an agent needs to change an element, written as briefly as possible:
// defaults are left out, colours become hex, and four equal sides become one value.

export type StyleEntry = [name: string, value: string]

function hexPair(value: number): string {
  return Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')
}

/** `rgb(79, 70, 229)` → `#4f46e5`, `rgba(0, 0, 0, 0.5)` → `#00000080`, `rgba(0,0,0,0)` → `transparent` */
export function toHex(color: string): string {
  const match = color.match(/^rgba?\(([^)]+)\)$/)
  if (!match) return color
  const parts = match[1].split(/[\s,/]+/).filter(Boolean)
  const [r, g, b] = parts.slice(0, 3).map(Number)
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : Number(parts[3])
  if ([r, g, b, alpha].some(Number.isNaN)) return color
  if (alpha === 0) return 'transparent'
  const hex = `#${hexPair(r)}${hexPair(g)}${hexPair(b)}`
  if (alpha < 1) return `${hex}${hexPair(alpha * 255)}`
  // #ffffff → #fff
  return /^#(.)\1(.)\2(.)\3$/.test(hex) ? `#${hex[1]}${hex[3]}${hex[5]}` : hex
}

function sides(style: CSSStyleDeclaration, property: 'margin' | 'padding'): string {
  const [top, right, bottom, left] = ['top', 'right', 'bottom', 'left'].map(side => style.getPropertyValue(`${property}-${side}`))
  if ([top, right, bottom, left].every(value => value === '0px')) return ''
  if (top === right && right === bottom && bottom === left) return top
  if (top === bottom && right === left) return `${top} ${right}`
  if (right === left) return `${top} ${right} ${bottom}`
  return `${top} ${right} ${bottom} ${left}`
}

const unset = (value: string, ...defaults: string[]) => !value || defaults.includes(value)

export function compactStyles(el: Element): StyleEntry[] {
  const view = el.ownerDocument.defaultView ?? window
  const s = view.getComputedStyle(el)
  const rect = el.getBoundingClientRect()
  const out: StyleEntry[] = []
  const add = (name: string, value: string) => {
    if (value.trim()) out.push([name, value])
  }

  add('display', s.display)
  if (s.position !== 'static') add('position', s.position)
  add('size', `${Math.round(rect.width)}×${Math.round(rect.height)}`)

  const margin = sides(s, 'margin')
  if (margin) add('margin', margin)
  const padding = sides(s, 'padding')
  if (padding) add('padding', padding)

  if (s.display.includes('flex')) {
    if (!unset(s.flexDirection, 'row')) add('flex-direction', s.flexDirection)
    if (!unset(s.justifyContent, 'normal', 'flex-start', 'start')) add('justify', s.justifyContent)
    if (!unset(s.alignItems, 'normal', 'stretch')) add('align', s.alignItems)
  }
  if (s.display.includes('grid')) {
    const columns = s.gridTemplateColumns
    if (!unset(columns, 'none')) add('columns', columns.length > 48 ? `${columns.split(' ').length} tracks` : columns)
  }
  if ((s.display.includes('flex') || s.display.includes('grid')) && !unset(s.rowGap, 'normal', '0px')) {
    add('gap', s.rowGap === s.columnGap ? s.rowGap : `${s.rowGap} ${s.columnGap}`)
  }

  add('color', toHex(s.color))
  const background = toHex(s.backgroundColor)
  if (background !== 'transparent') add('bg', background)
  if (!unset(s.backgroundImage, 'none')) add('bg-image', s.backgroundImage.length > 48 ? `${s.backgroundImage.slice(0, 47)}…` : s.backgroundImage)
  add('font', `${s.fontSize}/${s.lineHeight} ${s.fontWeight}`)
  if (!unset(s.textAlign, 'start', 'left')) add('text-align', s.textAlign)

  if (s.borderTopWidth !== '0px' && s.borderTopStyle !== 'none') {
    add('border', `${s.borderTopWidth} ${s.borderTopStyle} ${toHex(s.borderTopColor)}`)
  }
  if (s.borderTopLeftRadius !== '0px') add('radius', s.borderTopLeftRadius)
  if (!unset(s.boxShadow, 'none')) add('shadow', 'yes')
  if (Number(s.opacity) < 1) add('opacity', s.opacity)

  return out
}

export function formatStyles(entries: StyleEntry[]): string {
  return entries.map(([name, value]) => `${name}:${value}`).join('; ')
}
