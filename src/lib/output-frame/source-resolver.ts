// SOURCING: resolves canonical Theorem source bindings directly through existing
// owners (AppDocument, ArtifactStore, WorkspaceClient) with SHA-256 verification
// via src/lib/blocks/artifact-runtime/digest.ts, explicit source-ref reauthorization,
// bounded scope-keyed caching, monotonic generation race guards, and strict
// read-only semantics for pinned views. Does NOT create a parallel source catalog
// or document store.
import { digestBytes } from '@/lib/blocks/artifact-runtime/digest'
import { resultIdHolds } from '@/lib/blocks/artifact-runtime/context'
import type { ResultRef } from '@/lib/blocks/artifact-runtime/context'
import type {
  ArtifactSourceRef,
  Digest,
} from '@/lib/blocks/artifact-runtime/types'
import { appDocumentFor } from '@/lib/theorem/apps'
import type { AppDocument } from '@/lib/theorem/apps'
import {
  ArtifactRefused,
  artifactStore,
  bytesOf,
} from '@/lib/theorem/artifact-store'
import type { ArtifactStore } from '@/lib/theorem/artifact-store'
import type { WorkspaceClient } from '@/lib/workspace/types'
import {
  bindingModeOf,
  canonicalSourceId,
  diffOutputPlan,
  planOutputView,
} from './spec'
import type {
  CompiledOutputView,
  OutputPlanDiff,
  OutputRenderPlan,
  ResolvedAssetIdentity,
  TheoremSourceBinding,
} from './spec'

/** Per-asset hard byte cap (5 MiB, matches @nteract/output-frame). */
export const MAX_OUTPUT_ASSET_BYTES = 5 * 1024 * 1024
/** Total view byte cap (32 MiB, matches @nteract/output-frame). */
export const MAX_OUTPUT_TOTAL_BYTES = 32 * 1024 * 1024

export type OutputSourceErrorCode =
  | 'missing'
  | 'unauthorized'
  | 'wrong_scope'
  | 'tampered'
  | 'oversized'
  | 'media_mismatch'
  | 'pin_mismatch'
  | 'code_drift_refused'
  | 'aborted'
  | 'owner_unavailable'

export class OutputSourceError extends Error {
  constructor(
    readonly code: OutputSourceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'OutputSourceError'
  }
}

export interface ResolvedSourceAsset {
  bytes: Uint8Array
  digest: Digest
  mediaType: string
  revision: string
  canonicalId: string
  sourceRef?: ArtifactSourceRef
  resultRef?: ResultRef
  runId?: string
}

export interface OutputSourceCache {
  get: (key: string) => ResolvedSourceAsset | undefined
  set: (key: string, entry: ResolvedSourceAsset) => void
  deleteByPrefix: (prefix: string) => void
  clear: () => void
  readonly size: number
  readonly totalBytes: number
}

/**
 * Bounded LRU cache keyed strictly by `(scopeKey, canonicalId, revision, digest)`.
 * Never shares entries across scopes and bounds both entry count and retained bytes.
 */
export function createOutputSourceCache(
  options: { maxEntries?: number; maxBytes?: number } = {},
): OutputSourceCache {
  const maxEntries = options.maxEntries ?? 64
  const maxBytes = options.maxBytes ?? MAX_OUTPUT_TOTAL_BYTES
  const map = new Map<string, ResolvedSourceAsset>()
  let totalBytes = 0

  const evictOldest = () => {
    const oldestKey = map.keys().next().value
    if (oldestKey === undefined) return false
    const existing = map.get(oldestKey)
    map.delete(oldestKey)
    if (existing) totalBytes -= existing.bytes.byteLength
    return true
  }

  return {
    get(key) {
      const hit = map.get(key)
      if (!hit) return undefined
      map.delete(key)
      map.set(key, hit)
      return {
        ...hit,
        bytes: new Uint8Array(hit.bytes),
      }
    },
    set(key, entry) {
      if (entry.bytes.byteLength > maxBytes) return
      const existing = map.get(key)
      if (existing) {
        totalBytes -= existing.bytes.byteLength
        map.delete(key)
      }
      while (
        (map.size >= maxEntries ||
          totalBytes + entry.bytes.byteLength > maxBytes) &&
        evictOldest()
      ) {
        // Evict LRU entries until both entry count and byte budget hold.
      }
      const copy: ResolvedSourceAsset = {
        ...entry,
        bytes: new Uint8Array(entry.bytes),
      }
      map.set(key, copy)
      totalBytes += copy.bytes.byteLength
    },
    deleteByPrefix(prefix) {
      for (const [key, value] of map.entries()) {
        if (key.startsWith(prefix)) {
          totalBytes -= value.bytes.byteLength
          map.delete(key)
        }
      }
    },
    clear() {
      map.clear()
      totalBytes = 0
    },
    get size() {
      return map.size
    },
    get totalBytes() {
      return totalBytes
    },
  }
}

