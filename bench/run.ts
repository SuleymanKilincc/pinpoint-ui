// Measures pinned prompts against the two usual ways of asking an agent for a UI change: pasting
// the component's whole file, or pasting the page's rendered markup. Each sample is a realistic
// React + Tailwind page, compiled like a dev server does it (JSX dev transform and a source map),
// rendered with React 19 in jsdom, and pinned through the same code the overlay uses.
//
// Token counts come from real BPE tokenizers (js-tiktoken: o200k_base and cl100k_base).
// Claude's own tokenizer is not public and cannot run offline, so its counts will differ; the
// ratios between the three prompts are what this compares.
//
//   npm run bench              prints the table and writes bench/results.md

import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { relative } from 'node:path'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { Tiktoken } from 'js-tiktoken/lite'
import o200k from 'js-tiktoken/ranks/o200k_base'
import cl100k from 'js-tiktoken/ranks/cl100k_base'
import { buildPrompt, cleanPath, estimateTokens, resolveReactSource, snapshotPin, type FetchText } from '../src/index.ts'

interface PinCase {
  /** Finds the element: a tag and its exact visible text, or a CSS selector */
  find: { tag: string; text: string } | { selector: string }
  /** How a person names the element when they cannot point at it */
  describe: string
  note: string
}

interface Sample {
  file: string
  title: string
  pins: PinCase[]
}

const samples: Sample[] = [
  {
    file: 'Dashboard.tsx',
    title: 'Dashboard, 1 pin',
    pins: [
      {
        find: { tag: 'button', text: 'Export' },
        describe: 'The Export button in the page header, next to the date range picker',
        note: 'Align it to the right edge and make it dark blue',
      },
    ],
  },
  {
    file: 'SignUpForm.tsx',
    title: 'Sign-up form, 2 pins',
    pins: [
      {
        find: { selector: 'input[name="email"]' },
        describe: 'The email field',
        note: 'Show an error state: red border and a short message under it',
      },
      {
        find: { tag: 'button', text: 'Create account' },
        describe: 'The Create account button at the bottom',
        note: 'Make it full width',
      },
    ],
  },
  {
    file: 'Pricing.tsx',
    title: 'Pricing section, 1 pin',
    pins: [
      {
        find: { tag: 'span', text: 'Most popular' },
        describe: 'The "Most popular" badge on the Pro card',
        note: 'Move it to the top-right corner of the card',
      },
    ],
  },
  {
    file: 'Pricing.tsx',
    title: 'Pricing plans, 3 pins',
    pins: [
      {
        find: { tag: 'h3', text: 'Hobby' },
        describe: 'The "Hobby" plan name on the first pricing card',
        note: 'Make the plan names larger, 18px',
      },
      {
        find: { tag: 'h3', text: 'Pro' },
        describe: 'The "Pro" plan name on the second card',
        note: 'Same as [1]',
      },
      {
        find: { tag: 'h3', text: 'Team' },
        describe: 'The "Team" plan name on the third card',
        note: 'Same as [1]',
      },
    ],
  },
  {
    file: 'Settings.tsx',
    title: 'Settings page, 1 pin',
    pins: [
      {
        find: { tag: 'button', text: 'Delete account' },
        describe: 'The Delete account button in the danger zone',
        note: 'Make it an outlined red button instead of a filled one',
      },
    ],
  },
]

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const repo = here('../')

const o200kTokens = new Tiktoken(o200k)
const cl100kTokens = new Tiktoken(cl100k)
const count = (text: string) => ({
  o200k: o200kTokens.encode(text).length,
  cl100k: cl100kTokens.encode(text).length,
  estimate: estimateTokens(text),
})

const readLocal: FetchText = async url => {
  try {
    return await readFile(url.startsWith('file:') ? fileURLToPath(url) : url, 'utf8')
  } catch {
    return undefined
  }
}

// A browser-like page with the samples' compiled Tailwind CSS
const css = await readFile(here('./tailwind.css'), 'utf8')
const dom = new JSDOM(`<!doctype html><html><head><style>${css}</style></head><body></body></html>`, { url: 'http://localhost:5173/' })
const scope = globalThis as Record<string, unknown>
for (const name of ['window', 'document', 'DOMParser', 'Element', 'Node', 'HTMLElement']) {
  scope[name] = (dom.window as unknown as Record<string, unknown>)[name]
}
scope.IS_REACT_ACT_ENVIRONMENT = true
const React = await import('react')
const { createRoot } = await import('react-dom/client')

function find(root: Element, pin: PinCase): Element {
  if ('selector' in pin.find) {
    const found = root.querySelector(pin.find.selector)
    if (found) return found
  } else {
    const { tag, text } = pin.find
    const found = Array.from(root.querySelectorAll(tag)).find(el => el.textContent?.trim() === text)
    if (found) return found
  }
  throw new Error(`No element for ${JSON.stringify(pin.find)}`)
}

