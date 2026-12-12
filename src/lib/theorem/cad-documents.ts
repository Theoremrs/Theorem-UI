// SOURCING: @theoremharness/sdk documents client (Theorem Documents v2 `/api/documents/v2/*`),
// `src/lib/theorem/note-canonical.ts` (Loro canonical snapshot encoding + SHA-256 contentDigest),
// `src/lib/theorem/artifact-store.ts` (`/api/apps/v1/artifacts` durable RunRecords & ResultRefs),
// and `src/lib/spatial-xanadu/` (CADrs Rust/WebAssembly B-rep kernel `cadrs_kernel` + persistent
// `FaceName` topological subentity naming).
//
// Authoritative CAD domain and causal graph execution owner (`SSX10-R01..02`, `R06..11`,
// `SSX10-A02`, `A05`, `A08`). Canonical source JSON, content digests, and revision CAS live in
// Theorem Documents v2 (`documentKind: 'theorem.cad'`); explicit causal executions record
// durable run receipts and output artifacts in `artifactStore()`.

import { checkedPosition } from '@theorem/document-engine'
import { useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  canonicalJson,
  digestBytes,
  resultRef as buildResultRef,
} from '@/lib/blocks/artifact-runtime'
import type { ResultRef, RunRef } from '@/lib/blocks/artifact-runtime'
import { fromBase64, toBase64 } from '@/lib/blocks/state'
// Imported by module, not through the `@/lib/spatial-xanadu` barrel, so chat surfaces
// that read CAD documents do not pull in the three.js renderer.
import {
  IDENTITY_MAT4,
  connectTypedGraphPorts,
  createCadCanonicalObject,
  executeComputationalGraph,
  mutateCadObjectCanonical,
  resolveCadSubentity,
} from '@/lib/spatial-xanadu/cad-domain'
import type {
  CadCanonicalObject,
  CadParameters,
  CadSolidKind,
  SpatialComputationalGraph,
  SpatialGraphNode,
  SpatialGraphWire,
} from '@/lib/spatial-xanadu/cad-domain'
import { ensureCadrsWasm } from '@/lib/spatial-xanadu/cadrs-wasm'
import { sha256Hex } from '@/lib/spatial-xanadu/sha256'
import { RunWriter, artifactStore } from './artifact-store'
import type { ArtifactStore } from './artifact-store'
import { hasStatus, mutate, theorem } from './client'
import type { Theorem } from './client'
import {
  contentDigest,
  encodeNote,
  isEditableNote,
  noteMarkdown,
  reviseNote,
} from './note-canonical'
import { CAD_KIND } from './notes'

const DOCUMENT_SCHEMA = 'theorem-document/2'

export const CAD_DOCUMENT_PAYLOAD_SCHEMA = 'theorem.cad-document/1'

export type StoredCadDocumentPayload = {
  schema: typeof CAD_DOCUMENT_PAYLOAD_SCHEMA
  solidKind: CadSolidKind
  declaredUnit: 'mm' | 'm' | 'wu'
  parameters: CadParameters
  objectTransform: CadCanonicalObject['objectTransform']
  subentityHistory?: CadCanonicalObject['subentityHistory']
  graphRole?: 'input' | 'transformation' | 'output'
  executionIds?: readonly string[]
}

export type CadDocumentRecord = {
  documentId: string
  title: string
  serverRevision: Theorem.DocumentRevision
  canonicalBytes: Uint8Array
  cadObject: CadCanonicalObject
  graphRole: 'input' | 'transformation' | 'output'
  executionIds: readonly string[]
}

export const cadDocumentKey = (documentId: string) =>
  ['theorem', 'cad-document', documentId] as const

function buildMarkdownProjection(title: string, payload: StoredCadDocumentPayload): string {
  return [
    `# ${title}`,
    '',
    `- Kind: \`${payload.solidKind}\` (\`${payload.declaredUnit}\`)`,
    `- Dimensions: ${payload.parameters.width} × ${payload.parameters.depth} × ${payload.parameters.height}`,
    `- Bore radius: ${payload.parameters.boreRadius}`,
    `- Chamfer: ${payload.parameters.chamfer ? 'enabled' : 'disabled'}`,
  ].join('\n')
}

