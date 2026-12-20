// The Automerge layouts block state is kept in: an App's page-root
// `appState` map, and a workspace's flat entries. The App case also pins the
// wire rule the page's admission enforces: state is JSON, so strings are
// scalar `ImmutableString`s, never Automerge 3's collaborative Text.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { appStateCodec, workspaceStateCodec } from './state-codec'

describe("an App's state codec", () => {
  test('writes the page appState map as JSON scalars and reads it back', () => {
    let page = A.change(A.init<Record<string, unknown>>(), (draft) => {
      draft.appState = {}
    })
    page = appStateCodec.set(page, 'rows', 'firefox', {
      privacy: 'Edited',
      tags: ['a', 'b'],
      n: 3,
    })

    const raw = JSON.parse(JSON.stringify(A.toJS(page))) as {
      appState: Record<string, Record<string, unknown>>
    }
    expect(raw.appState.rows).toEqual({
      firefox: { privacy: 'Edited', tags: ['a', 'b'], n: 3 },
    })

    // A plain string would be a `makeText` op, which the page's app-state
    // admission refuses; every string must be a scalar set.
    const [head] = A.getHeads(page)
    const ops = A.inspectChange(page, head!)?.ops ?? []
    expect(ops.some((op) => op.action === 'makeText')).toBe(false)

    const reopened = A.load<Record<string, unknown>>(A.save(page))
    expect(appStateCodec.read(reopened, 'rows')).toEqual({
      firefox: { privacy: 'Edited', tags: ['a', 'b'], n: 3 },
    })
  })

  test('keeps a value Loro stored as null', () => {
    let page = A.change(A.init<Record<string, unknown>>(), (draft) => {
      draft.appState = {}
    })
    page = appStateCodec.set(page, 'rows', 'firefox', undefined)
    expect(appStateCodec.read(page, 'rows')).toEqual({ firefox: null })
  })

  test('deletes a key from its collection', () => {
    let page = A.change(A.init<Record<string, unknown>>(), (draft) => {
      draft.appState = {}
    })
    page = appStateCodec.set(page, 'rows', 'firefox', { privacy: 'Edited' })
    page = appStateCodec.delete(page, 'rows', 'firefox')
    expect(appStateCodec.read(page, 'rows')).toEqual({})
  })

  test('merges concurrent first writes to the same appState collection and never recreates root appState on a theorem.page', () => {
    const founded = A.change(A.init<Record<string, unknown>>(), (draft) => {
      draft.appState = {}
    })
    const peerA = appStateCodec.set(A.clone(founded), 'habits', 'mon', {
      done: true,
    })
    const peerB = appStateCodec.set(A.clone(founded), 'habits', 'tue', {
      done: false,
    })
    let merged = A.merge(A.clone(peerA), peerB)
    expect(appStateCodec.read(merged, 'habits')).toEqual({
      mon: { done: true },
      tue: { done: false },
    })

    // A subsequent write resolves the collection conflict cleanly so a later delete sticks.
    merged = appStateCodec.set(merged, 'habits', 'wed', { done: true })
    merged = appStateCodec.delete(merged, 'habits', 'mon')
    expect(appStateCodec.read(merged, 'habits')).toEqual({
      tue: { done: false },
      wed: { done: true },
    })

    // An existing theorem.page without appState must not write root appState (`protected_root_key`).
    const barePage = A.change(A.init<Record<string, unknown>>(), (draft) => {
      draft.format = new A.ImmutableString('theorem.page')
    })
    const untouched = appStateCodec.set(barePage, 'rows', 'k', 1)
    expect(A.toJS(untouched).appState).toBeUndefined()
  })
})

describe('the workspace state codec', () => {
  test('merges first writes to one collection from two replicas', () => {
    const base = A.init()
    const first = workspaceStateCodec.set(
      A.clone(base),
      'habits',
      '2026-10-21',
      {
        read: true,
      },
    )
    const second = workspaceStateCodec.set(
      A.clone(base),
      'habits',
      '2026-10-22',
      { read: false },
    )
    const merged = A.merge(A.clone(first), second)
    expect(workspaceStateCodec.read(merged, 'habits')).toEqual({
      '2026-10-21': { read: true },
      '2026-10-22': { read: false },
    })
  })
})
