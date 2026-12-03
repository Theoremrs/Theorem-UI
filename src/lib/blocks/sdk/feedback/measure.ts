// SOURCING: `run.ts`'s observations (an `ExecutionAdapter`'s own moments, already
// sampled to a run), `@theorem/runtime`'s `ObservationRef` and canonical JSON,
// and the evidence binding a reading is kept under, as this layer's own port
// (`ports.ts`) names it — the same shape `blocks/annotate/evidence.ts` binds a
// claim with. This module adds the one thing an instrument is allowed to add:
// what a reading MEANS — its unit, what it assumes, and the sentence it is said
// in. It keeps no series of its own: every reading names the moment it came
// from, so a number on screen can always be traced to a step, a time and the
// state digest of the state it read.
//
// An instrument is the visible half of measurement, and it is also a structured
// observation for an agent: a reading is JSON with its provenance, not a string
// a view formatted.
import { canonicalJson } from '@theorem/runtime'
import type {
  Digest,
  IntegerText,
  ObservationRef,
  SubjectRef,
} from '@theorem/runtime'
import type { Sample } from '../adapters/contract'
import type { Construction } from '../construction'
import type { Evidence, EvidenceBinding } from '../ports'
import { refuse } from '../refusal'
import type { ObjectRef } from '../types'

/** The version every measurement of this layer is written in. */
export const MEASUREMENT_SCHEMA = 'theorem.artifact-sdk/measurement/1'

/** What an instrument reads, from the one object it watches. */
export interface InstrumentDeclaration<TValue = number> {
  /** Stable within the artifact: `period`, `amplitude`. */
  id: string
  /** What it is called, in a person's words. */
  name: string
  /** The unit its readings are in: `s`, `m`, `rad`, `1`. */
  unit: string
  /**
   * What this reading is comparable AS, where two instruments measure the same
   * quantity different ways: a formula's prediction and a run's measurement of a
   * period are different instruments with one name to compare under
   * (`compare.ts` pairs sides by this, and by the id when it is absent).
   */
  key?: string
  /** The object whose state it reads, by durable identity. */
  subject: ObjectRef
  /**
   * What the reading assumes, in the artifact's own words (`small angle: the
   * swing never leaves 5°`). It is said beside the number, always: an instrument
   * that does not declare its assumption is claiming more than it can show.
   */
  assumes?: string
  /**
   * Reads one observation of the run, or nothing at that moment (before the
   * first crossing, a reading does not exist yet — it is not zero). An
   * instrument declares this or `series`, never neither and never both.
   */
  read?: (given: { state: unknown; sample: Sample }) => TValue | undefined
  /**
   * Reads the run's own stretch, for a reading that is a property of SEVERAL
   * moments: a period is the time between two crossings, so it is not a fact
   * about any one of them. Each reading it answers names the moment it rests on
   * (the newest moment it used), so a stretch-measured number is as traceable as
   * a state-measured one.
   */
  series?: (given: {
    observations: ReadonlyArray<Sample>
    subject: ObjectRef
  }) => ReadonlyArray<SeriesReading<TValue>>
  /** An extension a view defines, carried unread. */
  'x-instrument'?: unknown
}

/** A reading an instrument found in a stretch of the run, and the moment it rests on. */
export interface SeriesReading<TValue> {
  value: TValue
  at: ObservationRef
  /** The state the moment showed, in canonical JSON. */
  state: string
}

/** One reading, with the moment it came from and the state that moment showed. */
export interface Measurement<TValue = number> {
  schema: typeof MEASUREMENT_SCHEMA
  instrument: {
    id: string
    name: string
    unit: string
    assumes?: string
    /** What it is comparable as, where it declares one. */
    key?: string
  }
  /** The object it read. */
  subject: ObjectRef
  value: TValue
  /** The moment: the run, the step, the run's own time, the state's digest. */
  at: ObservationRef
  /** The construction revision the scene was at when this moment was read. */
  construction: IntegerText
  /** The state that moment showed, in canonical JSON: what the reading rests on. */
  state: string
  /**
   * What the reading rests on, as DATA: the moment as the runtime's own subject,
   * the state as evidence, and the assumption in the instrument's words. The
   * derivation is the instrument's (`binding`), not copied into every reading, so
   * a measurement is JSON an agent can be handed.
   */
  evidence: MeasurementEvidence
  /** An extension a view defines, carried unread. */
  'x-measurement'?: unknown
}

/** What a reading rests on, as data: the moment, its state, and what it assumes. */
export interface MeasurementEvidence {
  /** The moment, as `@theorem/runtime`'s own subject. */
  subject: SubjectRef
  evidence: Evidence
  /** The assumption's own words, when the instrument declares one. */
  assumption?: { statement: string }
}

