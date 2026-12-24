// Maps a line in a built script back to the original source file through the script's source
// map, so a React 19 element in a Next.js or Vite dev server points at `app/page.tsx:42` and not
// at a bundle chunk. Dev servers serve these maps; a production build usually has none, and then
// every function here returns undefined and the prompt keeps the component name only.
// Small on purpose: a base64 VLQ decoder and a search, with no source-map library.

import { cleanPath, isLibraryFile, reactSource, reactSourceChain, type SourceInfo } from './source.ts'

/** Reads a URL as text, or returns undefined when it cannot or may not be read */
export type FetchText = (url: string) => Promise<string | undefined>

interface RawMap {
  version?: number
  sources?: (string | null)[]
  sourceRoot?: string
  mappings?: string
  sections?: { offset: { line: number; column: number }; map: RawMap }[]
}

export interface OriginalPosition {
  file: string
  line: number
  column: number
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const DIGIT: Record<string, number> = {}
for (let i = 0; i < BASE64.length; i++) DIGIT[BASE64[i]] = i

/** Decodes one comma-separated segment of a `mappings` string into its numbers */
function decodeSegment(segment: string): number[] {
  const values: number[] = []
  let value = 0
  let shift = 0
  for (const char of segment) {
    const digit = DIGIT[char]
    if (digit === undefined) return values
    value += (digit & 31) << shift
    if (digit & 32) {
      shift += 5
    } else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1)
      value = 0
      shift = 0
    }
  }
  return values
}

/**
 * The original position of a 0-based generated line and column in a plain (not indexed) map:
 * the last mapping on that line that starts at or before the column.
 */
function lookup(map: RawMap, line: number, column: number): { source: number; line: number; column: number } | undefined {
  const lines = (map.mappings ?? '').split(';')
  if (line >= lines.length) return undefined
  // Source index, line and column are relative to the previous segment across the whole map,
  // so every line before the wanted one has to be decoded too
  let source = 0
  let sourceLine = 0
  let sourceColumn = 0
  let best: { source: number; line: number; column: number } | undefined
  for (let index = 0; index <= line; index++) {
    let generatedColumn = 0
    for (const segment of lines[index].split(',')) {
      if (!segment) continue
      const values = decodeSegment(segment)
      if (values.length === 0) continue
      generatedColumn += values[0]
      if (values.length >= 4) {
        source += values[1]
        sourceLine += values[2]
        sourceColumn += values[3]
        if (index === line && generatedColumn <= column) best = { source, line: sourceLine, column: sourceColumn }
      }
    }
  }
  return best
}

function sourceName(map: RawMap, index: number, mapUrl: string): string | undefined {
  const raw = map.sources?.[index]
  if (!raw) return undefined
  const joined = map.sourceRoot ? `${map.sourceRoot.replace(/\/?$/, '/')}${raw}` : raw
  // Relative names are relative to the map; absolute paths and other schemes stay as they are
  if (/^[a-z][a-z0-9+.-]*:/i.test(joined) || joined.startsWith('/')) return joined
  try {
    return new URL(joined, mapUrl).href
  } catch {
    return joined
  }
}

/** The original file, 1-based line and 1-based column for a 1-based position in a built script */
export function originalPosition(map: RawMap, line: number, column: number, mapUrl = ''): OriginalPosition | undefined {
  let target = map
  let row = line - 1
  let col = Math.max(0, column - 1)
  if (map.sections) {
    const section = [...map.sections]
      .reverse()
      .find(part => part.offset.line < row || (part.offset.line === row && part.offset.column <= col))
    if (!section) return undefined
    if (section.offset.line === row) col -= section.offset.column
    row -= section.offset.line
    target = section.map
  }
  const found = lookup(target, row, col)
  if (!found) return undefined
  const file = sourceName(target, found.source, mapUrl)
  return file ? { file, line: found.line + 1, column: found.column + 1 } : undefined
}

function decodeDataUrl(url: string): string | undefined {
  const comma = url.indexOf(',')
  if (comma < 0) return undefined
  const header = url.slice(0, comma)
  const body = url.slice(comma + 1)
  try {
    if (!header.endsWith(';base64')) return decodeURIComponent(body)
    const binary = atob(body)
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return undefined
  }
}

