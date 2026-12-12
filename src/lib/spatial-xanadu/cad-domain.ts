// SOURCING: SSX 1.0 §2, §4 (SSX10-R01..02, R06..R11; SSX10-A02, A05, A08).
// Authoritative parametric CAD & causal computational graph domain owner:
// - Canonical source JSON, SHA-256 content digests, and opaque revisions
// - Persistent topological subentity naming (`face:...`) with exact, remapped,
//   ambiguous, and missing resolution states (never nearest-geometry retargeting!)
// - Real 3D indexed triangle mesh generation for frameless CAD bodies
// - Typed ports (`Input`, `Transformation`, `Output`), validated connections,
//   fenced revision-checked edits, and explicit causal execution (`RUN`).

import { canonicalJsonString, sha256Hex } from './sha256'
import {
  evaluateCadrsSolidSync,
  getCadrsWasmStatus,
  isCadrsWasmReady,
  resolveCadrsSelectorSync,
} from './cadrs-wasm'
import type { CadrsEvaluatedSolid, CadrsEvaluatedSubentity } from './cadrs-wasm'
import type { Vec3 } from './spatial-core'
import { vec3Cross, vec3Dot, vec3Length, vec3Normalize, vec3Sub } from './spatial-core'

export type CadSolidKind =
  | 'flange-bracket'
  | 'threaded-spool'
  | 'boolean-merge'

export type CadParameters = {
  width: number
  depth: number
  height: number
  boreRadius: number
  chamfer: boolean
  stiffenerRib: boolean
  splitTopFace?: boolean
  threadTurns?: number
  scaleFactor?: number
}

export type CadSubentityRecord = {
  selector: string
  kind: 'face' | 'edge'
  label: string
  featureOrigin: string
  normalApprox: Vec3
  areaApprox: number
  /** Persistent CADrs `FaceName` when evaluated through `cadrs_kernel`. */
  cadrsFaceName?: unknown
  semanticAlias?: string
}

export type CadCanonicalObject = {
  schema: 'theorem.cad-solid/1'
  objectId: string
  name: string
  solidKind: CadSolidKind
  declaredUnit: 'mm' | 'm' | 'wu'
  /** Kernel backing this evaluated B-rep (`cadrs_kernel/default` when Wasm is initialized). */
  kernelName?: string
  /**
   * Set when `kernelName` is `parametric-fallback`: why the CADrs kernel did not evaluate
   * this revision. Fallback selectors and volumes differ from the kernel's, so callers
   * show this rather than treat the two as the same.
   */
  kernelFallbackReason?: string
  /** Requested features the CADrs kernel could not build into this revision's solid. */
  kernelDiagnostics?: readonly string[]
  /** Domain-local transform (identity unless explicitly edited by a domain transform command). */
  objectTransform: [
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
  ]
  parameters: CadParameters
  revision: string
  revisionCounter: number
  sourceJson: string
  sourceSha256: string
  subentities: readonly CadSubentityRecord[]
  /** Optional lineage aliases for owner-supported topological remapping vs ambiguous split. */
  subentityHistory: Readonly<
    Record<
      string,
      | { status: 'remapped'; to: string; previousFaceName?: unknown }
      | {
          status: 'ambiguous'
          candidates: readonly string[]
          previousFaceName?: unknown
        }
      | { status: 'removed'; previousFaceName?: unknown }
    >
  >
  analyticalVolume: number
  aabbLocal: { min: Vec3; max: Vec3 }
}

export type CadGeneratedMesh = {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  /** Per-triangle subentity selector index into `triangleSelectors`. */
  triangleSubentityIndex: Uint16Array
  triangleSelectors: readonly string[]
  creaseSegmentPositions: Float32Array
  triangleCount: number
  aabb: { min: Vec3; max: Vec3 }
}

export const IDENTITY_MAT4: CadCanonicalObject['objectTransform'] = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]

function computeSubentities(
  kind: CadSolidKind,
  p: CadParameters,
): CadSubentityRecord[] {
  const list: CadSubentityRecord[] = []
  if (p.splitTopFace) {
    list.push(
      {
        selector: 'face:base-top-left',
        kind: 'face',
        label: 'Top face (left split)',
        featureOrigin: 'extrude:base+split',
        normalApprox: [0, 0, 1],
        areaApprox: p.width * p.depth * 0.5,
      },
      {
        selector: 'face:base-top-right',
        kind: 'face',
        label: 'Top face (right split)',
        featureOrigin: 'extrude:base+split',
        normalApprox: [0, 0, 1],
        areaApprox: p.width * p.depth * 0.5,
      },
    )
  } else {
    list.push({
      selector: 'face:base-top',
      kind: 'face',
      label: 'Base top planar face',
      featureOrigin: 'extrude:base',
      normalApprox: [0, 0, 1],
      areaApprox: p.width * p.depth,
    })
  }
  list.push(
    {
      selector: 'face:base-bottom',
      kind: 'face',
      label: 'Base bottom datum face',
      featureOrigin: 'extrude:base',
      normalApprox: [0, 0, -1],
      areaApprox: p.width * p.depth,
    },
    {
      selector: 'face:base-front',
      kind: 'face',
      label: 'Front wall face',
      featureOrigin: 'extrude:base',
      normalApprox: [0, -1, 0],
      areaApprox: p.width * p.height * 0.35,
    },
    {
      selector: 'face:base-back',
      kind: 'face',
      label: 'Back wall face',
      featureOrigin: 'extrude:base',
      normalApprox: [0, 1, 0],
      areaApprox: p.width * p.height * 0.35,
    },
    {
      selector: 'face:base-left',
      kind: 'face',
      label: 'Left wall face',
      featureOrigin: 'extrude:base',
      normalApprox: [-1, 0, 0],
      areaApprox: p.depth * p.height * 0.35,
    },
    {
      selector: 'face:base-right',
      kind: 'face',
      label: 'Right wall face',
      featureOrigin: 'extrude:base',
      normalApprox: [1, 0, 0],
      areaApprox: p.depth * p.height * 0.35,
    },
    {
      selector: 'face:cylinder-outer',
      kind: 'face',
      label: kind === 'threaded-spool' ? 'Helical drum barrel' : 'Central boss outer cylinder',
      featureOrigin: 'revolve:boss',
      normalApprox: [1, 0, 0],
      areaApprox: 2 * Math.PI * (p.boreRadius * 1.65) * p.height * 0.65,
    },
    {
      selector: 'face:bore-inner',
      kind: 'face',
      label: 'Central bore cylindrical face',
      featureOrigin: 'cut:bore',
      normalApprox: [-1, 0, 0],
      areaApprox: 2 * Math.PI * p.boreRadius * p.height,
    },
  )
  if (p.chamfer) {
    list.push({
      selector: 'face:chamfer-rim',
      kind: 'face',
      label: 'Top bore chamfer bevel',
      featureOrigin: 'chamfer:rim-1',
      normalApprox: [0.577, 0, 0.816],
      areaApprox: Math.PI * p.boreRadius * 1.4,
    })
  }
  if (p.stiffenerRib) {
    list.push({
      selector: 'face:stiffener-rib',
      kind: 'face',
      label: 'Front gusset stiffener rib',
      featureOrigin: 'extrude:rib-1',
      normalApprox: [1, 0, 0],
      areaApprox: p.height * p.depth * 0.25,
    })
  }
  return list
}

