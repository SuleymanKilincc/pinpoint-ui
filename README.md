# pinpoint-ui

Click any UI element and get a structured, token-efficient prompt for an AI coding agent (Claude Code, Cursor). Instead of pasting a whole file and describing which button you mean, you pin the element and write what should change; pinpoint-ui adds its exact CSS selector, DOM path, classes, current computed styles and, in a React dev build, the component and the source line that rendered it.

Zero runtime dependencies, no framework, plain DOM code. It works as a library, or as an overlay you drop into your own app on localhost.

![Pinning the Export button of a dashboard and getting a 242-token prompt with its selector, path and styles](docs/demo.png)

*The live demo on the author's site: one pin, one note, and the prompt is 81% shorter than pasting the page markup.*

## Quick start

```bash
npm install --save-dev pinpoint-ui
```

Load the overlay in development only (setups for Next.js, Vite and plain HTML are under [Install](#install)), run your app, press **Alt+Shift+P**, click what you want changed, write a note under each pin and copy the prompt into Claude Code or Cursor.

Using Claude Code? Add the MCP server once and press **Send** instead of copying:

```bash
claude mcp add --scope user pinpoint -- npx -y pinpoint-ui-mcp
```

## Status

Version 0.1.4, early. What is and isn't proven yet:

- **Tested:** 56 tests on jsdom and Node, including a real React 19 render with source maps and the MCP server as a real process; the core runs live on the author's site.
- **Tried in a real browser (Chromium 158, headless):** the overlay from npm on a Vite 8 dev server and a Next.js 16 dev server, with Turbopack and with webpack. The `source:` line gave the right file and line for client components, for Next.js server components and on Vite. Send reached the published `pinpoint-ui-mcp` and the pins read back over stdio the way Claude Code reads them; with Images on, each pin came back as a cropped picture without the overlay in it, also for a pin that had to be scrolled into view. With no server running, the button said *Not sent · copied*.
- **Not tested yet:** Firefox and Safari, headed Chrome on Windows and macOS, and a real Claude Code session reading the pins (the test spoke the same MCP protocol over stdio).
- **Token numbers** come from OpenAI tokenizers, since Claude's is not public (see [Measurements](#measurements)).

Bug reports with the framework, browser and the prompt you got are the most useful thing right now.

## Example

Pinning the "Export" button of a React dashboard (the benchmark's Dashboard sample, served from `src/`) in a browser and writing "Align it to the right edge and make it dark blue" gives a prompt like this (the benchmark runs in jsdom, which reads sizes as 0×0 and lengths in rem):

```text
Edit 1 UI element in this React + Tailwind CSS app. Each block says where the element is and how it looks now.

[1] <button> "Export"
source: src/Dashboard.tsx:122 (Dashboard)
selector: button.rounded-lg
path: div.flex.min-h-screen > main.flex-1.p-6 > div.mb-6.flex > button.rounded-lg.bg-indigo-600
classes: rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700
styles: display:inline-block; size:68×36; padding:8px 12px; color:#fff; bg:#4f46e5; font:14px/20px 500; text-align:center
change: Align it to the right edge and make it dark blue

Change only these elements and keep everything else as it is. Prefer Tailwind utilities over inline styles. Reply with the edited markup or a minimal diff.
```

That is 202 tokens. Pasting the 134-line component file with the same request is 1,677 tokens, and pasting the rendered page is 2,028. See [Measurements](#measurements) for how these were counted.

## Measurements

`npm run bench` renders four realistic React + Tailwind pages, in five pinning cases, ([bench/samples](bench/samples)) with React 19, pins elements through the same code the overlay uses, and compares three ways of asking for the same change:

- **Pinned prompt:** what pinpoint-ui copies.
- **Paste the file:** the component's whole source file, plus a sentence naming the element and the change.
- **Paste the page markup:** the rendered HTML, plus the same sentence.

Counts are real tokens from the o200k_base tokenizer (via js-tiktoken):

| Sample | File | Pinned prompt | Paste the file | Paste the page markup | Fewer than file | Fewer than markup |
|---|---:|---:|---:|---:|---:|---:|
| Dashboard, 1 pin | 134 lines | 212 | 1,677 | 2,028 | 87% | 90% |
| Sign-up form, 2 pins | 95 lines | 406 | 1,048 | 642 | 61% | 37% |
| Pricing section, 1 pin | 109 lines | 226 | 1,179 | 2,236 | 81% | 90% |
| Pricing plans, 3 pins | 109 lines | 308 | 1,215 | 2,272 | 75% | 86% |
| Settings page, 1 pin | 172 lines | 246 | 2,015 | 1,704 | 88% | 86% |

Across all five: 1,398 tokens pinned, against 7,134 for pasting the files (80% fewer) and 8,882 for pasting the markup (84% fewer). The source line was found, with the exact line number, for all eight pins. Every prompt and a cl100k_base comparison are in [bench/results.md](bench/results.md).

**Several pins that look alike** (the three plan names above) cost less than three single pins: a block whose source, path, classes or styles repeat an earlier block's says `same as [1]` instead. On "Pricing plans, 3 pins" that took the prompt from 438 to 308 tokens (30% fewer). The selector is always written out, since it is what tells the elements apart.

What these numbers do and do not say:

- **Claude's tokenizer is not public**, so these are OpenAI tokenizers. cl100k_base gives counts within 4% of o200k_base here; Claude will count differently, but the three prompts are compared with the same tokenizer, so the ratios are what matter.
- **The samples are written for the benchmark**, not taken from real projects. The saving grows with file size and shrinks with the number of pins: the small sign-up form with two pins saves the least.
- **jsdom has no layout**, so in the benchmark sizes read as 0×0 and lengths stay in rem. A real browser writes `size:68×36` and pixels, which costs a few tokens more per pin.
- **An agent that can open files** (Claude Code, Cursor) would not need the file pasted. There the gain is the `source:` line: the agent goes straight to the right file and line instead of searching for "the Export button".
- `estimateTokens`, the package's built-in estimate, reads 13–41% high against both tokenizers, so the overlay's own numbers are on the cautious side.

## Overlay

Press **Alt+Shift+P** (⌥⇧P on a Mac) in your running app, click the elements you mean, write a note under each, and copy the prompt. Pinning clicks never reach your app. Click a pinned element again to unpin it; Esc leaves pin mode. The panel shows the prompt's token count and the saving against pasting the page.

**Several pins** go into one prompt, numbered as the markers on the page:

- **↑** picks the parent of the element under the pointer (a card instead of its title), **↓** goes back, **Enter** or a click pins it. While you type a note, use **Alt+↑ / Alt+↓**.
- **↑** next to a pin moves it up in the prompt; **×** removes it.
- When your app re-renders and replaces a pinned element, the pin finds the new one by its selector, if the selector names the element itself (a class, an id, an attribute, not only its place among siblings) and the new one has the same tag, classes and text. When the selector counts siblings higher up, the parent has to read the same too, so a removed card never hands its pin to the next card's identical button. A pin whose element has left the page is crossed out and left out of the prompt until it comes back; the markers and the panel follow re-renders by themselves.

The overlay sits in its own shadow root, so your CSS does not touch it and it never shows up in your markup or selectors. The script-tag build is 36 KB minified, 15 KB gzipped.

How to load it in Next.js, Vite or a plain page is under [Install](#install).

**With options:**

```ts
import { mountOverlay } from 'pinpoint-ui'

const overlay = mountOverlay({
  hotkey: 'Alt+Shift+P',     // letters match the physical key
  language: 'tr',            // 'en' or 'tr'
  root: document.querySelector('#app')!,
  onCopy: prompt => console.log(prompt),
  agent: 'http://127.0.0.1:7337', // where Send posts pins (the MCP server); false hides the button
  screenshots: false,        // true: Send also attaches a screenshot of each pin (see below)
  tailwind: true,            // left out: read from the page's styles
})
overlay.toggle()             // also: setActive, prompt(), send(), pinCount(), clear(), destroy()
```

## Send to Claude Code (MCP)

Copy and paste is the slow step, so the overlay has a **Send** button. It posts the prompt to `pinpoint-ui-mcp`, a small MCP server that Claude Code starts for you, and Claude Code reads it from there. The server is in [`mcp/`](mcp/), has no dependencies and only listens on `127.0.0.1`.

**1. Add the server to Claude Code** (once, for all your projects):

```bash
claude mcp add --scope user pinpoint -- npx -y pinpoint-ui-mcp
```

Check it with `claude mcp list`; it should say `pinpoint: … Connected`. Other MCP clients work the same way: the command is `npx -y pinpoint-ui-mcp` over stdio. It needs Node 18.17 or newer. To run it from a clone instead, build it (`npm install && npm run build:mcp`) and use `node /absolute/path/to/pinpoint-ui/mcp/dist/cli.js` as the command.

**2. Pin and send.** In your app press **Alt+Shift+P**, click the elements, write the notes and press **Send**. The button shows *Sent*. If no server answers, it copies the prompt instead and says *Not sent · copied*, so nothing is lost.

**3. Let Claude Code read it.** Any of these works:

- Say *"fix what I pinned"*. Claude Code calls `get_pins` and gets the same prompt Copy would give, with the page it came from.
- Type `/mcp__pinpoint__pins` to put the pins in your message yourself.
- Say *"I'll pin something now"*. Claude Code calls `wait_for_pins` and continues as soon as you press Send.

| Tool | What it does |
|---|---|
| `get_pins` | Returns the pins waiting, then removes them (`keep: true` leaves them). |
| `wait_for_pins` | Waits until you press Send (default 120 s, at most 600 s). |
| `clear_pins` | Discards what is waiting. |

There is also the `pins` prompt (the slash command above) and a `pinpoint://pins` resource that reads without removing.

### Element screenshots

Some changes are visual: overlap, spacing, a colour that looks wrong. Turn on **Images** in the panel and Send also attaches a cropped screenshot of each pinned element, with 8px around it. `get_pins` returns them as MCP image content after the prompt, each labelled with its pin number. With the script tag, `data-screenshots="on"` starts with Images on.

**How, with no dependencies.** Browsers cannot photograph a DOM element directly. Libraries like html2canvas redraw the page themselves, which is large and gets fonts, images and CSS wrong. pinpoint-ui uses the browser's own Screen Capture API instead (`getDisplayMedia`): the first Send with Images on asks you to share this tab, then one frame is cut into crops on a canvas. The overlay hides itself for the shot, scrolls off-screen pins into view and scrolls back. Sharing stays on until you turn Images off or press the browser's Stop sharing.

**Cost.** Claude counts one token per 28×28 pixel patch of an image ([vision docs](https://platform.claude.com/en/docs/build-with-claude/vision)). Crops are kept at CSS-pixel size (not 2× retina) and at most 800px on the long side. With Images on, the panel shows the estimate next to the text tokens. By that formula:

| Pinned element | Crop | Image tokens |
|---|---|---:|
| A button, 120×40 | 136×56 | 10 |
| A heading, 240×32 | 256×48 | 20 |
| A pricing card, 320×420 | 336×436 | 192 |
| A full-width section, 1200×600 | 800×405 (shrunk) | 435 |

So a button's picture costs less than its `styles:` line, while a big section costs about twice a text pin. That is why Images is off by default: turn it on when the problem is something you see, not something you can name.

**Limits.**

- Send only. Copy stays text, since a clipboard prompt cannot carry images.
- Share **this tab**. In Chrome the page labels itself (Capture Handle), so another tab, a window or the screen is refused and the text goes alone (the button says *Sent · no images*). Firefox and Safari have no such label, so there pinpoint-ui can only check that the shared picture has this page's shape: choose this tab in the picker. The text also goes alone if you decline sharing, your browser has no `getDisplayMedia` (most mobile browsers), or the server refuses the images.
- The server takes PNG, JPEG and WebP only (checked by their first bytes), at most 12 images of 512 KB each per send, and keeps images for the 5 newest sends. The overlay leaves out what would go past that and says so, rather than lose the text.
- A tab share sends a new frame only when the page changes, so each shot waits (up to a second) for a frame Chrome captured after the overlay hid itself. If none comes, the text goes alone (*Sent · no images*) rather than a picture with the overlay's numbers in it. A pin that had to be scrolled into view waits for a frame taken after the scroll. In Chromium, 52 of 54 sends carried clean pictures and 2 went as text alone; none showed the numbers. Chrome is the target (it offers this tab first); Firefox and Safari let you pick the tab yourself and are not tried yet.

**Safety.** The server listens on `127.0.0.1:7337` only. It takes pins only from pages served from your own machine (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`), checks the `Host` header against DNS rebinding, and lets no web page read or clear pins. So a website you visit cannot put text into your agent's context. To send from a dev server on your LAN address, list it: `PINPOINT_ALLOWED_ORIGINS=http://192.168.1.20:5173`.

**Ports and several sessions.** Set `PINPOINT_PORT` (`claude mcp add … -e PINPOINT_PORT=7400 -- node …`) and point the overlay at it with `agent: 'http://127.0.0.1:7400'` or `data-agent="http://127.0.0.1:7400"`; `data-agent="off"` hides the button. If you run two Claude Code sessions, the second one finds the first one's server on the port and reads pins through it; whichever session asks first gets them. When the first session ends, the second takes over the port.

## React component and source line

In a React development build, every pin gets a `source:` line: the file and line where the JSX for that element was written, and the component that wrote it. An element rendered by a library (an `<a>` from a `<Link>`) points at the line in your code where you used the library.

- **React 16–18:** read from the `_debugSource` the JSX dev transform adds. Paths are absolute, as the transform writes them.
- **React 19:** React no longer keeps `_debugSource`, so pinpoint-ui reads the stack React records for each element and maps it back through the dev server's source map, read with `fetch` from the same origin only. Nothing is fetched from anywhere else.
- **Next.js server components and webpack:** a server component runs on the dev machine, and with webpack each module runs from code the page cannot read, so neither has a map the page can fetch. Next.js's dev server hands these maps out on the page's own origin (`/__nextjs_source-map`, which its error overlay uses), and pinpoint-ui reads them there. Next.js writes these paths in full (`/home/you/app/app/page.tsx`).
- **Fallback:** if there is no source map, or the only location is a bundle chunk, the prompt says `component: Name` without a file. Production builds and non-React pages get no source line at all.

Tried in Chromium with React 19.3 on a Vite 8 dev server (`src/App.tsx:24 (App)`) and a Next.js 16 dev server with Turbopack and with webpack (`app/page.tsx:6 (Home)` for a server component, `app/counter.tsx:7 (Counter)` for a client one), and tested in jsdom with an esbuild dev build, including a library component.

## Install

pinpoint-ui goes into the app you are working on, as a development dependency. With the Next.js and Vite setups below it adds nothing to your production build; a plain script tag is the exception, so take it out before you deploy.

```bash
npm install --save-dev pinpoint-ui     # or: pnpm add -D pinpoint-ui / yarn add -D pinpoint-ui
```

Then load the overlay. Pick the setup that matches your app.

**Next.js (App Router).** Add a small client component and render it once in `app/layout.tsx`:

```tsx
// app/pinpoint.tsx
'use client'
import { useEffect } from 'react'

export default function Pinpoint() {
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') import('pinpoint-ui/auto')
  }, [])
  return null
}
```

```tsx
// app/layout.tsx
import Pinpoint from './pinpoint'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Pinpoint />
      </body>
    </html>
  )
}
```

With the Pages Router, put the same `useEffect` in `pages/_app.tsx`.

**Vite** (React, Vue, Svelte or plain), in your entry file such as `src/main.tsx`:

```ts
if (import.meta.env.DEV) import('pinpoint-ui/auto')
```

**Plain HTML, or any other stack.** Add the script tag to your page while you work on it:

```html
<script src="https://cdn.jsdelivr.net/npm/pinpoint-ui@0.1/dist/pinpoint.global.js"></script>
```

Or serve `node_modules/pinpoint-ui/dist/pinpoint.global.js` yourself. The tag loads the overlay wherever the page is served, so remove it before you deploy. The tag takes `data-lang="tr"`, `data-hotkey="Alt+Shift+O"` and `data-agent="off"` (hides Send).

**Use it.** Press **Alt+Shift+P** (⌥⇧P on a Mac), click the elements you mean, write a note under each and press **Copy**, or **Send** with the [MCP server](#send-to-claude-code-mcp). Esc leaves pin mode.

**What works where.** Selector, DOM path, classes, computed styles, notes, token count and Send work on any page, with any framework or none. The `source:` line with the component's file and line needs a React development build; Vue and Svelte get it later (see the roadmap). Production builds never get a source line. The prompt calls the app a Tailwind one only when the page's styles come from Tailwind CSS (v3 or v4); otherwise it asks the agent to keep to the app's own way of styling. The `tailwind` option of `mountOverlay` says so yourself.

**From a clone** (to try a change before it is published): `npm install github:SuleymanKilincc/pinpoint-ui` does not work, since the built `dist/` folder is not in the repository. Build it and install the packed file:

```bash
git clone https://github.com/SuleymanKilincc/pinpoint-ui
cd pinpoint-ui
npm install
npm run build   # dist/ (ES modules) and dist/pinpoint.global.js (script tag)
npm pack        # pinpoint-ui-0.1.4.tgz, the same file npm would publish

cd ../your-app
npm install --save-dev ../pinpoint-ui/pinpoint-ui-0.1.4.tgz
```

Node 22.6 or newer is needed to build and test; the package itself runs in any modern browser.

## Development

```bash
npm test           # node:test + jsdom + React 19, and the MCP server as a real process
npm run typecheck  # the browser package and mcp/
npm run bench      # token measurements, writes bench/results.md
```

Publishing (maintainers): the overlay and the MCP server are two packages. `npm publish` in the repository root and `npm publish` in `mcp/` each check that the clone is on `main`, has no uncommitted changes or new source files and is not behind GitHub (so run `git pull` first; `PINPOINT_SKIP_RELEASE_CHECK=1` skips the check), then run the type check, the tests and a clean build. See [CHANGELOG.md](CHANGELOG.md).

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
| `mountOverlay(options)` | Adds the pin overlay to the page and returns a handle to toggle, read or send the prompt, clear or remove it. |
| `snapshotPin(el, root, note, source?)` | Reads everything a prompt needs from a live element: tag, visible text, React source, selector, path, classes, computed styles. |
| `buildPrompt(pins, language, options?)` | One prompt for all pins, in English (`'en'`) or Turkish (`'tr'`). Empty string for no pins. `{ tailwind: true }` or `false` says whether the app uses Tailwind; left out, it is guessed from the pins' classes (`looksLikeTailwind`). |
| `pageUsesTailwind(document)` | True when the page's styles come from Tailwind CSS v3 or v4, read from the variables and rules Tailwind leaves on the page. The overlay uses this. |
| `uniqueSelector(el, root)` | The shortest selector that matches only `el` inside `root`: a unique id, or the element named by an attribute (`name`, `aria-label`, `data-testid`…) or its most telling class (`button.bg-indigo-600`, never a bare `button`), then ancestors with `:nth-of-type` and the outermost element's classes when needed. |
| `domPath(el, root)` | A readable path such as `main.flex-1 > div.mb-6 > button.rounded-lg`, shortened with `…` past seven steps. |
| `compactStyles(el)` / `formatStyles(entries)` | Computed styles without defaults: hex colours (also from the `lab()` and `oklch()` values browsers report for Tailwind v4), shorthand margins and paddings, flex and grid only when they apply. |
| `sanitizeMarkup(html)` | Cleans untrusted markup before it is shown: removes scripts, frames, `on*` handlers and `javascript:` links, and returns nodes ready to import. |
| `reactSource(el)` | Component name and source line from React's dev fields, without fetching anything. |
| `resolveReactSource(el, fetchText?)` | The same, mapped through source maps; for React 19 dev servers. |
| `estimateTokens(text)` / `savingsPercent(prompt, baseline)` | A rough token count with no tokenizer download (it reads high, see Measurements), and the saving against a baseline. |

## Tips

- Computed styles are read when you call `snapshotPin`. If the pointer is still over the element, its `:hover` styles are what you get, so read again once the pointer has left.
- Selectors are relative to `root`. A selector that starts with `:scope >` means no shorter one was unique there.

## Roadmap

Next up: daily use on real projects and in Firefox and Safari, Vue and Svelte source lines, and a demo video. The MCP server and element screenshots are built and tried in Chromium. Details and reasons are in [ROADMAP.md](ROADMAP.md).

A live demo runs on the author's site at `/tools`.

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `npm run typecheck` before opening a PR, and keep the package and the MCP server free of runtime dependencies.

## License

MIT
