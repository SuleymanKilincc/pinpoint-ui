// Which React component rendered an element, and where in the source that JSX was written.
// Only React development builds keep this information, so every step can come back empty: then
// the prompt simply has no source line. Nothing here imports React; it reads the debug fields
// React DOM puts on DOM nodes in development.
//
// React 16-18: each fiber has `_debugSource` ({ fileName, lineNumber, columnNumber }) when the app
// is compiled with the JSX dev transform. React 19 removed it; each fiber instead keeps
// `_debugStack`, an Error captured where the JSX element was created, whose stack points at the
// compiled file. `resolveSource` in sourcemap.ts maps such a location back to the original file.

export interface SourceInfo {
  /** Component whose render wrote the JSX for this element, e.g. `PricingCard` */
  component?: string
  /** File as the runtime knows it: a project path, an absolute path, or a script URL */
  file?: string
  line?: number
  column?: number
  /** True when `file` is a built script (a bundle chunk) rather than a source file */
  compiled?: boolean
}

interface Fiber {
  type?: unknown
  return?: Fiber | null
  _debugOwner?: Fiber | { name?: string } | null
  _debugSource?: { fileName?: string; lineNumber?: number; columnNumber?: number } | null
  _debugStack?: { stack?: string } | null
}

function fiberOf(el: Element): Fiber | undefined {
  let current: Element | null = el
  while (current) {
    const key = Object.keys(current).find(name => name.startsWith('__reactFiber$') || name.startsWith('__reactInternalInstance$'))
    if (key) return (current as unknown as Record<string, Fiber>)[key]
    current = current.parentElement
  }
  return undefined
}

/** React development builds set these fields on every fiber, null or not; production builds leave them out */
function isDevFiber(fiber: Fiber): boolean {
  return '_debugOwner' in fiber || '_debugSource' in fiber || '_debugStack' in fiber
}

function nameOfType(type: unknown, depth = 0): string | undefined {
  if (depth > 3 || !type) return undefined
  if (typeof type === 'function') {
    const fn = type as { displayName?: string; name?: string }
    return fn.displayName || fn.name || undefined
  }
  if (typeof type === 'object') {
    // memo(), forwardRef() and lazy() wrap the component in an object
    const wrapper = type as { displayName?: string; render?: unknown; type?: unknown }
    return wrapper.displayName || nameOfType(wrapper.render, depth + 1) || nameOfType(wrapper.type, depth + 1)
  }
  return undefined
}

