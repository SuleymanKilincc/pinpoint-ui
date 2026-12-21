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
| `get_pins` tool | The pins waiting, as one prompt per Send with the page it came from. Removes them unless `keep: true`. |
| `wait_for_pins` tool | Waits for the next Send (`timeout_seconds`, default 120, max 600). |
| `verify_pins` tool | Asks the page to measure the pinned elements again after the edit: styles before → after, classes, text, and optional `expect` checks (`[{"pin":1,"property":"bg","equals":"#dc2626"}]`) as ✓ or ✗. Waits `timeout_seconds` (default 20, max 120) for the page. |
| `clear_pins` tool | Discards what is waiting. |
| `pins` prompt | The same text as `get_pins`, as a slash command. |
| `pinpoint://pins` resource | Reads what is waiting without removing it. |

## Settings

| Variable | Default | |
|---|---|---|
| `PINPOINT_PORT` | `7337` | The overlay's `agent` option must point at the same port. |
| `PINPOINT_ALLOWED_ORIGINS` | none | Extra page origins allowed to send pins, comma-separated, e.g. a dev server on your LAN address. |

## HTTP endpoint

The overlay posts `{ prompt, url, title, count }` as JSON to `POST /pins`. `GET /health` says whether a pinpoint server is listening. Reading (`GET /pins`, `GET /pins/wait`) and clearing (`DELETE /pins`) are refused for any request that carries an `Origin` header, so only local processes such as a second pinpoint server can use them. Requests whose `Host` is not `localhost`, `127.0.0.1` or `[::1]` are refused, which blocks DNS rebinding. Bodies are capped at 256 KB and at most 20 unread sends are kept.

Verification: after a Send the overlay waits on `GET /verify/next?timeout=…` (204 when nothing was asked) and answers each request with `POST /verify/report` `{ id, text, summary, url }`; a press of Verify in the panel posts a report without an `id`, kept as the latest. Both follow the same origin rules as `POST /pins`. `POST /verify/ask` `{ expect, timeout }` is how a second pinpoint server asks, and is refused for any request with an `Origin`.

## Requirements

Node 18.17 or newer.
