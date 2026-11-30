// SOURCING: bun:test over ./edits' bulk helpers (groups, selections, refusals) and ./pickers' useQuickEdit through ./queries useBulkUpdateWorkItems, rendered with React into happy-dom (test/workspace's render, which supplies the QueryClient) against a fake WorkSource that records each bulk request; the answers are shaped as @theoremharness/sdk's WorkBulkUpdateAnswer
import { afterEach, describe, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import { act } from 'react'
import { cleanup, render, settle } from '../../../test/workspace'
import { workKeys } from './cache'
import type { ItemPages } from './cache'
import type {
  WorkBulkAnswer,
  WorkBulkPatch,
  WorkBulkSelection,
  WorkItemPatch,
} from './contract'
import {
  SELECTION_CHANGED,
  bulkGroups,
  bulkRefusal,
  bulkSelectionOf,
  bulkShortfall,
} from './edits'
import { DOING, FACETS, TODO, fakeSource, item } from './fixtures'
import { EditErrorContext } from './notice'
import { useQuickEdit } from './pickers'
import { WorkSourceProvider } from './source'
import type { WorkSource } from './source'

afterEach(cleanup)

const keys = workKeys('fake')
const QUERY = { groupBy: 'status' } as const
const BUG = FACETS.labels[0]!

const answerFor = (
  selection: WorkBulkSelection,
  failed: Record<string, string> = {},
): WorkBulkAnswer => {
  const ids =
    selection.kind === 'items' ? selection.items.map((one) => one.id) : []
  return {
    selection: selection.kind,
    matched: ids.length,
    updated: ids.filter((id) => !failed[id]).length,
    failed: Object.keys(failed).length,
    results: ids.map((id) =>
      failed[id]
        ? {
            id,
            outcome: 'failed',
            code: 'work_revision_conflict',
            detail: failed[id],
          }
        : { id, outcome: 'updated', revision: `${id}-r2` },
    ),
  }
}

describe('a choice over several items as bulk requests', () => {
  const one = item('1', { labels: [BUG] })
  const two = item('2')
  const three = item('3', { labels: [BUG] })

  test('a single-valued field is one request for every item', () => {
    expect(
      bulkGroups([one, two, three], 'status', 'doing').map((group) => [
        group.patch,
        group.items.map((i) => i.id),
      ]),
    ).toEqual([[{ statusId: 'doing' }, ['1', '2', '3']]])
  })

  test('adding a label gives each distinct resulting set its own request', () => {
    const docs = FACETS.labels[1]!
    const mixed = [one, two, item('4', { labels: [docs] })]
    expect(
      bulkGroups(mixed, 'label', 'bug').map((group) => [
        group.patch,
        group.items.map((i) => i.id),
      ]),
    ).toEqual([
      [{ labels: ['bug'] }, ['1', '2']],
      [{ labels: ['docs', 'bug'] }, ['4']],
    ])
    // Every item has it, so the choice removes it from all.
    expect(bulkGroups([one, three], 'label', 'bug')).toEqual([
      { patch: { labels: [] }, items: [one, three] },
    ])
  })

  test('picked ids stay exactly those items, at the revisions read', () => {
    expect(
      bulkSelectionOf({ kind: 'ids', ids: ['1', '2'] }, (id) =>
        id === '1' ? 'r7' : undefined,
      ),
    ).toEqual({
      selection: {
        kind: 'items',
        items: [{ id: '1', revision: 'r7' }, { id: '2' }],
      },
    })
  })

  test('every match of a saved view is that view at its revision, with the count the person confirmed', () => {
    expect(
      bulkSelectionOf({
        kind: 'query',
        viewId: 'view-1',
        revision: 4,
        query: QUERY,
        total: 12,
      }),
    ).toEqual({
      selection: { kind: 'view', viewId: 'view-1', viewRevision: '4' },
      expectedCount: 12,
    })
  })

  test('a changed selection says nothing changed; any other refusal is passed on as it came', () => {
    const changed = new TheoremError({
      message: 'conflict',
      statusCode: 409,
      body: {
        code: SELECTION_CHANGED,
        detail: 'the selection now matches 3 items, not 2; confirm again',
      },
    })
    expect((bulkRefusal(changed) as Error).message).toBe(
      'Nothing was changed: the selection no longer matches the number of items you confirmed (the selection now matches 3 items, not 2; confirm again). Check it and apply again.',
    )
    const stale = new TheoremError({
      message: 'stale',
      statusCode: 412,
      body: { code: 'work_revision_mismatch' },
    })
    expect(bulkRefusal(stale)).toBe(stale)
    const other = new TheoremError({
      message: 'busy',
      statusCode: 409,
      body: { code: 'work_agent_running' },
    })
    expect(bulkRefusal(other)).toBe(other)
  })

  test('a partial outcome names how many items were left and why', () => {
    const selection: WorkBulkSelection = {
      kind: 'items',
      items: [{ id: '1' }, { id: '2' }, { id: '3' }],
    }
    expect(bulkShortfall(answerFor(selection))).toBeUndefined()
    expect(
      bulkShortfall(
        answerFor(selection, { '2': 'the item changed since it was read' }),
      ),
    ).toBe('1 item of 3 not changed: the item changed since it was read.')
  })
})

describe('a quick edit to several items', () => {
  type Sent = {
    selection: WorkBulkSelection
    patch: WorkBulkPatch
    expectedCount?: number
  }

  async function setup(overrides: Partial<WorkSource>) {
    const reported: unknown[] = []
    let edit!: ReturnType<typeof useQuickEdit>
    function Probe() {
      edit = useQuickEdit()
      return null
    }
    const { queryClient } = await render(
      <EditErrorContext.Provider value={(error) => reported.push(error)}>
        <WorkSourceProvider source={fakeSource(overrides)}>
          <Probe />
        </WorkSourceProvider>
      </EditErrorContext.Provider>,
    )
    const items = [
      item('1', { status: TODO, revision: 'r1' }),
      item('2', { status: TODO, revision: 'r5' }),
    ]
    queryClient.setQueryData(keys.facets, FACETS)
    const list: ItemPages = {
      pageParams: [undefined],
      pages: [{ items, total: items.length }],
    }
    queryClient.setQueryData(keys.itemList(QUERY), list)
    const listed = () =>
      queryClient.getQueryData<ItemPages>(keys.itemList(QUERY))!.pages[0]!.items
    const choose = (field: 'status' | 'label', value: string) =>
      act(async () => edit.choose(listed(), field, value))
    return { reported, listed, choose }
  }

  test('goes as one bulk request of exactly the picked ids at their revisions, never per item', async () => {
    const sent: Sent[] = []
    const patched: WorkItemPatch[] = []
    const { listed, choose, reported } = await setup({
      patchItem: async (_id, patch) => {
        patched.push(patch)
        return item('x')
      },
      updateInBulk: async (selection, patch, expectedCount) => {
        sent.push({
          selection,
          patch,
          ...(expectedCount !== undefined && { expectedCount }),
        })
        return answerFor(selection)
      },
    })
    await choose('status', 'doing')
    await settle()
    expect(sent).toEqual([
      {
        selection: {
          kind: 'items',
          items: [
            { id: '1', revision: 'r1' },
            { id: '2', revision: 'r5' },
          ],
        },
        patch: { statusId: 'doing' },
      },
    ])
    expect(patched).toEqual([])
    expect(reported).toEqual([])
    expect(listed().map((i) => [i.status.id, i.revision])).toEqual([
      ['doing', '1-r2'],
      ['doing', '2-r2'],
    ])
  })

  test('an item the owner did not change goes back, and the person is told', async () => {
    const { listed, choose, reported } = await setup({
      updateInBulk: async (selection) =>
        answerFor(selection, { '2': 'the item changed since it was read' }),
    })
    await choose('status', 'doing')
    await settle()
    expect(listed().map((i) => i.status.id)).toEqual(['doing', 'todo'])
    expect(reported.map((error) => (error as Error).message)).toEqual([
      '1 item of 2 not changed: the item changed since it was read.',
    ])
  })

  test('a refused selection changes nothing, puts every item back and says so', async () => {
    const { listed, choose, reported } = await setup({
      updateInBulk: async () => {
        throw new TheoremError({
          message: 'conflict',
          statusCode: 409,
          body: {
            code: SELECTION_CHANGED,
            detail: 'the selection now matches 3 items, not 2; confirm again',
          },
        })
      },
    })
    await choose('status', 'doing')
    await settle()
    expect(listed().map((i) => i.status.id)).toEqual(['todo', 'todo'])
    expect(reported.map((error) => (error as Error).message)).toEqual([
      'Nothing was changed: the selection no longer matches the number of items you confirmed (the selection now matches 3 items, not 2; confirm again). Check it and apply again.',
    ])
  })

  test('a source without the bulk route patches each item on its own', async () => {
    const patched: Array<[string, WorkItemPatch, string]> = []
    const { choose } = await setup({
      patchItem: async (id, patch, revision) => {
        patched.push([id, patch, revision])
        return item(id, { status: DOING, revision: `${id}-r2` })
      },
    })
    await choose('status', 'doing')
    await settle()
    expect(patched).toEqual([
      ['1', { statusId: 'doing' }, 'r1'],
      ['2', { statusId: 'doing' }, 'r5'],
    ])
  })
})
