// SOURCING: @rerun-io/web-viewer (loaded strictly from local /api/spaces/v1/simulation-assets
// WASM bundle, never external app.rerun.io), segmented theorem.rerun.envelope/1 manifest &
// <= 4 MiB segment loader, loop-guarded bidirectional selection sync, and deterministic WebGL2
// host capability probe with Spec §8 #5 fallback (SD-06, AT-10, AT-14).

import { WebViewer } from '@rerun-io/web-viewer'
import type { LogChannel } from '@rerun-io/web-viewer'
import type { DepthResidualSummary } from '@/lib/patch/spatial-discovery'
import { probeSpatialHostCapabilities } from './host-probe'
import type { HostProbeEnvironment, SpatialHostCapabilities } from './host-probe'
import type { TraceFrame } from './trace'
import { mountTraceFallback } from './trace-fallback'
import type { CalibratedStill, EntityMapEntry } from './trace-fallback'
import type { SpatialModel } from './view'

/** Local simulation-assets manifest endpoint serving verified offline Rerun WASM bundles. */
export const LOCAL_SIMULATION_ASSETS_PATH = '/api/spaces/v1/simulation-assets'

/** Default local offline Rerun viewer asset base (never external app.rerun.io). */
export const RERUN_VIEWER_BASE = '/api/spaces/v1/simulation-assets/0.47.0/'

/** Rerun versions supported by Theorem's local WASM bundle loader (legacy 0.35 + target 0.47). */
export const SUPPORTED_RERUN_VERSIONS = ['0.35.0', '0.47.0'] as const
export type SupportedRerunVersion = (typeof SUPPORTED_RERUN_VERSIONS)[number]

/** Maximum bounded segment size (4 MiB), overcoming the 32 MiB single-response ceiling. */
export const MAX_RERUN_SEGMENT_BYTES = 4 * 1024 * 1024

export const RERUN_ENVELOPE_SCHEMA = 'theorem.rerun.envelope/1'

export type SimulationAssetsManifest = {
  version: SupportedRerunVersion
  baseUrl: string
  wasmUrl?: string
  jsUrl?: string
  digest?: string
  source?: string
  sourceSha256?: string
  wasmSha256?: string
  wasmBase64?: string
}

export type RerunTimelineName =
  | 'tick'
  | 'cycle'
  | 'revision'
  | 'observation'
  | 'simulation'
  | 'sim_time_ns'
  | 'frame'

export type RerunSegmentEntry = {
  segment_id: string
  timeline: RerunTimelineName | string
  start: number
  end: number
  byte_length: number
  digest?: string
}

export type RerunEnvelopeV1 = {
  schema: 'theorem.rerun.envelope/1'
  recording_id: string
  branch_id: string
  writer_version: SupportedRerunVersion
  reader_version: SupportedRerunVersion
  content_digest: string
  total_bytes: number
  max_segment_bytes: number
  timelines: Array<RerunTimelineName | string>
  entity_map: Array<EntityMapEntry>
  segments: Array<RerunSegmentEntry>
}

export type SyncOrigin = 'rerun' | 'graph' | 'scene' | 'inquiry'

export type SpatialSyncEvent = {
  origin: SyncOrigin
  seq: string
  branchId: string
  time?: {
    timeline: RerunTimelineName | string
    value: number
  }
  entityPath?: string
  resolved?: EntityMapEntry
}

