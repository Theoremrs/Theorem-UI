// SOURCING: the fence word's keystroke rule (./composer-fence) against the fence
// vocabulary a fence line already reads (./composer-code-mirror), and the
// grammar that makes the block the word is typed into
// (`@/components/notes/engine/grammar`'s fence rule, which the composer profile
// types with). A word typed keystroke by keystroke and a fence line read as one
// string have to name the same language.
import { describe, expect, test } from 'bun:test'
import { grammarFor } from '@/components/notes/engine/grammar'
import type { GrammarKinds } from '@/components/notes/engine/grammar'
import { FENCE_WORD_CHAR, fenceLine } from './composer-code-mirror'
import { fenceKey } from './composer-fence'

const kinds: GrammarKinds = {
  has: (kind) => ['paragraph', 'code', 'divider'].includes(kind),
  fields: () => [],
}

/** The third backtick, as the composer's grammar reads it. */
const thirdBacktick = grammarFor({
  text: '``',
  caret: 2,
  typed: '`',
  kind: 'paragraph',
  marks: ['bold', 'italic', 'code'],
  kinds,
})

/** Whether a word can be typed one keystroke at a time as a fence word. */
const typable = (word: string) =>
  [...word].every((key) => fenceKey(key) === 'word')

describe('the third backtick', () => {
  test('makes the block code, in one transaction, with no text left', () => {
    expect(thirdBacktick?.kind).toBe('code')
    expect(thirdBacktick?.edits).toEqual([{ at: 0, remove: 2, insert: '' }])
    expect(thirdBacktick?.caret).toBe(0)
  })
})

describe('a fence word', () => {
  test('is the word a fence line states, keystroke by keystroke', () => {
    for (const word of ['ts', 'py', 'c++', 'rust', 'C#', 'file.ext', 'a_b-1']) {
      expect(typable(word)).toBe(true)
      expect(fenceLine('```' + word)).toEqual({ language: word })
    }
  })

  test('takes every character the fence line reads, and no other', () => {
    const carried = 'abzAZ09_+.#-'
    for (const character of carried) expect(FENCE_WORD_CHAR.test(character)).toBe(true)
    // Characters a fence word cannot carry end it instead, so the code keeps
    // them: a space, punctuation, a quote, a slash.
    for (const character of [' ', '(', '"', '/', '!', ':', '`'])
      expect(FENCE_WORD_CHAR.test(character)).toBe(false)
  })

  test('ends on a space or a line break, which are the fence’s own keys', () => {
    expect(fenceKey(' ')).toBe('break')
    expect(fenceKey('Enter')).toBe('break')
  })

  test('is taken back a character at a time', () => {
    expect(fenceKey('Backspace')).toBe('erase')
  })

  test('leaves the code every other key, and every shortcut', () => {
    // A caret move, a selection, a modifier's key, an IME's key: the code's.
    for (const key of ['ArrowLeft', 'Tab', 'Escape', 'Shift', 'Process', '🌱'])
      expect(fenceKey(key)).toBe('own')
    // A shortcut belongs to the block's history, never to the word.
    for (const key of ['z', 'v', 'Backspace', ' '])
      expect(fenceKey(key, true)).toBe('own')
  })
})
