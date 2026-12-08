// SOURCING: none: the fixed-step clock, input queue and checkpoint state of a
// ProceduralWorld, bounded by the limits below; it is the world's own contract.
import type {
  OperatorDefinition,
  OperatorMetadata,
  ProceduralNodeSpec,
  ScalarField2D,
} from './types'

export const MAX_CATCHUP_TICKS = 1024
export const MAX_STATE_SLOTS = 2048
export const MAX_INPUT_EVENTS = 4096
/** Cells in one field-valued delay slot, and across every retained field slot. */
export const MAX_STATE_FIELD_CELLS = 4096
export const MAX_STATE_FIELD_TOTAL = 65536
const MAX_EVENTS_PER_TICK = 32

export interface NumericEvent {
  readonly id: string
  readonly tick: number
  readonly value: number
}

export interface TemporalInputEvent extends NumericEvent {
  readonly nodeId: string
}

export interface EventSequence {
  readonly kind: 'events'
  readonly events: readonly NumericEvent[]
}

/** Field state is stored as plain finite numbers so canonical checkpoints serialize it exactly. */
export interface StateField {
  readonly kind: 'field'
  readonly id: string
  readonly width: number
  readonly height: number
  readonly units: string
  readonly values: readonly number[]
}

export type DelayValue = number | EventSequence | StateField
export interface TickState {
  readonly tick: number
  readonly queues: ReadonlyMap<string, readonly DelayValue[]>
}

export interface TemporalCheckpoint {
  readonly schema: 'theorem.temporal-checkpoint/1'
  readonly revision: number
  readonly epoch: number
  readonly graphDigest: string
  readonly seed: number
  readonly tick: number
  readonly inputLogCursor: number
  readonly inputs: readonly TemporalInputEvent[]
  readonly queues: readonly (readonly [string, readonly DelayValue[]])[]
  readonly digest: string
}

export interface TickOptions {
  readonly signal?: AbortSignal
  /** Maximum node visits in this operation, including checkpoint replay. */
  readonly maxNodeVisits?: number
}

function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error('Invalid finite ' + label)
  return value
}

function integer(
  value: unknown,
  min: number,
  max: number,
  label: string,
): number {
  const n = number(value, label)
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new Error('Invalid ' + label)
  return n
}

export function validateEvent(e: NumericEvent): NumericEvent {
  if (!(e as unknown) || typeof e.id !== 'string' || !e.id || e.id.length > 192)
    throw new Error('Invalid event identity')
  return {
    id: e.id,
    tick: integer(e.tick, 0, Number.MAX_SAFE_INTEGER, 'event tick'),
    value: number(e.value, 'event value'),
  }
}

function eventSequence(value: unknown): EventSequence {
  const sequence = value as EventSequence | undefined
  if (
    sequence?.kind !== 'events' ||
    !Array.isArray(sequence.events) ||
    sequence.events.length > MAX_EVENTS_PER_TICK
  ) {
    throw new Error('Invalid or over-budget event sequence')
  }
  return { kind: 'events', events: sequence.events.map(validateEvent) }
}

export function isDelay(type: string): boolean {
  return (
    type === 'state.delay' ||
    type === 'state.eventDelay' ||
    type === 'state.fieldDelay'
  )
}

/**
 * A field state is either a complete field or a deterministic fill specification
 * `{ width, height, fill, units?, patch?: { x, y, w, h, value } }` used for initial state.
 */
export function stateField(value: unknown): StateField {
  const f = value as Record<string, unknown> | undefined
  if (!f || typeof f !== 'object') throw new Error('Invalid field state')
  const width = integer(f.width, 1, MAX_STATE_FIELD_CELLS, 'field state width')
  const height = integer(
    f.height,
    1,
    MAX_STATE_FIELD_CELLS,
    'field state height',
  )
  if (width * height > MAX_STATE_FIELD_CELLS)
    throw new Error('Field state cell budget exceeded')
  const units = f.units === undefined ? '1' : f.units
  if (typeof units !== 'string' || !units || units.length > 64)
    throw new Error('Invalid field state units')
  let values: number[]
  if (f.kind === 'field') {
    if (
      !(Array.isArray(f.values) || f.values instanceof Float64Array) ||
      (f.values as ArrayLike<number>).length !== width * height
    ) {
      throw new Error('Field state shape mismatch')
    }
    values = Array.from(f.values as ArrayLike<number>, (v) =>
      number(v, 'field state value'),
    )
  } else {
    values = Array<number>(width * height).fill(number(f.fill, 'field fill'))
    const patch = f.patch as Record<string, unknown> | undefined
    if (patch !== undefined) {
      const x = integer(patch.x, 0, width - 1, 'patch x'),
        y = integer(patch.y, 0, height - 1, 'patch y')
      const w = integer(patch.w, 1, width - x, 'patch width'),
        h = integer(patch.h, 1, height - y, 'patch height')
      const v = number(patch.value, 'patch value')
      for (let j = y; j < y + h; j++)
        for (let i = x; i < x + w; i++) values[j * width + i] = v
    }
  }
  return { kind: 'field', id: 'state', width, height, units, values }
}

