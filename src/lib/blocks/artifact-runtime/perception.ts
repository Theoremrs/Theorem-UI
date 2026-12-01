// SOURCING: none: IMP-COR-014, rendered perception bound to native object
// revisions. What an agent sees (a frame, a stretch of audio, a scene, a
// structured view) is evidence about one revision of one native object drawn by
// one renderer, and it has to say which: the revision the pixels or samples
// were made from is the view's own statement and is never read from the
// interface around it, which may refresh before the canvas does. The host
// carries the owner's selectors without interpreting them. Domain checks stay
// the owner's and the evaluator's; a perceptual observation is the other half
// of acceptance, and the two are joined only when they are about one revision.
import {
  absentPerception,
  readRendererRef,
  readSelectorMap,
  selectionRebindProblem,
} from './context'
import type {
  ContextBinding,
  RendererRef,
  SelectionRebind,
  SelectionRef,
  SelectorOutcome,
} from './context'
import { canonicalJson, digestBytes, digestOf, isDigest } from './digest'
import type { EvaluationReceipt } from './evaluation'
import type { OperationDescriptor, Operations } from './operations'
import {
  isPinnedLocation,
  readReferenceLocation,
  readSourceRef,
  resourceIdentity,
  revisionsAgree,
} from './session'
import { ARTIFACT_RUNTIME_SCHEMA } from './types'
import type {
  ArtifactSourceRef,
  BuildRef,
  Digest,
  IntegerText,
  ReferenceLocation,
  ReferenceResource,
} from './types'
import { isIntegerText } from './values'

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

const text = (value: unknown, limit = 400): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit

const exactly = (ref: Record<string, unknown>, required: Array<string>, optional: Array<string> = []) =>
  required.every((key) => key in ref) &&
  Object.keys(ref).every((key) => required.includes(key) || optional.includes(key))

// ── What a view offers ──────────────────────────────────────────────────────

/** What a capture is: pixels, samples, a scene graph, or the view's own structure. */
export const PERCEPTION_MODALITIES = ['image', 'audio', 'scene', 'structured_view'] as const
export type PerceptionModality = (typeof PERCEPTION_MODALITIES)[number]

const MEDIA_TYPES: Record<PerceptionModality, RegExp> = {
  image: /^image\/[\w.+-]+$/,
  audio: /^audio\/[\w.+-]+$/,
  scene: /^application\/(?:[\w.+-]+\+)?json$/,
  structured_view: /^application\/(?:[\w.+-]+\+)?json$/,
}

/** A stretch of audio, in milliseconds from the start of what plays. */
export interface PerceptionSegment {
  startMs: number
  endMs: number
}

export interface CaptureRequest {
  modality: PerceptionModality
  /** For audio: which stretch to capture. */
  segment?: PerceptionSegment
}

/**
 * What a view hands back when asked to show itself: the bytes it drew or
 * played, what drew them, and the native revision it drew them from.
 */
export interface RenderedCapture {
  modality: PerceptionModality
  bytes: Uint8Array
  /** `image/png`, `audio/wav`, `application/json`. */
  mediaType: string
  renderer: RendererRef
  /**
   * The pinned native revision this was drawn from: the view's own statement
   * about its own draw. A binding the surrounding interface has since
   * refreshed does not change what these bytes are of.
   */
  rendered: ReferenceLocation
  /** `cached` when the bytes were kept from an earlier draw rather than drawn for this capture. */
  origin: 'live' | 'cached'
  /** The view selectors present in what was captured. */
  visible: Array<string>
  segment?: PerceptionSegment
}

/**
 * Something a view draws that an agent could act on or ask about. The object
 * it stands for is read from the presentation's selector map under the same
 * name, so there is one statement of what a view selector means.
 */
export interface ViewBinding {
  viewSelector: string
  /** How a person would name it. */
  label: string
  /** The operations a gesture on it invokes, by the artifact's operation names. */
  operations: Array<string>
}

