// SOURCING: none — the terminal's `visible` (terminal/crates/workbench-text/src/visible.rs) in TypeScript, so a request reads the same in a browser; no installed package does this.

/** Characters a screen hides, or that reorder what is around them. */
const HIDDEN =
  /^[\p{Cc}\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]$/u
const LETTER_OR_DIGIT = /^[\p{Alphabetic}\p{N}]$/u
/** A zero-width space after this many characters with no space is a wrap point. */
const WRAP_AFTER = 40

const pictograph = (c: string | undefined) =>
  c !== undefined && !HIDDEN.test(c) && !LETTER_OR_DIGIT.test(c)

/**
 * `text` with every hidden character written out as `\u{..}`. Line breaks and
 * tabs stay, as do the joiner inside an emoji and a wrap point.
 */
export function spelledOut(text: string): string {
  const characters = Array.from(text)
  let out = ''
  let word = 0
  characters.forEach((c, i) => {
    const next = characters[i + 1]
    const wraps =
      c === '\u200b' &&
      word === WRAP_AFTER &&
      next !== undefined &&
      next !== ' '
    if (c === ' ' || c === '\n' || wraps) {
      word = 0
      out += c
      return
    }
    word += 1
    if (c === '\r' && next === '\n') return
    const joinsEmoji =
      c === '\u200d' && pictograph(characters[i - 1]) && pictograph(next)
    out +=
      c === '\t' || joinsEmoji || !HIDDEN.test(c)
        ? c
        : `\\u{${c.codePointAt(0)!.toString(16)}}`
  })
  return out
}
