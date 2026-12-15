// SOURCING: `src/lib/theorem/spaces.ts` (`loadSpace`, `editSpace`, `settleSpace`),
// `src/lib/theorem/canvas-ops.ts` (`placeCardOp`, `moveCardOp`),
// `src/lib/theorem/xanadu.ts` (`startDiscussionFromSeeds`, `placeChatBlock`),
// `src/lib/theorem/notes.ts` & `note-canonical.ts` (durable seed snapshot Documents v2),
// and `src/lib/theorem/artifact-store.ts` (`RunWriter` continuation execution).
//
// Authoritative spatial placement and chat-to-3D seed provenance owner (`SSX10-R12..18`,
// `SSX10-R20`, `SSX10-A02..05`, `SSX10-A10`). Never reads or writes story fixture stores.

import type { QueryClient } from '@tanstack/react-query'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestBytes,
  resultRef as buildResultRef,
} from '@/lib/blocks/artifact-runtime'
import type { ResultRef, RunRef } from '@/lib/blocks/artifact-runtime'
import { fromBase64, toBase64 } from '@/lib/blocks/state'
import { freeSpot } from '@/lib/free-spot'
import { sha256Hex } from '@/lib/spatial-xanadu/sha256'
import { RunWriter, artifactStore } from './artifact-store'
import { createCadDocument } from './cad-documents'
import type { CadDocumentRecord } from './cad-documents'
import type { ArtifactStore } from './artifact-store'
import { moveCardOp, placeCardOp } from './canvas-ops'
import { describeError, mutate, theorem } from './client'
import type { Theorem } from './client'
import { contentDigest, encodeNote, noteMarkdown } from './note-canonical'
import {
  editSpace,
  loadSpace,
  projectSeed,
  settleSpace,
  userAuthorship,
} from './spaces'
import type { Placement, SpaceSeed } from './spaces'
import { startDiscussionFromSeeds } from './xanadu'

export const CAD_PLACEMENT_OBJECT_KIND = 'cad_document'
export const CHAT_SEED_PLACEMENT_OBJECT_KIND = 'xanadu_seed'
export const XANADU_SEED_DOCUMENT_KIND = 'theorem.xanadu-seed'

export const isCadPlacement = (
  p: Placement,
): p is Theorem.SpacePlacement.Object & {
  object: { kind: typeof CAD_PLACEMENT_OBJECT_KIND }
} => p.target === 'object' && p.object.kind === CAD_PLACEMENT_OBJECT_KIND

export const isChatSeedPlacement = (
  p: Placement,
): p is Theorem.SpacePlacement.Object & {
  object: { kind: typeof CHAT_SEED_PLACEMENT_OBJECT_KIND }
} => p.target === 'object' && p.object.kind === CHAT_SEED_PLACEMENT_OBJECT_KIND

export type PinnedSpatialSeedPayload = {
  schema: 'theorem.xanadu-spatial-seed/1'
  seedDocumentId?: string
  serverRevision?: Theorem.DocumentRevision
  sourceThreadId: string
  sourceMessageId?: string
  blockId: string
  pinnedRevision: string
  sourceSha256: string
  followPolicy: 'pinned' | 'follow-head'
  objectId: string
  markdown: string
  runId: string
  runtimeInstanceId: string
  discussionThreadId?: string
  createdAtMs: number
}

const DOCUMENT_SCHEMA = 'theorem-document/2'

/**
 * Places a canonical CAD Document v2 onto a Theorem Space (`target: 'object'`,
 * `object.kind: 'cad_document'`) and settles the Space mutation on the backend.
 */
export async function placeCadDocumentOnSpace(params: {
  queryClient: QueryClient
  seed: SpaceSeed
  cadDocumentId: string
  label?: string
  rect?: Theorem.SpaceRect
  placementId?: string
}): Promise<{ placementId: string; spaceRecord: Theorem.SpaceRecord }> {
  const loaded = await loadSpace(params.queryClient, params.seed)
  const size = { w: params.rect?.w ?? 180, h: params.rect?.h ?? 140 }
  const spot = params.rect
    ? { x: params.rect.x, y: params.rect.y }
    : freeSpot(
        { x: 0, y: 0 },
        (loaded.space.placements ?? []).map((p) => ({
          x: p.rect.x,
          y: p.rect.y,
          width: p.rect.w,
          height: p.rect.h,
        })),
        { width: size.w, height: size.h },
        48,
      )
  const chosenId = params.placementId ?? `place:cad:${crypto.randomUUID()}`
  const placement: Theorem.SpacePlacement.Object = {
    id: chosenId,
    target: 'object',
    object: {
      kind: CAD_PLACEMENT_OBJECT_KIND,
      id: params.cadDocumentId,
    },
    rect: { x: spot.x, y: spot.y, w: size.w, h: size.h },
    label: params.label,
    authorship: userAuthorship,
  }
  editSpace(params.queryClient, params.seed.spaceId, placeCardOp(placement))
  await settleSpace(params.queryClient, params.seed.spaceId)
  const confirmed = await loadSpace(params.queryClient, params.seed)
  const landed =
    confirmed.space.placements?.find(
      (p) =>
        isCadPlacement(p) &&
        p.object.id === params.cadDocumentId &&
        (p.id === chosenId ||
          (Math.abs(p.rect.x - spot.x) < 1 && Math.abs(p.rect.y - spot.y) < 1)),
    ) ?? placement
  return { placementId: landed.id, spaceRecord: confirmed }
}