const MAP_COMMENT = /\/\/[#@]\s*sourceMappingURL=([^\s'"]+)\s*$/gm
const maps = new Map<string, Promise<{ map: RawMap; url: string } | undefined>>()

/** The source map of a built script, read once per script URL */
export function loadSourceMap(scriptUrl: string, fetchText: FetchText): Promise<{ map: RawMap; url: string } | undefined> {
  let pending = maps.get(scriptUrl)
  if (!pending) {
    pending = (async () => {
      const script = await fetchText(scriptUrl)
      if (script === undefined) return /^https?:/i.test(scriptUrl) ? undefined : devServerMap(scriptUrl, fetchText)
      const comments = Array.from(script.matchAll(MAP_COMMENT))
      const reference = comments.length ? comments[comments.length - 1][1] : undefined
      let text: string | undefined
      let url = scriptUrl
      if (reference?.startsWith('data:')) {
        text = decodeDataUrl(reference)
      } else {
        url = reference ? new URL(reference, scriptUrl).href : `${scriptUrl}.map`
        text = await fetchText(url)
      }
      return parseMap(text, url)
    })().catch(() => undefined)
    maps.set(scriptUrl, pending)
  }
  return pending
}

function parseMap(text: string | undefined, url: string): { map: RawMap; url: string } | undefined {
  if (!text) return undefined
  try {
    return { map: JSON.parse(text) as RawMap, url }
  } catch {
    return undefined
  }
}

/**
 * The source map of a script the page cannot read itself: the server chunk a Next.js server
 * component ran from (`file:///…/.next/server/…`), or a module webpack evaluated in the page
 * (`webpack-internal:///…`). Next.js's dev server hands these out on the page's own origin at
 * `/__nextjs_source-map`, where its error overlay reads them. Other dev servers answer 404, and
 * then there is no map.
 */
function devServerMap(scriptUrl: string, fetchText: FetchText): Promise<{ map: RawMap; url: string } | undefined> {
  return fetchText(`/__nextjs_source-map?filename=${encodeURIComponent(scriptUrl)}`).then(text => parseMap(text, scriptUrl))
}

/** Forgets every source map read so far, e.g. after the dev server rebuilt */
export function clearSourceMaps(): void {
  maps.clear()
}

/** Turns a runtime path (`/home/me/app/x.mjs`) into a URL that fetchText can read */
function asUrl(file: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(file)) return file
  return file.startsWith('/') ? `file://${file}` : file
}

/**
 * Maps one source location through its script's source map. Returns undefined when the file has
 * no line, has no readable map, or the map has nothing for that line.
 */
export async function resolveSource(source: SourceInfo, fetchText: FetchText): Promise<SourceInfo | undefined> {
  if (!source.file || !source.line) return undefined
  const scriptUrl = asUrl(source.file)
  const loaded = await loadSourceMap(scriptUrl, fetchText)
  if (!loaded) return undefined
  const position = originalPosition(loaded.map, source.line, source.column ?? 1, loaded.url)
  if (!position) return undefined
  return { component: source.component, file: position.file, line: position.line, column: position.column, compiled: false }
}

/** Reads same-origin URLs with fetch(); refuses everything else, so no request leaves the app */
export function sameOriginFetch(timeoutMs = 3000): FetchText {
  return async url => {
    try {
      if (typeof location === 'undefined' || new URL(url, location.href).origin !== location.origin) return undefined
      const controller = typeof AbortController === 'undefined' ? undefined : new AbortController()
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined
      try {
        const response = await fetch(url, { credentials: 'same-origin', signal: controller?.signal })
        return response.ok ? await response.text() : undefined
      } finally {
        if (timer) clearTimeout(timer)
      }
    } catch {
      return undefined
    }
  }
}

/**
 * The best source location for an element: walks the chain from `reactSourceChain`, maps built
 * files through their source maps, and skips locations that turn out to be inside a package.
 * Falls back to `reactSource` (no fetching) when nothing maps.
 */
export async function resolveReactSource(el: Element, fetchText: FetchText = sameOriginFetch()): Promise<SourceInfo | undefined> {
  for (const entry of reactSourceChain(el)) {
    if (!entry.file) continue
    const mapped = await resolveSource(entry, fetchText)
    if (mapped?.file && isLibraryFile(cleanPath(mapped.file))) continue
    if (mapped) return mapped
    if (!entry.compiled) return entry
  }
  return reactSource(el)
}
