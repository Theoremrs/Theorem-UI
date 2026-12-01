// SOURCING: none: the connection between two components, as the composition
// `theorem-apps/composition.rs` owns it (SPEC 9.1, TR-15 of the spec zip — the
// plan's AC-14). The three modes ship as projections over that authority's own
// record: a `Composition` of steps, typed `DataConnection`s, conversions and one
// trigger. Nothing here schedules, solves or runs anything: a projection that
// does not validate is refused, and the record is what the backend's own
// `Composition::validate` then reads.
//
// Two rules keep this a projection rather than a second composition system:
//
// - **Record data is the backend's.** Every field below is one `composition.rs`
//   parses with `deny_unknown_fields`, in its own wire names, so an extension
//   cannot ride along unread and a shape change is a compile error here.
// - **Facts the record has no field for are declared, never invented.** A
//   schedule, a stale-result policy, a mode, or what an event carries is
//   reported in `gaps`, each naming the field the backend would need. The
//   projection does not smuggle them into a private side table.
//
// The scene's own graph stays the scene's: this reads `PortAddress`es of durable
// objects (never a renderer index, an array position or a DOM path), reuses
// `port.ts` for what two ports must agree on, and leaves visual containment and
// physical constraints where they are — three relationship graphs, distinct.
import { connectionVerdict, writerConflicts } from './port'
import type { Reason } from './refusal'
import { refuse } from './refusal'
import type { IntegerText } from '@theorem/runtime'
import type {
  AnyDefinition,
  ObjectRef,
  PortAddress,
  PortDescriptor,
  ScalarContract,
} from './types'

/**
 * What `theorem-apps/operation.rs` calls an operation: `OperationKind`. A
 * subscription is a trigger source and never a step; a job returns a durable
 * work reference instead of a result, which is what makes an async-data
 * connection asynchronous.
 */
export type AppOperationKind =
  'query' | 'mutation' | 'action' | 'job' | 'subscription'

/** One end of a connection: the durable object, the port, and the operation it is a port of. */
export interface CompositionPort extends PortAddress {
  /**
   * The operation that publishes (an output) or consumes (an input) this port.
   * A step is `(instance, operation)` in the backend's record, so a connection
   * says which operation its port belongs to rather than leaving it implied.
   */
  operation: string
}

/** The three composition modes V1 ships (SPEC 9.1), each with its own semantics. */
export type CompositionMode =
  'async-data' | 'ordered-event' | 'scheduled-sample'

/**
 * An explicit conversion: an adapter operation that bridges two shapes, invoked
 * as part of the data flow. The backend requires exactly one input port, so the
 * converted value is the only thing fed to it.
 */
export interface ConversionPlan {
  object: ObjectRef
  operation: string
  inputPort: string
  outputPort: string
}

/**
 * A connection as its author declares it. `id` is the scene's own wire id when
 * the connection is one (`SignalConnection.id`), so the dataflow graph and the
 * composition graph name the same relationship rather than being counted twice.
 */
export interface CompositionConnectionPlan {
  id: string
  mode: CompositionMode
  from: CompositionPort
  to: CompositionPort
  /** One adapter component, when the two ports do not agree by themselves. */
  conversion?: ConversionPlan
  /** Scheduled-sample: the period its steps run at, and the delay at this boundary. */
  schedule?: { periodNs: IntegerText; delayNs?: IntegerText }
  /** Async-data: what a result that arrived after its input moved does. */
  stale?: 'discard' | 'apply'
}

/** A value a run supplies to one step input, rather than another step producing it. */
export interface CompositionInputPlan {
  name: string
  shapeId: string
  feeds: { object: ObjectRef; operation: string; port: string }
}

/** A composition as its author declares it: the dataflow, and nothing durable yet. */
export interface CompositionPlan {
  id: string
  intent: string
  connections: ReadonlyArray<CompositionConnectionPlan>
  /** Values the caller supplies at run time, feeding exactly one step input each. */
  inputs?: ReadonlyArray<CompositionInputPlan>
}

/**
 * The records a projection reads, and nothing more: what definition an object is
 * here (its ports and the operations it declares), and what the backend calls
 * each operation. Both come from the same construction the scene is; a
 * projection never registers or stores anything.
 */
export interface CompositionWorld {
  definitionOf: (object: ObjectRef) => AnyDefinition | undefined
  /** `undefined` when nothing here knows: the projection refuses rather than guess. */
  kindOf: (endpoint: {
    object: ObjectRef
    operation: string
  }) => AppOperationKind | undefined
}

