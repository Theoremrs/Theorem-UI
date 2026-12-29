// A read that left before a later push was accepted can arrive after the read that followed it: the cache never goes
// back to an older revision than the one it holds.
import { describe, expect, test } from 'bun:test'
import { newerNote } from './notes'
import type { Note } from './notes'

const note = (position: number | bigint, markdown: string): Note =>
  ({ documentId: 'note:a', title: 't', markdown, revision: { position, contentDigest: `d${position}` } }) as unknown as Note

describe('newerNote', () => {
  test('a first read is taken', () => {
    expect(newerNote(undefined, note(3, 'a')).markdown).toBe('a')
  })
  test('a later read replaces an earlier one', () => {
    expect(newerNote(note(3, 'old'), note(4, 'new')).markdown).toBe('new')
  })
  test('an older read does not replace a later one', () => {
    expect(newerNote(note(4, 'new'), note(3, 'old')).markdown).toBe('new')
  })
  test('the same revision is the read one, and positions past 2^53 compare exactly', () => {
    expect(newerNote(note(4, 'held'), note(4, 'read')).markdown).toBe('read')
    expect(newerNote(note(9007199254740993n, 'later'), note(9007199254740992n, 'earlier')).markdown).toBe('later')
  })
})
