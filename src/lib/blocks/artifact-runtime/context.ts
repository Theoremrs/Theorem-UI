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
  isPinnedLocation,
  locationSource,
  nothingElse,
  readObservationRef,
  readReferenceLocation,
  readReferenceResource,
  readSourceRef,
  resourceIdentity,
  revisionMetadataAgrees,
  revisionOf,
  revisionsAgree,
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
  ReferenceResource,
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
  /**
   * Everything the result's meaning rests on, by category: sources, schemas,
   * mappings, rules, algebras, annotation projections, operations, model or
   * preprocessing choices, native engines and numerical conventions, and
   * whether that list is complete (IMP-COR-016). Held in canonical order and
   * part of what the id digests, so a result cannot drop a dependency, or
   * claim to have recorded all of them, under its old id. A result without
   * this member recorded nothing: a correction to anything expands to it.
   */
  dependencies?: SemanticDependencySet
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
 * What drew or played what a presentation shows, and under which settings.
 * A frame is only comparable to another one, or to a stored one, when the
 * renderer and everything that changes its output are the same, so the
 * settings are named rather than assumed: `colorSpace`, `devicePixelRatio`,
 * `sampleRate`, `camera`, `antialiasing`. At least one is stated.
 */
export interface RendererRef {
  /** What renders: `three.js`, `webaudio`, `svg`, `canvas2d`; the artifact names it. */
  kind: string
  version: string
  /** The renderer's own bytes, when it is a build output. */
  executable?: Digest
  build?: BuildRef['id']
  environment: Record<string, string>
}

/**
 * What is on screen, bound together: the presentation actually rendered
 * (which may be older than the latest source, when a newer one failed), the
 * subject it shows (which may come from older source still, when a
 * presentation-only revision reuses it), where inside it, and how the
 * presentation reads it.
 *
 * Three optional members say what the pixels or samples are of (IMP-COR-014).
 * They are the presentation's own statement, set when it draws, and they are
 * independent of `subject`, which the surrounding interface may refresh before
 * the canvas is redrawn: `observed` is the native revision the last draw was
 * made from, `renderer` what drew it, and `selectors` what each thing the view
 * names (a mesh, a track, a control) is in the owner's own terms. A binding
 * without them says nothing about perception, and `absentPerception` reports
 * that explicitly.
 */
