// Mounts the overlay as soon as it loads, for a <script> tag or a dev-only import:
//
//   <script src="pinpoint.global.js" data-hotkey="Alt+Shift+P" data-lang="tr"></script>
//   if (import.meta.env.DEV) import('pinpoint-ui/auto')
//
// The handle is on window.pinpoint. Loading it twice mounts it once.

import { mountOverlay, type OverlayHandle } from './overlay.ts'

declare global {
  interface Window {
    pinpoint?: OverlayHandle
  }
}

if (typeof window !== 'undefined' && !window.pinpoint) {
  const script = document.currentScript as HTMLScriptElement | null
  const data = script?.dataset ?? {}
  window.pinpoint = mountOverlay({
    hotkey: data.hotkey || undefined,
    language: data.lang === 'tr' ? 'tr' : 'en',
    active: data.active === 'true',
    // data-agent="off" hides the Send button; a URL points it at another pinpoint MCP server port
    agent: data.agent === 'off' ? false : data.agent || undefined,
    // data-screenshots="on" starts with Images on (Send attaches a screenshot of each pin)
    screenshots: data.screenshots === 'on',
  })
}

export {}