function computeAnalyticalVolume(
  kind: CadSolidKind,
  p: CadParameters,
): number {
  const scale = p.scaleFactor ?? 1
  const plateH = p.height * 0.32
  const bossH = p.height * 0.68
  const outerR = Math.max(p.boreRadius + 0.6, Math.min(p.width, p.depth) * 0.32)
  const boreVol = Math.PI * p.boreRadius * p.boreRadius * p.height
  if (kind === 'threaded-spool') {
    const flangeVol = 2 * Math.PI * (p.width * 0.48) ** 2 * (p.height * 0.16)
    const coreVol = Math.PI * outerR * outerR * (p.height * 0.68)
    const chamferDelta = p.chamfer ? 0.18 * p.boreRadius : 0
    return Math.max(0.01, (flangeVol + coreVol - boreVol - chamferDelta) * scale ** 3)
  }
  const plateVol = p.width * p.depth * plateH
  const bossVol = Math.PI * outerR * outerR * bossH
  const ribVol = p.stiffenerRib ? plateH * 0.5 * bossH * (p.depth * 0.22) : 0
  const chamferLoss = p.chamfer ? Math.PI * outerR * 0.12 : 0
  return Math.max(
    0.01,
    (plateVol + bossVol + ribVol - boreVol - chamferLoss) * scale ** 3,
  )
}

function computeLocalAabb(p: CadParameters): { min: Vec3; max: Vec3 } {
  const s = p.scaleFactor ?? 1
  const hw = (p.width * s) / 2
  const hd = (p.depth * s) / 2
  const h = p.height * s
  return {
    min: [-hw, -hd, 0],
    max: [hw, hd, h],
  }
}

function canonicalSourcePayload(
  objectId: string,
  name: string,
  solidKind: CadSolidKind,
  declaredUnit: 'mm' | 'm' | 'wu',
  parameters: CadParameters,
  objectTransform: CadCanonicalObject['objectTransform'],
) {
  return canonicalJsonString({
    schema: 'theorem.cad-solid/1',
    objectId,
    name,
    solidKind,
    declaredUnit,
    parameters,
    objectTransform,
  })
}

export const PARAMETRIC_FALLBACK_KERNEL = 'parametric-fallback'

type CadrsEvaluation =
  | { solid: CadrsEvaluatedSolid; fallbackReason?: undefined }
  | { solid: null; fallbackReason: string }