function serializePayload(payload: StoredCadDocumentPayload): string {
  return canonicalJson({
    schema: CAD_DOCUMENT_PAYLOAD_SCHEMA,
    solidKind: payload.solidKind,
    declaredUnit: payload.declaredUnit,
    parameters: payload.parameters,
    objectTransform: payload.objectTransform,
    subentityHistory: payload.subentityHistory ?? {},
    graphRole: payload.graphRole ?? 'input',
    executionIds: payload.executionIds ?? [],
  })
}

function revisionTokenOf(
  documentId: string,
  revision: Theorem.DocumentRevision,
): string {
  const digestShort = revision.contentDigest.replace(/^sha256:/, '').slice(0, 12)
  return `rev:${documentId}:${String(revision.position)}:${digestShort}`
}

async function decodeCadSnapshot(
  snapshot: Theorem.DocumentSnapshot,
): Promise<CadDocumentRecord> {
  await ensureCadrsWasm()
  let resolved = snapshot
  if (resolved.canonical.placement !== 'inline') {
    resolved = await theorem().documents.snapshot({
      documentId: snapshot.summary.documentId,
      schema: DOCUMENT_SCHEMA,
      expectedPosition: checkedPosition(snapshot.summary.revision.position),
      expectedDigest: snapshot.summary.revision.contentDigest,
    })
  }
  if (resolved.canonical.placement !== 'inline') {
    throw new Error(`CAD document ${snapshot.summary.documentId} canonical bytes unavailable`)
  }
  const canonicalBytes = fromBase64(resolved.canonical.bytesBase64)
  if (!isEditableNote(canonicalBytes)) {
    throw new Error(`CAD document ${snapshot.summary.documentId} has unsupported canonical layout`)
  }
  const rawSource = noteMarkdown(canonicalBytes)
  if (!rawSource) {
    throw new Error(`CAD document ${snapshot.summary.documentId} source payload is empty`)
  }
  const parsed = JSON.parse(rawSource) as Partial<StoredCadDocumentPayload>
  const solidKind: CadSolidKind =
    parsed.solidKind === 'threaded-spool' || parsed.solidKind === 'boolean-merge'
      ? parsed.solidKind
      : 'flange-bracket'
  const declaredUnit: 'mm' | 'm' | 'wu' =
    parsed.declaredUnit === 'm' || parsed.declaredUnit === 'wu'
      ? parsed.declaredUnit
      : 'mm'

  let cadObject = createCadCanonicalObject({
    objectId: resolved.summary.documentId,
    name: resolved.summary.title,
    solidKind,
    declaredUnit,
    parameters: parsed.parameters,
  })
  if (parsed.objectTransform) {
    cadObject = mutateCadObjectCanonical(cadObject, {
      objectTransform: parsed.objectTransform,
    })
  }
  const canonicalSource = serializePayload({
    schema: CAD_DOCUMENT_PAYLOAD_SCHEMA,
    solidKind: cadObject.solidKind,
    declaredUnit: cadObject.declaredUnit,
    parameters: cadObject.parameters,
    objectTransform: cadObject.objectTransform,
    subentityHistory: parsed.subentityHistory ?? cadObject.subentityHistory,
    graphRole: parsed.graphRole ?? 'input',
    executionIds: parsed.executionIds ?? [],
  })
  const posNum = Number(resolved.summary.revision.position) || 1
  const exactRevision = revisionTokenOf(
    resolved.summary.documentId,
    resolved.summary.revision,
  )
  cadObject = {
    ...cadObject,
    revision: exactRevision,
    revisionCounter: posNum,
    sourceJson: canonicalSource,
    sourceSha256: sha256Hex(canonicalSource),
    subentityHistory: parsed.subentityHistory ?? cadObject.subentityHistory,
  }

  return {
    documentId: resolved.summary.documentId,
    title: resolved.summary.title,
    serverRevision: resolved.summary.revision,
    canonicalBytes,
    cadObject,
    graphRole: parsed.graphRole ?? 'input',
    executionIds: parsed.executionIds ?? [],
  }
}

