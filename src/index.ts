// pinpoint-ui: turn a clicked UI element into a short, structured prompt for a coding agent.
// Plain DOM code with no dependencies and no framework.
export { uniqueSelector, domPath, visibleText, classList, cssEscape } from './dom.ts'
export { compactStyles, formatStyles, toHex } from './styles.ts'
export type { StyleEntry } from './styles.ts'
export { sanitizeMarkup } from './sanitize.ts'
export type { CleanMarkup } from './sanitize.ts'
export { estimateTokens, savingsPercent } from './tokens.ts'
export { buildPrompt, snapshotPin } from './prompt.ts'
export type { PinSnapshot, PromptLanguage } from './prompt.ts'
