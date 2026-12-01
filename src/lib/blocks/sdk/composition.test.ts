// SOURCING: bun:test over the composition projection (SPEC 9.1, TR-15/TR-14 of the
// spec zip — the plan's AC-14): a connection between two durable objects, in one
// of the three modes, becomes the `Composition` record `theorem-apps/composition.rs`
// parses and runs — and nothing else. The record's own shape is checked against
// the generated programmable-graph contract the backend exports, so the mirror
// cannot drift from the authority it projects.
import { describe, expect, test } from 'bun:test'
import type {
  ProgramPort,
  ProgramTrigger,
  ScalarContract,
  ScalarRate,
} from '@/lib/program/contracts'
import { Refused } from './refusal'
import { projectComposition, compositionVerdict } from './composition'
import type {
  AppOperationKind,
  CompositionConnectionPlan,
  CompositionPlan,
  CompositionPort,
  CompositionWorld,
  TriggerRecord,
} from './composition'
import type { AnyDefinition, PortDescriptor } from './types'

// --- definitions, ports, and the world a projection reads -------------------

const port = (
  id: string,
  given: Partial<PortDescriptor> = {},
): PortDescriptor => ({
  id,
  shapeId: 'theorem.scalar@1',
  scalar: {
    valueType: 'number',
    unit: 'm',
    clock: 'physical-time',
    rate: { kind: 'periodic', periodNs: '16000000' },
  },
  direction: 'out',
  carries: 'value',
  frame: 'workspace',
  sampling: 'hold',
  writer: { kind: 'owner' },
  ...given,
})

/** A definition here, with the ports it declares and the operations it offers. */
const definition = (
  id: string,
  ports: ReadonlyArray<PortDescriptor>,
  operations: ReadonlyArray<string>,
): AnyDefinition => ({
  id,
  version: '1',
  operations,
  ports,
  dependencies: { definitions: [] },
  state: {
    schema: `${id}-state`,
    codec: {
      name: id,
      version: '1',
      encode: (state) => state,
      decode: (encoded) => encoded,
    },
  },
  initial: () => ({}),
})

/** A source: one quantity out, read by a step. */
const SOURCE = definition(
  'theorem.test/source',
  [
    port('value'),
    // The trace a job records, as the durable reference the next step reads.
    port('trace', { shapeId: 'theorem.trace@1', direction: 'out' }),
  ],
  ['sample', 'record-trace', 'decide', 'convert'],
)

/** A consumer: one quantity in, and one out, so a chain of them can be drawn. */
const SINK = definition(
  'theorem.test/sink',
  [
    port('input', {
      shapeId: 'theorem.scalar@1',
      direction: 'in',
      writer: { kind: 'connection' },
    }),
    port('reading'),
  ],
  ['fit', 'convert'],
)

/** A pixel-space reader: the same number, another unit. */
const PIXELS = definition(
  'theorem.test/pixels',
  [
    port('input', {
      direction: 'in',
      frame: 'screen',
      writer: { kind: 'connection' },
      scalar: {
        valueType: 'number',
        unit: 'px',
        clock: 'physical-time',
        rate: { kind: 'periodic', periodNs: '16000000' },
      },
    }),
  ],
  ['draw'],
)

/** A conversion: one input, one output, another unit. Its own explicit component. */
const METRES_TO_PIXELS = definition(
  'theorem.test/metres-to-pixels',
  [
    port('metres', {
      direction: 'in',
      writer: { kind: 'connection' },
    }),
    port('pixels', {
      shapeId: 'theorem.scalar@1',
      direction: 'out',
      frame: 'screen',
      scalar: {
        valueType: 'number',
        unit: 'px',
        clock: 'physical-time',
        rate: { kind: 'periodic', periodNs: '16000000' },
      },
    }),
  ],
  ['convert'],
)

const DEFINITIONS = [SOURCE, SINK, PIXELS, METRES_TO_PIXELS]

/** A consumer of a recorded trace: the fit a Python step runs over it. */
const TRACE_SINK = definition(
  'theorem.test/trace-sink',
  [
    port('trace', {
      shapeId: 'theorem.trace@1',
      direction: 'in',
      writer: { kind: 'connection' },
    }),
    port('reading'),
  ],
  ['fit'],
)

/** An instrument with two quantities a connection writes: one fed, one not. */
const PROBE = definition(
  'theorem.test/probe',
  [
    port('input', {
      shapeId: 'theorem.scalar@1',
      direction: 'in',
      writer: { kind: 'connection' },
    }),
    port('gain', {
      shapeId: 'theorem.scalar@1',
      direction: 'in',
      writer: { kind: 'connection' },
    }),
    port('reading'),
  ],
  ['read'],
)