/**
 * The project a Space belongs to: a project Space names it, and a child Space inherits
 * it from the nearest project Space up its parent chain. Undefined for a Space that is
 * in no project.
 */
export async function resolveSpaceProjectId(
  space: Theorem.Space | undefined,
): Promise<string | undefined> {
  let current = space
  for (let depth = 0; current && depth < 16; depth++) {
    if (current.role === 'project') return current.project.id
    if (!current.parent) return undefined
    current = (await theorem().spaces.get({ spaceId: current.parent })).space
  }
  return undefined
}

/** The one naming rule for a new CAD part, on the 2D board and in 3D alike. */
export function newCadPartTitle(placements: readonly Placement[]): string {
  return `Flange bracket ${placements.filter(isCadPlacement).length + 1}`
}

/**
 * Creates a flange bracket CAD document and places it on the Space, named by
 * `newCadPartTitle` from the Space's current placements.
 */
export async function createCadPartOnSpace(params: {
  queryClient: QueryClient
  seed: SpaceSeed
}): Promise<{
  document: CadDocumentRecord
  placementId: string
  spaceRecord: Theorem.SpaceRecord
}> {
  const loaded = await loadSpace(params.queryClient, params.seed)
  const document = await createCadDocument({
    title: newCadPartTitle(loaded.space.placements ?? []),
    solidKind: 'flange-bracket',
    declaredUnit: 'mm',
    queryClient: params.queryClient,
  })
  const placed = await placeCadDocumentOnSpace({
    queryClient: params.queryClient,
    seed: params.seed,
    cadDocumentId: document.documentId,
    label: document.title,
  })
  return { document, ...placed }
}

/**
 * Moves or resizes an existing placement on a Theorem Space from either the 2D board
 * or the 3D spatial view (`SSX10-R06`, `SSX10-R12`, `SSX10-A02`) without mutating
 * any canonical CAD source or triggering computational graph execution.
 */
export async function moveSpatialPlacementOnServer(params: {
  queryClient: QueryClient
  seed: SpaceSeed
  placementId: string
  rect: Theorem.SpaceRect
}): Promise<Theorem.SpaceRecord> {
  await loadSpace(params.queryClient, params.seed)
  editSpace(
    params.queryClient,
    params.seed.spaceId,
    moveCardOp(params.placementId, params.rect),
  )
  await settleSpace(params.queryClient, params.seed.spaceId)
  return loadSpace(params.queryClient, params.seed)
}

/**
 * Persists an immutable pinned Xanadu seed record in Theorem Documents v2, records
 * Xanadu discussion lineage when a settled chat block is available, and places the
 * seed onto the target Space without re-executing the settled output or disturbing
 * the active thread's unsent composer draft (`SSX10-R14..16`, `SSX10-R20`, `SSX10-A04`).
 */