export function checkedStateValue(opType: string, value: unknown): DelayValue {
  if (opType === 'state.delay') return number(value, 'numeric delay state')
  if (opType === 'state.fieldDelay') return stateField(value)
  return eventSequence(value)
}

const DEFAULT_INITIAL: Record<string, DelayValue | Record<string, unknown>> = {
  'state.delay': 0,
  'state.eventDelay': { kind: 'events', events: [] },
  'state.fieldDelay': { width: 32, height: 32, fill: 0 },
}

export function initialQueues(nodes: Iterable<ProceduralNodeSpec>): TickState {
  const queues = new Map<string, readonly DelayValue[]>()
  let slots = 0
  let fieldCells = 0
  for (const node of nodes) {
    if (!isDelay(node.opType)) continue
    if (node.bypass)
      throw new Error('Cannot bypass a positive-delay state boundary')
    const { ticks = 1, initial = DEFAULT_INITIAL[node.opType] } = node.params
    const delay = integer(ticks, 1, MAX_STATE_SLOTS, 'positive delay ticks')
    slots += delay
    if (slots > MAX_STATE_SLOTS)
      throw new Error('Temporal state slot budget exceeded')
    const value = checkedStateValue(node.opType, initial)
    if (typeof value === 'object' && value.kind === 'field') {
      fieldCells += value.values.length * delay
      if (fieldCells > MAX_STATE_FIELD_TOTAL)
        throw new Error('Temporal field state budget exceeded')
    }
    queues.set(node.id, Array<DelayValue>(delay).fill(value))
  }
  return { tick: 0, queues }
}

function metadata(
  rate: 'tick' | 'event',
  timeDependent = false,
  statePolicy: 'stateless' | 'delay' = 'stateless',
): OperatorMetadata {
  return {
    version: '1',
    contractVersion: 1,
    pure: statePolicy === 'stateless',
    deterministic: true,
    timeDependent,
    supportedBackends: ['cpu'],
    executionRate: 'tick',
    statePolicy,
    domain: rate === 'event' ? 'event' : 'control',
  }
}

