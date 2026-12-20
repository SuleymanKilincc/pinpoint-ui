# pinpoint-ui

Click any UI element and get a structured, token-efficient prompt for an AI coding agent (Claude Code, Cursor). Instead of pasting a whole page and describing which button you mean, you pin the element and write what should change; pinpoint-ui adds its exact CSS selector, DOM path, classes and current computed styles.

Zero dependencies, no framework, about 400 lines of TypeScript. It runs in the browser on plain DOM elements.

## Example

Pinning the "Export" button of a dashboard and writing "Align it right and make it dark blue" gives:

```text
Edit 1 UI element in this HTML + Tailwind CSS page. Each block says where the element is and how it looks now.

[1] <button> "Export"
selector: button
path: div.flex.min-h-[420px] > main.flex-1.p-6 > div.mb-6.flex > button.rounded-lg.bg-indigo-600
classes: rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700
styles: display:block; size:68×36; padding:8px 12px; color:#fff; bg:#4f46e5; font:14px/20px 500; text-align:center; radius:8px
change: Align it right and make it dark blue

Change only these elements and keep everything else as it is. Prefer Tailwind utilities over inline styles. Reply with the edited markup or a minimal diff.
```

That is about 280 tokens, against about 1,280 for pasting the dashboard's whole markup with the same note: 78% fewer. On a small sign-up form the saving was 54%. Both figures come from the package's own estimate (`estimateTokens`), not a real tokenizer.

## Install

Not on npm yet. From a clone:

```bash
npm install
npm run build   # dist/
npm test        # node:test + jsdom
```

## Use

```ts
import { snapshotPin, buildPrompt, estimateTokens } from 'pinpoint-ui'

const root = document.querySelector('#app')!       // what selectors are relative to
const button = root.querySelector('button')!        // the element the user clicked

const pin = snapshotPin(button, root, 'Align it right and make it dark blue')
const prompt = buildPrompt([pin], 'en')             // or 'tr'
console.log(prompt, estimateTokens(prompt))
```

## API

| Function | What it does |
|---|---|
| `snapshotPin(el, root, note)` | Reads everything a prompt needs from a live element: tag, visible text, selector, path, classes, computed styles. |
| `buildPrompt(pins, language)` | One prompt for all pins, in English (`'en'`) or Turkish (`'tr'`). Empty string for no pins. |
| `uniqueSelector(el, root)` | The shortest selector that matches only `el` inside `root`: a unique id, naming attributes (`name`, `aria-label`, `data-testid`…), `:nth-of-type`, and the outermost element's classes when needed. |
| `domPath(el, root)` | A readable path such as `main.flex-1 > div.mb-6 > button.rounded-lg`, shortened with `…` past seven steps. |
| `compactStyles(el)` / `formatStyles(entries)` | Computed styles without defaults: hex colours, shorthand margins and paddings, flex and grid only when they apply. |
| `sanitizeMarkup(html)` | Cleans untrusted markup before it is shown: removes scripts, frames, `on*` handlers and `javascript:` links, and returns nodes ready to import. |
| `estimateTokens(text)` / `savingsPercent(prompt, baseline)` | A rough token count with no tokenizer download, and the saving against a baseline. |

## Tips

- Computed styles are read when you call `snapshotPin`. If the pointer is still over the element, its `:hover` styles are what you get, so read again once the pointer has left.
- Selectors are relative to `root`. A selector that starts with `:scope >` means no shorter one was unique there.

## Roadmap

- A drop-in overlay (`<script>` and React) that adds pin mode to any running app.
- Publishing to npm.

A live demo runs on the author's site at `/tools`.

## License

MIT
