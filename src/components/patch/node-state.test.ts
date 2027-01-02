// SOURCING: bun:test over what a canvas runs and how it reads as a whole.
import { describe, expect, test } from 'bun:test'
import type { NodeRun, OperatorSpec, Patch } from '@/lib/patch/types'
import { canvasMark, MARK_LABEL, nodeLook, runTargets } from './node-state'

const spec = (change: Partial<OperatorSpec>): OperatorSpec =>
  ({
    id: 'x',
    title: 'X',
    effect: 'pure',
    inputs: [],
    outputs: [{ name: 'out', kinds: [] }],
    params: [],
    ...change,
  }) as OperatorSpec

const SPECS: Record<string, OperatorSpec> = {
  // Holds what was put in it: nothing to run.
  input: spec({ id: 'input', hints: { runnable: false } }),
  template: spec({
    id: 'template',
    inputs: [{ name: 'in', kinds: [], required: false, many: false }],
  }),
  generate: spec({ id: 'generate', effect: 'generates' }),
}
const specFor = (op: string) => SPECS[op]

const patch = (change: Partial<Patch>): Patch => ({
  id: 'c',
  nodes: [],
  wires: [],
  ...change,
})

describe('runTargets', () => {
  test('a chain is run from its end: running the last node runs what it needs', () => {
    const chain = patch({
      nodes: [
        { id: 'a', op: 'input' },
        { id: 't', op: 'template' },
        { id: 'g', op: 'generate' },
      ],
      wires: [
        { id: 'w1', from: { node: 'a', port: 'out' }, to: { node: 't', port: 'in' } },
        { id: 'w2', from: { node: 't', port: 'out' }, to: { node: 'g' } },
      ],
    })
    expect(runTargets(chain, specFor)).toEqual(['g'])
  })

  test('each separate end is run, and an input alone is nothing to run', () => {
    const two = patch({
      nodes: [
        { id: 'a', op: 'input' },
        { id: 'g1', op: 'generate' },
        { id: 'g2', op: 'generate' },
      ],
      wires: [{ id: 'w', from: { node: 'a', port: 'out' }, to: { node: 'g1' } }],
    })
    expect(runTargets(two, specFor)).toEqual(['g1', 'g2'])
    expect(
      runTargets(patch({ nodes: [{ id: 'a', op: 'input' }] }), specFor),
    ).toEqual([])
    // An operator this host does not have cannot be run either.
    expect(
      runTargets(patch({ nodes: [{ id: 'u', op: 'gone' }] }), specFor),
    ).toEqual([])
  })

  test('a skipped node is not run, and what fed it becomes the end', () => {
    const skipped = patch({
      nodes: [
        { id: 't', op: 'template' },
        { id: 'g', op: 'generate', disabled: true },
      ],
      wires: [{ id: 'w', from: { node: 't', port: 'out' }, to: { node: 'g' } }],
    })
    expect(runTargets(skipped, specFor)).toEqual(['t'])
  })
})

describe('canvasMark', () => {
  test('the canvas says the most pressing thing any node says', () => {
    expect(canvasMark([])).toBeUndefined()
    expect(canvasMark(['done', 'done'])).toBe('done')
    expect(canvasMark(['done', 'empty'])).toBe('empty')
    expect(canvasMark(['empty', 'stale'])).toBe('stale')
    expect(canvasMark(['stale', 'waiting'])).toBe('waiting')
    expect(canvasMark(['waiting', 'failed', 'done'])).toBe('failed')
    expect(canvasMark(['failed', 'parked'])).toBe('parked')
    expect(canvasMark(['parked', 'awaiting_approval'])).toBe(
      'awaiting_approval',
    )
    expect(canvasMark(['awaiting_approval', 'running'])).toBe('running')
  })
})

describe('nodeLook program_run states', () => {
  const basePatch = patch({
    nodes: [{ id: 'edit', op: 'edit.image' }],
  })
  const detail = (state: 'awaiting_approval' | 'started') => ({
    kind: 'program_run',
    type: 'program_run',
    partId: null,
    nodeId: 'graph-1',
    programId: 'prog-1',
    name: 'Edit image',
    state,
    proposalId: state === 'awaiting_approval' ? 'prop-1' : null,
    runId: state === 'started' ? 'run-1' : null,
    outputs: [],
    effects: [],
  })

  test('never marks awaiting_approval program_run detail as failed', () => {
    const lastRun: NodeRun = {
      node_id: 'edit',
      state: 'failed',
      message: 'Approve this image run to continue.',
      detail: detail('awaiting_approval'),
      elapsed_ms: 12,
    }
    const look = nodeLook({
      nodeId: 'edit',
      patch: basePatch,
      status: { freshness: 'empty' },
      lastRun,
      running: false,
      titleOf: (id) => id,
    })
    expect(look.mark).toBe('awaiting_approval')
    expect(MARK_LABEL[look.mark]).toBe('Awaiting approval')
  })

  test('treats started program_run detail as running and parked as parked', () => {
    const startedRun: NodeRun = {
      node_id: 'edit',
      state: 'failed',
      message: 'Image run started.',
      detail: detail('started'),
      elapsed_ms: 8,
    }
    expect(
      nodeLook({
        nodeId: 'edit',
        patch: basePatch,
        status: { freshness: 'empty' },
        lastRun: startedRun,
        running: false,
        titleOf: (id) => id,
      }).mark,
    ).toBe('running')

    expect(
      nodeLook({
        nodeId: 'edit',
        patch: basePatch,
        status: { freshness: 'empty' },
        lastRun: undefined,
        pendingProgram: {
          kind: 'program_run',
          partId: null,
          nodeId: 'graph-1',
          programId: 'prog-1',
          name: 'Edit image',
          state: 'parked',
          proposalId: null,
          runId: 'run-1',
          outputs: [],
          effects: [],
        },
        running: false,
        titleOf: (id) => id,
      }).mark,
    ).toBe('parked')
  })
})

