/**
 * Public domain-independent types for `@theorem/playcanvas`.
 * Self-contained declarations (zero external `playcanvas` type imports in `.d.ts`)
 * so authored TypeScript Apps check offline cleanly through `tsrs`.
 */

export type PlayCanvasBackendKind = 'webgpu' | 'webgl2'

export type PlayCanvasVec3 = readonly [number, number, number]
export type PlayCanvasColor = readonly [number, number, number, number?]

export interface PlayCanvasDeviceCapabilities {
  readonly engine: 'playcanvas'
  readonly version: string
  readonly backend: PlayCanvasBackendKind
  readonly renderer: string
  readonly vendor: string
  readonly maxTextureSize: number
  readonly supportsInstancing: boolean
  readonly supportsCompute: boolean
  readonly features: ReadonlyArray<string>
}

export interface PlayCanvasResourceSnapshot {
  readonly devices: number
  readonly contexts: number
  readonly workers: number
  readonly buffers: number
  readonly textures: number
  readonly listeners: number
  readonly entities: number
  readonly meshes: number
  readonly materials: number
  readonly orphanIds: ReadonlyArray<string>
  readonly pendingAsyncCount: number
  readonly quiescentAt: number
}

export interface PlayCanvasPickBinding {
  readonly sourceFrameToken: string
  readonly sceneRevision: number
  readonly viewId: string
  readonly cameraRevision: number
}

export interface PlayCanvasPickResult {
  readonly status: 'hit' | 'miss' | 'stale-frame' | 'unavailable'
  readonly pickedId: string | null
  readonly candidates?: ReadonlyArray<string>
  readonly binding: PlayCanvasPickBinding
}

export interface PlayCanvasCameraInput {
  readonly position: PlayCanvasVec3
  readonly target: PlayCanvasVec3
  readonly up?: PlayCanvasVec3
  readonly fovDeg?: number
  readonly orthoBlend?: number
  readonly orthoHeight?: number
  readonly near?: number
  readonly far?: number
  readonly cameraRevision?: number
}

export interface PlayCanvasMeshBranchInput {
  readonly id: string
  readonly branchId?: string
  readonly revision: number
  readonly digest?: string
  readonly positions: ArrayLike<number>
  readonly normals?: ArrayLike<number>
  readonly colors?: ArrayLike<number>
  readonly indices?: ArrayLike<number>
  readonly primitiveType?: 'triangles' | 'lines' | 'points'
  readonly baseColor?: PlayCanvasColor
  readonly emissiveColor?: PlayCanvasColor
  readonly unlit?: boolean
  readonly doubleSided?: boolean
  readonly pickable?: boolean
  readonly position?: PlayCanvasVec3
  readonly rotationEulerDeg?: PlayCanvasVec3
  readonly scale?: PlayCanvasVec3
}

export interface PlayCanvasInstanceBranchInput {
  readonly id: string
  readonly branchId?: string
  readonly revision: number
  readonly digest?: string
  readonly count: number
  readonly verticesPerInstance?: 4
  readonly quadWidth: number
  readonly quadHeight: number
  readonly basePositions: Float32Array
  readonly displacementsY?: Float32Array
  readonly color?: PlayCanvasColor
  readonly sampleIds?: ReadonlyArray<string>
  readonly unlit?: boolean
  readonly billboard?: boolean
}

export interface PlayCanvasSceneInput {
  readonly sceneRevision: number
  readonly viewId?: string
  readonly backgroundColor?: PlayCanvasColor
  readonly camera: PlayCanvasCameraInput
  readonly meshes?: ReadonlyArray<PlayCanvasMeshBranchInput>
  readonly instances?: ReadonlyArray<PlayCanvasInstanceBranchInput>
  readonly enableDefaultLight?: boolean
}

export interface PlayCanvasFrameReceipt {
  readonly engine: 'playcanvas'
  readonly version: string
  readonly backend: PlayCanvasBackendKind
  readonly sourceFrameToken: string
  readonly sceneRevision: number
  readonly viewId: string
  readonly cameraRevision: number
  readonly shadersReady: boolean
  readonly assetsReady: boolean
  readonly drawnTriangles: number
  readonly drawnEdges: number
  readonly drawnCurves: number
  readonly drawnPoints: number
  readonly drawnInstances: number
  readonly drawnPrimitives: number
  readonly width: number
  readonly height: number
  readonly subjectRendered: boolean
  readonly firstSubjectFrameAt: number
  readonly assetsReadyAt: number
  readonly shadersReadyAt: number
  readonly interactionReadyAt: number
  readonly readinessSource: 'explicit-scene'
  readonly entityIds: ReadonlyArray<string>
  readonly branchResourceIds: Readonly<Record<string, string>>
  readonly materialCount: number
  readonly lightCount: number
  readonly shadowPasses: number
  readonly unrelatedPostEffects: number
  readonly renderedAt: number
}

export type PlayCanvasLossMode =
  | 'recoverable-webgl'
  | 'recoverable-webgpu'
  | 'unavailable-after-loss'
  | 'failed-restoration'

export interface PlayCanvasLossOutcome {
  readonly case: PlayCanvasLossMode
  readonly status: 'recovered' | 'degraded' | 'unavailable' | 'failed'
  readonly lostAt: number
  readonly settledAt: number
  readonly drawnPrimitivesAfter: number
  readonly gpuDispatchesAfterFailure: number
  readonly deviceRecreated?: boolean
  readonly lostReason?: string
  readonly backendBefore?: PlayCanvasBackendKind
  readonly backendAfter?: PlayCanvasBackendKind
  readonly deviceGeneration?: number
  readonly reason?: string
}

export interface PlayCanvasProviderOptions {
  readonly viewId?: string
  readonly preferredBackend?: PlayCanvasBackendKind
  readonly forceWebGL2?: boolean
  readonly preserveDrawingBuffer?: boolean
  readonly antialias?: boolean
  readonly enableDefaultLight?: boolean
}
