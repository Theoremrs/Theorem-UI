// SOURCING: none: reading references from JSON, and the run observations
// kept for this browser session
// so a question can name an exact moment before the durable run store holds
// it. A kept observation says it lives only as long as the session; when it is
// gone, resolving it says so. It never resolves to the latest state instead.
import { canonicalJson, isDigest } from './digest'
import { ARTIFACT_RUNTIME_SCHEMA, MAX_SELECTOR_BYTES, REFERENCE_REVISION_KINDS } from './types'
import type {
  ArtifactSourceRef,
  ObservationRef,
  ReferenceLocation,
  ReferenceResource,
  ReferenceRevisionKind,
} from './types'
import { isIntegerText } from './values'

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined

/** An observation reference read from JSON, or undefined when it is not one of this schema. */
export function readObservationRef(value: unknown): ObservationRef | undefined {
  const ref = record(value)
  if (!ref || ref.schema !== ARTIFACT_RUNTIME_SCHEMA) return undefined
  const { runId, index, domain, time, stateDigest } = ref
  if (typeof runId !== 'string' || !runId) return undefined
  if (!isIntegerText(index) || !isIntegerText(time)) return undefined
  if (typeof domain !== 'string' || !domain) return undefined
  if (!isDigest(stateDigest)) return undefined
  return ref as unknown as ObservationRef
}

/** A source reference read from JSON, or undefined. */
export function readSourceRef(value: unknown): ArtifactSourceRef | undefined {
  const ref = record(value)
  if (ref?.kind === 'document')
    return typeof ref.documentId === 'string' &&
      isIntegerText(ref.position) &&
      typeof ref.contentDigest === 'string'
      ? (ref as unknown as ArtifactSourceRef)
      : undefined
  if (ref?.kind === 'commit')
    return typeof ref.repository === 'string' && typeof ref.commit === 'string'
      ? (ref as unknown as ArtifactSourceRef)
      : undefined
  return undefined
}

/** Whether two source references name the same revision. */
export function sameSource(
  a: ArtifactSourceRef | undefined,
  b: ArtifactSourceRef | undefined,
): boolean {
  if (!a || !b || a.kind !== b.kind) return false
  if (a.kind === 'document' && b.kind === 'document')
    return (
      a.documentId === b.documentId &&
      a.position === b.position &&
      a.contentDigest === b.contentDigest
    )
  if (a.kind === 'commit' && b.kind === 'commit')
    return (
      a.repository === b.repository &&
      a.commit === b.commit &&
      (a.path ?? '') === (b.path ?? '')
    )
  return false
}

/**
 * Whether two observation references name the same moment of the same run:
 * the run, the index, the domain and time it is counted in, and the state.
 * An event at time 0 is not the same moment as physical time 999999.
 */
export const sameObservation = (
  a: ObservationRef | undefined,
  b: ObservationRef | undefined,
): boolean =>
  Boolean(
    a &&
    b &&
    a.runId === b.runId &&
    a.index === b.index &&
    a.domain === b.domain &&
    a.time === b.time &&
    a.stateDigest === b.stateDigest,
  )

/** What resolving an observation found. */
export type Resolved<T> =
  | {
      status: 'available'
      ref: ObservationRef
      value: T
      lifetime: 'session' | 'durable'
    }
  | {
      status: 'unavailable'
      ref: ObservationRef
      reason: 'not-kept' | 'evicted' | 'digest-mismatch' | 'identity-mismatch'
    }

const keyOf = (ref: ObservationRef) => `${ref.runId}\u0000${ref.index}`

/**
 * Observations kept for this session, at most `limit`, oldest dropped first.
 * A dropped observation resolves as `evicted`, not as whatever is newest.
 * What is kept is a copy, and what is resolved is another: a caller changing
 * its own object after keeping it, or the value it was handed, cannot change
 * what a later question reads under the old digest.
 */
export class SessionObservations<T> {
  private readonly kept = new Map<string, { ref: ObservationRef; value: T }>()
  private readonly evicted = new Set<string>()

  constructor(private readonly limit = 5000) {}