export interface ContextBinding {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  presentation: {
    source: ArtifactSourceRef
    build?: BuildRef['id']
    renderer?: RendererRef
    /** A pinned revision of the native object the presentation draws. */
    observed?: ReferenceLocation
    /** View selector to the owner's selector, opaque to the host. */
    selectors?: Record<string, SelectionRef>
  }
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
  if (body.dependencies !== undefined)
    body.dependencies = await canonicalDependencies(body.dependencies)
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
  if (ref.dependencies !== undefined && dependencyProblem(ref.dependencies) !== undefined)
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

/** A renderer read from JSON, or undefined: named, versioned, and stating at least one setting. */
export function readRendererRef(value: unknown): RendererRef | undefined {
  const ref = record(value)
  const environment = record(ref?.environment)
  if (
    !ref ||
    !exactly(ref, ['kind', 'version', 'environment'], ['executable', 'build']) ||
    !text(ref.kind, 200) ||
    !text(ref.version, 200) ||
    (ref.executable !== undefined && !isDigest(ref.executable)) ||
    (ref.build !== undefined && !isDigest(ref.build)) ||
    !environment
  )
    return undefined
  const settings = Object.entries(environment)
  if (settings.length === 0 || !settings.every(([name, setting]) => text(name, 200) && text(setting)))
    return undefined
  return structuredClone(ref) as unknown as RendererRef
}

/** A map from view selectors to the owner's selectors, read from JSON, or undefined. */
export function readSelectorMap(value: unknown): Record<string, SelectionRef> | undefined {
  const map = record(value)
  if (!map) return undefined
  const entries = Object.entries(map).map(([name, selection]) => [name, readSelectionRef(selection)] as const)
  return entries.every(([name, selection]) => text(name, 200) && selection !== undefined)
    ? Object.fromEntries(entries as Array<[string, SelectionRef]>)
    : undefined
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
  // Perception members are additive: absent is a view that predates them.
  if (presentation?.renderer !== undefined && !readRendererRef(presentation.renderer))
    return undefined
  if (presentation?.observed !== undefined) {
    const observed = readReferenceLocation(presentation.observed)
    if (!observed || !isPinnedLocation(observed)) return undefined
  }
  if (presentation?.selectors !== undefined && !readSelectorMap(presentation.selectors))
    return undefined
  return ref as unknown as ContextBinding
}

/**
 * Which perception members a binding does not state. A presentation that
 * predates them is not silently treated as one with nothing to perceive: an
 * agent asking what it shows is told what is missing (IMP-COR-014).
 */
export function absentPerception(
  binding: Pick<ContextBinding, 'presentation'>,
): Array<'renderer' | 'observed' | 'selectors'> {
  const { renderer, observed, selectors } = binding.presentation
  return [
    ...(renderer === undefined ? (['renderer'] as const) : []),
    ...(observed === undefined ? (['observed'] as const) : []),
    ...(selectors === undefined ? (['selectors'] as const) : []),
  ]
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

// ── What a derived result rests on (IMP-COR-016) ────────────────────────────
//
// The browser's half of the dependency ledger in the Rust crate
// theorem-resource-references (`dependency_identity`). The same wire form is
// pinned by one shared vector in both test suites. The ledger names what a
// correction reached; this half keeps what a result rests on, reads the
// ledger's records, and says what they claim.

/** What a derived thing's meaning can rest on, in the order the ledger sorts categories. */
export const DEPENDENCY_CATEGORIES = [
  'source',
  'schema',
  'mapping',
  'rule',
  'algebra',
  'annotation_projection',
  'operation',
  'model_preprocessing',
  'native_engine',
  'convention',
] as const
export type DependencyCategory = (typeof DEPENDENCY_CATEGORIES)[number]

/** The set member that lists each category's references. A convention is a name and a value instead. */
const DEPENDENCY_LISTS = {
  source: 'sourceRefs',
  schema: 'schemaRefs',
  mapping: 'mappingRefs',
  rule: 'ruleRefs',
  algebra: 'algebraRefs',
  annotation_projection: 'annotationProjectionRefs',
  operation: 'operationRefs',
  model_preprocessing: 'modelPreprocessingRefs',
  native_engine: 'nativeEngineRefs',
} as const satisfies Record<Exclude<DependencyCategory, 'convention'>, string>
type DependencyList = (typeof DEPENDENCY_LISTS)[keyof typeof DEPENDENCY_LISTS]
const LIST_MEMBERS = Object.values(DEPENDENCY_LISTS)

const isCategory = (value: unknown): value is DependencyCategory =>
  (DEPENDENCY_CATEGORIES as ReadonlyArray<unknown>).includes(value)

/** Whether a set recorded everything it rests on. */
export type DependencyCompleteness =
  | { kind: 'complete' }
  /** The listed categories may be missing entries: nothing in them can be claimed unaffected. */
  | { kind: 'conservative'; unrecorded: Array<DependencyCategory> }

/**
 * What one derived thing rests on, as the ledger writes it. Every list is
 * present; `conventions` maps a runtime or numerical convention (float
 * width, rounding mode, unit system) to the value in force.
 */
export interface SemanticDependencySet extends Record<DependencyList, Array<ReferenceLocation>> {
  conventions: Record<string, string>
  completeness: DependencyCompleteness
}

/** Where a convention is corrected: a resource like any other, pinned at the value in force. */
export const conventionLocation = (name: string, value: string): ReferenceLocation => ({
  resource: { kind: 'extension', namespace: 'theorem.convention', resourceType: 'convention', id: name },
  revision: value,
})

const unrecordedEverything = (): DependencyCompleteness => ({
  kind: 'conservative',
  unrecorded: [...DEPENDENCY_CATEGORIES],
})

function parseCompleteness(value: unknown): DependencyCompleteness | string {
  // A set that does not say is conservative about every category.
  if (value === undefined) return unrecordedEverything()
  const ref = record(value)
  if (ref?.kind === 'complete' && Object.keys(ref).length === 1) return { kind: 'complete' }
  if (ref?.kind !== 'conservative' || Object.keys(ref).length !== 2 || !Array.isArray(ref.unrecorded))
    return 'completeness is neither complete nor conservative'
  const unrecorded: Array<unknown> = ref.unrecorded
  if (unrecorded.length === 0)
    return 'a conservative set names the categories it did not record; none named is a complete set'
  return unrecorded.every(isCategory)
    ? { kind: 'conservative', unrecorded }
    : 'completeness names a category the ledger does not know'
}

/**
 * A set read from JSON, or what is wrong with it. Strict like the ledger: a
 * member that is not a category is refused rather than ignored, a list that
 * names something unreadable is refused, and a set that does not say whether
 * it is complete is conservative about every category.
 */
function parseDependencySet(value: unknown): SemanticDependencySet | string {
  const ref = record(value)
  if (!ref) return 'a dependency set is not an object'
  const allowed = new Set<string>([...LIST_MEMBERS, 'conventions', 'completeness'])
  const stray = Object.keys(ref).find((key) => !allowed.has(key))
  if (stray !== undefined) return `${stray} is not a dependency category`
  const lists = {} as Record<DependencyList, Array<ReferenceLocation>>
  for (const member of LIST_MEMBERS) {
    const items = ref[member] === undefined ? [] : ref[member]
    if (!Array.isArray(items)) return `${member} is not a list`
    const read = items.map(readReferenceLocation)
    if (!read.every((location) => location !== undefined))
      return `${member} names something that is not a location, or one that contradicts itself`
    lists[member] = read
  }
  const settings = ref.conventions === undefined ? {} : record(ref.conventions)
  if (!settings) return 'conventions is not an object'
  const conventions: Record<string, string> = {}
  for (const [name, setting] of Object.entries(settings)) {
    if (
      typeof setting !== 'string' ||
      blank(setting) ||
      !readReferenceLocation(conventionLocation(name, setting))
    )
      return `the convention ${JSON.stringify(name)} names no value`
    conventions[name] = setting
  }
  const completeness = parseCompleteness(ref.completeness)
  if (typeof completeness === 'string') return completeness
  return { ...lists, conventions, completeness }
}

/** What is wrong with a dependency set, or undefined. */
export const dependencyProblem = (value: unknown): string | undefined => {
  const parsed = parseDependencySet(value)
  return typeof parsed === 'string' ? parsed : undefined
}

/** A dependency set read from JSON with its defaults filled in, or undefined. */
export function readSemanticDependencySet(value: unknown): SemanticDependencySet | undefined {
  const parsed = parseDependencySet(value)
  return typeof parsed === 'string' ? undefined : parsed
}

/**
 * The same knowledge in one order, so equal sets have equal digests: each
 * list sorted by the digest of its entries and de-duplicated, the unrecorded
 * categories in category order, every member present. The ledger sorts the
 * same way, which is why the order is by digest and not by the entry's text.
 */
export async function canonicalDependencySet(
  set: SemanticDependencySet,
): Promise<SemanticDependencySet> {
  const lists = {} as Record<DependencyList, Array<ReferenceLocation>>
  for (const member of LIST_MEMBERS) {
    const keyed = await Promise.all(
      set[member].map(async (location) => [await digestOf(location), location] as const),
    )
    keyed.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    lists[member] = keyed
      .filter(([digest], index) => index === 0 || keyed[index - 1]![0] !== digest)
      .map(([, location]) => location)
  }
  const { completeness } = set
  return {
    ...lists,
    conventions: { ...set.conventions },
    completeness:
      completeness.kind === 'complete'
        ? completeness
        : {
            kind: 'conservative',
            unrecorded: DEPENDENCY_CATEGORIES.filter((category) =>
              completeness.unrecorded.includes(category),
            ),
          },
  }
}

/** `sha256:<hex>` of the canonical set's canonical JSON: the ledger's `SemanticDependencySet::digest`. */
export const dependencySetDigest = async (set: SemanticDependencySet): Promise<Digest> =>
  digestOf(await canonicalDependencySet(set))

async function canonicalDependencies(value: unknown): Promise<SemanticDependencySet> {
  const parsed = parseDependencySet(value)
  if (typeof parsed === 'string') throw new Error(`The result's dependencies are refused: ${parsed}`)
  return canonicalDependencySet(parsed)
}

// ── A correction, and what the ledger says it reached ───────────────────────

/** A correction to something results may rest on. */
export interface DependencyCorrection {
  /** The category the corrected thing is in: what a set that did not record that category is expanded by. */
  category: DependencyCategory
  resource: ReferenceResource
  /** The revision that was wrong. Absent when the corrector cannot say which: nothing is then precise. */
  superseded?: number | string
  /** The revision that is right. A set already pinned to it is unaffected. */
  replacement?: number | string
  reason: string
}

/**
 * How much a retraction claims. `precise`: the justification pins exactly the
 * superseded revision. `expanded_revision`: it names the corrected resource
 * without a fixed revision, or at one that is neither the superseded nor the
 * replacement. `expanded_unrecorded`: it did not record that category, so it
 * may rest on the corrected thing without saying so.
 */
export type InvalidationScope =
  | { kind: 'precise' }
  | { kind: 'expanded_revision' }
  | { kind: 'expanded_unrecorded'; category: DependencyCategory }

const pinnedTo = (location: ReferenceLocation, revision: number | string | undefined) =>
  location.revision !== undefined &&
  revision !== undefined &&
  isPinnedLocation(location) &&
  revisionsAgree(location.revision, revision)

/**
 * Whether and how far a correction reaches what a result rests on, as the
 * ledger decides it. Undefined is the only answer that claims the result is
 * unaffected: the set is complete and never names the corrected resource, or
 * names it at the replacement revision. A result without a recorded set is
 * conservative about everything, so a correction expands to it.
 */
export function classifyCorrection(
  dependencies: SemanticDependencySet | undefined,
  correction: DependencyCorrection,
): InvalidationScope | undefined {
  // Nothing recorded names nothing and leaves out every category.
  if (dependencies === undefined)
    return { kind: 'expanded_unrecorded', category: correction.category }
  const set = dependencies
  const identity = resourceIdentity(correction.resource)
  const named = [
    ...LIST_MEMBERS.flatMap((member) => set[member]),
    ...Object.entries(set.conventions).map(([name, value]) => conventionLocation(name, value)),
  ].filter(
    (location) =>
      resourceIdentity(location.resource) === identity && !pinnedTo(location, correction.replacement),
  )
  if (named.some((location) => pinnedTo(location, correction.superseded))) return { kind: 'precise' }
  if (named.length > 0) return { kind: 'expanded_revision' }
  return set.completeness.kind === 'conservative' &&
    set.completeness.unrecorded.includes(correction.category)
    ? { kind: 'expanded_unrecorded', category: correction.category }
    : undefined
}

export type DerivedKind = 'result' | 'view' | 'plan' | 'procedure'
/** `valid`: a justification is untouched. `stale`: every one was retracted. `superseded`: a recompute replaced it. */
export type DependencyStanding = 'valid' | 'stale' | 'superseded'

/** One way a record's subject is justified, with what that justification rests on. */
export interface DependencyJustification {
  id: string
  dependencies: SemanticDependencySet
}

/** What a derived subject, at one revision, rests on. Immutable once registered. */
export interface DependencyRecord {
  subject: ReferenceResource
  revision: number | string
  kind: DerivedKind
  justifications: Array<DependencyJustification>
  /** The record this one recomputes. */
  replaces?: string
}

/** One justification retracted, why, and by what: a correction, or `record:<id>` of a stale record it rested on. */
export interface DependencyRetraction {
  justification: string
  cause: string
  reason: string
  scope: InvalidationScope
}

/** A record as the ledger reports it: the declaration unchanged, and what became of it. */
export interface DependencyRecordView {
  id: string
  /** The inputs the record had known, whatever happened to it since. */
  record: DependencyRecord
  standing: DependencyStanding
  retractions: Array<DependencyRetraction>
  liveJustifications: Array<string>
  replacedBy?: string
}

const exactly = (ref: Record<string, unknown>, required: Array<string>, optional: Array<string> = []) =>
  required.every((key) => key in ref) &&
  Object.keys(ref).every((key) => required.includes(key) || optional.includes(key))

function readScope(value: unknown): InvalidationScope | undefined {
  const ref = record(value)
  if ((ref?.kind === 'precise' || ref?.kind === 'expanded_revision') && exactly(ref, ['kind']))
    return { kind: ref.kind }
  return ref?.kind === 'expanded_unrecorded' && exactly(ref, ['kind', 'category']) && isCategory(ref.category)
    ? { kind: 'expanded_unrecorded', category: ref.category }
    : undefined
}

const isRevision = (value: unknown): value is number | string =>
  (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
  (typeof value === 'string' && !blank(value))

const named = (value: unknown): value is string => typeof value === 'string' && !blank(value)

function readDependencyRecord(value: unknown): DependencyRecord | undefined {
  const ref = record(value)
  const subject = readReferenceResource(ref?.subject)
  if (
    !ref ||
    !subject ||
    !exactly(ref, ['subject', 'revision', 'kind', 'justifications'], ['replaces']) ||
    !isRevision(ref.revision) ||
    !(['result', 'view', 'plan', 'procedure'] as Array<unknown>).includes(ref.kind) ||
    !Array.isArray(ref.justifications) ||
    ref.justifications.length === 0 ||
    (ref.replaces !== undefined && !named(ref.replaces))
  )
    return undefined
  const justifications: Array<DependencyJustification> = []
  for (const item of ref.justifications) {
    const justification = record(item)
    const dependencies = readSemanticDependencySet(justification?.dependencies)
    if (
      !justification ||
      !exactly(justification, ['id', 'dependencies']) ||
      !named(justification.id) ||
      !dependencies ||
      justifications.some((read) => read.id === justification.id)
    )
      return undefined
    justifications.push({ id: justification.id, dependencies })
  }
  return {
    subject,
    revision: ref.revision,
    kind: ref.kind as DerivedKind,
    justifications,
    ...(ref.replaces !== undefined && { replaces: ref.replaces }),
  }
}

function readRetraction(value: unknown): DependencyRetraction | undefined {
  const ref = record(value)
  const scope = readScope(ref?.scope)
  return ref &&
    scope &&
    exactly(ref, ['justification', 'cause', 'reason', 'scope']) &&
    named(ref.justification) &&
    named(ref.cause) &&
    named(ref.reason)
    ? { justification: ref.justification, cause: ref.cause, reason: ref.reason, scope }
    : undefined
}

/**
 * A ledger record read from JSON, or undefined: every member of the shape the
 * ledger writes, and a standing that is what its retractions and lineage
 * make it. A view that calls a record valid while every justification is
 * retracted, or stale while one stands, is refused rather than shown.
 */
export function readDependencyRecordView(value: unknown): DependencyRecordView | undefined {
  const ref = record(value)
  const declared = readDependencyRecord(ref?.record)
  if (
    !ref ||
    !declared ||
    !exactly(ref, ['id', 'record', 'standing', 'retractions', 'liveJustifications'], ['replacedBy']) ||
    !named(ref.id) ||
    !Array.isArray(ref.retractions) ||
    !Array.isArray(ref.liveJustifications) ||
    (ref.replacedBy !== undefined && !named(ref.replacedBy))
  )
    return undefined
  const retractions = ref.retractions.map(readRetraction)
  if (!retractions.every((retraction) => retraction !== undefined)) return undefined
  const ids = declared.justifications.map((justification) => justification.id)
  const retracted = new Set(retractions.map((retraction) => retraction.justification))
  const live = ids.filter((id) => !retracted.has(id))
  const listed: Array<unknown> = ref.liveJustifications
  const standing: DependencyStanding =
    ref.replacedBy !== undefined ? 'superseded' : live.length === 0 ? 'stale' : 'valid'
  return [...retracted].every((id) => ids.includes(id)) &&
    listed.length === live.length &&
    live.every((id, index) => listed[index] === id) &&
    ref.standing === standing
    ? {
        id: ref.id,
        record: declared,
        standing,
        retractions,
        liveJustifications: live,
        ...(ref.replacedBy !== undefined && { replacedBy: ref.replacedBy }),
      }
    : undefined
}

/** What a record's standing claims, for a surface that shows it. */
export interface DependencyDisclosure {
  standing: DependencyStanding
  /**
   * What the retractions claim. `untouched`: nothing was retracted.
   * `precise`: every retraction names the corrected revision exactly.
   * `conservative`: at least one is an expansion, so the record is stale or
   * narrowed because the ledger could not rule the correction out, not
   * because it proved the correction reached it.
   */
  claim: 'untouched' | 'precise' | 'conservative'
  /** The categories whose missing record caused an expansion: what to record so the next correction can be precise. */
  unrecorded: Array<DependencyCategory>
  /** Justifications that still stand; a record with any is valid on them. */
  live: Array<string>
  /** The record that replaced this one, when it was recomputed. */
  replacedBy?: string
}

export function dependencyDisclosure(view: DependencyRecordView): DependencyDisclosure {
  const unrecorded = DEPENDENCY_CATEGORIES.filter((category) =>
    view.retractions.some(
      (retraction) =>
        retraction.scope.kind === 'expanded_unrecorded' && retraction.scope.category === category,
    ),
  )
  return {
    standing: view.standing,
    claim:
      view.retractions.length === 0
        ? 'untouched'
        : view.retractions.every((retraction) => retraction.scope.kind === 'precise')
          ? 'precise'
          : 'conservative',
    unrecorded,
    live: view.liveJustifications,
    ...(view.replacedBy !== undefined && { replacedBy: view.replacedBy }),
  }
}

/**
 * The record a surface should show for one subject, from its history
 * (oldest first, as the ledger lists it): the one nothing has replaced. The
 * earlier records stay as history with the inputs they had known.
 */
export const currentDependencyView = (
  history: ReadonlyArray<DependencyRecordView>,
): DependencyRecordView | undefined => history.find((view) => view.replacedBy === undefined)

// ── Fenced native edits, and the selections they move (IMP-COR-013) ─────────
//
// An edit is proposed against the revision its proposer inspected, and the
// owner of the document decides it: it commits on that revision, commits on a
// newer one only through a reconciliation the proposal declared, or is
// refused. Whichever it is, a receipt says so, so a stale proposal is never a
// silent overwrite and a refusal is never a silent no-op. The receipt also
// says where the proposer's selection is now and which owner feed position to
// resume from. What a selection means is the artifact's to say: the host
// carries the outcome the artifact's own rebinder gave, and with no rebinder
// it says `ambiguous` rather than pretend nothing moved. The behavior that
// produces these records is host-side (edit-fence.ts, derivative-fence.ts,
// owner-feed.ts); this half is the contract an App can read and check.

/** Who made a change, as the owner attributes it. */
export interface ActorRef {
  id: string
  /** The surface the change came through, as the owner names it. */
  origin: string
  /** The run it belongs to, when it was made inside one. */
  run?: string
}

export function readActorRef(value: unknown): ActorRef | undefined {
  const ref = record(value)
  return ref &&
    exactly(ref, ['id', 'origin'], ['run']) &&
    text(ref.id, 200) &&
    text(ref.origin, 200) &&
    (ref.run === undefined || text(ref.run, 200))
    ? ({ id: ref.id, origin: ref.origin, ...(ref.run !== undefined && { run: ref.run }) } as ActorRef)
    : undefined
}

/** What became of a selection when its document moved. */
export const SELECTOR_OUTCOMES = ['preserved', 'replaced', 'split', 'removed', 'ambiguous'] as const
export type SelectorOutcome = (typeof SELECTOR_OUTCOMES)[number]

/**
 * What decided a rebinding. `unmoved`: the document did not move, so the
 * selection is as it was. `domain`: the artifact's own rebinder decided.
 * `undeclared`: the document moved and the artifact declared no rebinder, so
 * the host can only say it does not know.
 */
export const REBIND_BASES = ['unmoved', 'domain', 'undeclared'] as const
export type RebindBasis = (typeof REBIND_BASES)[number]

/**
 * A selection from the revision it was made in to where it is now. `to` are
 * the selections that now stand for it: one when it was preserved or
 * replaced, several when it split, none when it was removed, and when it is
 * ambiguous the candidates the artifact could name, which may be none.
 */
export interface SelectionRebind {
  outcome: SelectorOutcome
  basis: RebindBasis
  from: SelectionRef
  to: Array<SelectionRef>
  /** Why it is ambiguous, in the artifact's terms; required for `ambiguous`. */
  reason?: string
}

const sameSelection = (a: SelectionRef, b: SelectionRef): boolean =>
  a.schema === b.schema && a.version === b.version && canonicalJson(a.value) === canonicalJson(b.value)

/** What is wrong with a rebinding, or undefined. */
export function selectionRebindProblem(rebind: SelectionRebind): string | undefined {
  const { outcome, basis, from, to } = rebind
  if (!SELECTOR_OUTCOMES.includes(outcome)) return `${String(outcome)} is not a selector outcome`
  if (!REBIND_BASES.includes(basis)) return `${String(basis)} is not a rebinding basis`
  if (!readSelectionRef(from) || !Array.isArray(to) || !to.every((target) => readSelectionRef(target)))
    return 'a rebinding names something that is not a selection'
  if (basis === 'unmoved' && outcome !== 'preserved')
    return 'a selection in a document that did not move is preserved'
  if (basis === 'undeclared' && outcome !== 'ambiguous')
    return 'with no rebinder declared the host can only say ambiguous'
  if (outcome === 'preserved' && !(to.length === 1 && sameSelection(from, to[0]!)))
    return 'preserved names exactly the selection it had'
  if (outcome === 'replaced' && !(to.length === 1 && !sameSelection(from, to[0]!)))
    return 'replaced names one different selection'
  if (outcome === 'split' && to.length < 2) return 'split names at least two selections'
  if (outcome === 'removed' && to.length !== 0) return 'removed names no selection'
  if (outcome === 'ambiguous' && !named(rebind.reason)) return 'ambiguous says why'
  if (rebind.reason !== undefined && !named(rebind.reason)) return 'the reason is empty'
  return undefined
}

export function readSelectionRebind(value: unknown): SelectionRebind | undefined {
  const ref = record(value)
  if (!ref || !exactly(ref, ['outcome', 'basis', 'from', 'to'], ['reason']) || !Array.isArray(ref.to)) return undefined
  const from = readSelectionRef(ref.from)
  const to = (ref.to as Array<unknown>).map(readSelectionRef)
  if (!from || !to.every((target) => target !== undefined)) return undefined
  const rebind = {
    outcome: ref.outcome,
    basis: ref.basis,
    from,
    to,
    ...(ref.reason !== undefined && { reason: ref.reason }),
  } as SelectionRebind
  return selectionRebindProblem(rebind) === undefined ? rebind : undefined
}

/**
 * How a stale proposal may still land. `none`: it may not; a moved revision
 * refuses it. `read_set_untouched`: it lands on the newer revision when every
 * region it read is byte-for-byte what it read, and is refused naming the
 * regions that changed otherwise.
 */
export const RECONCILIATION_POLICIES = ['none', 'read_set_untouched'] as const
export type ReconciliationPolicy = (typeof RECONCILIATION_POLICIES)[number]

/** Why an edit was refused. */
export const EDIT_REFUSAL_CODES = [
  'revision_conflict',
  'read_set_changed',
  'read_unavailable',
  'generation_superseded',
  'cancelled',
  'owner_refused',
] as const
export type EditRefusalCode = (typeof EDIT_REFUSAL_CODES)[number]

export interface EditRefusal {
  code: EditRefusalCode
  detail: string
}

/**
 * What the owner did with a proposal. `applied` and `reconciled` are the
 * only ones that reached the native document, and each is one owner commit.
 * `partial` is a derivative that stopped before it finished: kept as a result
 * marked partially completed and never written into the document.
 */
export type EditDisposition =
  | { kind: 'applied' }
  | { kind: 'reconciled'; policy: Exclude<ReconciliationPolicy, 'none'> }
  | { kind: 'rejected'; refusal: EditRefusal }
  | { kind: 'partial'; result: ResultRef }

/**
 * `native_transaction`: one document, committed whole or not at all, as one
 * entry of the owner's history. `staged`: one step of effects across owners.
 * The steps are separate commits, so the group is never atomic; each step's
 * receipt stands alone and a compensation is a receipt of its own.
 */
export type TransactionBoundary =
  | { kind: 'native_transaction' }
  | { kind: 'staged'; group: Digest; stage: number; of: number }

/**
 * Where to resume the owner's feed: after this position. Positions only grow
 * and are not contiguous, so a gap cannot be seen by counting; the only way
 * to learn what happened since is to read the feed from a cursor.
 */
export interface EventCursor {
  feed: string
  after: IntegerText
}

export function readEventCursor(value: unknown): EventCursor | undefined {
  const ref = record(value)
  return ref && exactly(ref, ['feed', 'after']) && text(ref.feed, 200) && isIntegerText(ref.after)
    ? { feed: ref.feed, after: ref.after }
    : undefined
}

/** One change the owner's feed reports: who made which revision, and what it touched. */
export interface OwnerEvent {
  feed: string
  sequence: IntegerText
  actor: ActorRef
  document: ReferenceResource
  revision: ReferenceLocation
  /** The owner's own name for what happened. */
  operation: string
  changed: Array<ReferenceLocation>
}

export function readOwnerEvent(value: unknown): OwnerEvent | undefined {
  const ref = record(value)
  if (
    !ref ||
    !exactly(ref, ['feed', 'sequence', 'actor', 'document', 'revision', 'operation', 'changed']) ||
    !text(ref.feed, 200) ||
    !isIntegerText(ref.sequence) ||
    !text(ref.operation, 200) ||
    !Array.isArray(ref.changed)
  )
    return undefined
  const actor = readActorRef(ref.actor)
  const document = readReferenceResource(ref.document)
  const revision = readReferenceLocation(ref.revision)
  const changed = (ref.changed as Array<unknown>).map(readReferenceLocation)
  return actor && document && revision && changed.every((location) => location !== undefined)
    ? {
        feed: ref.feed,
        sequence: ref.sequence,
        actor,
        document,
        revision,
        operation: ref.operation,
        changed: changed as Array<ReferenceLocation>,
      }
    : undefined
}

/**
 * What the owner decided about one proposal, and everything a holder needs to
 * carry on: the revision the proposal was made against, the head the owner
 * held when it decided, the revision it made (when it made one), the native
 * regions that changed, where the selection is now, the owner's event for it
 * and the cursor to resume the feed from. The id is the digest of the rest,
 * so a refusal cannot be edited into an application under the same id.
 */
export interface EditAndSelectionReceipt {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  document: ReferenceResource
  actor: ActorRef
  expectedRevision: ReferenceLocation
  headRevision: ReferenceLocation
  resultingRevision?: ReferenceLocation
  disposition: EditDisposition
  boundary: TransactionBoundary
  /**
   * What changed: the regions this edit changed when it committed, or the
   * regions that moved under it when it was refused for that.
   */
  changed: Array<ReferenceLocation>
  selection?: SelectionRebind
  /** The owner's event for a committed edit, when the owner reports one. */
  event?: OwnerEvent
  /**
   * Resume the owner's feed after this position to see everything since the
   * revision the proposal was made against, this edit's own event included.
   */
  cursor: EventCursor
}

export type EditReceiptParts = Omit<EditAndSelectionReceipt, 'schema' | 'id'>

/** Whether the owner committed the edit to the native document. */
export const editCommitted = (receipt: Pick<EditAndSelectionReceipt, 'disposition'>): boolean =>
  receipt.disposition.kind === 'applied' || receipt.disposition.kind === 'reconciled'

/** What is wrong with a location meant as one pinned native revision of `document`, or undefined. */
function nativeRevisionProblem(
  document: ReferenceResource,
  location: ReferenceLocation,
  what: string,
): string | undefined {
  if (!readReferenceLocation(location)) return `${what} is not a location`
  if (location.revisionKind !== 'native_document' || location.revision === undefined)
    return `${what} does not pin a native document revision`
  if (resourceIdentity(location.resource) !== resourceIdentity(document))
    return `${what} is a revision of another document`
  return undefined
}

/** The edit's regions as the proposal read them, and the revision it was made against. */
export interface EditBinding {
  document: ReferenceResource
  expectedRevision: ReferenceLocation
  /** The native domain selector the edit is about, in the expected revision. */
  selection?: SelectionRef
  reconcile: ReconciliationPolicy
}

/**
 * A proposal bound to the revision it inspected and the selector it is about.
 * Refused when the revision is not a pinned native revision of the declared
 * document: a proposal against "whatever is current" is not a proposal.
 */
export function bindEdit(
  declared: { document: ReferenceResource; reconcile?: ReconciliationPolicy },
  expectedRevision: ReferenceLocation,
  selection?: SelectionRef,
): EditBinding {
  const problem = nativeRevisionProblem(declared.document, expectedRevision, 'the expected revision')
  if (problem) throw new Error(`The edit is not bound to a revision: ${problem}`)
  if (selection !== undefined && !readSelectionRef(selection))
    throw new Error('The edit is not bound to a selection: it is not one, or it is larger than 2 KB')
  return structuredClone({
    document: declared.document,
    expectedRevision,
    ...(selection !== undefined && { selection }),
    reconcile: declared.reconcile ?? 'none',
  })
}

const isTransactionBoundary = (value: unknown): value is TransactionBoundary => {
  const ref = record(value)
  if (ref?.kind === 'native_transaction') return exactly(ref, ['kind'])
  return (
    ref?.kind === 'staged' &&
    exactly(ref, ['kind', 'group', 'stage', 'of']) &&
    isDigest(ref.group) &&
    Number.isSafeInteger(ref.stage) &&
    Number.isSafeInteger(ref.of) &&
    (ref.stage as number) >= 0 &&
    (ref.of as number) > (ref.stage as number)
  )
}

/**
 * What is wrong with a receipt, or undefined. It refuses what would let a
 * reader mistake one disposition for another: an application that committed
 * on a head it did not expect, a refusal that made a revision, a partial
 * derivative that does not say so, a selection preserved with nothing to say
 * so, an event for an edit that was not committed.
 */
export function editReceiptProblem(receipt: EditReceiptParts): string | undefined {
  const { document, expectedRevision, headRevision, resultingRevision, disposition, event, cursor } = receipt
  if (!readReferenceResource(document)) return 'the document is not a resource'
  if (!readActorRef(receipt.actor)) return 'the actor is not named'
  const pins: Array<[string, ReferenceLocation]> = [
    ['the expected revision', expectedRevision],
    ['the head revision', headRevision],
    ...(resultingRevision ? ([['the resulting revision', resultingRevision]] as Array<[string, ReferenceLocation]>) : []),
  ]
  for (const [what, location] of pins) {
    const problem = nativeRevisionProblem(document, location, what)
    if (problem) return problem
  }
  if (!isTransactionBoundary(receipt.boundary)) return 'the transaction boundary is not one'
  if (!readEventCursor(cursor)) return 'the cursor is not one'
  if (!Array.isArray(receipt.changed) || !receipt.changed.every((location) => readReferenceLocation(location)))
    return 'a changed reference is not a location'
  const moved = !revisionsAgree(headRevision.revision!, expectedRevision.revision!)
  const advanced =
    resultingRevision !== undefined && !revisionsAgree(resultingRevision.revision!, headRevision.revision!)
  switch (disposition.kind) {
    case 'applied':
      if (moved) return 'an applied edit committed on the revision it expected; a moved head is reconciled or refused'
      if (!advanced) return 'an applied edit names the revision it made'
      break
    case 'reconciled':
      if (!moved) return 'a reconciled edit is one whose expected revision had moved'
      if (!advanced) return 'a reconciled edit names the revision it made'
      break
    case 'rejected':
      if (resultingRevision) return 'a refused edit made no revision'
      if (disposition.refusal.code === 'revision_conflict' && !moved) return 'a revision conflict means the head moved'
      if (disposition.refusal.code === 'read_set_changed' && receipt.changed.length === 0)
        return 'a changed read set names what changed'
      break
    case 'partial': {
      if (resultingRevision) return 'a partial derivative is not a revision of the document'
      const semantics = disposition.result.semantics
      if (!semantics || semantics.lifecycle !== 'partially_completed' || semantics.coverage.kind !== 'partial')
        return 'a partial derivative is marked partially completed, with partial coverage'
      break
    }
  }
  const committed = editCommitted(receipt)
  if (committed && receipt.changed.length === 0) return 'a committed edit names the references it changed'
  if (event) {
    if (!committed) return 'only a committed edit has an owner event'
    if (!readOwnerEvent(event)) return 'the owner event is not one'
    if (resourceIdentity(event.document) !== resourceIdentity(document)) return 'the owner event is for another document'
    if (!revisionsAgree(event.revision.revision!, resultingRevision!.revision!))
      return 'the owner event is for another revision than the one made'
    if (event.feed !== cursor.feed) return 'the cursor is on another feed than the event'
    if (BigInt(cursor.after) >= BigInt(event.sequence)) return 'the cursor resumes after the event it must reveal'
  }
  const { selection } = receipt
  if (selection) {
    const problem = selectionRebindProblem(selection)
    if (problem) return problem
    const final = resultingRevision ?? headRevision
    if (selection.basis === 'unmoved' && !revisionsAgree(final.revision!, expectedRevision.revision!))
      return 'a selection is unmoved only when the document did not move'
  }
  return undefined
}

/** A receipt with its id computed, refused when it contradicts itself. */
export async function editReceipt(parts: EditReceiptParts): Promise<EditAndSelectionReceipt> {
  const problem = editReceiptProblem(parts)
  if (problem) throw new Error(`The edit receipt is refused: ${problem}`)
  const body = structuredClone({ ...parts, schema: ARTIFACT_RUNTIME_SCHEMA }) satisfies Omit<
    EditAndSelectionReceipt,
    'id'
  >
  return { ...body, id: await digestOf(body) }
}

/** Whether a receipt's id is the digest of the rest of it. */
export async function editReceiptIdHolds(receipt: EditAndSelectionReceipt): Promise<boolean> {
  const { id: _id, ...rest } = receipt
  return (await digestOf(rest)) === receipt.id
}

function readDisposition(value: unknown): EditDisposition | undefined {
  const ref = record(value)
  if (ref?.kind === 'applied' && exactly(ref, ['kind'])) return { kind: 'applied' }
  if (ref?.kind === 'reconciled' && exactly(ref, ['kind', 'policy']) && ref.policy === 'read_set_untouched')
    return { kind: 'reconciled', policy: 'read_set_untouched' }
  if (ref?.kind === 'rejected' && exactly(ref, ['kind', 'refusal'])) {
    const refusal = record(ref.refusal)
    return refusal &&
      exactly(refusal, ['code', 'detail']) &&
      (EDIT_REFUSAL_CODES as ReadonlyArray<unknown>).includes(refusal.code) &&
      named(refusal.detail)
      ? { kind: 'rejected', refusal: { code: refusal.code as EditRefusalCode, detail: refusal.detail } }
      : undefined
  }
  if (ref?.kind === 'partial' && exactly(ref, ['kind', 'result'])) {
    const result = readResultRef(ref.result)
    return result && { kind: 'partial', result }
  }
  return undefined
}

/** A receipt read from JSON, or undefined. The id is not recomputed; editReceiptIdHolds does. */
export function readEditReceipt(value: unknown): EditAndSelectionReceipt | undefined {
  const ref = record(value)
  if (
    !ref ||
    ref.schema !== ARTIFACT_RUNTIME_SCHEMA ||
    !exactly(
      ref,
      ['schema', 'id', 'document', 'actor', 'expectedRevision', 'headRevision', 'disposition', 'boundary', 'changed', 'cursor'],
      ['resultingRevision', 'selection', 'event'],
    ) ||
    !isDigest(ref.id) ||
    !Array.isArray(ref.changed)
  )
    return undefined
  const document = readReferenceResource(ref.document)
  const actor = readActorRef(ref.actor)
  const expectedRevision = readReferenceLocation(ref.expectedRevision)
  const headRevision = readReferenceLocation(ref.headRevision)
  const resultingRevision = ref.resultingRevision === undefined ? undefined : readReferenceLocation(ref.resultingRevision)
  const disposition = readDisposition(ref.disposition)
  const changed = (ref.changed as Array<unknown>).map(readReferenceLocation)
  const cursor = readEventCursor(ref.cursor)
  const selection = ref.selection === undefined ? undefined : readSelectionRebind(ref.selection)
  const event = ref.event === undefined ? undefined : readOwnerEvent(ref.event)
  if (
    !document ||
    !actor ||
    !expectedRevision ||
    !headRevision ||
    (ref.resultingRevision !== undefined && !resultingRevision) ||
    !disposition ||
    !isTransactionBoundary(ref.boundary) ||
    !changed.every((location) => location !== undefined) ||
    !cursor ||
    (ref.selection !== undefined && !selection) ||
    (ref.event !== undefined && !event)
  )
    return undefined
  const read: EditAndSelectionReceipt = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: ref.id,
    document,
    actor,
    expectedRevision,
    headRevision,
    ...(resultingRevision && { resultingRevision }),
    disposition,
    boundary: ref.boundary,
    changed: changed as Array<ReferenceLocation>,
    ...(selection && { selection }),
    ...(event && { event }),
    cursor,
  }
  const { schema: _schema, id: _id, ...parts } = read
  return editReceiptProblem(parts) === undefined ? read : undefined
}

// ── Scope kept by a resolution, and rechecked before hydration (IMP-COR-036) ─
//
// An answer from the resource facade says what a resource is, and now also what
// it was given under: the tenant, project, agent and connection in force, and
// the principal the owner authorized (`resolvedUnder`, the Rust
// `resource_api::ResolvedUnder`). A saved pointer to a result or a source is
// not permission to read it later, and neither is a cache key that matches or a
// store that holds the bytes. Before a host hydrates one it compares what the
// resolution kept with what is in force now, and goes on only when they agree.
// Agreement is not a grant: the owner still authorizes the read it is then
// asked for. A resolution that kept nothing (made before scope was recorded) is
// not trusted across a change of scope, so it is refused as unproven rather
// than replayed.

/** What an answer was given for. A later reopen is a new operation the owner authorizes again. */
export const RESOLUTION_OPERATIONS = ['resolve', 'search', 'preview', 'references', 'open'] as const
export type ResolutionOperation = (typeof RESOLUTION_OPERATIONS)[number]

/** The axes a scope has, in the order a recheck names them. */
export const SCOPE_AXES = ['tenant', 'project', 'agent', 'connection'] as const
export type ScopeAxis = (typeof SCOPE_AXES)[number]

/** The tenant, project, agent and connection something was given in. An axis not held is absent. */
export interface ResolutionScope {
  tenant: string
  project?: string
  agent?: string
  connection?: string
}

/** The scope a resolution was given in and the principal the owner authorized for it. */
export interface ResolvedUnder {
  scope: ResolutionScope
  authority: { principal: string; operation: ResolutionOperation }
}

/** The scope and principal in force now, which a hydration is compared against. */
export interface ScopeInForce {
  scope: ResolutionScope
  principal: string
  /**
   * Monotonic authority generation for the active host context. Incremented on
   * any scope-axis change, observed revocation (such as HTTP 403), or explicit
   * invalidation so an in-flight load started before revocation or across an
   * ABA scope switch cannot commit even when the scope strings match again.
   */
  authorityGeneration?: number
}

/**
 * What a resolution kept, read from JSON, or undefined. An unknown member is
 * refused, not ignored: a scope axis this reader does not know could not be
 * compared, and an axis that is not compared is a scope that is not enforced.
 */
export function readResolvedUnder(value: unknown): ResolvedUnder | undefined {
  const ref = record(value)
  const scope = record(ref?.scope)
  const authority = record(ref?.authority)
  if (
    !ref ||
    !scope ||
    !authority ||
    !exactly(ref, ['scope', 'authority']) ||
    !exactly(scope, ['tenant'], ['project', 'agent', 'connection']) ||
    !exactly(authority, ['principal', 'operation']) ||
    !text(scope.tenant, 200) ||
    !text(authority.principal, 200) ||
    !RESOLUTION_OPERATIONS.includes(authority.operation as ResolutionOperation) ||
    (['project', 'agent', 'connection'] as const).some(
      (axis) => scope[axis] !== undefined && !text(scope[axis], 200),
    )
  )
    return undefined
  const held: ResolutionScope = { tenant: scope.tenant }
  for (const axis of ['project', 'agent', 'connection'] as const)
    if (scope[axis] !== undefined) held[axis] = scope[axis] as string
  return {
    scope: held,
    authority: {
      principal: authority.principal,
      operation: authority.operation as ResolutionOperation,
    },
  }
}

/**
 * What comparing a resolution's kept scope with the scope in force found.
 * `changed` names the axes that differ and whether the principal does; it
 * never carries either side's values. `revoked` indicates authority was
 * invalidated without requiring scope strings to differ (observed 403,
 * non-disclosing reopen, explicit invalidation, or an ABA scope transition).
 */
export type ScopeRecheck =
  | { status: 'unchanged' }
  | { status: 'changed'; axes: Array<ScopeAxis>; principalChanged: boolean }
  | { status: 'unproven' }
  | { status: 'revoked' }

/**
 * Compares what a resolution kept with what is in force now. An axis held on
 * one side only is a difference: narrowing or widening the scope is a change of
 * scope. `unchanged` permits asking the owner again; it is not itself
 * permission.
 */
export function recheckScope(retained: ResolvedUnder | undefined, now: ScopeInForce): ScopeRecheck {
  if (!retained) return { status: 'unproven' }
  const axes = SCOPE_AXES.filter((axis) => retained.scope[axis] !== now.scope[axis])
  const principalChanged = retained.authority.principal !== now.principal
  return axes.length === 0 && !principalChanged
    ? { status: 'unchanged' }
    : { status: 'changed', axes, principalChanged }
}

/** Why a `ScopeAuthority` advanced its monotonic authority generation. */
export type AuthorityInvalidationReason =
  | { kind: 'scope_changed'; axes: Array<ScopeAxis>; principalChanged: boolean }
  | { kind: 'revoked'; detail?: string }
  | { kind: 'invalidated'; detail?: string }

/** Point-in-time snapshot of active scope axes, principal, and monotonic generation. */
export interface AuthoritySnapshot extends ScopeInForce {
  authorityGeneration: number
}

export type AuthorityListener = (
  snapshot: AuthoritySnapshot,
  reason: AuthorityInvalidationReason,
) => void

export type ScopeTransition =
  | { changed: false; generation: number }
  | {
      changed: true
      generation: number
      axes: Array<ScopeAxis>
      principalChanged: boolean
    }

const cloneResolutionScope = (scope: ResolutionScope): ResolutionScope => ({
  tenant: scope.tenant,
  ...(scope.project !== undefined ? { project: scope.project } : {}),
  ...(scope.agent !== undefined ? { agent: scope.agent } : {}),
  ...(scope.connection !== undefined ? { connection: scope.connection } : {}),
})

/**
 * Host authority tracker binding the 5 resolution axes (`tenant`, `principal`,
 * `project`, `agent`, `connection`) to a monotonic `authorityGeneration`.
 *
 * Security invariants and honest observation bounds:
 * - Matching scope strings (and a matching local generation) NEVER substitute
 *   for owner reauthorization on service reads.
 * - Changing ANY individual axis (`tenant`, `principal`, `project`, `agent`,
 *   `connection`) synchronously bumps `authorityGeneration` and notifies
 *   subscribers so protected caches clear immediately and in-flight loads from
 *   the prior generation cannot commit.
 * - Observing a revocation / HTTP 403 / non-disclosing reopen WITHOUT changing
 *   scope strings synchronously bumps `authorityGeneration` and clears bound
 *   protected caches before subsequent protected use or render.
 * - Honest observation bounds: bytes already disclosed to a caller or renderer
 *   before revocation is observed cannot be recalled once delivered; a
 *   disconnected client cannot infer an unseen server-side revocation until it
 *   observes a revocation signal or reauthorizes with the owner on a read.
 */
export class ScopeAuthority {
  private scope: ResolutionScope
  private principal: string
  private epoch: number
  private readonly listeners = new Set<AuthorityListener>()

  constructor(initial: ScopeInForce) {
    this.scope = cloneResolutionScope(initial.scope)
    this.principal = initial.principal
    this.epoch =
      initial.authorityGeneration !== undefined &&
      Number.isSafeInteger(initial.authorityGeneration) &&
      initial.authorityGeneration >= 1
        ? initial.authorityGeneration
        : 1
  }

  get generation(): number {
    return this.epoch
  }

  current(): AuthoritySnapshot {
    return {
      scope: cloneResolutionScope(this.scope),
      principal: this.principal,
      authorityGeneration: this.epoch,
    }
  }

  /** Reader callback compatible with `hydrateUnderScope`, `hydrateResult`, and `hydrateSource`. */
  readonly read = (): AuthoritySnapshot => this.current()

  /**
   * Updates the active scope and/or principal. Changing any of the 5 axes
   * immediately advances `generation` and notifies listeners synchronously.
   */
  setScope(next: ScopeInForce): ScopeTransition {
    const axes = SCOPE_AXES.filter((axis) => this.scope[axis] !== next.scope[axis])
    const principalChanged = this.principal !== next.principal
    if (axes.length === 0 && !principalChanged) {
      return { changed: false, generation: this.epoch }
    }
    this.scope = cloneResolutionScope(next.scope)
    this.principal = next.principal
    this.epoch += 1
    this.notify({ kind: 'scope_changed', axes, principalChanged })
    return { changed: true, generation: this.epoch, axes, principalChanged }
  }

  /**
   * Records an observed revocation (e.g. HTTP 403 or non-disclosing reopen)
   * WITHOUT altering the 5 scope strings. Immediately bumps `generation` and
   * invalidates bound protected caches synchronously.
   */
  observeRevocation(detail?: string): number {
    this.epoch += 1
    this.notify({ kind: 'revoked', ...(detail !== undefined ? { detail } : {}) })
    return this.epoch
  }

  /** Explicitly invalidates protected caches and in-flight generations. */
  invalidate(detail?: string): number {
    this.epoch += 1
    this.notify({ kind: 'invalidated', ...(detail !== undefined ? { detail } : {}) })
    return this.epoch
  }

  subscribe(listener: AuthorityListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(reason: AuthorityInvalidationReason): void {
    const snapshot = this.current()
    for (const listener of this.listeners) {
      listener(snapshot, reason)
    }
  }
}

/**
 * Protected cache bound to a `ScopeAuthority`.
 *
 * Every entry is stamped with its admitting `ResolvedUnder` and exact
 * `authorityGeneration`. Any single-axis scope transition, observed revocation
 * (even without changing scope strings), or explicit invalidation purges all
 * cached entries synchronously before subsequent protected use or render.
 *
 * Honest observation bounds: this cache prevents stale reuse after an observed
 * scope change or revocation, but cannot recall bytes already disclosed before
 * revocation was observed, and cannot detect an unseen server-side revocation
 * while disconnected.
 */
export class ScopedProtectedCache<K, V> {
  private readonly entries = new Map<
    K,
    { value: V; generation: number; retained: ResolvedUnder }
  >()
  private readonly unsubscribe: () => void

  constructor(private readonly authority: ScopeAuthority) {
    this.unsubscribe = authority.subscribe(() => {
      this.entries.clear()
    })
  }

  get size(): number {
    return this.entries.size
  }

  get(key: K, retained: ResolvedUnder | undefined): V | undefined {
    if (!retained) return undefined
    const now = this.authority.current()
    if (recheckScope(retained, now).status !== 'unchanged') {
      this.entries.delete(key)
      return undefined
    }
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (
      entry.generation !== now.authorityGeneration ||
      recheckScope(entry.retained, now).status !== 'unchanged'
    ) {
      this.entries.delete(key)
      return undefined
    }
    return structuredClone(entry.value)
  }

  /**
   * Admits `value` only when `retained` matches the active scope and
   * `admittedGeneration` still equals the authority's current generation.
   */
  set(
    key: K,
    value: V,
    retained: ResolvedUnder | undefined,
    admittedGeneration: number,
  ): boolean {
    if (!retained) return false
    const now = this.authority.current()
    if (
      admittedGeneration !== now.authorityGeneration ||
      recheckScope(retained, now).status !== 'unchanged'
    ) {
      return false
    }
    this.entries.set(key, {
      value: structuredClone(value),
      generation: admittedGeneration,
      retained: structuredClone(retained),
    })
    return true
  }

  delete(key: K): boolean {
    return this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }

  dispose(): void {
    this.unsubscribe()
    this.entries.clear()
  }
}

/** Optional authority-generation and protected-cache hooks for `hydrateUnderScope`. */
export interface HydrateScopeOptions<T = unknown, K = string> {
  /** Generation under which the handle was admitted; mismatches refuse pre-load as `revoked`. */
  admittedGeneration?: number
  /** Protected cache populated ONLY after pre- and post-async checks succeed. */
  cache?: ScopedProtectedCache<K, T>
  cacheKey?: K
  authority?: ScopeAuthority
}

/** What hydrating under a kept scope did. */
export type Hydration<T> =
  | { status: 'hydrated'; value: T }
  | {
      status: 'refused'
      recheck: Exclude<ScopeRecheck, { status: 'unchanged' }>
      /** Whether the loader ran: a scope or generation that changed while it ran drops what it returned. */
      loaded: boolean
    }

/**
 * Runs `load` only while the scope the resolution was given in is the scope in
 * force, and returns its value only if that scope AND authority generation are
 * still unchanged when it finishes. The scope is read again after the load,
 * because the principal, project, agent, connection, tenant, or revocation
 * state can change while a fetch is in flight, and what was fetched before that
 * transition must never commit. A load that throws throws: that is not a scope
 * refusal.
 */
export async function hydrateUnderScope<T, K = string>(
  retained: ResolvedUnder | undefined,
  inForce: () => ScopeInForce,
  load: () => Promise<T>,
  options?: HydrateScopeOptions<T, K>,
): Promise<Hydration<T>> {
  const start = inForce()
  const before = recheckScope(retained, start)
  if (before.status !== 'unchanged') return { status: 'refused', recheck: before, loaded: false }
  if (
    options?.admittedGeneration !== undefined &&
    start.authorityGeneration !== undefined &&
    start.authorityGeneration !== options.admittedGeneration
  ) {
    return { status: 'refused', recheck: { status: 'revoked' }, loaded: false }
  }
  const value = await load()
  const end = inForce()
  const after = recheckScope(retained, end)
  if (after.status !== 'unchanged') return { status: 'refused', recheck: after, loaded: true }
  if (start.authorityGeneration !== end.authorityGeneration) {
    return { status: 'refused', recheck: { status: 'revoked' }, loaded: true }
  }
  if (options?.cache !== undefined && options.cacheKey !== undefined) {
    const generation = end.authorityGeneration ?? options.authority?.generation
    if (generation !== undefined) {
      options.cache.set(options.cacheKey, value, retained, generation)
    }
  }
  return { status: 'hydrated', value }
}

/** The result a pointer names, hydrated under the scope its resolution was given in. */
export const hydrateResult = <T = ResultRef, K = string>(
  pointer: ResultPointer,
  retained: ResolvedUnder | undefined,
  inForce: () => ScopeInForce,
  load: (pointer: ResultPointer) => Promise<T>,
  options?: HydrateScopeOptions<T, K>,
): Promise<Hydration<T>> => hydrateUnderScope(retained, inForce, () => load(pointer), options)

/** The source revision a reference names, hydrated under the scope its resolution was given in. */
export const hydrateSource = <T, K = string>(
  source: ArtifactSourceRef,
  retained: ResolvedUnder | undefined,
  inForce: () => ScopeInForce,
  load: (source: ArtifactSourceRef) => Promise<T>,
  options?: HydrateScopeOptions<T, K>,
): Promise<Hydration<T>> => hydrateUnderScope(retained, inForce, () => load(source), options)
