// Regression tests for MM-01: consistent undo/redo transaction boundaries and
// redo-branch invalidation across ordinary canvas construction mutations.
import { beforeEach, describe, expect, it } from 'bun:test'
import type { CatalogEntry, ProgramDefinition } from './contracts'
import {
  IMAGE_INPUT_ENTRY,
  insertImageNode,
  insertNode,
  nodeFromEntry,
  useProgramDoc,
} from './store'

function baseProgram(): ProgramDefinition {
  const empty: ProgramDefinition = {
    tenant_id: 'Travis-Gilbert',
    name: 'History Test Canvas',
    intent: 'Verify undo/redo consistency',
    authority: 'advisory',
    environment: { bindings: [] },
    trigger: { kind: 'graph_change', labels: ['CanvasDraft'], properties: [] },
    budget: { max_invocations: 100, window_seconds: 3600, max_cost_microunits: 0 },
    approval: { mode: 'require_side_effects', grant_ids: [] },
    nodes: [],
    edges: [],
    metadata: {},
  }
  const img = nodeFromEntry(empty, IMAGE_INPUT_ENTRY)
  img.id = 'img-1'
  img.parameters = { assetId: 'asset:sha256:initial' }
  return {
    ...empty,
    nodes: [img],
  }
}

const EDIT_IMAGE_ENTRY: CatalogEntry = {
  id: 'theorem.media.image_edit',
  group: 'media',
  class_name: 'Edit Image',
  source: { library: 'theorem', version: '1.0' },
  input_shape: { kind: 'other' },
  output_shape: { kind: 'other' },
  lifecycle: 'stable',
  node_kind: 'stochastic',
  contract: {
    id: 'contract:theorem.media.image_edit',
    name: 'Edit Image',
    version: '1.0.0',
    description: 'Edit an image using instructions.',
    capabilities: [
      {
        name: 'image_edit',
        description: 'Edit image',
        has_side_effects: false,
        input_schema: {
          type: 'object',
          properties: {
            prompt: { type: 'string', title: 'Prompt', default: '' },
          },
        },
      },
    ],
  },
  input_ports: [
    { id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null },
  ],
  output_ports: [
    { id: 'asset', shape_id: 'theorem.media.asset.v1', column_contract: null },
  ],
}

