import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Item, OperatorSpec, Patch } from '@/lib/patch/types'
import {
  ImageRoleEditor,
  IncomingRoleSummary,
} from './image-role-editor'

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

async function mountEditor(patch: Patch = THREE_PHOTO_PATCH) {
  const host = createLocalHost({
    delayMs: 0,
    operators: [
      { spec: EDIT_IMAGE_SPEC, run: () => ({ out: [photo('out')] }) },
    ],
  })
  host.seed(patch)
  const store = createPatchStore({ send: host.send, pollMs: 0 })
  stores.push(store)
  await store.getState().load(patch.id)
  const node = store.getState().view!.patch.nodes.find((n) => n.id === 'ed')!
  const view = await render(
    <PatchStoreContext.Provider value={store}>
      <ImageRoleEditor node={node} spec={EDIT_IMAGE_SPEC} />
    </PatchStoreContext.Provider>,
  )
  return { host, store, ...view }
}

describe('MG-P1-02: ImageRoleEditor', () => {
  test('renders Original and References thumbnails, promotes via set_wire without disconnecting, removes wires, and toggles combined vs batch mode', async () => {
    const { container, store } = await mountEditor()

    // Shows real image thumbnails for all 3 connected inputs
    const imgs = [...container.querySelectorAll('img')]
    expect(imgs).toHaveLength(3)
    expect(imgs[0]?.getAttribute('src')).toContain('chair')
    expect(imgs[1]?.getAttribute('src')).toContain('fabric')
    expect(imgs[2]?.getAttribute('src')).toContain('room')

    expect(container.textContent).toContain('Original')
    expect(container.textContent).toContain('References')

    // Promote 2nd image (Fabric, w2) to Original via 1-click Make original button
    const promoteFabric = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Make Fabric the original"]',
    )
    expect(promoteFabric).not.toBeNull()
    await click(promoteFabric!)
    await store.getState().settled()

    const wiresAfterPromote = store.getState().view!.patch.wires
    expect(wiresAfterPromote).toHaveLength(3)
    const w2 = wiresAfterPromote.find((w) => w.id === 'w2')
    const w1 = wiresAfterPromote.find((w) => w.id === 'w1')
    expect(w2?.role).toBe('source')
    expect(w2?.to.port).toBe('image')
    expect(w2?.order).toBe(0)
    expect(w1?.role).toBe('reference')
    expect(w1?.to.port).toBe('references')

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

    // Remove 3rd image disconnects only w3
    const removeRoom = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Disconnect Room"]',
    )
    expect(removeRoom).not.toBeNull()
    await click(removeRoom!)
    await waitFor(
      () => store.getState().view!.patch.wires.length === 2,
    )
    expect(
      store.getState().view!.patch.wires.some((w) => w.id === 'w3'),
    ).toBe(false)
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
})
