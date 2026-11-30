// SOURCING: none: the general context layer of docs/plans/durable-artifacts
// (the general-creation addendum, section 5). A question, a piece of feedback
// or an evaluation is about a subject: a source revision, a result, or one
// moment of a run. None of these needs a run, a clock, a scene or a
// checkpoint; a run moment is one kind of subject, used by artifacts that
// execute over time. What a selection inside a subject means is the authored
// artifact's to say: the host carries it with its schema and version and
// never branches on it.
import { canonicalJson, digestOf, isDigest } from './digest'
import {
  ambiguous,
  bridged,
  locationSource,
  nothingElse,
  readObservationRef,
  readReferenceLocation,
  readSourceRef,
  revisionMetadataAgrees,
  revisionOf,
  sameObservation,
  sourceLocation,
  unrepresentable,
} from './session'
import type { Bridged } from './session'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  LIFECYCLES,
  MAX_SELECTOR_BYTES,
} from './types'
import type {
  ArtifactSourceRef,
  BuildRef,
  ComputationTermination,
  Coverage,
  Digest,
  Exactness,
  IntegerText,
  ObservationRef,
  ReferenceLocation,
  Reproducibility,
  ResultSemantics,
  RunRef,
  ValueMeaning,
} from './types'
import { isIntegerText } from './values'

/** A schema and its version, as an adapter, selector or representation declares itself. */
export interface Versioned {
  schema: string
  version: string
}

/**
 * How a result came to be. `computed`: made inside a project, from a source,
 * an optional build and inputs, by an optional operation; a run and moment
 * are optional execution details. `captured`: read from somewhere else (an
 * App's own data, an upload, a measurement, an external service's response).
 * What is known of its producer is kept, what is not is listed in
 * `unknowns`, and no build or reproducibility is invented for it. The
 * capturing adapter's build names the capture, not the producer.
 */
export type ResultProvenance =
  | {
      kind: 'computed'
      source: ArtifactSourceRef
      build?: BuildRef['id']
      operation?: Versioned & { name: string }
      inputs?: Record<string, Digest>
      execution?: { runId?: string; observation?: ObservationRef }
    }
  | {
      kind: 'captured'
      /** When it was captured: an RFC 3339 instant with its offset. */
      capturedAt: string
      /** What did the capturing: the App or adapter revision that read it. */
      capturer?: { source: ArtifactSourceRef; build?: BuildRef['id'] }
      /**
       * The system observed and the version of its data at capture, when it
       * has one (`reservations`, `"rev-412"`); an unversioned response leaves
       * `version` out and says so in `unknowns`.
       */
      from?: { system: string; version?: string; locator?: string }
      /** What is known of the producer, as the capture reported it. */
      producer?: Record<string, string>
      /** What is not known: `producer-build`, `data-version`, `instrument-calibration`, … */
      unknowns: Array<string>
    }

/**
 * One immutable output or piece of data, by the digest of its bytes (or of
 * its canonical JSON), with how it came to be. Its `id` is the digest of
 * everything else, so the same bytes from another provenance are another
 * result.
 */
export interface ResultRef {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  content: Digest
  bytes?: IntegerText
  /** `application/json`, `model/gltf-binary`, `text/csv`, `audio/wav`, … */
  mediaType: string
  /** What the bytes mean, as the authoring capability names it. */
  representation?: Versioned
  provenance: ResultProvenance
  /** `unknown` for a capture: nothing is claimed about reproducing it. */
  reproducibility: Reproducibility | 'unknown'
  /**
   * What the result says about itself: lifecycle, coverage, exactness and
   * why the computation stopped, as four independent facts. Part of what the
   * id digests, so a result cannot be upgraded to complete or exact under
   * its old id. Left out of a record that states none, which keeps the id
   * it had before this member existed.
   */
  semantics?: ResultSemantics
}

/** What a question, feedback or evaluation is about. */
export type SubjectRef =
  | { kind: 'source'; source: ArtifactSourceRef }
  | { kind: 'result'; result: ResultRef }
  /** One moment of a run, for an artifact that executes over time. */
  | { kind: 'moment'; observation: ObservationRef; run?: RunRef }