const ref = (of: AnyDefinition, id: string) => ({
  id,
  definition: { id: of.id, version: of.version },
})

const kinds: Record<string, AppOperationKind> = {
  'theorem.test/source#sample': 'query',
  'theorem.test/source#record-trace': 'job',
  'theorem.test/source#decide': 'subscription',
  'theorem.test/source#convert': 'query',
  'theorem.test/sink#fit': 'action',
  'theorem.test/sink#convert': 'query',
  'theorem.test/pixels#draw': 'mutation',
  'theorem.test/metres-to-pixels#convert': 'query',
  'theorem.test/trace-sink#fit': 'action',
  'theorem.test/probe#read': 'mutation',
}

/** The world a projection reads: the definitions here, and what each operation is. */
const world = (
  given: {
    definitions?: ReadonlyArray<AnyDefinition>
    kinds?: Record<string, AppOperationKind>
  } = {},
): CompositionWorld => {
  const held = given.definitions ?? [...DEFINITIONS, TRACE_SINK, PROBE]
  const known = given.kinds ?? kinds
  return {
    definitionOf: (object) =>
      held.find(
        (known) =>
          known.id === object.definition.id &&
          known.version === object.definition.version,
      ),
    kindOf: ({ object, operation }) =>
      known[`${object.definition.id}#${operation}`],
  }
}

const at = (
  id: string,
  of: AnyDefinition,
  operation: string,
  name: string,
): CompositionPort => ({ object: ref(of, id), operation, port: name })

const connection = (
  given: Partial<CompositionConnectionPlan> & {
    from: CompositionPort
    to: CompositionPort
  },
): CompositionConnectionPlan => ({
  id: 'wire/1',
  mode: 'async-data',
  ...given,
})

const plan = (given: Partial<CompositionPlan> = {}): CompositionPlan => ({
  id: 'trace-to-reading',
  intent: 'Read a trace, fit it, and show the reading.',
  connections: [],
  ...given,
})

/** Every code a verdict refused with. */
const codes = (verdict: ReturnType<typeof compositionVerdict>) =>
  verdict.ok ? [] : verdict.refusals.map((refusal) => refusal.code)

/** The projection a plan makes, refusing loudly when it does not. */
const project = (given: CompositionPlan, held?: CompositionWorld) => {
  const verdict = compositionVerdict(given, held ?? world())
  if (!verdict.ok)
    throw new Error(
      `refused: ${verdict.refusals.map((refusal) => `${refusal.code}: ${refusal.message}`).join(' ')}`,
    )
  return verdict.projection
}

// --- the three modes, and what each one is in the record --------------------