/** Reject any external CDN URL (such as app.rerun.io) so playback stays strictly local/offline. */
export function assertLocalViewerBaseUrl(url: string): string {
  const trimmed = url.trim()
  if (
    /^https?:\/\/([^/]*\.)?rerun\.io(\/|$)/i.test(trimmed) ||
    /^https?:\/\//i.test(trimmed)
  ) {
    throw new Error(
      `External Rerun viewer URL "${trimmed}" is forbidden; serve verified WASM assets locally under ${LOCAL_SIMULATION_ASSETS_PATH}.`,
    )
  }
  if (!trimmed.startsWith('/')) {
    throw new Error(
      `Local Rerun viewer base URL must be root-relative (received "${trimmed}").`,
    )
  }
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

/**
 * Resolve the local verified Rerun WASM asset bundle from `/api/spaces/v1/simulation-assets`
 * supporting both `0.35.0` and `0.47.0` manifests completely offline with zero external CDN hits.
 */
export async function resolveLocalSimulationAssets(options?: {
  endpoint?: string
  preferredVersion?: SupportedRerunVersion
  fetchImpl?: typeof fetch
}): Promise<SimulationAssetsManifest> {
  const endpoint = options?.endpoint ?? LOCAL_SIMULATION_ASSETS_PATH
  const rawFetch =
    options?.fetchImpl ??
    (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined)
  if (!rawFetch) {
    const version = options?.preferredVersion ?? '0.47.0'
    return {
      version,
      baseUrl: `${LOCAL_SIMULATION_ASSETS_PATH}/${version}/`,
    }
  }
  const url = options?.preferredVersion
    ? `${endpoint}?version=${encodeURIComponent(options.preferredVersion)}`
    : endpoint
  const response = await rawFetch.call(globalThis, url)
  if (!response.ok) {
    throw new Error(
      `Local simulation assets manifest returned ${response.status} from ${url}`,
    )
  }
  const payload = (await response.json()) as {
    version?: string
    base_url?: string
    baseUrl?: string
    wasm_url?: string
    wasmUrl?: string
    js_url?: string
    jsUrl?: string
    digest?: string
    source?: string
    sourceSha256?: string
    wasmSha256?: string
    wasmBase64?: string
  }
  const version = payload.version as SupportedRerunVersion | undefined
  if (!version || !SUPPORTED_RERUN_VERSIONS.includes(version)) {
    throw new Error(
      `Unsupported local Rerun asset version "${String(payload.version)}"; expected one of ${SUPPORTED_RERUN_VERSIONS.join(', ')}.`,
    )
  }
  const rawBase =
    payload.baseUrl ??
    payload.base_url ??
    `${LOCAL_SIMULATION_ASSETS_PATH}/${version}/`
  const baseUrl = assertLocalViewerBaseUrl(rawBase)
  return {
    version,
    baseUrl,
    wasmUrl: payload.wasmUrl ?? payload.wasm_url,
    jsUrl: payload.jsUrl ?? payload.js_url,
    digest: payload.digest ?? payload.wasmSha256 ?? payload.sourceSha256,
    ...(typeof payload.source === 'string' ? { source: payload.source } : {}),
    ...(typeof payload.sourceSha256 === 'string'
      ? { sourceSha256: payload.sourceSha256 }
      : {}),
    ...(typeof payload.wasmSha256 === 'string'
      ? { wasmSha256: payload.wasmSha256 }
      : {}),
    ...(typeof payload.wasmBase64 === 'string'
      ? { wasmBase64: payload.wasmBase64 }
      : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value
    : undefined
}

function parseNonNegativeInt(raw: unknown, field: string): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) {
      throw new Error(`Invalid non-negative integer for ${field}: ${String(raw)}`)
    }
    return raw
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim())
    if (!Number.isFinite(parsed)) {
      throw new Error(`Invalid non-negative integer for ${field}: ${raw}`)
    }
    return parsed
  }
  throw new Error(`Invalid non-negative integer for ${field}: ${String(raw)}`)
}

function parseSignedInt(raw: unknown, field: string): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      throw new Error(`Invalid integer for ${field}: ${String(raw)}`)
    }
    return raw
  }
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim())
    if (!Number.isFinite(parsed)) {
      throw new Error(`Invalid integer for ${field}: ${raw}`)
    }
    return parsed
  }
  throw new Error(`Invalid integer for ${field}: ${String(raw)}`)
}

function isSupportedRerunVersion(value: string | undefined): value is SupportedRerunVersion {
  return (
    value !== undefined &&
    (SUPPORTED_RERUN_VERSIONS as ReadonlyArray<string>).includes(value)
  )
}

function normalizeTimelines(raw: unknown): Array<RerunTimelineName | string> {
  if (!Array.isArray(raw)) return ['cycle']
  const out: Array<RerunTimelineName | string> = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim().length > 0) {
      out.push(item)
    } else if (isRecord(item)) {
      const name = nonEmptyString(item.name)
      if (name) out.push(name)
    }
  }
  return out.length > 0 ? out : ['cycle']
}

function normalizeEntityMap(raw: unknown): Array<EntityMapEntry> {
  if (Array.isArray(raw)) {
    const out: Array<EntityMapEntry> = []
    for (const item of raw) {
      if (!isRecord(item)) continue
      const entityPath = nonEmptyString(item.entity_path)
      const partId = nonEmptyString(item.part_id)
      if (!entityPath || !partId) continue
      out.push({
        entity_path: entityPath,
        part_id: partId,
        ...(typeof item.subject_id === 'string' ? { subject_id: item.subject_id } : {}),
        ...(typeof item.instance_id === 'string' ? { instance_id: item.instance_id } : {}),
        ...(typeof item.expr_id === 'string' ? { expr_id: item.expr_id } : {}),
        ...(typeof item.source_span === 'string' ? { source_span: item.source_span } : {}),
        ...(typeof item.graph_port === 'string' ? { graph_port: item.graph_port } : {}),
        ...(typeof item.display_name === 'string' ? { display_name: item.display_name } : {}),
      })
    }
    return out
  }
  if (isRecord(raw)) {
    const out: Array<EntityMapEntry> = []
    for (const [entityPath, entry] of Object.entries(raw)) {
      if (!isRecord(entry)) continue
      const partId = nonEmptyString(entry.part_id)
      if (!partId) continue
      out.push({
        entity_path: entityPath,
        part_id: partId,
        ...(typeof entry.subject_id === 'string' ? { subject_id: entry.subject_id } : {}),
        ...(typeof entry.instance_id === 'string' ? { instance_id: entry.instance_id } : {}),
        ...(typeof entry.expr_id === 'string' ? { expr_id: entry.expr_id } : {}),
        ...(typeof entry.source_span === 'string' ? { source_span: entry.source_span } : {}),
        ...(typeof entry.graph_port === 'string' ? { graph_port: entry.graph_port } : {}),
        ...(typeof entry.display_name === 'string' ? { display_name: entry.display_name } : {}),
      })
    }
    return out
  }
  return []
}

