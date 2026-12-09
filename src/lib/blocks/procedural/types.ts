/**
 * Canonical domain-independent data contracts for `@theorem/procedural`
 * (TouchDesigner-inspired live procedural operator graph, PlayCanvas & WebGL2
 * renderers, `@theorem/ascii` presentation, explicit timing, cables signal
 * integration, authored operator extensions, open value families, and durable
 * v1/v2 package round-trip).
 */

export type Vec2 = [number, number]
export type Vec3 = [number, number, number]
export type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
]

export type OperatorFamily =
  | 'TIMING'
  | 'SIGNAL'
  | 'GEOMETRY'
  | 'CAMERA'
  | 'RENDER'
  | 'COMP'
  | 'FIELD'
  | 'MEDIA'
  | 'DATA'
  | 'STYLE'

export type PortDataKind =
  | 'timing'
  | 'number'
  | 'vec3'
  | 'geometry'
  | 'camera'
  | 'render'
  | 'composite'
  | 'field'
  | 'table'
  | 'tensor'
  | 'semantic-graph'
  | 'instances'
  | 'image'
  | 'glyphs'
  | 'asset'
  | 'checkpoint'
  | 'scene-atoms'
  | 'any'

export interface OperatorMetadata {
  readonly version?: string
  readonly supportedBackends?: ReadonlyArray<'cpu' | 'webgpu' | 'webgl2'>
  readonly pure?: boolean
  readonly timeDependent?: boolean
  readonly deterministic?: boolean
  readonly costEstimate?: 'low' | 'medium' | 'high'
}

export interface ProceduralPortDef {
  readonly name: string
  readonly kind: PortDataKind
  readonly optional?: boolean
  readonly description?: string
}

export interface TimingSignal {
  readonly time: number
  readonly duration: number
  readonly normalized: number
  readonly fps: number
  readonly seed: number
  readonly playing: boolean
}

export interface ScalarField2D {
  readonly kind: 'field'
  readonly id: string
  readonly width: number
  readonly height: number
  readonly values: ReadonlyArray<number>
  readonly units?: string
  readonly bounds?: readonly [number, number, number, number]
  readonly provenance?: string
  readonly uncertainty?: number | string
}

export interface SemanticGraphNode {
  readonly id: string
  readonly label?: string
  readonly value: number
  readonly unit?: string
  readonly provenance?: string
  readonly uncertainty?: number | string
  readonly [key: string]: unknown
}

export interface SemanticGraphEdge {
  readonly id?: string
  readonly source: string
  readonly target: string
  readonly weight?: number
  readonly unit?: string
  readonly label?: string
  readonly provenance?: string
  readonly uncertainty?: number | string
  readonly [key: string]: unknown
}

export interface SemanticGraphData {
  readonly nodes: ReadonlyArray<SemanticGraphNode>
  readonly edges: ReadonlyArray<SemanticGraphEdge>
}

export interface VisualTopologyOverlay {
  readonly kind: 'visual-topology'
  readonly decorative: true
  readonly encoding: string
  readonly triangles?: ReadonlyArray<readonly [number, number, number]>
  readonly links?: ReadonlyArray<readonly [string, string]>
}

export type SceneAtomKind = 'Captured' | 'Generated' | 'Asserted'

export interface SceneAtomRecord {
  readonly id: string
  readonly kind: SceneAtomKind
  readonly runId: string
  readonly evidenceRef: string
  readonly label?: string
  readonly position?: Vec3
  readonly metadata?: Record<string, unknown>
}

export interface ReconstructionProjectionRecord {
  readonly sourceRunId: string
  readonly projectedRunId: string
  readonly sourceAtoms: ReadonlyArray<SceneAtomRecord>
  readonly projectedAtoms: ReadonlyArray<SceneAtomRecord>
}

export interface ProceduralMutationDelta {
  readonly deltaId: string
  readonly seq: number
  readonly timestamp: number
  readonly nodeId: string
  readonly params: Record<string, unknown>
  readonly label: string
  readonly operationKey?: string
}

