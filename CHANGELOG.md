# Changelog

## pinpoint-ui 0.1.3 and pinpoint-ui-mcp 0.1.1

pinpoint-ui 0.1.2 and pinpoint-ui-mcp 0.1.0 were published from a clone that did not yet have the fixes below, so they ship multi-pin and screenshots without them. Update to these versions.

- **Several pins:** a pin follows its element through a re-render only when the new node is plainly the same one (its own selector names it, same tag, classes and text, and the same parent when siblings are counted higher up). Markers and the panel follow re-renders by themselves.
- **Screenshots (Images, off by default):** in Chrome the shared tab is checked to be this page, so another tab's picture is never sent; sharing stops when Images is turned off, the overlay is removed, or the shared picture fails to start; sends stay within the server's limits and a refused send goes again as text; scrolled panels are put back after a shot.
- **MCP server:** images must be strict base64 whose first bytes match their type; each send's screenshots follow its own prompt; the `pinpoint://pins` resource says screenshots are waiting rather than "follow".
- **Publishing:** `npm publish` now refuses to run from a clone that is not on `main`, has uncommitted changes or new files in `src/` or `mcp/src/`, is behind GitHub, or cannot reach GitHub to check; it builds into an emptied `dist/`.

## pinpoint-ui 0.1.2 and pinpoint-ui-mcp 0.1.0

First npm release: overlay, React file and line, `same as [n]` for repeated lines, opt-in element screenshots, and the MCP server.