// --- the record, exactly as composition.rs parses it ------------------------

/** `OperationTarget`: an instance and the operation on it. */
export interface OperationTargetRecord {
  instance_id: string
  operation: string
}

/** `StepPort`: one named port of one step. */
export interface StepPortRecord {
  step: string
  port: string
}

/** `CompositionStep` */
export interface StepRecord {
  step_id: string
  target: OperationTargetRecord
}

/** `Conversion` */
export interface ConversionRecord {
  adapter: OperationTargetRecord
  input_port: string
  output_port: string
}

/** `DataConnection` */
export interface DataConnectionRecord {
  from: StepPortRecord
  to: StepPortRecord
  conversion?: ConversionRecord
}

/** `ProgramTrigger`, as `programmable-graph/model.rs` declares it. */
export type ProgramTriggerRecord =
  | {
      kind: 'graph_change'
      labels: ReadonlyArray<string>
      properties: ReadonlyArray<string>
    }
  | { kind: 'schedule'; cron: string }
  | { kind: 'coordination_stream'; stream: string }

/**
 * `CompositionTrigger`. A subscription names the event operation that starts the
 * composition; it is a trigger, never a callable step.
 */
export type TriggerRecord =
  | { kind: 'manual' }
  | { kind: 'program'; trigger: ProgramTriggerRecord }
  | ({ kind: 'subscription' } & OperationTargetRecord)

/** `CompositionInput` */
export interface CompositionInputRecord {
  name: string
  shape_id: string
  feeds: StepPortRecord
}

/** `Composition`: the durable record this projection writes and the backend runs. */
export interface CompositionRecord {
  composition_id: string
  intent: string
  trigger: TriggerRecord
  steps: ReadonlyArray<StepRecord>
  connections: ReadonlyArray<DataConnectionRecord>
  inputs: ReadonlyArray<CompositionInputRecord>
}

/**
 * Something the projection needed and the record cannot hold, named rather than
 * dropped: the field `composition.rs` would need, and what is not carried.
 */
export interface CompositionGap {
  connection: string
  code: string
  /** The field the backend would need, as `composition.rs` names its fields. */
  field: string
  reason: string
}

/** What a plan makes, and what it could not carry. */
export interface CompositionProjection {
  record: CompositionRecord
  /** Each step, with the kind the projection read for it. */
  steps: ReadonlyArray<{ step: string; kind: AppOperationKind }>
  gaps: ReadonlyArray<CompositionGap>
}

export type CompositionVerdict =
  | { ok: true; projection: CompositionProjection }
  | { ok: false; refusals: Array<Reason> }

// --- helpers ----------------------------------------------------------------

/**
 * The identity a step has in the record: the durable object and the operation,
 * never a position in a list. `composition.rs` refuses ids with whitespace or
 * control characters, so neither part may hold one.
 */
export const stepId = (port: CompositionPort) =>
  `${port.object.id}#${port.operation}`

const targetOf = (port: CompositionPort): OperationTargetRecord => ({
  instance_id: port.object.id,
  operation: port.operation,
})

/** A connection's name as a composition input: one identifier, no separators. */
const inputName = (connection: string) =>
  connection.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'input'

const scalarOf = (port: PortDescriptor): ScalarContract | undefined =>
  port.scalar

/**
 * Whether two ports carry the same shape, as `shapes_compatible` decides it: the
 * scalar contracts are equal (their rate included), and the shape ids are equal.
 * The scene declares no column contract, so the tabular exception does not apply
 * here; a shape this layer cannot compare is refused, not assumed equal.
 */
function sameShape(
  from: PortDescriptor,
  to: PortDescriptor,
): { shape: boolean; rate: boolean } {
  const a = scalarOf(from)
  const b = scalarOf(to)
  return {
    shape: from.shapeId === to.shapeId,
    rate: JSON.stringify(a?.rate) === JSON.stringify(b?.rate),
  }
}

/** Every port in it, named by the connection and the end it is on. */
const where = (connection: string, end: 'from' | 'to') =>
  `${connection} (${end})`

// --- the projection ---------------------------------------------------------

/**
 * Whether `plan` projects onto a composition record, and the projection itself.
 * Every disagreement is named at once, as `connectionVerdict` names them: an
 * author is told what to convert or wire, not that something is wrong.
 */