function inferBranchFromEntities(entityMap: ReadonlyArray<EntityMapEntry>): string | undefined {
  for (const entry of entityMap) {
    const match = /^\/branches\/([^/]+)\//.exec(entry.entity_path)
    if (match?.[1]) return match[1]
  }
  return undefined
}

/** Validate and normalize a `theorem.rerun.envelope/1` segmented recording manifest (flat or Rust wrapped wire shape). */
export function validateRerunEnvelope(raw: unknown): RerunEnvelopeV1 {
  if (!isRecord(raw)) {
    throw new Error('Invalid Rerun envelope: expected JSON object')
  }
  const wrapped = isRecord(raw.envelope)
  const candidate = wrapped ? (raw.envelope as Record<string, unknown>) : raw

  if (candidate.schema !== RERUN_ENVELOPE_SCHEMA) {
    throw new Error(
      `Unsupported Rerun envelope schema "${String(candidate.schema)}"; expected "${RERUN_ENVELOPE_SCHEMA}".`,
    )
  }

  const pins = isRecord(candidate.pins) ? candidate.pins : undefined
  const writerVersion =
    nonEmptyString(candidate.writer_version) ?? nonEmptyString(pins?.rerun_writer)
  if (!isSupportedRerunVersion(writerVersion)) {
    throw new Error(
      `Unsupported Rerun writer version "${String(writerVersion)}".`,
    )
  }
  const readerVersion =
    nonEmptyString(candidate.reader_version) ?? nonEmptyString(pins?.rerun_reader_min)
  if (!isSupportedRerunVersion(readerVersion)) {
    throw new Error(
      `Unsupported Rerun reader version "${String(readerVersion)}".`,
    )
  }

  const entityMap = normalizeEntityMap(candidate.entity_map)
  const recordingId =
    nonEmptyString(candidate.recording_id) ??
    nonEmptyString(candidate.recordingId) ??
    nonEmptyString(raw.recordingId) ??
    nonEmptyString(raw.recording_id)
  const explicitBranchId =
    nonEmptyString(candidate.branch_id) ??
    nonEmptyString(candidate.branchId) ??
    nonEmptyString(raw.branch_id) ??
    nonEmptyString(raw.branchId)
  const branchId =
    explicitBranchId ??
    (wrapped || pins ? (inferBranchFromEntities(entityMap) ?? 'main') : undefined)

  if (!recordingId || !branchId) {
    throw new Error('Rerun envelope requires recording_id and branch_id')
  }

  const rawLimit = candidate.max_segment_bytes ?? candidate.segment_byte_limit
  const maxSegmentBytes =
    rawLimit !== undefined
      ? parseNonNegativeInt(rawLimit, 'max_segment_bytes')
      : MAX_RERUN_SEGMENT_BYTES
  if (maxSegmentBytes > MAX_RERUN_SEGMENT_BYTES) {
    throw new Error(
      `Envelope declares max segment limit ${maxSegmentBytes} bytes, exceeding the ${MAX_RERUN_SEGMENT_BYTES}-byte (4 MiB) segment bound.`,
    )
  }

  const rawSegments = Array.isArray(candidate.segments) ? candidate.segments : []
  const declaredSegmentIds = new Set<string>()
  for (const item of rawSegments) {
    if (isRecord(item)) {
      const id = nonEmptyString(item.segment_id)
      if (id) declaredSegmentIds.add(id)
    }
  }

  const segments: Array<RerunSegmentEntry> = []
  const uniqueByteLengths = new Map<string, number>()

  if (isRecord(candidate.prelude_segment)) {
    const prelude = candidate.prelude_segment
    const segId = nonEmptyString(prelude.segment_id)
    if (segId) {
      const rawBytes = prelude.byte_length ?? prelude.bytes
      const byteLength =
        rawBytes !== undefined
          ? parseNonNegativeInt(rawBytes, `prelude_segment.${segId}.bytes`)
          : 0
      if (byteLength > MAX_RERUN_SEGMENT_BYTES) {
        throw new Error(
          `Segment "${segId}" declares ${byteLength} bytes, exceeding the ${MAX_RERUN_SEGMENT_BYTES}-byte (4 MiB) segment bound.`,
        )
      }
      uniqueByteLengths.set(segId, byteLength)
      if (!declaredSegmentIds.has(segId)) {
        segments.push({
          segment_id: segId,
          timeline: 'prelude',
          start: 0,
          end: 0,
          byte_length: byteLength,
          ...(typeof prelude.digest === 'string' ? { digest: prelude.digest } : {}),
        })
      }
    }
  }

  for (const item of rawSegments) {
    if (!isRecord(item)) continue
    const segId = nonEmptyString(item.segment_id)
    if (!segId) continue
    const rawBytes = item.byte_length ?? item.bytes
    const byteLength =
      rawBytes !== undefined
        ? parseNonNegativeInt(rawBytes, `segment.${segId}.bytes`)
        : 0
    if (byteLength > MAX_RERUN_SEGMENT_BYTES) {
      throw new Error(
        `Segment "${segId}" declares ${byteLength} bytes, exceeding the ${MAX_RERUN_SEGMENT_BYTES}-byte (4 MiB) segment bound.`,
      )
    }
    uniqueByteLengths.set(segId, byteLength)
    const digest = typeof item.digest === 'string' ? item.digest : undefined

    if (isRecord(item.timeline_bounds)) {
      const boundEntries = Object.entries(item.timeline_bounds)
      if (boundEntries.length === 0) {
        segments.push({
          segment_id: segId,
          timeline: nonEmptyString(item.timeline) ?? 'cycle',
          start: 0,
          end: 0,
          byte_length: byteLength,
          ...(digest ? { digest } : {}),
        })
      } else {
        for (const [timelineName, rawBounds] of boundEntries) {
          let rawMin: unknown
          let rawMax: unknown
          if (Array.isArray(rawBounds) && rawBounds.length >= 2) {
            rawMin = rawBounds[0]
            rawMax = rawBounds[1]
          } else if (isRecord(rawBounds)) {
            rawMin = rawBounds.min
            rawMax = rawBounds.max
          } else {
            continue
          }
          const start = parseSignedInt(rawMin, `segment.${segId}.${timelineName}.min`)
          const end = parseSignedInt(rawMax, `segment.${segId}.${timelineName}.max`)
          segments.push({
            segment_id: segId,
            timeline: timelineName,
            start,
            end,
            byte_length: byteLength,
            ...(digest ? { digest } : {}),
          })
        }
      }
    } else {
      const timeline = nonEmptyString(item.timeline) ?? 'cycle'
      const start =
        item.start !== undefined
          ? parseSignedInt(item.start, `segment.${segId}.start`)
          : 0
      const end =
        item.end !== undefined
          ? parseSignedInt(item.end, `segment.${segId}.end`)
          : start
      segments.push({
        segment_id: segId,
        timeline,
        start,
        end,
        byte_length: byteLength,
        ...(digest ? { digest } : {}),
      })
    }
  }

  let summedBytes = 0
  for (const len of uniqueByteLengths.values()) summedBytes += len
  const totalBytes =
    candidate.total_bytes !== undefined
      ? parseNonNegativeInt(candidate.total_bytes, 'total_bytes')
      : summedBytes
  const contentDigest =
    typeof candidate.content_digest === 'string'
      ? candidate.content_digest
      : typeof raw.expectedHash === 'string'
        ? raw.expectedHash
        : ''

  return {
    schema: RERUN_ENVELOPE_SCHEMA,
    recording_id: recordingId,
    branch_id: branchId,
    writer_version: writerVersion,
    reader_version: readerVersion,
    content_digest: contentDigest,
    total_bytes: totalBytes,
    max_segment_bytes: maxSegmentBytes,
    timelines: normalizeTimelines(candidate.timelines),
    entity_map: entityMap,
    segments,
  }
}