  keep(ref: ObservationRef, value: T): void {
    const key = keyOf(ref)
    this.kept.delete(key)
    this.evicted.delete(key)
    this.kept.set(key, { ref: structuredClone(ref), value: structuredClone(value) })
    while (this.kept.size > this.limit) {
      const oldest = this.kept.keys().next().value!
      this.kept.delete(oldest)
      this.evicted.add(oldest)
    }
  }

  /** The kept moment the reference names exactly, with the reference as it was kept. */
  resolve(ref: ObservationRef): Resolved<T> {
    const key = keyOf(ref)
    const kept = this.kept.get(key)
    if (!kept)
      return {
        status: 'unavailable',
        ref,
        reason: this.evicted.has(key) ? 'evicted' : 'not-kept',
      }
    if (kept.ref.stateDigest !== ref.stateDigest)
      return { status: 'unavailable', ref, reason: 'digest-mismatch' }
    if (!sameObservation(kept.ref, ref))
      return { status: 'unavailable', ref, reason: 'identity-mismatch' }
    return {
      status: 'available',
      ref: structuredClone(kept.ref),
      value: structuredClone(kept.value),
      lifetime: 'session',
    }
  }

  get size(): number {
    return this.kept.size
  }
}

// ── Reference locations and the source bridge (IMP-COR-002) ─────────────────
//
// An artifact source is something the workspace can point at, so it has a
// `ReferenceLocation`, and the location reads back to the source it came from.
// Going to a location is total. Coming back is not: a location can say less
// than the family needs, more than it can carry, or fit two native
// identities, and each is a typed refusal (`Bridged`), never a guess. The
// Rust owner's `artifact_provenance` writes and reads the same table:
//
// | family          | resource                          | revision (kind)             | siblings        |
// | document source | graph-object, hint `document`     | position (native_document)  | contentDigest   |
// | commit source   | extension `theorem.git`/repository | commit (graph_commit)       | anchor `path`   |
// | result          | artifact (the result id)          | content digest              | none            |
// | moment          | run                               | state digest                | selector        |

/** The extension namespace a repository commit source is referenced under. */
export const COMMIT_SOURCE_NAMESPACE = 'theorem.git'
export const COMMIT_SOURCE_TYPE = 'repository'
/** The anchor kind carrying a path inside a repository at a commit. */
export const PATH_ANCHOR = 'path'
/** The `graph-object` hint documents use. */
export const DOCUMENT_OBJECT_TYPE = 'document'

/**
 * What a bridge found. `ambiguous`: more than one native identity fits what
 * the location says, so naming one would be a guess. `unrepresentable`: the
 * family cannot hold all of what the location says, or the location lacks
 * something the family requires and nothing here may invent it.
 */
export type Bridged<T> =
  | { status: 'ok'; value: T }
  | { status: 'ambiguous' | 'unrepresentable'; family: string; reason: string }

export const bridged = <T>(value: T): Bridged<T> => ({ status: 'ok', value })
export const unrepresentable = (family: string, reason: string): Bridged<never> => ({
  status: 'unrepresentable',
  family,
  reason,
})
export const ambiguous = (family: string, reason: string): Bridged<never> => ({
  status: 'ambiguous',
  family,
  reason,
})

const MAX_IDENTITY_FIELD = 1024
const U64_MAX = 18446744073709551615n

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** The fields a resource names itself by, and the ones that are only hints. */
const RESOURCE_SHAPES: Record<
  ReferenceResource['kind'],
  { identity: ReadonlyArray<string>; hints: ReadonlyArray<string> }
> = {
  file: { identity: ['workspaceId', 'path'], hints: [] },
  artifact: { identity: ['artifactId'], hints: ['revision'] },
  message: { identity: ['threadId', 'messageId'], hints: [] },
  run: { identity: ['runId'], hints: [] },
  'graph-object': { identity: ['objectId'], hints: ['objectType'] },
  record: { identity: ['objectType', 'objectId'], hints: [] },
  'work-item': { identity: ['itemId'], hints: [] },
  'work-project': { identity: ['projectId'], hints: [] },
  conversation: { identity: ['threadId'], hints: [] },
  extension: { identity: ['namespace', 'resourceType', 'id'], hints: [] },
}

const byteLength = (text: string) => new TextEncoder().encode(text).length

