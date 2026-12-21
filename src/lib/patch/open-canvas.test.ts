import { afterEach, describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import {
  announceCanvas,
  announceSelection,
  openCanvasSaved,
  openCanvasSnapshot,
  refreshOpenCanvas,
  useOpenCanvas,
} from './open-canvas'
import { createPatchStore } from './store'
import type { Patch, PatchRequest, PatchResponse } from './types'

const SEED: Patch = {
  id: 'p1',
  title: '  ',
  nodes: [
    { id: 'idea', op: 'input', label: 'Idea' },
    { id: 'line', op: 'text.template' },
  ],
  wires: [],
}

afterEach(() => {
  useOpenCanvas.setState({ store: undefined, selected: [] })
})

async function open(
  wrap: (send: ReturnType<typeof createLocalHost>['send']) => typeof send = (
    send,
  ) => send,
) {
  const host = createLocalHost({ delayMs: 0 })
  host.seed(SEED)
  host.seed({ ...SEED, id: 'p2', title: 'Other' })
  const store = createPatchStore({ send: wrap(host.send), pollMs: 0 })
  await store.getState().load('p1')
  return { host, store }
}

describe('the open canvas', () => {
  test('is known while it is open, and its closing does not close a newer one', async () => {
    expect(openCanvasSnapshot()).toBeUndefined()
    const { store } = await open()
    const closed = announceCanvas(store)
    expect(openCanvasSnapshot()).toEqual({
      canvasId: 'p1',
      title: 'Untitled canvas',
      selectedNodeIds: [],
    })

    const { store: newer } = await open()
    await newer.getState().load('p2')
    announceCanvas(newer)
    // The first surface's cleanup runs after the second one opened.
    closed()
    expect(openCanvasSnapshot()?.canvasId).toBe('p2')
    // A selection reported by the canvas that closed is not the open one's.
    announceSelection(store, ['idea'])
    expect(openCanvasSnapshot()?.selectedNodeIds).toEqual([])
    announceSelection(newer, ['idea'])
    expect(openCanvasSnapshot()?.selectedNodeIds).toEqual(['idea'])
  })

  test('a message waits for the canvas to be saved, and not for ever', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const { host, store } = await open((send) => async (request: PatchRequest): Promise<PatchResponse> => {
      if (request.action === 'edit') await gate
      return send(request)
    })
    announceCanvas(store)
    store.getState().edit([{ edit: 'set_title', title: 'Poster' }])
    const saved = (id: string) =>
      host.requests.filter((request) => request.action === 'edit' && request.patch_id === id).length

    let waited = false
    const waiting = openCanvasSaved().then(() => (waited = true))
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(waited).toBe(false)
    expect(saved('p1')).toBe(0)
    release()
    await waiting
    expect(saved('p1')).toBe(1)
    expect(store.getState().confirmed?.patch.title).toBe('Poster')

    // A save that never answers holds the message for the wait it was given, no longer.
    const stuck = createPatchStore({ send: () => new Promise<PatchResponse>(() => {}) })
    stuck.setState({ view: store.getState().view, confirmed: store.getState().confirmed, patchId: 'p1' })
    announceCanvas(stuck)
    stuck.getState().edit([{ edit: 'set_title', title: 'Never saved' }])
    await openCanvasSaved(10)
    stuck.getState().dispose()
  })

  test('is brought up to date only when it is still the canvas that was changed', async () => {
    const { host, store } = await open()
    announceCanvas(store)
    const reads = () => host.requests.filter((request) => request.action === 'get').length
    const before = reads()
    await refreshOpenCanvas('p2')
    expect(reads()).toBe(before)
    await refreshOpenCanvas('p1')
    expect(reads()).toBe(before + 1)
  })
})
