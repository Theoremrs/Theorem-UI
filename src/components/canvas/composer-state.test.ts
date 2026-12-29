// SOURCING: bun:test over quoteRange, the locator offsets sent in spaceContext
import { describe, expect, test } from 'bun:test'
import type { QueryClient } from '@tanstack/react-query'
import type { CanvasSource } from '@/lib/theorem/canvas-agent'
import type { Note } from '@/lib/theorem/notes'
import { quoteRange, settledSources } from './composer-state'

describe('quoteRange', () => {
  test('half-open offsets of the first match', () => {
    expect(quoteRange('one two two', 'two')).toEqual({ start: 4, end: 7 })
  })

  test('counts code points, not UTF-16 units', () => {
    // The emoji is two UTF-16 units and one character.
    expect(quoteRange('a\u{1F600}b quote', 'quote')).toEqual({
      start: 4,
      end: 9,
    })
  })

  test('no range for a missing or empty quote', () => {
    expect(quoteRange('text', 'absent')).toBeUndefined()
    expect(quoteRange('text', '')).toBeUndefined()
  })
})

describe('settledSources', () => {
  const revision = (position: bigint) => ({ position, contentDigest: `sha256:${position}` })
  const noteAt = (position: bigint, markdown: string): Note =>
    ({
      documentId: 'n1',
      title: 'Heron',
      markdown,
      revision: revision(position),
    }) as Note
  const chosen = (quote: string): CanvasSource => ({
    documentId: 'n1',
    title: 'Heron',
    markdown: 'old',
    unsaved: true,
    revision: revision(1n),
    selection: { quote },
  })
  const clientWith = (note: Note) =>
    ({ getQueryData: () => note }) as unknown as QueryClient

  test('a passage typed a moment ago is asked about at the revision its save made', async () => {
    const saved = noteAt(2n, 'The heron waded.')
    const settled: string[] = []
    const [source] = await settledSources(clientWith(saved), [chosen('heron waded')], async (id) => {
      settled.push(id)
    })
    expect(settled).toEqual(['n1'])
    expect(source?.revision.position).toBe(2n)
    expect(source?.markdown).toBe('The heron waded.')
    expect(source?.selection).toEqual({ quote: 'heron waded', range: { start: 4, end: 15 } })
  })

  test('a saved source is left as it was, and nothing is handed over for it', async () => {
    const own = { ...chosen('x'), unsaved: false }
    const out = await settledSources(clientWith(noteAt(3n, 'x')), [own], async () => {
      throw new Error('nothing to settle')
    })
    expect(out).toEqual([own])
  })

  test('a passage that is gone after the save, or a save that failed, keeps the source as chosen', async () => {
    const own = chosen('heron waded')
    expect(await settledSources(clientWith(noteAt(2n, 'Something else.')), [own], async () => {})).toEqual([own])
    expect(
      await settledSources(clientWith(noteAt(2n, 'The heron waded.')), [own], async () => {
        throw new Error('offline')
      }),
    ).toEqual([own])
  })
})
