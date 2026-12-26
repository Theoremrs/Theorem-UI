// Native HTTP client for Theorem's tracker governance (`/api/tracker/v1/...`)
// and durable media generation (`/api/media/v1/...`) endpoints.
//
// Native first (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0 / 2026-10-31-native-first-product-surface):
// Theorem UI surfaces always invoke typed `/api/...` owners directly and never
// tunnel product reads or mutations through `/mcp`.

import { readProgramRunPart } from '@/lib/program/media-contracts'
import { prepareImageForUpload } from '@/lib/media/prepare-image-upload'
import { bootstrap, cachedCsrfToken } from '@/lib/theorem/client'

export class TrackerApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'TrackerApiError'
    this.status = status
    this.code = code
  }

  get isProtectedWriteDenied(): boolean {
    return this.status === 403 && this.code === 'protected_assessment_write_denied'
  }
}

export type ClientOptions = {
  baseUrl?: string
  csrfToken?: string
  fetchImpl?: typeof fetch
}

function buildHeaders(
  opts: ClientOptions,
  mutating: boolean,
  idempotencyScope?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json',
  }
  if (mutating) {
    headers['content-type'] = 'application/json'
    headers['idempotency-key'] = `${idempotencyScope ?? 'tracker'}:${crypto.randomUUID()}`
    const csrf = opts.csrfToken ?? cachedCsrfToken()
    if (csrf) {
      headers['x-csrf-token'] = csrf
    }
  }
  return headers
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
  opts: ClientOptions,
): Promise<T> {
  if (path.startsWith('/mcp')) {
    throw new Error('Native Theorem UI clients must not route product calls through /mcp')
  }
  const fetcher = opts.fetchImpl ?? fetch
  const url = `${opts.baseUrl ?? ''}${path}`
  let response = await fetcher(url, {
    credentials: 'include',
    ...init,
  })
  // Mutating requests through the same-origin proxy require a live CSRF token;
  // if the session hadn't bootstrapped yet (or rotated), refresh once and retry.
  const method = (init.method ?? 'GET').toUpperCase()
  if (
    response.status === 403 &&
    method !== 'GET' &&
    method !== 'HEAD' &&
    !opts.csrfToken &&
    typeof window !== 'undefined'
  ) {
    try {
      const fresh = await bootstrap(true)
      if (fresh.csrfToken) {
        const retryHeaders = {
          ...((init.headers as Record<string, string> | undefined) ?? {}),
          'x-csrf-token': fresh.csrfToken,
        }
        response = await fetcher(url, {
          credentials: 'include',
          ...init,
          headers: retryHeaders,
        })
      }
    } catch {
      // Fall through to report the original 403 cleanly.
    }
  }
  const text = await response.text()
  let parsed: Record<string, unknown> | null = null
  if (text) {
    try {
      const candidate: unknown = JSON.parse(text)
      if (candidate && typeof candidate === 'object') {
        parsed = candidate as Record<string, unknown>
      }
    } catch {
      parsed = null
    }
  }
  if (!response.ok) {
    const code =
      typeof parsed?.code === 'string'
        ? parsed.code
        : typeof parsed?.error === 'string'
          ? parsed.error
          : `http_${response.status}`
    const plainFallback =
      response.status === 413
        ? 'Image upload was rejected as too large by the server.'
        : text.trim().slice(0, 240)
    const message =
      typeof parsed?.detail === 'string' && parsed.detail.trim()
        ? parsed.detail
        : typeof parsed?.message === 'string' && parsed.message.trim()
          ? parsed.message
          : typeof parsed?.title === 'string' && parsed.title.trim()
            ? parsed.title
            : plainFallback || `Request failed with status ${response.status}`
    throw new TrackerApiError(response.status, code, message)
  }
  if (text && parsed === null) {
    throw new TrackerApiError(
      response.status,
      'invalid_json',
      'Unexpected non-JSON response from Theorem server.',
    )
  }
  return (parsed ?? {}) as T
}

export type ResourceLocationRef = {
  resourceId: string
  revision?: string
  anchor?: string
}

export type AssessmentAuthorityPolicyWire = {
  implementingPrincipals: string[]
  conformanceAssessors: string[]
  acceptanceAssessors: string[]
  rubricAdmins: string[]
}