/**
 * Bounded segmented recording seek loader (`.../recordings/:id/manifest` + `.../segments/:segId`).
 * Supports recordings well over the 32 MiB single-response ceiling by streaming only <= 4 MiB segments.
 */
export class SegmentedRecordingLoader {
  private manifestCache?: RerunEnvelopeV1
  private segmentCache = new Map<string, Uint8Array>()
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch

  constructor(options: {
    /** Base path ending in `/recordings/:id` (e.g. `/api/spaces/v1/simulations/sim/1/recordings/rec-1`). */
    recordingBaseUrl: string
    fetchImpl?: typeof fetch
  }) {
    this.baseUrl = options.recordingBaseUrl.replace(/\/+$/, '')
    const rawFetch = options.fetchImpl
    // Always bind to globalThis so native browser window.fetch never throws Illegal invocation.
    this.fetchImpl = rawFetch
      ? ((input, init) => rawFetch.call(globalThis, input, init)) as typeof fetch
      : ((input, init) => globalThis.fetch(input, init)) as typeof fetch
  }

  async loadManifest(): Promise<RerunEnvelopeV1> {
    if (this.manifestCache) return this.manifestCache
    const res = await this.fetchImpl(`${this.baseUrl}/manifest`)
    if (!res.ok) {
      throw new Error(`Failed to fetch recording manifest (${res.status})`)
    }
    const parsed = validateRerunEnvelope(await res.json())
    this.manifestCache = parsed
    return parsed
  }

