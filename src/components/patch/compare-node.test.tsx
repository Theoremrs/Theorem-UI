import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Item, Patch } from '@/lib/patch/types'
import { CanvasActionsContext } from './canvas-actions'
import { CompareFace } from './compare-node'

const stores: Array<PatchStore> = []
afterEach(async () => {
  await cleanup()
  for (const store of stores.splice(0)) store.getState().dispose()
})

const img = (name: string): Item => ({
  kind: 'image/png',
  body: { at: 'ref', uri: `asset:sha256:${name}` },
  meta: {
    name: `${name}.png`,
    contentUrl: `/api/media/v1/assets/asset%3Asha256%3A${name}`,
  },
})

const COMPARE_PATCH: Patch = {
  id: 'p-cmp',
  nodes: [
    { id: 'a', op: 'input', label: 'Gemini', params: { items: [img('gemini')] } },
    { id: 'b', op: 'input', label: 'Qwen', params: { items: [img('qwen')] } },
    { id: 'cmp', op: 'compare', params: { selected: 0, view: 'slider' } },
  ],
  wires: [
    { id: 'w1', from: { node: 'a' }, to: { node: 'cmp', port: 'items' }, order: 0 },
    { id: 'w2', from: { node: 'b' }, to: { node: 'cmp', port: 'items' }, order: 1 },
  ],
}