export function createTemporalOperators(): OperatorDefinition[] {
  function delay(
    opType: string,
    kind: 'number' | 'events' | 'field',
    initial: unknown,
  ): OperatorDefinition {
    return {
      opType,
      family: 'TIMING',
      label: 'Positive tick delay',
      description:
        'Read committed state. Stage exactly one writer for the next tick.',
      inputs: [{ name: 'next', kind }],
      outputs: [{ name: 'value', kind }],
      defaultParams: { ticks: 1, initial },
      metadata: metadata('tick', false, 'delay'),
      evaluate: () => {
        throw new Error('Delay requires a committed coordinator tick')
      },
    }
  }
  return [
    delay('state.delay', 'number', 0),
    delay('state.eventDelay', 'events', { kind: 'events', events: [] }),
    delay('state.fieldDelay', 'field', DEFAULT_INITIAL['state.fieldDelay']),
    {
      opType: 'field.grayScott',
      family: 'FIELD',
      label: 'Gray-Scott reaction-diffusion step',
      description:
        'Advance periodic Gray-Scott concentrations u and v by a bounded number of explicit Euler steps. Connect u and v to field delays for feedback.',
      inputs: [
        { name: 'u', kind: 'field' },
        { name: 'v', kind: 'field' },
      ],
      outputs: [
        { name: 'u', kind: 'field' },
        { name: 'v', kind: 'field' },
        { name: 'mean', kind: 'number' },
      ],
      defaultParams: {
        feed: 0.055,
        kill: 0.062,
        du: 1,
        dv: 0.5,
        dt: 1,
        steps: 1,
      },
      metadata: metadata('tick'),
      validateParams: (p) => {
        for (const k of ['feed', 'kill', 'du', 'dv', 'dt'])
          number(p[k], 'Gray-Scott ' + k)
        integer(p.steps, 1, 16, 'Gray-Scott steps')
        // Explicit Euler with this 9-point Laplacian is stable for D*dt <= 1.
        if (
          (p.du as number) * (p.dt as number) > 1 ||
          (p.dv as number) * (p.dt as number) > 1 ||
          (p.dt as number) <= 0
        )
          throw new Error('Unstable Gray-Scott diffusion step')
      },
      evaluate: (inputs, params, ctx) => {
        const u0 = stateField(inputs.u),
          v0 = stateField(inputs.v)
        if (u0.width !== v0.width || u0.height !== v0.height)
          throw new Error('Gray-Scott fields differ in shape')
        return grayScott(
          u0,
          v0,
          params as unknown as GrayScottParams,
          ctx.nodeId,
        )
      },
    },
    {
      opType: 'event.input',
      family: 'SIGNAL',
      label: 'Accepted input events',
      description:
        'Read this node’s accepted events at the committed control tick.',
      inputs: [],
      outputs: [{ name: 'events', kind: 'events' }],
      defaultParams: {},
      metadata: metadata('event', true),
      evaluate: () => {
        throw new Error('Accepted events require a temporal graph')
      },
    },
    {
      opType: 'event.trigger',
      family: 'SIGNAL',
      label: 'Threshold trigger',
      description:
        'Emit one numbered event on each tick whose input exceeds the threshold.',
      inputs: [{ name: 'value', kind: 'number' }],
      outputs: [{ name: 'events', kind: 'events' }],
      defaultParams: { threshold: 0 },
      metadata: metadata('tick', true),
      evaluate: (inputs, params, ctx) => {
        const value = number(inputs.value, 'trigger input')
        const tick = Math.round(ctx.time.time * ctx.time.fps)
        const events =
          value > number(params.threshold, 'trigger threshold')
            ? [{ id: ctx.nodeId + '/' + tick, tick, value }]
            : []
        return { events: { kind: 'events', events } }
      },
    },
    {
      opType: 'event.merge',
      family: 'SIGNAL',
      label: 'Merge events',
      description:
        'Combine unique event IDs in deterministic tick and identity order.',
      inputs: [
        { name: 'a', kind: 'events' },
        { name: 'b', kind: 'events' },
      ],
      outputs: [{ name: 'events', kind: 'events' }],
      defaultParams: {},
      metadata: metadata('event'),
      evaluate: (inputs) => {
        const unique = new Map<string, NumericEvent>()
        for (const e of [
          ...eventSequence(inputs.a).events,
          ...eventSequence(inputs.b).events,
        ]) {
          const prior = unique.get(e.id)
          if (prior && (prior.tick !== e.tick || prior.value !== e.value))
            throw new Error('Conflicting event identity')
          unique.set(e.id, e)
        }
        const events = [...unique.values()].sort(
          (a, b) => a.tick - b.tick || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        )
        return { events: eventSequence({ kind: 'events', events }) }
      },
    },
    {
      opType: 'event.value',
      family: 'SIGNAL',
      label: 'Sample event value',
      description:
        'Read the last event in sequence order or the explicit fallback.',
      inputs: [{ name: 'events', kind: 'events' }],
      outputs: [{ name: 'value', kind: 'number' }],
      defaultParams: { fallback: 0 },
      metadata: metadata('event'),
      evaluate: (inputs, params) => ({
        value:
          eventSequence(inputs.events).events.at(-1)?.value ??
          number(params.fallback, 'fallback'),
      }),
    },
    {
      opType: 'signal.affine',
      family: 'SIGNAL',
      label: 'Scale and offset',
      description: 'Apply a finite scalar gain and offset.',
      inputs: [
        { name: 'value', kind: 'number' },
        { name: 'offset', kind: 'number', optional: true },
      ],
      outputs: [{ name: 'value', kind: 'number' }],
      defaultParams: { gain: 1, offset: 0 },
      metadata: metadata('tick'),
      evaluate: (inputs, params) => ({
        value: number(
          number(inputs.value, 'signal input') * number(params.gain, 'gain') +
            number(inputs.offset ?? params.offset, 'offset'),
          'affine output',
        ),
      }),
    },
    {
      opType: 'signal.oscillator',
      family: 'SIGNAL',
      label: 'Seeded oscillator',
      description: 'Sample a deterministic sine wave at coordinator time (Hz).',
      inputs: [],
      outputs: [{ name: 'value', kind: 'number' }],
      defaultParams: { hz: 1 },
      metadata: metadata('tick', true),
      evaluate: (_inputs, params, ctx) => ({
        value: Math.sin(
          2 *
            Math.PI *
            (number(params.hz, 'frequency') * ctx.time.time +
              (ctx.seed >>> 0) / 0x100000000),
        ),
      }),
    },
    {
      opType: 'signal.sample',
      family: 'SIGNAL',
      label: 'Control sample',
      description:
        'Capture a finite numeric sample with tick, seconds, unit and producer.',
      inputs: [{ name: 'value', kind: 'number' }],
      outputs: [{ name: 'sample', kind: 'signal' }],
      defaultParams: { units: '1' },
      metadata: metadata('tick', true),
      evaluate: (inputs, params, ctx) => {
        if (typeof params.units !== 'string' || !params.units)
          throw new Error('Invalid sample units')
        return {
          sample: {
            kind: 'signal',
            value: number(inputs.value, 'sample'),
            units: params.units,
            tick: Math.round(ctx.time.time * ctx.time.fps),
            seconds: ctx.time.time,
            producer: ctx.nodeId,
          },
        }
      },
    },
    {
      opType: 'field.elementaryAutomaton',
      family: 'FIELD',
      label: 'Elementary cellular automaton',
      description:
        'One periodic binary neighborhood step. Connect next to a numeric delay and its output to state.',
      inputs: [{ name: 'state', kind: 'number' }],
      outputs: [
        { name: 'next', kind: 'number' },
        { name: 'field', kind: 'field' },
        { name: 'density', kind: 'number' },
      ],
      defaultParams: { width: 25, rule: 30 },
      metadata: metadata('tick'),
      evaluate: (inputs, params, ctx) => {
        const width = integer(params.width, 3, 30, 'cell count')
        const rule = integer(params.rule, 0, 255, 'elementary rule')
        const state = integer(
          inputs.state,
          0,
          2 ** width - 1,
          'packed binary cells',
        )
        const values = Array.from(
          { length: width },
          (_, x) => (state >>> x) & 1,
        )
        let next = 0
        for (let x = 0; x < width; x++) {
          const neighborhood =
            4 * values[(x + width - 1) % width]! +
            2 * values[x]! +
            values[(x + 1) % width]!
          next += ((rule >>> neighborhood) & 1) * 2 ** x
        }
        const field: ScalarField2D = {
          kind: 'field',
          id: ctx.nodeId,
          width,
          height: 1,
          bounds: [0, 0, width, 1],
          units: 'occupancy',
          values,
        }
        return {
          next,
          field,
          density: values.reduce((sum, x) => sum + x, 0) / width,
        }
      },
    },
  ]
}

