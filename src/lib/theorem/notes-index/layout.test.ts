// SOURCING: bun:test over the workspace-document client (saveWorkspace's stale retry, the history and bookmark edits), with an injected io. NP-NAV-05, NP-NAV-06
import { expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import {
  EMPTY_WORKSPACE,
  HISTORY_LIMIT,
  bookmarksOf,
  parseWorkspace,
  saveWorkspace,
  withBookmarks,
  withLayout,
  withOpened,
} from './layout'
import type { WorkspaceDoc } from './layout'
import { recentOf } from '@/components/notes/bookmarks/bookmarks'

const stale = () => new TheoremError({ message: 'stale', statusCode: 412 })
const doc = (revision: number, over: Partial<WorkspaceDoc> = {}) => ({
  ...EMPTY_WORKSPACE,
  revision,
  ...over,
})

test('NP-NAV-05: a layout is kept under its name and becomes the active one, and parses back from the wire', () => {
  const kept = withLayout(doc(1), 'writing', {
    dockview: { grid: 1 },
    views: {},
  })
  expect(kept.active).toBe('writing')
  const again = parseWorkspace(JSON.parse(JSON.stringify(kept)))
  expect(again.layouts.writing?.dockview).toEqual({ grid: 1 })
  expect(parseWorkspace(null)).toEqual(EMPTY_WORKSPACE)
})

test('NP-NAV-05: a save that finds another device ahead reads its revision and makes the same change over it', async () => {
  const puts: number[] = []
  const saved = await saveWorkspace(
    (d) => withLayout(d, 'two', { dockview: {}, views: {} }),
    doc(1),
    {
      read: async () =>
        doc(5, { layouts: { one: { dockview: {}, views: {} } } }),
      put: async (next, revision) => {
        puts.push(revision)
        if (revision === 1) throw stale()
        return { ...next, revision: revision + 1 }
      },
    },
  )
  expect(puts).toEqual([1, 5])
  expect(Object.keys(saved.layouts).sort()).toEqual(['one', 'two'])
})

test('NP-NAV-05: a save gives up after three stale tries', async () => {
  let puts = 0
  await expect(
    saveWorkspace((d) => d, doc(1), {
      read: async () => doc(2),
      put: async () => {
        puts++
        throw stale()
      },
    }),
  ).rejects.toBeInstanceOf(TheoremError)
  expect(puts).toBe(3)
})

test('NP-NAV-06: opened items list newest first once each, the last ten are Recent, and bookmarks keep their kind', () => {
  let d = doc(1)
  for (let i = 0; i < 12; i++) d = withOpened(d, `doc:${i}`, `t${i}`)
  d = withOpened(d, 'doc:3', 't-again')
  expect(d.history[0]).toEqual({ entry_id: 'doc:3', at: 't-again' })
  expect(d.history.filter((e) => e.entry_id === 'doc:3')).toHaveLength(1)
  expect(recentOf(d)).toHaveLength(10)
  let many = doc(1)
  for (let i = 0; i < HISTORY_LIMIT + 5; i++)
    many = withOpened(many, `doc:${i}`)
  expect(many.history).toHaveLength(HISTORY_LIMIT)

  const marked = withBookmarks(d, [
    {
      id: 'a',
      kind: 'heading',
      title: 'Plan',
      documentId: 'd',
      heading: 'Plan',
    },
    { id: 'b', kind: 'search', title: 'tag:#kiln', query: 'tag:#kiln' },
  ])
  expect(bookmarksOf(marked).map((b) => b.kind)).toEqual(['heading', 'search'])
})