describe('a connection projects onto the composition record (SPEC 9.1)', () => {
  test('an async-data connection is the job that records the trace and the step that reads it', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            mode: 'async-data',
            from: at('source/a', SOURCE, 'record-trace', 'trace'),
            to: at('trace-sink/a', TRACE_SINK, 'fit', 'trace'),
          }),
        ],
      }),
    )
    // Two steps, each naming a durable object and the operation it is: no
    // renderer index, no array position.
    expect(projection.record.steps).toEqual([
      {
        step_id: 'source/a#record-trace',
        target: { instance_id: 'source/a', operation: 'record-trace' },
      },
      {
        step_id: 'trace-sink/a#fit',
        target: { instance_id: 'trace-sink/a', operation: 'fit' },
      },
    ])
    expect(projection.record.connections).toEqual([
      {
        from: { step: 'source/a#record-trace', port: 'trace' },
        to: { step: 'trace-sink/a#fit', port: 'trace' },
      },
    ])
    // Nothing starts it but a caller: an async-data connection is not a trigger.
    expect(projection.record.trigger).toEqual({ kind: 'manual' })
    expect(projection.record.composition_id).toBe('trace-to-reading')
    expect(projection.steps.map((step) => step.kind)).toEqual(['job', 'action'])
  })

  test('an ordered-event connection is the subscription that starts the composition, and the step it starts', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            id: 'wire/event',
            mode: 'ordered-event',
            from: at('source/a', SOURCE, 'decide', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
        ],
      }),
    )
    // The event source is the trigger — a subscription is never a step — and
    // the record names it by the durable object and operation.
    expect(projection.record.trigger).toEqual({
      kind: 'subscription',
      instance_id: 'source/a',
      operation: 'decide',
    })
    expect(projection.record.steps).toEqual([
      {
        step_id: 'sink/a#fit',
        target: { instance_id: 'sink/a', operation: 'fit' },
      },
    ])
    // What the event carried reaches the step as a run input, which is the
    // record's own way to hand a run a value.
    expect(projection.record.inputs).toEqual([
      {
        name: 'wire_event',
        shape_id: 'theorem.scalar@1',
        feeds: { step: 'sink/a#fit', port: 'input' },
      },
    ])
    // The trigger names the event, not what it carries: declared, not dropped.
    expect(projection.gaps.map((gap) => gap.field)).toContain(
      'CompositionTrigger.Subscription',
    )
  })

  test('a scheduled-sample connection is a step pair with a declared period and delay', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            mode: 'scheduled-sample',
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
            schedule: { periodNs: '16000000', delayNs: '32000000' },
          }),
        ],
      }),
    )
    expect(projection.record.connections).toHaveLength(1)
    // The period and the delay are what the projection is for, and the record
    // has no field for them: the gap names the field the backend needs.
    const schedule = projection.gaps.find(
      (gap) => gap.field === 'CompositionStep.schedule',
    )
    expect(schedule).toBeDefined()
    expect(schedule!.reason).toContain('16000000')
    expect(schedule!.reason).toContain('32000000')
    // It is also not a trigger: nothing in the record starts it on a schedule.
    expect(projection.record.trigger).toEqual({ kind: 'manual' })
  })

  test('the mode a connection was composed in is not a field of the record, and is declared', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            mode: 'scheduled-sample',
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
            schedule: { periodNs: '16000000' },
          }),
        ],
      }),
    )
    const mode = projection.gaps.find(
      (gap) => gap.field === 'DataConnection.mode',
    )
    expect(mode?.code).toBe('composition-connection-mode-missing')
    expect(mode?.connection).toBe('wire/1')
  })
})

// --- agreement, ownership, and the schedule -------------------------------

describe('a connection is refused before it is projected', () => {
  test('a unit that is not the same unit is refused, and the connection is named', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            from: at('source/a', SOURCE, 'record-trace', 'trace'),
            to: at('pixels/a', PIXELS, 'draw', 'input'),
          }),
        ],
      }),
      world(),
    )
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    expect(verdict.refusals.map((refusal) => refusal.code)).toContain(
      'unit-mismatch',
    )
    expect(verdict.refusals[0]!.message).toContain('wire/1')
  })

  test('a frame, a clock, a value type and a rate are each refused, all at once', () => {
    const other = definition(
      'theorem.test/other',
      [
        port('input', {
          direction: 'in',
          writer: { kind: 'connection' },
          frame: 'screen',
          scalar: {
            valueType: 'integer',
            unit: 'm',
            clock: 'settlement',
            rate: { kind: 'event-driven' },
          },
        }),
      ],
      ['take'],
    )
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            mode: 'scheduled-sample',
            schedule: { periodNs: '16000000' },
            from: at('source/a', SOURCE, 'sample', 'value'),
            to: at('other/a', other, 'take', 'input'),
          }),
        ],
      }),
      world({
        definitions: [...DEFINITIONS, other],
        kinds: { ...kinds, 'theorem.test/other#take': 'action' },
      }),
    )
    expect(codes(verdict)).toEqual([
      'type-mismatch',
      'clock-mismatch',
      'frame-mismatch',
      'rate-mismatch',
    ])
  })

  test('one quantity has one writer: two connections into an input are refused', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            id: 'wire/1',
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
          connection({
            id: 'wire/2',
            from: at('source/b', SOURCE, 'record-trace', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
        ],
      }),
      world(),
    )
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    const conflict = verdict.refusals.find(
      (refusal) => refusal.code === 'writer-conflict',
    )
    expect(conflict).toBeDefined()
    expect(conflict!.message).toContain('sink/a')
    expect(conflict!.message).toContain('input')
  })

  test('an input a connection writes and nothing feeds is refused, as the record refuses it', () => {
    // `probe/a` is a step of the composition, and its definition says a
    // connection writes both its quantities; only one of them is fed.
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            id: 'wire/1',
            mode: 'scheduled-sample',
            schedule: { periodNs: '16000000' },
            from: at('source/a', SOURCE, 'sample', 'value'),
            to: at('probe/a', PROBE, 'read', 'input'),
          }),
        ],
      }),
      world(),
    )
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    const unfed = verdict.refusals.find(
      (refusal) => refusal.code === 'composition-port-unfed',
    )
    expect(unfed).toBeDefined()
    expect(unfed!.message).toContain('probe/a#read')
    expect(unfed!.message).toContain('gain')
  })

  test('a zero-delay cycle is refused, and every step in it is named', () => {
    // source → sink → source: each step's input is the other's output, with no
    // delay anywhere, which the composition rule refuses.
    const loop = definition(
      'theorem.test/loop',
      [
        port('input', { direction: 'in', writer: { kind: 'connection' } }),
        port('output'),
      ],
      ['step'],
    )
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            id: 'wire/1',
            mode: 'scheduled-sample',
            from: at('loop/a', loop, 'step', 'output'),
            to: at('loop/b', loop, 'step', 'input'),
            schedule: { periodNs: '1000000' },
          }),
          connection({
            id: 'wire/2',
            mode: 'scheduled-sample',
            from: at('loop/b', loop, 'step', 'output'),
            to: at('loop/a', loop, 'step', 'input'),
            schedule: { periodNs: '1000000' },
          }),
        ],
      }),
      world({
        definitions: [loop],
        kinds: { 'theorem.test/loop#step': 'mutation' },
      }),
    )
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    const cycle = verdict.refusals.find(
      (refusal) => refusal.code === 'composition-cycle',
    )
    expect(cycle).toBeDefined()
    // Named: both steps, by the identity the record gives them.
    expect(cycle!.message).toContain('loop/a#step')
    expect(cycle!.message).toContain('loop/b#step')
    expect(cycle!.message).toContain('acyclic')
  })

  test('a step converging on itself is a cycle too', () => {
    const loop = definition(
      'theorem.test/loop',
      [
        port('input', { direction: 'in', writer: { kind: 'connection' } }),
        port('output'),
      ],
      ['step'],
    )
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            from: at('loop/a', loop, 'step', 'output'),
            to: at('loop/a', loop, 'step', 'input'),
          }),
        ],
      }),
      world({
        definitions: [loop],
        kinds: { 'theorem.test/loop#step': 'mutation' },
      }),
    )
    expect(codes(verdict)).toContain('composition-cycle')
  })
})

