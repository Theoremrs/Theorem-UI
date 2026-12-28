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

  test('W2: a label that hides characters is shown with them spelled out', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed({
      ...COMPARE_PATCH,
      nodes: COMPARE_PATCH.nodes.map((node) =>
        node.id === 'a' ? { ...node, label: 'Gemini\u202Efinal' } : node,
      ),
    })
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-cmp')
    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'cmp')!
    const spec = store.getState().specFor('compare')!
    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <CompareFace node={node} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )
    expect(container.textContent).toContain('Gemini⟨U+202E⟩final')
    expect(container.textContent).not.toContain('\u202E')
  })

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
})
