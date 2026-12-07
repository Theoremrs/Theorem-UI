// SOURCING: none: the LIVE side of a composition (SPEC 9.1/TR-15 — the plan's
// AC-15), over the record WP5a's `composition.ts` already projects and the
// binding `science.ts` already keeps. This module adds no record, no port rule
// and no schedule field: it refuses with `compositionVerdict`'s own refusals,
// steps the run through its own coordinator (`RunCoordinator`, structurally),
// and writes every reading through `Construction.dispatch`.
//
// The rule it owns is ASSOCIATION. A physical output is sampled at a declared
// step boundary; that boundary is what the instrument is written from and what
// an asynchronous analysis is submitted about. A completion is applied to the
// instrument only when three things still hold — the analysis succeeded, the
// boundary is not older than the one already applied, and the binding it was
// submitted with still names what the model shows — and it is retained under
// its boundary either way.
import type { IntegerText, ObservationRef, RunRef } from '@theorem/runtime'
import type { Sample } from './adapters/contract'
import { projectComposition } from './composition'
import type {
  CompositionConnectionPlan,
  CompositionPlan,
  CompositionProjection,
  CompositionWorld,
} from './composition'
import type { Construction } from './construction'
import type { Receipt } from './operations'
import { refuse } from './refusal'
import type {
  AnalysisReceipt,
  AnalysisRequest,
  Science,
  Submission,
} from './science'
import { bindingOf, stillBinds } from './science'
import type { PortAddress } from './types'
import { objectRef } from './types'

/** The version every record of this module is written in. */
export const COUPLING_SCHEMA = 'theorem.coupling/1'

/**
 * The run's own stepper, as `RunCoordinator` gives it: how many counts the run
 * has taken, one advance by counts that answers the moment it reached, and the
 * moment it stands at. A coupling never advances an engine any other way.
 */
export interface CoupledStepper {
  readonly steps: IntegerText
  step: (count?: IntegerText) => Promise<Sample>
  latest: () => Sample | undefined
}

/** One value read from one port at one boundary. */
export interface CoupledReading {
  /** The connection it travelled by. */
  connection: string
  /** The port it was read from. */
  port: PortAddress
  value: unknown
}

/**
 * One declared step boundary: the run's own count, the moment it reached, what
 * its ports read there, and the analysis submitted about it.
 */
export interface Boundary {
  schema: typeof COUPLING_SCHEMA
  /** 1-based, and the composition's own: never a frame number. */
  index: IntegerText
  /** The count the run stands at: what a duplicate stepper would have moved. */
  count: IntegerText
  at: ObservationRef
  readings: ReadonlyArray<CoupledReading>
  /** The analysis submitted about this boundary, when the plan analyses it. */
  submission?: Submission
}

/** What became of one analysis completion, and what it was about. */
export interface SettledReading {
  schema: typeof COUPLING_SCHEMA
  /** The boundary whose inputs the analysis read. */
  boundary: IntegerText
  submission: string
  /** Whether it reached the instrument. */
  applied: boolean
  /** Why it did not, a code a caller branches on. */
  code?: string
  /** What the analysis answered, retained whether or not it was applied. */
  value?: unknown
  /** The result as it was computed: its binding, its inputs, its outputs. */
  receipt: AnalysisReceipt
  /** The write the instrument made, when it was applied. */
  write?: Receipt
}

/** The instrument a boundary writes and an analysis settles into. */
export interface CoupledInstrument {
  /** The object's durable id. */
  target: string
  /** The operation a physical reading is written by, called with `{ value }`. */
  observe: string
  /** The operation a settled analysis is written by, called with `{ value }`. */
  record: string
}

export interface CouplingOptions {
  plan: CompositionPlan
  world: CompositionWorld
  stepper: CoupledStepper
  /** The run the readings belong to: what every binding names. */
  run: RunRef
  science: Science
  instrument: CoupledInstrument
  /**
   * How a source port's value is read from the state the run sampled at the
   * boundary. A port whose object the sample does not hold is not read.
   */
  read: (given: {
    connection: CompositionConnectionPlan
    port: PortAddress
    state: Sample['state']
  }) => unknown
  /** What to submit about a boundary; nothing when this composition submits none. */
  analyse?: (boundary: Boundary) => Omit<AnalysisRequest, 'binding'>
}

/** One count's length, in nanoseconds, from the run's own time axis. */
const UNIT_NS: Readonly<Record<string, number>> = {
  s: 1e9,
  ms: 1e6,
  us: 1e3,
  ns: 1,
}

