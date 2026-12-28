import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext, usePatch } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Item, OperatorSpec, Patch } from '@/lib/patch/types'
import {
  ImageRoleEditor,
  IncomingRoleSummary,
  resolveConnectedImages,
} from './image-role-editor'
import { BlockInspector } from './block-inspector'

const stores: Array<PatchStore> = []

afterEach(async () => {
  await cleanup()
  for (const store of stores.splice(0)) store.getState().dispose()
})

const photo = (name: string): Item => ({
  kind: 'image/png',
  body: { at: 'ref', uri: `asset:sha256:${name}` },
  meta: {
    name: `${name}.png`,
    contentUrl: `/api/media/v1/assets/asset%3Asha256%3A${name}`,
  },
})

const EDIT_IMAGE_SPEC: OperatorSpec = {
  id: 'edit.image',
  title: 'Edit image',
  version: '1',
  effect: 'generates',
  hints: { model_capability: 'image_edit' },
  inputs: [
    {
      name: 'image',
      title: 'Original',
      kinds: ['image/*'],
      required: true,
      many: false,
      role: 'source',
    },
    {
      name: 'prompt',
      title: 'Instruction',
      kinds: ['text/*'],
      required: false,
      many: false,
      role: 'prompt',
    },
    {
      name: 'references',
      title: 'References',
      kinds: ['image/*'],
      required: false,
      many: true,
      role: 'reference',
    },
  ],
  outputs: [{ name: 'out', kinds: ['image/*'], required: false, many: true }],
  params: {
    type: 'object',
    properties: {
      prompt: { type: 'string', format: 'multiline', title: 'Instruction' },
      mode: {
        type: 'string',
        enum: ['combined', 'batch'],
        default: 'combined',
      },
    },
  },
}

const THREE_PHOTO_PATCH: Patch = {
  id: 'p-photos',
  title: '3 photos',
  nodes: [
    { id: 'n1', op: 'input', label: 'Chair', params: { items: [photo('chair')] } },
    { id: 'n2', op: 'input', label: 'Fabric', params: { items: [photo('fabric')] } },
    { id: 'n3', op: 'input', label: 'Room', params: { items: [photo('room')] } },
    {
      id: 'ed',
      op: 'edit.image',
      params: { prompt: 'Reupholster chair in room', mode: 'combined' },
    },
  ],
  wires: [
    { id: 'w1', from: { node: 'n1' }, to: { node: 'ed' }, order: 0 },
    { id: 'w2', from: { node: 'n2' }, to: { node: 'ed' }, order: 1 },
    { id: 'w3', from: { node: 'n3' }, to: { node: 'ed' }, order: 2 },
  ],
}

function LiveImageRoleEditor({
  nodeId,
  spec,
}: {
  nodeId: string
  spec: OperatorSpec
}) {
  const node = usePatch((state) =>
    state.view?.patch.nodes.find((candidate) => candidate.id === nodeId),
  )
  return node ? <ImageRoleEditor node={node} spec={spec} /> : null
}

const GENERATE_SPEC: OperatorSpec = {
  id: 'generate.image',
  title: 'Make an image',
  version: '1',
  effect: 'generates',
  inputs: [],
  outputs: [{ name: 'out', kinds: ['image/*'], required: false, many: true }],
  params: { type: 'object', properties: {} },
}

async function mountEditor(patch: Patch = THREE_PHOTO_PATCH) {
  const host = createLocalHost({
    delayMs: 0,
    operators: [
      { spec: EDIT_IMAGE_SPEC, run: () => ({ out: [photo('out')] }) },
      { spec: GENERATE_SPEC, run: () => ({ out: [photo('made')] }) },
    ],
  })
  host.seed(patch)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load(patch.id)
  const view = await render(
    <PatchStoreContext.Provider value={store}>
      <LiveImageRoleEditor nodeId="ed" spec={EDIT_IMAGE_SPEC} />
    </PatchStoreContext.Provider>,
  )
  return { host, store, ...view }
}

