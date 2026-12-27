// SOURCING: none — Theorem's own wire shapes for media programs (the engine's
// docs/plans/theorem-media-graph/contracts.md, C1, C2, C3 and C5), ahead of the generated
// contracts, and the readers that keep a malformed value from being drawn as a result.
import type { CatalogEntry, JsonValue } from './contracts'

/** `external`: the operation can send bytes to, or spend money at, a service outside. */
export type OperationEffect = 'none' | 'local' | 'external'

export type OperationAvailability = {
  state:
    | 'executable'
    | 'dependency_unavailable'
    | 'not_authorized'
    | 'authorable_only'
  dependency?: string
  reason?: string
}

/** A catalog entry with the server's effect and availability, once it reports them. */
export type OperationDescriptor = CatalogEntry & {
  effect?: OperationEffect
  availability?: OperationAvailability
}

const UNAVAILABLE: Record<
  Exclude<OperationAvailability['state'], 'executable'>,
  { label: string; reason: string }
> = {
  dependency_unavailable: {
    label: 'Unavailable',
    reason: 'Something this operation needs is not set up.',
  },
  not_authorized: {
    label: 'Not allowed',
    reason: 'You are not allowed to run this operation.',
  },
  authorable_only: {
    label: 'Not runnable',
    reason: 'This operation can be placed in a graph, but not run.',
  },
}

/** How near a block is to running: it can, it needs something first, or it never will. */
export function runRank(descriptor: OperationDescriptor): 0 | 1 | 2 {
  const state = descriptor.availability?.state
  if (!state || state === 'executable') return 0
  return state === 'authorable_only' ? 2 : 1
}

/** Why a node of this operation cannot run, in the server's words when it gave any. */
export function blockedBy(
  descriptor: OperationDescriptor | undefined,
): { label: string; reason: string } | undefined {
  const availability = descriptor?.availability
  if (!availability || availability.state === 'executable') return undefined
  const known = UNAVAILABLE[availability.state]
  return { label: known.label, reason: availability.reason ?? known.reason }
}

export type AtlasQuoteMetadata = {
  /** Destination Atlas project / account label. */
  project?: string
  account?: string
  /** Atlas v2 method name (atlasChisel, atlasGenerate, posedImages2Splats, splats2Mesh, images2PosedRGBD). */
  method?: string
  /** Number of controlled target frames (4 rollout slots each). */
  controlledTargets?: number
  /** Number of camera-only target frames (1 rollout slot each). */
  cameraOnlyTargets?: number
  /** Number of posed RGB context frames (1 rollout slot each). */
  contextFrames?: number
  /** Server-reported rollout slots used for this task. */
  slotBudgetUsed?: number
  /** Maximum permitted rollout slot budget (default 128). */
  slotBudgetLimit?: number
  /** Exported data classes sent outside Theorem (e.g. EXR linear axial depth, PNG keep masks). */
  exportedDataClasses?: Array<string>
  /** Retention and transient purge horizon (e.g. "1h transient outputs · 30d trace"). */
  retentionPolicy?: string
  /** Whether outputs are transient rather than project-retained. */
  transient?: boolean
  /** Credits for the next immediate task (separate from cumulative chain max). */
  nextTaskCredits?: number | null
  /** Cumulative maximum credits across the entire downstream chain. */
  cumulativeChainMaxCredits?: number | null
  /** Remaining credits in the authorized budget cap. */
  remainingBudgetCredits?: number | null
  /** Dated rate source & expiry; missing/stale rates block automatic spending. */
  rateSource?: string
  rateExpiresAt?: string
  /** Explicit splat refinement mode (false = draft 500 cr, true = refined 5000 cr). */
  refine?: boolean
}

export type EffectQuote = {
  nodeId: string
  operation: string
  modelId: string
  endpointHost: string
  outputCount: number
  inputs: Array<{ role: string; assetId?: string; fromNode?: string }>
  maxCostMicroUsd: number | null
  billable: boolean
  /** Optional World Labs Atlas quote metadata (Spec §§6–7, AT-07, AT-13). */
  atlas?: AtlasQuoteMetadata
}

export type ProgramOutput = {
  name: string
  nodeId: string
  port: string
  kind: string
  value?: JsonValue
}

export type ProgramRunPart = {
  partId: string
  nodeId: string
  programId: string
  name: string
  state: 'awaiting_approval' | 'started'
  proposalId: string | null
  runId: string | null
  outputs: Array<ProgramOutput>
  effects: Array<EffectQuote>
}

/** The engine's status words (contracts.md C8.1). A run that succeeded is `finished`. */
export type RunStatus =
  | 'running'
  | 'parked'
  | 'finished'
  | 'failed'
  | 'refused'
  | 'cancelled'
  | 'interrupted'