  /** Fetch one bounded segment by ID, enforcing the <= 4 MiB byte ceiling. */
  async loadSegment(segmentId: string): Promise<Uint8Array> {
    const cached = this.segmentCache.get(segmentId)
    if (cached) return cached
    const manifest = await this.loadManifest()
    const entry = manifest.segments.find((s) => s.segment_id === segmentId)
    if (!entry) {
      throw new Error(`Unknown recording segment "${segmentId}"`)
    }
    if (entry.byte_length > MAX_RERUN_SEGMENT_BYTES) {
      throw new Error(
        `Segment "${segmentId}" exceeds ${MAX_RERUN_SEGMENT_BYTES} bytes`,
      )
    }
    const res = await this.fetchImpl(
      `${this.baseUrl}/segments/${encodeURIComponent(segmentId)}`,
    )
    if (!res.ok) {
      throw new Error(`Failed to fetch segment "${segmentId}" (${res.status})`)
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength > MAX_RERUN_SEGMENT_BYTES) {
      throw new Error(
        `Segment "${segmentId}" returned ${bytes.byteLength} bytes, exceeding the 4 MiB ceiling.`,
      )
    }
    this.segmentCache.set(segmentId, bytes)
    return bytes
  }

  /** Seek to a specific `(timeline, value)` and load only the matching bounded segment(s). */
  async seek(
    timeline: RerunTimelineName | string,
    value: number,
  ): Promise<Array<{ segment: RerunSegmentEntry; bytes: Uint8Array }>> {
    const manifest = await this.loadManifest()
    const matching = manifest.segments.filter(
      (seg) =>
        seg.timeline === timeline && value >= seg.start && value <= seg.end,
    )
    const loaded: Array<{ segment: RerunSegmentEntry; bytes: Uint8Array }> = []
    const seen = new Set<string>()
    for (const segment of matching) {
      if (seen.has(segment.segment_id)) continue
      seen.add(segment.segment_id)
      const bytes = await this.loadSegment(segment.segment_id)
      loaded.push({ segment, bytes })
    }
    return loaded
  }
}

/** Resolve an `entity_map` entry by entity path, part ID, expression ID, source span, or graph port. */
export function resolveEntityMap(
  entityMap: ReadonlyArray<EntityMapEntry>,
  query: {
    entityPath?: string
    partId?: string
    exprId?: string
    sourceSpan?: string
    graphPort?: string
  },
): EntityMapEntry | undefined {
  return entityMap.find(
    (entry) =>
      (query.entityPath && entry.entity_path === query.entityPath) ||
      (query.partId && entry.part_id === query.partId) ||
      (query.exprId && entry.expr_id === query.exprId) ||
      (query.sourceSpan && entry.source_span === query.sourceSpan) ||
      (query.graphPort && entry.graph_port === query.graphPort),
  )
}

/**
 * Loop-guarded bidirectional selection & time sync bus across
 * `rerun`, `graph`, `scene`, and `inquiry` surfaces (Spec §8 #3, AT-10).
 * Rejects duplicate `(origin, seq)` replays, re-entrant echo storms, and cross-branch leaks.
 */
export class SpatialSelectionBus {
  private listeners = new Set<{
    origin: SyncOrigin
    branchId: string
    handler: (event: SpatialSyncEvent) => void
  }>()
  private seenSeqs = new Set<string>()
  private lastStateByBranch = new Map<string, string>()
  private activeDispatch = false
  private entityMap: ReadonlyArray<EntityMapEntry>

  constructor(entityMap: ReadonlyArray<EntityMapEntry> = []) {
    this.entityMap = entityMap
  }

  setEntityMap(entityMap: ReadonlyArray<EntityMapEntry>) {
    this.entityMap = entityMap
  }

  subscribe(
    origin: SyncOrigin,
    branchId: string,
    handler: (event: SpatialSyncEvent) => void,
  ): () => void {
    const sub = { origin, branchId, handler }
    this.listeners.add(sub)
    return () => {
      this.listeners.delete(sub)
    }
  }

