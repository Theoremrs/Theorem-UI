// SOURCING: bun:test over coupled.ts (SPEC 9.1/TR-15 — the plan's AC-15) over
// a real `Construction`, the real composition projection, the real science
// binding and a compute fake that keeps the backend's job rules. The engine is
// a bench of one count, stepped only through the coupling: what the tests here
// establish is that a boundary is stepped once, that a completion is associated
// with the boundary that asked for it, and that neither a renderer nor a game
// runtime can make a boundary happen twice.
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_RUNTIME_SCHEMA, digestOf } from '@theorem/runtime'
import type { ArtifactSourceRef, RunRef } from '@theorem/runtime'
import { Construction } from './construction'
import { Coupling, boundaryCounts } from './coupled'
import type { Boundary, CoupledStepper } from './coupled'
import { compositionVerdict, projectComposition } from './composition'
import type {
  AppOperationKind,
  CompositionPlan,
  CompositionPort,
  CompositionWorld,
} from './composition'
import type { ModelView, Sample, SampledState } from './adapters/contract'
import { modelView } from './adapters/contract'
import { Science } from './science'
import type { JobView } from './science'
import type { SemanticCall, SemanticOperation } from './operations'
import { Refused } from './refusal'
import type {
  AnyDefinition,
  ComponentDefinition,
  PortDescriptor,
} from './types'

// --- three components: the bench, the instrument, the analysis -------------

const SOURCE: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'coupled-bench',
  position: '1',
  contentDigest: 'sha256:coupled-bench',
}

/** The three operations' own names: what a definition declares and an act calls. */
const STEP = 'bench.step'
const OBSERVE = 'probe.observe'
const MEASURE = 'probe.measure'
const FIT = 'analysis.fit'
const CONVERT_OP = 'metres-to-pixels.convert'

const METRE = {
  valueType: 'number' as const,
  unit: 'm',
  clock: 'physical-time',
  rate: { kind: 'periodic' as const, periodNs: '2000000000' },
}

const READING = {
  valueType: 'number' as const,
  unit: '1',
  clock: 'physical-time',
  rate: { kind: 'event-driven' as const },
}

const port = (
  id: string,
  given: Partial<PortDescriptor> = {},
): PortDescriptor => ({
  id,
  shapeId: 'theorem.scalar@1',
  scalar: METRE,
  direction: 'out',
  carries: 'value',
  frame: 'workspace',
  sampling: 'hold',
  writer: { kind: 'owner' },
  ...given,
})

const definition = (
  id: string,
  ports: ReadonlyArray<PortDescriptor>,
  operations: ReadonlyArray<string>,
  initial: unknown,
): ComponentDefinition<unknown> => ({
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
  initial: () => structuredClone(initial),
})

/** The physical world's component: one quantity out, one count in its state. */
const BENCH = definition(
  'theorem.test/bench',
  [port('position', { frame: 'workspace' })],
  [STEP],
  { count: 0 },
)

/** The measurement instrument: the physical reading in, a settled reading out. */
const PROBE = definition(
  'theorem.test/probe',
  [
    port('input', { direction: 'in', writer: { kind: 'connection' } }),
    port('reading'),
    port('measurement', {
      shapeId: 'theorem.reading@1',
      scalar: READING,
      direction: 'in',
      frame: undefined,
      writer: { kind: 'connection' },
    }),
  ],
  [OBSERVE, MEASURE],
  { reading: null, measurement: null },
)

/** The asynchronous analysis: a Job, whose output is the reading it fitted. */
const ANALYSIS = definition(
  'theorem.test/analysis',
  [
    port('trace', { direction: 'in', writer: { kind: 'connection' } }),
    port('reading', {
      shapeId: 'theorem.reading@1',
      scalar: READING,
      frame: undefined,
    }),
  ],
  [FIT],
  { fitted: null },
)

/** A conversion component, for the explicit path across two units. */
const CONVERT = definition(
  'theorem.test/metres-to-pixels',
  [
    port('metres', { direction: 'in', writer: { kind: 'connection' } }),
    port('pixels', {
      shapeId: 'theorem.scalar@1',
      direction: 'out',
      frame: 'screen',
      scalar: { ...METRE, unit: 'px' },
    }),
  ],
  [CONVERT_OP],
  {},
)