/** One provider request a run made, and the money it moves (contracts.md C11, C12). */
export type ProgramEffect = {
  nodeId: string
  effectId: string
  /** planned, dispatch_recorded, effect_unknown, acknowledged, reconciled. */
  state: string
  outcome: string | null
  reservedMicroUsd: number | null
  actualCostMicroUsd: number | null
  /** Set once a person has settled it. */
  resolution: { resolution: string } | null
}

export type RunProgress = {
  nodeId: string
  done: number
  total: number
  note?: string
  atMs?: number
}

export type RunResult = {
  run_id: string
  program_id: string
  status: RunStatus
  outputs: Array<ProgramOutput>
  effects: Array<ProgramEffect>
  progress?: RunProgress | null
  settlement?: {
    status?: string
    code?: string | null
    message?: string | null
  } | null
}

const FAILED_RUN: ReadonlySet<string> = new Set([
  'failed',
  'refused',
  'cancelled',
  'interrupted',
] satisfies Array<RunStatus>)

export const isLiveRun = (status: string | undefined) => status === 'running'

/**
 * Stopped by something that can be started again: Theorem kept the first start, so the same
 * run resumes. Not a final failure, and not something Run can redo (it hands the run back).
 */
export const isInterruptedRun = (status: string | undefined) =>
  status === 'interrupted'

/** What became of a provider request, in words (contracts.md C4). */
const OUTCOME_WORDS: Record<string, string> = {
  refused_by_policy:
    'The provider would not make this under its content policy.',
  invalid_result_charged:
    'The provider answered without a usable image, and may have charged for it.',
  outcome_unknown:
    'No answer came back, so the request may or may not have been carried out.',
}
export const outcomeWords = (code: string | null | undefined) =>
  code ? OUTCOME_WORDS[code] : undefined

/**
 * How a run that did not finish reads: the plain sentence when its code has wording (the
 * settlement's own, else the one a message opens with, `code: what the provider said`), and
 * the provider's text kept as `detail`. A code with no wording shows its message as it is.
 */
export function runFailureWords(
  settlement:
    | { code?: string | null; message?: string | null }
    | null
    | undefined,
): { text: string | undefined; detail: string | undefined } {
  const raw = settlement?.message ?? settlement?.code ?? undefined
  const lead = /^([a-z][a-z0-9_]*):/.exec(settlement?.message ?? '')?.[1]
  const plain = outcomeWords(settlement?.code) ?? outcomeWords(lead)
  return plain ? { text: plain, detail: raw } : { text: raw, detail: undefined }
}

/** Over without success. `finished` and a parked question are neither. */
export const isFailedRun = (status: string | undefined) =>
  status !== undefined && FAILED_RUN.has(status)

/** The part of an upright image a slot shows, in fractions of its width and height. */
export type CropRect = {
  x: number
  y: number
  width: number
  height: number
}

export type SourceAsset = {
  label: string
  assetId: string
  mediaType?: string
  byteLength?: number
}

export type MediaValue = {
  assetId: string
  mediaType?: string
  width?: number
  height?: number
  modelId?: string
  prompt?: string
  originAssetId?: string
}

export type VideoValue = {
  assetId: string
  mediaType: string
  width?: number
  height?: number
  durationS?: number
  fps?: number
  frameCount?: number
  codec?: string
  byteLength?: number
  posterAssetId?: string
  contactSheetAssetId?: string
  sources?: Array<SourceAsset>
  modelId?: string
  prompt?: string
  originAssetId?: string
}

export type MixedValue = {
  artifactId: string
  revision?: number
  title?: string
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined

const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const MEDIA_EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'application/x-blender': 'blend',
  'application/json': 'json',
  'model/gltf-binary': 'glb',
  'model/gltf+json': 'gltf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'application/pdf': 'pdf',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
}

export function extensionForMediaType(
  mediaType?: string,
): string | undefined {
  if (!mediaType) return undefined
  const base = mediaType.split(';')[0]?.trim().toLowerCase()
  return base ? MEDIA_EXTENSIONS[base] : undefined
}

/** A safe download filename for a label and optional MIME type. */
export function downloadFilename(label: string, mediaType?: string): string {
  const cleaned = label
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  const stem = cleaned || 'download'
  const ext = extensionForMediaType(mediaType)
  if (!ext) return stem
  return stem.toLowerCase().endsWith(`.${ext}`) ? stem : `${stem}.${ext}`
}

/** Absent mediaType means an image, per wire contract; video/* is video; anything else is unsupported. */
export function assetMediaKind(
  mediaType?: string,
): 'image' | 'video' | 'unsupported' {
  if (!mediaType) return 'image'
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!normalized || normalized.startsWith('image/')) return 'image'
  if (normalized.startsWith('video/')) return 'video'
  return 'unsupported'
}