/**
 * What a shipping or generated view implements to be perceived. A generated
 * view replaces the workspace with its own implementation of this; an older
 * view has none, and `absentPerception` says what its binding lacks.
 */
export interface PerceptionView {
  capture: (request: CaptureRequest) => RenderedCapture | Promise<RenderedCapture>
  bindings: () => Array<ViewBinding>
}

/** The owner of what the view draws, as perception needs it: where the document is now. */
export interface PerceptionOwner {
  /** The owner's head, read now: a pinned revision of the document the view draws. */
  head: () => ReferenceLocation | Promise<ReferenceLocation>
}

// ── Observations ────────────────────────────────────────────────────────────

/**
 * `current`: drawn for this capture from the owner's head. `cached`: from the
 * head, but kept from an earlier draw. `stale`: the owner or the presentation
 * has moved on. `unknown`: nothing says where the owner is. A render of
 * revision R is never any of these for revision R+1 by being near it.
 */
export const FRESHNESS = ['current', 'cached', 'stale', 'unknown'] as const
export type Freshness = (typeof FRESHNESS)[number]

/**
 * One capture of what a presentation shows, and everything needed to place it:
 * the presentation that drew it (and the newer one, when it has not been
 * presented), the renderer and its settings, the native revision it is of, the
 * owner's head when it was taken, what is visible in the owner's terms, and
 * the digest of the bytes. The id is the digest of the rest. Whether it is
 * current is not stored, because it changes: `perceptionFreshness` says it.
 */
export interface PerceptionObservation {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  modality: PerceptionModality
  /** The presentation that drew it, never the newest source. */
  presented: { source: ArtifactSourceRef; build?: BuildRef['id'] }
  /** A newer presentation the binding named when this was taken: it did not draw this. */
  latest?: { source: ArtifactSourceRef; status: 'building' | 'failed' }
  renderer: RendererRef
  /** The native revision the bytes are of. */
  observed: ReferenceLocation
  /** The owner's head when this was taken, read after the draw. */
  head?: ReferenceLocation
  origin: 'live' | 'cached'
  content: { digest: Digest; bytes: IntegerText; mediaType: string }
  segment?: PerceptionSegment
  /** The interpretation the presentation reads the subject through. */
  mapping?: { schema: string; version: string }
  /** What is visible, as the owner names it: view selector to the owner's selector. */
  selectors: Record<string, SelectionRef>
  /** View selectors that are visible and have no owner selector: said, never guessed. */
  unmapped: Array<string>
}

export type PerceptionRefusalCode =
  | 'empty'
  | 'media_type'
  | 'renderer'
  | 'revision'
  | 'document'
  | 'segment'
  | 'modality'
  | 'selector'
  | 'nothing_presented'

/** A capture that is not an observation, and why. */
export class PerceptionRefusal extends Error {
  constructor(
    readonly code: PerceptionRefusalCode,
    message: string,
  ) {
    super(message)
    this.name = 'PerceptionRefusal'
  }
}

const refuse = (code: PerceptionRefusalCode, message: string) => new PerceptionRefusal(code, message)

const segmentProblem = (segment: PerceptionSegment): string | undefined =>
  Number.isFinite(segment.startMs) &&
  Number.isFinite(segment.endMs) &&
  segment.startMs >= 0 &&
  segment.endMs > segment.startMs
    ? undefined
    : 'a segment starts at or after zero and ends after it starts'

const isPinnedKind = (location: ReferenceLocation) =>
  isPinnedLocation(location) && location.revisionKind !== undefined

/** The head can be compared to the observed revision: the same document, and revisions of one kind. */
const comparable = (observed: ReferenceLocation, head: ReferenceLocation | undefined): head is ReferenceLocation =>
  head !== undefined &&
  isPinnedKind(head) &&
  head.revisionKind === observed.revisionKind &&
  resourceIdentity(head.resource) === resourceIdentity(observed.resource)

