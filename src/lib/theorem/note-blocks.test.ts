// SOURCING: bun:test over loro-crdt, checking the block layout the contract's "Block identity in the Loro document" describes
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import {
  isBlockDoc,
  markReferenced,
  readBlocks,
  splitBlocks,
} from './note-blocks'
import {
  convertNote,
  encodeNote,
  isEditableNote,
  mergeNote,
  noteMarkdown,
  reviseNote,
} from './note-canonical'

const blocksOf = (canonical: Uint8Array) =>
  readBlocks(LoroDoc.fromSnapshot(canonical))
const ids = (canonical: Uint8Array) => blocksOf(canonical).map((b) => b.id)

describe('NP-MODEL-01 stable block ids', () => {
  test('NP-MODEL-01: a legacy note converts to one block per top-level block, with ids', () => {
    const legacy = encodeNote('# Plan\n\nFirst.\n\n- a\n- b\n\n> quote\n')
    const converted = convertNote(legacy)!
    const blocks = blocksOf(converted)
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'list',
      'quote',
    ])
    expect(blocks.every((b) => /^[0-9a-z]{6}$/.test(b.id))).toBe(true)
    expect(new Set(ids(converted)).size).toBe(4)
    expect(noteMarkdown(converted)).toBe(
      '# Plan\n\nFirst.\n\n- a\n- b\n\n> quote\n',
    )
    expect(isEditableNote(converted)).toBe(true)
    // Converting twice changes nothing.
    expect(convertNote(converted)).toBeUndefined()
  })

  test('NP-MODEL-01: dragging the third paragraph to the top keeps every id', () => {
    const first = convertNote(encodeNote('one\n\ntwo\n\nthree\n'))!
    const [a, b, c] = ids(first)
    const moved = reviseNote(first, 'three\n\none\n\ntwo\n')
    expect(ids(moved)).toEqual([c!, a!, b!])
    expect(noteMarkdown(moved)).toBe('three\n\none\n\ntwo\n')
  })

  test('NP-MODEL-01: editing a block keeps its id, and inserting one gives a new id', () => {
    const first = convertNote(encodeNote('one\n\ntwo\n\nthree\n'))!
    const [a, b, c] = ids(first)
    const edited = reviseNote(first, 'one\n\ntwo changed\n\nthree\n')
    expect(ids(edited)).toEqual([a!, b!, c!])
    const inserted = reviseNote(edited, 'one\n\nnew\n\ntwo changed\n\nthree\n')
    const after = ids(inserted)
    expect(after[0]).toBe(a)
    expect(after.slice(2)).toEqual([b!, c!])
    expect(after[1]).not.toBe(a!)
    const removed = reviseNote(inserted, 'one\n\nthree\n')
    expect(ids(removed)).toEqual([a!, c!])
  })

  test('NP-MODEL-01: a referenced block carries its ^id through a move, and a pasted copy gets its own', () => {
    const first = convertNote(encodeNote('one\n\ntwo\n\nthree\n'))!
    const doc = LoroDoc.fromSnapshot(first)
    const [a, , c] = readBlocks(doc)
    markReferenced(doc, c!.id)
    doc.commit()
    const referenced = doc.export({ mode: 'snapshot' })
    const text = noteMarkdown(referenced)!
    expect(text).toBe(`one\n\ntwo\n\nthree ^${c!.id}\n`)
    // Moved, and edited in the same step: the ^id still names the block.
    const moved = reviseNote(
      referenced,
      `three, edited ^${c!.id}\n\none\n\ntwo\n`,
    )
    expect(blocksOf(moved)[0]).toMatchObject({ id: c!.id, ref: true })
    expect(ids(moved)[1]).toBe(a!.id)
    // A paste repeats the carried id; the second is a new block.
    const pasted = reviseNote(
      referenced,
      `one\n\ntwo\n\nthree ^${c!.id}\n\nthree ^${c!.id}\n`,
    )
    const pastedIds = ids(pasted)
    expect(pastedIds[2]).toBe(c!.id)
    expect(pastedIds[3]).not.toBe(c!.id)
    expect(new Set(pastedIds).size).toBe(4)
  })

  test('NP-MODEL-01: two tabs editing different blocks both land and neither turns read-only', () => {
    const base = convertNote(encodeNote('alpha\n\nomega\n'))!
    const remote = reviseNote(base, 'alpha remote\n\nomega\n')
    const merged = mergeNote(base, 'alpha\n\nomega local\n', remote)!
    expect(merged.markdown).toBe('alpha remote\n\nomega local\n')
    expect(ids(merged.canonical)).toEqual(ids(base))
    expect(isEditableNote(merged.canonical)).toBe(true)
    // A move and an edit of the same block both land.
    const moved = reviseNote(base, 'omega\n\nalpha\n')
    const both = mergeNote(base, 'alpha edited\n\nomega\n', moved)!
    expect(both.markdown).toBe('omega\n\nalpha edited\n')
  })

  test('NP-MODEL-01: a note another tab converted first takes the text typed here', () => {
    const legacy = encodeNote('one\n\ntwo\n')
    const remote = convertNote(legacy)!
    const merged = mergeNote(legacy, 'one\n\ntwo typed\n', remote)!
    expect(isBlockDoc(LoroDoc.fromSnapshot(merged.canonical))).toBe(true)
    expect(merged.markdown).toBe('one\n\ntwo typed\n')
    expect(ids(merged.canonical)).toEqual(ids(remote))
  })

  test('a callout, a task list and an embed fence get their own kinds', () => {
    const pieces = splitBlocks(
      '> [!note] Title\n> body\n\n- [ ] a\n- [x] b\n\n```theorem-embed\n{"kind":"document","id":"x"}\n```\n',
    )
    expect(pieces.map((p) => p.kind)).toEqual(['callout', 'task', 'embed'])
  })
})