export interface SetNodeParamsOptions {
  readonly label?: string
  readonly expectedRevision?: number
  readonly expectedBindingRevision?: string
  readonly writeSet?: ReadonlyArray<string>
  readonly operationKey?: string
  readonly legacyMode?: boolean
}

export interface NodeMutationReceipt {
  readonly status: 'applied' | 'already-applied' | 'conflict' | 'failed'
  readonly reason?: string
  readonly revision: number
  readonly activeBindingRevision: string
  readonly deltaId?: string
  readonly deltaSeq?: number
  readonly operationKey?: string
}

export interface PublicationSnapshot {
  readonly constructionRevision: number
  readonly bindingEpoch: number
  readonly resourceMap: Record<string, string>
  readonly resourceMapSha256: string
  readonly receiptRevision: number
}

export interface ProceduralProvenanceRecord {
  readonly origin: string
  readonly license: string
  readonly sha256: string
  readonly kind?: string
  readonly name?: string
}

export interface MaterializedAssetRef {
  readonly id: string
  readonly name: string
  readonly mimeType: string
  readonly sha256: string
  readonly blobDigest: string
  readonly sizeBytes: number
  readonly origin: string
  readonly license: string
}

export interface EdgeSegment {
  readonly a: Vec3
  readonly b: Vec3
  readonly color: Vec3
  readonly alpha: number
  readonly highlight?: boolean
}

export interface SolidTriangle {
  readonly a: Vec3
  readonly b: Vec3
  readonly c: Vec3
  readonly fillColor: Vec3
  readonly alpha: number
  /** Optional smooth per-vertex normals [na, nb, nc] for organic/curved surfaces. */
  readonly normals?: readonly [Vec3, Vec3, Vec3]
  /** Optional Blinn-Phong specular sheen strength (0..1) for water, ceramic, glass, wet stone. */
  readonly specular?: number
}

export interface SceneAtmosphere {
  /** Directional sunlight elevation in degrees above horizon (default 48). */
  readonly sunElevationDeg?: number
  /** Directional sunlight azimuth in degrees around Y (default 42). */
  readonly sunAzimuthDeg?: number
  /** Directional sunlight RGB tint (0..1). */
  readonly sunColor?: Vec3
  /** Upper sky hemisphere / backdrop zenith RGB tint (0..1). */
  readonly skyZenithColor?: Vec3
  /** Lower horizon / atmospheric backdrop RGB tint (0..1). */
  readonly skyHorizonColor?: Vec3
  /** Ground bounce hemisphere RGB tint (0..1). */
  readonly groundBounceColor?: Vec3
  /** Aerial perspective mist RGB color (0..1). */
  readonly fogColor?: Vec3
  /** Exponential aerial perspective fog density (0 = off, 0.01..0.04 typical). */
  readonly fogDensity?: number
  /** Scale multiplier for mesh wireframe/edge overlay alpha (default 1; 0.15..0.35 for soft natural scenes). */
  readonly edgeAlphaScale?: number
  /** Optional horizontal plane Y for analytic directional ground shadows. */
  readonly groundShadowY?: number
  /** Soft ground shadow darkening strength (0..0.65). */
  readonly shadowStrength?: number
  /** Optional medium surface elevation Y (e.g. water surface or valley rim) below which depth-dependent spectral absorption applies. */
  readonly waterSurfaceY?: number
  /** Beer-Lambert depth attenuation coefficient (0 = off, 0.08..0.30 typical for underwater or dense basin haze). */
  readonly depthAttenuation?: number
  /** Deep medium scattering RGB color blended at depth (0..1). */
  readonly depthTintColor?: Vec3
  /** Dappled animated caustic / canopy-filtered light projection strength on upward surfaces (0..0.65). */
  readonly causticIntensity?: number
  /** Spatial frequency of caustic / dappled light bands (default 1.15). */
  readonly causticScale?: number
  /** Phase angle driving caustic / dappled light drift (pass simulation time `t`). */
  readonly causticPhase?: number
}

