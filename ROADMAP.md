# Roadmap

In order of priority. Each item says why it comes where it does.

1. **Real-world use in a Next.js site and a Vite project.**
   Why: the overlay has only run in tests so far. A week of daily use on real dev servers will show the bugs and the annoyances no test finds, especially in the `source:` line.

2. **An MCP server that sends pins straight to Claude Code.** *In progress:* `mcp/` and the overlay's Send button are built and tested in Node and jsdom; not yet tried from a real browser with a real Claude Code session.
   Why: copy and paste is the slowest step left. With an MCP server the agent can ask "what did the user pin?" and get the prompt directly. No similar tool does this, so it is the clearest difference.

3. **Several pins and element screenshots.** *Built:* reorder, parent picking with ↑, pins that survive re-renders, `same as [n]` for repeated lines, and opt-in screenshots through the browser's own tab sharing, sent with the MCP Send. Not yet tried in a real browser.
   Why: some problems are visual (overlaps, spacing, colour). A small cropped image of each pinned element helps agents that accept images.

4. **Vue and Svelte component names and source lines.**
   Why: today the file and line come only from React. Vue and Svelte dev builds keep similar information, and supporting them widens who can use the tool.

5. **Demo video and launch posts.**
   Why: a short video with the before/after token table makes the point in seconds. Then posts on Reddit and X, once items 1 and 2 are done so the first users meet a tested tool.