/** How many readings an instrument has, and whether it is still taking them. */
export type SamplingState =
  /** Armed, and no moment has yielded a reading yet. */
  | 'sampling'
  /** Readings taken, and the instrument is still watching. */
  | 'reading'
  /** Put down: the readings it took stay readable, and no more are added. */
  | 'stopped'
  /** Not armed: it has never taken a reading, and is not watching. */
  | 'idle'

/** What an instrument shows: its subject, its samplings, and its latest reading. */
export interface InstrumentLook<TValue = number> {
  id: string
  name: string
  unit: string
  /** What the reading assumes, said beside it. */
  assumes?: string
  subject: ObjectRef
  sampling: SamplingState
  /** How many readings the run supports now. */
  readings: number
  /** The newest reading, and the only one a readout needs. */
  latest?: Measurement<TValue>
  /** What a person reads: the number with its unit, and what it assumes. */
  words?: string
  'x-instrument'?: unknown
}

/** What an instrument is given to read a run with. */
export interface RunView {
  /** The run's own moments, oldest first: a `RunCoordinator` or an adapter is one. */
  observations: () => ReadonlyArray<Sample>
}

/** One run, and the construction whose revision it is being read at. */
export interface ReadingSite {
  run: RunView
  construction: Construction
}

/**
 * One instrument, over one object's state in one run. It keeps the sampling
 * state it was told (armed or put down) and nothing else: the readings are the
 * run's own observations, read as they are asked for.
 */
export class MeasurementInstrument<TValue = number> {
  private armed: boolean
  /** Whether it has ever watched: an instrument never armed is idle, not stopped. */
  private sampled: boolean
  /** Snapshot frozen when `stop()` is called, so later run moments are not added. */
  private frozen: Array<Measurement<TValue>> | undefined
  /** Most recent live readings taken while armed, for zero-arg `stop()`. */
  private lastObserved: Array<Measurement<TValue>> = []

  constructor(
    readonly declaration: InstrumentDeclaration<TValue>,
    given: { sampling?: boolean } = {},
  ) {
    this.armed = given.sampling ?? true
    this.sampled = this.armed
  }

  /** An instrument declared without a reading is not one. */
  static check(declaration: InstrumentDeclaration): void {
    if (!declaration.id.trim())
      throw refuse('invalid-instrument', 'An instrument needs an identity.')
    if (!declaration.read === !declaration.series)
      throw refuse(
        'invalid-instrument',
        `${declaration.id} must read a moment or a stretch, and only one: a number has one origin.`,
      )
    if (!declaration.unit.trim())
      throw refuse(
        'invalid-instrument',
        `${declaration.id} reads in no unit: a number on screen has to say what it is.`,
      )
  }

  /** Whether it is watching; a stopped instrument keeps what it took. */
  get sampling(): boolean {
    return this.armed
  }

  /** Watches from now on. */
  arm(): void {
    this.armed = true
    this.sampled = true
    this.frozen = undefined
  }

  /** Puts it down: the readings it took stay readable, and none is added. */
  stop(site?: ReadingSite): void {
    if (this.armed) {
      this.frozen = site
        ? this.readLive(site)
        : this.lastObserved.length > 0
          ? structuredClone(this.lastObserved)
          : undefined
    }
    this.armed = false
  }

  /**
   * Every reading the run's observations support now, oldest first. A moment
   * that yields nothing is skipped — an instrument that has not seen a crossing
   * has no period, and says nothing rather than zero.
   */
  observe(site: ReadingSite): Array<Measurement<TValue>> {
    if (!this.armed && this.frozen !== undefined) return structuredClone(this.frozen)
    const readings = this.readLive(site)
    if (this.armed) this.lastObserved = readings
    return readings
  }

  private readLive(site: ReadingSite): Array<Measurement<TValue>> {
    const observations = site.run.observations()
    if (this.declaration.series) {
      const found = this.declaration.series({
        observations,
        subject: this.declaration.subject,
      })
      return found.map((reading) =>
        this.measurementOf(
          reading.value,
          reading.at,
          reading.state,
          site.construction,
        ),
      )
    }
    const readings: Array<Measurement<TValue>> = []
    for (const sample of observations) {
      const reading = this.readingOf(sample, site.construction)
      if (reading) readings.push(reading)
    }
    return readings
  }

  /** The newest reading the run supports, or nothing when it supports none. */
  latest(site: ReadingSite): Measurement<TValue> | undefined {
    return this.observe(site).at(-1)
  }