export interface ProceduralMesh {
  readonly id: string
  readonly groupId: string
  readonly tags?: ReadonlyArray<string>
  readonly triangles: ReadonlyArray<SolidTriangle>
  readonly edges: ReadonlyArray<EdgeSegment>
}

export interface ProceduralCurve {
  readonly id: string
  readonly groupId: string
  readonly tags?: ReadonlyArray<string>
  readonly points: ReadonlyArray<Vec3>
  readonly color: Vec3
  readonly alpha: number
  readonly closed?: boolean
  readonly alphas?: ReadonlyArray<number>
}

export interface ProceduralPointCloud {
  readonly id: string
  readonly groupId: string
  readonly tags?: ReadonlyArray<string>
  readonly points: ReadonlyArray<Vec3>
  readonly colors: ReadonlyArray<Vec3>
  readonly sizes: ReadonlyArray<number>
  readonly alphas: ReadonlyArray<number>
}

export interface SceneGeometryStream {
  readonly kind: 'geometry'
  readonly meshes: Array<ProceduralMesh>
  readonly curves: Array<ProceduralCurve>
  readonly points: Array<ProceduralPointCloud>
  readonly metadata: Record<string, unknown>
}

export interface GeometrySummary {
  readonly meshCount: number
  readonly triangleCount: number
  readonly edgeCount: number
  readonly visibleEdgeCount: number
  readonly curveCount: number
  readonly pointCount: number
  readonly visiblePointCount: number
  readonly boundsMin: Vec3
  readonly boundsMax: Vec3
  readonly groups: Array<string>
}

export interface CameraPose {
  readonly kind: 'camera'
  readonly position: Vec3
  readonly target: Vec3
  readonly up: Vec3
  readonly fovDeg: number
  /** 1 = pure orthographic projection (floor plan), 0 = pure perspective projection (3D room). */
  readonly orthoBlend: number
  readonly orthoHeight: number
  readonly near: number
  readonly far: number
}

export interface RenderScenePayload {
  readonly kind: 'render'
  readonly geometry: SceneGeometryStream
  readonly camera: CameraPose
  readonly backgroundColor: Vec3
  readonly occludedLineAlpha: number
  readonly showHiddenLines: boolean
  readonly lineBrightness: number
  readonly pointScale: number
  readonly focalWorldPoint?: Vec3
  readonly atmosphere?: SceneAtmosphere
}

export interface CompositeOutput {
  readonly kind: 'composite'
  readonly scene: RenderScenePayload | null
  readonly assetId: string | null
  readonly opacity: number
  readonly mode: 'crossfade' | 'radial-iris' | 'horizontal-wipe'
  readonly feather: number
  readonly focalScreenHint?: Vec2
}

export interface ProceduralNodeSpec {
  readonly id: string
  readonly opType: string
  readonly family: OperatorFamily
  readonly label: string
  readonly params: Record<string, unknown>
  readonly bypass?: boolean
  readonly position?: { readonly x: number; readonly y: number }
  readonly authoredSourceId?: string
}

export interface ProceduralEdgeSpec {
  readonly id: string
  readonly fromNode: string
  readonly fromPort: string
  readonly toNode: string
  readonly toPort: string
  readonly converter?: string
}

export interface AuthoredOperatorSpec {
  readonly id: string
  readonly opType: string
  readonly family: OperatorFamily
  readonly label: string
  readonly description: string
  readonly inputs: ReadonlyArray<ProceduralPortDef>
  readonly outputs: ReadonlyArray<ProceduralPortDef>
  readonly defaultParams: Record<string, unknown>
  /** Executable JavaScript body receiving `(inputs, params, ctx)` and returning an object of output ports. */
  readonly source: string
  readonly sourceSha256?: string
  readonly legacyDigest?: string
  readonly license?: string
  readonly author?: string
  readonly createdAt?: string
}

export interface ReusableComponentPackage {
  readonly schema: 'theorem.procedural-component/1'
  readonly id: string
  readonly name: string
  readonly description: string
  readonly version: string
  readonly operator: AuthoredOperatorSpec
  readonly digest: string
  readonly extractedFrom?: {
    readonly packageId: string
    readonly nodeId: string
    readonly extractedAt: string
  }
}

