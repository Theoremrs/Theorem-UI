import { describe, expect, test } from 'bun:test'
import { createLocalHost } from './local-host'
import type { Item, OperatorSpec, Patch } from './types'

const img = (id: string): Item => ({
  kind: 'image/png',
  body: { at: 'ref', uri: `asset:sha256:${id}` },
  meta: { name: `${id}.png` },
})

const EDIT_IMAGE_SPEC: OperatorSpec = {
  id: 'edit.image',
  title: 'Edit image',
  summary: 'Change an image with a prompt and optional reference images.',
  family: 'media',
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
  outputs: [{ name: 'out', title: 'Image', kinds: ['image/*'], required: false, many: true }],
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

describe('MG-P1-02: local-host routing parity & compare built-in', () => {
  test('exposes built-in compare operator and selects the chosen result from the one `items` port', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const desc = await host.send({ action: 'describe', op: 'compare' })
    expect(desc.result).toBe('operator')
    if (desc.result !== 'operator') throw new Error('expected compare spec')
    expect(desc.spec.id).toBe('compare')
    expect(desc.spec.title).toBe('Compare')
    expect(desc.spec.family).toBe('media')
    expect(desc.spec.effect).toBe('pure')
    expect(
      desc.spec.inputs.map((i) => [i.name, i.title, i.kinds, i.many, i.role]),
    ).toEqual([['items', 'Results', ['*/*'], true, undefined]])
    expect(desc.spec.outputs[0]?.title).toBe('Selected')

    const patch: Patch = {
      id: 'p-compare',
      nodes: [
        { id: 'img1', op: 'input', params: { items: [img('one')] } },
        { id: 'img2', op: 'input', params: { items: [img('two')] } },
        { id: 'img3', op: 'input', params: { items: [img('three')] } },
        { id: 'cmp', op: 'compare', params: { selected: 2, view: 'slider' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'img1' }, to: { node: 'cmp' }, order: 0 },
        { id: 'w2', from: { node: 'img2' }, to: { node: 'cmp' }, order: 1 },
        { id: 'w3', from: { node: 'img3' }, to: { node: 'cmp' }, order: 2 },
      ],
    }
    host.seed(patch)
    const runAns = await host.send({
      action: 'run',
      patch_id: 'p-compare',
      target: { target: 'node', node_id: 'cmp' },
    })
    expect(runAns.result).toBe('run')
    if (runAns.result !== 'run') throw new Error('expected run')
    // Poll until done
    await new Promise((r) => setTimeout(r, 10))
    const status = await host.send({
      action: 'run_status',
      run_id: runAns.run.run_id,
    })
    if (status.result !== 'run') throw new Error('expected run_status')
    const out = status.run.report?.nodes.cmp?.outputs?.out
    expect(out).toHaveLength(1)
    expect(out?.[0]?.body).toEqual({ at: 'ref', uri: 'asset:sha256:three' })
  })

  test('compare picks the 3rd picture of a batch block when a snapshot follows it, and the snapshot after that', async () => {
    const host = createLocalHost({ delayMs: 0 })
    const patch = (selected: number): Patch => ({
      id: `p-batch-${selected}`,
      nodes: [
        {
          id: 'batch',
          op: 'input',
          params: { items: [img('one'), img('two'), img('three')] },
        },
        { id: 'snap', op: 'input', params: { items: [img('snap')] } },
        { id: 'cmp', op: 'compare', params: { selected, view: 'slider' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'batch' }, to: { node: 'cmp', port: 'items' }, order: 0 },
        { id: 'w2', from: { node: 'snap' }, to: { node: 'cmp', port: 'items' }, order: 1 },
      ],
    })
    const picked = async (selected: number) => {
      host.seed(patch(selected))
      const ans = await host.send({
        action: 'run',
        patch_id: `p-batch-${selected}`,
        target: { target: 'node', node_id: 'cmp' },
      })
      if (ans.result !== 'run') throw new Error('expected run')
      await new Promise((r) => setTimeout(r, 10))
      const status = await host.send({ action: 'run_status', run_id: ans.run.run_id })
      if (status.result !== 'run') throw new Error('expected run_status')
      const body = status.run.report?.nodes.cmp?.outputs?.out?.[0]?.body
      return body && body.at === 'ref' ? body.uri : undefined
    }
    expect(await picked(2)).toBe('asset:sha256:three')
    expect(await picked(3)).toBe('asset:sha256:snap')
  })

  test('universal drops route 1st image to source and overflow 2nd & 3rd to references without unused items', async () => {
    let seenInputs: Record<string, Array<Item>> = {}
    const host = createLocalHost({
      delayMs: 0,
      operators: [
        {
          spec: EDIT_IMAGE_SPEC,
          run: ({ inputs }) => {
            seenInputs = inputs
            return { out: [img('result')] }
          },
        },
      ],
    })
    host.seed({
      id: 'p-route',
      nodes: [
        { id: 'p1', op: 'input', params: { items: [img('first')] } },
        { id: 'p2', op: 'input', params: { items: [img('second')] } },
        { id: 'p3', op: 'input', params: { items: [img('third')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Combine studio lighting' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'p1' }, to: { node: 'ed' }, order: 0 },
        { id: 'w2', from: { node: 'p2' }, to: { node: 'ed' }, order: 1 },
        { id: 'w3', from: { node: 'p3' }, to: { node: 'ed' }, order: 2 },
      ],
    })
    const runAns = await host.send({
      action: 'run',
      patch_id: 'p-route',
      target: { target: 'node', node_id: 'ed' },
    })
    if (runAns.result !== 'run') throw new Error('expected run')
    await new Promise((r) => setTimeout(r, 10))
    const status = await host.send({
      action: 'run_status',
      run_id: runAns.run.run_id,
    })
    if (status.result !== 'run') throw new Error('expected run_status')
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:first' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:second' },
      { at: 'ref', uri: 'asset:sha256:third' },
    ])
    expect(status.run.report?.nodes.ed?.unused ?? []).toEqual([])
  })

  test('explicit wire.role routes to matching role port, and single-socket multi-image overflows to references', async () => {
    let seenInputs: Record<string, Array<Item>> = {}
    const host = createLocalHost({
      delayMs: 0,
      operators: [
        {
          spec: EDIT_IMAGE_SPEC,
          run: ({ inputs }) => {
            seenInputs = inputs
            return { out: [img('result')] }
          },
        },
      ],
    })
    // Case A: wire.role overrides order
    host.seed({
      id: 'p-roles',
      nodes: [
        { id: 'p1', op: 'input', params: { items: [img('ref-first')] } },
        { id: 'p2', op: 'input', params: { items: [img('source-second')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Test role' } },
      ],
      wires: [
        {
          id: 'w1',
          from: { node: 'p1' },
          to: { node: 'ed' },
          role: 'reference',
          order: 0,
        },
        {
          id: 'w2',
          from: { node: 'p2' },
          to: { node: 'ed' },
          role: 'source',
          order: 1,
        },
      ],
    })
    const runA = await host.send({
      action: 'run',
      patch_id: 'p-roles',
      target: { target: 'node', node_id: 'ed' },
    })
    if (runA.result !== 'run') throw new Error('expected run')
    await new Promise((r) => setTimeout(r, 10))
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:source-second' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:ref-first' },
    ])

    // Case B: multiple images wired directly to explicit single-item `image` socket overflow into `references`
    host.seed({
      id: 'p-overflow',
      nodes: [
        { id: 'p1', op: 'input', params: { items: [img('a'), img('b'), img('c')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Overflow' } },
      ],
      wires: [
        {
          id: 'w1',
          from: { node: 'p1' },
          to: { node: 'ed', port: 'image' },
        },
      ],
    })
    const runB = await host.send({
      action: 'run',
      patch_id: 'p-overflow',
      target: { target: 'node', node_id: 'ed' },
    })
    if (runB.result !== 'run') throw new Error('expected run')
    await new Promise((r) => setTimeout(r, 10))
    const statusB = await host.send({
      action: 'run_status',
      run_id: runB.run.run_id,
    })
    if (statusB.result !== 'run') throw new Error('expected run_status')
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:a' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:b' },
      { at: 'ref', uri: 'asset:sha256:c' },
    ])
    expect(statusB.run.report?.nodes.ed?.unused ?? []).toEqual([])
  })

  test('stacked inputs [A] + [B, C], grouped-first [B, C] + [A], and explicit source displacing auto-placed source', async () => {
    let seenInputs: Record<string, Array<Item>> = {}
    const host = createLocalHost({
      delayMs: 0,
      operators: [
        {
          spec: EDIT_IMAGE_SPEC,
          run: ({ inputs }) => {
            seenInputs = inputs
            return { out: [img('result')] }
          },
        },
      ],
    })

    const runEdit = async (patch: Patch) => {
      seenInputs = {}
      host.seed(patch)
      const runAns = await host.send({
        action: 'run',
        patch_id: patch.id,
        target: { target: 'node', node_id: 'ed' },
        force: 'all',
      })
      if (runAns.result !== 'run') throw new Error('expected run')
      await new Promise((r) => setTimeout(r, 10))
      const status = await host.send({
        action: 'run_status',
        run_id: runAns.run.run_id,
      })
      if (status.result !== 'run') throw new Error('expected run_status')
      return status.run.report?.nodes.ed
    }

    // 1) [A] (auto) + [B, C] (auto)
    const r1 = await runEdit({
      id: 'p-stack-1',
      nodes: [
        { id: 'in1', op: 'input', params: { items: [img('A')] } },
        { id: 'in2', op: 'input', params: { items: [img('B'), img('C')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Continue' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        { id: 'w2', from: { node: 'in2' }, to: { node: 'ed' }, order: 1 },
      ],
    })
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:A' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:B' },
      { at: 'ref', uri: 'asset:sha256:C' },
    ])
    expect(r1?.unused ?? []).toEqual([])

    // 2) Grouped-first [B, C] (auto) + [A] (auto)
    const r2 = await runEdit({
      id: 'p-stack-2',
      nodes: [
        { id: 'in1', op: 'input', params: { items: [img('B'), img('C')] } },
        { id: 'in2', op: 'input', params: { items: [img('A')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Continue' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        { id: 'w2', from: { node: 'in2' }, to: { node: 'ed' }, order: 1 },
      ],
    })
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:B' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:C' },
      { at: 'ref', uri: 'asset:sha256:A' },
    ])
    expect(r2?.unused ?? []).toEqual([])

    // 3) [A] (auto) + [B, C] (explicit source via role) -> B displaces A into references, C spills to references
    const r3 = await runEdit({
      id: 'p-stack-3',
      nodes: [
        { id: 'in1', op: 'input', params: { items: [img('A')] } },
        { id: 'in2', op: 'input', params: { items: [img('B'), img('C')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Continue' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'in2' },
          to: { node: 'ed' },
          role: 'source',
          order: 1,
        },
      ],
    })
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:B' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:A' },
      { at: 'ref', uri: 'asset:sha256:C' },
    ])
    expect(r3?.unused ?? []).toEqual([])

    // 4) [A] (auto) + [B, C] (explicit to.port = 'image') -> B displaces A, C spills
    const r4 = await runEdit({
      id: 'p-stack-4',
      nodes: [
        { id: 'in1', op: 'input', params: { items: [img('A')] } },
        { id: 'in2', op: 'input', params: { items: [img('B'), img('C')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Continue' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'in2' },
          to: { node: 'ed', port: 'image' },
          order: 1,
        },
      ],
    })
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:B' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:A' },
      { at: 'ref', uri: 'asset:sha256:C' },
    ])
    expect(r4?.unused ?? []).toEqual([])

    // 5) Stacked untyped auto-wire [A, D] followed by explicit source [B, C] ->
    //    displaced A splices at sourceAutoRefPos (before D): Original = B, References = [A, D, C]
    const r5 = await runEdit({
      id: 'p-stack-5',
      nodes: [
        { id: 'in1', op: 'input', params: { items: [img('A'), img('D')] } },
        { id: 'in2', op: 'input', params: { items: [img('B'), img('C')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Continue' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'in2' },
          to: { node: 'ed', port: 'image' },
          order: 1,
        },
      ],
    })
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:B' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:A' },
      { at: 'ref', uri: 'asset:sha256:D' },
      { at: 'ref', uri: 'asset:sha256:C' },
    ])
    expect(r5?.unused ?? []).toEqual([])

    // 6) Explicit to.port = 'references' with role = 'source' must NOT displace source
    const r6 = await runEdit({
      id: 'p-stack-6',
      nodes: [
        { id: 'in1', op: 'input', params: { items: [img('A')] } },
        { id: 'in2', op: 'input', params: { items: [img('B')] } },
        { id: 'ed', op: 'edit.image', params: { prompt: 'Continue' } },
      ],
      wires: [
        { id: 'w1', from: { node: 'in1' }, to: { node: 'ed' }, order: 0 },
        {
          id: 'w2',
          from: { node: 'in2' },
          to: { node: 'ed', port: 'references' },
          role: 'source',
          order: 1,
        },
      ],
    })
    expect(seenInputs.image?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:A' },
    ])
    expect(seenInputs.references?.map((i) => i.body)).toEqual([
      { at: 'ref', uri: 'asset:sha256:B' },
    ])
    expect(r6?.unused ?? []).toEqual([])
  })
})