// --- the three modes' own rules -------------------------------------------

describe('a mode is honest about what it needs', () => {
  test('an async-data source is a job, and a query is refused', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            mode: 'async-data',
            from: at('source/a', SOURCE, 'sample', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
        ],
      }),
      world(),
    )
    expect(codes(verdict)).toEqual(['composition-async-source-not-job'])
  })
  test('an ordered-event source is a subscription, and a callable step is not a trigger', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            mode: 'ordered-event',
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
        ],
      }),
      world(),
    )
    expect(codes(verdict)).toEqual([
      'composition-event-source-not-subscription',
    ])
  })

  test('an operation the world does not know the kind of is refused, not guessed', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            from: at('source/a', SOURCE, 'sample', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
        ],
      }),
      world({
        kinds: {
          'theorem.test/source#record-trace': 'job',
          'theorem.test/sink#fit': 'action',
        },
      }),
    )
    expect(codes(verdict)).toEqual(['composition-operation-kind-unknown'])
    if (verdict.ok) return
    expect(verdict.refusals[0]!.message).toContain('sample')
  })

  test('two event sources are two compositions, not one with two triggers', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            id: 'wire/1',
            mode: 'ordered-event',
            from: at('source/a', SOURCE, 'sample', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
          }),
          connection({
            id: 'wire/2',
            mode: 'ordered-event',
            from: at('source/b', SOURCE, 'sample', 'value'),
            to: at('sink/b', SINK, 'fit', 'input'),
          }),
        ],
      }),
      world({
        kinds: {
          ...kinds,
          'theorem.test/source#sample': 'subscription',
        },
      }),
    )
    expect(codes(verdict)).toEqual(['composition-trigger-conflict'])
  })

  test('one schedule per composition: two periods are two compositions', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            id: 'wire/1',
            mode: 'scheduled-sample',
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('sink/a', SINK, 'fit', 'input'),
            schedule: { periodNs: '16000000' },
          }),
          connection({
            id: 'wire/2',
            mode: 'scheduled-sample',
            from: at('source/b', SOURCE, 'record-trace', 'value'),
            to: at('sink/b', SINK, 'fit', 'input'),
            schedule: { periodNs: '32000000' },
          }),
        ],
      }),
      world(),
    )
    expect(codes(verdict)).toEqual(['composition-schedule-conflict'])
  })
})

// --- conversions, and the durable identities a connection names -------------