export async function placeSettledSeedOnSpace(params: {
  queryClient: QueryClient
  projectId: string
  projectTitle?: string
  spaceSeed?: SpaceSeed
  sourceThreadId: string
  sourceMessageId?: string
  blockId: string
  objectId: string
  pinnedRevision: string
  sourceSha256?: string
  markdown: string
  followPolicy?: 'pinned' | 'follow-head'
  runId?: string
  runtimeInstanceId?: string
  recordXanaduDiscussion?: boolean
  rect?: Theorem.SpaceRect
}): Promise<{
  seedDocumentId: string
  seedPayload: PinnedSpatialSeedPayload
  placementId: string
  spaceRecord: Theorem.SpaceRecord
  /** Why the Xanadu discussion was not recorded, when it was asked for and refused. */
  discussionError?: string
}> {
  const spaceSeed =
    params.spaceSeed ??
    projectSeed(params.projectId, params.projectTitle ?? 'Project Space')

  let discussionThreadId: string | undefined
  let discussionError: string | undefined
  if (params.recordXanaduDiscussion && params.sourceMessageId) {
    try {
      const env = await startDiscussionFromSeeds({
        projectId: params.projectId,
        title: `Spatial seed: ${params.blockId}`,
        seeds: [
          {
            kind: 'chat_block',
            threadId: params.sourceThreadId,
            messageId: params.sourceMessageId,
            blockId: params.blockId,
            revisionId: params.pinnedRevision,
          },
        ],
      })
      discussionThreadId = env.record.thread.threadId
    } catch (error) {
      // The seed document stays authoritative; the caller says the lineage is missing.
      discussionError = describeError(error)
    }
  }

  const payload: PinnedSpatialSeedPayload = {
    schema: 'theorem.xanadu-spatial-seed/1',
    sourceThreadId: params.sourceThreadId,
    sourceMessageId: params.sourceMessageId,
    blockId: params.blockId,
    pinnedRevision: params.pinnedRevision,
    sourceSha256: params.sourceSha256 ?? sha256Hex(params.markdown),
    followPolicy: params.followPolicy ?? 'pinned',
    objectId: params.objectId,
    markdown: params.markdown,
    runId: params.runId ?? `run:settled:${params.blockId}`,
    runtimeInstanceId:
      params.runtimeInstanceId ?? `runtime:${params.sourceThreadId}`,
    discussionThreadId,
    createdAtMs: Date.now(),
  }

  const serialized = canonicalJson(payload)
  const canonicalBytes = encodeNote(serialized)
  const digest = await contentDigest(canonicalBytes)
  const title =
    params.markdown
      .replace(/^[#>*-\s`]+/, '')
      .split('\n')[0]
      ?.trim()
      .slice(0, 72) || `Seed ${params.blockId}`

  const { document } = await mutate((headers) =>
    theorem().documents.create({
      ...headers,
      schema: DOCUMENT_SCHEMA,
      idempotencyKey: headers['Idempotency-Key'],
      body: {
        title,
        documentKind: XANADU_SEED_DOCUMENT_KIND,
        markdownProjection: params.markdown,
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(canonicalBytes),
          size: canonicalBytes.length,
          digest,
        },
      },
    }),
  )

  const storedPayload: PinnedSpatialSeedPayload = {
    ...payload,
    seedDocumentId: document.documentId,
  }

  const loaded = await loadSpace(params.queryClient, spaceSeed)
  const size = { w: params.rect?.w ?? 260, h: params.rect?.h ?? 150 }
  const spot = params.rect
    ? { x: params.rect.x, y: params.rect.y }
    : freeSpot(
        { x: 120, y: -80 },
        (loaded.space.placements ?? []).map((p) => ({
          x: p.rect.x,
          y: p.rect.y,
          width: p.rect.w,
          height: p.rect.h,
        })),
        { width: size.w, height: size.h },
        48,
      )
  const chosenId = `place:seed:${crypto.randomUUID()}`
  const placement: Theorem.SpacePlacement.Object = {
    id: chosenId,
    target: 'object',
    object: {
      kind: CHAT_SEED_PLACEMENT_OBJECT_KIND,
      id: document.documentId,
    },
    rect: { x: spot.x, y: spot.y, w: size.w, h: size.h },
    label: title,
    authorship: userAuthorship,
  }
  editSpace(params.queryClient, spaceSeed.spaceId, placeCardOp(placement))
  await settleSpace(params.queryClient, spaceSeed.spaceId)
  const confirmed = await loadSpace(params.queryClient, spaceSeed)
  const landed =
    confirmed.space.placements?.find(
      (p) =>
        isChatSeedPlacement(p) && p.object.id === document.documentId,
    ) ?? placement

  return {
    seedDocumentId: document.documentId,
    seedPayload: storedPayload,
    placementId: landed.id,
    spaceRecord: confirmed,
    ...(discussionError ? { discussionError } : {}),
  }
}

export async function fetchPinnedSpatialSeed(
  seedDocumentId: string,
): Promise<PinnedSpatialSeedPayload> {
  const snapshot = await theorem().documents.get({
    documentId: seedDocumentId,
    schema: DOCUMENT_SCHEMA,
  })
  if (snapshot.canonical.placement !== 'inline') {
    throw new Error(`Spatial seed ${seedDocumentId} canonical payload is not inline`)
  }
  const raw = noteMarkdown(fromBase64(snapshot.canonical.bytesBase64))
  if (!raw) throw new Error(`Spatial seed ${seedDocumentId} payload is empty`)
  const parsed = JSON.parse(raw) as PinnedSpatialSeedPayload
  return {
    ...parsed,
    seedDocumentId,
    serverRevision: snapshot.summary.revision,
  }
}

/**
 * Explicitly executes one continuation run starting from one or more pinned spatial
 * seed references (`SSX10-R14..17`, `SSX10-A04`, `SSX10-A10`), recording the run in
 * `/api/apps/v1/artifacts` and preserving multi-parent input references.
 */
export async function executePinnedSeedContinuation(params: {
  seedDocumentIds: readonly string[]
  projectId: string
  title?: string
  store?: ArtifactStore
}): Promise<{
  runId: string
  inputRefs: Array<{
    object_id: string
    revision: string
    source_sha256: string
  }>
  discussionThreadId?: string
  /** Why no Xanadu discussion was started from the seeds; the run is still recorded. */
  discussionError?: string
  resultRef: ResultRef
}> {
  const store = params.store ?? artifactStore()
  const seeds = await Promise.all(
    params.seedDocumentIds.map((id) => fetchPinnedSpatialSeed(id)),
  )
  if (seeds.length === 0) {
    throw new Error('At least one pinned spatial seed is required for continuation')
  }

  let discussionThreadId: string | undefined
  let discussionError: string | undefined
  try {
    const env = await startDiscussionFromSeeds({
      projectId: params.projectId,
      title: params.title ?? 'Pinned Spatial Continuation',
      seeds: seeds.map((s) =>
        s.sourceMessageId
          ? {
              kind: 'chat_block' as const,
              threadId: s.sourceThreadId,
              messageId: s.sourceMessageId,
              blockId: s.blockId,
              revisionId: s.pinnedRevision,
            }
          : {
              // No chat message to cite: the seed's own Documents v2 record, at the
              // revision this seed was read at (`objectId` is the chat block id).
              kind: 'resource' as const,
              location: {
                resource: {
                  kind: 'document',
                  documentId: s.seedDocumentId!,
                },
                revision: {
                  kind: 'pinned',
                  revision: Number(s.serverRevision!.position),
                  sha256: s.serverRevision!.contentDigest.replace(/^sha256:/, ''),
                },
              },
            },
      ),
    })
    discussionThreadId = env.record.thread.threadId
  } catch (error) {
    // The continuation run below stays recorded; the caller says the discussion is missing.
    discussionError = describeError(error)
  }

  const inputRefs = seeds.map((s) => ({
    object_id: s.objectId,
    revision: s.pinnedRevision,
    source_sha256: s.sourceSha256,
  }))
  const primarySeed = seeds[0]!
  const sourceRef =
    primarySeed.seedDocumentId && primarySeed.serverRevision
      ? ({
          kind: 'document',
          documentId: primarySeed.seedDocumentId,
          position: String(primarySeed.serverRevision.position),
          contentDigest: primarySeed.serverRevision.contentDigest,
        } as const)
      : undefined
  const runId = `run_cont_${crypto.randomUUID().replace(/-/g, '')}`
  const runRef: RunRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: runId,
    ...(sourceRef ? { source: sourceRef } : {}),
    engine: {
      kind: 'theorem.xanadu.spatial-continuation',
      version: '1.0.0',
      adapter: { schema: 'theorem.xanadu-spatial-seed', version: '1' },
      observation: {
        schema: 'theorem.xanadu.spatial-continuation-state',
        version: '1',
      },
      capabilities: ['inspect', 'replay'],
    },
    domains: ['event'],
    reproducibility: 'recorded',
  }
  const stateText = canonicalJson({
    title: params.title ?? 'Pinned Spatial Continuation',
    inputRefs,
    discussionThreadId: discussionThreadId ?? null,
    seedDocumentIds: params.seedDocumentIds,
  })
  const stateBytes = new TextEncoder().encode(stateText)
  const stateDigest = await digestBytes(stateBytes)

  const writer = new RunWriter(store, runRef)
  await writer.append('event', [
    {
      index: '0',
      time: '0',
      state: stateText,
      stateDigest,
    },
  ])
  await writer.settled()

  const resultRef: ResultRef = await buildResultRef({
    content: stateDigest,
    bytes: String(stateBytes.byteLength),
    mediaType: 'application/json',
    representation: {
      schema: 'theorem.xanadu.spatial-continuation',
      version: '1',
    },
    provenance: {
      kind: 'captured',
      capturedAt: new Date().toISOString(),
      from: {
        system: 'theorem.xanadu-spatial-seed',
        version: seeds[0]!.pinnedRevision,
        locator: seeds[0]!.seedDocumentId ?? seeds[0]!.objectId,
      },
      producer: {
        runId,
        seedCount: String(seeds.length),
      },
      unknowns: ['external-continuation-model'],
    },
    reproducibility: 'unknown',
  })
  await store.putResult(resultRef, stateBytes)

  return {
    runId,
    inputRefs,
    discussionThreadId,
    ...(discussionError ? { discussionError } : {}),
    resultRef,
  }
}