export function readSources(value: unknown): Array<SourceAsset> {
  if (!Array.isArray(value)) return []
  const sources: Array<SourceAsset> = []
  for (const entry of value) {
    const found = record(entry)
    const assetId = text(found.assetId)
    if (!assetId) continue
    sources.push({
      label: text(found.label) ?? assetDigest(assetId),
      assetId,
      mediaType: text(found.mediaType),
      byteLength: number(found.byteLength),
    })
  }
  return sources
}

/** A node's output as a stored image, or nothing: an asset with a non-image type is not one. */
export function mediaValue(value: unknown): MediaValue | undefined {
  const found = record(value)
  const assetId = text(found.assetId)
  const mediaType = text(found.mediaType)
  if (!assetId || (mediaType && !mediaType.startsWith('image/')))
    return undefined
  return {
    assetId,
    mediaType,
    width: number(found.width),
    height: number(found.height),
    modelId: text(found.modelId),
    prompt: text(found.prompt),
    originAssetId: text(found.originAssetId),
  }
}

/** A node's output as a stored video (`video/*`), or nothing. */
export function videoValue(value: unknown): VideoValue | undefined {
  const found = record(value)
  const assetId = text(found.assetId)
  const mediaType = text(found.mediaType)
  if (!assetId || !mediaType || !mediaType.toLowerCase().startsWith('video/'))
    return undefined
  const sources = readSources(found.sources)
  return {
    assetId,
    mediaType,
    width: number(found.width),
    height: number(found.height),
    durationS: number(found.durationS),
    fps: number(found.fps),
    frameCount: number(found.frameCount),
    codec: text(found.codec),
    byteLength: number(found.byteLength),
    posterAssetId: text(found.posterAssetId),
    contactSheetAssetId: text(found.contactSheetAssetId),
    ...(sources.length > 0 ? { sources } : {}),
    modelId: text(found.modelId),
    prompt: text(found.prompt),
    originAssetId: text(found.originAssetId),
  }
}

/** When an asset carries a mediaType that is neither image/* nor video/*, returns that type name. */
export function unsupportedMediaType(value: unknown): string | undefined {
  const found = record(value)
  const assetId = text(found.assetId)
  const mediaType = text(found.mediaType)
  if (!assetId || !mediaType) return undefined
  return assetMediaKind(mediaType) === 'unsupported' ? mediaType : undefined
}

const artifactValue = (value: unknown): MixedValue | undefined => {
  const found = record(value)
  const artifactId = text(found.artifactId)
  if (!artifactId) return undefined
  return {
    artifactId,
    revision: number(found.revision),
    title: text(found.title),
  }
}

// Theorem's publish operations name what they made by `form` (html-app, openui,
// observable). A mixed artifact carries none.
const publishedAs = (value: unknown) => text(record(value).form)

/** A print: an artifact with image slots. */
export const mixedValue = (value: unknown): MixedValue | undefined =>
  publishedAs(value) ? undefined : artifactValue(value)

/** An artifact published as a page, which has no slots to show or edit. */
export const publishedValue = (value: unknown): MixedValue | undefined =>
  publishedAs(value) ? artifactValue(value) : undefined

export type RecordingValue = {
  recordingId: string
  samples: number
  parts: number
  contentDigest?: string
}

/** Recorded motion: where every part and the camera were, sample by sample. */
export const recordingValue = (value: unknown): RecordingValue | undefined => {
  const found = record(value)
  const recordingId = text(found.recordingId)
  const samples = number(found.samples)
  const parts = number(found.parts)
  if (!recordingId || samples === undefined || parts === undefined)
    return undefined
  return {
    recordingId,
    samples,
    parts,
    contentDigest: text(found.contentDigest),
  }
}

/** The content digest an asset id carries (`asset:sha256:<hex>`). */
export const assetDigest = (assetId: string) =>
  assetId.startsWith('asset:') ? assetId.slice('asset:'.length) : assetId

const list = (value: unknown): Array<unknown> =>
  Array.isArray(value) ? value : []

/** A `program_run` chat part, from a live event's part or a stored part's payload. */
export function readProgramRunPart(
  data: unknown,
  /** The thread part's own id: a saved part's payload does not repeat it. */
  id?: string,
): ProgramRunPart | undefined {
  const outer = record(data)
  const part = text(outer.nodeId) ? outer : record(outer.payload)
  const partId = text(part.partId) ?? text(outer.partId) ?? text(id)
  const nodeId = text(part.nodeId)
  const programId = text(part.programId)
  const state = part.state
  if (
    !partId ||
    !nodeId ||
    !programId ||
    (state !== 'awaiting_approval' && state !== 'started')
  )
    return undefined
  return {
    partId,
    nodeId,
    programId,
    name: text(part.name) ?? 'Media program',
    state,
    proposalId: text(part.proposalId) ?? null,
    runId: text(part.runId) ?? null,
    outputs: list(part.outputs) as Array<ProgramOutput>,
    effects: list(part.effects) as Array<EffectQuote>,
  }
}
