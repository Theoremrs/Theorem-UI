import { afterEach, describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import { readRunMemory, writeRunMemory } from './run-memory'
import { createPatchStore } from './store'
import type { OutputHistoryEntry, PatchStore } from './store'
import { useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import type { Item, Patch, PendingProgramRun } from './types'

const ALICE = { tenantId: 't1', principalId: 'alice' }
const BOB = { tenantId: 't1', principalId: 'bob' }

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  useScopedCanvasViews.getState().reset()
})

const picture = (id: string): Item => ({
  kind: 'image/png',
  body: { at: 'ref', uri: `asset:sha256:${id}` },
})
const inline: Item = { kind: 'text/plain', body: { at: 'inline', value: 'hi' } }
const entry = (id: string, items: Array<Item>): OutputHistoryEntry => ({
  id,
  createdAt: 1,
  items,
})
const running: PendingProgramRun = {
  kind: 'program_run',
  partId: null,
  nodeId: 'saved',
  programId: 'content',
  name: 'Edit',
  state: 'running',
  proposalId: null,
  runId: 'run-1',
  outputs: [],
  effects: [],
}

describe('U3: run memory in local storage', () => {
  test('keeps pending runs and ref-only history, and nothing else', () => {
    writeRunMemory(
      ALICE,
      'c1',
      {
        pending: { a: running },
        history: {
          a: [entry('h1', [picture('aa')]), entry('h2', [inline])],
        },
      },
      new Set(['a']),
    )
    const back = readRunMemory(ALICE, 'c1', new Set(['a']))
    expect(back.pending.a?.runId).toBe('run-1')
    expect(back.history.a?.map((e) => e.id)).toEqual(['h1'])
  })

  test('keeps at most eight history entries per block', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      entry(`h${i}`, [picture(String(i))]),
    )
    writeRunMemory(ALICE, 'c1', { pending: {}, history: { a: many } }, new Set(['a']))
    expect(readRunMemory(ALICE, 'c1', new Set(['a'])).history.a).toHaveLength(8)
  })

  test('drops entries for blocks that no longer exist', () => {
    writeRunMemory(
      ALICE,
      'c1',
      {
        pending: { a: running, gone: running },
        history: { a: [entry('h', [picture('1')])], gone: [entry('g', [picture('2')])] },
      },
      new Set(['a', 'gone']),
    )
    const back = readRunMemory(ALICE, 'c1', new Set(['a']))
    expect(Object.keys(back.pending)).toEqual(['a'])
    expect(Object.keys(back.history)).toEqual(['a'])
  })

  test("one person's entries never load for another, or for no one", () => {
    writeRunMemory(ALICE, 'c1', { pending: { a: running }, history: {} }, new Set(['a']))
    expect(readRunMemory(BOB, 'c1', new Set(['a'])).pending).toEqual({})
    expect(readRunMemory(undefined, 'c1', new Set(['a'])).pending).toEqual({})
    expect(
      readRunMemory({ tenantId: 't2', principalId: 'alice' }, 'c1', new Set(['a']))
        .pending,
    ).toEqual({})
  })

  test('survives a full or blocked store and unreadable contents', () => {
    const real = window.localStorage.setItem.bind(window.localStorage)
    window.localStorage.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
    expect(() =>
      writeRunMemory(ALICE, 'c1', { pending: { a: running }, history: {} }, new Set(['a'])),
    ).not.toThrow()
    window.localStorage.setItem = real
    window.localStorage.setItem(
      'theorem:patch-runs:v1:t1:alice:c1',
      '{not json',
    )
    expect(readRunMemory(ALICE, 'c1', new Set(['a']))).toEqual({
      pending: {},
      history: {},
    })
  })
})

const PATCH: Patch = {
  id: 'c-mem',
  title: 'Memory',
  nodes: [
    { id: 'photo', op: 'input', params: { items: ['a red sunset'] } },
    { id: 'edit', op: 'demo.generate', params: { style: 'warm' } },
  ],
  wires: [
    {
      id: 'w1',
      from: { node: 'photo', port: 'out' },
      to: { node: 'edit', port: 'prompt' },
    },
  ],
}