export async function fetchCadDocument(
  documentId: string,
): Promise<CadDocumentRecord> {
  const snapshot = await theorem().documents.get({
    documentId,
    schema: DOCUMENT_SCHEMA,
  })
  return decodeCadSnapshot(snapshot)
}

export function useCadDocument(documentId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: cadDocumentKey(documentId ?? ''),
    queryFn: () => fetchCadDocument(documentId!),
    enabled: Boolean(documentId) && enabled,
    staleTime: 15_000,
  })
}

export async function createCadDocument(params: {
  title: string
  solidKind?: CadSolidKind
  declaredUnit?: 'mm' | 'm' | 'wu'
  parameters?: Partial<CadParameters>
  objectTransform?: CadCanonicalObject['objectTransform']
  graphRole?: 'input' | 'transformation' | 'output'
  queryClient?: QueryClient
}): Promise<CadDocumentRecord> {
  await ensureCadrsWasm()
  const seedObj = createCadCanonicalObject({
    objectId: 'pending',
    name: params.title,
    solidKind: params.solidKind,
    declaredUnit: params.declaredUnit,
    parameters: params.parameters,
  })
  const payload: StoredCadDocumentPayload = {
    schema: CAD_DOCUMENT_PAYLOAD_SCHEMA,
    solidKind: seedObj.solidKind,
    declaredUnit: seedObj.declaredUnit,
    parameters: seedObj.parameters,
    objectTransform: params.objectTransform
      ? [...params.objectTransform]
      : [...IDENTITY_MAT4],
    subentityHistory: {},
    graphRole: params.graphRole ?? 'input',
    executionIds: [],
  }
  const serialized = serializePayload(payload)
  const canonicalBytes = encodeNote(serialized)
  const digest = await contentDigest(canonicalBytes)
  const markdownProjection = buildMarkdownProjection(params.title, payload)

  const { document } = await mutate((headers) =>
    theorem().documents.create({
      ...headers,
      schema: DOCUMENT_SCHEMA,
      idempotencyKey: headers['Idempotency-Key'],
      body: {
        title: params.title,
        documentKind: CAD_KIND,
        markdownProjection,
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(canonicalBytes),
          size: canonicalBytes.length,
          digest,
        },
      },
    }),
  )

  const record = await fetchCadDocument(document.documentId)
  params.queryClient?.setQueryData(cadDocumentKey(record.documentId), record)
  return record
}

export type ServerFencedCadEditOutcome =
  | {
      outcome: 'applied'
      expectedRevision: string
      newRevision: string
      resolvedSelector: string | null
      rawNativeCode: 'OK_APPLIED'
      record: CadDocumentRecord
    }
  | {
      outcome: 'rejected'
      expectedRevision: string
      reasonCode:
        | 'stale_revision'
        | 'selector_missing'
        | 'selector_ambiguous'
        | 'stale_view_instance'
        | 'stale_camera_generation'
      rawNativeCode: string
      message: string
      resolvedSelector: null
    }

/**
 * Revises a canonical CAD Document v2 with full revision CAS, mount/camera freshness,
 * and persistent CADrs topological subentity fencing (`SSX10-R09..11`, `SSX10-A02`, `A05`).
 */