/** `lower.dotted-name`: at least two segments of `[a-z0-9-]`. */
const isNamespace = (namespace: string) =>
  namespace.length <= 128 &&
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(namespace)

/** A resource read from JSON, or undefined: a known kind, every identity field named, nothing else. */
export function readReferenceResource(value: unknown): ReferenceResource | undefined {
  const ref = record(value)
  const kind = ref?.kind
  if (!ref || typeof kind !== 'string' || !Object.hasOwn(RESOURCE_SHAPES, kind))
    return undefined
  const shape = RESOURCE_SHAPES[kind as ReferenceResource['kind']]
  const allowed = new Set(['kind', ...shape.identity, ...shape.hints])
  if (Object.keys(ref).some((key) => !allowed.has(key))) return undefined
  for (const field of shape.identity) {
    const named = ref[field]
    if (
      typeof named !== 'string' ||
      !named.trim() ||
      byteLength(named) > MAX_IDENTITY_FIELD
    )
      return undefined
  }
  for (const field of shape.hints)
    if (ref[field] !== undefined && typeof ref[field] !== 'string') return undefined
  if (kind === 'extension' && !isNamespace(String(ref.namespace))) return undefined
  return ref as unknown as ReferenceResource
}

/**
 * The revision-free identity of a resource: what two references to the same
 * thing agree on. Display hints (a graph object's `objectType`, an artifact
 * reference's own revision) are not part of it, and the same display name
 * under two owners is two identities.
 */
export function resourceIdentity(resource: ReferenceResource): string {
  switch (resource.kind) {
    case 'file':
      return `file:${resource.workspaceId}:${resource.path}`
    case 'artifact':
      return `artifact:${resource.artifactId}`
    case 'message':
      return `message:${resource.threadId}:${resource.messageId}`
    case 'run':
      return `run:${resource.runId}`
    case 'graph-object':
      return `graph-object:${resource.objectId}`
    case 'record':
      return `record:${resource.objectType}:${resource.objectId}`
    case 'work-item':
      return `work-item:${resource.itemId}`
    case 'work-project':
      return `work-project:${resource.projectId}`
    case 'conversation':
      return `conversation:${resource.threadId}`
    case 'extension':
      return `extension:${resource.namespace}:${resource.resourceType}:${resource.id}`
  }
}

/**
 * Whether two revisions spell one revision. A native document revision is a
 * number in Rust owners and its decimal text in browser owners (`7` and
 * `"7"`); that is one revision. Other text is compared exactly, so a digest
 * or a commit id is never normalized.
 */
export const revisionsAgree = (a: number | string, b: number | string): boolean =>
  typeof a === typeof b ? a === b : String(a) === String(b)

const isRevisionKind = (value: unknown): value is ReferenceRevisionKind =>
  REFERENCE_REVISION_KINDS.includes(value as ReferenceRevisionKind)

const isRevision = (value: unknown): value is number | string =>
  isCount(value) || typeof value === 'string'

const LOCATION_KEYS = new Set([
  'resource',
  'range',
  'revision',
  'anchor',
  'revisionKind',
  'alias',
  'selector',
  'contentDigest',
])

const readRange = (value: unknown): ReferenceLocation['range'] | undefined => {
  const range = record(value)
  const position = (point: unknown) => {
    const at = record(point)
    return (
      at !== undefined &&
      Object.keys(at).length === 2 &&
      isCount(at.line) &&
      isCount(at.character)
    )
  }
  return range &&
    Object.keys(range).length === 3 &&
    position(range.start) &&
    position(range.end) &&
    ['utf16', 'scalar', 'utf8'].includes(String(range.unit))
    ? (range as unknown as ReferenceLocation['range'])
    : undefined
}

/** The bytes of a selector's canonical JSON, or undefined when it has no JSON form. */
const selectorBytes = (selector: unknown): number | undefined => {
  try {
    return byteLength(canonicalJson(selector))
  } catch {
    return undefined
  }
}