export interface TheoremSourceOwners {
  /** Tenant / workspace / session boundary isolating cache entries and grants. */
  scopeKey: string
  workspace?: WorkspaceClient
  documents?: (documentId: string) => AppDocument
  artifacts?: ArtifactStore
  cache?: OutputSourceCache
  maxAssetBytes?: number
  maxTotalBytes?: number
  /**
   * Explicit source-ref authorization hook. Re-evaluated on every initial load
   * AND live refresh (even on cache hits) so revoked grants immediately hide
   * the source rather than serving stale cached bytes.
   */
  authorize?: (
    binding: TheoremSourceBinding,
    scopeKey: string,
  ) => boolean | Promise<boolean>
}

const textEncoder = new TextEncoder()

function normalizeMedia(media: string): string {
  return (media.split(';')[0] ?? media).trim().toLowerCase()
}

function inferWorkspaceMediaType(filePath: string): string {
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'text/javascript'
  if (lower.endsWith('.css')) return 'text/css'
  if (lower.endsWith('.json')) return 'application/json'
  if (lower.endsWith('.csv')) return 'text/csv'
  if (lower.endsWith('.parquet')) return 'application/vnd.apache.parquet'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain'
  return 'application/octet-stream'
}

function assertNotAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new OutputSourceError('aborted', 'Source load was cancelled.')
  }
}

function assertSizeBound(bytes: Uint8Array, limit: number, label: string) {
  if (bytes.byteLength > limit) {
    throw new OutputSourceError(
      'oversized',
      `${label} (${bytes.byteLength} bytes) exceeds the ${limit} byte limit.`,
    )
  }
}

function assertExpectedMedia(
  actual: string,
  expected: string | undefined,
  label: string,
) {
  if (!expected) return
  if (normalizeMedia(actual) !== normalizeMedia(expected)) {
    throw new OutputSourceError(
      'media_mismatch',
      `${label} has media type "${actual}", expected "${expected}".`,
    )
  }
}

function pinnedCacheKey(
  scopeKey: string,
  binding: TheoremSourceBinding,
): string | null {
  const id = canonicalSourceId(binding)
  switch (binding.kind) {
    case 'inline':
      return `${scopeKey}|${id}|${binding.digest}`
    case 'blob':
      return `${scopeKey}|${id}|${binding.digest}`
    case 'result':
      return `${scopeKey}|${id}|${binding.resultId}`
    case 'workspace-file':
      return binding.mode === 'pin' && binding.hash
        ? `${scopeKey}|${id}|sha256:${binding.hash}`
        : null
    case 'document':
      return binding.mode === 'pin'
        ? `${scopeKey}|${id}|${binding.position ?? ''}|${binding.contentDigest ?? ''}`
        : null
    case 'source-head':
      return binding.mode === 'pin'
        ? `${scopeKey}|${id}|${binding.revision ?? ''}|${binding.contentDigest ?? ''}`
        : null
  }
}

/**
 * Resolves a single canonical Theorem source binding through its real owner,
 * verifies SHA-256 digest, media type, scope, authorization, and byte cap.
 */