/** Whether `head` is another revision than `observed`, by number or text, or by a content digest both state. */
const moved = (observed: ReferenceLocation, head: ReferenceLocation): boolean =>
  !revisionsAgree(observed.revision!, head.revision!) ||
  (observed.contentDigest !== undefined &&
    head.contentDigest !== undefined &&
    observed.contentDigest !== head.contentDigest)

const position = (location: ReferenceLocation): bigint | undefined =>
  location.revisionKind === 'native_document' && /^[0-9]+$/.test(String(location.revision))
    ? BigInt(String(location.revision))
    : undefined

/** A native document counter ahead of the owner's own head: a revision that does not exist yet. */
const ahead = (observed: ReferenceLocation, head: ReferenceLocation): boolean => {
  const seen = position(observed)
  const there = position(head)
  return seen !== undefined && there !== undefined && seen > there
}

/**
 * Where an observation stands against the owner's head (by default the one
 * read when it was taken). A newer presentation the binding named makes it
 * stale whatever the owner holds, since it was not drawn by it. A head that
 * cannot be compared is `unknown`, never `current`.
 */
export function perceptionFreshness(
  seen: Pick<PerceptionObservation, 'observed' | 'origin' | 'latest' | 'head'>,
  head: ReferenceLocation | undefined = seen.head,
): Freshness {
  if (seen.latest) return 'stale'
  if (!comparable(seen.observed, head)) return 'unknown'
  if (moved(seen.observed, head)) return 'stale'
  return seen.origin === 'cached' ? 'cached' : 'current'
}

/**
 * Makes an observation of what a capture shows. The revision is the
 * capture's, the presentation and the owner's selector map are the binding's,
 * and the owner's head, when given, says whether the capture is behind. A
 * capture that is empty, of the wrong kind of bytes, not pinned to a native
 * revision, or of a revision ahead of the owner's head is refused.
 */
export async function observe(
  given: RenderedCapture,
  context: { binding: ContextBinding; head?: ReferenceLocation },
): Promise<PerceptionObservation> {
  // Owned copies, taken before the first wait.
  const capture = structuredClone(given)
  const { binding, head } = structuredClone(context)
  if (capture.bytes.length === 0) throw refuse('empty', 'An empty capture is not an observation')
  const media = (MEDIA_TYPES as Partial<Record<string, RegExp>>)[capture.modality]
  if (!media?.test(capture.mediaType))
    throw refuse('media_type', `${capture.mediaType} is not ${capture.modality} bytes`)
  if (!readRendererRef(capture.renderer))
    throw refuse('renderer', 'A capture says what rendered it, which version, and under which settings')
  const rendered = readReferenceLocation(capture.rendered)
  if (!rendered || !isPinnedKind(rendered))
    throw refuse('revision', 'A capture is of a pinned revision with its kind, never of whatever is current')
  if (head !== undefined) {
    if (!comparable(rendered, head))
      throw refuse('document', 'The head is not a pinned revision of the document the capture is of')
    if (ahead(rendered, head))
      throw refuse(
        'revision',
        `The capture claims revision ${rendered.revision} of a document whose head is ${head.revision}`,
      )
  }
  if (capture.segment) {
    const problem = capture.modality === 'audio' ? segmentProblem(capture.segment) : 'only audio has a segment'
    if (problem) throw refuse('segment', problem)
  }
  if (!capture.visible.every((name) => text(name, 200)))
    throw refuse('selector', 'A visible view selector is named')
  const names = [...new Set(capture.visible)].sort()
  const known = binding.presentation.selectors ?? {}
  const body: Omit<PerceptionObservation, 'id'> = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    modality: capture.modality,
    presented: {
      source: binding.presentation.source,
      ...(binding.presentation.build && { build: binding.presentation.build }),
    },
    ...(binding.latest && { latest: binding.latest }),
    renderer: capture.renderer,
    observed: rendered,
    ...(head && { head }),
    origin: capture.origin,
    content: {
      digest: await digestBytes(capture.bytes),
      bytes: String(capture.bytes.length),
      mediaType: capture.mediaType,
    },
    ...(capture.segment && { segment: capture.segment }),
    ...(binding.mapping && { mapping: binding.mapping }),
    selectors: Object.fromEntries(
      names.filter((name) => Object.hasOwn(known, name)).map((name) => [name, known[name]!]),
    ),
    unmapped: names.filter((name) => !Object.hasOwn(known, name)),
  }
  const observation = { ...body, id: await digestOf(body) }
  if (!readPerceptionObservation(observation))
    throw refuse('renderer', 'The capture does not make a valid observation')
  return observation
}

