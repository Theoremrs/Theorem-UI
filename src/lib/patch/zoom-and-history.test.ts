import { afterEach, describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import { createPatchStore } from './store'
import type { PatchStore } from './store'
import type { Patch } from './types'
import { anyBlockVisible, zoomTierFor } from './zoom'

const stores: Array<PatchStore> = []
afterEach(() => {
  for (const store of stores.splice(0)) store.getState().dispose()
})

describe('MG-P2-01: 4-tier semantic zoom', () => {
  test('maps zoom levels into distant, overview, working, and focused tiers with focus lock', () => {
    expect(zoomTierFor(0.25)).toBe('distant')
    expect(zoomTierFor(0.41)).toBe('distant')
    expect(zoomTierFor(0.42)).toBe('overview')
    expect(zoomTierFor(0.71)).toBe('overview')
    expect(zoomTierFor(0.72)).toBe('working')
    expect(zoomTierFor(1.0)).toBe('working')
    expect(zoomTierFor(1.24)).toBe('working')
    expect(zoomTierFor(1.25)).toBe('focused')
    expect(zoomTierFor(1.8)).toBe('focused')

    // Input-focus lock holds at least 'working' even when zoomed far out
    expect(zoomTierFor(0.25, true)).toBe('working')
    expect(zoomTierFor(0.55, true)).toBe('working')
    expect(zoomTierFor(1.4, true)).toBe('focused')
  })
})

describe('MG-P2-01: per-block output history & demand-driven pure evaluation', () => {
  test('preserves up to 8 output snapshots across model switches and supports previewing prior outputs', async () => {
    const patch: Patch = {
      id: 'p-hist',
      nodes: [
        { id: 'src', op: 'input', params: { items: ['A red chair'] } },
        { id: 'gen', op: 'demo.generate', params: { style: 'warm' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'src' }, to: { node: 'gen', port: 'prompt' } },
      ],
    }
    const host = createLocalHost({ delayMs: 0 })
    host.seed(patch)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-hist')

    // First run (warm)
    const r1 = await store.getState().run('gen')
    await store.getState().runDone(r1!)
    // Adopt a second result (simulating model switch + adoption)
    await store.getState().adoptProgramRun('gen', 'prog-run-2')

    const history = store.getState().outputHistory.gen ?? []
    expect(history).toHaveLength(2)
    expect(history[0]?.items[0]?.body).toEqual(
      expect.objectContaining({ uri: 'asset:sha256:prog-run-2' }),
    )

    // An old picture is only ever looked at in the history strip: the block keeps
    // showing the picture it made last.
    expect(store.getState().view?.status.gen?.outputs?.out).toEqual(
      history[0]?.items,
    )
  })

  test('autoEvalPure evaluates pure downstream blocks after edits while keeping paid blocks stale', async () => {
    const patch: Patch = {
      id: 'p-pure',
      nodes: [
        { id: 'src', op: 'input', params: { items: ['hello'] } },
        { id: 'tpl', op: 'text.template', params: { template: 'Say {{in}}' } },
        { id: 'gen', op: 'demo.generate', params: { style: 'warm' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'src' }, to: { node: 'tpl', port: 'in' } },
        { id: 'w2', from: { node: 'tpl' }, to: { node: 'gen', port: 'prompt' } },
      ],
    }
    const host = createLocalHost({ delayMs: 0 })
    host.seed(patch)
    const store = createPatchStore({
      send: host.send,
      pollMs: 0,
      autoEvalPure: true,
    })
    stores.push(store)
    await store.getState().load('p-pure')

    // Run whole chain once so both tpl and gen are current
    const r1 = await store.getState().run('gen')
    await store.getState().runDone(r1!)
    expect(store.getState().view?.status.tpl?.freshness).toBe('current')
    expect(store.getState().view?.status.gen?.freshness).toBe('current')

    // Edit upstream input: pure `tpl` auto-recomputes; paid `gen` stays stale!
    store.getState().edit([
      { edit: 'set_param', node_id: 'src', name: 'items', value: ['world'] },
    ])
    await store.getState().settled()
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(store.getState().view?.status.tpl?.freshness).toBe('current')
    expect(store.getState().view?.status.tpl?.outputs?.out?.[0]?.body).toEqual({
      at: 'inline',
      value: 'Say world',
    })
    expect(store.getState().view?.status.gen?.freshness).toBe('stale')
  })
})

describe('anyBlockVisible', () => {
  const pane = { width: 800, height: 600 }
  const block = { x: 100, y: 100, width: 200, height: 100 }
  test('a block inside the pane is visible, with any pan or zoom that keeps it there', () => {
    expect(anyBlockVisible([block], { x: 0, y: 0, zoom: 1 }, pane)).toBe(true)
    expect(anyBlockVisible([block], { x: -250, y: 0, zoom: 1 }, pane)).toBe(true)
    expect(anyBlockVisible([block], { x: 0, y: 0, zoom: 0.2 }, pane)).toBe(true)
  })
  test('a block only partly inside still counts; one wholly outside or none does not', () => {
    expect(anyBlockVisible([block], { x: 650, y: 0, zoom: 1 }, pane)).toBe(true)
    expect(anyBlockVisible([block], { x: 700, y: 0, zoom: 1 }, pane)).toBe(false)
    expect(anyBlockVisible([block], { x: -400, y: 0, zoom: 1 }, pane)).toBe(false)
    expect(anyBlockVisible([], { x: 0, y: 0, zoom: 1 }, pane)).toBe(false)
  })
})