const KINDS: Readonly<Record<string, AppOperationKind>> = {
  [`${BENCH.id}#${STEP}`]: 'mutation',
  [`${PROBE.id}#${OBSERVE}`]: 'mutation',
  [`${PROBE.id}#${MEASURE}`]: 'action',
  [`${ANALYSIS.id}#${FIT}`]: 'job',
  [`${CONVERT.id}#${CONVERT_OP}`]: 'query',
}

const world: CompositionWorld = {
  definitionOf: (object) =>
    [BENCH, PROBE, ANALYSIS, CONVERT].find(
      (each) =>
        each.id === object.definition.id &&
        each.version === object.definition.version,
    ),
  kindOf: ({ object, operation }) =>
    KINDS[`${object.definition.id}#${operation}`],
}

// --- the instrument's own operations --------------------------------------

interface ProbeState {
  reading: number | null
  measurement: number | null
}

const observe: SemanticOperation<{ value: number }> = {
  name: OBSERVE,
  version: '1',
  summary: 'Writes the value the bench showed at a boundary into the probe.',
  effect: 'intervention',
  target: PROBE.id,
  input: {
    type: 'object',
    required: ['value'],
    additionalProperties: false,
    properties: { value: { type: 'number' } },
  },
  output: {
    type: 'object',
    description: 'The probe, showing the value it was given.',
  },
  representation: { schema: 'theorem.test/probe-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun'],
  accepts: (input): input is SemanticCall<{ value: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { ...(call.state as ProbeState), reading: call.args.value },
  }),
}

const measure: SemanticOperation<{ value: number }> = {
  name: MEASURE,
  version: '1',
  summary: 'Records what the analysis fitted from a boundary’s trace.',
  effect: 'observation',
  target: PROBE.id,
  input: {
    type: 'object',
    required: ['value'],
    additionalProperties: false,
    properties: { value: {} },
  },
  output: {
    type: 'object',
    description: 'The probe, with the reading it recorded.',
  },
  representation: { schema: 'theorem.test/probe-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['reopen'],
  accepts: (input): input is SemanticCall<{ value: number }> =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { ...(call.state as ProbeState), measurement: call.args.value },
  }),
}

// --- the run, the bench, and the plan -------------------------------------

const RUN: RunRef = {
  schema: ARTIFACT_RUNTIME_SCHEMA,
  id: 'run/bench',
  source: SOURCE,
  engine: {
    kind: 'theorem.test/bench',
    version: '1',
    adapter: { schema: 'theorem.adapters/1', version: '1' },
    observation: { schema: 'theorem.test/bench-state/1', version: '1' },
    capabilities: ['step', 'inspect'],
  },
  domains: ['physical-time'],
  // One count is half a second; the plan's two-second period is four of them.
  axes: {
    'physical-time': { unit: 's', scale: { numerator: '1', denominator: '2' } },
  },
  reproducibility: 'deterministic',
}

const BENCH_REF = { id: 'bench/a', definition: { id: BENCH.id, version: '1' } }

/** The bench as the coupling drives it: one count is one sample. */
class Bench implements CoupledStepper {
  steps = '0'
  private readonly samples: Array<Sample> = []

  latest(): Sample | undefined {
    return this.samples.at(-1)
  }

  async step(count = '1'): Promise<Sample> {
    return this.advance(BigInt(count))
  }

  /** A game runtime's own loop: it advances the engine without the coupling. */
  async tick(count = '1'): Promise<Sample> {
    return this.advance(BigInt(count))
  }

  private async advance(count: bigint): Promise<Sample> {
    const reached = BigInt(this.steps) + count
    this.steps = String(reached)
    const state: SampledState = {
      objects: [
        {
          id: BENCH_REF.id,
          definition: BENCH_REF.definition,
          // One count moves the bench half a metre: the physical output.
          state: { count: Number(reached), position: Number(reached) / 2 },
        },
      ],
    }
    const sample: Sample = {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: RUN.id,
        index: String(this.samples.length),
        domain: 'physical-time',
        time: String(reached),
        stateDigest: await digestOf({ count: String(reached) }),
      },
      state,
    }
    this.samples.push(sample)
    return sample
  }
}