export interface ProceduralAssetEntry {
  readonly id: string
  readonly name: string
  readonly mimeType: string
  readonly dataUrl: string
  readonly sha256: string
  readonly blobDigest?: string
  readonly width?: number
  readonly height?: number
  readonly license?: string
  readonly provenance?: string
}

export interface ProceduralShotMarker {
  readonly id: string
  readonly label: string
  readonly time: number
  readonly description?: string
}

export interface ProceduralTimelineConfig {
  readonly duration: number
  readonly fps: number
  readonly seed: number
  readonly currentTime: number
  readonly playing: boolean
  /** When true, the artifact is a continuous field (Run/Pause) rather than a finite seekable sequence. */
  readonly continuous?: boolean
}

export interface ProceduralPackage {
  readonly schema: 'theorem.procedural-package/1'
  readonly id: string
  readonly title: string
  readonly description: string
  readonly worldId: string
  readonly runId: string
  readonly revision: number
  readonly activeBindingRevision: string
  readonly timeline: ProceduralTimelineConfig
  readonly shots: ReadonlyArray<ProceduralShotMarker>
  readonly nodes: ReadonlyArray<ProceduralNodeSpec>
  readonly edges: ReadonlyArray<ProceduralEdgeSpec>
  readonly authoredOperators: ReadonlyArray<AuthoredOperatorSpec>
  readonly reusableComponents: ReadonlyArray<ReusableComponentPackage>
  readonly assets: ReadonlyArray<ProceduralAssetEntry>
  readonly outputNodeId: string
  readonly savedAt: string
  readonly semanticGraph?: SemanticGraphData
  readonly legacyDigest?: string
}

export interface ProceduralPackageV2 {
  readonly schema: 'theorem.procedural-package/2'
  readonly id: string
  readonly title: string
  readonly description: string
  readonly worldId: string
  readonly runId: string
  readonly revision: number
  readonly bindingEpoch: number
  readonly activeBindingRevision: string
  readonly timeline: ProceduralTimelineConfig
  readonly shots: ReadonlyArray<ProceduralShotMarker>
  readonly nodes: ReadonlyArray<ProceduralNodeSpec>
  readonly edges: ReadonlyArray<ProceduralEdgeSpec>
  readonly authoredOperators: ReadonlyArray<AuthoredOperatorSpec>
  readonly reusableComponents: ReadonlyArray<ReusableComponentPackage>
  readonly assets: ReadonlyArray<ProceduralAssetEntry>
  readonly assetRefs: ReadonlyArray<MaterializedAssetRef>
  readonly provenance: ReadonlyArray<ProceduralProvenanceRecord>
  readonly semanticGraph?: SemanticGraphData
  readonly reconstructionProjection?: ReconstructionProjectionRecord
  readonly outputNodeId: string
  readonly sourceSha256: string
  readonly packageSha256: string
  readonly legacyDigest?: string
  readonly migratedFrom?: 'theorem.procedural-package/1'
  readonly savedAt: string
}

export type AnyProceduralPackage = ProceduralPackage | ProceduralPackageV2

export interface NodeEvaluationTrace {
  readonly nodeId: string
  readonly opType: string
  readonly family: OperatorFamily
  readonly label: string
  readonly bypassed: boolean
  readonly cached?: boolean
  readonly resourceId?: string
  readonly durationMs: number
  readonly outputKeys: ReadonlyArray<string>
  readonly summary: string
  readonly preview: Record<string, unknown>
  readonly error?: string
}

export interface GraphEvaluationResult {
  readonly worldId: string
  readonly runId: string
  readonly revision: number
  readonly activeBindingRevision: string
  readonly time: number
  readonly seed: number
  readonly evaluationOrder: ReadonlyArray<string>
  readonly nodeOutputs: ReadonlyMap<string, Record<string, unknown>>
  readonly traces: ReadonlyArray<NodeEvaluationTrace>
  readonly outputNodeId: string
  readonly composite: CompositeOutput | null
  readonly renderScene: RenderScenePayload | null
  readonly stateDigest: string
}