export function compositionVerdict(
  plan: CompositionPlan,
  world: CompositionWorld,
): CompositionVerdict {
  const refusals: Array<Reason> = []
  const refuseConnection = (id: string, reasons: ReadonlyArray<Reason>) => {
    for (const reason of reasons)
      refusals.push({
        ...reason,
        message: `${id}: ${reason.message}`,
      })
  }

  if (!plan.intent.trim())
    refusals.push({
      code: 'composition-intent-missing',
      message: 'A composition needs the intent both editors preserve.',
    })
  if (plan.connections.length === 0)
    refusals.push({
      code: 'composition-empty',
      message: `${plan.id} has no connections, so it composes nothing: a composition with no steps runs nothing.`,
    })

  // Steps, in the order their connections name them; a step reached by two
  // connections is one step, as the backend's step index keeps it.
  const steps = new Map<
    string,
    { target: OperationTargetRecord; kind: AppOperationKind }
  >()
  const addStep = (port: CompositionPort, kind: AppOperationKind) => {
    const id = stepId(port)
    if (!steps.has(id)) steps.set(id, { target: targetOf(port), kind })
    return id
  }

  // Every port a connection writes, for the one-writer rule.
  const fed: Array<PortAddress> = []
  // The trigger, and the schedule, of the whole composition: the record has one of each.
  let trigger: TriggerRecord | undefined
  let triggerSource: { object: ObjectRef; operation: string } | undefined
  let period: { value: string; connection: string } | undefined

  const connections: Array<DataConnectionRecord> = []
  const inputs: Array<CompositionInputRecord> = []
  const gaps: Array<CompositionGap> = []
  const seen = new Set<string>()

  for (const connection of plan.connections) {
    const { id, from, to } = connection
    if (seen.has(id)) {
      refusals.push({
        code: 'connection-duplicate',
        message: `${id} is declared twice; a connection has one identity.`,
      })
      continue
    }
    seen.add(id)

    // What each end is: the definition here, the operation it declares, its
    // port, and what the backend calls the operation.
    const ends = [
      {
        end: 'from' as const,
        port: from,
        descriptor: undefined as PortDescriptor | undefined,
        kind: undefined as AppOperationKind | undefined,
      },
      {
        end: 'to' as const,
        port: to,
        descriptor: undefined as PortDescriptor | undefined,
        kind: undefined as AppOperationKind | undefined,
      },
    ]
    let held = true
    for (const each of ends) {
      const definition = world.definitionOf(each.port.object)
      if (!definition) {
        refusals.push({
          code: 'composition-instance-unknown',
          message: `${where(id, each.end)}: no definition is here for ${each.port.object.id} at ${each.port.object.definition.id}@${each.port.object.definition.version}.`,
        })
        held = false
        continue
      }
      if (!definition.operations.includes(each.port.operation)) {
        refusals.push({
          code: 'composition-operation-unknown',
          message: `${where(id, each.end)}: ${each.port.object.id} does not declare ${each.port.operation}.`,
        })
        held = false
      }
      each.descriptor = definition.ports.find(
        (port) => port.id === each.port.port,
      )
      if (!each.descriptor) {
        refusals.push({
          code: 'composition-port-unknown',
          message: `${where(id, each.end)}: ${each.port.object.id} has no port ${each.port.port}.`,
        })
        held = false
      }
      each.kind = world.kindOf({
        object: each.port.object,
        operation: each.port.operation,
      })
      if (!each.kind) {
        refusals.push({
          code: 'composition-operation-kind-unknown',
          message: `${where(id, each.end)}: nothing here says what kind of operation ${each.port.object.id}'s ${each.port.operation} is, so the composition cannot say what it runs.`,
        })
        held = false
      }
    }
    if (!held) continue
    const source = ends[0]!
    const target = ends[1]!

    // What the mode itself needs of the two operations.
    if (connection.mode === 'async-data' && source.kind !== 'job')
      refusals.push({
        code: 'composition-async-source-not-job',
        message: `${where(id, 'from')}: ${source.port.operation} is a ${source.kind}; asynchronous data comes from a Job, whose result reference is what the next step reads.`,
      })
    if (connection.mode === 'ordered-event') {
      if (source.kind !== 'subscription')
        refusals.push({
          code: 'composition-event-source-not-subscription',
          message: `${where(id, 'from')}: ${source.port.operation} is a ${source.kind}; ordered events come from a Subscription, which starts the composition rather than being a step.`,
        })
      if (
        triggerSource &&
        (triggerSource.object.id !== from.object.id ||
          triggerSource.operation !== from.operation)
      )
        refusals.push({
          code: 'composition-trigger-conflict',
          message: `${id} starts from ${from.object.id}'s ${from.operation}, but ${triggerSource.object.id}'s ${triggerSource.operation} already starts this composition: a composition has one trigger, so two event sources are two compositions.`,
        })
      else if (!triggerSource)
        triggerSource = { object: from.object, operation: from.operation }
    }
    if (connection.mode === 'scheduled-sample') {
      if (!connection.schedule)
        refusals.push({
          code: 'composition-schedule-missing',
          message: `${id} is sampled on a schedule and declares no period: a scheduled sample says how often it reads.`,
        })
      else if (period && period.value !== connection.schedule.periodNs)
        refusals.push({
          code: 'composition-schedule-conflict',
          message: `${id} declares a period of ${connection.schedule.periodNs} ns, but ${period.connection} already declares ${period.value} ns: one composition has one schedule, so two periods are two compositions.`,
        })
      else if (!period)
        period = { value: connection.schedule.periodNs, connection: id }
    }
    if (target.kind === 'subscription')
      refusals.push({
        code: 'composition-operation-not-callable',
        message: `${where(id, 'to')}: ${target.port.operation} is a subscription, which is only usable as a trigger, never as a step.`,
      })

    // What the two ports must agree on. A declared conversion replaces the
    // pair check with its own two bridges: that is what a conversion is for.
    if (connection.conversion) {
      const bridged = conversionReasons(
        connection,
        source.descriptor!,
        target.descriptor!,
        world,
      )
      refuseConnection(id, bridged)
      if (bridged.length) continue
    } else {
      const verdict = connectionVerdict(source.descriptor!, target.descriptor!)
      const pairs: Array<Reason> = verdict.ok ? [] : [...verdict.refusals]
      const shape = sameShape(source.descriptor!, target.descriptor!)
      if (!shape.shape)
        pairs.push({
          code: 'shape-mismatch',
          message: `${source.descriptor!.shapeId} does not feed ${target.descriptor!.shapeId}; an explicit conversion is required.`,
        })
      if (!shape.rate)
        pairs.push({
          code: 'rate-mismatch',
          message: `${source.descriptor!.id} is produced ${describeRate(source.descriptor!)}, and ${target.descriptor!.id} is read ${describeRate(target.descriptor!)}: an update policy is declared, not inferred.`,
        })
      if (pairs.length) {
        refuseConnection(id, pairs)
        continue
      }
    }

    // The step(s) this connection makes, and how its value reaches the next one.
    if (connection.mode === 'ordered-event') {
      // The event source is the trigger; its payload reaches the step as a
      // value the run supplies, which is the record's own way to hand a run one.
      const step = addStep(to, target.kind!)
      inputs.push({
        name: inputName(id),
        shape_id: target.descriptor!.shapeId,
        feeds: { step, port: to.port },
      })
      trigger = { kind: 'subscription', ...targetOf(from) }
      gaps.push({
        connection: id,
        code: 'composition-trigger-payload-missing',
        field: 'CompositionTrigger.Subscription',
        reason: `The trigger names ${from.object.id}'s ${from.operation}, not what its event carries: the step's input is a composition input («${inputName(id)}») the run supplies, so nothing in the record binds the value to this event.`,
      })
    } else {
      const producer = addStep(from, source.kind!)
      const consumer = addStep(to, target.kind!)
      connections.push({
        from: { step: producer, port: from.port },
        to: { step: consumer, port: to.port },
        ...(connection.conversion && {
          conversion: {
            adapter: {
              instance_id: connection.conversion.object.id,
              operation: connection.conversion.operation,
            },
            input_port: connection.conversion.inputPort,
            output_port: connection.conversion.outputPort,
          },
        }),
      })
    }
    fed.push({ object: to.object, port: to.port })

    // The mode itself, and the per-connection facts the record has no field for.
    gaps.push({
      connection: id,
      code: 'composition-connection-mode-missing',
      field: 'DataConnection.mode',
      reason: `The record keeps a connection's steps and ports, not that it was composed as ${connection.mode}: a reader of the record cannot tell an asynchronous, an ordered-event and a scheduled connection apart.`,
    })
    if (connection.schedule)
      gaps.push({
        connection: id,
        code: 'composition-step-schedule-missing',
        field: 'CompositionStep.schedule',
        reason: `The connection runs every ${connection.schedule.periodNs} ns${connection.schedule.delayNs ? ` with a ${connection.schedule.delayNs} ns delay at this boundary` : ''}; a step declares no period or delay, so nothing in the record carries it.`,
      })
    if (connection.stale)
      gaps.push({
        connection: id,
        code: 'composition-stale-policy-missing',
        field: 'DataConnection.stale_policy',
        reason: `A result that arrives after its input moved is ${connection.stale === 'discard' ? 'discarded' : 'applied'}; the record has no field a run reads that policy from.`,
      })
  }

  // One writer for every authoritative quantity: what connections write, and
  // what a declared composition input writes.
  const declared = plan.inputs ?? []
  for (const input of declared) {
    const definition = world.definitionOf(input.feeds.object)
    const port = definition?.ports.find((held) => held.id === input.feeds.port)
    if (!definition || !port) {
      refusals.push({
        code: 'composition-port-unknown',
        message: `${input.name} feeds ${input.feeds.object.id}'s ${input.feeds.port}, which is not a port of it.`,
      })
      continue
    }
    if (port.shapeId !== input.shapeId)
      refusals.push({
        code: 'composition-input-shape-mismatch',
        message: `${input.name} is a ${input.shapeId}, and ${input.feeds.object.id}'s ${input.feeds.port} takes a ${port.shapeId}.`,
      })
    inputs.push({
      name: input.name,
      shape_id: input.shapeId,
      feeds: {
        step: `${input.feeds.object.id}#${input.feeds.operation}`,
        port: input.feeds.port,
      },
    })
    fed.push({ object: input.feeds.object, port: input.feeds.port })
  }
  const names = new Set<string>()
  for (const input of inputs) {
    if (names.has(input.name))
      refusals.push({
        code: 'composition-input-duplicate',
        message: `Two composition inputs are named ${input.name}; a run supplies each name once.`,
      })
    names.add(input.name)
  }

  const conflicts = writerConflicts(fed)
  for (const conflict of conflicts)
    refusals.push({
      code: 'writer-conflict',
      message: `${conflict.address.object.id}'s ${conflict.address.port} is fed by more than one source; one quantity has one writer.`,
      detail: { writers: conflict },
    })

  // Every input a connection writes has exactly one feed: the backend refuses
  // an unfed step input, and an unfed input port of a definition is a quantity
  // its own record says a connection writes.
  for (const [id, step] of steps) {
    const definition = definitionsOf(plan, world, steps, id)
    for (const port of definition?.ports ?? []) {
      if (port.direction !== 'in' || port.writer.kind !== 'connection') continue
      if (
        !fed.some(
          (address) =>
            address.object.id === step.target.instance_id &&
            address.port === port.id,
        )
      )
        refusals.push({
          code: 'composition-port-unfed',
          message: `${id}'s ${port.id} is unfed: its definition says a connection writes it, and no connection or composition input does.`,
        })
    }
  }

  const cycle = cycleThrough(steps, connections)
  if (cycle.length)
    refusals.push({
      code: 'composition-cycle',
      message: `A composition must be acyclic; ${cycle.join(' → ')} is a cycle, and recurrent work requires explicit lifecycle semantics rather than a drawn edge.`,
    })

  if (refusals.length) return { ok: false, refusals }

  return {
    ok: true,
    projection: {
      record: {
        composition_id: plan.id,
        intent: plan.intent,
        trigger: trigger ?? { kind: 'manual' },
        steps: [...steps].map(([id, step]) => ({
          step_id: id,
          target: step.target,
        })),
        connections,
        inputs,
      },
      steps: [...steps].map(([id, step]) => ({ step: id, kind: step.kind })),
      gaps,
    },
  }
}