const at = (
  id: string,
  of: AnyDefinition,
  operation: string,
  name: string,
): CompositionPort => ({
  object: { id, definition: { id: of.id, version: of.version } },
  operation,
  port: name,
})

/** The live plan: the bench's output feeds an instrument and an analysis. */
const plan = (given: Partial<CompositionPlan> = {}): CompositionPlan => ({
  id: 'bench-to-reading',
  intent: 'Measure the bench at each boundary and fit the trace it left.',
  connections: [
    {
      id: 'wire/meter',
      mode: 'scheduled-sample',
      schedule: { periodNs: '2000000000' },
      from: at('bench/a', BENCH, STEP, 'position'),
      to: at('probe/a', PROBE, OBSERVE, 'input'),
    },
    {
      id: 'wire/trace',
      mode: 'scheduled-sample',
      schedule: { periodNs: '2000000000' },
      from: at('bench/a', BENCH, STEP, 'position'),
      to: at('analysis/a', ANALYSIS, FIT, 'trace'),
    },
    {
      id: 'wire/fit',
      mode: 'async-data',
      from: at('analysis/a', ANALYSIS, FIT, 'reading'),
      to: at('probe/a', PROBE, MEASURE, 'measurement'),
    },
  ],
  ...given,
})

const PROBE_REF = { id: 'probe/a', definition: { id: PROBE.id, version: '1' } }

/** A scene: the bench's own object and the instrument, with their operations. */
function scene(): { construction: Construction; view: ModelView } {
  const construction = new Construction({
    definitions: [BENCH, PROBE, ANALYSIS, CONVERT],
    source: SOURCE,
  })
  construction.define(observe)
  construction.define(measure)
  construction.instantiate({
    id: BENCH_REF.id,
    definition: BENCH_REF.definition,
  })
  construction.instantiate({
    id: PROBE_REF.id,
    definition: PROBE_REF.definition,
  })
  construction.instantiate({
    id: 'analysis/a',
    definition: { id: ANALYSIS.id, version: '1' },
  })
  construction.instantiate({
    id: 'converter/a',
    definition: { id: CONVERT.id, version: '1' },
  })
  return { construction, view: modelView(construction) }
}

// --- the compute fake -----------------------------------------------------

function backend() {
  const jobs = new Map<string, { id: string; state: string; view: JobView }>()
  const calls: Array<Record<string, unknown>> = []
  let started = 0
  const settle = (id: string, result: unknown) => {
    const held = jobs.get(id)
    if (!held || held.state === 'cancelled') return
    held.state = 'succeeded'
    held.view = {
      ...held.view,
      state: 'succeeded',
      result,
      outputs: [
        {
          name: 'trace.json',
          bytes: 12,
          media_type: 'application/json',
          digest: 'sha256:trace',
          ref: { job: id, output: 'trace.json' },
        },
      ],
    }
  }
  const call = async (body: Record<string, unknown>) => {
    calls.push(body)
    const action = String(body.action)
    if (action === 'submit') {
      const id = `cj_${++started}`
      const held = { id, state: 'running', view: { id, state: 'running' } }
      jobs.set(id, held)
      return held.view
    }
    const id = String(body.job)
    const held = jobs.get(id)
    if (!held)
      throw Object.assign(new Error(`no job ${id}`), {
        status: 404,
        code: 'not_found',
      })
    if (action === 'status' || action === 'result') return held.view
    if (action === 'cancel') {
      if (held.state !== 'succeeded' && held.state !== 'failed') {
        held.state = 'cancelled'
        held.view = { ...held.view, state: 'cancelled' }
      }
      return held.view
    }
    if (action === 'receipt')
      return {
        job: id,
        environment: {
          id: 'scientific',
          python_version: '3.13.12',
          lock_digest: 'sha256:lock',
          extras: [],
          requirements: [],
        },
        inputs: [],
      }
    throw new Error(`the fake backend has no ${action}`)
  }
  const output = async (job: string, name: string) => {
    if (!(jobs.get(job)?.view.outputs ?? []).some((each) => each.name === name))
      throw new Error(`job ${job} has no output ${name}`)
    return { bytes: new Uint8Array([123, 125]), mediaType: 'application/json' }
  }
  return { jobs, calls, call, output, settle }
}

