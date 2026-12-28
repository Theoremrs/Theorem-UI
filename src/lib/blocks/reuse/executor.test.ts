// The composition runner by itself, with a leaf that adds one: what it refuses
// before running, and what members receive across steps and nesting.
import { describe, expect, test } from 'bun:test'
import { checkCompositionGraph, executeRevisionHeadless } from './executor'
import type {
  BlockPortSpec,
  BlockWireEdge,
  CompositionGraphSpec,
  LoadedBlock,
} from './types'

const port = (
  id: string,
  direction: 'in' | 'out',
  extra: Partial<BlockPortSpec> = {},
): BlockPortSpec => ({ id, direction, valueType: 'number', ...extra })

const block = (definitionId: string, extra: Partial<LoadedBlock> = {}) => ({
  definitionId,
  revisionId: 'r1',
  kind: 'headless_function' as const,
  executable: true,
  operations: [{ name: 'run' }],
  ports: [port('in', 'in'), port('out', 'out')],
  defaults: {},
  files: { 'index.js': '' },
  entryPoint: 'index.js',
  ...extra,
})

const wire = (
  from: string,
  to: string,
  extra: Partial<BlockWireEdge> = {},
): BlockWireEdge => ({
  id: `${from}>${to}`,
  fromNodeId: from,
  fromPort: 'out',
  toNodeId: to,
  toPort: 'in',
  ...extra,
})

const graph = (
  nodes: Record<string, string>,
  edges: BlockWireEdge[],
  extra: Partial<CompositionGraphSpec> = {},
): CompositionGraphSpec => ({
  compositionId: 'g',
  exportedOperation: 'run',
  nodes: Object.entries(nodes).map(([nodeId, definitionId]) => ({
    nodeId,
    definitionId,
    revisionId: 'r1',
  })),
  edges,
  ...extra,
})

const composed = (definitionId: string, of: CompositionGraphSpec) =>
  block(definitionId, { files: undefined, ports: [], compositionGraph: of })

const catalog = (...blocks: LoadedBlock[]) => ({
  getRevision: (id: string, revision: string) =>
    blocks.find((b) => b.definitionId === id && b.revisionId === revision),
})

/** Adds one to its input, or to the sum of its ports. */
const addOne = async ({ arg }: { arg: unknown }) => {
  const parts = typeof arg === 'number' ? [arg] : Object.values(arg as object)
  return { ok: true as const, value: parts.reduce((a: number, b) => a + b, 1) }
}

const run = (
  blocks: LoadedBlock[],
  id: string,
  input: unknown,
  options: Partial<Parameters<typeof executeRevisionHeadless>[3]> = {},
) =>
  executeRevisionHeadless(
    catalog(...blocks),
    { definitionId: id, revisionId: 'r1' },
    input,
    { runLeaf: addOne, ...options },
  )

const refused = (work: () => unknown) => {
  try {
    work()
  } catch (error) {
    return error as { code: string; details: Record<string, unknown> }
  }
  return undefined
}

describe('a graph is refused before it runs', () => {
  const resolver = catalog(
    block('inc'),
    block('metres', { ports: [port('in', 'in', { unit: 'm' })] }),
    block('text', { ports: [port('in', 'in', { valueType: 'text' })] }),
    block('round', { ports: [port('in', 'in', { shapeId: 'circle' })] }),
    block('square', { ports: [port('out', 'out', { shapeId: 'square' })] }),
    block('saved', { executable: false }),
  )
  test.each<[string, CompositionGraphSpec, string]>([
    ['a missing revision', graph({ a: 'gone' }, []), 'unknown_revision'],
    ['a member that cannot run', graph({ a: 'saved' }, []), 'not_executable'],
    [
      'a wire to nothing',
      graph({ a: 'inc' }, [wire('a', 'z')]),
      'invalid_composition',
    ],
    [
      'an unknown port',
      graph({ a: 'inc', b: 'inc' }, [wire('a', 'b', { toPort: 'x' })]),
      'port_type_mismatch',
    ],
    [
      'a wire into an output',
      graph({ a: 'inc', b: 'inc' }, [wire('a', 'b', { toPort: 'out' })]),
      'port_type_mismatch',
    ],
    [
      'another type',
      graph({ a: 'inc', b: 'text' }, [wire('a', 'b')]),
      'port_type_mismatch',
    ],
    [
      'another unit',
      graph({ a: 'inc', b: 'metres' }, [wire('a', 'b')]),
      'port_type_mismatch',
    ],
    [
      'another shape',
      graph({ a: 'square', b: 'round' }, [wire('a', 'b')]),
      'port_type_mismatch',
    ],
  ])('%s', (_name, spec, code) => {
    expect(refused(() => checkCompositionGraph(spec, resolver))?.code).toBe(
      code,
    )
  })

  test('a cycle names its whole path; a delay on it is accepted', () => {
    const loop = (delaySteps: number) =>
      graph({ a: 'inc', b: 'inc' }, [
        wire('a', 'b'),
        wire('b', 'a', { delaySteps }),
      ])
    expect(
      refused(() => checkCompositionGraph(loop(0), resolver)),
    ).toMatchObject({
      code: 'instantaneous_cycle',
      details: { cyclePath: ['a', 'b', 'a'] },
    })
    expect(checkCompositionGraph(loop(1), resolver).order).toEqual(['a', 'b'])
  })

  test('a converter joins ports that differ', () => {
    const spec = graph({ a: 'inc', b: 'metres' }, [
      wire('a', 'b', { converter: 'to-m' }),
    ])
    expect(checkCompositionGraph(spec, resolver).order).toEqual(['a', 'b'])
  })
})