/**
 * The projection, or a refusal. This is the entry point a caller uses when it
 * wants one record and wants to hear about every problem as an exception.
 */
export function projectComposition(
  plan: CompositionPlan,
  world: CompositionWorld,
): CompositionProjection {
  const verdict = compositionVerdict(plan, world)
  if (verdict.ok) return verdict.projection
  throw refuse(
    verdict.refusals[0]!.code,
    verdict.refusals.map((reason) => reason.message).join(' '),
    {
      refusals: verdict.refusals,
    },
  )
}

/** How a port's rate is said in a refusal. */
const describeRate = (port: PortDescriptor) =>
  port.scalar?.rate.kind === 'periodic'
    ? `every ${port.scalar.rate.periodNs} ns`
    : 'per event'

/**
 * What a conversion has to hold: a callable adapter with exactly one input
 * port, the two ports it names, and shapes that bridge from the source to the
 * target. An adapter that does not fit is refused by the code the backend uses
 * for it.
 */
function conversionReasons(
  connection: CompositionConnectionPlan,
  source: PortDescriptor,
  target: PortDescriptor,
  world: CompositionWorld,
): Array<Reason> {
  const conversion = connection.conversion!
  const definition = world.definitionOf(conversion.object)
  const reasons: Array<Reason> = []
  if (!definition)
    return [
      {
        code: 'composition-instance-unknown',
        message: `No definition is here for the conversion ${conversion.object.id}.`,
      },
    ]
  if (!definition.operations.includes(conversion.operation))
    reasons.push({
      code: 'composition-operation-unknown',
      message: `${conversion.object.id} does not declare ${conversion.operation}.`,
    })
  const kind = world.kindOf({
    object: conversion.object,
    operation: conversion.operation,
  })
  if (!kind)
    reasons.push({
      code: 'composition-operation-kind-unknown',
      message: `Nothing here says what kind of operation ${conversion.object.id}'s ${conversion.operation} is.`,
    })
  else if (kind === 'subscription')
    reasons.push({
      code: 'composition-operation-not-callable',
      message: `${conversion.object.id}'s ${conversion.operation} is a subscription; a conversion adapter must be callable.`,
    })
  const inputs = definition.ports.filter((port) => port.direction === 'in')
  if (inputs.length !== 1)
    reasons.push({
      code: 'composition-conversion-not-single-input',
      message: `${conversion.object.id}'s ${conversion.operation} declares ${inputs.length} input ports; a converted value feeds exactly one.`,
    })
  const input = definition.ports.find(
    (port) => port.id === conversion.inputPort,
  )
  const output = definition.ports.find(
    (port) => port.id === conversion.outputPort,
  )
  if (!input || input.direction !== 'in')
    reasons.push({
      code: 'composition-port-direction',
      message: `${conversion.object.id} has no input ${conversion.inputPort} for a converted value to feed.`,
    })
  if (!output || output.direction !== 'out')
    reasons.push({
      code: 'composition-port-direction',
      message: `${conversion.object.id} has no output ${conversion.outputPort} for a converted value to leave by.`,
    })
  const bridges =
    input && output && input.direction === 'in' && output.direction === 'out'
  const first = bridges
    ? sameShape(source, input)
    : { shape: false, rate: false }
  const second = bridges
    ? sameShape(output, target)
    : { shape: false, rate: false }
  if (!first.shape || !first.rate || !second.shape || !second.rate)
    reasons.push({
      code: 'composition-conversion-bridge-mismatch',
      message: `${connection.conversion!.object.id} does not bridge a ${source.shapeId} to a ${target.shapeId}.`,
    })
  return reasons
}

