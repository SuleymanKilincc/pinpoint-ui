# Changelog

## pinpoint-ui 0.1.4

Found by running the overlay in Chromium against Vite 8 and Next.js 16 dev servers. pinpoint-ui-mcp is unchanged (0.1.1).

- **Next.js server components:** the `source:` line gave the server chunk (`Prerender/file:///…/.next/…js:49`). It now gives the file and line (`app/page.tsx:6 (Home)`), read through the map Next.js's dev server serves at `/__nextjs_source-map`.
- **Next.js with webpack:** frames such as `webpack-internal:///(app-pages-browser)/./app/counter.tsx` lost their first part and gave a line in webpack's transformed code. They are now read whole and mapped through the same endpoint; without a map they give the component name only.
- **Images:** the panel showed "images ≈NaN more" in a real browser (a `DOMRect` spread loses its width and height). A shot now waits for a frame Chrome captured after the overlay hid itself, and after the scroll for a pin that had to be scrolled into view: before, 2 of 12 sends carried a picture with the pin numbers in it. If no such frame comes within a second, the text goes alone (52 of 54 test sends kept their pictures, none showed the numbers).
- **Prompt:** "Tailwind CSS" and "Prefer Tailwind utilities" only when the page uses Tailwind (`pageUsesTailwind`, from the variables and rules Tailwind v3 and v4 leave on the page); other apps are asked to keep their own way of styling. `mountOverlay` and `buildPrompt` take `tailwind` to say so; `buildPrompt` alone guesses from the pins' classes (`looksLikeTailwind`).
- **Colours:** `lab()`, `lch()`, `oklab()` and `oklch()` values, which Chrome reports for Tailwind v4 colours, become hex (`bg:#4f39f6`, not `bg:lab(38.4 52.6 -92.4)`) when they fit in sRGB.
- **Paths:** `file:///C:/…` becomes `C:/…`, not `/C:/…`.

## pinpoint-ui 0.1.3 and pinpoint-ui-mcp 0.1.1

pinpoint-ui 0.1.2 and pinpoint-ui-mcp 0.1.0 were published from a clone that did not yet have the fixes below, so they ship multi-pin and screenshots without them. Update to these versions.

- **Several pins:** a pin follows its element through a re-render only when the new node is plainly the same one (its own selector names it, same tag, classes and text, and the same parent when siblings are counted higher up). Markers and the panel follow re-renders by themselves.
- **Screenshots (Images, off by default):** in Chrome the shared tab is checked to be this page, so another tab's picture is never sent; sharing stops when Images is turned off, the overlay is removed, or the shared picture fails to start; sends stay within the server's limits and a refused send goes again as text; scrolled panels are put back after a shot.
- **MCP server:** images must be strict base64 whose first bytes match their type; each send's screenshots follow its own prompt; the `pinpoint://pins` resource says screenshots are waiting rather than "follow".
- **Publishing:** `npm publish` now refuses to run from a clone that is not on `main`, has uncommitted changes or new files in `src/` or `mcp/src/`, is behind GitHub, or cannot reach GitHub to check; it builds into an emptied `dist/`.

## pinpoint-ui 0.1.2 and pinpoint-ui-mcp 0.1.0

First npm release: overlay, React file and line, `same as [n]` for repeated lines, opt-in element screenshots, and the MCP server.