export async function reviseCadDocumentFenced(params: {
  documentId: string
  expectedRevision: string
  subentitySelector?: string
  activeSurfaceInstanceIds?: ReadonlySet<string>
  selectionSurfaceInstanceId?: string
  currentCameraGeneration?: number
  selectionCameraGeneration?: number
  requireCameraFreshness?: boolean
  parameterPatch?: Partial<CadParameters>
  objectTransform?: CadCanonicalObject['objectTransform']
  renameSubentity?: { from: string; to: string }
  appendExecutionId?: string
  queryClient?: QueryClient
}): Promise<ServerFencedCadEditOutcome> {
  const { expectedRevision } = params

  if (
    params.activeSurfaceInstanceIds &&
    params.selectionSurfaceInstanceId &&
    !params.activeSurfaceInstanceIds.has(params.selectionSurfaceInstanceId)
  ) {
    return {
      outcome: 'rejected',
      expectedRevision,
      reasonCode: 'stale_view_instance',
      rawNativeCode: 'ERR_CAD_DISPOSED_SURFACE_INSTANCE',
      message: `Selection came from disposed surface instance "${params.selectionSurfaceInstanceId}".`,
      resolvedSelector: null,
    }
  }

  if (
    params.requireCameraFreshness &&
    params.currentCameraGeneration !== undefined &&
    params.selectionCameraGeneration !== undefined &&
    params.currentCameraGeneration !== params.selectionCameraGeneration
  ) {
    return {
      outcome: 'rejected',
      expectedRevision,
      reasonCode: 'stale_camera_generation',
      rawNativeCode: 'ERR_CAD_STALE_CAMERA_FRAME',
      message: 'Camera moved materially before delayed screen-relative command; revalidate selection.',
      resolvedSelector: null,
    }
  }

  const base = await fetchCadDocument(params.documentId)

  if (expectedRevision !== base.cadObject.revision) {
    const subCheck = params.subentitySelector
      ? resolveCadSubentity(base.cadObject, params.subentitySelector)
      : null
    const rawCode =
      subCheck?.status === 'missing'
        ? 'ERR_CAD_CAS_REVISION_AND_SUBENTITY_GONE'
        : 'ERR_CAD_CAS_STALE_REVISION'
    return {
      outcome: 'rejected',
      expectedRevision,
      reasonCode: 'stale_revision',
      rawNativeCode: rawCode,
      message: `Expected revision "${expectedRevision}" does not match server revision "${base.cadObject.revision}".`,
      resolvedSelector: null,
    }
  }

  let resolvedSelector: string | null = null
  if (params.subentitySelector) {
    const res = resolveCadSubentity(base.cadObject, params.subentitySelector)
    if (res.status === 'missing') {
      return {
        outcome: 'rejected',
        expectedRevision,
        reasonCode: 'selector_missing',
        rawNativeCode: 'ERR_CAD_TOPOLOGY_SUBENTITY_NOT_FOUND',
        message: `Persistent subentity "${params.subentitySelector}" no longer exists on "${base.documentId}".`,
        resolvedSelector: null,
      }
    }
    if (res.status === 'ambiguous') {
      return {
        outcome: 'rejected',
        expectedRevision,
        reasonCode: 'selector_ambiguous',
        rawNativeCode: 'ERR_CAD_TOPOLOGY_SUBENTITY_SPLIT_AMBIGUOUS',
        message: `Subentity "${params.subentitySelector}" split ambiguously into [${res.candidates.join(', ')}].`,
        resolvedSelector: null,
      }
    }
    resolvedSelector = res.selector
  }

  const mutated = mutateCadObjectCanonical(base.cadObject, {
    parameters: params.parameterPatch,
    objectTransform: params.objectTransform,
    renameSubentity: params.renameSubentity,
  })
  const nextExecutionIds = params.appendExecutionId
    ? [...base.executionIds, params.appendExecutionId]
    : base.executionIds

  const payload: StoredCadDocumentPayload = {
    schema: CAD_DOCUMENT_PAYLOAD_SCHEMA,
    solidKind: mutated.solidKind,
    declaredUnit: mutated.declaredUnit,
    parameters: mutated.parameters,
    objectTransform: mutated.objectTransform,
    subentityHistory: mutated.subentityHistory,
    graphRole: base.graphRole,
    executionIds: nextExecutionIds,
  }
  const serialized = serializePayload(payload)
  const nextCanonical = reviseNote(base.canonicalBytes, serialized)
  const digest = await contentDigest(nextCanonical)
  const markdownProjection = buildMarkdownProjection(base.title, payload)

  try {
    await mutate((headers) =>
      theorem().documents.revise({
        ...headers,
        'If-Match': String(base.serverRevision.position),
        documentIdPath: base.documentId,
        documentId: base.documentId,
        schema: DOCUMENT_SCHEMA,
        idempotencyKey: headers['Idempotency-Key'],
        expectedRevision: base.serverRevision,
        body: {
          title: base.title,
          documentKind: CAD_KIND,
          markdownProjection,
          canonical: {
            placement: 'inline',
            bytesBase64: toBase64(nextCanonical),
            size: nextCanonical.length,
            digest,
          },
        },
      }),
    )
  } catch (error) {
    if (hasStatus(error, 409, 412)) {
      return {
        outcome: 'rejected',
        expectedRevision,
        reasonCode: 'stale_revision',
        rawNativeCode: 'ERR_DOCUMENTS_V2_CAS_CONFLICT',
        message: 'Theorem Documents v2 rejected revision due to concurrent modification.',
        resolvedSelector: null,
      }
    }
    throw error
  }

  const updated = await fetchCadDocument(base.documentId)
  params.queryClient?.setQueryData(cadDocumentKey(updated.documentId), updated)
  return {
    outcome: 'applied',
    expectedRevision,
    newRevision: updated.cadObject.revision,
    resolvedSelector,
    rawNativeCode: 'OK_APPLIED',
    record: updated,
  }
}