/**
 * Captures what the view shows now and observes it. The owner's head is read
 * after the draw, so a revision that landed while drawing makes the capture
 * stale rather than current, and the binding is read then too, so the
 * presentation named is the one that was showing when the draw finished.
 */
export async function inspect(
  view: Pick<PerceptionView, 'capture'>,
  request: CaptureRequest,
  context: { session: { capture: () => ContextBinding | undefined }; owner: PerceptionOwner },
): Promise<{ observation: PerceptionObservation; bytes: Uint8Array }> {
  const capture = await view.capture(structuredClone(request))
  if (capture.modality !== request.modality)
    throw refuse('modality', `Asked for ${request.modality} and got ${capture.modality}`)
  if (
    request.segment &&
    (!capture.segment || canonicalJson(capture.segment) !== canonicalJson(request.segment))
  )
    throw refuse('segment', 'The capture is not of the segment that was asked for')
  const head = await context.owner.head()
  const binding = context.session.capture()
  if (!binding) throw refuse('nothing_presented', 'There is no presentation to observe')
  return { observation: await observe(capture, { binding, head }), bytes: new Uint8Array(capture.bytes) }
}

/**
 * What a held observation is after a refresh. A refresh that fails leaves the
 * last observation exactly as it was and says it is stale; it is never
 * relabeled as current, and nothing is invented when there was none.
 */
export type Refresh =
  | { status: 'refreshed'; observation: PerceptionObservation }
  | { status: 'kept'; observation: PerceptionObservation; freshness: 'stale'; reason: string }
  | { status: 'none'; reason: string }

export async function refreshPerception(
  last: PerceptionObservation | undefined,
  refresh: () => Promise<PerceptionObservation>,
): Promise<Refresh> {
  try {
    return { status: 'refreshed', observation: await refresh() }
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message : String(failure)
    return last
      ? { status: 'kept', observation: last, freshness: 'stale', reason }
      : { status: 'none', reason }
  }
}

// ── Reading observations back ───────────────────────────────────────────────

const isModality = (value: unknown): value is PerceptionModality =>
  PERCEPTION_MODALITIES.includes(value as PerceptionModality)

function readSegment(value: unknown): PerceptionSegment | undefined {
  const ref = record(value)
  return ref &&
    exactly(ref, ['startMs', 'endMs']) &&
    typeof ref.startMs === 'number' &&
    typeof ref.endMs === 'number' &&
    segmentProblem(ref as unknown as PerceptionSegment) === undefined
    ? (ref as unknown as PerceptionSegment)
    : undefined
}

/** A pinned location with its kind, read from JSON, or undefined. */
const readPinned = (value: unknown): ReferenceLocation | undefined => {
  const location = readReferenceLocation(value)
  return location && isPinnedKind(location) ? location : undefined
}

