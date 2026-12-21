# pinpoint-ui-mcp

The MCP server for [pinpoint-ui](https://github.com/SuleymanKilincc/pinpoint-ui). The overlay's **Send** button hands the UI elements you pinned straight to Claude Code (or any MCP client), so you skip copy and paste.

No dependencies. Listens on `127.0.0.1` only and takes pins only from pages served from your own machine.

## Setup

```bash
claude mcp add --scope user pinpoint -- npx -y pinpoint-ui-mcp
claude mcp list   # pinpoint: … Connected
```

For other MCP clients the command is `npx -y pinpoint-ui-mcp` over stdio. Then load the overlay in your app as the [pinpoint-ui README](https://github.com/SuleymanKilincc/pinpoint-ui#install) shows.

Before it is on npm, build it from a clone of pinpoint-ui (`npm install && npm run build:mcp`) and use `node /absolute/path/to/pinpoint-ui/mcp/dist/cli.js` as the command.

## Use

In your app press Alt+Shift+P, click elements, write notes, press **Send**. Then in Claude Code say "fix what I pinned", type `/mcp__pinpoint__pins`, or say "I'll pin something now" so it waits for you.

| | |
|---|---|
| `get_pins` tool | The pins waiting, as one prompt per Send with the page it came from, then a screenshot of each pin when the overlay's Images is on. Removes them unless `keep: true`. |
| `wait_for_pins` tool | Waits for the next Send (`timeout_seconds`, default 120, max 600). |
| `clear_pins` tool | Discards what is waiting. |
| `pins` prompt | The same as `get_pins`, as a slash command. |
| `pinpoint://pins` resource | Reads what is waiting without removing it (text only). |

## Settings

| Variable | Default | |
|---|---|---|
| `PINPOINT_PORT` | `7337` | The overlay's `agent` option must point at the same port. |
| `PINPOINT_ALLOWED_ORIGINS` | none | Extra page origins allowed to send pins, comma-separated, e.g. a dev server on your LAN address. |

## HTTP endpoint

The overlay posts `{ prompt, url, title, count, images? }` as JSON to `POST /pins`; `images` holds `{ pin, mimeType, data, width, height }` with base64 PNG, JPEG or WebP; the server checks the base64 strictly and that its first bytes match the type. `GET /health` says whether a pinpoint server is listening. Reading (`GET /pins`, `GET /pins/wait`) and clearing (`DELETE /pins`) are refused for any request that carries an `Origin` header, so only local processes such as a second pinpoint server can use them. Requests whose `Host` is not `localhost`, `127.0.0.1` or `[::1]` are refused, which blocks DNS rebinding. Bodies are capped at 6 MB (prompts at 200,000 characters, at most 12 images of 512 KB each), at most 20 unread sends are kept, and only the newest 5 keep their images.

## Requirements

Node 18.17 or newer.