  /** Publish a sync event; returns false if dropped by loop-guard or duplicate sequence. */
  emit(event: SpatialSyncEvent): boolean {
    const seqKey = `${event.branchId}:${event.origin}:${event.seq}`
    if (this.seenSeqs.has(seqKey)) return false

    const resolved =
      event.resolved ??
      (event.entityPath
        ? resolveEntityMap(this.entityMap, { entityPath: event.entityPath })
        : undefined)

    const enriched: SpatialSyncEvent = {
      ...event,
      ...(resolved ? { resolved } : {}),
    }

    const fingerprint = JSON.stringify({
      branchId: enriched.branchId,
      time: enriched.time ?? null,
      entityPath: enriched.entityPath ?? null,
      partId: enriched.resolved?.part_id ?? null,
    })

    // Prevent echo feedback loops during active dispatch or identical-state re-broadcast.
    if (
      this.activeDispatch &&
      this.lastStateByBranch.get(enriched.branchId) === fingerprint
    ) {
      return false
    }

    this.seenSeqs.add(seqKey)
    if (this.seenSeqs.size > 512) {
      const oldest = this.seenSeqs.values().next().value
      if (oldest) this.seenSeqs.delete(oldest)
    }
    this.lastStateByBranch.set(enriched.branchId, fingerprint)

    this.activeDispatch = true
    try {
      for (const listener of this.listeners) {
        // Never echo back to the originating surface, and never bleed across branches!
        if (listener.origin === enriched.origin) continue
        if (listener.branchId !== enriched.branchId) continue
        listener.handler(enriched)
      }
    } finally {
      this.activeDispatch = false
    }
    return true
  }
}

export interface TimelineOptions {
  /** Height in CSS pixels. Default 300. */
  height?: number
  /** Default: the App's own colour scheme. */
  theme?: 'light' | 'dark'
  /** Branch identity for loop-free selection & branch-isolated playback. */
  branchId?: string
  /** Optional preferred local Rerun version ('0.35.0' or '0.47.0'). */
  rerunVersion?: SupportedRerunVersion
  /** Optional local simulation-assets endpoint override (never external CDN). */
  assetsEndpoint?: string
  /** Optional fetch implementation override (for offline tests). */
  fetchImpl?: typeof fetch
  /** Optional host capability probe override (for deterministic fallback testing). */
  hostProbeEnv?: HostProbeEnvironment
  /** Optional bidirectional sync bus shared across rerun / graph / scene / inquiry. */
  syncBus?: SpatialSelectionBus
  /** Optional entity_map resolving entity paths to part_id, expr_id, source_span, graph_port. */
  entityMap?: ReadonlyArray<EntityMapEntry>
  /** Optional calibrated stills & residual summary displayed in Spec §8 #5 fallback mode. */
  stills?: ReadonlyArray<CalibratedStill>
  residual?: DepthResidualSummary
  /** Optional retry callback invoked when clicking Retry replay in fallback mode. */
  onRetry?: () => void | Promise<void>
  /**
   * The plots beside each cycle's cause, each a list of values in the words a
   * wire or a cause uses: `'alu.carry'`, `'b.value'` (a port, or else a state
   * key). Default: one plot per top-level part.
   */
  plots?: Array<{ title: string; values: Array<string> }>
  /**
   * Rerun's own panels around the timeline and plots. Default: the selection
   * and blueprint panels hidden, and the time panel collapsed to one row of
   * playback controls, the time slider and the time.
   */
  panels?: Partial<
    Record<
      'top' | 'blueprint' | 'selection' | 'time',
      'hidden' | 'collapsed' | 'expanded'
    >
  >
}

export interface Timeline {
  /** Rerun's own viewer when WebGL2/WebGPU is supported; undefined in Spec §8 #5 fallback mode. */
  viewer?: WebViewer
  /** Whether interactive Rerun WASM or the Spec §8 #5 trace fallback is active. */
  mode: 'rerun' | 'fallback'
  /** Probed host graphics capabilities. */
  capabilities: SpatialHostCapabilities
  /** The recording the viewer shows now. */
  recordingId: () => string
  /** Resolves once the viewer or fallback has loaded, or rejects with why it did not. */
  ready: Promise<void>
  dispose: () => void
}

/** One plot as `theorem.trace.recording` takes it. */
interface TracePlot {
  title: string
  ports: Array<{ part: string; port: string }>
}

type Recording = (trace: {
  recordingId: string
  frames: Array<TraceFrame>
  layout?: { plots?: Array<TracePlot> }
}) => Promise<Uint8Array>

const TIMELINE = 'cycle'
/** The width Rerun's time panel needs to keep its controls on the one row it has room for. */
const VIEWER_MIN_WIDTH = 640