/** An observation read from JSON, or undefined: every member valid and no other. */
export function readPerceptionObservation(value: unknown): PerceptionObservation | undefined {
  const ref = record(value)
  if (
    !ref ||
    !exactly(
      ref,
      ['schema', 'id', 'modality', 'presented', 'renderer', 'observed', 'origin', 'content', 'selectors', 'unmapped'],
      ['latest', 'head', 'segment', 'mapping'],
    ) ||
    ref.schema !== ARTIFACT_RUNTIME_SCHEMA ||
    !isDigest(ref.id) ||
    !isModality(ref.modality) ||
    (ref.origin !== 'live' && ref.origin !== 'cached')
  )
    return undefined
  const presented = record(ref.presented)
  if (
    !presented ||
    !exactly(presented, ['source'], ['build']) ||
    !readSourceRef(presented.source) ||
    (presented.build !== undefined && !isDigest(presented.build))
  )
    return undefined
  if (ref.latest !== undefined) {
    const latest = record(ref.latest)
    if (
      !latest ||
      !exactly(latest, ['source', 'status']) ||
      !readSourceRef(latest.source) ||
      (latest.status !== 'building' && latest.status !== 'failed')
    )
      return undefined
  }
  const content = record(ref.content)
  if (
    !content ||
    !exactly(content, ['digest', 'bytes', 'mediaType']) ||
    !isDigest(content.digest) ||
    !isIntegerText(content.bytes) ||
    content.bytes === '0' ||
    !text(content.mediaType, 200) ||
    !MEDIA_TYPES[ref.modality].test(content.mediaType)
  )
    return undefined
  if (!readRendererRef(ref.renderer) || !readPinned(ref.observed)) return undefined
  if (ref.head !== undefined && !readPinned(ref.head)) return undefined
  if (ref.segment !== undefined && (ref.modality !== 'audio' || !readSegment(ref.segment))) return undefined
  if (ref.mapping !== undefined) {
    const mapping = record(ref.mapping)
    if (!mapping || !exactly(mapping, ['schema', 'version']) || !text(mapping.schema, 200) || !text(mapping.version, 100))
      return undefined
  }
  const selectors = readSelectorMap(ref.selectors)
  if (
    !selectors ||
    !Array.isArray(ref.unmapped) ||
    !ref.unmapped.every((name) => text(name, 200) && !Object.hasOwn(selectors, name))
  )
    return undefined
  return ref as unknown as PerceptionObservation
}

const idHolds = async (given: { id: string }): Promise<boolean> => {
  const { id, ...rest } = given
  return id === (await digestOf(rest))
}

/** Whether an observation's id is the digest of the rest of it. */
export const perceptionIdHolds = (observation: PerceptionObservation): Promise<boolean> => idHolds(observation)

// ── From what is seen to the owner's selector ───────────────────────────────

/** The artifact's own answer for where a selection went; the host never guesses one. */
export type ViewRebinder = (request: {
  from: SelectionRef
  expected: ReferenceLocation
  now: ReferenceLocation
}) =>
  | { outcome: SelectorOutcome; to: Array<SelectionRef>; reason?: string }
  | Promise<{ outcome: SelectorOutcome; to: Array<SelectionRef>; reason?: string }>

/**
 * What a view selector is, in the owner's terms. `resolved`: the owner's
 * head is the revision observed, so this is the owner and the selector a
 * native operation takes, at the revision it takes. `moved`: the owner has
 * moved on; the selector is as observed, and `rebind` says explicitly what the
 * artifact's own rebinder made of it, or that it could not say. `unbound`: the
 * view named nothing the owner can be asked about.
 */
export type SelectionResolution =
  | { status: 'resolved'; owner: ReferenceResource; at: ReferenceLocation; selection: SelectionRef }
  | {
      status: 'moved'
      owner: ReferenceResource
      at: ReferenceLocation
      selection: SelectionRef
      head: ReferenceLocation
      rebind: SelectionRebind
    }
  | { status: 'unbound'; viewSelector: string; reason: 'not_visible' | 'no_mapping' }