/** The coupled model: a scene, a bench, a science binding and the plan. */
async function coupled(
  given: {
    plan?: CompositionPlan
    bench?: Bench
    fake?: ReturnType<typeof backend>
  } = {},
) {
  const { construction, view } = scene()
  const bench = given.bench ?? new Bench()
  const fake = given.fake ?? backend()
  const science = new Science({
    compute: { call: fake.call, output: fake.output },
  })
  const coupling = new Coupling({
    plan: given.plan ?? plan(),
    world,
    stepper: bench,
    run: RUN,
    science,
    instrument: { target: PROBE_REF.id, observe: OBSERVE, record: MEASURE },
    read: ({ port: address, state }) => {
      const held = state.objects.find(
        (object) => object.id === address.object.id,
      )
      return (held?.state as { position?: number } | undefined)?.position ?? 0
    },
    analyse: (boundary: Boundary) => ({
      source:
        'import theorem\nresult = float(theorem.input(\'state\')["reading"])',
      environment: { id: 'scientific' },
      outputs: ['trace.json'],
      label: `boundary ${boundary.index}`,
    }),
  })
  return { construction, view, bench, fake, science, coupling }
}

const probeState = (construction: Construction) =>
  construction.state(PROBE_REF.id) as ProbeState

// --- refusals -------------------------------------------------------------

describe('a plan that cannot hold is refused before anything is driven', () => {
  test('an incompatible unit is refused, by the projection that owns the rule', () => {
    // The same plan, with the instrument's input in pixels on the screen frame
    // and no conversion declared.
    const pixels = definition(
      'theorem.test/probe',
      [
        port('input', {
          direction: 'in',
          frame: 'screen',
          writer: { kind: 'connection' },
          scalar: { ...METRE, unit: 'px' },
        }),
        port('reading'),
        port('measurement', {
          shapeId: 'theorem.reading@1',
          scalar: READING,
          direction: 'in',
          frame: undefined,
          writer: { kind: 'connection' },
        }),
      ],
      [OBSERVE, MEASURE],
      { reading: null, measurement: null },
    )
    const withPixels: CompositionWorld = {
      ...world,
      definitionOf: (object) =>
        object.definition.id === PROBE.id ? pixels : world.definitionOf(object),
    }
    const verdict = compositionVerdict(plan(), withPixels)
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    const codes = verdict.refusals.map((refusal) => refusal.code)
    expect(codes).toContain('unit-mismatch')
    expect(codes).toContain('frame-mismatch')
    // The coupling refuses the same plan, from its own construction: the
    // refusals are the projection's, and nothing is stepped first.
    const bench = new Bench()
    expect(
      () =>
        new Coupling({
          plan: plan(),
          world: withPixels,
          stepper: bench,
          run: RUN,
          science: new Science({}),
          instrument: {
            target: PROBE_REF.id,
            observe: OBSERVE,
            record: MEASURE,
          },
          read: () => 0,
        }),
    ).toThrow(Refused)
    expect(bench.steps).toBe('0')
  })

  test('an undeclared instantaneous cycle is refused, and every step in it is named', async () => {
    const loop: CompositionPlan = {
      ...plan(),
      connections: [
        {
          id: 'wire/1',
          mode: 'scheduled-sample',
          schedule: { periodNs: '2000000000' },
          from: at('probe/1', PROBE, OBSERVE, 'reading'),
          to: at('probe/2', PROBE, MEASURE, 'input'),
        },
        {
          id: 'wire/2',
          mode: 'scheduled-sample',
          schedule: { periodNs: '2000000000' },
          from: at('probe/2', PROBE, MEASURE, 'reading'),
          to: at('probe/1', PROBE, OBSERVE, 'input'),
        },
      ],
    }
    const world2: CompositionWorld = {
      ...world,
      definitionOf: (object) =>
        object.definition.id === PROBE.id ? PROBE : world.definitionOf(object),
    }
    const verdict = compositionVerdict(loop, world2)
    expect(verdict.ok).toBe(false)
    if (verdict.ok) return
    const cycle = verdict.refusals.find(
      (refusal) => refusal.code === 'composition-cycle',
    )
    expect(cycle?.message).toContain('probe/1#probe.observe')
    expect(cycle?.message).toContain('probe/2#probe.measure')
    // The same failure, from the coupling's own construction: it projects
    // through the composition layer and refuses with its refusals.
    expect(
      () =>
        new Coupling({
          plan: loop,
          world: world2,
          stepper: new Bench(),
          run: RUN,
          science: new Science({}),
          instrument: {
            target: PROBE_REF.id,
            observe: OBSERVE,
            record: MEASURE,
          },
          read: () => 0,
        }),
    ).toThrow(Refused)
  })

  test('an explicit conversion is the path across a unit the pair does not share', () => {
    // The pixel instrument again, and this time the plan declares the adapter
    // that bridges the two: one input, one output, the same shapes a conversion
    // is required to hold.
    const pixels = definition(
      'theorem.test/probe',
      [
        port('input', {
          direction: 'in',
          frame: 'screen',
          writer: { kind: 'connection' },
          scalar: { ...METRE, unit: 'px' },
        }),
        port('reading'),
        port('measurement', {
          shapeId: 'theorem.reading@1',
          scalar: READING,
          direction: 'in',
          frame: undefined,
          writer: { kind: 'connection' },
        }),
      ],
      [OBSERVE, MEASURE],
      { reading: null, measurement: null },
    )
    const withPixels: CompositionWorld = {
      ...world,
      definitionOf: (object) =>
        object.definition.id === PROBE.id ? pixels : world.definitionOf(object),
    }
    const converted: CompositionPlan = {
      ...plan(),
      connections: plan().connections.map((connection) =>
        connection.id === 'wire/meter'
          ? {
              ...connection,
              conversion: {
                object: {
                  id: 'converter/a',
                  definition: { id: CONVERT.id, version: '1' },
                },
                operation: CONVERT_OP,
                inputPort: 'metres',
                outputPort: 'pixels',
              },
            }
          : connection,
      ),
    }
    const projection = projectComposition(converted, withPixels)
    // The conversion is the record's own field, naming the adapter as a step
    // target — not a smoothing over the pair.
    expect(projection.record.connections[0]!.conversion).toEqual({
      adapter: { instance_id: 'converter/a', operation: CONVERT_OP },
      input_port: 'metres',
      output_port: 'pixels',
    })
    // And the coupling drives that plan: it was refused without the conversion
    // and it holds with it.
    expect(
      () =>
        new Coupling({
          plan: converted,
          world: withPixels,
          stepper: new Bench(),
          run: RUN,
          science: new Science({}),
          instrument: {
            target: PROBE_REF.id,
            observe: OBSERVE,
            record: MEASURE,
          },
          read: () => 0,
        }),
    ).not.toThrow()
  })
})