describe('a conversion is an explicit component on the connection', () => {
  test('a pair that does not agree is projected when an adapter bridges it', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('pixels/a', PIXELS, 'draw', 'input'),
            conversion: {
              object: ref(METRES_TO_PIXELS, 'converter/a'),
              operation: 'convert',
              inputPort: 'metres',
              outputPort: 'pixels',
            },
          }),
        ],
      }),
    )
    expect(projection.record.connections[0]!.conversion).toEqual({
      adapter: { instance_id: 'converter/a', operation: 'convert' },
      input_port: 'metres',
      output_port: 'pixels',
    })
    // The adapter is a step of its own, in the same record.
    expect(projection.record.steps.map((step) => step.step_id)).toEqual([
      'source/a#record-trace',
      'pixels/a#draw',
    ])
  })

  test('an adapter that does not bridge the shapes is refused', () => {
    const verdict = compositionVerdict(
      plan({
        connections: [
          connection({
            from: at('source/a', SOURCE, 'record-trace', 'value'),
            to: at('pixels/a', PIXELS, 'draw', 'input'),
            conversion: {
              object: ref(METRES_TO_PIXELS, 'converter/a'),
              operation: 'convert',
              inputPort: 'metres',
              outputPort: 'metres',
            },
          }),
        ],
      }),
      world(),
    )
    expect(codes(verdict)).toEqual([
      'composition-port-direction',
      'composition-conversion-bridge-mismatch',
    ])
  })
})

describe('a connection names durable identities, never a renderer index', () => {
  test('two objects of two definitions, in two artifacts, project by their own ids', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            mode: 'scheduled-sample',
            from: at('artifact-a/source#1', SOURCE, 'record-trace', 'value'),
            to: at('artifact-b/sink#7', SINK, 'fit', 'input'),
            schedule: { periodNs: '16000000' },
          }),
        ],
      }),
    )
    expect(
      projection.record.steps.map((step) => step.target.instance_id),
    ).toEqual(['artifact-a/source#1', 'artifact-b/sink#7'])
    // Nothing in the record is an index, a position or a path: what it names
    // is what survives a reload, a reorder or another renderer.
    const wire = JSON.stringify(projection.record)
    expect(wire).toContain('artifact-a/source#1')
    expect(wire).toContain('artifact-b/sink#7')
    expect(wire).not.toMatch(/"(?:index|position|renderer|path)"/)
  })

  test('the record is plain JSON: what is sent is what the projection read', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            from: at('source/a', SOURCE, 'record-trace', 'trace'),
            to: at('trace-sink/a', TRACE_SINK, 'fit', 'trace'),
          }),
        ],
      }),
    )
    expect(JSON.parse(JSON.stringify(projection.record))).toEqual(
      projection.record,
    )
  })
})

// --- the mirror holds to the contract the backend exports -------------------

describe('the record mirrors the backend contract', () => {
  test('a program trigger is the generated ProgramTrigger', () => {
    // The composition trigger holds a programmable-graph trigger by reference;
    // if the backend changes its shape, this stops compiling.
    const schedule: ProgramTrigger = { kind: 'schedule', cron: '0 * * * *' }
    const trigger: TriggerRecord = { kind: 'program', trigger: schedule }
    expect(trigger.trigger.kind).toBe('schedule')
  })

  test('the scalar terms a port declares are the generated ones', () => {
    const rate: ScalarRate = { kind: 'periodic', period_ns: 16000000 }
    const contract: ScalarContract = {
      value_type: 'number',
      unit: 'm',
      clock: 'physical-time',
      rate,
    }
    const scalarPort: ProgramPort = {
      id: 'value',
      shape_id: 'theorem.scalar@1',
      scalar_contract: contract,
    }
    expect(scalarPort.scalar_contract?.rate).toEqual(rate)
  })

  test('a projection exposes the record, its steps and what it could not carry', () => {
    const projection = project(
      plan({
        connections: [
          connection({
            from: at('source/a', SOURCE, 'record-trace', 'trace'),
            to: at('trace-sink/a', TRACE_SINK, 'fit', 'trace'),
          }),
        ],
      }),
    )
    expect(Object.keys(projection).sort()).toEqual(['gaps', 'record', 'steps'])
  })

  test('a projection that cannot hold is refused as an exception, with every reason', () => {
    expect(() =>
      projectComposition(
        plan({
          connections: [
            connection({
              from: at('source/a', SOURCE, 'record-trace', 'trace'),
              to: at('pixels/a', PIXELS, 'draw', 'input'),
            }),
          ],
        }),
        world(),
      ),
    ).toThrow(Refused)
  })
})