export function buildDefaultCadGraphForDocuments(params: {
  graphId: string
  inputDocIds: readonly string[]
  outputDocId?: string
  scaleFactor?: number
}): SpatialComputationalGraph {
  const nodes: Record<string, SpatialGraphNode> = {}
  params.inputDocIds.forEach((docId, idx) => {
    const nodeId = `input${idx + 1}`
    nodes[nodeId] = {
      nodeId,
      role: 'input',
      label: nodeId,
      frameless: true,
      cadObjectId: docId,
      ports: [
        {
          portId: 'solid-out',
          nodeId,
          label: 'Solid B-Rep Out',
          direction: 'out',
          dataType: 'cad.brep-solid',
          cardinality: 'multi',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [6, 0, 2.2],
        },
      ],
    }
  })

  nodes.transform1 = {
    nodeId: 'transform1',
    role: 'transformation',
    label: 'Transform',
    frameless: false,
    operation: {
      kind: 'boolean-merge-scale',
      scaleFactor: params.scaleFactor ?? 1,
    },
    ports: [
      {
        portId: 'a-in',
        nodeId: 'transform1',
        label: 'Body A',
        direction: 'in',
        dataType: 'cad.brep-solid',
        cardinality: 'single',
        revisionPolicy: 'follow-head',
        localAnchorOffset: [-8, 0, 1],
      },
      {
        portId: 'b-in',
        nodeId: 'transform1',
        label: 'Body B',
        direction: 'in',
        dataType: 'cad.brep-solid',
        cardinality: 'single',
        revisionPolicy: 'follow-head',
        localAnchorOffset: [-8, -2, 1],
      },
      {
        portId: 'note-in',
        nodeId: 'transform1',
        label: 'Spec Passage',
        direction: 'in',
        dataType: 'xanadu.passage',
        cardinality: 'multi',
        revisionPolicy: 'pinned',
        localAnchorOffset: [-8, 2, 1],
      },
      {
        portId: 'merged-out',
        nodeId: 'transform1',
        label: 'Transformed Solid Out',
        direction: 'out',
        dataType: 'cad.brep-solid',
        cardinality: 'multi',
        revisionPolicy: 'follow-head',
        localAnchorOffset: [8, 0, 1],
      },
    ],
  }

  if (params.outputDocId) {
    nodes.output1 = {
      nodeId: 'output1',
      role: 'output',
      label: 'output1',
      frameless: true,
      cadObjectId: params.outputDocId,
      ports: [
        {
          portId: 'solid-in',
          nodeId: 'output1',
          label: 'Result Solid In',
          direction: 'in',
          dataType: 'cad.brep-solid',
          cardinality: 'single',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [-6, 0, 2.2],
        },
      ],
    }
  }

  let graph: SpatialComputationalGraph = {
    graphId: params.graphId,
    nodes,
    wires: [],
    executionIds: [],
  }
  if (params.inputDocIds[0]) {
    const w1 = connectTypedGraphPorts(graph, {
      wireId: 'wire:input1-transform1',
      fromNodeId: 'input1',
      fromPortId: 'solid-out',
      toNodeId: 'transform1',
      toPortId: 'a-in',
    })
    if (w1.ok) graph = w1.graph
  }
  if (params.inputDocIds[1]) {
    const w2 = connectTypedGraphPorts(graph, {
      wireId: 'wire:input2-transform1',
      fromNodeId: 'input2',
      fromPortId: 'solid-out',
      toNodeId: 'transform1',
      toPortId: 'b-in',
    })
    if (w2.ok) graph = w2.graph
  }
  if (params.outputDocId) {
    const w3 = connectTypedGraphPorts(graph, {
      wireId: 'wire:transform1-output1',
      fromNodeId: 'transform1',
      fromPortId: 'merged-out',
      toNodeId: 'output1',
      toPortId: 'solid-in',
    })
    if (w3.ok) graph = w3.graph
  }
  return graph
}