// --- boundaries -----------------------------------------------------------

describe('a boundary is the plan’s period, and it is stepped once', () => {
  test('the counts per boundary come from the declared period and the run’s own axis', () => {
    expect(boundaryCounts(plan(), RUN)).toEqual({
      periodNs: '2000000000',
      counts: '4',
    })
  })

  test('a period that is not a whole number of counts is refused, not rounded', () => {
    const uneven: CompositionPlan = {
      ...plan(),
      connections: plan().connections.map((connection) => ({
        ...connection,
        ...(connection.schedule && { schedule: { periodNs: '3000000001' } }),
      })),
    }
    expect(() => boundaryCounts(uneven, RUN)).toThrow(Refused)
  })

  test('a plan with no scheduled sample has no boundary to drive at', () => {
    const asynchronous: CompositionPlan = {
      ...plan(),
      connections: plan().connections.filter(
        (connection) => connection.mode === 'async-data',
      ),
    }
    expect(() => boundaryCounts(asynchronous, RUN)).toThrow(Refused)
  })

  test('one boundary advances the run by the counts the period asks for, and writes the instrument', async () => {
    const { construction, bench, fake, coupling } = await coupled()
    const boundary = await coupling.step(construction)
    expect(bench.steps).toBe('4')
    expect(boundary.index).toBe('1')
    expect(boundary.count).toBe('4')
    // The bench's own position at the count it reached: 4 counts, half a metre
    // each.
    expect(boundary.readings.map((reading) => reading.connection)).toEqual([
      'wire/meter',
      'wire/trace',
    ])
    expect(boundary.readings[0]!.value).toBe(2)
    // The physical output reached the instrument through its operation.
    expect(probeState(construction).reading).toBe(2)
    // And the analysis was submitted about that boundary, with its binding.
    expect(boundary.submission?.job).toBe('cj_1')
    const submitted = fake.calls[0] as {
      request: { inputs: Record<string, unknown> }
    }
    expect(submitted.request.inputs.state).toEqual({
      value: { reading: 2, measurement: null },
    })
  })

  test('a renderer drawing the model advances nothing', async () => {
    const { construction, bench, coupling } = await coupled()
    await coupling.step(construction)
    const view = modelView(construction)
    const drawn: Array<string> = []
    // A renderer is handed the read side only: it can draw, and cannot step.
    for (let frame = 0; frame < 60; frame++) {
      drawn.push(`${view.revision}:${String(view.state(PROBE_REF.id))}`)
    }
    expect(drawn).toHaveLength(60)
    expect(bench.steps).toBe('4')
    expect(coupling.boundaries()).toHaveLength(1)
    // The next boundary is the next one, not the sixtieth frame's.
    const second = await coupling.step(construction)
    expect(second.count).toBe('8')
    expect(coupling.boundaries().map((held) => held.index)).toEqual(['1', '2'])
  })

  test('a game runtime that steps the run itself makes the boundary refuse, not step twice', async () => {
    const { construction, bench, coupling } = await coupled()
    await coupling.step(construction)
    // The runtime's own loop, outside the coupling.
    await bench.tick()
    expect(bench.steps).toBe('5')
    const refused = await coupling
      .step(construction)
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Refused)
    expect((refused as Refused).code).toBe('duplicate-step')
    expect((refused as Refused).detail).toEqual({ drove: '4', stands: '5' })
    // Nothing was driven: the run stands where the runtime left it.
    expect(bench.steps).toBe('5')
    expect(coupling.boundaries()).toHaveLength(1)
  })
})