function evaluateThroughCadrsIfReady(
  solidKind: CadSolidKind,
  parameters: CadParameters,
): CadrsEvaluation {
  if (!isCadrsWasmReady()) {
    const status = getCadrsWasmStatus()
    return {
      solid: null,
      fallbackReason:
        status.state === 'failed'
          ? `CADrs kernel failed to load: ${status.error}`
          : status.state === 'loading'
            ? 'CADrs kernel still loading'
            : 'CADrs kernel not loaded',
    }
  }
  try {
    const solid = evaluateCadrsSolidSync({
      solidKind,
      width: parameters.width,
      depth: parameters.depth,
      height: parameters.height,
      boreRadius: parameters.boreRadius,
      chamfer: parameters.chamfer,
      stiffenerRib: parameters.stiffenerRib,
      splitTopFace: Boolean(parameters.splitTopFace),
      scaleFactor: parameters.scaleFactor ?? 1,
    })
    return solid
      ? { solid }
      : { solid: null, fallbackReason: 'CADrs kernel returned no solid' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('CADrs kernel failed to evaluate solid', error)
    return {
      solid: null,
      fallbackReason: `CADrs kernel failed to evaluate: ${message}`,
    }
  }
}

function subentitiesFromCadrs(
  subentities: readonly CadrsEvaluatedSubentity[],
): CadSubentityRecord[] {
  return subentities.map((s) => ({
    selector: s.selector,
    kind: s.kind,
    label: s.label,
    featureOrigin: s.featureOrigin,
    normalApprox: s.normalApprox,
    areaApprox: s.areaApprox,
    cadrsFaceName: s.faceName,
    semanticAlias: s.semanticAlias,
  }))
}

export function createCadCanonicalObject(params: {
  objectId: string
  name: string
  solidKind?: CadSolidKind
  declaredUnit?: 'mm' | 'm' | 'wu'
  parameters?: Partial<CadParameters>
}): CadCanonicalObject {
  const solidKind = params.solidKind ?? 'flange-bracket'
  const declaredUnit = params.declaredUnit ?? 'mm'
  const fullParams: CadParameters = {
    width: 10,
    depth: 8,
    height: 6,
    boreRadius: 1.6,
    chamfer: true,
    stiffenerRib: solidKind === 'flange-bracket',
    threadTurns: solidKind === 'threaded-spool' ? 7 : 0,
    scaleFactor: 1,
    ...params.parameters,
  }
  const sourceJson = canonicalSourcePayload(
    params.objectId,
    params.name,
    solidKind,
    declaredUnit,
    fullParams,
    IDENTITY_MAT4,
  )
  const sourceSha256 = sha256Hex(sourceJson)
  const revisionCounter = 1
  const revision = `rev:${params.objectId}:${revisionCounter}:${sourceSha256.slice(0, 12)}`
  const evaluation = evaluateThroughCadrsIfReady(solidKind, fullParams)
  const cadrs = evaluation.solid
  return {
    schema: 'theorem.cad-solid/1',
    objectId: params.objectId,
    name: params.name,
    solidKind,
    declaredUnit,
    kernelName: cadrs?.kernel ?? PARAMETRIC_FALLBACK_KERNEL,
    kernelFallbackReason: evaluation.fallbackReason,
    kernelDiagnostics: cadrs?.diagnostics.length ? cadrs.diagnostics : undefined,
    objectTransform: [...IDENTITY_MAT4],
    parameters: fullParams,
    revision,
    revisionCounter,
    sourceJson,
    sourceSha256,
    subentities: cadrs
      ? subentitiesFromCadrs(cadrs.subentities)
      : computeSubentities(solidKind, fullParams),
    subentityHistory: {},
    analyticalVolume: cadrs
      ? cadrs.analyticalVolume
      : computeAnalyticalVolume(solidKind, fullParams),
    aabbLocal: cadrs
      ? { min: cadrs.aabbLocalMin, max: cadrs.aabbLocalMax }
      : computeLocalAabb(fullParams),
  }
}

export type SubentityResolution =
  | { status: 'exact'; selector: string; record: CadSubentityRecord }
  | {
      status: 'remapped'
      requestedSelector: string
      selector: string
      record: CadSubentityRecord
    }
  | {
      status: 'ambiguous'
      requestedSelector: string
      candidates: readonly string[]
    }
  | { status: 'missing'; requestedSelector: string }

/**
 * Resolves a persistent CAD subentity selector honestly without ever falling back
 * to nearest triangle/face geometry (SSX10-R09, SSX10-A05).
 */
export function resolveCadSubentity(
  object: CadCanonicalObject,
  selector: string,
): SubentityResolution {
  const normalizedSelector =
    selector === 'face:chamfer-bevel' ? 'face:chamfer-rim' : selector
  const exact = object.subentities.find(
    (s) => s.selector === normalizedSelector || s.selector === selector,
  )
  if (exact) return { status: 'exact', selector: exact.selector, record: exact }

  const hist =
    object.subentityHistory[normalizedSelector] ??
    object.subentityHistory[selector]
  if (hist?.status === 'remapped') {
    const target = object.subentities.find((s) => s.selector === hist.to)
    if (target) {
      return {
        status: 'remapped',
        requestedSelector: selector,
        selector: target.selector,
        record: target,
      }
    }
  }

  // Consult `cadrs_kernel::naming::resolve` when a previous persistent `FaceName` was recorded.
  if (
    isCadrsWasmReady() &&
    hist?.previousFaceName !== undefined &&
    object.subentities.some((s) => s.cadrsFaceName !== undefined)
  ) {
    const cadrsSubs: CadrsEvaluatedSubentity[] = object.subentities
      .filter((s) => s.cadrsFaceName !== undefined)
      .map((s) => ({
        selector: s.selector,
        faceName: s.cadrsFaceName,
        semanticAlias: s.semanticAlias ?? s.selector,
        kind: s.kind,
        label: s.label,
        featureOrigin: s.featureOrigin,
        normalApprox: s.normalApprox,
        areaApprox: s.areaApprox,
      }))
    const cadrsRes = resolveCadrsSelectorSync({
      targetSelector: normalizedSelector,
      previousFaceName: hist.previousFaceName,
      currentSubentities: cadrsSubs,
    })
    if (cadrsRes?.status === 'remapped' && cadrsRes.resolvedSelector) {
      const target = object.subentities.find(
        (s) => s.selector === cadrsRes.resolvedSelector,
      )
      if (target) {
        return {
          status: 'remapped',
          requestedSelector: selector,
          selector: target.selector,
          record: target,
        }
      }
    }
    if (cadrsRes?.status === 'ambiguous') {
      return {
        status: 'ambiguous',
        requestedSelector: selector,
        candidates: cadrsRes.candidates,
      }
    }
    if (cadrsRes?.status === 'missing') {
      return { status: 'missing', requestedSelector: selector }
    }
  }

  if (hist?.status === 'ambiguous') {
    return {
      status: 'ambiguous',
      requestedSelector: selector,
      candidates: hist.candidates,
    }
  }
  return { status: 'missing', requestedSelector: selector }
}

/**
 * Direct canonical CAD mutation (used by owner operations and rebuild fixtures).
 * Tracks removed or split persistent subentity names accurately.
 */
export function mutateCadObjectCanonical(
  current: CadCanonicalObject,
  patch: {
    parameters?: Partial<CadParameters>
    objectTransform?: CadCanonicalObject['objectTransform']
    renameSubentity?: { from: string; to: string }
  },
): CadCanonicalObject {
  const nextParams: CadParameters = {
    ...current.parameters,
    ...patch.parameters,
  }
  const nextTransform = patch.objectTransform ?? current.objectTransform
  const evaluation = evaluateThroughCadrsIfReady(current.solidKind, nextParams)
  const cadrs = evaluation.solid
  const nextSubentities = cadrs
    ? subentitiesFromCadrs(cadrs.subentities)
    : computeSubentities(current.solidKind, nextParams)
  const nextHistory = { ...current.subentityHistory }

  if (!current.parameters.splitTopFace && nextParams.splitTopFace) {
    const prevTop = current.subentities.find((s) => s.selector === 'face:base-top')
    nextHistory['face:base-top'] = {
      status: 'ambiguous',
      candidates: ['face:base-top-left', 'face:base-top-right'],
      previousFaceName: prevTop?.cadrsFaceName,
    }
  }
  for (const prev of current.subentities) {
    if (!nextSubentities.some((s) => s.selector === prev.selector)) {
      if (!(prev.selector in nextHistory)) {
        nextHistory[prev.selector] = {
          status: 'removed',
          previousFaceName: prev.cadrsFaceName,
        }
      }
    }
  }
  if (patch.renameSubentity) {
    const prevFrom = current.subentities.find(
      (s) => s.selector === patch.renameSubentity!.from,
    )
    nextHistory[patch.renameSubentity.from] = {
      status: 'remapped',
      to: patch.renameSubentity.to,
      previousFaceName: prevFrom?.cadrsFaceName,
    }
  }

  const sourceJson = canonicalSourcePayload(
    current.objectId,
    current.name,
    current.solidKind,
    current.declaredUnit,
    nextParams,
    nextTransform,
  )
  const sourceSha256 = sha256Hex(sourceJson)
  const revisionCounter = current.revisionCounter + 1
  const revision = `rev:${current.objectId}:${revisionCounter}:${sourceSha256.slice(0, 12)}`

  return {
    ...current,
    kernelName: cadrs?.kernel ?? PARAMETRIC_FALLBACK_KERNEL,
    kernelFallbackReason: evaluation.fallbackReason,
    kernelDiagnostics: cadrs?.diagnostics.length ? cadrs.diagnostics : undefined,
    parameters: nextParams,
    objectTransform: [...nextTransform],
    revision,
    revisionCounter,
    sourceJson,
    sourceSha256,
    subentities: nextSubentities,
    subentityHistory: nextHistory,
    analyticalVolume: cadrs
      ? cadrs.analyticalVolume
      : computeAnalyticalVolume(current.solidKind, nextParams),
    aabbLocal: cadrs
      ? { min: cadrs.aabbLocalMin, max: cadrs.aabbLocalMax }
      : computeLocalAabb(nextParams),
  }
}

export type FencedSelectionToken = {
  ownerId: 'theorem.cad-domain'
  objectId: string
  modelRevision: string
  viewId: string
  surfaceInstanceId: string
  presentedFrameId: string
  cameraGeneration: number
  subentitySelector?: string
}

export type FencedEditOutcome =
  | {
      outcome: 'applied'
      expectedRevision: string
      newRevision: string
      resolvedSelector: string | null
      rawNativeCode: 'OK_APPLIED'
      updatedObject: CadCanonicalObject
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
 * Applies a fenced CAD domain edit, validating exact revision, active view mount,
 * camera freshness, and persistent subentity resolution before mutating canonical state
 * (SSX10-R09, R10, R11; SSX10-A05).
 */
export function applyFencedCadDomainEdit(params: {
  current: CadCanonicalObject
  expectedRevision: string
  subentitySelector?: string
  activeSurfaceInstanceIds?: ReadonlySet<string>
  selectionSurfaceInstanceId?: string
  currentCameraGeneration?: number
  selectionCameraGeneration?: number
  requireCameraFreshness?: boolean
  parameterPatch: Partial<CadParameters>
}): FencedEditOutcome {
  const { current, expectedRevision } = params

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

  if (expectedRevision !== current.revision) {
    // Also inspect whether the referenced subentity disappeared so raw native diagnostics record both.
    const subCheck = params.subentitySelector
      ? resolveCadSubentity(current, params.subentitySelector)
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
      message: `Expected revision "${expectedRevision}" does not match current "${current.revision}".`,
      resolvedSelector: null,
    }
  }

  let resolvedSelector: string | null = null
  if (params.subentitySelector) {
    const res = resolveCadSubentity(current, params.subentitySelector)
    if (res.status === 'missing') {
      return {
        outcome: 'rejected',
        expectedRevision,
        reasonCode: 'selector_missing',
        rawNativeCode: 'ERR_CAD_TOPOLOGY_SUBENTITY_NOT_FOUND',
        message: `Persistent subentity "${params.subentitySelector}" no longer exists on "${current.objectId}".`,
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

  const updatedObject = mutateCadObjectCanonical(current, {
    parameters: params.parameterPatch,
  })
  return {
    outcome: 'applied',
    expectedRevision,
    newRevision: updatedObject.revision,
    resolvedSelector,
    rawNativeCode: 'OK_APPLIED',
    updatedObject,
  }
}

/**
 * Builds a real 3D indexed triangle mesh + crease lines + per-triangle persistent
 * subentity tags in Z-up coordinates for frameless CAD presentation and exact picking (SSX10-R07, R09).
 */
export function buildCadSolidMesh(
  object: CadCanonicalObject,
  radialSegments = 28,
): CadGeneratedMesh {
  const cadrs = evaluateThroughCadrsIfReady(
    object.solidKind,
    object.parameters,
  ).solid
  if (cadrs && cadrs.triangleCount > 0) {
    return {
      positions: cadrs.positions,
      normals: cadrs.normals,
      indices: cadrs.indices,
      triangleSubentityIndex: cadrs.triangleSubentityIndex,
      triangleSelectors: cadrs.triangleSelectors,
      creaseSegmentPositions: cadrs.creaseSegmentPositions,
      triangleCount: cadrs.triangleCount,
      aabb: { min: cadrs.aabbLocalMin, max: cadrs.aabbLocalMax },
    }
  }
  const p = object.parameters
  const s = p.scaleFactor ?? 1
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const triSelectorIdx: number[] = []
  const creases: number[] = []

  const selectorList: string[] = []
  const selectorMap = new Map<string, number>()
  const tagOf = (sel: string): number => {
    let idx = selectorMap.get(sel)
    if (idx === undefined) {
      idx = selectorList.length
      selectorList.push(sel)
      selectorMap.set(sel, idx)
    }
    return idx
  }

  const pushQuad = (
    a: Vec3,
    b: Vec3,
    c: Vec3,
    d: Vec3,
    normal: Vec3,
    selector: string,
  ) => {
    const base = positions.length / 3
    for (const v of [a, b, c, d]) {
      positions.push(v[0] * s, v[1] * s, v[2] * s)
      normals.push(normal[0], normal[1], normal[2])
    }
    const tag = tagOf(selector)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    triSelectorIdx.push(tag, tag)
  }

  const pushCrease = (a: Vec3, b: Vec3) => {
    creases.push(a[0] * s, a[1] * s, a[2] * s, b[0] * s, b[1] * s, b[2] * s)
  }

  const hw = p.width / 2
  const hd = p.depth / 2
  const H = p.height
  const plateH = object.solidKind === 'threaded-spool' ? H * 0.16 : H * 0.32
  const outerR = Math.max(p.boreRadius + 0.5, Math.min(p.width, p.depth) * 0.32)
  const innerR = Math.min(outerR - 0.25, Math.max(0.25, p.boreRadius))

  if (object.solidKind !== 'threaded-spool') {
    // Base mounting flange block [-hw..hw] x [-hd..hd] x [0..plateH]
    if (p.splitTopFace) {
      pushQuad(
        [-hw, -hd, plateH],
        [0, -hd, plateH],
        [0, hd, plateH],
        [-hw, hd, plateH],
        [0, 0, 1],
        'face:base-top-left',
      )
      pushQuad(
        [0, -hd, plateH],
        [hw, -hd, plateH],
        [hw, hd, plateH],
        [0, hd, plateH],
        [0, 0, 1],
        'face:base-top-right',
      )
    } else {
      pushQuad(
        [-hw, -hd, plateH],
        [hw, -hd, plateH],
        [hw, hd, plateH],
        [-hw, hd, plateH],
        [0, 0, 1],
        'face:base-top',
      )
    }
    pushQuad(
      [-hw, hd, 0],
      [hw, hd, 0],
      [hw, -hd, 0],
      [-hw, -hd, 0],
      [0, 0, -1],
      'face:base-bottom',
    )
    pushQuad(
      [-hw, -hd, 0],
      [hw, -hd, 0],
      [hw, -hd, plateH],
      [-hw, -hd, plateH],
      [0, -1, 0],
      'face:base-front',
    )
    pushQuad(
      [hw, hd, 0],
      [-hw, hd, 0],
      [-hw, hd, plateH],
      [hw, hd, plateH],
      [0, 1, 0],
      'face:base-back',
    )
    pushQuad(
      [-hw, hd, 0],
      [-hw, -hd, 0],
      [-hw, -hd, plateH],
      [-hw, hd, plateH],
      [-1, 0, 0],
      'face:base-left',
    )
    pushQuad(
      [hw, -hd, 0],
      [hw, hd, 0],
      [hw, hd, plateH],
      [hw, -hd, plateH],
      [1, 0, 0],
      'face:base-right',
    )

    // Base block crease outline
    const cornersBottom: [Vec3, Vec3, Vec3, Vec3] = [
      [-hw, -hd, 0],
      [hw, -hd, 0],
      [hw, hd, 0],
      [-hw, hd, 0],
    ]
    const cornersTop: [Vec3, Vec3, Vec3, Vec3] = [
      [-hw, -hd, plateH],
      [hw, -hd, plateH],
      [hw, hd, plateH],
      [-hw, hd, plateH],
    ]
    for (const [i, next] of [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 0],
    ] as const) {
      pushCrease(cornersBottom[i], cornersBottom[next])
      pushCrease(cornersTop[i], cornersTop[next])
      pushCrease(cornersBottom[i], cornersTop[i])
    }

    // Optional front gusset stiffener rib
    if (p.stiffenerRib) {
      const ribHalfW = Math.max(0.25, p.width * 0.05)
      const ribY0 = -hd * 0.92
      const ribY1 = -outerR * 0.8
      const ribZ1 = H * 0.85
      pushQuad(
        [ribHalfW, ribY0, plateH],
        [ribHalfW, ribY1, plateH],
        [ribHalfW, ribY1, ribZ1],
        [ribHalfW, ribY0, plateH + 0.35],
        [1, 0, 0],
        'face:stiffener-rib',
      )
      pushQuad(
        [-ribHalfW, ribY1, plateH],
        [-ribHalfW, ribY0, plateH],
        [-ribHalfW, ribY0, plateH + 0.35],
        [-ribHalfW, ribY1, ribZ1],
        [-1, 0, 0],
        'face:stiffener-rib',
      )
      pushQuad(
        [-ribHalfW, ribY0, plateH + 0.35],
        [ribHalfW, ribY0, plateH + 0.35],
        [ribHalfW, ribY1, ribZ1],
        [-ribHalfW, ribY1, ribZ1],
        [0, -0.707, 0.707],
        'face:stiffener-rib',
      )
    }
  }

  // Cylindrical central boss / helical spool + inner bore + optional chamfer rim
  const segs = Math.max(12, radialSegments)
  const zTop = p.chamfer ? H - 0.45 : H
  const chamferOuterR = p.chamfer ? Math.max(innerR + 0.15, outerR - 0.4) : outerR
  const zBossStart = object.solidKind === 'threaded-spool' ? 0 : plateH

  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2
    const a1 = ((i + 1) / segs) * Math.PI * 2
    const c0 = Math.cos(a0)
    const s0 = Math.sin(a0)
    const c1 = Math.cos(a1)
    const s1 = Math.sin(a1)
    const nMid: Vec3 = [Math.cos((a0 + a1) * 0.5), Math.sin((a0 + a1) * 0.5), 0]

    // Outer cylinder wall
    pushQuad(
      [outerR * c0, outerR * s0, zBossStart],
      [outerR * c1, outerR * s1, zBossStart],
      [outerR * c1, outerR * s1, zTop],
      [outerR * c0, outerR * s0, zTop],
      nMid,
      'face:cylinder-outer',
    )

    // Inner bore cylinder wall
    pushQuad(
      [innerR * c1, innerR * s1, 0],
      [innerR * c0, innerR * s0, 0],
      [innerR * c0, innerR * s0, H],
      [innerR * c1, innerR * s1, H],
      [-nMid[0], -nMid[1], 0],
      'face:bore-inner',
    )

    if (p.chamfer) {
      // Chamfer bevel ring from (outerR, zTop) -> (chamferOuterR, H)
      const bevelN = vec3Normalize([nMid[0] * 0.65, nMid[1] * 0.65, 0.76])
      pushQuad(
        [outerR * c0, outerR * s0, zTop],
        [outerR * c1, outerR * s1, zTop],
        [chamferOuterR * c1, chamferOuterR * s1, H],
        [chamferOuterR * c0, chamferOuterR * s0, H],
        bevelN,
        'face:chamfer-rim',
      )
      // Annular top cap inside chamfer
      pushQuad(
        [chamferOuterR * c0, chamferOuterR * s0, H],
        [chamferOuterR * c1, chamferOuterR * s1, H],
        [innerR * c1, innerR * s1, H],
        [innerR * c0, innerR * s0, H],
        [0, 0, 1],
        'face:chamfer-rim',
      )
    } else {
      pushQuad(
        [outerR * c0, outerR * s0, H],
        [outerR * c1, outerR * s1, H],
        [innerR * c1, innerR * s1, H],
        [innerR * c0, innerR * s0, H],
        [0, 0, 1],
        'face:base-top',
      )
    }

    pushCrease(
      [outerR * c0, outerR * s0, H],
      [outerR * c1, outerR * s1, H],
    )
    pushCrease(
      [innerR * c0, innerR * s0, H],
      [innerR * c1, innerR * s1, H],
    )
    pushCrease(
      [outerR * c0, outerR * s0, zBossStart],
      [outerR * c1, outerR * s1, zBossStart],
    )
  }

  // Spool end flanges + helical thread crease rings for `threaded-spool`
  if (object.solidKind === 'threaded-spool') {
    const flangeR = hw * 0.94
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      const c0 = Math.cos(a0)
      const s0 = Math.sin(a0)
      const c1 = Math.cos(a1)
      const s1 = Math.sin(a1)
      pushQuad(
        [flangeR * c0, flangeR * s0, 0],
        [flangeR * c1, flangeR * s1, 0],
        [flangeR * c1, flangeR * s1, plateH],
        [flangeR * c0, flangeR * s0, plateH],
        [c0, s0, 0],
        'face:base-front',
      )
      pushQuad(
        [flangeR * c0, flangeR * s0, plateH],
        [flangeR * c1, flangeR * s1, plateH],
        [outerR * c1, outerR * s1, plateH],
        [outerR * c0, outerR * s0, plateH],
        [0, 0, 1],
        'face:base-top',
      )
      pushQuad(
        [flangeR * c0, flangeR * s0, H - plateH],
        [flangeR * c1, flangeR * s1, H - plateH],
        [flangeR * c1, flangeR * s1, H],
        [flangeR * c0, flangeR * s0, H],
        [c0, s0, 0],
        'face:base-back',
      )
      pushQuad(
        [outerR * c0, outerR * s0, H - plateH],
        [outerR * c1, outerR * s1, H - plateH],
        [flangeR * c1, flangeR * s1, H - plateH],
        [flangeR * c0, outerR ? flangeR * s0 : 0, H - plateH],
        [0, 0, -1],
        'face:base-bottom',
      )
      pushQuad(
        [flangeR * c0, flangeR * s0, H],
        [flangeR * c1, flangeR * s1, H],
        [outerR * c1, outerR * s1, H],
        [outerR * c0, outerR * s0, H],
        [0, 0, 1],
        'face:base-top',
      )
    }
    const turns = Math.max(3, p.threadTurns ?? 6)
    const steps = turns * 18
    for (let k = 0; k < steps; k++) {
      const t0 = k / steps
      const t1 = (k + 1) / steps
      const ang0 = t0 * turns * Math.PI * 2
      const ang1 = t1 * turns * Math.PI * 2
      const z0 = plateH + t0 * (H - 2 * plateH)
      const z1 = plateH + t1 * (H - 2 * plateH)
      const tr = outerR * 1.03
      pushCrease(
        [tr * Math.cos(ang0), tr * Math.sin(ang0), z0],
        [tr * Math.cos(ang1), tr * Math.sin(ang1), z1],
      )
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    triangleSubentityIndex: new Uint16Array(triSelectorIdx),
    triangleSelectors: selectorList,
    creaseSegmentPositions: new Float32Array(creases),
    triangleCount: indices.length / 3,
    aabb: computeLocalAabb(p),
  }
}

/**
 * Exact Möller–Trumbore ray-triangle hit test against a CAD solid mesh in scene space,
 * returning the persistent topological subentity selector (`face:...`) of the closest hit!
 */
export function pickCadMeshSubentity(params: {
  mesh: CadGeneratedMesh
  placementSceneOffset: Vec3
  rayOriginScene: Vec3
  rayDirScene: Vec3
}): { distance: number; pointScene: Vec3; subentitySelector: string } | null {
  const { mesh, placementSceneOffset, rayOriginScene, rayDirScene } = params
  const localOrigin = vec3Sub(rayOriginScene, placementSceneOffset)

  // Fast AABB slab reject first.
  for (const axis of [0, 1, 2] as const) {
    const o = localOrigin[axis]
    const d = rayDirScene[axis]
    const minB = mesh.aabb.min[axis] - 1e-4
    const maxB = mesh.aabb.max[axis] + 1e-4
    if (Math.abs(d) < 1e-12 && (o < minB || o > maxB)) return null
  }

  let bestT = Number.POSITIVE_INFINITY
  let bestTri = -1
  const pos = mesh.positions
  const idx = mesh.indices

  for (let tri = 0; tri < mesh.triangleCount; tri++) {
    const i0 = (idx[tri * 3] ?? 0) * 3
    const i1 = (idx[tri * 3 + 1] ?? 0) * 3
    const i2 = (idx[tri * 3 + 2] ?? 0) * 3
    const v0: Vec3 = [pos[i0] ?? 0, pos[i0 + 1] ?? 0, pos[i0 + 2] ?? 0]
    const v1: Vec3 = [pos[i1] ?? 0, pos[i1 + 1] ?? 0, pos[i1 + 2] ?? 0]
    const v2: Vec3 = [pos[i2] ?? 0, pos[i2 + 1] ?? 0, pos[i2 + 2] ?? 0]

    const e1 = vec3Sub(v1, v0)
    const e2 = vec3Sub(v2, v0)
    const pvec = vec3Cross(rayDirScene, e2)
    const det = vec3Dot(e1, pvec)
    if (Math.abs(det) < 1e-10) continue
    const invDet = 1 / det
    const tvec = vec3Sub(localOrigin, v0)
    const u = vec3Dot(tvec, pvec) * invDet
    if (u < 0 || u > 1) continue
    const qvec = vec3Cross(tvec, e1)
    const v = vec3Dot(rayDirScene, qvec) * invDet
    if (v < 0 || u + v > 1) continue
    const t = vec3Dot(e2, qvec) * invDet
    if (t > 1e-6 && t < bestT) {
      bestT = t
      bestTri = tri
    }
  }

  if (bestTri < 0) return null
  const selIdx = mesh.triangleSubentityIndex[bestTri] ?? 0
  const subentitySelector = mesh.triangleSelectors[selIdx] ?? 'face:base-top'
  const pointScene: Vec3 = [
    rayOriginScene[0] + rayDirScene[0] * bestT,
    rayOriginScene[1] + rayDirScene[1] * bestT,
    rayOriginScene[2] + rayDirScene[2] * bestT,
  ]
  return { distance: bestT, pointScene, subentitySelector }
}

// --- Typed Computational Graph (Input -> Transformation -> Output) (SSX10-R08, A08) ---

export type GraphNodeRole = 'input' | 'transformation' | 'output'

export type GraphPortDataType =
  | 'cad.brep-solid'
  | 'scalar.length'
  | 'scalar.volume'
  | 'xanadu.passage'

export type TypedGraphPort = {
  portId: string
  nodeId: string
  label: string
  direction: 'in' | 'out'
  dataType: GraphPortDataType
  cardinality: 'single' | 'multi'
  revisionPolicy: 'pinned' | 'follow-head'
  /** Local attachment anchor relative to node/solid bounds in scene space. */
  localAnchorOffset: Vec3
}

export type SpatialGraphNode = {
  nodeId: string
  role: GraphNodeRole
  label: string
  frameless: boolean
  /** Bound canonical CAD object ID for input/output solid nodes. */
  cadObjectId?: string
  /** Transformation operation when role === 'transformation'. */
  operation?: {
    kind: 'boolean-merge-scale' | 'measure-volume'
    scaleFactor: number
  }
  ports: readonly TypedGraphPort[]
  lastComputedSummary?: {
    executionId: string
    inputRevisions: readonly string[]
    totalVolume: number
    combinedBoundingWidth: number
  }
}

export type SpatialGraphWire = {
  wireId: string
  kind: 'computational' | 'discourse' | 'citation' | 'derivation'
  fromNodeId: string
  fromPortId: string
  toNodeId: string
  toPortId: string
}

export type SpatialComputationalGraph = {
  graphId: string
  nodes: Record<string, SpatialGraphNode>
  wires: readonly SpatialGraphWire[]
  executionIds: readonly string[]
}

export type WireValidationResult =
  | { ok: true; wire: SpatialGraphWire; graph: SpatialComputationalGraph }
  | {
      ok: false
      code:
        | 'self_loop'
        | 'missing_endpoint'
        | 'direction_mismatch'
        | 'type_incompatible'
        | 'cardinality_exceeded'
        | 'cycle_detected'
      explanation: string
    }

function hasPath(
  wires: readonly SpatialGraphWire[],
  startNodeId: string,
  goalNodeId: string,
): boolean {
  const visited = new Set<string>()
  const queue = [startNodeId]
  while (queue.length > 0) {
    const curr = queue.shift()!
    if (curr === goalNodeId) return true
    if (visited.has(curr)) continue
    visited.add(curr)
    for (const w of wires) {
      if (w.kind === 'computational' && w.fromNodeId === curr) {
        queue.push(w.toNodeId)
      }
    }
  }
  return false
}

export function connectTypedGraphPorts(
  graph: SpatialComputationalGraph,
  request: {
    wireId?: string
    fromNodeId: string
    fromPortId: string
    toNodeId: string
    toPortId: string
    kind?: SpatialGraphWire['kind']
  },
): WireValidationResult {
  if (request.fromNodeId === request.toNodeId) {
    return {
      ok: false,
      code: 'self_loop',
      explanation: 'Cannot wire a node port to itself.',
    }
  }
  const fromNode = graph.nodes[request.fromNodeId]
  const toNode = graph.nodes[request.toNodeId]
  const fromPort = fromNode?.ports.find((p) => p.portId === request.fromPortId)
  const toPort = toNode?.ports.find((p) => p.portId === request.toPortId)
  if (!fromNode || !toNode || !fromPort || !toPort) {
    return {
      ok: false,
      code: 'missing_endpoint',
      explanation: 'Referenced graph node or port endpoint does not exist.',
    }
  }
  if (fromPort.direction !== 'out' || toPort.direction !== 'in') {
    return {
      ok: false,
      code: 'direction_mismatch',
      explanation: `Port direction mismatch: "${fromPort.label}" (${fromPort.direction}) -> "${toPort.label}" (${toPort.direction}).`,
    }
  }
  const kind = request.kind ?? 'computational'
  if (kind === 'computational' && fromPort.dataType !== toPort.dataType) {
    return {
      ok: false,
      code: 'type_incompatible',
      explanation: `Incompatible port contract: cannot connect "${fromPort.dataType}" output to "${toPort.dataType}" input.`,
    }
  }
  if (
    kind === 'computational' &&
    toPort.cardinality === 'single' &&
    graph.wires.some(
      (w) =>
        w.kind === 'computational' &&
        w.toNodeId === request.toNodeId &&
        w.toPortId === request.toPortId,
    )
  ) {
    return {
      ok: false,
      code: 'cardinality_exceeded',
      explanation: `Input port "${toPort.label}" accepts a single connection only.`,
    }
  }
  if (
    kind === 'computational' &&
    hasPath(graph.wires, request.toNodeId, request.fromNodeId)
  ) {
    return {
      ok: false,
      code: 'cycle_detected',
      explanation: 'Computational graph must remain acyclic.',
    }
  }

  const wire: SpatialGraphWire = {
    wireId: request.wireId ?? `wire:${request.fromNodeId}:${request.toNodeId}:${graph.wires.length + 1}`,
    kind,
    fromNodeId: request.fromNodeId,
    fromPortId: request.fromPortId,
    toNodeId: request.toNodeId,
    toPortId: request.toPortId,
  }
  return {
    ok: true,
    wire,
    graph: {
      ...graph,
      wires: [...graph.wires, wire],
    },
  }
}

/**
 * Explicitly executes the causal computational graph once, deriving real downstream
 * CAD geometry and volume from connected upstream CAD inputs (SSX10-R08, A05, A08).
 * Never invoked implicitly by camera orbit or placement drags!
 */
export function executeComputationalGraph(params: {
  graph: SpatialComputationalGraph
  cadObjects: Readonly<Record<string, CadCanonicalObject>>
  executionId?: string
}): {
  executionId: string
  graph: SpatialComputationalGraph
  cadObjects: Record<string, CadCanonicalObject>
} {
  const executionId =
    params.executionId ??
    `exec:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const nextObjects: Record<string, CadCanonicalObject> = {
    ...params.cadObjects,
  }
  const nextNodes: Record<string, SpatialGraphNode> = { ...params.graph.nodes }

  for (const node of Object.values(nextNodes)) {
    if (node.role !== 'transformation') continue
    const incomingWires = params.graph.wires.filter(
      (w) => w.kind === 'computational' && w.toNodeId === node.nodeId,
    )
    const upstreamObjects = incomingWires
      .map((w) => {
        const id = nextNodes[w.fromNodeId]?.cadObjectId
        return id ? nextObjects[id] : undefined
      })
      .filter((obj): obj is CadCanonicalObject => Boolean(obj))

    const primary = upstreamObjects[0]
    if (!primary) continue
    const scaleFactor = node.operation?.scaleFactor ?? 1
    const totalVolume = upstreamObjects.reduce(
      (acc, obj) => acc + obj.analyticalVolume * Math.pow(scaleFactor, 3),
      0,
    )
    const combinedWidth = upstreamObjects.reduce(
      (acc, obj) => Math.max(acc, obj.parameters.width * scaleFactor),
      0,
    )
    const summary = {
      executionId,
      inputRevisions: upstreamObjects.map((o) => o.revision),
      totalVolume,
      combinedBoundingWidth: combinedWidth,
    }
    nextNodes[node.nodeId] = {
      ...node,
      lastComputedSummary: summary,
    }

    // Update any connected output node's derived CAD solid & summary.
    const outgoing = params.graph.wires.filter(
      (w) => w.kind === 'computational' && w.fromNodeId === node.nodeId,
    )
    for (const outWire of outgoing) {
      const outNode = nextNodes[outWire.toNodeId]
      if (!outNode) continue
      nextNodes[outNode.nodeId] = {
        ...outNode,
        lastComputedSummary: summary,
      }
      const outCadId = outNode.cadObjectId
      const existingOutObj = outCadId ? nextObjects[outCadId] : undefined
      if (outCadId && existingOutObj) {
        nextObjects[outCadId] = mutateCadObjectCanonical(existingOutObj, {
          parameters: {
            width: primary.parameters.width,
            depth: primary.parameters.depth,
            height: primary.parameters.height,
            boreRadius: primary.parameters.boreRadius,
            scaleFactor,
          },
        })
      }
    }
  }

  return {
    executionId,
    cadObjects: nextObjects,
    graph: {
      ...params.graph,
      nodes: nextNodes,
      executionIds: [...params.graph.executionIds, executionId],
    },
  }
}

export function createReferenceCadStudioScene() {
  const inputFlange = createCadCanonicalObject({
    objectId: 'cad:flange-input1',
    name: 'Mounting Flange (input1)',
    solidKind: 'flange-bracket',
    declaredUnit: 'mm',
    parameters: {
      width: 10,
      depth: 8,
      height: 5.5,
      boreRadius: 1.5,
      chamfer: true,
      stiffenerRib: true,
    },
  })
  const inputSpool = createCadCanonicalObject({
    objectId: 'cad:spool-input2',
    name: 'Helical Spool (input2)',
    solidKind: 'threaded-spool',
    declaredUnit: 'mm',
    parameters: {
      width: 7.5,
      depth: 7.5,
      height: 8,
      boreRadius: 1.3,
      chamfer: true,
      stiffenerRib: false,
      threadTurns: 7,
    },
  })
  const outputSolid = createCadCanonicalObject({
    objectId: 'cad:merged-output1',
    name: 'Merged Assembly (output1)',
    solidKind: 'boolean-merge',
    declaredUnit: 'mm',
    parameters: {
      width: 10,
      depth: 8,
      height: 5.5,
      boreRadius: 1.5,
      chamfer: true,
      stiffenerRib: true,
      scaleFactor: 1,
    },
  })

  const nodes: Record<string, SpatialGraphNode> = {
    input1: {
      nodeId: 'input1',
      role: 'input',
      label: 'input1',
      frameless: true,
      cadObjectId: inputFlange.objectId,
      ports: [
        {
          portId: 'solid-out',
          nodeId: 'input1',
          label: 'Solid B-Rep Out',
          direction: 'out',
          dataType: 'cad.brep-solid',
          cardinality: 'multi',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [6, 0, 2.2],
        },
      ],
    },
    input2: {
      nodeId: 'input2',
      role: 'input',
      label: 'input2',
      frameless: true,
      cadObjectId: inputSpool.objectId,
      ports: [
        {
          portId: 'solid-out',
          nodeId: 'input2',
          label: 'Solid B-Rep Out',
          direction: 'out',
          dataType: 'cad.brep-solid',
          cardinality: 'multi',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [5, 0, 3.5],
        },
      ],
    },
    merge1: {
      nodeId: 'merge1',
      role: 'transformation',
      label: 'Merge',
      frameless: false,
      operation: { kind: 'boolean-merge-scale', scaleFactor: 1 },
      ports: [
        {
          portId: 'a-in',
          nodeId: 'merge1',
          label: 'Body A',
          direction: 'in',
          dataType: 'cad.brep-solid',
          cardinality: 'single',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [-8, 0, 1],
        },
        {
          portId: 'b-in',
          nodeId: 'merge1',
          label: 'Body B',
          direction: 'in',
          dataType: 'cad.brep-solid',
          cardinality: 'single',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [-8, -2, 1],
        },
        {
          portId: 'note-in',
          nodeId: 'merge1',
          label: 'Spec Passage',
          direction: 'in',
          dataType: 'xanadu.passage',
          cardinality: 'multi',
          revisionPolicy: 'pinned',
          localAnchorOffset: [-8, 2, 1],
        },
        {
          portId: 'merged-out',
          nodeId: 'merge1',
          label: 'Merged Solid Out',
          direction: 'out',
          dataType: 'cad.brep-solid',
          cardinality: 'multi',
          revisionPolicy: 'follow-head',
          localAnchorOffset: [8, 0, 1],
        },
      ],
    },
    output1: {
      nodeId: 'output1',
      role: 'output',
      label: 'output1',
      frameless: true,
      cadObjectId: outputSolid.objectId,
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
    },
  }

  let graph: SpatialComputationalGraph = {
    graphId: 'graph:studio-1',
    nodes,
    wires: [],
    executionIds: [],
  }
  const w1 = connectTypedGraphPorts(graph, {
    wireId: 'wire:input1-merge1',
    fromNodeId: 'input1',
    fromPortId: 'solid-out',
    toNodeId: 'merge1',
    toPortId: 'a-in',
  })
  if (w1.ok) graph = w1.graph
  const w2 = connectTypedGraphPorts(graph, {
    wireId: 'wire:merge1-output1',
    fromNodeId: 'merge1',
    fromPortId: 'merged-out',
    toNodeId: 'output1',
    toPortId: 'solid-in',
  })
  if (w2.ok) graph = w2.graph

  const cadObjects: Record<string, CadCanonicalObject> = {
    [inputFlange.objectId]: inputFlange,
    [inputSpool.objectId]: inputSpool,
    [outputSolid.objectId]: outputSolid,
  }

  return { cadObjects, graph }
}

// Suppress unused helper warning if vec3Length isn't referenced directly here
void vec3Length