describe('MG-P2-01: interactive CompareFace block', () => {
  test('supports Split slider wipe, Side by side, Toggle, winner selection, and Continue from selected', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(COMPARE_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-cmp')
    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')!
    const spec = store.getState().specFor('compare')!

    const continued: Array<string> = []
    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <CanvasActionsContext.Provider
          value={{
            addAfter: (id) => continued.push(id),
            keep: () => {},
            putResultAway: () => {},
            showResult: () => {},
            select: () => {},
            runAfter: () => {},
          }}
        >
          <CompareFace node={node} spec={spec} zoomTier="working" />
        </CanvasActionsContext.Provider>
      </PatchStoreContext.Provider>,
    )

    // Default Split view renders Shadcn Slider and both images
    expect(container.querySelector('[data-slot="slider"]')).not.toBeNull()
    expect(container.querySelectorAll('img')).toHaveLength(2)

    // Switch view to Side by side
    const sbsBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Side by side'),
    )!
    await click(sbsBtn)
    await store.getState().settled()
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')?.params
        ?.view,
    ).toBe('side_by_side')

    // Select 2nd output (Qwen, index 1)
    const pickB = [...container.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label')?.includes('Select Qwen'),
    )!
    await click(pickB)
    await store.getState().settled()
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')?.params
        ?.selected,
    ).toBe(1)

    // Continue from selected calls addAfter('cmp')
    const contBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Continue from selected'),
    )!
    await click(contBtn)
    expect(continued).toEqual(['cmp'])
  })

  const mountCompare = async (patch: Patch, selected: number) => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(patch)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load(patch.id)
    if (selected > 0)
      store.getState().edit([
        { edit: 'set_param', node_id: 'cmp', name: 'selected', value: selected },
      ])
    await store.getState().settled()
    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')!
    const spec = store.getState().specFor('compare')!
    const view = await render(
      <PatchStoreContext.Provider value={store}>
        <CompareFace node={node} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )
    return { store, ...view }
  }

  const BATCH_PATCH: Patch = {
    id: 'p-batch-cmp',
    nodes: [
      {
        id: 'batch',
        op: 'input',
        label: 'Batch',
        params: { items: [img('one'), img('two'), img('three')] },
      },
      { id: 'snap', op: 'input', label: 'Snapshot', params: { items: [img('snap')] } },
      { id: 'cmp', op: 'compare', params: { selected: 0, view: 'slider' } },
    ],
    wires: [
      // Wired the way the engine now takes them: one port, in wire order.
      { id: 'w2', from: { node: 'snap' }, to: { node: 'cmp', port: 'items' }, order: 1 },
      { id: 'w1', from: { node: 'batch' }, to: { node: 'cmp', port: 'items' }, order: 0 },
    ],
  }

  test('candidates are every picture in wire order, whatever port or role the wires carry', async () => {
    const { container } = await mountCompare(BATCH_PATCH, 0)
    const picks = [...container.querySelectorAll('button[aria-pressed]')].map(
      (b) => b.getAttribute('aria-label'),
    )
    expect(picks).toEqual([
      'Select Batch #1',
      'Select Batch #2',
      'Select Batch #3',
      'Select Snapshot',
    ])
  })

  test('picking the 3rd picture of a batch passes index 2 on', async () => {
    const { container, store } = await mountCompare(BATCH_PATCH, 0)
    await click(container.querySelector('button[aria-label="Select Batch #3"]')!)
    await store.getState().settled()
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')?.params
        ?.selected,
    ).toBe(2)
  })

  test('Split compares the selected picture against another, not always #1 against #2', async () => {
    const { container } = await mountCompare(BATCH_PATCH, 2)
    const shown = () =>
      [...container.querySelectorAll('img')].map((el) => el.getAttribute('alt'))
    expect(shown()).toContain('Batch #3')
    expect(shown()).not.toContain('Batch #2')
    // The existing switch control walks through the pictures to compare it with.
    const next = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Compare with'),
    )!
    await click(next)
    expect(shown()).toContain('Batch #3')
    expect(shown()).toContain('Batch #2')
  })

  test('SD-04 / AT-08: spatial compare locks camera/pose/lighting/time and toggles Geometry, Predictions, Source Overlay, Atlas Interpretation & Depth Residual', async () => {
    const spatialPatch: Patch = {
      id: 'p-cmp-spatial',
      nodes: [
        {
          id: 'a',
          op: 'input',
          label: 'Branch A (20 mm)',
          params: {
            items: [
              {
                kind: 'spatial/viewset',
                body: { at: 'inline', value: { branch: 'A' } },
                meta: {
                  spatial: true,
                  camera: {
                    yawDeg: 0,
                    pitchDeg: 90,
                    projection: 'perspective',
                    fovDeg: 35,
                    poseLabel: '+120 mm baseline',
                    lightingLabel: 'Neutral workshop',
                    timeLabel: 'rev 4',
                  },
                  depthResidual: {
                    total: 100,
                    valid: 100,
                    shifted: 20,
                    shift_mm: 30,
                  },
                },
              },
            ],
          },
        },
        {
          id: 'b',
          op: 'input',
          label: 'Branch B (60 mm)',
          params: {
            items: [
              {
                kind: 'spatial/viewset',
                body: { at: 'inline', value: { branch: 'B' } },
                meta: { spatial: true },
              },
            ],
          },
        },
        { id: 'cmp', op: 'compare', params: { selected: 0, view: 'side_by_side' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'a' }, to: { node: 'cmp', port: 'items' }, order: 0 },
        { id: 'w2', from: { node: 'b' }, to: { node: 'cmp', port: 'items' }, order: 1 },
      ],
    }

    const host = createLocalHost({ delayMs: 0 })
    host.seed(spatialPatch)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-cmp-spatial')
    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')!
    const spec = store.getState().specFor('compare')!

    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <CompareFace node={node} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )

    expect(container.querySelector('[data-slot="spatial-compare-controls"]')).not.toBeNull()
    expect(container.textContent).toContain('Locked A/B camera, pose, lighting & time')
    expect(container.textContent).toContain('Geometry')
    expect(container.textContent).toContain('Predictions')
    expect(container.textContent).toContain('Source Overlay')
    expect(container.textContent).toContain('Atlas Interpretation')
    expect(container.textContent).toContain('Depth Residual')

    // AT-08 drift verdict: 20/100 pixels shifted 30 mm -> p95 = 30 mm -> drift
    const residualEl = container.querySelector('[data-slot="depth-residual-summary"]')
    expect(residualEl?.getAttribute('data-status')).toBe('drift')
    expect(container.textContent).toContain('100.0%')
    expect(container.textContent).toContain('30.00 mm')

    // Toggling Depth Residual hides the residual panel cleanly
    const residualToggle = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.trim() === 'Depth Residual',
    )!
    expect(residualToggle.className).toContain('min-h-9')
    await click(residualToggle)
    expect(container.querySelector('[data-slot="depth-residual-summary"]')).toBeNull()
  })

  test('DEFECT-01 & DEFECT-03: CompareFace distant/overview opens via Focus button and switches to side_by_side even with 1 candidate', async () => {
    const singlePatch: Patch = {
      id: 'p-cmp-one',
      nodes: [
        { id: 'a', op: 'input', label: 'Gemini', params: { items: [img('gemini')] } },
        { id: 'cmp', op: 'compare', params: { selected: 0, view: 'slider' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'a' }, to: { node: 'cmp', port: 'items' }, order: 0 },
      ],
    }
    const host = createLocalHost({ delayMs: 0 })
    host.seed(singlePatch)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-cmp-one')
    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')!
    const spec = store.getState().specFor('compare')!

    const focused: Array<string> = []
    const actions = {
      addAfter: () => {},
      keep: () => {},
      putResultAway: () => {},
      showResult: () => {},
      select: () => {},
      runAfter: () => {},
      focusNode: (id: string) => focused.push(id),
    }

    const distant = await render(
      <PatchStoreContext.Provider value={store}>
        <CanvasActionsContext.Provider value={actions}>
          <CompareFace node={node} spec={spec} zoomTier="distant" />
        </CanvasActionsContext.Provider>
      </PatchStoreContext.Provider>,
    )
    const openBtn = distant.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Focus block"]',
    )
    expect(openBtn).not.toBeNull()
    expect(openBtn!.className).toContain('min-h-9')
    await click(openBtn!)
    await store.getState().settled()
    expect(focused).toEqual(['cmp'])

    await cleanup()
    const working = await render(
      <PatchStoreContext.Provider value={store}>
        <CanvasActionsContext.Provider value={actions}>
          <CompareFace node={node} spec={spec} zoomTier="working" />
        </CanvasActionsContext.Provider>
      </PatchStoreContext.Provider>,
    )
    const face = working.container.querySelector('[data-slot="compare-face"]')!
    expect(face.className).toContain('max-w-[min(20rem,calc(100vw-2.5rem))]')

    const sbsRadio = [...working.container.querySelectorAll('[role="radio"]')].find((b) =>
      b.textContent.includes('Side by side'),
    ) as HTMLElement
    await click(sbsRadio)
    await store.getState().settled()
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')?.params?.view,
    ).toBe('side_by_side')
  })
})