/** Whether the revision metadata of a location agrees with itself. */
export function revisionMetadataAgrees(location: ReferenceLocation): boolean {
  const { revision, revisionKind, alias, selector, contentDigest } = location
  if (contentDigest !== undefined && typeof contentDigest !== 'string') return false
  if (selector !== undefined) {
    const bytes = selectorBytes(selector)
    if (bytes === undefined || bytes > MAX_SELECTOR_BYTES) return false
  }
  if (alias !== undefined) {
    const stated = record(alias)
    if (
      !stated ||
      Object.keys(stated).length !== 4 ||
      typeof stated.alias !== 'string' ||
      !stated.alias.trim() ||
      !isRevision(stated.resolvedRevision) ||
      !isRevisionKind(stated.resolvedKind) ||
      stated.resolvedKind === 'mutable_alias' ||
      typeof stated.resolvedAt !== 'string' ||
      !stated.resolvedAt.trim()
    )
      return false
    if (revisionKind === 'mutable_alias') return false
    if (revision === undefined || !revisionsAgree(revision, stated.resolvedRevision))
      return false
    if (revisionKind !== undefined && revisionKind !== stated.resolvedKind) return false
  }
  if (revisionKind === undefined || revisionKind === 'mutable_alias') return true
  if (revision === undefined) return false
  if (revisionKind === 'native_document')
    return isCount(revision) || /^[0-9]+$/.test(String(revision))
  if (revisionKind === 'content_digest') return typeof revision === 'string'
  return true
}

/**
 * A location read from JSON, or undefined: a known resource, only the members
 * a location has, and revision metadata that does not contradict itself. A
 * location that predates the revision siblings passes unchanged.
 */
export function readReferenceLocation(value: unknown): ReferenceLocation | undefined {
  const ref = record(value)
  if (!ref || Object.keys(ref).some((key) => !LOCATION_KEYS.has(key))) return undefined
  if (!readReferenceResource(ref.resource)) return undefined
  if (ref.range !== undefined && !readRange(ref.range)) return undefined
  if (ref.revision !== undefined && !isRevision(ref.revision)) return undefined
  if (ref.revisionKind !== undefined && !isRevisionKind(ref.revisionKind)) return undefined
  if (ref.anchor !== undefined) {
    const anchor = record(ref.anchor)
    if (
      !anchor ||
      Object.keys(anchor).length !== 2 ||
      typeof anchor.kind !== 'string' ||
      typeof anchor.id !== 'string'
    )
      return undefined
  }
  const location = ref as unknown as ReferenceLocation
  return revisionMetadataAgrees(location) ? location : undefined
}

/** Whether the location names one fixed owner revision (a named alias moves). */
export const isPinnedLocation = (location: ReferenceLocation): boolean =>
  location.revision !== undefined && location.revisionKind !== 'mutable_alias'

/**
 * Whether two locations say the same thing: the same resource identity, the
 * same kind of revision and the same revision (`7` and `"7"` agree), the same
 * content digest, anchor and selector. A range, an alias record and a display
 * hint are not part of what is selected, so they do not decide it.
 */
export function sameLocation(a: ReferenceLocation, b: ReferenceLocation): boolean {
  const sameRevision =
    a.revision === undefined || b.revision === undefined
      ? a.revision === b.revision
      : revisionsAgree(a.revision, b.revision)
  return (
    resourceIdentity(a.resource) === resourceIdentity(b.resource) &&
    sameRevision &&
    a.revisionKind === b.revisionKind &&
    a.contentDigest === b.contentDigest &&
    canonicalJson(a.anchor ?? null) === canonicalJson(b.anchor ?? null) &&
    canonicalJson(a.selector ?? null) === canonicalJson(b.selector ?? null)
  )
}

/** A position as a revision: a number while it is exact in a JavaScript number, its text otherwise. */
const revisionOfPosition = (position: string): number | string => {
  const counter = Number(position)
  return Number.isSafeInteger(counter) ? counter : position
}