/** `alu.carry` as the recorded value it names: a port of `alu`, or else a key of its state. */
export function plotted(
  value: string,
  frame: TraceFrame | undefined,
): { part: string; port: string } {
  const dot = value.indexOf('.')
  const part = dot < 0 ? value : value.slice(0, dot)
  const port = dot < 0 ? '' : value.slice(dot + 1)
  const state = `${part}/state`
  return frame &&
    !(port in (frame.values[part] ?? {})) &&
    port in (frame.values[state] ?? {})
    ? { part: state, port }
    : { part, port }
}

/**
 * Rerun's viewer under a spatial model: loads local verified WASM assets under
 * `/api/spaces/v1/simulation-assets` (zero external CDN requests), runs a deterministic
 * WebGL2/WebGPU host capability probe first, and falls back to the Spec §8 #5 scoped trace
 * table + calibrated stills + residual summary + source-span selection when unsupported.
 */
export function mountTimeline(
  element: HTMLElement,
  model: SpatialModel,
  options: TimelineOptions = {},
): Timeline {
  const host = document.createElement('div')
  host.className = 'theorem-timeline'
  host.style.cssText = `position:relative;width:100%;height:${options.height ?? 300}px;overflow:hidden`
  element.append(host)

  const branchId = options.branchId ?? 'main'
  const capabilities = probeSpatialHostCapabilities(options.hostProbeEnv)
  const shown = () => model.trace.viewing() ?? model.trace.cycle()
  let seqCounter = 0
  const nextSeq = () => `rerun-${++seqCounter}`

  // Spec §8 #5 / AT-14: When neither WebGL2 nor WebGPU is available (e.g., Platinum Servo
  // http(s):// tabs), skip booting @rerun-io/web-viewer without crashing and render the
  // scoped trace table + calibrated stills + residual summary + source-span selection.
  if (!capabilities.rerunSupported) {
    let disposed = false
    const renderFallbackProps = () => ({
      capabilities,
      frames: model.trace.frames(model.trace.first()),
      selectedCycle: shown(),
      entityMap: options.entityMap,
      stills: options.stills,
      residual: options.residual,
      onRetry: options.onRetry,
      onSelect: ({
        cycle,
        entityPath,
        resolved,
      }: {
        cycle: number
        entityPath?: string
        resolved?: EntityMapEntry
      }) => {
        if (disposed) return
        if (cycle !== shown()) model.trace.scrub(cycle)
        options.syncBus?.emit({
          origin: 'rerun',
          seq: nextSeq(),
          branchId,
          time: { timeline: TIMELINE, value: cycle },
          entityPath,
          resolved,
        })
      },
    })

    const fallback = mountTraceFallback(host, renderFallbackProps())
    const unsubTrace = model.trace.subscribe(() => {
      if (!disposed) fallback.update(renderFallbackProps())
    })
    const unsubBus = options.syncBus?.subscribe('rerun', branchId, (event) => {
      if (disposed) return
      if (event.time && event.time.timeline === TIMELINE) {
        const cycle = Math.round(event.time.value)
        if (cycle !== shown()) model.trace.scrub(cycle)
      }
      fallback.update(renderFallbackProps())
    })

    return {
      mode: 'fallback',
      capabilities,
      recordingId: () => model.trace.recordingId(),
      ready: Promise.resolve(),
      dispose: () => {
        disposed = true
        unsubTrace()
        unsubBus?.()
        fallback.dispose()
        host.remove()
      },
    }
  }

  const scroller = document.createElement('div')
  scroller.style.cssText =
    'width:100%;height:100%;overflow-x:auto;overflow-y:hidden'
  const stage = document.createElement('div')
  stage.style.cssText = `width:100%;min-width:${VIEWER_MIN_WIDTH}px;height:100%`
  scroller.append(stage)
  host.append(scroller)

  const recording = (
    window as unknown as { theorem?: { trace?: { recording?: Recording } } }
  ).theorem?.trace?.recording
  const viewer = new WebViewer()
  let channel: LogChannel | undefined
  let activeMode: 'rerun' | 'fallback' = 'rerun'
  let activeFallback: { dispose: () => void } | undefined
  const lifecycle = { disposed: false }
  let sent = { recordingId: '', upTo: -1 }
  let sending = false
  let again = false
  let opening = false

  const follow = () => {
    if (!sent.recordingId || lifecycle.disposed) return
    viewer.set_playing(sent.recordingId, false)
    viewer.set_current_time(sent.recordingId, TIMELINE, shown())
  }

  async function send() {
    if (!channel || !recording) return
    const recordingId = model.trace.recordingId()
    const fresh = recordingId !== sent.recordingId
    const frames = model.trace.frames(
      fresh ? model.trace.first() : sent.upTo + 1,
    )
    if (frames.length) {
      const layout = fresh
        ? {
            plots: options.plots?.map((plot) => ({
              title: plot.title,
              ports: plot.values.map((value) => plotted(value, frames[0])),
            })),
          }
        : undefined
      const bytes = await recording({ recordingId, frames, layout })
      if (lifecycle.disposed) return
      channel.send_rrd(bytes)
      sent = { recordingId, upTo: frames.at(-1)!.cycle }
      if (fresh) {
        opening = true
        viewer.set_active_recording_id(recordingId)
        viewer.set_active_timeline(recordingId, TIMELINE)
      }
    }
    follow()
  }

  function schedule() {
    if (sending) {
      again = true
      return
    }
    sending = true
    send()
      .catch((error: unknown) =>
        fail(`The model's recording was not written: ${String(error)}`),
      )
      .finally(() => {
        sending = false
        if (again && !lifecycle.disposed) {
          again = false
          schedule()
        }
      })
  }

  function fail(message: string) {
    if (lifecycle.disposed) return
    activeMode = 'fallback'
    activeFallback?.dispose()
    activeFallback = mountTraceFallback(host, {
      capabilities,
      frames: model.trace.frames(model.trace.first()),
      selectedCycle: shown(),
      entityMap: options.entityMap,
      stills: options.stills,
      residual: options.residual,
      errorMessage: message,
      onRetry: async () => {
        if (options.onRetry) {
          await options.onRetry()
          return
        }
        await bootViewer().catch((retryError: unknown) => {
          if (lifecycle.disposed) return
          fail(
            `Local Rerun viewer did not load from ${LOCAL_SIMULATION_ASSETS_PATH}: ${String(retryError)}.`,
          )
        })
      },
      onSelect: ({ cycle, entityPath, resolved }) => {
        if (lifecycle.disposed) return
        if (cycle !== shown()) model.trace.scrub(cycle)
        options.syncBus?.emit({
          origin: 'rerun',
          seq: nextSeq(),
          branchId,
          time: { timeline: TIMELINE, value: cycle },
          entityPath,
          resolved,
        })
      },
    })
    console.warn(message)
  }

  const unsubscribe = model.trace.subscribe(schedule)
  const unsubBus = options.syncBus?.subscribe('rerun', branchId, (event) => {
    if (lifecycle.disposed || !sent.recordingId) return
    if (event.time && event.time.timeline === TIMELINE) {
      const cycle = Math.round(event.time.value)
      if (cycle !== shown()) {
        model.trace.scrub(cycle)
        viewer.set_current_time(sent.recordingId, TIMELINE, cycle)
      }
    }
  })

  const offTime = viewer.on('time_update', (event) => {
    if (event.recording_id !== sent.recordingId) return
    const cycle = Math.round(event.time)
    if (opening) {
      opening = false
      if (cycle !== shown()) follow()
      return
    }
    if (cycle !== shown()) {
      model.trace.scrub(cycle)
      options.syncBus?.emit({
        origin: 'rerun',
        seq: nextSeq(),
        branchId,
        time: { timeline: TIMELINE, value: cycle },
      })
    }
  })

  const dark = getComputedStyle(document.documentElement).colorScheme.includes(
    'dark',
  )
  const bootViewer = async () => {
    if (!recording)
      throw new Error(
        'This App is shown where no Theorem backend writes recordings.',
      )
    const assets = await resolveLocalSimulationAssets({
      endpoint: options.assetsEndpoint,
      preferredVersion: options.rerunVersion,
      fetchImpl: options.fetchImpl,
    })
    const start: Record<string, unknown> = {
      base_url: assets.baseUrl,
      hide_welcome_screen: true,
      allow_fullscreen: false,
      enable_history: false,
      width: '100%',
      height: '100%',
      theme: options.theme ?? (dark ? 'dark' : 'light'),
    }
    host.replaceChildren(scroller)
    await viewer.start(null, stage, start)
    if (lifecycle.disposed) return
    for (const [panel, state] of Object.entries({
      blueprint: 'hidden',
      selection: 'hidden',
      time: 'collapsed',
      ...options.panels,
    })) {
      viewer.override_panel_state(panel as 'top', state as 'hidden')
    }
    channel = viewer.open_channel('theorem-model')
    activeMode = 'rerun'
    activeFallback?.dispose()
    activeFallback = undefined
    schedule()
  }
  const ready = bootViewer().catch((error: unknown) => {
    if (lifecycle.disposed) return
    fail(
      `Local Rerun viewer did not load from ${LOCAL_SIMULATION_ASSETS_PATH}: ${String(error)}.`,
    )
  })

  return {
    viewer,
    get mode() {
      return activeMode
    },
    capabilities,
    recordingId: () => sent.recordingId,
    ready,
    dispose: () => {
      lifecycle.disposed = true
      unsubscribe()
      unsubBus?.()
      offTime()
      channel?.close()
      activeFallback?.dispose()
      viewer.stop()
      host.remove()
    },
  }
}
