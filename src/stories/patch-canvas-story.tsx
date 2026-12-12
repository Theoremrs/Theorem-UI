// SOURCING: the real canvas (components/patch) over the in-browser reference host
// (lib/patch/local-host.ts), which answers the same protocol the server's `patch` tool
// will. Seeded: input -> text -> picture (already made once), a fan-in of two inputs
// into one merge, a text node made stale by changing its input after it ran, and a
// picture node waiting for a prompt (a picture wired into it is left unused, with a note). Files added in the story stay in this browser.
import { useEffect, useState } from 'react'
import { PatchCanvas } from '@/components/patch/patch-canvas'
import { localUpload, setUploader } from '@/lib/patch/assets'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch } from '@/lib/patch/types'
import { PART_KIND } from '@/lib/patch/part'
import type { Part } from '@/lib/patch/part'

/** A plate with a bore, written the way the agent writes a part: FeatureScript plus its parameters. */
const MOUNTING_PLATE: Part = {
  script: `function(context is Context, definition) {
  fCuboid(context, makeId("plate"), {
    "corner1" : vector(0, 0, 0) * meter,
    "corner2" : vector(definition.width, definition.depth, definition.thickness)
  });
  fCylinder(context, makeId("bore"), {
    "bottomCenter" : vector(definition.width / 2, definition.depth / 2, -1 * millimeter),
    "topCenter" : vector(definition.width / 2, definition.depth / 2, definition.thickness + 1 * millimeter),
    "radius" : definition.bore / 2
  });
  opBoolean(context, makeId("cut"), {
    "tools" : qCreatedBy(makeId("bore"), EntityType.BODY),
    "targets" : qCreatedBy(makeId("plate"), EntityType.BODY),
    "operationType" : BooleanOperationType.SUBTRACTION
  });
}`,
  parameters: [
    { name: 'width', kind: 'length', value: 60, min: 20, max: 200 },
    { name: 'depth', kind: 'length', value: 40, min: 20, max: 200 },
    { name: 'thickness', kind: 'length', value: 6, min: 2, max: 40 },
    { name: 'bore', label: 'Bore', kind: 'length', value: 12, min: 2, max: 18 },
  ],
}

export const PATCH_STORY_SEED: Patch = {
  id: 'story-canvas',
  title: 'Lighthouse studies',
  nodes: [
    {
      id: 'idea',
      op: 'input',
      params: { items: ['a lighthouse at dusk'] },
      ui: { x: 0, y: 0 },
    },
    {
      id: 'prompt',
      op: 'text.template',
      params: { template: 'Watercolour of {{in}}, soft light' },
      ui: { x: 320, y: 0 },
    },
    {
      id: 'picture',
      op: 'demo.generate',
      params: { style: 'warm', size: 256 },
      ui: { x: 640, y: 0 },
    },
    {
      id: 'left',
      op: 'input',
      params: { items: ['fog'] },
      ui: { x: 0, y: 330 },
    },
    {
      id: 'right',
      op: 'input',
      params: {
        items: [
          'gulls',
          {
            kind: 'application/json',
            body: { at: 'inline', value: { mood: 'calm', hour: 19 } },
          },
        ],
      },
      ui: { x: 0, y: 560 },
    },
    { id: 'together', op: 'merge', ui: { x: 320, y: 420 } },
    {
      id: 'caption',
      op: 'text.template',
      params: { template: 'Caption: {{in}}' },
      ui: { x: 640, y: 420 },
    },
    {
      id: 'lonely',
      op: 'demo.generate',
      label: 'Second picture',
      ui: { x: 960, y: 420 },
    },
    {
      id: 'plate',
      op: 'input',
      label: 'Mounting plate',
      params: { items: [{ kind: PART_KIND, body: { at: 'inline', value: MOUNTING_PLATE } }] },
      ui: { x: 0, y: 820 },
    },
  ],
  wires: [
    {
      id: 'w-idea',
      from: { node: 'idea', port: 'out' },
      to: { node: 'prompt', port: 'in' },
    },
    {
      id: 'w-prompt',
      from: { node: 'prompt', port: 'out' },
      to: { node: 'picture', port: 'prompt' },
    },
    {
      id: 'w-left',
      from: { node: 'left', port: 'out' },
      to: { node: 'together', port: 'in' },
    },
    {
      id: 'w-right',
      from: { node: 'right', port: 'out' },
      to: { node: 'together', port: 'in' },
      order: 1,
    },
    {
      id: 'w-caption',
      from: { node: 'together', port: 'out' },
      to: { node: 'caption' },
    },
    // A picture wired where a prompt goes: it arrives, is left unused, and says why.
    {
      id: 'w-odd',
      from: { node: 'picture', port: 'out' },
      to: { node: 'lonely', port: 'prompt' },
    },
  ],
}

/** Build the seeded canvas: run what should have a result, then make one stale. */
export async function seedPatchStory(delayMs = 1200): Promise<PatchStore> {
  const host = createLocalHost({ delayMs })
  host.seed(PATCH_STORY_SEED)
  const store = createPatchStore({ send: host.send, pollMs: 150 })
  await store.getState().load(PATCH_STORY_SEED.id)
  await store.getState().loadCatalog()
  for (const nodeId of ['picture', 'caption']) {
    const runId = await store.getState().run(nodeId)
    if (runId) await store.getState().runDone(runId)
  }
  // Change what the caption read after it ran: it keeps its result, marked out of date.
  store
    .getState()
    .edit(
      [
        {
          edit: 'set_param',
          node_id: 'left',
          name: 'items',
          value: ['sea fog'],
        },
      ],
      { record: false },
    )
  await store.getState().settled()
  // The second picture has no prompt yet; running it says what it needs.
  const waiting = await store.getState().run('lonely')
  if (waiting) await store.getState().runDone(waiting)
  return store
}

export function PatchCanvasStory() {
  const [store, setStore] = useState<PatchStore>()
  useEffect(() => {
    const restore = setUploader(localUpload)
    let live = true
    let opened: PatchStore | undefined
    void seedPatchStory().then((seeded) => {
      opened = seeded
      if (live) setStore(seeded)
      else seeded.getState().dispose()
    })
    return () => {
      live = false
      restore()
      opened?.getState().dispose()
    }
  }, [])
  return (
    <div className="h-screen w-screen bg-sheet">
      {store ? (
        <PatchCanvas store={store} />
      ) : (
        <p className="p-6 text-sm text-ink-muted">Opening canvas…</p>
      )}
    </div>
  )
}