/** An artifact source, exactly, as a location. Total. */
export function sourceLocation(source: ArtifactSourceRef): ReferenceLocation {
  if (source.kind === 'document')
    return {
      resource: {
        kind: 'graph-object',
        objectId: source.documentId,
        objectType: DOCUMENT_OBJECT_TYPE,
      },
      revision: revisionOfPosition(source.position),
      revisionKind: 'native_document',
      contentDigest: source.contentDigest,
    }
  return {
    resource: {
      kind: 'extension',
      namespace: COMMIT_SOURCE_NAMESPACE,
      resourceType: COMMIT_SOURCE_TYPE,
      id: source.repository,
    },
    revision: source.commit,
    revisionKind: 'graph_commit',
    ...(source.path !== undefined && { anchor: { kind: PATH_ANCHOR, id: source.path } }),
  }
}

/**
 * Refuses what a family has nowhere to put. A range, a selector and an alias
 * record are never carried by the artifact families; `anchor` and `digest`
 * say whether the family has a place for those two.
 */
export function nothingElse(
  family: string,
  location: ReferenceLocation,
  allows: { anchor: boolean; digest: boolean },
): Bridged<true> {
  if (!revisionMetadataAgrees(location)) return unrepresentable(family, 'the location\'s revision metadata contradicts itself')
  const dropped: Array<[boolean, string]> = [
    [location.range !== undefined, 'a range'],
    [location.selector !== undefined, 'a selector'],
    [location.alias !== undefined, 'an alias resolution'],
    [location.anchor !== undefined && !allows.anchor, 'an anchor'],
    [location.contentDigest !== undefined && !allows.digest, 'a content digest'],
  ]
  const found = dropped.find(([present]) => present)
  return found
    ? unrepresentable(family, `the location carries ${found[1]}, which a ${family} cannot hold`)
    : bridged(true)
}

/** The revision of the kind a family fixes: an absent kind is read as that kind, another is refused. */
export function revisionOf(
  family: string,
  location: ReferenceLocation,
  kind: ReferenceRevisionKind,
): Bridged<number | string> {
  if (location.revisionKind !== undefined && location.revisionKind !== kind)
    return unrepresentable(family, `its revision is a ${location.revisionKind}, not a ${kind}`)
  return location.revision === undefined
    ? unrepresentable(family, 'the location is live; a reference of this family is pinned')
    : bridged(location.revision)
}

/** The artifact source a location names. */
export function locationSource(location: ReferenceLocation): Bridged<ArtifactSourceRef> {
  const family = 'artifact source'
  const { resource } = location
  if (resource.kind === 'graph-object') {
    if (resource.objectType === undefined)
      return ambiguous(
        family,
        'a graph object without a document hint may be a document or any other graph object',
      )
    if (resource.objectType !== DOCUMENT_OBJECT_TYPE)
      return unrepresentable(family, `a ${resource.objectType} is not a document`)
    const clean = nothingElse(family, location, { anchor: false, digest: true })
    if (clean.status !== 'ok') return clean
    const revision = revisionOf(family, location, 'native_document')
    if (revision.status !== 'ok') return revision
    const text = String(revision.value)
    if (!/^[0-9]+$/.test(text) || BigInt(text) > U64_MAX)
      return unrepresentable(family, `${JSON.stringify(text)} is not a document position`)
    if (location.contentDigest === undefined)
      return unrepresentable(
        family,
        'a document source names the digest of its content and the location carries none',
      )
    return bridged({
      kind: 'document',
      documentId: resource.objectId,
      position: BigInt(text).toString(),
      contentDigest: location.contentDigest,
    })
  }
  if (
    resource.kind === 'extension' &&
    resource.namespace === COMMIT_SOURCE_NAMESPACE &&
    resource.resourceType === COMMIT_SOURCE_TYPE
  ) {
    const clean = nothingElse(family, location, { anchor: true, digest: false })
    if (clean.status !== 'ok') return clean
    const commit = revisionOf(family, location, 'graph_commit')
    if (commit.status !== 'ok') return commit
    if (typeof commit.value !== 'string')
      return unrepresentable(family, `${commit.value} is a number, not a commit id`)
    if (location.anchor && location.anchor.kind !== PATH_ANCHOR)
      return unrepresentable(family, `a ${location.anchor.kind} anchor is not a path`)
    return bridged({
      kind: 'commit',
      repository: resource.id,
      commit: commit.value,
      ...(location.anchor && { path: location.anchor.id }),
    })
  }
  return unrepresentable(family, `a ${resource.kind} is not an artifact source`)
}