export interface OperatorContext {
  readonly time: TimingSignal
  readonly seed: number
  readonly nodeId: string
  readonly math: {
    readonly clamp: (v: number, lo: number, hi: number) => number
    readonly lerp: (a: number, b: number, t: number) => number
    readonly smoothstep: (edge0: number, edge1: number, x: number) => number
    readonly dist3: (a: Vec3, b: Vec3) => number
    readonly len3: (v: Vec3) => number
    readonly sub3: (a: Vec3, b: Vec3) => Vec3
    readonly add3: (a: Vec3, b: Vec3) => Vec3
    readonly dot3: (a: Vec3, b: Vec3) => number
    readonly scale3: (v: Vec3, s: number) => Vec3
  }
  readonly geometry: {
    readonly empty: () => SceneGeometryStream
    readonly clone: (stream: SceneGeometryStream) => SceneGeometryStream
    readonly merge: (streams: ReadonlyArray<SceneGeometryStream | null | undefined>) => SceneGeometryStream
    readonly summary: (stream: SceneGeometryStream) => GeometrySummary
    readonly box?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly width: number
      readonly height: number
      readonly depth: number
      readonly center?: Vec3
      readonly color?: Vec3 | string
      readonly fillColor?: Vec3 | string
      readonly alpha?: number
      readonly openFront?: boolean
      readonly openTop?: boolean
      readonly openBottom?: boolean
      readonly solid?: boolean
      readonly baysZ?: number
      readonly baysX?: number
      readonly highlight?: boolean
    }) => SceneGeometryStream
    readonly cylinder?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly radiusTop: number
      readonly radiusBottom?: number
      readonly height: number
      readonly radialSegments?: number
      readonly rings?: number
      readonly verticalRibs?: number
      readonly axis?: 'x' | 'y' | 'z'
      readonly center?: Vec3
      readonly color?: Vec3 | string
      readonly fillColor?: Vec3 | string
      readonly alpha?: number
      readonly solid?: boolean
      readonly openEnded?: boolean
      readonly highlight?: boolean
    }) => SceneGeometryStream
    readonly grid?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly width: number
      readonly depth: number
      readonly divisionsX: number
      readonly divisionsZ: number
      readonly y?: number
      readonly centerX?: number
      readonly centerZ?: number
      readonly color?: Vec3 | string
      readonly alpha?: number
    }) => SceneGeometryStream
    readonly curve?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly points: ReadonlyArray<Vec3>
      readonly color?: Vec3 | string
      readonly alpha?: number
      readonly closed?: boolean
      readonly alphas?: ReadonlyArray<number>
    }) => SceneGeometryStream
    readonly pointField?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly points: ReadonlyArray<Vec3>
      readonly colors?: ReadonlyArray<Vec3>
      readonly color?: Vec3 | string
      readonly sizes?: ReadonlyArray<number>
      readonly size?: number
      readonly alphas?: ReadonlyArray<number>
      readonly alpha?: number
    }) => SceneGeometryStream
    readonly transform?: (
      stream: SceneGeometryStream,
      opts: { translate?: Vec3; rotateY?: number; scale?: Vec3 },
    ) => SceneGeometryStream
    readonly hexToRgb?: (hex: string | Vec3 | undefined, fallback?: Vec3) => Vec3
    /** Sculpted 3D heightfield surface (terrain, seabed, riverbed, courtyard earth) with smooth normals and elevation/slope colors. */
    readonly heightfield?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly width: number
      readonly depth: number
      readonly segmentsX?: number
      readonly segmentsZ?: number
      readonly center?: Vec3
      readonly heightAt: (x: number, z: number) => number
      readonly colorAt?: (x: number, y: number, z: number, slope: number) => Vec3 | string
      readonly lowColor?: Vec3 | string
      readonly highColor?: Vec3 | string
      readonly steepColor?: Vec3 | string
      readonly edgeColor?: Vec3 | string
      readonly edgeAlpha?: number
      readonly specular?: number
    }) => SceneGeometryStream
    /** Animated multi-wave 3D water surface (basin, stream, reef, coastal pool) with smooth wave normals and specular sheen. */
    readonly waterSurface?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly width: number
      readonly depth: number
      readonly segmentsX?: number
      readonly segmentsZ?: number
      readonly center?: Vec3
      readonly time?: number
      readonly waveAmplitude?: number
      readonly waveFrequency?: number
      readonly flowDirection?: readonly [number, number]
      readonly deepColor?: Vec3 | string
      readonly shallowColor?: Vec3 | string
      readonly crestColor?: Vec3 | string
      readonly alpha?: number
      readonly specular?: number
      readonly maskAt?: (x: number, z: number) => boolean
    }) => SceneGeometryStream
    /** Revolved 3D solid from [radius, y] profile (lanterns, basins, pillars, boulders, vessels, domes, organisms). */
    readonly lathe?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly profile: ReadonlyArray<readonly [number, number]>
      readonly radialSegments?: number
      readonly center?: Vec3
      readonly color?: Vec3 | string
      readonly fillColor?: Vec3 | string
      readonly edgeAlpha?: number
      readonly specular?: number
      readonly alpha?: number
    }) => SceneGeometryStream
    /** Articulated curved organic blade/frond/branch ribbon driven by flow or wind sway (kelp, maple branches, bamboo, reeds). */
    readonly frond?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly base: Vec3
      readonly height: number
      readonly width?: number
      readonly segments?: number
      readonly yaw?: number
      readonly lean?: number
      readonly sway?: number
      readonly phase?: number
      readonly time?: number
      readonly flowVector?: readonly [number, number]
      readonly baseColor?: Vec3 | string
      readonly tipColor?: Vec3 | string
      readonly specular?: number
    }) => SceneGeometryStream
    /** Curved extruded/swept 3D structural shell (pavilion eaves, arched bridges, terraces, vaulted roofs, channels). */
    readonly sweptSurface?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly spine: ReadonlyArray<Vec3>
      readonly crossSection: ReadonlyArray<readonly [number, number]>
      readonly closedProfile?: boolean
      readonly color?: Vec3 | string
      readonly fillColor?: Vec3 | string
      readonly edgeAlpha?: number
      readonly specular?: number
    }) => SceneGeometryStream
    /** Seeded cluster of sculpted organic volumes (foliage canopy, moss mounds, stones, boulders, reef organisms). */
    readonly organicCluster?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly center: Vec3
      readonly count: number
      readonly spreadX: number
      readonly spreadY?: number
      readonly spreadZ: number
      readonly radiusMin?: number
      readonly radiusMax?: number
      readonly squashY?: number
      readonly seed?: number
      readonly colorA?: Vec3 | string
      readonly colorB?: Vec3 | string
      readonly specular?: number
    }) => SceneGeometryStream
    /** Multi-tier branching organic growth (layered foliage canopy, kelp stipes with lateral blades, ferns, bamboo, coral fans). */
    readonly layeredCanopy?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly base: Vec3
      readonly height: number
      readonly radius?: number
      readonly tiers?: number
      readonly bladesPerTier?: number
      readonly bladeLength?: number
      readonly bladeWidth?: number
      readonly sway?: number
      readonly time?: number
      readonly seed?: number
      readonly flowVector?: readonly [number, number]
      readonly stemColor?: Vec3 | string
      readonly baseColor?: Vec3 | string
      readonly tipColor?: Vec3 | string
      readonly specular?: number
    }) => SceneGeometryStream
    /** Depth-varied 3D suspended particulate & micro-drift field advected by any velocity field (marine snow, bubbles, pollen, mist, dust). */
    readonly particulateField?: (opts: {
      readonly id?: string
      readonly groupId?: string
      readonly boundsMin: Vec3
      readonly boundsMax: Vec3
      readonly count?: number
      readonly time?: number
      readonly seed?: number
      readonly velocityAt?: (x: number, y: number, z: number, t: number) => Vec3
      readonly streakLength?: number
      readonly colorA?: Vec3 | string
      readonly colorB?: Vec3 | string
      readonly alpha?: number
      readonly size?: number
    }) => SceneGeometryStream
  }
  readonly field?: {
    readonly sobel: (
      width: number,
      height: number,
      values: ReadonlyArray<number>,
    ) => ReadonlyArray<{
      readonly x: number
      readonly y: number
      readonly gx: number
      readonly gy: number
      readonly magnitude: number
      readonly angle: number
    }>
    readonly contour: (
      width: number,
      height: number,
      values: ReadonlyArray<number>,
      threshold: number,
    ) => ReadonlyArray<readonly [number, number]>
    readonly streamline: (spec: {
      readonly id: string
      readonly bounds: readonly [number, number, number, number]
      readonly start: readonly [number, number]
      readonly vector: readonly [number, number]
      readonly step: number
      readonly maxSteps: number
    }) => {
      readonly caseId: string
      readonly points: ReadonlyArray<{ readonly x: number; readonly y: number; readonly t: number }>
      readonly termination: 'boundary' | 'max-steps' | 'stationary'
    }
    /** Deterministic RK2 3D velocity-field advection ribbons & tracer particles with optional obstacle deflection. */
    readonly advectParticles?: (spec: {
      readonly id?: string
      readonly groupId?: string
      readonly seeds: ReadonlyArray<Vec3>
      readonly velocityAt: (x: number, y: number, z: number, t: number) => Vec3
      readonly time?: number
      readonly steps?: number
      readonly dt?: number
      readonly slowColor?: Vec3 | string
      readonly fastColor?: Vec3 | string
      readonly alpha?: number
      readonly pointSize?: number
    }) => {
      readonly geometry: SceneGeometryStream
      readonly meanSpeed: number
      readonly maxSpeed: number
      readonly sampleCount: number
    }
    /** Stable 2D advection-diffusion grid solver returning a typed ScalarField2D with units and provenance. */
    readonly diffuseGrid?: (spec: {
      readonly id: string
      readonly width: number
      readonly height: number
      readonly bounds: readonly [number, number, number, number]
      readonly initial?: (x: number, z: number) => number
      readonly velocityAt?: (x: number, z: number) => readonly [number, number]
      readonly sourceAt?: (x: number, z: number) => number
      readonly diffusivity?: number
      readonly decay?: number
      readonly steps?: number
      readonly dt?: number
      readonly units?: string
      readonly provenance?: string
      readonly uncertainty?: number | string
    }) => {
      readonly field: ScalarField2D
      readonly min: number
      readonly max: number
      readonly mean: number
    }
    /** Bilinear scalar field probe + gradient from a single typed ScalarField2D authority. */
    readonly sampleField?: (
      field: ScalarField2D,
      x: number,
      z: number,
    ) => { readonly value: number; readonly gx: number; readonly gz: number }
  }
  readonly semantic?: {
    readonly probe: (spec: {
      readonly id: string
      readonly label: string
      readonly value: number
      readonly unit: string
      readonly provenance: string
      readonly uncertainty?: number | string
      readonly position?: Vec3
      readonly metadata?: Record<string, unknown>
    }) => SemanticGraphNode
    readonly compare: (
      baseline: ReadonlyArray<SemanticGraphNode>,
      current: ReadonlyArray<SemanticGraphNode>,
    ) => ReadonlyArray<{
      readonly id: string
      readonly label: string
      readonly baseline: number
      readonly current: number
      readonly delta: number
      readonly unit?: string
    }>
  }
}

export interface OperatorDefinition {
  readonly opType: string
  readonly family: OperatorFamily
  readonly label: string
  readonly description: string
  readonly inputs: ReadonlyArray<ProceduralPortDef>
  readonly outputs: ReadonlyArray<ProceduralPortDef>
  readonly defaultParams: Record<string, unknown>
  readonly metadata?: OperatorMetadata
  readonly authored?: boolean
  readonly source?: string
  readonly evaluate: (
    inputs: Record<string, unknown>,
    params: Record<string, unknown>,
    ctx: OperatorContext,
  ) => Record<string, unknown>
}