// The same rules as the edit fence's own rebinding (edit-fence.ts, host side): a
// document that moved is answered by the artifact's rebinder, and with none, or
// one that fails or answers nonsense, the outcome is ambiguous and says why.
async function rebound(
  from: SelectionRef,
  expected: ReferenceLocation,
  now: ReferenceLocation,
  rebind: ViewRebinder | undefined,
): Promise<SelectionRebind> {
  const moves = `the document moved from revision ${expected.revision} to ${now.revision}`
  if (!rebind)
    return {
      outcome: 'ambiguous',
      basis: 'undeclared',
      from,
      to: [],
      reason: `${moves} and no rebinder is declared for ${from.schema}`,
    }
  try {
    const answer = await rebind({ from, expected, now })
    const result: SelectionRebind = {
      outcome: answer.outcome,
      basis: 'domain',
      from,
      to: answer.to,
      ...(answer.reason !== undefined && { reason: answer.reason }),
    }
    const problem = selectionRebindProblem(result)
    return problem
      ? { outcome: 'ambiguous', basis: 'domain', from, to: [], reason: `${moves}; the rebinder's answer was refused: ${problem}` }
      : result
  } catch (failure) {
    return {
      outcome: 'ambiguous',
      basis: 'domain',
      from,
      to: [],
      reason: `${moves}; the rebinder failed: ${failure instanceof Error ? failure.message : String(failure)}`,
    }
  }
}

/**
 * Resolves a view selector of an observation against where the owner is now.
 * The owner and revision are the observation's, so a native operation
 * proposed from the answer inspects what was seen; a stale selector is never
 * quietly applied to the newer revision.
 */
export async function resolveViewSelection(
  observation: PerceptionObservation,
  viewSelector: string,
  now: { head: ReferenceLocation; rebind?: ViewRebinder },
): Promise<SelectionResolution> {
  const selection = Object.hasOwn(observation.selectors, viewSelector)
    ? observation.selectors[viewSelector]
    : undefined
  if (!selection)
    return {
      status: 'unbound',
      viewSelector,
      reason: observation.unmapped.includes(viewSelector) ? 'no_mapping' : 'not_visible',
    }
  const { observed } = observation
  if (!comparable(observed, now.head))
    throw refuse('document', 'The head is not a pinned revision of the document the observation is of')
  const found = { owner: observed.resource, at: observed, selection }
  if (!moved(observed, now.head)) return { status: 'resolved', ...found }
  return {
    status: 'moved',
    ...found,
    head: now.head,
    rebind: await rebound(selection, observed, now.head, now.rebind),
  }
}

// ── What a view lets an agent act on ────────────────────────────────────────

export interface BindingEntry {
  viewSelector: string
  label: string
  /** What it stands for in the owner's terms; absent for a control that acts on nothing in particular. */
  object?: SelectionRef
  operations: Array<OperationDescriptor>
}

/** A control the agent could only guess at, or one that points at nothing. */
export type BindingProblem =
  | { viewSelector: string; code: 'unbound' }
  | { viewSelector: string; code: 'undefined_operation'; operation: string }
  | { viewSelector: string; code: 'duplicate' }

export interface BindingInventory {
  /** The perception members the binding does not state: an older view says so. */
  absent: Array<'renderer' | 'observed' | 'selectors'>
  bindings: Array<BindingEntry>
  /** Every operation the artifact defines, and the view selectors that drive it. */
  operations: Array<{ operation: OperationDescriptor; drivenBy: Array<string> }>
  problems: Array<BindingProblem>
}

/**
 * The object bindings and operations of a view, as an agent reads them. A
 * visual control names an object in the owner's terms, an operation the
 * artifact defines, or both; one that names neither is reported rather than
 * left to be guessed at from pixels.
 */