function ownerName(owner: Fiber['_debugOwner']): string | undefined {
  if (!owner) return undefined
  if ('type' in owner && owner.type !== undefined) return nameOfType(owner.type)
  // Server components appear as plain objects with a name
  const name = (owner as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

/** The nearest component above the element, used when no owner is known */
function nearestComponentName(fiber: Fiber): string | undefined {
  let current: Fiber | null | undefined = fiber
  for (let steps = 0; current && steps < 50; steps++) {
    if (typeof current.type !== 'string') {
      const name = nameOfType(current.type)
      if (name) return name
    }
    current = current.return
  }
  return undefined
}

const FRAME = /((?:[a-z][a-z0-9+.-]*:\/\/\/?|\/)[^\s()@]*?):(\d+):(\d+)\)?\s*$/i
// Chrome's `at Name (url:line:col)`, where the URL itself may hold brackets, as webpack's
// `webpack-internal:///(app-pages-browser)/./app/page.tsx` does
const FRAME_IN_BRACKETS = /\(((?:[a-z][a-z0-9+.-]*:\/\/\/?|\/)\S*?):(\d+):(\d+)\)\s*$/i
// Frames inside React itself or in packages: skipped when looking for the app's own line
const LIBRARY = /(^|\/)node_modules\/|\/\.vite\/deps\/|react-jsx-dev-runtime|react-dom|\/react\/cjs\//
// Build output rather than a source file: needs a source map to mean anything to a person.
// `/.next/` covers the server chunks that Next.js's server components run from;
// `webpack-internal:` lines count in webpack's transformed module code, not in the file.
const COMPILED = /^webpack-internal:|\/_next\/static\/|\/static\/chunks\/|\/\.next\/|\/assets\/[^/]+-[\w-]{6,}\.js|\.bundle\.js|\/dist\//
// A server component's frame, replayed in the browser by React under a made-up URL:
// `about://React/Prerender/file:///app/.next/server/chunks/ssr/x.js?4` (React 19.2+) or
// `rsc://React/Server/file:///…?4` (earlier). The real file is the part after the environment
// name, without React's `?n` counter.
const SERVER_FRAME = /^(?:about|rsc):\/\/React\/[^/]+\/(.+?)(?:\?\d+)?$/

/** The file a server component's replayed frame really points at; other files stay as they are */
export function serverFile(file: string): string {
  const match = file.match(SERVER_FRAME)
  return match ? match[1] : file
}

export interface StackFrame {
  file: string
  line: number
  column: number
}

/** The first frame of a stack trace that belongs to the app, not to React or a package */
export function appFrame(stack: string): StackFrame | undefined {
  const lines = stack.split('\n')
  // React's own capture: the line after the message is always React's jsxDEV, even when a
  // bundler has renamed React's file into a chunk
  const skip = lines[0].includes('react-stack-top-frame') ? 2 : 1
  for (const raw of lines.slice(skip)) {
    if (raw.includes('react_stack_bottom_frame')) break
    const match = raw.match(FRAME_IN_BRACKETS) ?? raw.match(FRAME)
    if (!match) continue
    const [, frameFile, line, column] = match
    const file = serverFile(frameFile)
    if (LIBRARY.test(file)) continue
    return { file, line: Number(line), column: Number(column) }
  }
  return undefined
}

/**
 * A readable path for a file the runtime reports:
 * `http://localhost:5173/src/App.tsx?t=17` → `src/App.tsx`,
 * `webpack-internal:///(app-pages-browser)/./app/page.tsx` → `app/page.tsx`,
 * `file:///home/me/app/src/App.tsx` → `/home/me/app/src/App.tsx`,
 * `file:///C:/Users/me/app/page.tsx` → `C:/Users/me/app/page.tsx`.
 */
export function cleanPath(file: string): string {
  let path = file.replace(/[?#].*$/, '')
  path = path.replace(/^webpack-internal:\/\/\/(\([^)]*\)\/)?\.?\/?/, '')
  path = path.replace(/^webpack:\/\/[^/]*\/\.?\/?/, '')
  path = path.replace(/^turbopack:\/\/\/(\[project\]\/)?/, '')
  path = path.replace(/^file:\/\//, '')
  path = path.replace(/^[a-z]+:\/\/[^/]+\//i, '')
  path = path.replace(/^@fs\//, '/')
  // file:///C:/Users/me/app.tsx → C:/Users/me/app.tsx, not /C:/…
  path = path.replace(/^\/([a-z]:\/)/i, '$1')
  try {
    path = decodeURIComponent(path)
  } catch {
    // keep the path as it is
  }
  return path
}

/** True for a file inside React itself or an installed package */
export function isLibraryFile(file: string): boolean {
  return LIBRARY.test(file)
}

/** True for a file that is a build artifact, so its line numbers only mean something via a source map */
export function isCompiled(file: string): boolean {
  return COMPILED.test(file.replace(/[?#].*$/, ''))
}

function locationOf(fiber: Fiber): StackFrame | undefined {
  const source = fiber._debugSource
  if (source?.fileName) return { file: source.fileName, line: source.lineNumber ?? 0, column: source.columnNumber ?? 0 }
  const stack = fiber._debugStack?.stack
  return stack ? appFrame(stack) : undefined
}

/**
 * Every place, nearest first, where JSX on the way to `el` was written: the element's own line,
 * then the line where its component was used, and so on up through the owners. An `<a>` rendered
 * by a library `<Link>` has a first entry inside the library and a second where the app used
 * `<Link>`. Empty outside React or in a production build.
 */
export function reactSourceChain(el: Element, max = 6): SourceInfo[] {
  const fiber = fiberOf(el)
  // Production builds keep no debug fields and minify component names (a pin on a deployed
  // Next.js site read "_"), so they get no source at all
  if (!fiber || !isDevFiber(fiber)) return []
  const chain: SourceInfo[] = []
  let current: Fiber | undefined = fiber
  for (let steps = 0; current && steps < 30 && chain.length < max; steps++) {
    const location = locationOf(current)
    const owner: Fiber['_debugOwner'] = current._debugOwner
    if (location && !isLibraryFile(location.file)) {
      chain.push({
        component: ownerName(owner) ?? nearestComponentName(current),
        file: location.file,
        line: location.line || undefined,
        column: location.column || undefined,
        compiled: isCompiled(location.file),
      })
    }
    current = owner && 'return' in owner ? (owner as Fiber) : undefined
  }
  if (chain.length === 0) {
    const component = nearestComponentName(fiber)
    if (component) chain.push({ component })
  }
  return chain
}

/**
 * Where the JSX for `el` was written, without fetching anything: the first entry of the chain
 * that is a source file. When only build chunks are known, the component name alone.
 * `resolveSource` (sourcemap.ts) does better in a browser by reading the chunks' source maps.
 */
export function reactSource(el: Element): SourceInfo | undefined {
  const chain = reactSourceChain(el)
  return chain.find(entry => entry.file && !entry.compiled) ?? (chain[0] ? { component: chain[0].component } : undefined)
}

/** `src/PricingCard.tsx:42 (PricingCard)`, or just the component name, or '' */
export function formatSource(source: SourceInfo | undefined): string {
  if (!source) return ''
  const name = source.component ?? ''
  if (!source.file || source.compiled) return name
  const where = `${cleanPath(source.file)}${source.line ? `:${source.line}` : ''}`
  return name ? `${where} (${name})` : where
}