describe('R1: a pending request wins over a current picture', () => {
  const basePatch = patch({ nodes: [{ id: 'edit', op: 'edit.image' }] })
  const outputs = {
    out: [{ kind: 'image/png', body: { at: 'ref' as const, uri: 'asset:sha256:old' } }],
  }
  const current = { freshness: 'current' as const, outputs }
  const pending = (state: 'awaiting_approval' | 'running' | 'parked') => ({
    kind: 'program_run' as const,
    partId: null,
    nodeId: 'graph-1',
    programId: 'prog-1',
    name: 'Edit image',
    state,
    proposalId: null,
    runId: state === 'awaiting_approval' ? null : 'run-1',
    outputs: [],
    effects: [],
  })
  const look = (state: Parameters<typeof pending>[0]) =>
    nodeLook({
      nodeId: 'edit',
      patch: basePatch,
      status: current,
      lastRun: undefined,
      pendingProgram: pending(state),
      running: false,
      titleOf: (id) => id,
    })

  test.each([
    ['awaiting_approval', 'awaiting_approval'],
    ['running', 'running'],
    ['parked', 'parked'],
  ] as const)('a %s request on a current block marks it %s and keeps the old picture', (state, mark) => {
    const result = look(state)
    expect(result.mark).toBe(mark)
    expect(result.outputs).toEqual(outputs)
  })

  test('a failed forced run on a current block is shown as failed with its picture kept', () => {
    const result = nodeLook({
      nodeId: 'edit',
      patch: basePatch,
      status: current,
      lastRun: { node_id: 'edit', state: 'failed', message: 'The provider refused.', elapsed_ms: 3 },
      running: false,
      titleOf: (id) => id,
    })
    expect(result.mark).toBe('failed')
    expect(result.message).toBe('The provider refused.')
    expect(result.outputs).toEqual(outputs)
  })

  test('a stopped or finished run on a current block still reads Done', () => {
    for (const state of ['cancelled', 'done'] as const)
      expect(
        nodeLook({
          nodeId: 'edit',
          patch: basePatch,
          status: current,
          lastRun: { node_id: 'edit', state, elapsed_ms: 3 },
          running: false,
          titleOf: (id) => id,
        }).mark,
      ).toBe('done')
  })
})

describe('a granted request is starting, not waiting', () => {
  test('reads as running with its picture kept, not as Awaiting approval', () => {
    const look = nodeLook({
      nodeId: 'edit',
      patch: patch({ nodes: [{ id: 'edit', op: 'edit.image' }] }),
      status: { freshness: 'current' },
      lastRun: undefined,
      pendingProgram: {
        kind: 'program_run',
        partId: null,
        nodeId: 'graph-1',
        programId: 'prog-1',
        name: 'Edit image',
        state: 'awaiting_approval',
        proposalId: 'prop-1',
        runId: null,
        granted: true,
        outputs: [],
        effects: [],
      },
      running: false,
      titleOf: (id) => id,
    })
    expect(look.mark).toBe('running')
  })
})

describe('an interrupted run needs attention, it has not failed', () => {
  const pending = {
    kind: 'program_run' as const,
    partId: null,
    nodeId: 'graph-1',
    programId: 'prog-1',
    name: 'Edit image',
    state: 'interrupted' as const,
    proposalId: null,
    runId: 'run-1',
    outputs: [],
    effects: [],
  }
  test('reads as interrupted with the old picture kept, and ranks with the things to attend to', () => {
    const look = nodeLook({
      nodeId: 'edit',
      patch: patch({ nodes: [{ id: 'edit', op: 'edit.image' }] }),
      status: { freshness: 'current' },
      lastRun: undefined,
      pendingProgram: pending,
      running: false,
      titleOf: (id) => id,
    })
    expect(look.mark).toBe('interrupted')
    expect(look.mark).not.toBe('failed')
    expect(look.message).toMatch(/resume/i)
    expect(MARK_LABEL.interrupted).toBe('Interrupted')
    expect(canvasMark(['done', 'interrupted', 'stale'])).toBe('interrupted')
    expect(canvasMark(['failed', 'interrupted'])).toBe('interrupted')
  })
})