export function enumerateBindings(
  view: Pick<PerceptionView, 'bindings'>,
  binding: Pick<ContextBinding, 'presentation'>,
  operations: Pick<Operations, 'list'>,
): BindingInventory {
  const described = new Map(operations.list().map((operation) => [operation.name, operation]))
  const selectors = binding.presentation.selectors ?? {}
  const drivenBy = new Map<string, Array<string>>()
  const bindings: Array<BindingEntry> = []
  const problems: Array<BindingProblem> = []
  const seen = new Set<string>()
  for (const { viewSelector, label, operations: names } of view.bindings()) {
    if (seen.has(viewSelector)) {
      problems.push({ viewSelector, code: 'duplicate' })
      continue
    }
    seen.add(viewSelector)
    const object = Object.hasOwn(selectors, viewSelector) ? selectors[viewSelector] : undefined
    const missing = names.filter((name) => !described.has(name))
    for (const operation of missing) problems.push({ viewSelector, code: 'undefined_operation', operation })
    const guessed = object === undefined && names.length === 0
    if (guessed) problems.push({ viewSelector, code: 'unbound' })
    if (guessed || missing.length > 0) continue
    for (const name of names) drivenBy.set(name, [...(drivenBy.get(name) ?? []), viewSelector])
    bindings.push({
      viewSelector,
      label,
      ...(object && { object }),
      operations: names.map((name) => described.get(name)!),
    })
  }
  return {
    absent: absentPerception(binding),
    bindings,
    operations: [...described.values()].map((operation) => ({
      operation,
      drivenBy: drivenBy.get(operation.name) ?? [],
    })),
    problems,
  }
}

// ── Perception beside domain verification ───────────────────────────────────

/**
 * What an inspection of an observation found, and what it cannot establish.
 * `verdict` is whether what was seen or heard is what the owner's data says it
 * should be; the findings are the evidence for it, kept beside the digest of
 * the bytes they are about so a reviewer can look again.
 */
export interface PerceptualInspection {
  observation: PerceptionObservation
  verdict: 'pass' | 'fail'
  findings: Array<string>
  limitations: Array<string>
}

/**
 * A domain verification receipt, and the pinned native revision it judged. A
 * receipt that records the revision it judged (`receipt.at`) needs no `at`
 * beside it; when both are given they must be the same location.
 */
export interface DomainCheck {
  receipt: EvaluationReceipt
  at?: ReferenceLocation
}

/** Why an acceptance is not met. */
export type PerceptionUnmet =
  | { code: 'no_perception'; modality: PerceptionModality }
  | { code: 'no_findings'; observation: string }
  | { code: 'perception_failed'; observation: string }
  | { code: 'not_current'; observation: string; state: Freshness }
  | { code: 'no_domain_check' }
  | { code: 'revision_mismatch'; receipt: string; judged: ReferenceLocation; expected: ReferenceLocation }
  | { code: 'domain_failed'; receipt: string; failed: number; cases: number }
  | { code: 'domain_is_the_render'; receipt: string; observation: string }
  | { code: 'invalid'; subject: 'observation' | 'receipt'; id: string; why: string }

/**
 * Perception and domain checks, attached together to one revision. Met only
 * when each required modality has a current observation that was inspected,
 * with findings, and passed; and every domain receipt is intact, passed all its
 * cases, judged the same revision, and was not made by judging the render
 * itself. It is kept whether or not it is met: what was seen and what was
 * checked stay together.
 */
export interface PerceptualAcceptance {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  /** The owner's head: the one revision everything is judged against. */
  at: ReferenceLocation
  perception: Array<{
    observation: Digest
    modality: PerceptionModality
    content: Digest
    freshness: Freshness
    verdict: 'pass' | 'fail'
    findings: Array<string>
    limitations: Array<string>
  }>
  domain: Array<{
    receipt: Digest
    criterion: Digest
    at: ReferenceLocation
    passed: number
    failed: number
    establishes: Array<string>
    notEstablished: Array<string>
  }>
  accepted: boolean
  unmet: Array<PerceptionUnmet>
}

const receiptIdHolds = (receipt: EvaluationReceipt): Promise<boolean> => idHolds(receipt)

export const acceptanceIdHolds = (acceptance: PerceptualAcceptance): Promise<boolean> => idHolds(acceptance)

/**
 * Joins what was seen to what was checked. `require` names the modalities
 * that matter to this acceptance (appearance, layout, geometry as drawn,
 * audio), and `head` is where the owner is now. The receipts come from the
 * evaluator unchanged; the revision each judged is stated beside it, since a
 * receipt does not carry one (see the report of IMP-COR-014).
 */