/** What people type when they cannot point at the element */
function described(pins: PinCase[]): string {
  return pins.map(pin => `- ${pin.describe}: ${pin.note}`).join('\n')
}

interface Row {
  sample: Sample
  lines: number
  prompt: string
  pinned: ReturnType<typeof count>
  file: ReturnType<typeof count>
  markup: ReturnType<typeof count>
  sources: string[]
}

const rows: Row[] = []
for (const sample of samples) {
  const entry = here(`./samples/${sample.file}`)
  const outfile = here(`./.out/${sample.file.replace(/\.tsx$/, '.mjs')}`)
  await build({ entryPoints: [entry], bundle: true, format: 'esm', jsx: 'automatic', jsxDev: true, external: ['react', 'react-dom'], sourcemap: 'linked', outfile, logLevel: 'silent' })
  const Page = (await import(pathToFileURL(outfile).href)).default

  const root = document.createElement('div')
  root.id = 'root'
  document.body.replaceChildren(root)
  const reactRoot = createRoot(root)
  React.act(() => reactRoot.render(React.createElement(Page)))

  const snapshots = []
  const sources: string[] = []
  for (const pin of sample.pins) {
    const el = find(root, pin)
    const source = await resolveReactSource(el, readLocal)
    // Paths relative to the project, as a dev server reports them
    if (source?.file) source.file = relative(repo, cleanPath(source.file))
    sources.push(source?.file ? `${source.file}:${source.line} (${source.component})` : '(none)')
    snapshots.push(snapshotPin(el, root, pin.note, source))
  }
  const prompt = buildPrompt(snapshots, 'en')

  const code = await readFile(entry, 'utf8')
  const fileBaseline = `Here is my component, ${sample.file}:\n\n\`\`\`tsx\n${code}\`\`\`\n\nPlease change:\n${described(sample.pins)}`
  const markupBaseline = `Here is the page's HTML:\n\n\`\`\`html\n${root.innerHTML}\n\`\`\`\n\nPlease change:\n${described(sample.pins)}`

  rows.push({ sample, lines: code.split('\n').length, prompt, pinned: count(prompt), file: count(fileBaseline), markup: count(markupBaseline), sources })
  React.act(() => reactRoot.unmount())
}

const percent = (part: number, whole: number) => `${Math.round((1 - part / whole) * 100)}%`
const n = (value: number) => value.toLocaleString('en-US')

const table = [
  '| Sample | File | Pinned prompt | Paste the file | Paste the page markup | Fewer than file | Fewer than markup |',
  '|---|---:|---:|---:|---:|---:|---:|',
  ...rows.map(row =>
    `| ${row.sample.title} | ${row.lines} lines | ${n(row.pinned.o200k)} | ${n(row.file.o200k)} | ${n(row.markup.o200k)} | ${percent(row.pinned.o200k, row.file.o200k)} | ${percent(row.pinned.o200k, row.markup.o200k)} |`,
  ),
].join('\n')

const sum = (pick: (row: Row) => number) => rows.reduce((total, row) => total + pick(row), 0)
const totals = `Across all ${rows.length} samples: ${n(sum(r => r.pinned.o200k))} pinned tokens against ${n(sum(r => r.file.o200k))} for pasting the files (${percent(sum(r => r.pinned.o200k), sum(r => r.file.o200k))} fewer) and ${n(sum(r => r.markup.o200k))} for pasting the markup (${percent(sum(r => r.pinned.o200k), sum(r => r.markup.o200k))} fewer).`

const check = [
  '| Sample | Prompt | o200k_base | cl100k_base | estimateTokens |',
  '|---|---|---:|---:|---:|',
  ...rows.flatMap(row => [
    `| ${row.sample.title} | pinned | ${n(row.pinned.o200k)} | ${n(row.pinned.cl100k)} | ${n(row.pinned.estimate)} |`,
    `| | paste the file | ${n(row.file.o200k)} | ${n(row.file.cl100k)} | ${n(row.file.estimate)} |`,
    `| | paste the markup | ${n(row.markup.o200k)} | ${n(row.markup.cl100k)} | ${n(row.markup.estimate)} |`,
  ]),
].join('\n')

const prompts = rows
  .map(row => `### ${row.sample.title}\n\nSource found: ${row.sources.join(', ')}\n\n\`\`\`text\n${row.prompt}\n\`\`\``)
  .join('\n\n')

const report = `# Benchmark results

Generated by \`npm run bench\`. Token counts are from the o200k_base tokenizer (js-tiktoken); the second table shows cl100k_base and the package's own \`estimateTokens\` for the same texts.

${table}

${totals}

## Tokenizers compared

${check}

## The pinned prompts

${prompts}
`

await writeFile(here('./results.md'), report)
console.log(`${table}\n\n${totals}\n\n${check}\n\nWrote bench/results.md`)