/**
 * A place inside a subject: a component, a mesh face, a cell, a data row, a
 * waveform interval, a passage. Its `value` is JSON the authored artifact
 * interprets under `schema`/`version`; the host carries it unread.
 */
export interface SelectionRef extends Versioned {
  value: unknown
  /** How a person would name it, for display only. */
  label?: string
}

/** The selector a host uses for a `[data-entity-id]` it saw clicked, when the App names none. */
export const ENTITY_SELECTOR: Versioned = {
  schema: 'theorem.entity-id',
  version: '1',
}

/**
 * What is on screen, bound together: the presentation actually rendered
 * (which may be older than the latest source, when a newer one failed), the
 * subject it shows (which may come from older source still, when a
 * presentation-only revision reuses it), where inside it, and how the
 * presentation reads it.
 */
export interface ContextBinding {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  presentation: { source: ArtifactSourceRef; build?: BuildRef['id'] }
  subject?: SubjectRef
  selection?: SelectionRef
  /** The interpretation the presentation reads the subject through. */
  mapping?: Versioned
  /** When the latest source is not the one on screen: why, and which it is. */
  latest?: { source: ArtifactSourceRef; status: 'building' | 'failed' }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

const text = (value: unknown, limit = 400): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit

const readVersioned = (value: unknown): Versioned | undefined => {
  const ref = record(value)
  return ref && text(ref.schema, 200) && text(ref.version, 100)
    ? { schema: ref.schema, version: ref.version }
    : undefined
}

/** The parts of a result its id is the digest of. */
const identified = (result: Omit<ResultRef, 'id'> | ResultRef) => {
  const { id: _id, ...rest } = result as ResultRef
  return rest
}

/**
 * A result reference with its id computed. A capture is never given a
 * reproducibility other than `unknown`; a computed result without a stated
 * one is `recorded`.
 */
export async function resultRef(
  result: Omit<ResultRef, 'id' | 'schema' | 'reproducibility'> & {
    reproducibility?: ResultRef['reproducibility']
  },
): Promise<ResultRef> {
  const reproducibility =
    result.provenance.kind === 'captured'
      ? 'unknown'
      : (result.reproducibility ?? 'recorded')
  if (result.semantics !== undefined) {
    const problem = semanticsProblem(result.semantics)
    if (problem) throw new Error(`The result's semantics are refused: ${problem}`)
  }
  // An owned copy, taken before the wait: what the caller changes later is
  // neither hashed nor returned.
  const body = structuredClone({
    ...result,
    schema: ARTIFACT_RUNTIME_SCHEMA,
    reproducibility,
  }) satisfies Omit<ResultRef, 'id'>
  return { ...body, id: await digestOf(body) }
}

/** Whether a result's id is the digest of the rest of it. */
export async function resultIdHolds(result: ResultRef): Promise<boolean> {
  return (await digestOf(identified(result))) === result.id
}

// ── What a result says about itself (IMP-COR-004) ───────────────────────────

/** The members of each tagged variant, besides `kind`; every one is text. */
const VARIANTS = {
  coverage: {
    complete_for_snapshot: ['snapshot'],
    partial: ['scope', 'reason'],
    unknown: ['reason'],
  },
  exactness: {
    exact_in_domain: ['domain'],
    approximate: ['method'],
    saturated: ['bound'],
    qualified: ['qualifier'],
  },
  termination: {
    completed: [],
    converged_under_contract: ['criterion'],
    bounded_complete: ['bound'],
    suspended: [],
    cancelled: [],
    budget_exceeded: ['budget'],
    diverged: ['reason'],
    typed_fault: ['code', 'detail'],
  },
  valueMeaning: {
    probability: [],
    ranking_score: [],
    model_score: [],
    interval: [],
    measurement: [],
    count: [],
    other: ['label'],
  },
} as const satisfies Record<string, Record<string, ReadonlyArray<string>>>

/** A tagged variant read exactly: a known `kind`, its members as text, nothing else. */
function readTagged<T>(
  value: unknown,
  variants: Record<string, ReadonlyArray<string>>,
): T | undefined {
  const ref = record(value)
  const fields =
    typeof ref?.kind === 'string' && Object.hasOwn(variants, ref.kind)
      ? variants[ref.kind]
      : undefined
  if (!ref || !fields) return undefined
  if (Object.keys(ref).length !== fields.length + 1) return undefined
  return fields.every((field) => typeof ref[field] === 'string')
    ? (ref as T)
    : undefined
}

const SEMANTICS_KEYS = new Set([
  'lifecycle',
  'coverage',
  'exactness',
  'termination',
  'evidenceClass',
  'units',
  'valueMeaning',
  'assumptions',
  'witnessRefs',
  'dependencyRefs',
  'stopReason',
])

const blank = (value: string) => !value.trim()

/**
 * What is wrong with a semantics record, or undefined. It refuses empty
 * statements and references that name nothing; it does not relate the four
 * axes to one another, because they vary independently. An empty list is a
 * problem too: the owner leaves one out, so a record that wrote one would
 * not have the id the owner computes.
 */
export function semanticsProblem(semantics: ResultSemantics): string | undefined {
  const empty = (what: string, statement: string | undefined) =>
    statement !== undefined && blank(statement) ? `${what} is empty` : undefined
  const { coverage, exactness, termination, valueMeaning } = semantics
  const named =
    coverage.kind === 'complete_for_snapshot'
      ? [empty('the coverage snapshot', coverage.snapshot)]
      : coverage.kind === 'partial'
        ? [empty('the coverage scope', coverage.scope), empty('the coverage reason', coverage.reason)]
        : [empty('the coverage reason', coverage.reason)]
  const exact =
    exactness.kind === 'exact_in_domain'
      ? empty('the exactness domain', exactness.domain)
      : exactness.kind === 'approximate'
        ? empty('the approximation method', exactness.method)
        : exactness.kind === 'saturated'
          ? empty('the saturation bound', exactness.bound)
          : empty('the exactness qualifier', exactness.qualifier)
  const stopped =
    termination?.kind === 'converged_under_contract'
      ? empty('the convergence criterion', termination.criterion)
      : termination?.kind === 'bounded_complete'
        ? empty('the completeness bound', termination.bound)
        : termination?.kind === 'budget_exceeded'
          ? empty('the budget', termination.budget)
          : termination?.kind === 'diverged'
            ? empty('the divergence reason', termination.reason)
            : termination?.kind === 'typed_fault'
              ? empty('the fault code', termination.code)
              : undefined
  const problem = [
    ...named,
    exact,
    stopped,
    empty('the evidence class', semantics.evidenceClass),
    empty('the units', semantics.units),
    valueMeaning?.kind === 'other' ? empty('the value meaning', valueMeaning.label) : undefined,
    empty('the stop reason', semantics.stopReason),
    ...(semantics.assumptions ?? []).map((assumption) => empty('an assumption', assumption)),
  ].find((found) => found !== undefined)
  if (problem) return problem
  for (const list of ['assumptions', 'witnessRefs', 'dependencyRefs'] as const)
    if (semantics[list]?.length === 0)
      return `${list} is empty; leave it out instead of writing an empty list`
  for (const location of [
    ...(semantics.witnessRefs ?? []),
    ...(semantics.dependencyRefs ?? []),
  ])
    if (!readReferenceLocation(location)) return 'a reference names nothing or contradicts itself'
  const witnesses = (semantics.witnessRefs ?? []).map((location) => canonicalJson(location))
  return new Set(witnesses).size === witnesses.length ? undefined : 'a witness is listed twice'
}

/**
 * A semantics record read from JSON, or undefined: every member of the shape
 * the owner writes and no other, text where text is meant, and nothing the
 * owner would refuse. A confidence number, a success flag or any member this
 * record does not define makes it undefined.
 */
export function readResultSemantics(value: unknown): ResultSemantics | undefined {
  const ref = record(value)
  if (!ref || Object.keys(ref).some((key) => !SEMANTICS_KEYS.has(key))) return undefined
  if (!LIFECYCLES.includes(ref.lifecycle as ResultSemantics['lifecycle'])) return undefined
  if (!readTagged<Coverage>(ref.coverage, VARIANTS.coverage)) return undefined
  if (!readTagged<Exactness>(ref.exactness, VARIANTS.exactness)) return undefined
  if (
    ref.termination !== undefined &&
    !readTagged<ComputationTermination>(ref.termination, VARIANTS.termination)
  )
    return undefined
  if (
    ref.valueMeaning !== undefined &&
    !readTagged<ValueMeaning>(ref.valueMeaning, VARIANTS.valueMeaning)
  )
    return undefined
  if (typeof ref.evidenceClass !== 'string') return undefined
  for (const key of ['units', 'stopReason'])
    if (ref[key] !== undefined && typeof ref[key] !== 'string') return undefined
  if (
    ref.assumptions !== undefined &&
    !(Array.isArray(ref.assumptions) && ref.assumptions.every((item) => typeof item === 'string'))
  )
    return undefined
  for (const key of ['witnessRefs', 'dependencyRefs'])
    if (
      ref[key] !== undefined &&
      !(Array.isArray(ref[key]) && (ref[key] as Array<unknown>).every((item) => readReferenceLocation(item)))
    )
      return undefined
  const semantics = ref as unknown as ResultSemantics
  return semanticsProblem(semantics) === undefined ? semantics : undefined
}

/**
 * Whether every axis says the call finished, covered the whole of its
 * snapshot, exactly, and the computation ran to completion (or did not say
 * how it stopped). Nothing less is plain success: not a partial cover, an
 * approximation, a computation that converged under a contract or ran out of
 * budget, or a lifecycle that is not `completed`.
 */
export const isPlainSuccess = (semantics: ResultSemantics): boolean =>
  semantics.lifecycle === 'completed' &&
  semantics.coverage.kind === 'complete_for_snapshot' &&
  semantics.exactness.kind === 'exact_in_domain' &&
  (semantics.termination === undefined || semantics.termination.kind === 'completed')

function readProvenance(value: unknown): ResultProvenance | undefined {
  const ref = record(value)
  if (ref?.kind === 'computed')
    return readSourceRef(ref.source)
      ? (ref as unknown as ResultProvenance)
      : undefined
  if (ref?.kind === 'captured')
    return text(ref.capturedAt, 64) &&
      Array.isArray(ref.unknowns) &&
      ref.unknowns.every((item) => text(item, 200)) &&
      !('build' in ref) &&
      !('source' in ref)
      ? (ref as unknown as ResultProvenance)
      : undefined
  return undefined
}

/** A result reference read from JSON, or undefined. The id is not recomputed; resultIdHolds does. */
export function readResultRef(value: unknown): ResultRef | undefined {
  const ref = record(value)
  if (!ref || ref.schema !== ARTIFACT_RUNTIME_SCHEMA) return undefined
  if (!isDigest(ref.id) || !isDigest(ref.content)) return undefined
  if (ref.bytes !== undefined && !isIntegerText(ref.bytes)) return undefined
  if (!text(ref.mediaType, 200)) return undefined
  if (ref.representation !== undefined && !readVersioned(ref.representation))
    return undefined
  const provenance = readProvenance(ref.provenance)
  if (!provenance) return undefined
  const reproducible = ['deterministic', 'recorded', 'nondeterministic', 'unknown']
  if (!reproducible.includes(String(ref.reproducibility))) return undefined
  if (provenance.kind === 'captured' && ref.reproducibility !== 'unknown')
    return undefined
  if (ref.semantics !== undefined && !readResultSemantics(ref.semantics))
    return undefined
  return ref as unknown as ResultRef
}

/** A subject read from JSON, or undefined. */
export function readSubjectRef(value: unknown): SubjectRef | undefined {
  const ref = record(value)
  if (ref?.kind === 'source') {
    const source = readSourceRef(ref.source)
    return source && { kind: 'source', source }
  }
  if (ref?.kind === 'result') {
    const result = readResultRef(ref.result)
    return result && { kind: 'result', result }
  }
  if (ref?.kind === 'moment') {
    const observation = readObservationRef(ref.observation)
    if (!observation) return undefined
    const run = record(ref.run)
    return run && run.id === observation.runId
      ? { kind: 'moment', observation, run: run as unknown as RunRef }
      : { kind: 'moment', observation }
  }
  return undefined
}

/** A selection read from JSON, or undefined. Its value must be JSON of at most 2 KB. */
export function readSelectionRef(value: unknown): SelectionRef | undefined {
  const ref = record(value)
  const versioned = readVersioned(ref)
  if (!ref || !versioned || !('value' in ref)) return undefined
  let json: string
  try {
    json = canonicalJson(ref.value)
  } catch {
    return undefined
  }
  if (new TextEncoder().encode(json).length > 2048) return undefined
  return {
    ...versioned,
    value: ref.value,
    ...(text(ref.label, 200) && { label: ref.label }),
  }
}

/** Whether two subjects name the same thing exactly. */
export function sameSubject(
  a: SubjectRef | undefined,
  b: SubjectRef | undefined,
): boolean {
  if (!a || !b || a.kind !== b.kind) return false
  if (a.kind === 'source' && b.kind === 'source')
    return canonicalJson(a.source) === canonicalJson(b.source)
  if (a.kind === 'result' && b.kind === 'result')
    return a.result.id === b.result.id
  if (a.kind === 'moment' && b.kind === 'moment')
    return sameObservation(a.observation, b.observation)
  return false
}

/** A short name for a subject, for a person to read. */
export function subjectLabel(subject: SubjectRef): string {
  if (subject.kind === 'source')
    return subject.source.kind === 'document'
      ? `revision ${subject.source.position}`
      : `commit ${subject.source.commit.slice(0, 12)}`
  if (subject.kind === 'result') {
    const from = subject.result.provenance
    return from.kind === 'captured' && from.from
      ? `${from.from.system}${from.from.version ? ` at ${from.from.version}` : ''}, captured ${from.capturedAt}`
      : `result ${subject.result.content.slice(7, 19)}`
  }
  return `${subject.observation.domain} ${subject.observation.time} of ${subject.observation.runId}`
}

/** A context binding read from JSON, or undefined. */
export function readContextBinding(value: unknown): ContextBinding | undefined {
  const ref = record(value)
  if (!ref || ref.schema !== ARTIFACT_RUNTIME_SCHEMA) return undefined
  const presentation = record(ref.presentation)
  const source = readSourceRef(presentation?.source)
  if (!source) return undefined
  const subject = ref.subject === undefined ? undefined : readSubjectRef(ref.subject)
  if (ref.subject !== undefined && !subject) return undefined
  const selection =
    ref.selection === undefined ? undefined : readSelectionRef(ref.selection)
  if (ref.selection !== undefined && !selection) return undefined
  const mapping = ref.mapping === undefined ? undefined : readVersioned(ref.mapping)
  if (ref.mapping !== undefined && !mapping) return undefined
  return ref as unknown as ContextBinding
}

/**
 * The binding of what is on screen. A question or a piece of feedback takes
 * `capture()` when it is made and keeps that copy, so a later selection, a
 * newer build or newer data never changes what it was about.
 */
export class ContextSession {
  private binding: ContextBinding | undefined
  private readonly listeners = new Set<() => void>()