/** What one run did to one CAD document it read. */
export type CadGraphDocumentOutcome =
  | {
      documentId: string
      outcome: 'applied'
      expectedRevision: string
      newRevision: string
    }
  | {
      documentId: string
      outcome: 'rejected'
      expectedRevision: string
      reasonCode: string
      message: string
    }
  | {
      documentId: string
      outcome: 'failed'
      expectedRevision: string
      message: string
    }

/**
 * Explicitly executes one causal CAD computational graph run against real Documents v2
 * inputs and records durable `RunRef` + `ResultRef` artifacts in `/api/apps/v1/artifacts`
 * (`SSX10-R08`, `SSX10-R11`, `SSX10-A05`, `SSX10-A08`).
 *
 * Each document is revised on its own revision fence first, then the receipt is written
 * with every document's outcome. This is not atomic: a document can be revised while
 * another is refused, and `rejected` lists the ones that were not.
 */
export async function executeCadCausalGraphOnServer(params: {
  spaceId: string
  graph: SpatialComputationalGraph
  store?: ArtifactStore
  queryClient?: QueryClient
}): Promise<{
  runId: string
  resultRef: ResultRef
  graph: SpatialComputationalGraph
  documents: Record<string, CadDocumentRecord>
  documentOutcomes: CadGraphDocumentOutcome[]
  rejected: Exclude<CadGraphDocumentOutcome, { outcome: 'applied' }>[]
}> {
  await ensureCadrsWasm()
  const store = params.store ?? artifactStore()

  // Load every referenced CAD Document v2 fresh from the backend authority.
  const docIds = [
    ...new Set(
      Object.values(params.graph.nodes)
        .map((n) => n.cadObjectId)
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const loadedRecords = await Promise.all(docIds.map((id) => fetchCadDocument(id)))
  const recordsById: Record<string, CadDocumentRecord> = {}
  const cadObjectsById: Record<string, CadCanonicalObject> = {}
  for (const rec of loadedRecords) {
    recordsById[rec.documentId] = rec
    cadObjectsById[rec.documentId] = rec.cadObject
  }

  const runId = `run_cad_${crypto.randomUUID().replace(/-/g, '')}`
  const executed = executeComputationalGraph({
    graph: params.graph,
    cadObjects: cadObjectsById,
    executionId: runId,
  })

  // Revise every involved document first, so the receipt records what actually landed.
  const documentOutcomes: CadGraphDocumentOutcome[] = []
  for (const docId of docIds) {
    const prev = recordsById[docId]!
    const nextObj = executed.cadObjects[docId]
    const expectedRevision = prev.cadObject.revision
    try {
      const outcome = await reviseCadDocumentFenced({
        documentId: docId,
        expectedRevision,
        parameterPatch:
          nextObj && nextObj.sourceSha256 !== prev.cadObject.sourceSha256
            ? nextObj.parameters
            : undefined,
        appendExecutionId: runId,
        queryClient: params.queryClient,
      })
      if (outcome.outcome === 'applied') {
        recordsById[docId] = outcome.record
        documentOutcomes.push({
          documentId: docId,
          outcome: 'applied',
          expectedRevision,
          newRevision: outcome.newRevision,
        })
      } else {
        documentOutcomes.push({
          documentId: docId,
          outcome: 'rejected',
          expectedRevision,
          reasonCode: outcome.reasonCode,
          message: outcome.message,
        })
      }
    } catch (error) {
      documentOutcomes.push({
        documentId: docId,
        outcome: 'failed',
        expectedRevision,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const rejected = documentOutcomes.filter(
    (o): o is Exclude<CadGraphDocumentOutcome, { outcome: 'applied' }> =>
      o.outcome !== 'applied',
  )

  const primaryDoc = loadedRecords[0]
  const sourceRef = primaryDoc
    ? ({
        kind: 'document',
        documentId: primaryDoc.documentId,
        position: String(primaryDoc.serverRevision.position),
        contentDigest: primaryDoc.serverRevision.contentDigest,
      } as const)
    : undefined

  // Record the durable run and its observation in `/api/apps/v1/artifacts`.
  const runRecord: RunRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: runId,
    ...(sourceRef ? { source: sourceRef } : {}),
    engine: {
      kind: 'theorem.cadrs.causal-graph',
      version: '1.0.0',
      adapter: { schema: 'theorem.cad-document', version: '1' },
      observation: { schema: 'theorem.cad.causal-graph-state', version: '1' },
      capabilities: ['inspect', 'replay'],
    },
    domains: ['event'],
    reproducibility: 'deterministic',
  }
  const statePayload = canonicalJson({
    spaceId: params.spaceId,
    graphId: params.graph.graphId,
    wires: params.graph.wires as SpatialGraphWire[],
    inputs: loadedRecords.map((r) => ({
      documentId: r.documentId,
      revision: r.cadObject.revision,
      sourceSha256: r.cadObject.sourceSha256,
      analyticalVolume: r.cadObject.analyticalVolume,
    })),
    outputs: Object.values(executed.graph.nodes)
      .filter((n) => n.lastComputedSummary !== undefined)
      .map((n) => ({
        nodeId: n.nodeId,
        summary: n.lastComputedSummary,
      })),
    documentOutcomes,
  })
  const stateBytes = new TextEncoder().encode(statePayload)
  const stateDigest = await digestBytes(stateBytes)

  const writer = new RunWriter(store, runRecord)
  await writer.append('event', [
    {
      index: '0',
      time: '0',
      state: statePayload,
      stateDigest,
    },
  ])
  await writer.settled()

  const resultRef: ResultRef = await buildResultRef({
    content: stateDigest,
    bytes: String(stateBytes.byteLength),
    mediaType: 'application/json',
    representation: { schema: 'theorem.cad.graph-evaluation', version: '1' },
    provenance: sourceRef
      ? {
          kind: 'computed',
          source: sourceRef,
          operation: {
            schema: 'theorem.cad.causal-graph',
            version: '1',
            name: 'execute',
          },
          execution: {
            runId,
            observation: {
              schema: ARTIFACT_RUNTIME_SCHEMA,
              runId,
              index: '0',
              domain: 'event',
              time: '0',
              stateDigest,
            },
          },
        }
      : {
          kind: 'captured',
          capturedAt: new Date().toISOString(),
          unknowns: ['empty-graph-inputs'],
        },
    reproducibility: sourceRef ? 'deterministic' : 'unknown',
  })
  await store.putResult(resultRef, stateBytes)

  return {
    runId,
    resultRef,
    graph: executed.graph,
    documents: recordsById,
    documentOutcomes,
    rejected,
  }
}