// --- association ----------------------------------------------------------

describe('a completion is associated with the boundary that asked for it', () => {
  test('a settled analysis reaches the instrument with the reading it computed', async () => {
    const { construction, fake, science, coupling } = await coupled()
    const boundary = await coupling.step(construction)
    fake.settle(boundary.submission!.job, 0.65)
    const receipt = await science.receipt(boundary.submission!)
    const settled = await coupling.settle(construction, {
      submission: boundary.submission!,
      receipt,
    })
    expect(settled.applied).toBe(true)
    expect(settled.boundary).toBe('1')
    expect(settled.value).toBe(0.65)
    expect(settled.write?.operation.name).toBe(MEASURE)
    expect(probeState(construction).measurement).toBe(0.65)
    // The result is retained under the run and revision it was computed for.
    expect(settled.receipt.binding.run.id).toBe(RUN.id)
    expect(settled.receipt.binding.at?.index).toBe('0')
    expect(settled.receipt.binding.inputs).toEqual([
      { name: 'state', value: { reading: 2, measurement: null } },
    ])
  })

  test('completions that arrive in the wrong order keep their own boundaries', async () => {
    const { construction, fake, science, coupling } = await coupled()
    const first = await coupling.step(construction)
    const second = await coupling.step(construction)
    // The newer boundary answers first; the older one answers afterwards.
    fake.settle(second.submission!.job, 0.8)
    const secondReceipt = await science.receipt(second.submission!)
    expect(
      (
        await coupling.settle(construction, {
          submission: second.submission!,
          receipt: secondReceipt,
        })
      ).applied,
    ).toBe(true)
    expect(probeState(construction).measurement).toBe(0.8)

    fake.settle(first.submission!.job, 0.95625)
    const firstReceipt = await science.receipt(first.submission!)
    const late = await coupling.settle(construction, {
      submission: first.submission!,
      receipt: firstReceipt,
    })
    // It belongs to boundary 1, it is not applied, and boundary 2's reading is
    // still what the instrument shows.
    expect(late.applied).toBe(false)
    expect(late.code).toBe('stale-reading')
    expect(late.boundary).toBe('1')
    expect(late.value).toBe(0.95625)
    expect(probeState(construction).measurement).toBe(0.8)
    // Every completion is kept, in the order it arrived.
    expect(coupling.readings().map((reading) => reading.boundary)).toEqual([
      '2',
      '1',
    ])
  })

  test('a result computed for a state the model has left is retained and not applied', async () => {
    const { construction, fake, science, coupling } = await coupled()
    const boundary = await coupling.step(construction)
    // Someone moves the instrument before the analysis answers: a pointer edit,
    // through the same validated path.
    const instance = construction.object(PROBE_REF.id)!
    await construction.dispatch(observe.name, {
      target: { id: instance.id, definition: instance.definition },
      args: { value: 12 },
      expectedRevision: instance.revision,
      entry: 'pointer',
    })
    fake.settle(boundary.submission!.job, 0.65)
    const receipt = await science.receipt(boundary.submission!)
    const settled = await coupling.settle(construction, {
      submission: boundary.submission!,
      receipt,
    })
    expect(settled.applied).toBe(false)
    expect(settled.code).toBe('stale-binding')
    // The instrument shows what the person moved it to; the result is kept.
    expect(probeState(construction).reading).toBe(12)
    expect(probeState(construction).measurement).toBeNull()
    expect(settled.receipt.result).toBe(0.65)
  })

  test('a cancelled analysis is retained as cancelled and applied to nothing', async () => {
    const { construction, fake, science, coupling } = await coupled()
    const boundary = await coupling.step(construction)
    const cancelled = await science.cancel(boundary.submission!)
    expect(fake.jobs.get(boundary.submission!.job)?.state).toBe('cancelled')
    const settled = await coupling.settle(construction, {
      submission: boundary.submission!,
      receipt: cancelled,
    })
    expect(settled.applied).toBe(false)
    expect(settled.code).toBe('cancelled')
    expect(settled.receipt.state).toBe('cancelled')
    expect(probeState(construction).measurement).toBeNull()
    expect(coupling.readings()).toHaveLength(1)
  })

  test('a job that was never submitted at a boundary is refused, not associated by guess', async () => {
    const { construction, fake, science, coupling } = await coupled()
    await coupling.step(construction)
    const stray = await science.submit({
      source: 'result = 1',
      environment: { id: 'scientific' },
      binding: boundaryOf(construction),
    })
    fake.settle(stray.job, 1)
    const receipt = await science.receipt(stray)
    const refused = await coupling
      .settle(construction, { submission: stray, receipt })
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Refused)
    expect((refused as Refused).code).toBe('boundary-unknown')
  })
})

