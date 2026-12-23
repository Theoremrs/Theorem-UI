// SOURCING: none — the terminal's `visible` (terminal/crates/workbench-text/src/visible.rs) in TypeScript, so a request reads the same in a browser; no installed package does this.

/**
 * Characters a screen shows as nothing or as a blank, or that reorder what is
 * around them: controls, everything Unicode calls default ignorable (variation
 * selectors and tags among them), the other invisible format marks, the blank
 * braille cell and every space but the plain one.
 */
const HIDDEN =
  /^[\p{Cc}\p{Default_Ignorable_Code_Point}\u00a0\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u2800\u3000\ufff9-\ufffc\u{110bd}\u{110cd}\u{13430}-\u{1343f}]$/u
const LETTER_OR_DIGIT = /^[\p{Alphabetic}\p{N}]$/u
/** A zero-width space after this many characters with no space is a wrap point. */
const WRAP_AFTER = 40

// An emoji joiner stands between two pictographs, and none of those is ASCII.
const pictograph = (c: string | undefined) =>
  c !== undefined && c > '\u007f' && !HIDDEN.test(c) && !LETTER_OR_DIGIT.test(c)

/**
 * `text` with every hidden character written out as `\u{..}`. Line breaks and
 * tabs stay, as do the joiner inside an emoji and a wrap point. A variation
 * selector is written out even after an emoji.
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
