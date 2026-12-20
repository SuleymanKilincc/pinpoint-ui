// A rough token count that needs no tokenizer download. English words cost about one token per
// four letters, other scripts (Turkish letters included) more, and runs of punctuation about one
// per two characters. It is an estimate and the page says so; good enough to compare two texts.
// The patterns are built with RegExp() because the `u` flag is newer than the ES5 build target.

const WORDS_AND_SYMBOLS = new RegExp('[\\p{L}\\p{N}_]+|[^\\s\\p{L}\\p{N}_]+', 'gu')
const STARTS_WITH_LETTER = new RegExp('^[\\p{L}\\p{N}_]', 'u')
const ASCII = /^[\x00-\x7f]+$/

export function estimateTokens(text: string): number {
  const pieces = text.match(WORDS_AND_SYMBOLS) ?? []
  let total = 0
  for (const piece of pieces) {
    const perToken = STARTS_WITH_LETTER.test(piece) ? (ASCII.test(piece) ? 4 : 2.6) : 2
    total += Math.max(1, Math.ceil(piece.length / perToken))
  }
  return total
}

/** How much smaller `prompt` is than `baseline`, as a whole percentage (0 when it is not smaller) */
export function savingsPercent(prompt: number, baseline: number): number {
  if (baseline <= 0 || prompt >= baseline) return 0
  return Math.round((1 - prompt / baseline) * 100)
}
