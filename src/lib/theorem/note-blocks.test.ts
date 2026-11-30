// SOURCING: bun:test over lib/theorem/note-blocks, the Markdown split the block features write through (contract "Block identity in the Loro document": the ` ^id` suffix is the block's text)
import { describe, expect, test } from 'bun:test'
import { joinPieces, mintBlockId, splitBlocks } from './note-blocks'

describe('NP-MODEL-01 blocks as Markdown', () => {
  test('NP-MODEL-01: a note splits into its top-level blocks, each with the ^id it was written with', () => {
    const pieces = splitBlocks('# Plan\n\nFirst. ^abc123\n\n- a\n- b\n')
    expect(pieces.map((p) => p.kind)).toEqual(['heading', 'paragraph', 'list'])
    expect(pieces.map((p) => p.id)).toEqual([undefined, 'abc123', undefined])
    expect(pieces[1]!.md).toBe('First.')
  })

  test('NP-MODEL-01: a block knows where it is in the note, so an id can be appended in place', () => {
    const markdown = '# Plan\n\nFirst. ^abc123\n\nSecond.\n'
    const [, first, second] = splitBlocks(markdown)
    expect(markdown.slice(first!.start, first!.end)).toBe('First. ^abc123')
    expect(markdown.slice(second!.start, second!.end)).toBe('Second.')
  })

  test('a block id is not read out of code', () => {
    const [code] = splitBlocks('```\nx ^abc123\n```\n')
    expect(code!.id).toBeUndefined()
  })

  test('pieces join with one blank line and keep the ids they carry', () => {
    expect(
      joinPieces([
        { kind: 'paragraph', md: 'one', id: 'aaaaaa' },
        { kind: 'paragraph', md: 'two' },
      ]),
    ).toBe('one ^aaaaaa\n\ntwo\n')
  })

  test('a minted id is six base-36 characters and avoids the ones taken', () => {
    const id = mintBlockId(new Set(['aaaaaa']))
    expect(id).toMatch(/^[0-9a-z]{6}$/)
    expect(id).not.toBe('aaaaaa')
  })

  test('a callout, a task list and an embed fence get their own kinds', () => {
    const pieces = splitBlocks(
      '> [!note] Title\n> body\n\n- [ ] a\n- [x] b\n\n```theorem-embed\n{"kind":"document","id":"x"}\n```\n',
    )
    expect(pieces.map((p) => p.kind)).toEqual(['callout', 'task', 'embed'])
  })
})