describe('MG-P1-02: ImageRoleEditor', () => {
  test('renders Original and References thumbnails, promotes via image_order without disconnecting, excludes & restores per asset, and toggles combined vs batch mode', async () => {
    const { container, store } = await mountEditor()

    // Shows real image thumbnails for all 3 connected inputs
    const imgs = [...container.querySelectorAll('img')]
    expect(imgs).toHaveLength(3)
    expect(imgs[0]?.getAttribute('src')).toContain('chair')
    expect(imgs[1]?.getAttribute('src')).toContain('fabric')
    expect(imgs[2]?.getAttribute('src')).toContain('room')

    expect(container.textContent).toContain('Original')
    expect(container.textContent).toContain('References')

    // Promote 2nd image (Fabric) to Original via 1-click Make original button
    const promoteFabric = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Make Fabric the original"]',
    )
    expect(promoteFabric).not.toBeNull()
    await click(promoteFabric!)
    await store.getState().settled()

    // Wires remain untouched; image_order records per-asset order with Fabric first
    expect(store.getState().view!.patch.wires).toHaveLength(3)
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'ed')?.params
        ?.image_order,
    ).toEqual([
      'asset:sha256:fabric',
      'asset:sha256:chair',
      'asset:sha256:room',
    ])

    // Mode segmented control appears when 2+ images are connected
    expect(container.textContent).toContain('Combine together')
    expect(container.textContent).toContain('Edit independently')
    const batchBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Edit independently'),
    )
    expect(batchBtn).toBeDefined()
    await click(batchBtn!)
    await store.getState().settled()
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'ed')?.params
        ?.mode,
    ).toBe('batch')

    // Remove 3rd image excludes only Room without disconnecting w3, and offers Restore
    const removeRoom = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Room"]',
    )
    expect(removeRoom).not.toBeNull()
    await click(removeRoom!)
    await store.getState().settled()
    expect(store.getState().view!.patch.wires).toHaveLength(3)
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'ed')?.params
        ?.excluded_images,
    ).toEqual(['asset:sha256:room'])
    expect(container.textContent).toContain('Excluded (1)')

    const restoreRoom = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Restore Room"]',
    )
    expect(restoreRoom).not.toBeNull()
    await click(restoreRoom!)
    await store.getState().settled()
    expect(
      store.getState().view!.patch.nodes.find((n) => n.id === 'ed')?.params
        ?.excluded_images,
    ).toEqual([])
    expect(container.querySelectorAll('[data-slot="image-role-item"]')).toHaveLength(3)
  })

  test('W2: a block name that hides characters is shown with them spelled out, where the original is chosen', async () => {
    const { container } = await mountEditor({
      ...THREE_PHOTO_PATCH,
      nodes: THREE_PHOTO_PATCH.nodes.map((node) =>
        node.id === 'n1' ? { ...node, label: 'Chair\u202Efabric' } : node,
      ),
    })
    expect(container.textContent).toContain('Chair⟨U+202E⟩fabric')
    expect(container.textContent).not.toContain('\u202E')
  })

  test('stacked inputs [A] + [B, C] (2 wires, 3 images): exposes all 3 assets, promotes 2nd stacked photo C, excludes/restores without touching wires or sibling items', async () => {
    const stackedPatch: Patch = {
      id: 'p-stacked',
      title: 'Stacked 1 + 2',
      nodes: [
        {
          id: 'in1',
          op: 'input',
          label: 'Main outdoor photo',
          params: { items: [photo('photoA')] },
        },
        {
          id: 'in2',
          op: 'input',
          label: 'Monochrome guides',
          params: { items: [photo('guide1'), photo('guide2')] },
        },
        {
          id: 'ed',
          op: 'edit.image',
          params: { prompt: 'Continue', mode: 'combined' },
        },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        { id: 'w2', from: { node: 'in2' }, to: { node: 'ed' }, order: 1 },
      ],
    }

    const { container, store } = await mountEditor(stackedPatch)

    // All 3 images are visible despite only 2 wires
    const cards = [...container.querySelectorAll('[data-slot="image-role-item"]')]
    expect(cards).toHaveLength(3)
    expect(container.textContent).toContain('3 images')
    expect(container.textContent).toContain('Main outdoor photo')
    expect(container.textContent).toContain('guide1.png')
    expect(container.textContent).toContain('guide2.png')
    expect(container.textContent).toContain('Monochrome guides (1/2)')
    expect(container.textContent).toContain('Monochrome guides (2/2)')

    // Promote the 2nd photo inside [B, C] (guide2.png) to Original
    const promoteGuide2 = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Make guide2.png the original"]',
    )
    expect(promoteGuide2).not.toBeNull()
    await click(promoteGuide2!)
    await store.getState().settled()

    const patchAfterPromote = store.getState().view!.patch
    // Both wires & upstream stacked items remain 100% intact
    expect(patchAfterPromote.wires).toHaveLength(2)
    expect(
      (patchAfterPromote.nodes.find((n) => n.id === 'in2')?.params?.items as Array<Item>),
    ).toHaveLength(2)
    expect(
      patchAfterPromote.nodes.find((n) => n.id === 'ed')?.params?.image_order,
    ).toEqual([
      'asset:sha256:guide2',
      'asset:sha256:photoA',
      'asset:sha256:guide1',
    ])
    const originalCard = container.querySelector(
      '[data-slot="image-role-item"][data-role="source"]',
    )
    expect(originalCard?.textContent).toContain('guide2.png')

    // Exclude guide1.png without disconnecting w2 or dropping guide2.png
    const removeGuide1 = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove guide1.png"]',
    )
    expect(removeGuide1).not.toBeNull()
    await click(removeGuide1!)
    await store.getState().settled()

    expect(store.getState().view!.patch.wires).toHaveLength(2)
    expect(container.querySelectorAll('[data-slot="image-role-item"]')).toHaveLength(2)
    expect(container.textContent).toContain('2 images')
    expect(container.textContent).toContain('Excluded (1)')

    // Also exclude Main outdoor photo to verify Restore all
    const removeA = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Main outdoor photo"]',
    )
    await click(removeA!)
    await store.getState().settled()
    expect(container.textContent).toContain('Excluded (2)')
    const restoreAll = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Restore all'),
    )
    expect(restoreAll).toBeDefined()
    await click(restoreAll!)
    await store.getState().settled()
    expect(container.querySelectorAll('[data-slot="image-role-item"]')).toHaveLength(3)
    expect(container.textContent).toContain('3 images')
  })

  test('resolveConnectedImages matches explicit-source displacement and preserves pending upstream generators', () => {
    const genSpec: OperatorSpec = {
      id: 'generate.image',
      title: 'Make an image',
      version: '1',
      effect: 'generates',
      inputs: [],
      outputs: [{ name: 'out', kinds: ['image/*'], required: false, many: true }],
      params: { type: 'object', properties: {} },
    }
    const patch: Patch = {
      id: 'p-disp',
      nodes: [
        { id: 'a', op: 'input', label: 'A', params: { items: [photo('A')] } },
        {
          id: 'bc',
          op: 'input',
          label: 'BC',
          params: { items: [photo('B'), photo('C')] },
        },
        { id: 'gen', op: 'generate.image', label: 'Upstream Gen' },
        { id: 'ed', op: 'edit.image', params: {} },
      ],
      wires: [
        { id: 'w1', from: { node: 'a' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'bc' },
          to: { node: 'ed' },
          role: 'source',
          order: 1,
        },
        { id: 'w3', from: { node: 'gen' }, to: { node: 'ed' }, order: 2 },
      ],
    }
    const resolved = resolveConnectedImages({
      patch,
      status: undefined,
      node: patch.nodes.find((n) => n.id === 'ed')!,
      spec: EDIT_IMAGE_SPEC,
      specFor: (op) => (op === 'generate.image' ? genSpec : EDIT_IMAGE_SPEC),
    })
    // B displaces auto-placed A, C spills to references, pending gen follows
    expect(resolved.active.map((e) => e.key)).toEqual([
      'asset:sha256:B',
      'asset:sha256:A',
      'asset:sha256:C',
      'pending:w3',
    ])
    expect(resolved.active[0]?.isOriginal).toBe(true)
    expect(resolved.active[3]?.isPending).toBe(true)
    expect(resolved.distinctActiveAssetCount).toBe(4)
  })

  test('resolveConnectedImages splices displaced auto source at sourceAutoRefPos ([A, D] + explicit [B, C] -> B, [A, D, C]) and respects explicit non-source to.port', () => {
    const patchSplice: Patch = {
      id: 'p-splice',
      nodes: [
        {
          id: 'ad',
          op: 'input',
          label: 'AD',
          params: { items: [photo('A'), photo('D')] },
        },
        {
          id: 'bc',
          op: 'input',
          label: 'BC',
          params: { items: [photo('B'), photo('C')] },
        },
        { id: 'ed', op: 'edit.image', params: {} },
      ],
      wires: [
        { id: 'w1', from: { node: 'ad' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'bc' },
          to: { node: 'ed', port: 'image' },
          order: 1,
        },
      ],
    }
    const spliced = resolveConnectedImages({
      patch: patchSplice,
      status: undefined,
      node: patchSplice.nodes.find((n) => n.id === 'ed')!,
      spec: EDIT_IMAGE_SPEC,
      specFor: () => EDIT_IMAGE_SPEC,
    })
    expect(spliced.active.map((e) => e.key)).toEqual([
      'asset:sha256:B',
      'asset:sha256:A',
      'asset:sha256:D',
      'asset:sha256:C',
    ])
    expect(spliced.active[0]?.isOriginal).toBe(true)

    const patchExplicitRef: Patch = {
      id: 'p-explicit-ref-role',
      nodes: [
        { id: 'a', op: 'input', label: 'A', params: { items: [photo('A')] } },
        { id: 'b', op: 'input', label: 'B', params: { items: [photo('B')] } },
        { id: 'ed', op: 'edit.image', params: {} },
      ],
      wires: [
        { id: 'w1', from: { node: 'a' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'b' },
          to: { node: 'ed', port: 'references' },
          role: 'source',
          order: 1,
        },
      ],
    }
    const nonDisplaced = resolveConnectedImages({
      patch: patchExplicitRef,
      status: undefined,
      node: patchExplicitRef.nodes.find((n) => n.id === 'ed')!,
      spec: EDIT_IMAGE_SPEC,
      specFor: () => EDIT_IMAGE_SPEC,
    })
    expect(nonDisplaced.active.map((e) => e.key)).toEqual([
      'asset:sha256:A',
      'asset:sha256:B',
    ])
    expect(nonDisplaced.active[0]?.isOriginal).toBe(true)
  })

  test('IncomingRoleSummary displays inferred creative roles for non-image wires', async () => {
    const patchWithPrompt: Patch = {
      ...THREE_PHOTO_PATCH,
      nodes: [
        ...THREE_PHOTO_PATCH.nodes,
        { id: 'txt', op: 'input', label: 'Brief', params: { items: ['Warm sunlight'] } },
      ],
      wires: [
        ...THREE_PHOTO_PATCH.wires,
        { id: 'w4', from: { node: 'txt' }, to: { node: 'ed' }, order: 3 },
      ],
    }
    const host = createLocalHost({
      delayMs: 0,
      operators: [{ spec: EDIT_IMAGE_SPEC, run: () => ({ out: [photo('out')] }) }],
    })
    host.seed(patchWithPrompt)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load(patchWithPrompt.id)
    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'ed')!
    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <IncomingRoleSummary
          node={node}
          spec={EDIT_IMAGE_SPEC}
          excludeWireIds={new Set(['w1', 'w2', 'w3'])}
        />
      </PatchStoreContext.Provider>,
    )
    expect(container.textContent).toContain('Brief')
    expect(container.textContent).toContain('Instruction')
  })

  test('BlockInspector hides internal image_order / excluded_images and raw mode select when ImageRoleEditor is shown', async () => {
    const specWithInternal: OperatorSpec = {
      ...EDIT_IMAGE_SPEC,
      params: {
        type: 'object',
        properties: {
          ...EDIT_IMAGE_SPEC.params.properties,
          image_order: { type: 'array', items: { type: 'string' } },
          excluded_images: { type: 'array', items: { type: 'string' } },
        },
      },
    }
    const patchWithParams: Patch = {
      ...THREE_PHOTO_PATCH,
      nodes: THREE_PHOTO_PATCH.nodes.map((n) =>
        n.id === 'ed'
          ? {
              ...n,
              params: {
                ...n.params,
                image_order: ['asset:sha256:fabric', 'asset:sha256:chair'],
                excluded_images: ['asset:sha256:room'],
              },
            }
          : n,
      ),
    }
    const host = createLocalHost({
      delayMs: 0,
      operators: [
        { spec: specWithInternal, run: () => ({ out: [photo('out')] }) },
      ],
    })
    host.seed(patchWithParams)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load(patchWithParams.id)

    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <BlockInspector nodeId="ed" onClose={() => {}} />
      </PatchStoreContext.Provider>,
    )

    expect(container.querySelector('[data-slot="image-role-editor"]')).not.toBeNull()
    expect(container.textContent).not.toContain('Image order')
    expect(container.textContent).not.toContain('Excluded images')
    expect(container.querySelectorAll('select')).toHaveLength(0)
  })

  describe('U5: image roles', () => {
    const keysFor = (names: Array<string>, order: Array<string>) => {
      const patch: Patch = {
        id: 'p-order',
        nodes: [
          ...names.map((name, i) => ({
            id: `n${i}`,
            op: 'input',
            params: { items: [photo(name)] },
          })),
          {
            id: 'ed',
            op: 'edit.image',
            params: { image_order: order.map((n) => `asset:sha256:${n}`) },
          },
        ],
        wires: names.map((_, i) => ({
          id: `w${i}`,
          from: { node: `n${i}` },
          to: { node: 'ed' },
          order: i,
        })),
      }
      return resolveConnectedImages({
        patch,
        status: undefined,
        node: patch.nodes.at(-1)!,
        spec: EDIT_IMAGE_SPEC,
        specFor: () => EDIT_IMAGE_SPEC,
      }).active.map((entry) => entry.key.replace('asset:sha256:', ''))
    }

    test('images not named in image_order keep their slot; named ones fill the rest in rank order', () => {
      // A was remade as A2: its old name is in the order, the new picture is not.
      expect(keysFor(['A2', 'B', 'C'], ['A', 'B', 'C'])).toEqual(['A2', 'B', 'C'])
      expect(keysFor(['A2', 'B', 'C'], ['C', 'A', 'B'])).toEqual(['A2', 'C', 'B'])
      expect(keysFor(['A', 'B', 'C'], ['C', 'A', 'B'])).toEqual(['C', 'A', 'B'])
      expect(keysFor(['A', 'B', 'C'], [])).toEqual(['A', 'B', 'C'])
    })

    const PENDING_PATCH: Patch = {
      id: 'p-pend',
      nodes: [
        { id: 'n1', op: 'input', label: 'Chair', params: { items: [photo('chair')] } },
        { id: 'n2', op: 'input', label: 'Room', params: { items: [photo('room')] } },
        { id: 'gen', op: 'generate.image', label: 'Fabric maker' },
        { id: 'ed', op: 'edit.image', params: {} },
      ],
      wires: [
        { id: 'w1', from: { node: 'n1' }, to: { node: 'ed' }, order: 0 },
        { id: 'w2', from: { node: 'gen' }, to: { node: 'ed' }, order: 1 },
        { id: 'w3', from: { node: 'n2' }, to: { node: 'ed' }, order: 2 },
      ],
    }

    test('a picture not made yet is disconnected, not excluded; it cannot be dragged and never lands in image_order or excluded_images', async () => {
      const { container, store } = await mountEditor(PENDING_PATCH)
      const card = container.querySelector('[data-asset-key="pending:w2"]')!
      expect(card).not.toBeNull()
      expect(card.querySelector('[aria-label^="Reorder"]')).toBeNull()
      expect(card.querySelector('[aria-label="Remove Fabric maker"]')).toBeNull()

      // Reordering the real pictures leaves the unmade one out of the order.
      const room = container.querySelector('[data-asset-key="asset:sha256:room"]')!
      await click(room.querySelector('button[title="Make original"]')!)
      await store.getState().settled()
      const params = store.getState().view!.patch.nodes.find((n) => n.id === 'ed')!.params
      expect(JSON.stringify(params)).not.toContain('pending:')

      await click(
        card.querySelector('[aria-label="Disconnect Fabric maker (not made yet)"]')!,
      )
      await store.getState().settled()
      const after = store.getState().view!.patch
      expect(after.wires.some((w) => w.id === 'w2')).toBe(false)
      expect(JSON.stringify(after.nodes.find((n) => n.id === 'ed')!.params)).not.toContain(
        'pending:',
      )
      store.getState().undo()
      await store.getState().settled()
      expect(store.getState().view!.patch.wires.some((w) => w.id === 'w2')).toBe(true)
    })

    test('Make original on a single picture from a block that works sets that wire to source and demotes the other explicit source, in one undo step', async () => {
      const patch: Patch = {
        ...PENDING_PATCH,
        wires: [
          { id: 'w1', from: { node: 'n1' }, to: { node: 'ed' }, role: 'source', order: 0 },
          { id: 'w2', from: { node: 'gen' }, to: { node: 'ed', port: 'references' }, order: 1 },
          { id: 'w3', from: { node: 'n2' }, to: { node: 'ed' }, order: 2 },
        ],
      }
      const { container, store } = await mountEditor(patch)
      const card = container.querySelector('[data-asset-key="pending:w2"]')!
      await click(card.querySelector('button[title="Make original"]')!)
      await store.getState().settled()
      const wires = store.getState().view!.patch.wires
      const w1 = wires.find((w) => w.id === 'w1')!
      const w2 = wires.find((w) => w.id === 'w2')!
      expect(w2.role).toBe('source')
      expect(w2.to.port).toBe('image')
      expect(w1.role).toBe('reference')
      expect(w1.to.port === undefined || w1.to.port === 'references').toBe(true)
      store.getState().undo()
      await store.getState().settled()
      const undone = store.getState().view!.patch.wires
      expect(undone.find((w) => w.id === 'w1')!.role).toBe('source')
      expect(undone.find((w) => w.id === 'w2')!.role).toBeUndefined()
      expect(undone.find((w) => w.id === 'w2')!.to.port).toBe('references')
    })

    test('pictures added to an input after it last ran are in the block it feeds at once (an input is what it holds, not its old result)', () => {
      const patch: Patch = {
        id: 'p-held',
        nodes: [
          { id: 'n1', op: 'input', params: { items: [photo('A'), photo('B'), photo('C')] } },
          { id: 'ed', op: 'edit.image', params: {} },
        ],
        wires: [{ id: 'w1', from: { node: 'n1' }, to: { node: 'ed' }, order: 0 }],
      }
      const resolved = resolveConnectedImages({
        patch,
        status: {
          n1: { freshness: 'stale', outputs: { out: [photo('A')] } },
        },
        node: patch.nodes[1]!,
        spec: EDIT_IMAGE_SPEC,
        specFor: () => EDIT_IMAGE_SPEC,
      })
      expect(resolved.active.map((entry) => entry.key.replace('asset:sha256:', ''))).toEqual(['A', 'B', 'C'])
    })

    // R2: whichever way the first picture changes, its wire becomes the explicit source, so a
    // picture that is remade later (new name) cannot take Original back.
    const EDIT_RUN = (seen: { inputs: Record<string, Array<Item>> }) => ({
      spec: EDIT_IMAGE_SPEC,
      run: ({ inputs }: { inputs: Record<string, Array<Item>> }) => {
        seen.inputs = inputs
        return { out: [photo('out')] }
      },
    })
    const resolveNow = (store: PatchStore) => {
      const view = store.getState().view!
      return resolveConnectedImages({
        patch: view.patch,
        status: view.status,
        node: view.patch.nodes.find((n) => n.id === 'ed')!,
        spec: EDIT_IMAGE_SPEC,
        specFor: () => EDIT_IMAGE_SPEC,
      }).active.map((entry) => entry.key.replace('asset:sha256:', ''))
    }
    const remake = async (store: PatchStore, node: string, name: string) => {
      store
        .getState()
        .edit([
          { edit: 'set_param', node_id: node, name: 'items', value: [photo(name)] as never },
        ])
      await store.getState().settled()
    }
    const bodyNames = (items: Array<Item> | undefined) =>
      (items ?? []).map((item) =>
        item.body.at === 'ref' ? item.body.uri.replace('asset:sha256:', '') : '',
      )

    test('promoting a photo from an input after a generated one was Original: a remade generated picture does not take Original back', async () => {
      const patch: Patch = {
        id: 'p-r2a',
        nodes: [
          { id: 'nA', op: 'input', label: 'Made', params: { items: [photo('A')] } },
          { id: 'nB', op: 'input', label: 'Photo B', params: { items: [photo('B')] } },
          { id: 'ed', op: 'edit.image', params: { image_order: ['asset:sha256:A'] } },
        ],
        wires: [
          { id: 'wA', from: { node: 'nA' }, to: { node: 'ed', port: 'image' }, role: 'source', order: 0 },
          { id: 'wB', from: { node: 'nB' }, to: { node: 'ed' }, order: 1 },
        ],
      }
      const seen: { inputs: Record<string, Array<Item>> } = { inputs: {} }
      const host = createLocalHost({ delayMs: 0, operators: [EDIT_RUN(seen)] })
      host.seed(patch)
      const store = createPatchStore({ send: host.send, pollMs: 0 })
      stores.push(store)
      await store.getState().load('p-r2a')
      const { container } = await render(
        <PatchStoreContext.Provider value={store}>
          <LiveImageRoleEditor nodeId="ed" spec={EDIT_IMAGE_SPEC} />
        </PatchStoreContext.Provider>,
      )
      const b = container.querySelector('[data-asset-key="asset:sha256:B"]')!
      await click(b.querySelector('button[title="Make original"]')!)
      await store.getState().settled()
      await remake(store, 'nA', 'A2')
      expect(resolveNow(store)).toEqual(['B', 'A2'])
      const ran = await store.getState().run('ed')
      await store.getState().runDone(ran!)
      expect(bodyNames(seen.inputs.image)).toEqual(['B'])
      expect(bodyNames(seen.inputs.references)).toEqual(['A2'])
    })

    test('promoting C from the stack [B, C] next to a single A keeps a remade A in slot 2', async () => {
      const patch: Patch = {
        id: 'p-r2b',
        nodes: [
          { id: 'nA', op: 'input', label: 'Made', params: { items: [photo('A')] } },
          { id: 'nBC', op: 'input', label: 'Stack', params: { items: [photo('B'), photo('C')] } },
          { id: 'ed', op: 'edit.image', params: {} },
        ],
        wires: [
          { id: 'wA', from: { node: 'nA' }, to: { node: 'ed' }, order: 0 },
          { id: 'wBC', from: { node: 'nBC' }, to: { node: 'ed' }, order: 1 },
        ],
      }
      const seen: { inputs: Record<string, Array<Item>> } = { inputs: {} }
      const host = createLocalHost({ delayMs: 0, operators: [EDIT_RUN(seen)] })
      host.seed(patch)
      const store = createPatchStore({ send: host.send, pollMs: 0 })
      stores.push(store)
      await store.getState().load('p-r2b')
      const { container } = await render(
        <PatchStoreContext.Provider value={store}>
          <LiveImageRoleEditor nodeId="ed" spec={EDIT_IMAGE_SPEC} />
        </PatchStoreContext.Provider>,
      )
      expect(resolveNow(store)).toEqual(['A', 'B', 'C'])
      const c = container.querySelector('[data-asset-key="asset:sha256:C"]')!
      await click(c.querySelector('button[title="Make original"]')!)
      await store.getState().settled()
      const wires = store.getState().view!.patch.wires
      expect(wires.find((w) => w.id === 'wBC')?.role).toBe('source')
      expect(resolveNow(store)).toEqual(['C', 'A', 'B'])
      await remake(store, 'nA', 'A2')
      expect(resolveNow(store)).toEqual(['C', 'A2', 'B'])
      const ran = await store.getState().run('ed')
      await store.getState().runDone(ran!)
      // The engine's order is not modelled here: the stack's wire is the one that is Original.
      expect(bodyNames(seen.inputs.image)).toEqual(['B'])
      expect(bodyNames(seen.inputs.references)).toContain('A2')
    })
  })
})
