// SOURCING: bun:test over createNotesEventHandler with a real QueryClient and a recording refresh, so the events' effect (what is invalidated, which notes are fetched, what is skipped) is checked without a server; refreshOpenNote is run against spyOn on the documents client.
import { expect, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { noteKey, noteLibraryKey } from '@/lib/theorem/notes'
import type { WorkspaceEntry, WorkspaceEvent } from '@/lib/workspace/types'
import { NOTES_INDEX_KEY } from './notes-index/links'
import { createNotesEventHandler } from './notes-events'

const entry = (id: string): WorkspaceEntry => ({
  id,
  path: `N/${id}.md`,
  kind: 'file',
  size: 1,
  mtimeMs: 1,
})

function setup() {
  const client = new QueryClient()
  const stale = (key: readonly unknown[]) => {
    client.setQueryData(key, 'held')
    return () => client.getQueryState(key)!.isInvalidated
  }
  const refreshed: string[] = []
  const handle = createNotesEventHandler(client, async (_c, id) => {
    refreshed.push(id)
  })
  return {
    client,
    handle,
    refreshed,
    backlinks: stale([...NOTES_INDEX_KEY, 'backlinks', 'N/a.md']),
    library: stale([...noteLibraryKey, 'all']),
  }
}

const foreign = (id: string): WorkspaceEvent => ({
  type: 'changed',
  entry: entry(id),
  hash: 'h',
  origin: 'external',
})

test("this client's own events change nothing", () => {
  const t = setup()
  t.handle({ type: 'changed', entry: entry('doc:a'), hash: 'h', origin: 'app' })
  t.handle({ type: 'indexed' })
  expect(t.backlinks()).toBe(false)
  expect(t.library()).toBe(false)
  expect(t.refreshed).toEqual([])
})

test("another writer's change waits for the index, then refreshes lists, links and that note", () => {
  const t = setup()
  t.handle(foreign('doc:a'))
  t.handle(foreign('doc:b'))
  expect(t.backlinks()).toBe(false)
  t.handle({ type: 'indexed' })
  expect(t.backlinks()).toBe(true)
  expect(t.library()).toBe(true)
  expect(t.refreshed.sort()).toEqual(['a', 'b'])
  // The next index pass with nothing new does nothing.
  t.refreshed.length = 0
  t.handle({ type: 'indexed' })
  expect(t.refreshed).toEqual([])
})

test('a rename and a delete name their notes too', () => {
  const t = setup()
  t.handle({
    type: 'renamed',
    id: 'doc:r',
    from: 'a',
    to: 'b',
    origin: 'external',
  })
  t.handle({ type: 'deleted', id: 'doc:d', path: 'c', origin: 'external' })
  t.handle({ type: 'indexed' })
  expect(t.refreshed.sort()).toEqual(['d', 'r'])
})

test('a resync refreshes everything held, open notes included', () => {
  const t = setup()
  t.client.setQueryData(noteKey('open1'), { markdown: 'x' })
  t.handle({ type: 'resync' })
  expect(t.backlinks()).toBe(true)
  expect(t.library()).toBe(true)
  expect(t.refreshed).toEqual(['open1'])
})