/**
 * How many of the run's own counts make one declared boundary: the period the
 * plan declares, over the length of one count the run declares. A boundary that
 * is not a whole number of counts is refused, not rounded — half a step is not
 * a step.
 */
export function boundaryCounts(
  plan: CompositionPlan,
  run: RunRef,
): { periodNs: IntegerText; counts: IntegerText } {
  const scheduled = plan.connections.find(
    (connection) => connection.mode === 'scheduled-sample',
  )
  if (!scheduled?.schedule)
    throw refuse(
      'boundary-undeclared',
      `${plan.id} declares no scheduled sample, so it has no step boundary to drive at; a coupled model is driven at the period its plan declares.`,
      { composition: plan.id },
    )
  const axis = run.axes?.['physical-time']
  const unit = axis ? UNIT_NS[axis.unit] : undefined
  if (!axis || unit === undefined)
    throw refuse(
      'boundary-undeclared',
      `${run.id} declares no physical-time axis in seconds, so a period cannot be counted in its steps; the run names ${run.domains.join(', ')} instead.`,
      { run: run.id, domains: run.domains, unit: axis?.unit },
    )
  const perCountNs =
    (unit * Number(axis.scale.numerator)) / Number(axis.scale.denominator)
  const periodNs = Number(scheduled.schedule.periodNs)
  const counts = periodNs / perCountNs
  if (
    !Number.isFinite(counts) ||
    counts < 1 ||
    Math.abs(counts - Math.round(counts)) > 1e-9
  )
    throw refuse(
      'boundary-not-integral',
      `${scheduled.schedule.periodNs} ns is ${counts} of ${run.id}'s counts; a boundary is a whole number of the run's own steps, and ${scheduled.schedule.periodNs === String(periodNs) ? scheduled.id : scheduled.id} is not.`,
      {
        connection: scheduled.id,
        periodNs: scheduled.schedule.periodNs,
        perCountNs,
        counts,
      },
    )
  return {
    periodNs: scheduled.schedule.periodNs,
    counts: String(Math.round(counts)),
  }
}

/**
 * A live coupled model: a plan projected onto the composition record, a run
 * driven at the boundary its plan declares, an instrument the physical output is
 * written to, and an analysis bound to each boundary.
 */
export class Coupling {
  readonly projection: CompositionProjection
  /** The period the plan declares, in nanoseconds. */
  readonly periodNs: IntegerText
  /** How many of the run's own counts make one boundary. */
  readonly counts: IntegerText
  private readonly options: CouplingOptions
  private driven: IntegerText = '0'
  private readonly boundariesHeld: Array<Boundary> = []
  private readonly readingsHeld: Array<SettledReading> = []
  /** The newest boundary ordinal an analysis reached the instrument from. */
  private applied = 0n

  constructor(options: CouplingOptions) {
    // The plan is refused by the projection that owns every refusal rule: no
    // second copy of the unit, frame, writer or cycle checks lives here.
    this.projection = projectComposition(options.plan, options.world)
    const boundary = boundaryCounts(options.plan, options.run)
    this.periodNs = boundary.periodNs
    this.counts = boundary.counts
    this.options = options
  }

  /** The boundaries driven so far, oldest first. */
  boundaries(): ReadonlyArray<Boundary> {
    return this.boundariesHeld.map((boundary) => structuredClone(boundary))
  }

  /** Everything an analysis answered, applied or retained without applying. */
  readings(): ReadonlyArray<SettledReading> {
    return this.readingsHeld.map((reading) => structuredClone(reading))
  }