export type ImplementerClaimWire = {
  claimId: string
  featureId: string
  assignmentId: string
  attemptId: string
  candidateRevision: string
  submittedBy: string
  summary: string
  evidenceRefs: ResourceLocationRef[]
  createdAtMs: number
}

export type OfficialAssessmentWire = {
  assessmentId: string
  featureId: string
  kind: 'specification_conformance' | 'feature_acceptance'
  status: 'unassessed' | 'passed' | 'failed' | 'stale' | 'superseded'
  percent: number
  specId: string
  specRevision: string
  rubricId: string
  rubricRevision: number
  candidateRevision: string
  environment: string
  scope: string
  assessorPrincipal: string
  rationale: string
  evidenceRefs: ResourceLocationRef[]
  supersedes?: string | null
  recordedAtMs: number
}

export type FeatureAttemptWire = {
  attemptId: string
  assignmentId: string
  featureId: string
  runId: string
  continuationId: string
  actorId: string
  candidateRevision: string
  handoffPacketId?: string | null
  settledEffectIds: string[]
  activationCount: number
  status: string
  createdAtMs: number
}

export type MediaAssetWire = {
  assetId: string
  digest: string
  mediaType: string
  byteLength: number
  generationId: string
  modelId: string
  prompt: string
  revisedPrompt?: string | null
  originAssetId?: string | null
  contentUrl: string
}

// An image operation answers with the saved program to review or follow.
// A malformed 202 must never cause a repeat of the provider operation.
async function requestImageRun(path: string, init: RequestInit, opts: ClientOptions) {
  const answer = await requestJson<unknown>(path, init, opts)
  const part = readProgramRunPart(answer)
  if (!part || (part.state === 'started' ? !part.runId : !part.proposalId)) {
    throw new TrackerApiError(502, 'invalid_program_run', 'Expected a saved image program run.')
  }
  return part
}