export async function resolveSourceBinding(
  binding: TheoremSourceBinding,
  owners: TheoremSourceOwners,
  options: { signal?: AbortSignal; expectedMediaType?: string } = {},
): Promise<ResolvedSourceAsset> {
  assertNotAborted(options.signal)
  const maxAssetBytes = owners.maxAssetBytes ?? MAX_OUTPUT_ASSET_BYTES
  const canonicalId = canonicalSourceId(binding)
  const expectedMedia = options.expectedMediaType ?? binding.mediaType

  // Always re-authorize BEFORE checking cache or touching owners.
  if (owners.authorize) {
    const allowed = await owners.authorize(binding, owners.scopeKey)
    assertNotAborted(options.signal)
    if (!allowed) {
      throw new OutputSourceError(
        'unauthorized',
        `Access to ${canonicalId} was denied in scope ${owners.scopeKey}.`,
      )
    }
  }

  const cacheKey = pinnedCacheKey(owners.scopeKey, binding)
  if (cacheKey && owners.cache) {
    const cached = owners.cache.get(cacheKey)
    if (cached) {
      assertSizeBound(cached.bytes, maxAssetBytes, canonicalId)
      assertExpectedMedia(cached.mediaType, expectedMedia, canonicalId)
      return cached
    }
  }

  let resolved: ResolvedSourceAsset
  switch (binding.kind) {
    case 'inline': {
      const bytes =
        binding.text !== undefined
          ? textEncoder.encode(binding.text)
          : bytesOf(binding.base64 ?? '')
      assertSizeBound(bytes, maxAssetBytes, canonicalId)
      const actualDigest = await digestBytes(bytes)
      assertNotAborted(options.signal)
      if (actualDigest !== binding.digest) {
        throw new OutputSourceError(
          'tampered',
          `Inline source digest mismatch: expected ${binding.digest}, got ${actualDigest}.`,
        )
      }
      assertExpectedMedia(binding.mediaType, expectedMedia, canonicalId)
      resolved = {
        bytes,
        digest: actualDigest,
        mediaType: normalizeMedia(binding.mediaType),
        revision: actualDigest,
        canonicalId,
      }
      break
    }

    case 'workspace-file': {
      const ws = owners.workspace
      if (!ws) {
        throw new OutputSourceError(
          'owner_unavailable',
          `Workspace owner is unavailable for ${canonicalId}.`,
        )
      }
      if (ws.workspace.id !== binding.workspaceId) {
        throw new OutputSourceError(
          'wrong_scope',
          `Source ${canonicalId} belongs to workspace ${binding.workspaceId}, not active workspace ${ws.workspace.id}.`,
        )
      }
      let content: { bytes: Uint8Array; hash: string }
      try {
        content = await ws.read(binding.path)
      } catch (error) {
        throw new OutputSourceError(
          'missing',
          `Workspace source "${binding.path}" is missing or unreadable.`,
          { cause: error },
        )
      }
      assertNotAborted(options.signal)
      assertSizeBound(content.bytes, maxAssetBytes, canonicalId)
      const actualDigest = await digestBytes(content.bytes)
      assertNotAborted(options.signal)
      const actualHex = actualDigest.slice('sha256:'.length)
      if (content.hash && content.hash !== actualHex) {
        throw new OutputSourceError(
          'tampered',
          `Workspace file "${binding.path}" failed SHA-256 verification (reported ${content.hash}, actual ${actualHex}).`,
        )
      }
      if (binding.mode === 'pin' && binding.hash && actualHex !== binding.hash) {
        throw new OutputSourceError(
          'pin_mismatch',
          `Pinned workspace file "${binding.path}" changed from ${binding.hash.slice(0, 12)} to ${actualHex.slice(0, 12)}.`,
        )
      }
      const mediaType = binding.mediaType ?? inferWorkspaceMediaType(binding.path)
      assertExpectedMedia(mediaType, expectedMedia, canonicalId)
      resolved = {
        bytes: new Uint8Array(content.bytes),
        digest: actualDigest,
        mediaType: normalizeMedia(mediaType),
        revision: actualHex,
        canonicalId,
      }
      break
    }

    case 'document': {
      const getDoc = owners.documents ?? appDocumentFor
      const doc = getDoc(binding.documentId)
      let snap: Awaited<ReturnType<AppDocument['load']>>
      try {
        snap = await doc.load()
      } catch (error) {
        throw new OutputSourceError(
          'missing',
          `Document "${binding.documentId}" could not be loaded.`,
          { cause: error },
        )
      }
      assertNotAborted(options.signal)
      const positionText = String(snap.revision.position)
      if (binding.mode === 'pin') {
        if (binding.position && positionText !== binding.position) {
          throw new OutputSourceError(
            'pin_mismatch',
            `Pinned document "${binding.documentId}" is at position ${positionText}, expected ${binding.position}.`,
          )
        }
        if (
          binding.contentDigest &&
          snap.revision.contentDigest !== binding.contentDigest
        ) {
          throw new OutputSourceError(
            'pin_mismatch',
            `Pinned document "${binding.documentId}" digest changed.`,
          )
        }
      }
      const bytes = textEncoder.encode(snap.html)
      assertSizeBound(bytes, maxAssetBytes, canonicalId)
      const actualDigest = await digestBytes(bytes)
      assertNotAborted(options.signal)
      const mediaType = binding.mediaType ?? 'application/json'
      assertExpectedMedia(mediaType, expectedMedia, canonicalId)
      resolved = {
        bytes,
        digest: actualDigest,
        mediaType: normalizeMedia(mediaType),
        revision: `${positionText}:${snap.revision.contentDigest}`,
        canonicalId,
        sourceRef: {
          kind: 'document',
          documentId: binding.documentId,
          position: positionText,
          contentDigest: snap.revision.contentDigest,
        },
      }
      break
    }

    case 'result': {
      const store = owners.artifacts ?? artifactStore()
      let ref: ResultRef
      let bytes: Uint8Array
      try {
        ref = await store.result(binding.resultId)
        assertNotAborted(options.signal)
        if (!(await resultIdHolds(ref))) {
          throw new OutputSourceError(
            'tampered',
            `Artifact result ${binding.resultId} failed canonical ID verification.`,
          )
        }
        if (binding.contentDigest && ref.content !== binding.contentDigest) {
          throw new OutputSourceError(
            'pin_mismatch',
            `Artifact result ${binding.resultId} content digest mismatch.`,
          )
        }
        bytes =
          typeof store.blobRaw === 'function'
            ? await store.blobRaw(ref.content, { signal: options.signal })
            : await store.blob(ref.content)
      } catch (error) {
        if (error instanceof OutputSourceError) throw error
        if (error instanceof ArtifactRefused) {
          const code: OutputSourceErrorCode =
            error.status === 401 || error.status === 403
              ? 'unauthorized'
              : error.code === 'artifact_blob_mismatch'
                ? 'tampered'
                : 'missing'
          throw new OutputSourceError(code, error.message, { cause: error })
        }
        throw new OutputSourceError(
          'missing',
          `Artifact result ${binding.resultId} is unavailable.`,
          { cause: error },
        )
      }
      assertNotAborted(options.signal)
      assertSizeBound(bytes, maxAssetBytes, canonicalId)
      const actualDigest = await digestBytes(bytes)
      assertNotAborted(options.signal)
      if (actualDigest !== ref.content) {
        throw new OutputSourceError(
          'tampered',
          `Artifact result ${binding.resultId} bytes did not match SHA-256 ${ref.content}.`,
        )
      }
      assertExpectedMedia(ref.mediaType, expectedMedia, canonicalId)
      resolved = {
        bytes: new Uint8Array(bytes),
        digest: actualDigest,
        mediaType: normalizeMedia(ref.mediaType),
        revision: ref.id,
        canonicalId,
        resultRef: ref,
        runId:
          binding.runId ??
          (ref.provenance.kind === 'computed'
            ? ref.provenance.execution?.runId
            : undefined),
      }
      break
    }

    case 'blob': {
      const store = owners.artifacts ?? artifactStore()
      let bytes: Uint8Array
      try {
        bytes =
          typeof store.blobRaw === 'function'
            ? await store.blobRaw(binding.digest, { signal: options.signal })
            : await store.blob(binding.digest)
      } catch (error) {
        if (error instanceof ArtifactRefused) {
          const code: OutputSourceErrorCode =
            error.status === 401 || error.status === 403
              ? 'unauthorized'
              : error.code === 'artifact_blob_mismatch'
                ? 'tampered'
                : 'missing'
          throw new OutputSourceError(code, error.message, { cause: error })
        }
        throw new OutputSourceError(
          'missing',
          `Artifact blob ${binding.digest} is unavailable.`,
          { cause: error },
        )
      }
      assertNotAborted(options.signal)
      assertSizeBound(bytes, maxAssetBytes, canonicalId)
      const actualDigest = await digestBytes(bytes)
      assertNotAborted(options.signal)
      if (actualDigest !== binding.digest) {
        throw new OutputSourceError(
          'tampered',
          `Artifact blob ${binding.digest} bytes failed SHA-256 verification.`,
        )
      }
      assertExpectedMedia(binding.mediaType, expectedMedia, canonicalId)
      resolved = {
        bytes: new Uint8Array(bytes),
        digest: actualDigest,
        mediaType: normalizeMedia(binding.mediaType),
        revision: binding.digest,
        canonicalId,
      }
      break
    }

    case 'source-head': {
      const store = owners.artifacts ?? artifactStore()
      if (typeof store.sourceHead !== 'function') {
        throw new OutputSourceError(
          'owner_unavailable',
          `Artifact store does not support source-head "${binding.headId}".`,
        )
      }
      let head: Awaited<ReturnType<ArtifactStore['sourceHead']>>
      let bytes: Uint8Array
      let targetDigest: Digest
      let resultRefValue: ResultRef | undefined
      try {
        head = await store.sourceHead(binding.headId, {
          signal: options.signal,
        })
        assertNotAborted(options.signal)
        if (head.retired) {
          throw new OutputSourceError(
            'missing',
            `Source head "${binding.headId}" has been retired.`,
          )
        }
        targetDigest =
          head.target.kind === 'blob'
            ? head.target.digest
            : head.target.contentDigest
        if (binding.mode === 'pin') {
          if (binding.revision && head.revision !== binding.revision) {
            throw new OutputSourceError(
              'pin_mismatch',
              `Pinned source head "${binding.headId}" is at revision ${head.revision}, expected ${binding.revision}.`,
            )
          }
          if (binding.contentDigest && targetDigest !== binding.contentDigest) {
            throw new OutputSourceError(
              'pin_mismatch',
              `Pinned source head "${binding.headId}" digest changed.`,
            )
          }
        }
        if (head.target.kind === 'result') {
          const ref = await store.result(head.target.resultId)
          assertNotAborted(options.signal)
          if (!(await resultIdHolds(ref)) || ref.content !== targetDigest) {
            throw new OutputSourceError(
              'tampered',
              `Source head "${binding.headId}" result failed canonical verification.`,
            )
          }
          resultRefValue = ref
        }
        bytes =
          typeof store.blobRaw === 'function'
            ? await store.blobRaw(targetDigest, { signal: options.signal })
            : await store.blob(targetDigest)
      } catch (error) {
        if (error instanceof OutputSourceError) throw error
        if (error instanceof ArtifactRefused) {
          const code: OutputSourceErrorCode =
            error.status === 401 || error.status === 403
              ? 'unauthorized'
              : error.code === 'artifact_blob_mismatch'
                ? 'tampered'
                : 'missing'
          throw new OutputSourceError(code, error.message, { cause: error })
        }
        throw new OutputSourceError(
          'missing',
          `Source head "${binding.headId}" is unavailable.`,
          { cause: error },
        )
      }
      assertNotAborted(options.signal)
      assertSizeBound(bytes, maxAssetBytes, canonicalId)
      const actualDigest = await digestBytes(bytes)
      assertNotAborted(options.signal)
      if (actualDigest !== targetDigest) {
        throw new OutputSourceError(
          'tampered',
          `Source head "${binding.headId}" bytes failed SHA-256 verification.`,
        )
      }
      assertExpectedMedia(head.mediaType, expectedMedia, canonicalId)
      resolved = {
        bytes: new Uint8Array(bytes),
        digest: actualDigest,
        mediaType: normalizeMedia(head.mediaType),
        revision: head.revision,
        canonicalId,
        ...(resultRefValue && { resultRef: resultRefValue }),
        ...(head.runId && { runId: head.runId }),
      }
      break
    }
  }

  if (cacheKey && owners.cache) {
    owners.cache.set(cacheKey, resolved)
  }
  return resolved
}