describe('members', () => {
  test('a composition inside a composition runs in order and names each call', async () => {
    const inner = composed(
      'inner',
      graph({ a: 'inc', b: 'inc' }, [wire('a', 'b')]),
    )
    const outer = composed(
      'outer',
      graph({ x: 'inner', y: 'inc' }, [wire('x', 'y')]),
    )
    const done = await run([block('inc'), inner, outer], 'outer', 0)
    expect(done.output).toBe(3)
    expect(done.trace.map((entry) => entry.memberPath.join('/'))).toEqual([
      'outer',
      'outer/x',
      'outer/x/a',
      'outer/x/b',
      'outer/y',
    ])
  })

  test('a delayed wire gives its first value, then the step before', async () => {
    const counter = composed(
      'counter',
      graph({ a: 'inc' }, [
        wire('a', 'a', { delaySteps: 1, initialValue: 10 }),
      ]),
    )
    const done = await run([block('inc'), counter], 'counter', 0, { steps: 3 })
    expect(done.stepOutputs.map((step) => step.nodeOutputs.a)).toEqual([
      11, 12, 13,
    ])
  })

  test('a binding hands a member the part of the input it names', async () => {
    const bound = composed(
      'bound',
      graph({ a: 'inc' }, [], {
        inputBindings: [{ inputKey: 'n', toNodeId: 'a', toPort: 'in' }],
      }),
    )
    expect(
      (await run([block('inc'), bound], 'bound', { n: 4, m: 9 })).output,
    ).toBe(5)
  })

  test('a value member needs no code', async () => {
    const seven = block('seven', { kind: 'value', value: 7, files: undefined })
    const sum = composed(
      'sum',
      graph({ v: 'seven', a: 'inc' }, [wire('v', 'a')]),
    )
    expect((await run([block('inc'), seven, sum], 'sum', null)).output).toBe(8)
  })

  test('a failing member ends the run and says which', async () => {
    const chain = composed(
      'chain',
      graph({ a: 'inc', b: 'inc' }, [wire('a', 'b')]),
    )
    let calls = 0
    const failed = run([block('inc'), chain], 'chain', 0, {
      runLeaf: async () => {
        calls += 1
        return { ok: false, error: 'boom' }
      },
    })
    await expect(failed).rejects.toMatchObject({
      code: 'child_step_failed',
      details: { memberPath: ['chain', 'a'] },
    })
    expect(calls).toBe(1)
  })
})

describe('limits', () => {
  test('steps, nesting and fan-out are bounded, and a limit is not a member failure', async () => {
    const self = composed('self', graph({ again: 'self' }, []))
    await expect(run([self], 'self', 0)).rejects.toMatchObject({
      code: 'resource_limit_exceeded',
      details: { limitKind: 'recursion' },
    })
    const one = composed('one', graph({ a: 'inc' }, []))
    await expect(
      run([block('inc'), one], 'one', 0, { steps: 257 }),
    ).rejects.toMatchObject({
      details: { limitKind: 'steps' },
    })
    const pair = composed(
      'pair',
      graph({ a: 'inc', b: 'inc' }, [wire('a', 'b')]),
    )
    await expect(
      run([block('inc'), pair], 'pair', 0, { steps: 129 }),
    ).rejects.toMatchObject({
      details: { limitKind: 'steps', used: 257 },
    })
    const wide = composed(
      'wide',
      graph(
        { a: 'inc', b: 'inc' },
        Array.from({ length: 65 }, (_, n) => wire('a', 'b', { id: `w${n}` })),
      ),
    )
    await expect(run([block('inc'), wide], 'wide', 0)).rejects.toMatchObject({
      details: { limitKind: 'fanout' },
    })
  })

  test('nothing runs once the run is cancelled', async () => {
    let calls = 0
    const controller = new AbortController()
    controller.abort()
    await expect(
      run([block('inc')], 'inc', 0, {
        signal: controller.signal,
        runLeaf: async (task) => {
          calls += 1
          return addOne(task)
        },
      }),
    ).rejects.toMatchObject({ code: 'cancelled_or_stale_epoch' })
    expect(calls).toBe(0)
  })
})