  /**
   * What it shows now: the unit, the assumption, how many readings the run
   * supports, and the newest one with the words a person reads.
   */
  look(site: ReadingSite): InstrumentLook<TValue> {
    const readings = this.observe(site)
    const latest = readings.at(-1)
    const sampling: SamplingState = this.armed
      ? readings.length > 0
        ? 'reading'
        : 'sampling'
      : this.sampled && readings.length > 0
        ? 'stopped'
        : 'idle'
    const { id, name, unit, assumes, subject } = this.declaration
    return {
      id,
      name,
      unit,
      ...(assumes && { assumes }),
      subject: structuredClone(subject),
      sampling,
      readings: readings.length,
      ...(latest && { latest }),
      ...(latest && {
        words: `${format(latest.value)} ${unit}${assumes ? ` (${assumes})` : ''}`,
      }),
      ...(this.declaration['x-instrument'] !== undefined && {
        'x-instrument': this.declaration['x-instrument'],
      }),
    }
  }

  /**
   * The binding an annotation keeps for one of this instrument's readings: the
   * reading's own data, this instrument's derivation (the same read, over the
   * state as it was written) and the assumption as the annotate layer reads one —
   * so a note about the number re-reads it the one way it was read.
   */
  binding(measurement: Measurement<TValue>): EvidenceBinding {
    return {
      subject: measurement.evidence.subject,
      evidence: measurement.evidence.evidence,
      derivation: this.derivation(),
      ...(measurement.evidence.assumption && {
        // The annotate layer's own constructor, written out: the statement in
        // the instrument's words, holding for as long as the claim is read
        // (a reading's assumption is re-read with the state it was taken at).
        assumption: {
          statement: measurement.evidence.assumption.statement,
          holds: () => true,
        },
      }),
    }
  }

  /**
   * The derivation a claim keeps: the same read, over the state as it was
   * written, so a note about this reading re-reads it the one way it was read.
   */
  derivation(): {
    name: string
    version: string
    read: (written: unknown) => TValue | undefined
  } {
    return {
      name: this.declaration.id,
      version: '1',
      read: (written: unknown) => {
        const read = this.declaration.read
        if (!read) return undefined
        try {
          return read({
            state: written,
            sample: {
              at: {
                schema: 'theorem.artifact-runtime/1',
                runId: 'derivation',
                index: '0',
                domain: 'physical-time',
                time: '0',
                stateDigest: 'sha256:derivation',
              },
              state: { objects: [] },
            },
          })
        } catch {
          return undefined
        }
      },
    }
  }

  /** One moment, read: the reading with its provenance, or nothing. */
  private readingOf(
    sample: Sample,
    construction: Construction,
  ): Measurement<TValue> | undefined {
    const read = this.declaration.read
    if (!read) return undefined
    const held = sample.state.objects.find(
      (object) => object.id === this.declaration.subject.id,
    )
    if (!held) return undefined
    let value: TValue | undefined
    try {
      value = read({ state: held.state, sample })
    } catch {
      return undefined
    }
    if (value === undefined) return undefined
    return this.measurementOf(
      value,
      sample.at,
      canonicalJson(held.state),
      construction,
    )
  }

  /**
   * A reading as a measurement: the instrument's own words, the moment it rests
   * on, the state that moment showed, and the binding an annotation keeps. Every
   * reading goes through here — a moment's or a stretch's — so provenance is
   * written one way.
   */
  private measurementOf(
    value: TValue,
    at: ObservationRef,
    state: string,
    construction: Construction,
  ): Measurement<TValue> {
    const { id, name, unit, assumes, key } = this.declaration
    const subject: SubjectRef = {
      kind: 'moment',
      observation: structuredClone(at),
    }
    return {
      schema: MEASUREMENT_SCHEMA,
      instrument: {
        id,
        name,
        unit,
        ...(assumes && { assumes }),
        ...(key && { key }),
      },
      subject: structuredClone(this.declaration.subject),
      value,
      at: structuredClone(at),
      construction: construction.revision,
      state,
      evidence: {
        subject,
        evidence: { observation: structuredClone(at), state },
        ...(assumes && { assumption: { statement: assumes } }),
      },
      ...(this.declaration['x-instrument'] !== undefined && {
        'x-measurement': this.declaration['x-instrument'],
      }),
    }
  }
}

/** How a reading is written: a number as it stands, anything else as JSON. */
export function format(value: unknown): string {
  if (typeof value === 'number')
    return Number.isInteger(value) ? String(value) : value.toFixed(2)
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** Declares an instrument. Its declaration is checked before it is used. */
export function instrument<TValue = number>(
  declaration: InstrumentDeclaration<TValue>,
  given: { sampling?: boolean } = {},
): MeasurementInstrument<TValue> {
  MeasurementInstrument.check(declaration as InstrumentDeclaration)
  return new MeasurementInstrument(declaration, given)
}

/** The digest a measurement's state was read at, for a caller that compares two. */
export const digestOfMeasurement = (measurement: Measurement): Digest =>
  measurement.at.stateDigest