export async function acceptWithPerception(given: {
  head: ReferenceLocation
  require: ReadonlyArray<PerceptionModality>
  perception: ReadonlyArray<PerceptualInspection>
  domain: ReadonlyArray<DomainCheck>
}): Promise<PerceptualAcceptance> {
  const { head, require, perception, domain } = structuredClone(given)
  if (require.length === 0) throw new Error('Name the modalities that matter to this acceptance')
  const unmet: Array<PerceptionUnmet> = []
  const seen: PerceptualAcceptance['perception'] = []
  for (const { observation, verdict, findings, limitations } of perception) {
    if (!readPerceptionObservation(observation) || !(await perceptionIdHolds(observation))) {
      unmet.push({
        code: 'invalid',
        subject: 'observation',
        id: String((observation as { id?: unknown }).id),
        why: 'it is not an observation, or its id is not the digest of the rest of it',
      })
      continue
    }
    const said = findings.filter((finding) => text(finding, 2000))
    const freshness = perceptionFreshness(observation, head)
    seen.push({
      observation: observation.id,
      modality: observation.modality,
      content: observation.content.digest,
      freshness,
      verdict,
      findings: said,
      limitations: limitations.filter((limit) => text(limit, 2000)),
    })
    if (freshness !== 'current') unmet.push({ code: 'not_current', observation: observation.id, state: freshness })
    if (said.length === 0) unmet.push({ code: 'no_findings', observation: observation.id })
    if (verdict !== 'pass') unmet.push({ code: 'perception_failed', observation: observation.id })
  }
  for (const modality of require)
    if (!seen.some((item) => item.modality === modality)) unmet.push({ code: 'no_perception', modality })
  if (domain.length === 0) unmet.push({ code: 'no_domain_check' })
  const checked: PerceptualAcceptance['domain'] = []
  for (const { receipt, at } of domain) {
    const recorded = receipt.at
    const stated = recorded ?? at
    const judged = stated === undefined ? undefined : readReferenceLocation(stated)
    const disagree = recorded !== undefined && at !== undefined && canonicalJson(recorded) !== canonicalJson(at)
    if (!judged || !isPinnedKind(judged) || disagree || !(await receiptIdHolds(receipt))) {
      unmet.push({
        code: 'invalid',
        subject: 'receipt',
        id: String((receipt as { id?: unknown }).id),
        why: disagree
          ? 'the revision stated beside it is not the revision the receipt records'
          : 'its id is not the digest of the rest of it, or the revision it judged is missing or not pinned',
      })
      continue
    }
    checked.push({
      receipt: receipt.id,
      criterion: receipt.criterion,
      at: judged,
      passed: receipt.passed,
      failed: receipt.failed,
      establishes: receipt.establishes,
      notEstablished: receipt.notEstablished,
    })
    if (!comparable(head, judged) || moved(head, judged))
      unmet.push({ code: 'revision_mismatch', receipt: receipt.id, judged, expected: head })
    const failed = receipt.cases.filter((outcome) => outcome.status !== 'pass').length
    if (receipt.cases.length === 0 || failed > 0)
      unmet.push({ code: 'domain_failed', receipt: receipt.id, failed, cases: receipt.cases.length })
    const candidate = receipt.candidate
    // The domain check judged the render if its candidate is the captured
    // bytes, or if it read one of the observations it is meant to complement.
    const render =
      (candidate.kind === 'result'
        ? seen.find((item) => item.content === candidate.result.content)
        : undefined) ?? seen.find((item) => receipt.perception?.includes(item.observation))
    if (render) unmet.push({ code: 'domain_is_the_render', receipt: receipt.id, observation: render.observation })
  }
  const body: Omit<PerceptualAcceptance, 'id'> = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    at: head,
    perception: seen,
    domain: checked,
    accepted: unmet.length === 0,
    unmet,
  }
  return { ...body, id: await digestOf(body) }
}