export function createTrackerClient(opts: ClientOptions = {}) {
  return {
    getPolicy(scopeId: string) {
      return requestJson<{ scopeId: string; policy: AssessmentAuthorityPolicyWire }>(
        `/api/tracker/v1/scopes/${encodeURIComponent(scopeId)}/policy`,
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    putPolicy(scopeId: string, policy: AssessmentAuthorityPolicyWire) {
      return requestJson<{ scopeId: string; policy: AssessmentAuthorityPolicyWire }>(
        `/api/tracker/v1/scopes/${encodeURIComponent(scopeId)}/policy`,
        {
          method: 'PUT',
          headers: buildHeaders(opts, true, `policy:${scopeId}`),
          body: JSON.stringify(policy),
        },
        opts,
      )
    },

    submitClaim(featureId: string, claim: ImplementerClaimWire) {
      return requestJson<{ claim: ImplementerClaimWire }>(
        `/api/tracker/v1/features/${encodeURIComponent(featureId)}/claims`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `claim:${featureId}`),
          body: JSON.stringify(claim),
        },
        opts,
      )
    },

    publishAssessment(
      featureId: string,
      scopeId: string,
      assessment: OfficialAssessmentWire,
    ) {
      return requestJson<{ assessment: OfficialAssessmentWire }>(
        `/api/tracker/v1/features/${encodeURIComponent(featureId)}/assessments`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `assessment:${featureId}`),
          body: JSON.stringify({ scopeId, assessment }),
        },
        opts,
      )
    },

    recordManualMetric(
      metricId: string,
      payload: { value: number; unit: string; rationale?: string },
    ) {
      return requestJson<{ metric: Record<string, unknown> }>(
        `/api/tracker/v1/metrics/${encodeURIComponent(metricId)}/manual`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `metric-manual:${metricId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    recalculateWordCount(
      metricId: string,
      payload: {
        documentText: string
        inputRevision: string
        inputRefs?: ResourceLocationRef[]
      },
    ) {
      return requestJson<{ metric: Record<string, unknown> }>(
        `/api/tracker/v1/metrics/${encodeURIComponent(metricId)}/recalculate-word-count`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `metric-wordcount:${metricId}`),
          body: JSON.stringify({
            documentText: payload.documentText,
            inputRevision: payload.inputRevision,
            inputRefs: payload.inputRefs ?? [],
          }),
        },
        opts,
      )
    },

    transitionMetricSourceMode(
      metricId: string,
      payload: { scopeId: string; newMode: Record<string, unknown>; reason: string },
    ) {
      return requestJson<{ metric: Record<string, unknown> }>(
        `/api/tracker/v1/metrics/${encodeURIComponent(metricId)}/source-mode`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `metric-mode:${metricId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    startFreshAttempt(attempt: FeatureAttemptWire) {
      return requestJson<{ attempt: FeatureAttemptWire }>(
        '/api/tracker/v1/attempts/fresh',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `attempt-fresh:${attempt.attemptId}`),
          body: JSON.stringify(attempt),
        },
        opts,
      )
    },

    resumeAttempt(attemptId: string, newlySettledEffectIds: string[] = []) {
      return requestJson<{ attempt: FeatureAttemptWire }>(
        `/api/tracker/v1/attempts/${encodeURIComponent(attemptId)}/resume`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `attempt-resume:${attemptId}`),
          body: JSON.stringify({ newlySettledEffectIds }),
        },
        opts,
      )
    },

    generateImage(payload: {
      modelId: string
      prompt: string
      size?: string
      aspectRatio?: string
    }) {
      return requestImageRun(
        '/api/media/v1/generate',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, 'media-generate'),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    editImage(payload: {
      modelId: string
      sourceAssetId: string
      prompt: string
    }) {
      return requestImageRun(
        '/api/media/v1/edit',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `media-edit:${payload.sourceAssetId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    listMixedArtifacts() {
      return requestJson<{ artifacts: MixedArtifactWire[] }>(
        '/api/artifacts/v1/mixed',
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    getMixedArtifact(artifactId: string) {
      return requestJson<{ artifact: MixedArtifactWire }>(
        `/api/artifacts/v1/mixed/${encodeURIComponent(artifactId)}`,
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    saveMixedArtifact(payload: {
      artifactId: string
      title?: string
      proceduralSource?: string
      parameters?: Record<string, unknown>
      mergeParameters?: boolean
      expectedRevision?: number
      summary?: string
      addressedFeedbackIds?: string[]
    }) {
      return requestJson<{ artifact: MixedArtifactWire }>(
        '/api/artifacts/v1/mixed',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `artifact-upsert:${payload.artifactId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    replaceArtifactMediaSlot(
      artifactId: string,
      slotId: string,
      payload: {
        assetId: string
        expectedRevision: number
      },
    ) {
      return requestJson<{ artifact: MixedArtifactWire }>(
        `/api/artifacts/v1/mixed/${encodeURIComponent(artifactId)}/slots/${encodeURIComponent(slotId)}`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `artifact-slot:${artifactId}:${slotId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    recordArtifactFeedback(
      artifactId: string,
      payload: {
        summary: string
        issues?: string[]
        slotId?: string
        source?: 'human_review' | 'visual_inspection' | 'page_check' | 'program_evaluator' | 'self_critique'
        status?: 'open' | 'addressed' | 'approved' | 'rejected'
      },
    ) {
      return requestJson<{ artifact: MixedArtifactWire; feedback: ArtifactFeedbackWire }>(
        `/api/artifacts/v1/mixed/${encodeURIComponent(artifactId)}/feedback`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `artifact-feedback:${artifactId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    editArtifactMediaSlot(
      artifactId: string,
      slotId: string,
      payload: {
        modelId: string
        prompt: string
        sourceAssetId?: string
        addressedFeedbackIds?: string[]
      },
    ) {
      return requestImageRun(
        `/api/artifacts/v1/mixed/${encodeURIComponent(artifactId)}/slots/${encodeURIComponent(slotId)}/edit`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `artifact-slot-edit:${artifactId}:${slotId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    listMediaAssets(limit = 48) {
      return requestJson<{
        assets: Array<MediaAssetWire & { contentUrl: string; previewUrl: string }>
      }>(
        `/api/media/v1/assets?limit=${encodeURIComponent(String(limit))}`,
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    async uploadMediaAsset(
      file: Blob | File,
      params: {
        artifactId?: string
        slotId?: string
        filename?: string
        /** Save it to the library too. Left out, the server keeps it as a working file. */
        library?: boolean
      } = {},
    ) {
      const prepared = await prepareImageForUpload(file, params.filename)
      const search = new URLSearchParams()
      if (params.artifactId) search.set('artifactId', params.artifactId)
      if (params.slotId) search.set('slotId', params.slotId)
      if (prepared.filename) search.set('filename', prepared.filename)
      if (params.library !== undefined)
        search.set('library', String(params.library))
      const qs = search.toString()
      const headers = buildHeaders(
        opts,
        true,
        `media-upload:${params.artifactId ?? 'raw'}:${params.slotId ?? 'slot'}`,
      )
      headers['content-type'] = prepared.contentType || 'image/png'
      return requestJson<{
        asset: MediaAssetWire
        contentUrl: string
        artifact?: MixedArtifactWire
        slotId?: string
      }>(
        `/api/media/v1/assets/upload${qs ? `?${qs}` : ''}`,
        {
          method: 'POST',
          headers,
          body: prepared.blob,
        },
        opts,
      )
    },

    getImageCapability(modelId: string) {
      return requestJson<{ capability: ReconciledImageCapabilityWire }>(
        `/api/media/v1/capabilities/${modelId.split('/').map(encodeURIComponent).join('/')}`,
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    listSpatialScenes() {
      return requestJson<{ scenes: SpatialSceneWire[] }>(
        '/api/media/v1/conditioning/scenes',
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    getSpatialScene(sceneId: string) {
      return requestJson<{ scene: SpatialSceneWire }>(
        `/api/media/v1/conditioning/scenes/${encodeURIComponent(sceneId)}`,
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    saveSpatialScene(payload: {
      sceneId: string
      title?: string
      authoritativeKind: 'cad_architecture' | 'fictional_articulated_rig' | 'generic_scene'
      coordinateFrame?: 'right_handed_y_up_meters' | 'right_handed_z_up_meters'
      nativeSourceRef?: string
      editableParameters?: Record<string, unknown>
      expectedRevision?: number
    }) {
      return requestJson<{ scene: SpatialSceneWire }>(
        '/api/media/v1/conditioning/scenes',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `spatial-scene:${payload.sceneId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    renderSpatialScene(
      sceneId: string,
      payload: {
        camera?: SpatialCameraWire
        passes?: SpatialPassKindWire[]
        exportGltf?: boolean
      } = {},
    ) {
      return requestJson<SpatialRenderBundleWire>(
        `/api/media/v1/conditioning/scenes/${encodeURIComponent(sceneId)}/render`,
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `spatial-render:${sceneId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    executeSpatialConditioning(payload: {
      sceneId: string
      sceneRevision?: number
      camera?: SpatialCameraWire
      requestedMode: ConditioningModeWire
      authorizedDowngradeMode?: ConditioningModeWire | null
      modelId: string
      prompt: string
      aspectRatio?: string
      requiredReferenceIds?: string[]
      optionalReferenceIds?: string[]
      spatialPasses?: SpatialPassWire[]
      providerOptions?: Record<string, unknown>
      seed?: number
      targetArtifactId?: string
      targetSlotId?: string
    }) {
      return requestJson<{
        receipt: ConditioningReceiptWire
        artifact?: MixedArtifactWire
      }>(
        '/api/media/v1/conditioning/execute',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `spatial-exec:${payload.sceneId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    recordPortraitParticipantReview(payload: {
      referenceId: string
      candidateAssetIds: string[]
      preferredCandidateAssetId?: string
      feelsRepresentative: boolean
      qualitativeNotes: string
    }) {
      return requestJson<{ review: PortraitParticipantReviewWire }>(
        '/api/media/v1/conditioning/reviews',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `portrait-review:${payload.referenceId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    getLearningPolicy() {
      return requestJson<{ policy: TenantLearningPolicyWire }>(
        '/api/media/v1/conditioning/learning-policy',
        { method: 'GET', headers: buildHeaders(opts, false) },
        opts,
      )
    },

    updateLearningPolicy(payload: {
      experienceOptOut: boolean
      allowPrivatePortraitTraining?: boolean
    }) {
      return requestJson<{ policy: TenantLearningPolicyWire }>(
        '/api/media/v1/conditioning/learning-policy',
        {
          method: 'PUT',
          headers: buildHeaders(opts, true, 'learning-policy'),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    rebuildVisualCadrs(payload: {
      artifactId: string
      widthMm: number
      heightMm: number
      thicknessMm: number
      holeDiameterMm: number
    }) {
      return requestJson<VisualCadRebuildWire>(
        '/api/artifacts/v1/visual/cadrs/rebuild',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-cadrs:${payload.artifactId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    renderVisualVega(payload: { artifactId: string; selectedCategory: string }) {
      return requestJson<VisualVegaSignalWire>(
        '/api/artifacts/v1/visual/vega/render',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-vega:${payload.artifactId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    queryVisualDatashaderViewport(payload: {
      artifactId: string
      viewportSeq: number
      bounds: [number, number, number, number]
    }) {
      return requestJson<VisualDatashaderViewportWire>(
        '/api/artifacts/v1/visual/datashader/viewport',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-ds:${payload.artifactId}:${payload.viewportSeq}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    renderVisualPoster(payload: {
      artifactId: string
      revision: number
      title: string
      roofSpanMm: number
      heroAssetId: string | null
      previousRoofSpanMm: number
    }) {
      return requestJson<VisualAtlasCompositeWire>(
        '/api/artifacts/v1/visual/poster/render',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-poster:${payload.artifactId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    adoptVisualMethodGeneration(payload: {
      artifactId: string
      candidateId: string
      qualified: boolean
    }) {
      return requestJson<{ ordinal: number; activeDigest: string; idempotentReplay?: boolean }>(
        '/api/artifacts/v1/visual/generations/adopt',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-hg-adopt:${payload.candidateId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    restoreVisualMethodGeneration(payload: { artifactId: string; targetOrdinal: number }) {
      return requestJson<{ ordinal: number; activeDigest: string; restoredFromOrdinal: number }>(
        '/api/artifacts/v1/visual/generations/restore',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-hg-restore:${payload.targetOrdinal}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },

    exportShareSafeVisualMethod(payload: { artifactId: string }) {
      return requestJson<{
        packageId: string
        license: string
        privateEvidenceStripped: boolean
        containsPrivateMediaBytes: boolean
      }>(
        '/api/artifacts/v1/visual/generations/export-share-safe',
        {
          method: 'POST',
          headers: buildHeaders(opts, true, `visual-hg-export:${payload.artifactId}`),
          body: JSON.stringify(payload),
        },
        opts,
      )
    },
  }
}

export type SpatialPassKindWire =
  | 'shaded_scene'
  | 'depth'
  | 'normal'
  | 'silhouette'
  | 'edges'
  | 'object_region'
  | 'pose_landmarks'

export type SpatialCameraWire = {
  cameraId: string
  revision: number
  position: [number, number, number]
  target: [number, number, number]
  up: [number, number, number]
  projection:
    | { kind: 'perspective'; fov_y_deg: number }
    | { kind: 'orthographic'; height_m: number }
  extent: [number, number]
  crop?: [number, number, number, number] | null
  nearM: number
  farM: number
  exposureEv?: number
}

export type SpatialSceneWire = {
  sceneId: string
  tenantId: string
  revision: number
  title: string
  authoritativeKind: 'cad_architecture' | 'fictional_articulated_rig' | 'generic_scene'
  coordinateFrame: 'right_handed_y_up_meters' | 'right_handed_z_up_meters'
  nativeSourceRef?: string | null
  editableParameters: Record<string, unknown>
  gltfProjectionAssetId?: string | null
  updatedAtMs: number
}

export type SpatialPassWire = {
  passId: string
  kind: SpatialPassKindWire
  assetId: string
  contentUrl?: string
  sceneId: string
  sceneRevision: number
  cameraId: string
  cameraRevision: number
  coordinateFrame: string
  extent: [number, number]
  semanticTag: string
}

export type ContactPlausibilityWire = {
  sceneId: string
  sceneRevision: number
  preset: string
  pelvisToSeatClearanceM?: number | null
  leftFootToFloorM: number
  rightFootToFloorM: number
  maxPenetrationDepthM: number
  seatContactSupported: boolean
  floorContactSupported: boolean
  unsupportedFloating: boolean
  penetrationDetected: boolean
  centerOfMassOverSupport: boolean
  physicsSimulated: boolean
  unsupportedPhysicsNotes?: string[]
  diagnostics?: string[]
}

export type SpatialRenderBundleWire = {
  scene: SpatialSceneWire
  camera: SpatialCameraWire
  passes: SpatialPassWire[]
  gltfAssetId?: string | null
  gltfRoundtripVerified?: boolean
  contactPlausibility?: ContactPlausibilityWire | null
  paidInferenceInvoked: boolean
}

export type ConditioningModeWire =
  | { mode: 'deterministic' }
  | { mode: 'reference_only' }
  | { mode: 'dedicated_structural'; required_channels: string[] }
  | { mode: 'combined'; required_channels: string[] }

export type ReconciledImageCapabilityWire = {
  modelId: string
  providerSlug: string
  supportsGeneration: boolean
  supportsReferenceEditing: boolean
  effectiveMaxReferences: number
  verifiedStructuralControls: string[]
  supportsCombinedMode: boolean
  discrepancies: Array<{
    field: string
    publicCatalogValue: string
    endpointValue: string
    reconciledValue: string
  }>
  adapterRevision: string
}

export type ConditioningReceiptWire = {
  receiptId: string
  requestId: string
  tenantId: string
  sceneId: string
  sceneRevision: number
  cameraId: string
  cameraRevision: number
  requestedMode: ConditioningModeWire
  effectiveMode?: ConditioningModeWire | null
  downgraded: boolean
  provider: string
  modelId: string
  adapterRevision: string
  effectiveMaxReferences: number
  controlConsumed?: boolean
  outputAssetId?: string | null
  outputByteLength?: number | null
  estimatedCostUsd: number
  errorKind?: string | null
  errorDetail?: string | null
  finishReason?: string | null
  adherenceAssessed: boolean
  staleFenced: boolean
  learningEligible: boolean
  createdAtMs: number
}

export type PortraitParticipantReviewWire = {
  reviewId: string
  tenantId: string
  participantPrincipal: string
  referenceId: string
  candidateAssetIds: string[]
  preferredCandidateAssetId?: string | null
  feelsRepresentative: boolean
  qualitativeNotes: string
  createdAtMs: number
}

export type TenantLearningPolicyWire = {
  tenantId: string
  experienceOptOut: boolean
  allowPrivatePortraitTraining: boolean
  updatedAtMs: number
}

export type ArtifactFeedbackWire = {
  feedbackId: string
  artifactRevision: number
  slotId?: string | null
  source: 'human_review' | 'visual_inspection' | 'page_check' | 'program_evaluator' | 'self_critique'
  status: 'open' | 'addressed' | 'approved' | 'rejected'
  summary: string
  issues: string[]
  authorPrincipal: string
  createdAtMs: number
  addressedByRevision?: number | null
}

export type ArtifactRevisionWire = {
  revision: number
  changeKind: string
  summary: string
  slotId?: string | null
  assetId?: string | null
  originAssetId?: string | null
  actor: string
  recordedAtMs: number
}

export type MixedArtifactWire = {
  artifactId: string
  tenantId: string
  title: string
  proceduralSource: string
  parameters: Record<string, unknown>
  mediaSlots: Record<
    string,
    {
      slotId: string
      assetId: string
      generationId: string
      prompt: string
    }
  >
  revision: number
  feedback?: ArtifactFeedbackWire[]
  revisionHistory?: ArtifactRevisionWire[]
}

export type VisualCadRebuildWire = {
  widthMm: number
  heightMm: number
  thicknessMm: number
  holeDiameterMm: number
  volumeMm3: number
  orthographicSvg: string
  ronSourceRetained: boolean
}

export type VisualVegaSignalWire = {
  selectedCategory: string
  filteredTotal: number
  staticExportTotal: number
  datasetDigest: string
  svg: string
}

export type VisualDatashaderViewportWire = {
  viewportSeq: number
  bounds: [number, number, number, number]
  totalCount: number
  maxBinWeight: number
  bins: Array<{ gx: number; gy: number; count: number; weight: number }>
  svgPreview?: string
}

export type VisualAtlasCompositeWire = {
  renderedRevision: number
  posterSvg: string
  fictionalCopyLabeled: boolean
  cadProjectionLabelMm: string
  neuralHeroStale: boolean
  providerCallsIssued: number
}
