// SOURCING: ./page-typing over the captured registration (`pageCapabilities`), and the grammar the composer types
// with (../engine/grammar). The shortcuts a person types at the start of a line in a note.
import { describe, expect, test } from 'bun:test'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import registrationJson from '../../../../src/lib/pages/registry/blocks-registration.json'
import { mayMakeBlock, typingRule } from './page-typing'

const capabilities = pageCapabilities(registrationJson)
const rule = (text: string, typed: string, kind = 'paragraph', caret = text.length) =>
  typingRule({ text, caret, typed, kind, capabilities })

describe('what typing at the start of a line makes of it', () => {
  test('# to ###### and a space make a heading of that level, and the marker leaves the text', () => {
    for (const [marker, level] of [['#', 1], ['##', 2], ['###', 3], ['######', 6]] as const) {
      expect(rule(marker, ' ')).toEqual({ kind: 'heading', attrs: { level }, caret: 0 })
    }
    // Seven hashes are not a heading, and a hash in the middle of words is not a marker.
    expect(rule('#######', ' ')).toBeNull()
    expect(rule('a #', ' ')).toBeNull()
  })

  test('-, * and + and a space make a bulleted list; 1. and 1) a numbered one', () => {
    for (const marker of ['-', '*', '+']) {
      expect(rule(marker, ' ')).toEqual({ kind: 'list', attrs: { style: 'unordered' }, caret: 0 })
    }
    for (const marker of ['1.', '12.', '3)']) {
      expect(rule(marker, ' ')).toEqual({ kind: 'list', attrs: { style: 'ordered' }, caret: 0 })
    }
  })

  test('[ ] and [x] and a space make a checklist, > and a space a quote', () => {
    for (const marker of ['[]', '[ ]', '[x]', '[X]']) expect(rule(marker, ' ')).toMatchObject({ kind: 'checklist' })
    expect(rule('>', ' ')).toEqual({ kind: 'quote', caret: 0 })
  })

  test('--- makes a divider and a line to go on writing on, and ``` a code block', () => {
    expect(rule('--', '-')).toEqual({ kind: 'divider', caret: 'after', after: { kind: 'paragraph', text: '' } })
    expect(rule('``', '`')).toEqual({ kind: 'code', caret: 0 })
  })

  test('``` and a language, then Enter or a space, make a code block of that language', () => {
    for (const typed of ['Enter', ' ']) {
      expect(rule('```ts', typed)).toEqual({ kind: 'code', attrs: { language: 'ts' }, caret: 0 })
      expect(rule('```c++', typed)).toMatchObject({ kind: 'code', attrs: { language: 'c++' } })
    }
    // With no language it is a plain code block; with a space inside it is not a fence.
    expect(rule('```', 'Enter')).toEqual({ kind: 'code', caret: 0 })
    expect(rule('```ts x', 'Enter')).toBeNull()
    // A caret that is not at the end, or text before the fence, is not one.
    expect(rule('```ts', 'Enter', 'paragraph', 2)).toBeNull()
    expect(rule(' ```ts', 'Enter')).toBeNull()
  })

  test('nothing happens for a modifier, a composition, a character that is not a marker, or a block that is not text', () => {
    expect(rule('#', 'a')).toBeNull()
    expect(rule('hello', ' ')).toBeNull()
    expect(typingRule({ text: '#', caret: 1, typed: ' ', kind: 'paragraph', capabilities, modified: true })).toBeNull()
    expect(typingRule({ text: '#', caret: 1, typed: ' ', kind: 'paragraph', capabilities, composing: true })).toBeNull()
    // A code block's own text is literal: a hash there stays a hash.
    expect(rule('#', ' ', 'code')).toBeNull()
    expect(rule('```ts', 'Enter', 'code')).toBeNull()
    // An escaped marker is the text.
    expect(rule('\\#', ' ')).toBeNull()
  })

  test('a kind the registration does not declare is never made', () => {
    const without = pageCapabilities({ blocks: registrationJson.blocks.filter((block) => block.kind !== 'quote' && block.kind !== 'divider') })
    expect(typingRule({ text: '>', caret: 1, typed: ' ', kind: 'paragraph', capabilities: without })).toBeNull()
    expect(typingRule({ text: '--', caret: 2, typed: '-', kind: 'paragraph', capabilities: without })).toBeNull()
  })

  test('a mark typed in pairs (**bold**) is not a block rule', () => {
    expect(rule('a **b*', '*')).toBeNull()
  })
})

describe('which keys the page is written for before they are read', () => {
  // Every key written to the page as it is typed is one change of its own (190 bytes for a letter) and one
  // more for the server to admit; only a key that can complete a marker needs what was typed before it.
  test('a letter, a digit or a punctuation mark that completes no marker is typed without writing the page', () => {
    for (const key of ['a', 'Z', '7', '#', '.', ')', '>', '*', '[', ']', '_', '~']) expect(mayMakeBlock(key, 0)).toBe(false)
  })

  test('a space, a hyphen, a backtick and Enter near the start of a line may complete one', () => {
    for (const key of [' ', '-', '`', 'Enter']) expect(mayMakeBlock(key, 2)).toBe(true)
  })

  test('far from the start of the line nothing is a marker, so the page is not written for it either', () => {
    for (const key of [' ', '-', '`', 'Enter']) expect(mayMakeBlock(key, 120)).toBe(false)
  })

  test('a caret that cannot be read is asked about the page as before', () => {
    expect(mayMakeBlock(' ', null)).toBe(true)
    expect(mayMakeBlock('a', null)).toBe(false)
  })
})
