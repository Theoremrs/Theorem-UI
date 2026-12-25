// SOURCING: none — the terminal's `visible_request` (terminal/crates/workbench-text/src/visible.rs) in TypeScript, so a request reads the same in a browser; no installed package does this.

/**
 * Characters a screen shows as nothing or as a blank, or that reorder what is
 * around them: controls, everything Unicode calls default ignorable (variation
 * selectors and tags among them), the other invisible format marks, the blank
 * braille cell and every space but the plain one.
 */
const HIDDEN =
  /^[\p{Cc}\p{Default_Ignorable_Code_Point}\u00a0\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u2800\u3000\ufff9-\ufffc\u{110bd}\u{110cd}\u{13430}-\u{1343f}]$/u
/** A zero-width space after this many characters with no space is a wrap point. */
const WRAP_AFTER = 40

const EMOJI = /^\p{Extended_Pictographic}$/u
/** What may sit between an emoji and the joiner after it: its selector or skin tone. */
const EMOJI_SUFFIX = /^(?:\ufe0f|[\u{1f3fb}-\u{1f3ff}])$/u
/** The characters that U+FE0F and U+20E3 turn into a keycap. */
const KEYCAP_BASE = /^[0-9#*]$/

const emoji = (c: string | undefined) => c !== undefined && EMOJI.test(c)

/** Whether the hidden character at `i` only shapes the emoji it stands next to. */
function shapesEmoji(characters: readonly string[], i: number): boolean {
  const before = characters[i - 1]
  const after = characters[i + 1]
  if (characters[i] === '\ufe0f')
    return (
      emoji(before) || (after === '\u20e3' && KEYCAP_BASE.test(before ?? ''))
    )
  if (characters[i] !== '\u200d' || !emoji(after)) return false
  return emoji(
    before !== undefined && EMOJI_SUFFIX.test(before)
      ? characters[i - 2]
      : before,
  )
}

/**
 * `text` with every hidden character written out as `\u{..}`. Line breaks and
 * tabs stay, as do the joiner and the selector of an emoji. With `wrapPoints`,
 * for the summary the server writes them into, a zero-width space after exactly
 * 40 characters with no space stays too.
 */
export function spelledOut(
  text: string,
  { wrapPoints = false }: { wrapPoints?: boolean } = {},
): string {
  const characters = Array.from(text)
  let out = ''
  let word = 0
  characters.forEach((c, i) => {
    const next = characters[i + 1]
    const wraps =
      wrapPoints &&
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
    out +=
      c === '\t' || !HIDDEN.test(c) || shapesEmoji(characters, i)
        ? c
        : `\\u{${c.codePointAt(0)!.toString(16)}}`
  })
  return out
}