  /**
   * Drives one declared boundary: advances the run by the counts the period
   * asks for, reads every source port the sample holds, writes the reading into
   * the instrument, and submits the analysis about it.
   *
   * It refuses a run something else advanced, rather than stepping it twice: a
   * renderer given the model cannot step (it has no adapter to step), and a game
   * runtime that does steps outside the coupling is what this check catches.
   */
  async step(model: Construction): Promise<Boundary> {
    const { stepper } = this.options
    if (stepper.steps !== this.driven)
      throw refuse(
        'duplicate-step',
        `The run stands at ${stepper.steps} and this composition drove it to ${this.driven}: something else advanced it, so one boundary would be stepped twice.`,
        { drove: this.driven, stands: stepper.steps },
      )
    const sample = await stepper.step(this.counts)
    // The run's own count is what it reached, not what was asked for.
    this.driven = sample.at.time

    const readings = this.options.plan.connections.flatMap((connection) => {
      const held = sample.state.objects.some(
        (object) => object.id === connection.from.object.id,
      )
      if (!held) return []
      return [
        {
          connection: connection.id,
          port: connection.from,
          value: this.options.read({
            connection,
            port: connection.from,
            state: sample.state,
          }),
        },
      ]
    })

    const boundary: Boundary = {
      schema: COUPLING_SCHEMA,
      index: String(this.boundariesHeld.length + 1),
      count: sample.at.time,
      at: sample.at,
      readings,
    }

    // The physical output reaches the instrument through its own operation: the
    // reading is a value written at a known revision, not a field set by a loop.
    const meter = this.options.plan.connections.find(
      (connection) =>
        connection.to.object.id === this.options.instrument.target &&
        connection.to.operation === this.options.instrument.observe,
    )
    if (meter) {
      const reading = readings.find((each) => each.connection === meter.id)
      const instance = model.object(this.options.instrument.target)
      if (!instance)
        throw refuse(
          'instrument-unknown',
          `The coupled model has no instrument ${this.options.instrument.target} to write a reading to.`,
          { target: this.options.instrument.target },
        )
      const receipt = await model.dispatch(this.options.instrument.observe, {
        target: objectRef(instance),
        args: { value: reading?.value },
        expectedRevision: instance.revision,
        entry: 'agent',
      })
      if (receipt.outcome !== 'accepted')
        throw refuse(
          'boundary-refused',
          receipt.refusal?.message ??
            `The instrument refused the reading it was written (${receipt.outcome}).`,
          { boundary: boundary.index, receipt },
        )
    }

    if (this.options.analyse) {
      const binding = await bindingOf(model, {
        object: this.options.instrument.target,
        run: this.options.run,
        at: sample.at,
      })
      boundary.submission = await this.options.science.submit({
        ...this.options.analyse(boundary),
        binding,
      })
    }

    this.boundariesHeld.push(boundary)
    return structuredClone(boundary)
  }

  /**
   * Settles one analysis completion against the instrument: applied only when it
   * succeeded, is not older than what the instrument already holds, and its
   * binding still names the model — and retained under its boundary either way.
   */
  async settle(
    model: Construction,
    given: { submission: Submission; receipt: AnalysisReceipt },
  ): Promise<SettledReading> {
    const boundary = this.boundariesHeld.find(
      (held) => held.submission?.job === given.submission.job,
    )
    if (!boundary)
      throw refuse(
        'boundary-unknown',
        `${given.submission.job} was not submitted at a boundary of this composition, so there is nothing to associate its result with.`,
        { job: given.submission.job },
      )
    const settled: SettledReading = {
      schema: COUPLING_SCHEMA,
      boundary: boundary.index,
      submission: given.submission.job,
      applied: false,
      receipt: given.receipt,
    }
    const retain = (code: string, value?: unknown) => {
      settled.code = code
      if (value !== undefined) settled.value = value
      this.readingsHeld.push(settled)
      return structuredClone(settled)
    }

    if (given.receipt.state !== 'succeeded')
      return retain(given.receipt.state, given.receipt.result)
    // An older completion arriving later is the input association the boundary
    // holds: it belongs to its own boundary, and it does not overwrite a newer
    // reading the instrument already holds.
    if (BigInt(boundary.index) <= this.applied)
      return retain('stale-reading', given.receipt.result)
    if (!stillBinds(given.receipt.binding, model))
      return retain('stale-binding', given.receipt.result)

    const instance = model.object(this.options.instrument.target)
    if (!instance)
      throw refuse(
        'instrument-unknown',
        `The coupled model has no instrument ${this.options.instrument.target} to settle a reading into.`,
        { target: this.options.instrument.target },
      )
    // The binding above is the conditional check: it compares the revision the
    // analysis was submitted at with the revision the object is at, which is
    // what `expectedRevision` would compare, with no await in between for the
    // model to move in.
    const write = await model.dispatch(this.options.instrument.record, {
      target: objectRef(instance),
      args: { value: given.receipt.result },
      entry: 'agent',
    })
    if (write.outcome !== 'accepted')
      return retain(write.refusal?.code ?? write.outcome, given.receipt.result)

    this.applied = BigInt(boundary.index)
    settled.applied = true
    settled.value = given.receipt.result
    settled.write = write
    this.readingsHeld.push(settled)
    return structuredClone(settled)
  }
}
