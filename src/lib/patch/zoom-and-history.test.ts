import { afterEach, describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import { createPatchStore } from './store'
import type { PatchStore } from './store'
import type { Patch } from './types'
import { anyBlockVisible, computeFocusedViewport, zoomTierFor } from './zoom'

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

  test('DEFECT-02: computeFocusedViewport keeps expanded nodes inside 390x844, 1440x900, and 1728x1117 viewports at working zoom', () => {
    // 390x844 mobile viewport with tall expanded InvestigationFace (320x720) in an unconstrained wrapper (height 1800)
    const mobileTall = computeFocusedViewport({
      nodePos: { x: 420, y: 120 },
      nodeSize: { width: 320, height: 720 },
      paneRect: { left: 0, top: 48, width: 390, height: 1800 },
      viewportSize: { width: 390, height: 844 },
    })
    expect(mobileTall.zoom).toBeGreaterThanOrEqual(0.75)
    expect(zoomTierFor(mobileTall.zoom)).toBe('working')
    // Top of the node in screen coords must sit inside visible viewport (below top chrome, >= 48px and < 140px)
    const mobileScreenTop = 48 + (120 * mobileTall.zoom + mobileTall.y)
    expect(mobileScreenTop).toBeGreaterThanOrEqual(48)
    expect(mobileScreenTop).toBeLessThanOrEqual(140)
    // Node horizontally centered within 390px
    const mobileScreenLeft = 420 * mobileTall.zoom + mobileTall.x
    expect(mobileScreenLeft).toBeGreaterThanOrEqual(0)
    expect(mobileScreenLeft + 320 * mobileTall.zoom).toBeLessThanOrEqual(390)

    // 1440x900 desktop viewport with standard CompareFace (320x460): centered vertically & horizontally
    const desktop = computeFocusedViewport({
      nodePos: { x: 800, y: 300 },
      nodeSize: { width: 320, height: 460 },
      paneRect: { left: 260, top: 48, width: 1180, height: 852 },
      viewportSize: { width: 1440, height: 900 },
    })
    expect(desktop.zoom).toBe(1)
    const desktopTop = 48 + (300 * desktop.zoom + desktop.y)
    const desktopBottom = desktopTop + 460 * desktop.zoom
    expect(desktopTop).toBeGreaterThanOrEqual(48)
    expect(desktopBottom).toBeLessThanOrEqual(900)

    // 1728x1117 wide desktop viewport
    const wide = computeFocusedViewport({
      nodePos: { x: -200, y: 600 },
      nodeSize: { width: 320, height: 500 },
      paneRect: { left: 260, top: 48, width: 1468, height: 1069 },
      viewportSize: { width: 1728, height: 1117 },
    })
    expect(wide.zoom).toBe(1)
    const wideTop = 48 + (600 * wide.zoom + wide.y)
    expect(wideTop).toBeGreaterThanOrEqual(48)
    expect(wideTop + 500).toBeLessThanOrEqual(1117)
  })

  test('BUG-5: computeFocusedViewport clears wrapped 3-row SelectionToolbar on 390x844 for both CompareFace and InvestigationFace', () => {
    const paneRect = { left: 0, top: 0, width: 390, height: 844 }
    const viewportSize = { width: 390, height: 844 }

    // 320x320 CompareFace with topInset = 200 (wrapped SelectionToolbar)
    const compareVp = computeFocusedViewport({
      nodePos: { x: 640, y: 180 },
      nodeSize: { width: 320, height: 320 },
      paneRect,
      viewportSize,
      topInset: 200,
      bottomInset: 12,
    })
    expect(compareVp.zoom).toBeGreaterThanOrEqual(0.75)
    expect(zoomTierFor(compareVp.zoom)).toBe('working')
    const compareScreenY = 180 * compareVp.zoom + compareVp.y
    const compareScreenBottom = compareScreenY + 320 * compareVp.zoom
    expect(compareScreenY).toBeGreaterThanOrEqual(200)
    expect(compareScreenBottom).toBeLessThanOrEqual(832)

    // 320x520 InvestigationFace with topInset = 200 (and also 284 for 3-row toolbar down to y=272 + 12px)
    for (const topInset of [200, 284]) {
      const invVp = computeFocusedViewport({
        nodePos: { x: 420, y: 120 },
        nodeSize: { width: 320, height: 520 },
        paneRect,
        viewportSize,
        topInset,
        bottomInset: 12,
      })
      expect(invVp.zoom).toBeGreaterThanOrEqual(0.75)
      expect(zoomTierFor(invVp.zoom)).toBe('working')
      const invScreenY = 120 * invVp.zoom + invVp.y
      const invScreenBottom = invScreenY + 520 * invVp.zoom
      expect(invScreenY).toBeGreaterThanOrEqual(topInset)
      expect(invScreenBottom).toBeLessThanOrEqual(832)
    }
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