export interface GrayScottParams {
  readonly feed: number
  readonly kill: number
  readonly du: number
  readonly dv: number
  readonly dt: number
  readonly steps: number
}

/** 9-point Laplacian (centre -1, edges 0.2, corners 0.05) with periodic boundaries. */
export function grayScott(
  u0: StateField,
  v0: StateField,
  p: GrayScottParams,
  producer: string,
) {
  const { width: w, height: h } = u0
  let u = u0.values.slice(),
    v = v0.values.slice()
  for (let step = 0; step < p.steps; step++) {
    const nu = new Array<number>(w * h),
      nv = new Array<number>(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        let lu = -u[i]!,
          lv = -v[i]!
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue
            const weight = dx && dy ? 0.05 : 0.2
            const j = ((y + dy + h) % h) * w + ((x + dx + w) % w)
            lu += weight * u[j]!
            lv += weight * v[j]!
          }
        const uvv = u[i]! * v[i]! * v[i]!
        nu[i] = u[i]! + p.dt * (p.du * lu - uvv + p.feed * (1 - u[i]!))
        nv[i] = v[i]! + p.dt * (p.dv * lv + uvv - (p.kill + p.feed) * v[i]!)
        if (!Number.isFinite(nu[i]) || !Number.isFinite(nv[i]))
          throw new Error('Gray-Scott state diverged')
      }
    }
    u = nu
    v = nv
  }
  const field = (values: number[], id: string): StateField => ({
    kind: 'field',
    id: producer + '/' + id,
    width: w,
    height: h,
    units: u0.units,
    values,
  })
  return {
    u: field(u, 'u'),
    v: field(v, 'v'),
    mean: v.reduce((a, b) => a + b, 0) / v.length,
  }
}