describe('U3: the store remembers across a closed tab', () => {
  const stores: Array<PatchStore> = []
  afterEach(() => {
    for (const store of stores.splice(0)) store.getState().dispose()
  })
  const open = async (owner: typeof ALICE | null) => {
    useScopedCanvasViews.setState({ owner })
    const host = createLocalHost({ delayMs: 0 })
    host.seed(PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('c-mem')
    return store
  }

  test('a running run and a finished picture history come back in a new store', async () => {
    const first = await open(ALICE)
    first.getState().setPendingProgram('edit', running)
    await first.getState().adoptProgramRun('edit', 'run-1')
    first.getState().setPendingProgram('edit', { ...running, runId: 'run-2' })
    first.getState().dispose()

    const second = await open(ALICE)
    expect(second.getState().pendingPrograms.edit?.runId).toBe('run-2')
    expect(second.getState().outputHistory.edit).toHaveLength(1)
    expect(second.getState().outputHistory.edit?.[0]?.items[0]?.body.at).toBe('ref')
  })

  test('another person opening the same canvas sees none of it', async () => {
    const first = await open(ALICE)
    first.getState().setPendingProgram('edit', running)
    await first.getState().adoptProgramRun('edit', 'run-1')
    first.getState().dispose()
    const other = await open(BOB)
    expect(other.getState().pendingPrograms).toEqual({})
    expect(other.getState().outputHistory).toEqual({})
  })

  test('an owner that is only known after the canvas opened still gets its memory back, and nothing is lost meanwhile', async () => {
    const first = await open(ALICE)
    first.getState().setPendingProgram('edit', running)
    await first.getState().adoptProgramRun('edit', 'run-1')
    first.getState().setPendingProgram('edit', { ...running, runId: 'run-2' })
    first.getState().dispose()

    // The page is opened again: the canvas loads before the session says who is signed in.
    const second = await open(null)
    expect(second.getState().pendingPrograms).toEqual({})
    second.getState().setPendingProgram('edit', { ...running, runId: 'run-3' })
    useScopedCanvasViews.setState({ owner: ALICE })
    expect(second.getState().pendingPrograms.edit?.runId).toBe('run-3')
    expect(second.getState().outputHistory.edit).toHaveLength(1)
    // And from then on it is written for that owner.
    second.getState().setPendingProgram('edit', { ...running, runId: 'run-4' })
    second.getState().dispose()
    const third = await open(ALICE)
    expect(third.getState().pendingPrograms.edit?.runId).toBe('run-4')
  })

  test('X2: pictures kept before the tab closed are not offered to keep again', async () => {
    const first = await open(ALICE)
    first.getState().setPendingProgram('edit', { ...running, state: 'failed' })
    expect(first.getState().claimKept('edit', 'run-1')).toBe(true)
    expect(first.getState().claimKept('edit', 'run-1')).toBe(false)
    first.getState().dispose()

    const second = await open(ALICE)
    expect(second.getState().pendingPrograms.edit?.state).toBe('failed')
    expect(second.getState().claimKept('edit', 'run-1')).toBe(false)
  })

  test('X2: a restored failed run that was never kept can still be kept, once', async () => {
    const first = await open(ALICE)
    first.getState().setPendingProgram('edit', { ...running, state: 'failed' })
    first.getState().dispose()
    const second = await open(ALICE)
    expect(second.getState().claimKept('edit', 'run-1')).toBe(true)
    expect(second.getState().claimKept('edit', 'run-1')).toBe(false)
  })

  test('X3: nothing restored carries a continuation, so a restored run never starts the block after it', async () => {
    const first = await open(ALICE)
    first.getState().setPendingProgram('edit', {
      ...running,
      continuationTargetId: 'compare',
    })
    first.getState().dispose()
    const second = await open(ALICE)
    expect(second.getState().pendingPrograms.edit?.runId).toBe('run-1')
    expect(second.getState().pendingPrograms.edit?.continuationTargetId).toBeUndefined()
    // What this session pressed keeps its continuation.
    second.getState().setPendingProgram('edit', { ...running, continuationTargetId: 'compare' })
    expect(second.getState().pendingPrograms.edit?.continuationTargetId).toBe('compare')
  })

  test('with no signed-in owner nothing is written', async () => {
    const first = await open(null)
    first.getState().setPendingProgram('edit', running)
    expect(Object.keys(window.localStorage)).toEqual([])
  })
})