  get current(): ContextBinding | undefined {
    return this.binding
  }

  set(binding: ContextBinding | undefined): void {
    // A binding written by plain JavaScript, or by another version, is refused.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (binding && binding.schema !== ARTIFACT_RUNTIME_SCHEMA)
      throw new Error(
        `A context binding of ${String(binding.schema)} is not ${ARTIFACT_RUNTIME_SCHEMA}`,
      )
    this.binding = binding
    for (const listener of this.listeners) listener()
  }

  /** Moves to another subject (and drops the selection, which was inside the old one). */
  focus(subject: SubjectRef | undefined, selection?: SelectionRef): void {
    if (!this.binding) return
    const { selection: _old, subject: _subject, ...rest } = this.binding
    this.set({
      ...rest,
      ...(subject && { subject }),
      ...(selection && { selection }),
    })
  }

  select(selection: SelectionRef | undefined): void {
    if (!this.binding) return
    const { selection: _old, ...rest } = this.binding
    this.set({ ...rest, ...(selection && { selection }) })
  }

  capture(): ContextBinding | undefined {
    return this.binding && structuredClone(this.binding)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

// ── Results and subjects as references (IMP-COR-002) ────────────────────────

/** A result named by reference: its id, and the content digest the reference was pinned to, when it was. */
export interface ResultPointer {
  id: Digest
  content?: Digest
}

/** A subject named by reference rather than carried whole. */
export type SubjectPointer =
  | { kind: 'source'; source: ArtifactSourceRef }
  | { kind: 'result'; result: ResultPointer }
  | { kind: 'moment'; observation: ObservationRef }

/**
 * The result, pinned to the digest of its bytes. The pin is on the location,
 * not inside the artifact reference, so a result keeps one identity however
 * it is pinned.
 */
export const resultLocation = (result: Pick<ResultRef, 'id' | 'content'>): ReferenceLocation => ({
  resource: { kind: 'artifact', artifactId: result.id },
  revision: result.content,
  revisionKind: 'content_digest',
})

/**
 * What a subject points at. Total except for a moment whose observation does
 * not fit a selector. A moment's embedded run is the resolution of the run it
 * names, not part of the reference, and is not carried.
 */
export function subjectLocation(subject: SubjectRef): Bridged<ReferenceLocation> {
  if (subject.kind === 'source') return bridged(sourceLocation(subject.source))
  if (subject.kind === 'result') return bridged(resultLocation(subject.result))
  const { observation } = subject
  const bytes = new TextEncoder().encode(canonicalJson(observation)).length
  return bytes > MAX_SELECTOR_BYTES
    ? unrepresentable(
        'moment',
        `the observation is ${bytes} bytes; a selector holds at most ${MAX_SELECTOR_BYTES}`,
      )
    : bridged({
        resource: { kind: 'run', runId: observation.runId },
        revision: observation.stateDigest,
        revisionKind: 'content_digest',
        selector: observation,
      })
}

/** The result a location names, and the content digest it was pinned to. */
export function locationResult(location: ReferenceLocation): Bridged<ResultPointer> {
  const family = 'result'
  const { resource } = location
  if (resource.kind !== 'artifact')
    return unrepresentable(family, `a ${resource.kind} is not an artifact`)
  if (!isDigest(resource.artifactId))
    return ambiguous(
      family,
      'an artifact whose id is not a sha256 digest is an artifact, and not necessarily a result',
    )
  if (resource.revision !== undefined)
    return unrepresentable(
      family,
      "an artifact revision is not a result's content digest; pin the location instead",
    )
  const clean = nothingElse(family, location, { anchor: false, digest: false })
  if (clean.status !== 'ok') return clean
  if (location.revision === undefined) return bridged({ id: resource.artifactId })
  const revision = revisionOf(family, location, 'content_digest')
  if (revision.status !== 'ok') return revision
  return typeof revision.value === 'string' && isDigest(revision.value)
    ? bridged({ id: resource.artifactId, content: revision.value })
    : unrepresentable(family, `${JSON.stringify(revision.value)} is not a content digest`)
}

/** The subject a location names, by reference. */
export function locationSubject(location: ReferenceLocation): Bridged<SubjectPointer> {
  const family = 'subject'
  const { resource } = location
  if (resource.kind === 'graph-object' || resource.kind === 'extension') {
    const source = locationSource(location)
    return source.status === 'ok' ? bridged({ kind: 'source', source: source.value }) : source
  }
  if (resource.kind === 'artifact') {
    const result = locationResult(location)
    return result.status === 'ok' ? bridged({ kind: 'result', result: result.value }) : result
  }
  if (resource.kind !== 'run')
    return unrepresentable(family, `a ${resource.kind} is not a subject`)
  if (!revisionMetadataAgrees(location))
    return unrepresentable(family, "the location's revision metadata contradicts itself")
  if (location.selector === undefined)
    return unrepresentable(family, 'a run without a selector names the run, not a moment of it')
  const observation = readObservationRef(location.selector)
  if (!observation)
    return unrepresentable(family, "the selector is not an observation of a run")
  const pinned = revisionOf(family, location, 'content_digest')
  if (pinned.status !== 'ok') return pinned
  if (observation.runId !== resource.runId || observation.stateDigest !== String(pinned.value))
    return unrepresentable(
      family,
      "the selector's observation is not the run and state the location names",
    )
  if (
    location.range !== undefined ||
    location.anchor !== undefined ||
    location.alias !== undefined ||
    location.contentDigest !== undefined
  )
    return unrepresentable(family, 'the location carries a member a moment cannot hold')
  return bridged({ kind: 'moment', observation })
}
