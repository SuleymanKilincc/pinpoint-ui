# Roadmap

In order of priority. Each item says why it comes where it does.

1. **Real-world use in a Next.js site and a Vite project.** *Started:* tried in Chromium on fresh Vite 8 and Next.js 16 dev servers (Turbopack and webpack). That found and fixed four bugs: Next.js server components gave a server-chunk path, webpack gave the wrong line, the image estimate read NaN, and a screenshot could show the overlay's numbers. Still to do: daily use on real projects, and Firefox and Safari.
   Why: a week of daily use on real dev servers will show the bugs and the annoyances no test finds, especially in the `source:` line.

2. **An MCP server that sends pins straight to Claude Code.** *Built:* `pinpoint-ui-mcp` is on npm, and Send from a real Chromium reached it and the pins read back over stdio. Not yet tried with a real Claude Code session reading them.
   Why: copy and paste is the slowest step left. With an MCP server the agent can ask "what did the user pin?" and get the prompt directly. No similar tool does this, so it is the clearest difference.

3. **Several pins and element screenshots.** *Built:* reorder, parent picking with ↑, pins that survive re-renders, `same as [n]` for repeated lines, and opt-in screenshots through the browser's own tab sharing, sent with the MCP Send. Tried in Chromium, including a pin scrolled into view; not yet in Firefox or Safari.
   Why: some problems are visual (overlaps, spacing, colour). A small cropped image of each pinned element helps agents that accept images.

4. **Vue and Svelte component names and source lines.**
   Why: today the file and line come only from React. Vue and Svelte dev builds keep similar information, and supporting them widens who can use the tool.

5. **Demo video and launch posts.**
   Why: a short video with the before/after token table makes the point in seconds. Then posts on Reddit and X, once items 1 and 2 are done so the first users meet a tested tool.