/** A binding of the instrument, for a submission that is not the coupling's. */
const boundaryOf = (construction: Construction) => {
  const instance = construction.object(PROBE_REF.id)!
  return {
    run: RUN,
    object: { id: instance.id, definition: instance.definition },
    revision: instance.revision,
    inputs: [{ name: 'state', value: instance.state }],
    digest: 'sha256:stray' as never,
  }
}

// --- what the coupling is, and is not -------------------------------------

describe('the coupling drives the record the composition layer projected', () => {
  test('its steps are the projection’s steps, and its schedule is the declared one', async () => {
    const { coupling } = await coupled()
    expect(
      coupling.projection.record.steps.map((step) => step.step_id),
    ).toEqual([
      'bench/a#bench.step',
      'probe/a#probe.observe',
      'analysis/a#analysis.fit',
      'probe/a#probe.measure',
    ])
    expect(coupling.periodNs).toBe('2000000000')
    // The schedule the record cannot carry is declared, as WP5a said it would
    // be — and this is the layer that honours it.
    expect(coupling.projection.gaps.map((gap) => gap.field)).toContain(
      'CompositionStep.schedule',
    )
  })

  test('a scene that lost the instrument refuses the boundary instead of dropping the reading', async () => {
    const { construction, coupling } = await coupled()
    construction.retire(PROBE_REF.id)
    const refused = await coupling
      .step(construction)
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Refused)
    expect((refused as Refused).code).toBe('instrument-unknown')
    // Nothing was stepped for a reading that had nowhere to go.
    expect(coupling.boundaries()).toHaveLength(0)
  })
})
