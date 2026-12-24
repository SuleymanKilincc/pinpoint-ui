// The computed styles an agent needs to change an element, written as briefly as possible:
// defaults are left out, colours become hex (from rgb, lab, lch, oklab or oklch), and four equal
// sides become one value.

export type StyleEntry = [name: string, value: string]

function hexPair(value: number): string {
  return Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')
}

// Browsers report Tailwind v4's colours (and any written in a modern space) in that space, e.g.
// `lab(38.4 52.6 -92.4)` or `oklch(0.51 0.26 277)`. These turn them into sRGB, 0–1 per channel.

/** Linear-light sRGB → the 0–255 values hex is written in */
function encode(linear: number): number {
  const c = Math.abs(linear) <= 0.0031308 ? 12.92 * linear : Math.sign(linear) * (1.055 * Math.abs(linear) ** (1 / 2.4) - 0.055)
  return c * 255
}

function oklabToRgb(l: number, a: number, b: number): number[] {
  const l1 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m1 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s1 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1,
    -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1,
    -0.0041960863 * l1 - 0.7034186147 * m1 + 1.707614701 * s1,
  ].map(encode)
}

/** CIE Lab (D50 white, as CSS defines it) → sRGB */
function labToRgb(l: number, a: number, b: number): number[] {
  const kappa = 24389 / 27
  const epsilon = 216 / 24389
  const fy = (l + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const inverse = (t: number) => (t ** 3 > epsilon ? t ** 3 : (116 * t - 16) / kappa)
  const x = inverse(fx) * 0.3457 / 0.3585
  const y = l > kappa * epsilon ? fy ** 3 : l / kappa
  const z = inverse(fz) * (1 - 0.3457 - 0.3585) / 0.3585
  return [
    3.1341359569958707 * x - 1.6173863321612538 * y - 0.4906619460083532 * z,
    -0.978795502912089 * x + 1.916254567259524 * y + 0.03344273116131949 * z,
    0.07195537988411677 * x - 0.2289768264158322 * y + 1.405386058324125 * z,
  ].map(encode)
}

/** `rgb(…)`, `lab(…)`, `lch(…)`, `oklab(…)` or `oklch(…)` as 0–255 channels and an alpha */
function channels(color: string): { rgb: number[]; alpha: number } | undefined {
  const match = color.match(/^(rgba?|lab|lch|oklab|oklch)\(([^)]+)\)$/)
  if (!match) return undefined
  const parts = match[2].split(/[\s,/]+/).filter(Boolean)
  const number = (part: string | undefined, percent = 1) =>
    part === undefined || part === 'none' ? 0 : part.endsWith('%') ? (parseFloat(part) / 100) * percent : parseFloat(part)
  const alpha = parts[3] === undefined ? 1 : number(parts[3])
  const space = match[1]
  let rgb: number[]
  if (space.startsWith('rgb')) {
    rgb = parts.slice(0, 3).map(part => number(part, 255))
  } else {
    const polar = space === 'lch' || space === 'oklch'
    const ok = space.startsWith('ok')
    const l = number(parts[0], ok ? 1 : 100)
    let a = number(parts[1], ok ? 0.4 : polar ? 150 : 125)
    let b = number(parts[2], ok ? 0.4 : 125)
    if (polar) {
      const hue = (parseFloat(parts[2] ?? '0') || 0) * (Math.PI / 180)
      ;[a, b] = [a * Math.cos(hue), a * Math.sin(hue)]
    }
    rgb = ok ? oklabToRgb(l, a, b) : labToRgb(l, a, b)
  }
  if ([...rgb, alpha].some(Number.isNaN)) return undefined
  return { rgb, alpha }
}

/**
 * `rgb(79, 70, 229)` → `#4f46e5`, `rgba(0, 0, 0, 0.5)` → `#00000080`, `rgba(0,0,0,0)` → `transparent`,
 * `lab(38.4 52.6 -92.4)` → `#4f39f6`. A colour well outside sRGB, which hex cannot write, stays as it is.
 */
export function toHex(color: string): string {
  const parsed = channels(color)
  if (!parsed) return color
  const { alpha } = parsed
  // Rounding and wide-gamut screens put many colours a little past 0–255: those are clamped
  if (parsed.rgb.some(value => value < -8 || value > 263)) return color
  const [r, g, b] = parsed.rgb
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