describe('MM-01: Undo / Redo transaction boundaries and branch invalidation', () => {
  beforeEach(() => {
    useProgramDoc.getState().open(
      {
        node_id: 'program-draft:test:history',
        content_id: 'sha256:rev-0',
        program: baseProgram(),
        layout: {},
      },
      { 'img-1': { x: 100, y: 100 } },
    )
  })

  it('invalidates redo stack when inserting a node after undo (never discards the new node on redo)', async () => {
    const store = useProgramDoc.getState()
    // 1. Edit parameter -> Undo -> redo stack has 1 entry
    store.setParameter('img-1', 'assetId', 'asset:sha256:edited')
    expect(useProgramDoc.getState().program?.nodes[0]?.parameters?.assetId).toBe(
      'asset:sha256:edited',
    )
    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().program?.nodes[0]?.parameters?.assetId).toBe(
      'asset:sha256:initial',
    )
    expect(useProgramDoc.getState().future.length).toBe(1)

    // 2. Insert a new node on the divergent branch
    await insertNode(EDIT_IMAGE_ENTRY, { x: 420, y: 100 })
    expect(useProgramDoc.getState().program?.nodes.length).toBe(2)
    expect(useProgramDoc.getState().future.length).toBe(0)

    // 3. Redo must be a no-op and MUST preserve the newly inserted node
    useProgramDoc.getState().redo()
    expect(useProgramDoc.getState().program?.nodes.length).toBe(2)

    // 4. Undo removes the newly inserted node cleanly; Redo brings it back
    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().program?.nodes.length).toBe(1)
    useProgramDoc.getState().redo()
    expect(useProgramDoc.getState().program?.nodes.length).toBe(2)
  })

  it('records insertImageNode in history and clears redo stack', () => {
    useProgramDoc.getState().setParameter('img-1', 'assetId', 'asset:sha256:v2')
    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().future.length).toBe(1)

    const newId = insertImageNode('asset:sha256:uploaded-2', { x: 300, y: 260 })
    expect(newId).toBeTruthy()
    expect(useProgramDoc.getState().future.length).toBe(0)
    expect(useProgramDoc.getState().program?.nodes.some((n) => n.id === newId)).toBe(
      true,
    )

    // Redo must not wipe the uploaded image node
    useProgramDoc.getState().redo()
    expect(useProgramDoc.getState().program?.nodes.some((n) => n.id === newId)).toBe(
      true,
    )

    // Undo removes it, Redo restores it
    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().program?.nodes.some((n) => n.id === newId)).toBe(
      false,
    )
    useProgramDoc.getState().redo()
    expect(useProgramDoc.getState().program?.nodes.some((n) => n.id === newId)).toBe(
      true,
    )
  })

  it('coalesces a multi-frame node drag into one undo step without bumping definitionRevision', () => {
    const startDefRev = useProgramDoc.getState().definitionRevision
    useProgramDoc.getState().beginMoveTransaction()
    useProgramDoc.getState().place('img-1', 120, 110)
    useProgramDoc.getState().place('img-1', 160, 140)
    useProgramDoc.getState().place('img-1', 240, 200)
    useProgramDoc.getState().commitMoveTransaction()

    const afterDrag = useProgramDoc.getState()
    expect(afterDrag.positions['img-1']).toEqual({ x: 240, y: 200 })
    expect(afterDrag.past.length).toBe(1)
    expect(afterDrag.definitionRevision).toBe(startDefRev)

    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().positions['img-1']).toEqual({ x: 100, y: 100 })
    expect(useProgramDoc.getState().definitionRevision).toBe(startDefRev)

    useProgramDoc.getState().redo()
    expect(useProgramDoc.getState().positions['img-1']).toEqual({ x: 240, y: 200 })
    expect(useProgramDoc.getState().definitionRevision).toBe(startDefRev)
  })

  it('handles notes, groups, and multi-node removal as atomic undoable steps', async () => {
    await insertNode(EDIT_IMAGE_ENTRY, { x: 420, y: 100 })
    const secondId = useProgramDoc.getState().program!.nodes[1]!.id
    useProgramDoc.getState().addNote({ x: 50, y: 300, text: 'Lighting note' })
    expect(useProgramDoc.getState().layout.notes?.length).toBe(1)

    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().layout.notes?.length ?? 0).toBe(0)

    useProgramDoc.getState().removeNodes(['img-1', secondId])
    expect(useProgramDoc.getState().program?.nodes.length).toBe(0)

    useProgramDoc.getState().undo()
    expect(useProgramDoc.getState().program?.nodes.length).toBe(2)
  })
})

const QUICKJS_ENTRY: CatalogEntry = {
  ...EDIT_IMAGE_ENTRY,
  id: 'theorem.code.quickjs',
  group: 'authoring',
  class_name: 'QuickJS',
  input_ports: [{ id: 'input', shape_id: 'theorem.value.v1' }],
  output_ports: [{ id: 'output', shape_id: 'theorem.value.v1' }],
}

describe('the engines a graph declares', () => {
  const declared = () =>
    useProgramDoc
      .getState()
      .program?.environment.bindings.map((binding) => binding.engine_id)

  it('follow the blocks that run them, so a graph made from a starter runs', async () => {
    useProgramDoc.getState().open(
      {
        node_id: 'program-draft:test:made-from-a-starter',
        content_id: 'sha256:rev-0',
        program: {
          ...baseProgram(),
          parent_program_id: 'program:sha256:starter',
        },
        layout: {},
      },
      {},
    )
    await insertNode(QUICKJS_ENTRY, { x: 0, y: 0 })
    expect(declared()).toEqual(['theorem.code.quickjs'])

    // Another block goes; the cell still runs, and is still declared.
    useProgramDoc.getState().removeNode('img-1')
    expect(declared()).toEqual(['theorem.code.quickjs'])

    const cell = useProgramDoc.getState().program?.nodes[0]?.id
    useProgramDoc.getState().removeNode(cell!)
    expect(declared()).toEqual([])
  })
})
