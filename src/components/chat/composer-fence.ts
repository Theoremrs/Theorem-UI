// SOURCING: the fence word's own vocabulary (./composer-code-mirror:
// `FENCE_WORD_CHAR`, the characters `fenceLine` reads) and the keystroke the
// browser reports to the block.
//
// A fence is typed in the composer's profile in the order Markdown writes it:
// three backticks make the code block (the interaction grammar's own rule, one
// transaction and one undo step), and the word typed straight after them is the
// block's fence word rather than its first line of code -- which is what keeps
// `c++` a language. This module is that second half as a pure rule: what one
// keystroke means while the word is still being typed. The DOM wiring, the
// model write and the block's own language control are
// ./composer-code-block's.
import { FENCE_WORD_CHAR } from './composer-code-mirror'

/** What one keystroke is to a fence word that is still being typed. */
export type FenceKey =
  /** A character the word carries: it joins the word. */
  | 'word'
  /** Take the word's last character back. */
  | 'erase'
  /** The word is done: a space or a line break ends it and is the fence's own. */
  | 'break'
  /** Not the word's key: the code's own (a shortcut, a caret move, punctuation). */
  | 'own'

/**
 * What a keystroke means to the fence word.
 *
 * Only the word's own characters extend it, so the code's first line is never
 * typed into its fence word by accident. A space or Enter ends the word without
 * being written: the fence's punctuation is the fence's, as the Markdown fence
 * line consumed it. A shortcut (`mod`) is never the word's -- undo and redo keep
 * their own keys while the word is being typed.
 */
export function fenceKey(key: string, modified = false): FenceKey {
  if (modified) return 'own'
  if (key === ' ' || key === 'Enter') return 'break'
  if (key === 'Backspace') return 'erase'
  // One character the fence word may carry: a composed character (an emoji, an
  // accented letter typed as two units) is not one, and is the code's.
  if (key.length === 1 && FENCE_WORD_CHAR.test(key)) return 'word'
  return 'own'
}