/** The definition a step's object is, from the connection that made the step. */
function definitionsOf(
  plan: CompositionPlan,
  world: CompositionWorld,
  steps: ReadonlyMap<string, { target: OperationTargetRecord }>,
  id: string,
): AnyDefinition | undefined {
  const step = steps.get(id)
  if (!step) return undefined
  for (const connection of plan.connections) {
    for (const port of [connection.from, connection.to]) {
      if (port.object.id !== step.target.instance_id) continue
      const definition = world.definitionOf(port.object)
      if (definition) return definition
    }
  }
  return undefined
}

/**
 * The steps a cycle runs through, in order, or nothing when the graph is
 * acyclic. Producers feed consumers through each connection's ports; a
 * conversion is a unit of its own between them, which changes no cycle.
 */
function cycleThrough(
  steps: ReadonlyMap<string, unknown>,
  connections: ReadonlyArray<DataConnectionRecord>,
): Array<string> {
  const edges = new Map<string, Set<string>>()
  for (const id of steps.keys()) edges.set(id, new Set())
  for (const connection of connections)
    edges.get(connection.from.step)?.add(connection.to.step)

  const state = new Map<string, 'visiting' | 'done'>()
  const path: Array<string> = []
  const walk = (id: string): Array<string> | undefined => {
    if (state.get(id) === 'done') return undefined
    if (state.get(id) === 'visiting')
      return [...path.slice(path.indexOf(id)), id]
    state.set(id, 'visiting')
    path.push(id)
    for (const next of edges.get(id) ?? []) {
      const found = walk(next)
      if (found) return found
    }
    path.pop()
    state.set(id, 'done')
    return undefined
  }
  for (const id of steps.keys()) {
    const found = walk(id)
    if (found) return found
  }
  return []
}