export type OutputViewControllerSnapshot =
  | {
      status: 'loading'
      viewId: string
      generation: number
    }
  | {
      status: 'ready'
      viewId: string
      generation: number
      plan: OutputRenderPlan
      diff: OutputPlanDiff | null
      resolved: Readonly<Record<string, ResolvedSourceAsset>>
    }
  | {
      status: 'unavailable'
      viewId: string
      generation: number
      code: OutputSourceErrorCode
      reason: string
    }

export interface OutputViewControllerOptions {
  viewId: string
  compiled: CompiledOutputView
  owners: TheoremSourceOwners
  onUpdate: (snapshot: OutputViewControllerSnapshot) => void
}

export interface OutputViewController {
  start: () => Promise<void>
  refresh: () => Promise<void>
  dispose: () => void
}

/**
 * Coordinates atomic single-version dependency resolution, monotonic-generation
 * stale-fetch cancellation, `follow` owner subscriptions, read-only `pin`
 * immutability, code-drift refusal, and total view byte bounds.
 */
export function createOutputViewController(
  options: OutputViewControllerOptions,
): OutputViewController {
  const { viewId, compiled, owners, onUpdate } = options
  const maxTotalBytes = owners.maxTotalBytes ?? MAX_OUTPUT_TOTAL_BYTES
  const lifecycle = { disposed: false }
  const isDisposed = () => lifecycle.disposed
  let generation = 0
  let inflight: AbortController | null = null
  let previousPlan: OutputRenderPlan | null = null
  const unsubscribes: Array<() => void> = []

  const emit = (snapshot: OutputViewControllerSnapshot) => {
    if (!lifecycle.disposed) onUpdate(snapshot)
  }

  async function resolveAll(): Promise<void> {
    if (lifecycle.disposed) return
    inflight?.abort()
    const controller = new AbortController()
    inflight = controller
    const myGen = ++generation

    if (!previousPlan) {
      emit({ status: 'loading', viewId, generation: myGen })
    }

    try {
      // Deduplicate identical (binding) loads within one render pass so every
      // dependency naming the same source sees one consistent resolved version.
      const uniqueBindings = new Map<
        string,
        {
          binding: TheoremSourceBinding
          expectedMediaType?: string
          names: Array<string>
        }
      >()
      for (const dep of compiled.dependencies) {
        const key = `${dep.channel}:${JSON.stringify(dep.binding)}:${dep.expectedMediaType ?? ''}`
        const group = uniqueBindings.get(key)
        if (group) {
          group.names.push(dep.name)
        } else {
          uniqueBindings.set(key, {
            binding: dep.binding,
            expectedMediaType: dep.expectedMediaType,
            names: [dep.name],
          })
        }
      }

      const resolved: Record<string, ResolvedSourceAsset> = {}
      const identities: Record<string, ResolvedAssetIdentity> = {}
      let totalBytes = 0

      await Promise.all(
        [...uniqueBindings.values()].map(async (group) => {
          const asset = await resolveSourceBinding(group.binding, owners, {
            signal: controller.signal,
            expectedMediaType: group.expectedMediaType,
          })
          if (lifecycle.disposed || myGen !== generation) return
          totalBytes += asset.bytes.byteLength * group.names.length
          if (totalBytes > maxTotalBytes) {
            throw new OutputSourceError(
              'oversized',
              `Total view assets exceed ${maxTotalBytes} bytes.`,
            )
          }
          for (const name of group.names) {
            resolved[name] = asset
            identities[name] = {
              digest: asset.digest,
              mediaType: asset.mediaType,
              revision: asset.revision,
            }
          }
        }),
      )

      if (isDisposed() || myGen !== generation) return

      const nextPlan = planOutputView(compiled, identities)
      const diff = previousPlan ? diffOutputPlan(previousPlan, nextPlan) : null

      if (diff?.kind === 'code-changed' && !compiled.allowCodeReload) {
        previousPlan = null
        emit({
          status: 'unavailable',
          viewId,
          generation: myGen,
          code: 'code_drift_refused',
          reason:
            'Code/style assets changed unexpectedly during refresh; silent execution of changed code was refused.',
        })
        return
      }

      previousPlan = nextPlan
      emit({
        status: 'ready',
        viewId,
        generation: myGen,
        plan: nextPlan,
        diff,
        resolved,
      })
    } catch (error) {
      if (isDisposed() || myGen !== generation) return
      if (error instanceof OutputSourceError && error.code === 'aborted') return
      previousPlan = null
      const code: OutputSourceErrorCode =
        error instanceof OutputSourceError ? error.code : 'missing'
      const reason =
        error instanceof Error ? error.message : 'Output source is unavailable.'
      emit({
        status: 'unavailable',
        viewId,
        generation: myGen,
        code,
        reason,
      })
    }
  }

  function subscribeFollowOwners() {
    const watchedFiles = new Set<string>()
    const watchedDocs = new Set<string>()
    const watchedHeads = new Set<string>()

    for (const dep of compiled.dependencies) {
      if (bindingModeOf(dep.binding) !== 'follow') continue
      if (dep.binding.kind === 'workspace-file') {
        watchedFiles.add(dep.binding.path)
      } else if (dep.binding.kind === 'document') {
        watchedDocs.add(dep.binding.documentId)
      } else if (dep.binding.kind === 'source-head') {
        watchedHeads.add(dep.binding.headId)
      }
    }

    if (watchedFiles.size > 0 && owners.workspace) {
      const unsub = owners.workspace.subscribe((event) => {
        if (lifecycle.disposed) return
        if (
          event.type === 'resync' ||
          ((event.type === 'changed' || event.type === 'created') &&
            watchedFiles.has(event.entry.path)) ||
          (event.type === 'deleted' && watchedFiles.has(event.path)) ||
          (event.type === 'renamed' &&
            (watchedFiles.has(event.from) || watchedFiles.has(event.to)))
        ) {
          void resolveAll()
        }
      })
      unsubscribes.push(unsub)
    }

    if (watchedDocs.size > 0) {
      const getDoc = owners.documents ?? appDocumentFor
      for (const documentId of watchedDocs) {
        const doc = getDoc(documentId)
        const unsub = doc.subscribe(() => {
          if (!lifecycle.disposed) void resolveAll()
        })
        unsubscribes.push(unsub)
        if (typeof doc.watchHead === 'function') {
          unsubscribes.push(
            doc.watchHead(() => {
              if (!lifecycle.disposed) void resolveAll()
            }),
          )
        }
      }
    }

    if (watchedHeads.size > 0) {
      const store = owners.artifacts ?? artifactStore()
      if (typeof store.subscribeSourceHead === 'function') {
        for (const headId of watchedHeads) {
          const unsub = store.subscribeSourceHead(headId, () => {
            if (!lifecycle.disposed) void resolveAll()
          })
          unsubscribes.push(unsub)
        }
      }
    }
  }

  let started = false
  return {
    async start() {
      if (lifecycle.disposed || started) return
      started = true
      subscribeFollowOwners()
      await resolveAll()
    },
    async refresh() {
      if (lifecycle.disposed) return
      await resolveAll()
    },
    dispose() {
      if (lifecycle.disposed) return
      lifecycle.disposed = true
      inflight?.abort()
      inflight = null
      for (const unsub of unsubscribes) unsub()
      unsubscribes.length = 0
    },
  }
}
