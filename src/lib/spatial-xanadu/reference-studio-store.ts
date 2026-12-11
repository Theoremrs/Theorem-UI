// SOURCING: zustand. In-memory reference model for the SSX 1.0 probe harness and the
// reference CAD studio story. It is a fixture, not an owner: its canvases, CAD objects,
// graph runs, chat seeds, drafts and terminal record are simulated in memory and are never
// saved or sent to Theorem. Product surfaces use the Spaces, Xanadu, composer and terminal
// owners instead (SSX10-R01). Comments citing requirement IDs below describe what the
// fixture models, not product compliance.

import { create } from 'zustand'
import type {
  CadCanonicalObject,
  CadParameters,
  FencedEditOutcome,
  SpatialComputationalGraph,
} from './cad-domain'
import {
  applyFencedCadDomainEdit,
  connectTypedGraphPorts,
  createCadCanonicalObject,
  createReferenceCadStudioScene,
  executeComputationalGraph,
  mutateCadObjectCanonical,
} from './cad-domain'
import { canonicalJsonString, sha256Hex } from './sha256'
import type {
  OcclusionRegion,
  ProjectionMode,
  RectCss,
  SpatialCameraState,
  StandardCadOrientation,
  Vec2,
  Vec3,
  ViewportContract,
} from './spatial-core'
import {
  applyStandardCadView,
  createDefaultSpatialCamera,
  fitBoundsInSafeViewport,
  orbitCamera,
  panCamera,
  switchCameraProjection,
  zoomCameraFocusPreserving,
} from './spatial-core'

export type RelationLayerKind =
  | 'computational'
  | 'discourse'
  | 'citation'
  | 'derivation'
  | 'placement'

export type SettledSeedRecord = {
  seedId: string
  kind: 'chat-block' | 'artifact' | 'cad-solid' | 'terminal-session'
  objectId: string
  revision: string
  sourceSha256: string
  runId: string
  runtimeInstanceId: string
  sourceThreadId: string
  sourceMessageId?: string
  subanchorSelector?: string
  followPolicy: 'pinned' | 'follow-current'
  excerpt: string
  createdAtMs: number
}

export type SpatialPlacementRecord = {
  placementId: string
  canvasId: string
  subjectKind: 'cad-solid' | 'graph-node' | 'xanadu-seed' | 'terminal-session'
  /** Canonical domain or seed identity (shared across multiple placements/canvases). */
  objectId: string
  graphNodeId?: string
  pinnedRevision?: string
  followPolicy: 'pinned' | 'follow-current'
  /** 2D logical graph/workspace coordinates [x, y] — distinct from 3D CAD dimensions! */
  graphPlacement: Vec2
  /** 3D scene placement offset [x, y, z] in declared scene coordinates. */
  scenePosition: Vec3
  frameless: boolean
  label: string
  /** Unknown optional extension metadata preserved round-trip across saves/migrations (SSX10-R27). */
  unknownExtensions?: Record<string, unknown>
}

export type SpatialCanvasRecord = {
  schema: 'theorem.spatial-canvas/1'
  canvasId: string
  title: string
  declaredSceneUnit: 'mm' | 'm' | 'wu'
  placementIds: readonly string[]
  /** Retained pre-migration flat 2D snapshot for reversible rollback (SSX10-R27, A13). */
  preMigrationSnapshot?: unknown
  unknownExtensions?: Record<string, unknown>
}

/**
 * Persisted/scoped view record for `(viewId, participantId)`.
 * Deliberately NEVER stores temporary DOM/WebGL `mountId` inside persisted state (SSX10-A03).
 */
export type ScopedSpatialViewState = {
  viewId: string
  canvasId: string
  participantId: string
  presentationMode: 'spatial-3d' | 'flat-graph' | 'flow'
  camera: SpatialCameraState
  showWorldGrid: boolean
  selectedObjectIds: readonly string[]
  selectedSubentity: {
    objectId: string
    selector: string
    capturedRevision: string
    capturedCameraGeneration: number
    capturedMountId: string
  } | null
  hoveredObjectId: string | null
  /** Presentation-only turntable orientation in degrees (never edits CAD feature history! SSX10-R06). */
  presentationRotationDeg: Record<string, number>
  turntableActiveIds: readonly string[]
  visibleRelationLayers: Record<RelationLayerKind, boolean>
  followPresenterId: string | null
}

export type ParticipantLaneEvent =
  | {
      eventId: string
      kind: 'human-contribution' | 'agent-contribution'
      participantId: string
      text: string
      createdAtMs: number
    }
  | {
      eventId: string
      /** Typed tool-batch observation attached to run context — NEVER a fabricated user message (SSX10-R17). */
      kind: 'tool-observation'
      participantId: string
      runId: string
      observedViewId: string
      observedRevision: string
      summary: string
      createdAtMs: number
    }
  | {
      eventId: string
      /** Restrained agent arrangement proposal — does NOT move human camera or steal focus (SSX10-R18). */
      kind: 'proposed-arrangement'
      participantId: string
      runId: string
      targetObjectId: string
      proposedScenePosition: Vec3
      applied: boolean
      createdAtMs: number
    }

export type SpatialDiscussionRecord = {
  discussionId: string
  title: string
  parentThreadIds: readonly string[]
  seedRefs: ReadonlyArray<{
    seedId: string
    objectId: string
    revision: string
    sourceSha256: string
    subanchorSelector?: string
  }>
  worldAnchorScene: Vec3
  participantLanes: ReadonlyArray<{
    participantId: string
    displayName: string
    role: 'human' | 'foreground_agent' | 'peer_agent'
    runState: 'idle' | 'running' | 'completed'
    activeRunId?: string
  }>
  events: readonly ParticipantLaneEvent[]
}

export type ActiveChatContinuityState = {
  viewId: string
  threadId: string
  unsentDraft: string
  attachments: readonly string[]
  scrollOffsetPx: number
  terminalSessions: Readonly<
    Record<
      string,
      {
        sessionId: string
        ptyId: string
        surface: 'flow' | 'spatial-canvas'
        scrollbackLines: readonly string[]
      }
    >
  >
}

export type SurfaceActionEvent = {
  seq: number
  timestampIso: string
  commandId: string
  actor: 'human-pointer' | 'human-keyboard' | 'agent-seam'
  category:
    | 'camera'
    | 'placement'
    | 'presentation-rotation'
    | 'domain-edit'
    | 'graph-execution'
    | 'view-toggle'
    | 'xanadu-transfer'
    | 'lifecycle'
  viewId?: string
  objectId?: string
  beforeRevision?: string
  afterRevision?: string
  outcome: 'completed' | 'rejected'
  detail?: Record<string, unknown>
}

export type SpatialWorkspaceStoreState = {
  cadObjects: Record<string, CadCanonicalObject>
  settledSeeds: Record<string, SettledSeedRecord>
  graph: SpatialComputationalGraph
  canvases: Record<string, SpatialCanvasRecord>
  placements: Record<string, SpatialPlacementRecord>
  views: Record<string, ScopedSpatialViewState>
  savedViewSnapshots: Record<string, ScopedSpatialViewState>
  activeMountIdsByView: Record<string, string>
  occlusionsByView: Record<string, readonly OcclusionRegion[]>
  discussions: Record<string, SpatialDiscussionRecord>
  chatContinuity: ActiveChatContinuityState
  eventTrace: readonly SurfaceActionEvent[]

  // Lifecycle & view actions
  registerViewMount: (viewId: string, canvasId?: string, participantId?: string) => string
  unregisterViewMount: (viewId: string, mountId: string) => void
  saveViewBookmark: (viewId: string) => ScopedSpatialViewState
  restoreSavedView: (viewId: string) => ScopedSpatialViewState | null
  setViewOcclusions: (viewId: string, regions: readonly OcclusionRegion[]) => void

  // Distinct Action 1: Camera (view-scoped only)
  orbitViewCamera: (
    viewId: string,
    deltaYawDeg: number,
    deltaPitchDeg: number,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  panViewCamera: (
    viewId: string,
    deltaCssX: number,
    deltaCssY: number,
    viewport: ViewportContract,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  zoomViewCamera: (
    viewId: string,
    zoomFactor: number,
    cursorCss: Vec2,
    viewport: ViewportContract,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  setViewProjection: (
    viewId: string,
    mode: ProjectionMode,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  setViewStandardOrientation: (
    viewId: string,
    orientation: StandardCadOrientation,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  fitViewToSubjects: (
    viewId: string,
    viewport: ViewportContract,
    onlySelected?: boolean,
  ) => void
  toggleViewGrid: (
    viewId: string,
    actor?: SurfaceActionEvent['actor'],
  ) => boolean

  // Distinct Action 2: Placement (composition-scoped only; never mutates CAD or runs graph)
  movePlacement: (
    placementId: string,
    deltaGraph: Vec2,
    deltaScene?: Vec3,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  duplicatePlacementToCanvas: (
    sourcePlacementId: string,
    targetCanvasId: string,
    graphPos?: Vec2,
    scenePos?: Vec3,
  ) => SpatialPlacementRecord
  removePlacementOnly: (placementId: string) => void

  // Distinct Action 3: Presentation-only rotation (view-scoped; never edits CAD history)
  rotatePresentationLocal: (
    viewId: string,
    objectId: string,
    deltaDeg: number,
  ) => void

  // Selection & Fenced Domain Edits (Action 4)
  selectSubjectInView: (
    viewId: string,
    objectId: string | null,
    subentitySelector?: string,
    actor?: SurfaceActionEvent['actor'],
  ) => void
  editCadParameterFenced: (params: {
    objectId: string
    expectedRevision: string
    subentitySelector?: string
    viewId?: string
    selectionMountId?: string
    selectionCameraGeneration?: number
    requireCameraFreshness?: boolean
    patch: Partial<CadParameters>
    actor?: SurfaceActionEvent['actor']
  }) => FencedEditOutcome
  advanceCanonicalObjectDirectly: (
    objectId: string,
    patch: Partial<CadParameters>,
  ) => CadCanonicalObject
  connectGraphPorts: (params: {
    fromNodeId: string
    fromPortId: string
    toNodeId: string
    toPortId: string
    kind?: 'computational' | 'discourse' | 'citation' | 'derivation'
  }) => ReturnType<typeof connectTypedGraphPorts>
  runGraphExplicitly: (actor?: SurfaceActionEvent['actor']) => string

  // Xanadu Chat <-> Spatial Continuity & Participant Lanes
  setChatDraftAndAttachments: (
    draft: string,
    attachments?: readonly string[],
    threadId?: string,
  ) => void
  captureSettledSeedFromChat: (params: {
    seedId?: string
    objectId: string
    excerpt?: string
    subanchorSelector?: string
    followPolicy?: 'pinned' | 'follow-current'
  }) => SettledSeedRecord
  transferSeedToCanvas: (params: {
    seedId: string
    canvasId: string
    viewId: string
    graphPlacement?: Vec2
    scenePosition?: Vec3
  }) => SpatialPlacementRecord
  startContinuationFromPinnedSeeds: (params: {
    seedIds: readonly string[]
    title: string
    worldAnchorScene?: Vec3
  }) => { discussion: SpatialDiscussionRecord; continuationRunId: string }
  recordAgentObservationOrProposal: (
    discussionId: string,
    event: Omit<ParticipantLaneEvent, 'eventId' | 'createdAtMs'>,
  ) => void
  relocateLiveTerminal: (
    sessionId: string,
    targetSurface: 'flow' | 'spatial-canvas',
  ) => void
  migrateFlatCanvasSnapshot: (flatPayload: {
    schema: string
    requiredUnsupportedVersion?: boolean
    canvasId: string
    title: string
    nodes: ReadonlyArray<{
      id: string
      objectId: string
      x: number
      y: number
      label: string
      unknownMeta?: Record<string, unknown>
    }>
    unknownCanvasMeta?: Record<string, unknown>
  }) => { ok: boolean; error?: string; canvas?: SpatialCanvasRecord }
  resetToReferenceScene: () => void
}

export const SHARED_GRID_TOGGLE_COMMAND_ID = 'theorem.surface.toggle-world-grid'

function buildInitialWorkspaceData() {
  const { cadObjects, graph } = createReferenceCadStudioScene()
  const mainCanvasId = 'canvas:studio-main'
  const secondaryCanvasId = 'canvas:studio-secondary'

  const placements: Record<string, SpatialPlacementRecord> = {
    'place:input1': {
      placementId: 'place:input1',
      canvasId: mainCanvasId,
      subjectKind: 'cad-solid',
      objectId: 'cad:flange-input1',
      graphNodeId: 'input1',
      followPolicy: 'follow-current',
      graphPlacement: [150, 80],
      scenePosition: [-12, -4, 0],
      frameless: true,
      label: 'input1',
    },
    'place:input2': {
      placementId: 'place:input2',
      canvasId: mainCanvasId,
      subjectKind: 'cad-solid',
      objectId: 'cad:spool-input2',
      graphNodeId: 'input2',
      followPolicy: 'follow-current',
      graphPlacement: [150, 260],
      scenePosition: [-12, 12, 0],
      frameless: true,
      label: 'input2',
    },
    'place:merge1': {
      placementId: 'place:merge1',
      canvasId: mainCanvasId,
      subjectKind: 'graph-node',
      objectId: 'node:merge1',
      graphNodeId: 'merge1',
      followPolicy: 'follow-current',
      graphPlacement: [420, 120],
      scenePosition: [4, 2, 4],
      frameless: false,
      label: 'Merge',
    },
    'place:output1': {
      placementId: 'place:output1',
      canvasId: mainCanvasId,
      subjectKind: 'cad-solid',
      objectId: 'cad:merged-output1',
      graphNodeId: 'output1',
      followPolicy: 'follow-current',
      graphPlacement: [680, 120],
      scenePosition: [18, 2, 0],
      frameless: true,
      label: 'output1',
    },
    'place:secondary-input1': {
      placementId: 'place:secondary-input1',
      canvasId: secondaryCanvasId,
      subjectKind: 'cad-solid',
      objectId: 'cad:flange-input1',
      graphNodeId: 'input1',
      followPolicy: 'follow-current',
      graphPlacement: [200, 140],
      scenePosition: [0, 0, 0],
      frameless: true,
      label: 'input1 (Inspection Canvas B)',
    },
  }

  const canvases: Record<string, SpatialCanvasRecord> = {
    [mainCanvasId]: {
      schema: 'theorem.spatial-canvas/1',
      canvasId: mainCanvasId,
      title: 'Part Studio & Discourse',
      declaredSceneUnit: 'mm',
      placementIds: [
        'place:input1',
        'place:input2',
        'place:merge1',
        'place:output1',
      ],
    },
    [secondaryCanvasId]: {
      schema: 'theorem.spatial-canvas/1',
      canvasId: secondaryCanvasId,
      title: 'Secondary Verification Canvas',
      declaredSceneUnit: 'mm',
      placementIds: ['place:secondary-input1'],
    },
  }

  const makeView = (
    viewId: string,
    canvasId: string,
    participantId = 'human',
  ): ScopedSpatialViewState => ({
    viewId,
    canvasId,
    participantId,
    presentationMode: 'spatial-3d',
    camera: createDefaultSpatialCamera({
      pivot: [2, 2, 1.5],
      yawDeg: 35,
      pitchDeg: 30,
      radiusScene: 58,
      orthoHeightScene: 44,
    }),
    showWorldGrid: true,
    selectedObjectIds: [],
    selectedSubentity: null,
    hoveredObjectId: null,
    presentationRotationDeg: {},
    turntableActiveIds: [],
    visibleRelationLayers: {
      computational: true,
      discourse: true,
      citation: true,
      derivation: true,
      placement: false,
    },
    followPresenterId: null,
  })

  const views: Record<string, ScopedSpatialViewState> = {
    'view:studio-main': makeView('view:studio-main', mainCanvasId),
    'view:studio-secondary': makeView('view:studio-secondary', secondaryCanvasId),
  }

  // Initial execution of the reference graph so `executionIds` starts with a settled baseline run.
  const initialExec = executeComputationalGraph({
    graph,
    cadObjects,
    executionId: 'exec:initial-studio-seed',
  })

  const settledFlange =
    initialExec.cadObjects['cad:flange-input1'] ??
    cadObjects['cad:flange-input1']!
  const settledSeeds: Record<string, SettledSeedRecord> = {
    'seed:settled-flange-r1': {
      seedId: 'seed:settled-flange-r1',
      kind: 'cad-solid',
      objectId: settledFlange.objectId,
      revision: settledFlange.revision,
      sourceSha256: settledFlange.sourceSha256,
      runId: initialExec.executionId,
      runtimeInstanceId: 'runtime:cad-kernel-1',
      sourceThreadId: 'thread:design-review-1',
      sourceMessageId: 'msg:settled-01',
      followPolicy: 'pinned',
      excerpt:
        'Settled Mounting Flange specification: 10mm base width with top bore chamfer.',
      createdAtMs: 1796950000000,
    },
  }

  const chatContinuity: ActiveChatContinuityState = {
    viewId: 'view:chat-flow-1',
    threadId: 'thread:design-review-1',
    unsentDraft: '',
    attachments: [],
    scrollOffsetPx: 0,
    terminalSessions: {
      'term:pty-1': {
        sessionId: 'term:pty-1',
        ptyId: 'pty:theorem-shell-01',
        surface: 'flow',
        scrollbackLines: ['$ cargo test --workspace', 'test result: ok. 42 passed'],
      },
    },
  }

  return {
    cadObjects: initialExec.cadObjects,
    settledSeeds,
    graph: initialExec.graph,
    canvases,
    placements,
    views,
    savedViewSnapshots: {},
    activeMountIdsByView: {},
    occlusionsByView: {},
    discussions: {},
    chatContinuity,
    eventTrace: [] as readonly SurfaceActionEvent[],
  }
}

let mountCounter = 0

function makeDefaultView(
  viewId: string,
  canvasId: string,
  participantId: string,
): ScopedSpatialViewState {
  return {
    viewId,
    canvasId,
    participantId,
    presentationMode: 'spatial-3d',
    camera: createDefaultSpatialCamera({
      pivot: [0, 0, 0],
      yawDeg: 35,
      pitchDeg: 28,
      radiusScene: 48,
      orthoHeightScene: 38,
    }),
    showWorldGrid: true,
    selectedObjectIds: [],
    selectedSubentity: null,
    hoveredObjectId: null,
    presentationRotationDeg: {},
    turntableActiveIds: [],
    visibleRelationLayers: {
      computational: true,
      discourse: true,
      citation: true,
      derivation: true,
      placement: false,
    },
    followPresenterId: null,
  }
}

export const useSpatialWorkspaceStore = create<SpatialWorkspaceStoreState>()(
  (set, get) => ({
    ...buildInitialWorkspaceData(),

    registerViewMount: (
      viewId,
      canvasId = 'canvas:studio-main',
      participantId = 'human',
    ) => {
      mountCounter += 1
      const mountId = `mount:${viewId}:${mountCounter}:${Math.random().toString(36).slice(2, 7)}`
      set((state) => {
        const existing =
          state.views[viewId] ??
          state.savedViewSnapshots[viewId] ??
          makeDefaultView(viewId, canvasId, participantId)
        return {
          views: { ...state.views, [viewId]: structuredClone(existing) },
          activeMountIdsByView: {
            ...state.activeMountIdsByView,
            [viewId]: mountId,
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.mount',
              actor: 'agent-seam',
              category: 'lifecycle',
              viewId,
              outcome: 'completed',
              detail: { mountId, canvasId },
            },
          ],
        }
      })
      return mountId
    },

    unregisterViewMount: (viewId, mountId) => {
      set((state) => {
        const nextMounts = { ...state.activeMountIdsByView }
        if (nextMounts[viewId] === mountId) {
          delete nextMounts[viewId]
        }
        return {
          activeMountIdsByView: nextMounts,
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.dispose',
              actor: 'agent-seam',
              category: 'lifecycle',
              viewId,
              outcome: 'completed',
              detail: { disposedMountId: mountId },
            },
          ],
        }
      })
    },

    saveViewBookmark: (viewId) => {
      const view = get().views[viewId]
      if (!view) throw new Error(`View "${viewId}" not found.`)
      // Strip transient selection mount references so persisted view state never leaks mount IDs (SSX10-A03).
      const cleanSnapshot: ScopedSpatialViewState = {
        ...structuredClone(view),
        hoveredObjectId: null,
        selectedSubentity: view.selectedSubentity
          ? { ...view.selectedSubentity, capturedMountId: 'persisted' }
          : null,
      }
      set((state) => ({
        savedViewSnapshots: {
          ...state.savedViewSnapshots,
          [viewId]: cleanSnapshot,
        },
      }))
      return cleanSnapshot
    },

    restoreSavedView: (viewId) => {
      const saved = get().savedViewSnapshots[viewId]
      if (!saved) return null
      const restored = structuredClone(saved)
      set((state) => ({
        views: {
          ...state.views,
          [viewId]: restored,
        },
      }))
      return restored
    },

    setViewOcclusions: (viewId, regions) => {
      set((state) => ({
        occlusionsByView: { ...state.occlusionsByView, [viewId]: regions },
      }))
    },

    orbitViewCamera: (
      viewId,
      deltaYawDeg,
      deltaPitchDeg,
      actor = 'human-pointer',
    ) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const nextCamera = orbitCamera(view.camera, deltaYawDeg, deltaPitchDeg)
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, camera: nextCamera },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.camera.orbit',
              actor,
              category: 'camera',
              viewId,
              outcome: 'completed',
              detail: {
                yawDeg: nextCamera.yawDeg,
                pitchDeg: nextCamera.pitchDeg,
                generation: nextCamera.generation,
              },
            },
          ],
        }
      })
    },

    panViewCamera: (
      viewId,
      deltaCssX,
      deltaCssY,
      viewport,
      actor = 'human-pointer',
    ) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const nextCamera = panCamera(
          view.camera,
          deltaCssX,
          deltaCssY,
          viewport,
        )
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, camera: nextCamera },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.camera.pan',
              actor,
              category: 'camera',
              viewId,
              outcome: 'completed',
              detail: {
                pivot: nextCamera.pivot,
                generation: nextCamera.generation,
              },
            },
          ],
        }
      })
    },

    zoomViewCamera: (
      viewId,
      zoomFactor,
      cursorCss,
      viewport,
      actor = 'human-pointer',
    ) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const nextCamera = zoomCameraFocusPreserving(
          view.camera,
          zoomFactor,
          cursorCss,
          viewport,
        )
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, camera: nextCamera },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.camera.zoom',
              actor,
              category: 'camera',
              viewId,
              outcome: 'completed',
              detail: {
                radiusScene: nextCamera.radiusScene,
                orthoHeightScene: nextCamera.orthoHeightScene,
                generation: nextCamera.generation,
              },
            },
          ],
        }
      })
    },

    setViewProjection: (viewId, mode, actor = 'human-pointer') => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const nextCamera = switchCameraProjection(view.camera, mode)
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, camera: nextCamera },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.camera.projection',
              actor,
              category: 'camera',
              viewId,
              outcome: 'completed',
              detail: { projection: mode, generation: nextCamera.generation },
            },
          ],
        }
      })
    },

    setViewStandardOrientation: (
      viewId,
      orientation,
      actor = 'human-pointer',
    ) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const nextCamera = applyStandardCadView(view.camera, orientation)
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, camera: nextCamera },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.camera.preset',
              actor,
              category: 'camera',
              viewId,
              outcome: 'completed',
              detail: { orientation, generation: nextCamera.generation },
            },
          ],
        }
      })
    },

    fitViewToSubjects: (viewId, viewport, onlySelected = false) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const canvas = state.canvases[view.canvasId]
        const placements = (canvas?.placementIds ?? [])
          .map((id) => state.placements[id])
          .filter((p): p is SpatialPlacementRecord => Boolean(p))
        const filtered =
          onlySelected && view.selectedObjectIds.length > 0
            ? placements.filter((p) =>
                view.selectedObjectIds.includes(p.objectId),
              )
            : placements
        const targets = filtered.length > 0 ? filtered : placements
        if (targets.length === 0) return {}

        const min: Vec3 = [Infinity, Infinity, Infinity]
        const max: Vec3 = [-Infinity, -Infinity, -Infinity]
        for (const p of targets) {
          const cad = state.cadObjects[p.objectId]
          const localMin = cad ? cad.aabbLocal.min : ([-3, -3, -1] as Vec3)
          const localMax = cad ? cad.aabbLocal.max : ([3, 3, 2] as Vec3)
          for (const i of [0, 1, 2] as const) {
            min[i] = Math.min(min[i], p.scenePosition[i] + localMin[i])
            max[i] = Math.max(max[i], p.scenePosition[i] + localMax[i])
          }
        }
        const occlusions = state.occlusionsByView[viewId] ?? []
        const nextCamera = fitBoundsInSafeViewport(
          { min, max },
          view.camera,
          viewport,
          occlusions,
        )
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, camera: nextCamera },
          },
        }
      })
    },

    toggleViewGrid: (viewId, actor = 'human-keyboard') => {
      let nextVal = true
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        nextVal = !view.showWorldGrid
        return {
          views: {
            ...state.views,
            [viewId]: { ...view, showWorldGrid: nextVal },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: SHARED_GRID_TOGGLE_COMMAND_ID,
              actor,
              category: 'view-toggle',
              viewId,
              outcome: 'completed',
              detail: { showWorldGrid: nextVal },
            },
          ],
        }
      })
      return nextVal
    },

    movePlacement: (
      placementId,
      deltaGraph,
      deltaScene,
      actor = 'human-pointer',
    ) => {
      set((state) => {
        const current = state.placements[placementId]
        if (!current) return {}
        const nextGraph: Vec2 = [
          current.graphPlacement[0] + deltaGraph[0],
          current.graphPlacement[1] + deltaGraph[1],
        ]
        const nextScene: Vec3 = deltaScene
          ? [
              current.scenePosition[0] + deltaScene[0],
              current.scenePosition[1] + deltaScene[1],
              current.scenePosition[2] + deltaScene[2],
            ]
          : current.scenePosition
        return {
          placements: {
            ...state.placements,
            [placementId]: {
              ...current,
              graphPlacement: nextGraph,
              scenePosition: nextScene,
            },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.placement.move',
              actor,
              category: 'placement',
              objectId: current.objectId,
              outcome: 'completed',
              detail: {
                placementId,
                graphPlacement: nextGraph,
                scenePosition: nextScene,
              },
            },
          ],
        }
      })
    },

    duplicatePlacementToCanvas: (
      sourcePlacementId,
      targetCanvasId,
      graphPos,
      scenePos,
    ) => {
      const state = get()
      const src = state.placements[sourcePlacementId]
      if (!src) throw new Error(`Placement "${sourcePlacementId}" not found.`)
      const placementId = `place:${targetCanvasId}:${Object.keys(state.placements).length + 1}`
      const created: SpatialPlacementRecord = {
        ...structuredClone(src),
        placementId,
        canvasId: targetCanvasId,
        graphPlacement: graphPos ?? [src.graphPlacement[0] + 40, src.graphPlacement[1] + 40],
        scenePosition: scenePos ?? [...src.scenePosition],
      }
      set((curr) => {
        const canvas = curr.canvases[targetCanvasId] ?? {
          schema: 'theorem.spatial-canvas/1' as const,
          canvasId: targetCanvasId,
          title: targetCanvasId,
          declaredSceneUnit: 'mm' as const,
          placementIds: [],
        }
        return {
          placements: { ...curr.placements, [placementId]: created },
          canvases: {
            ...curr.canvases,
            [targetCanvasId]: {
              ...canvas,
              placementIds: [...canvas.placementIds, placementId],
            },
          },
        }
      })
      return created
    },

    removePlacementOnly: (placementId) => {
      // Removing a placement NEVER deletes the canonical CAD/document subject or stops runtime sessions (SSX10-R01, R12).
      set((state) => {
        const target = state.placements[placementId]
        if (!target) return {}
        const nextPlacements = { ...state.placements }
        delete nextPlacements[placementId]
        const canvas = state.canvases[target.canvasId]
        return {
          placements: nextPlacements,
          canvases: canvas
            ? {
                ...state.canvases,
                [target.canvasId]: {
                  ...canvas,
                  placementIds: canvas.placementIds.filter(
                    (id) => id !== placementId,
                  ),
                },
              }
            : state.canvases,
        }
      })
    },

    rotatePresentationLocal: (viewId, objectId, deltaDeg) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const prev = view.presentationRotationDeg[objectId] ?? 0
        return {
          views: {
            ...state.views,
            [viewId]: {
              ...view,
              presentationRotationDeg: {
                ...view.presentationRotationDeg,
                [objectId]: (prev + deltaDeg) % 360,
              },
            },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.presentation.rotate',
              actor: 'human-pointer',
              category: 'presentation-rotation',
              viewId,
              objectId,
              outcome: 'completed',
              detail: { angleDeg: (prev + deltaDeg) % 360 },
            },
          ],
        }
      })
    },

    selectSubjectInView: (
      viewId,
      objectId,
      subentitySelector,
      actor = 'human-pointer',
    ) => {
      set((state) => {
        const view = state.views[viewId]
        if (!view) return {}
        const cad = objectId ? state.cadObjects[objectId] : undefined
        const mountId = state.activeMountIdsByView[viewId] ?? 'unmounted'
        return {
          views: {
            ...state.views,
            [viewId]: {
              ...view,
              selectedObjectIds: objectId ? [objectId] : [],
              selectedSubentity:
                objectId && subentitySelector && cad
                  ? {
                      objectId,
                      selector: subentitySelector,
                      capturedRevision: cad.revision,
                      capturedCameraGeneration: view.camera.generation,
                      capturedMountId: mountId,
                    }
                  : null,
            },
          },
          eventTrace: [
            ...state.eventTrace,
            {
              seq: state.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.surface.select',
              actor,
              category: 'view-toggle',
              viewId,
              objectId: objectId ?? undefined,
              outcome: 'completed',
              detail: { subentitySelector: subentitySelector ?? null },
            },
          ],
        }
      })
    },

    editCadParameterFenced: (params) => {
      const state = get()
      const current = state.cadObjects[params.objectId]
      if (!current) {
        throw new Error(`Canonical CAD object "${params.objectId}" not found.`)
      }
      const activeMounts = new Set(Object.values(state.activeMountIdsByView))
      const currentCamGen = params.viewId
        ? state.views[params.viewId]?.camera.generation
        : undefined
      const result = applyFencedCadDomainEdit({
        current,
        expectedRevision: params.expectedRevision,
        subentitySelector: params.subentitySelector,
        activeSurfaceInstanceIds: params.selectionMountId
          ? activeMounts
          : undefined,
        selectionSurfaceInstanceId: params.selectionMountId,
        currentCameraGeneration: currentCamGen,
        selectionCameraGeneration: params.selectionCameraGeneration,
        requireCameraFreshness: params.requireCameraFreshness,
        parameterPatch: params.patch,
      })

      set((curr) => ({
        cadObjects:
          result.outcome === 'applied'
            ? {
                ...curr.cadObjects,
                [params.objectId]: result.updatedObject,
              }
            : curr.cadObjects,
        eventTrace: [
          ...curr.eventTrace,
          {
            seq: curr.eventTrace.length + 1,
            timestampIso: new Date().toISOString(),
            commandId: 'theorem.cad.edit-parameter',
            actor: params.actor ?? 'human-pointer',
            category: 'domain-edit',
            viewId: params.viewId,
            objectId: params.objectId,
            beforeRevision: current.revision,
            afterRevision:
              result.outcome === 'applied'
                ? result.newRevision
                : current.revision,
            outcome: result.outcome === 'applied' ? 'completed' : 'rejected',
            detail:
              result.outcome === 'applied'
                ? {
                    resolvedSelector: result.resolvedSelector,
                    rawNativeCode: result.rawNativeCode,
                    patch: params.patch,
                  }
                : {
                    reasonCode: result.reasonCode,
                    rawNativeCode: result.rawNativeCode,
                    message: result.message,
                  },
          },
        ],
      }))
      return result
    },

    advanceCanonicalObjectDirectly: (objectId, patch) => {
      const current = get().cadObjects[objectId]
      if (!current) throw new Error(`Object "${objectId}" not found.`)
      const updated = mutateCadObjectCanonical(current, { parameters: patch })
      set((state) => ({
        cadObjects: { ...state.cadObjects, [objectId]: updated },
      }))
      return updated
    },

    connectGraphPorts: (params) => {
      const res = connectTypedGraphPorts(get().graph, params)
      if (res.ok) {
        set({ graph: res.graph })
      }
      return res
    },

    runGraphExplicitly: (actor = 'human-pointer') => {
      const state = get()
      const executed = executeComputationalGraph({
        graph: state.graph,
        cadObjects: state.cadObjects,
      })
      set((curr) => ({
        graph: executed.graph,
        cadObjects: executed.cadObjects,
        eventTrace: [
          ...curr.eventTrace,
          {
            seq: curr.eventTrace.length + 1,
            timestampIso: new Date().toISOString(),
            commandId: 'theorem.graph.execute',
            actor,
            category: 'graph-execution',
            outcome: 'completed',
            detail: { executionId: executed.executionId },
          },
        ],
      }))
      return executed.executionId
    },

    setChatDraftAndAttachments: (draft, attachments, threadId) => {
      set((state) => ({
        chatContinuity: {
          ...state.chatContinuity,
          unsentDraft: draft,
          ...(attachments !== undefined ? { attachments } : {}),
          ...(threadId !== undefined ? { threadId } : {}),
        },
      }))
    },

    captureSettledSeedFromChat: (params) => {
      const state = get()
      const cad = state.cadObjects[params.objectId]
      const revision =
        cad?.revision ?? `rev:${params.objectId}:settled-1`
      const sourceSha256 =
        cad?.sourceSha256 ??
        sha256Hex(canonicalJsonString({ objectId: params.objectId, excerpt: params.excerpt ?? '' }))
      const runId =
        state.graph.executionIds.at(-1) ?? 'exec:chat-settled-run-1'
      const seedId =
        params.seedId ?? `seed:${params.objectId}:${Object.keys(state.settledSeeds).length + 1}`

      const seed: SettledSeedRecord = {
        seedId,
        kind: cad ? 'cad-solid' : 'chat-block',
        objectId: params.objectId,
        revision,
        sourceSha256,
        runId,
        runtimeInstanceId: 'runtime:theorem-session-1',
        sourceThreadId: state.chatContinuity.threadId,
        sourceMessageId: 'msg:settled-turn',
        subanchorSelector: params.subanchorSelector,
        followPolicy: params.followPolicy ?? 'pinned',
        excerpt:
          params.excerpt ??
          `Settled seed from ${params.objectId} @ ${revision}`,
        createdAtMs: Date.now(),
      }
      set((curr) => ({
        settledSeeds: { ...curr.settledSeeds, [seedId]: seed },
      }))
      return seed
    },

    transferSeedToCanvas: (params) => {
      const state = get()
      const seed = state.settledSeeds[params.seedId]
      if (!seed) throw new Error(`Settled seed "${params.seedId}" not found.`)
      // Transferring a settled seed NEVER reruns the seed or overwrites its pinned revision with newer head,
      // and NEVER resets the active chat draft or attachments (SSX10-R14, R15; SSX10-A04)!
      const placementId = `place:seed:${seed.seedId}:${Object.keys(state.placements).length + 1}`
      const placement: SpatialPlacementRecord = {
        placementId,
        canvasId: params.canvasId,
        subjectKind: 'xanadu-seed',
        objectId: seed.objectId,
        pinnedRevision:
          seed.followPolicy === 'pinned' ? seed.revision : undefined,
        followPolicy: seed.followPolicy,
        graphPlacement: params.graphPlacement ?? [300, 320],
        scenePosition: params.scenePosition ?? [4, -12, 0],
        frameless: false,
        label: seed.excerpt.slice(0, 48),
      }

      set((curr) => {
        const canvas = curr.canvases[params.canvasId] ?? {
          schema: 'theorem.spatial-canvas/1' as const,
          canvasId: params.canvasId,
          title: 'Spatial Discourse Canvas',
          declaredSceneUnit: 'mm' as const,
          placementIds: [],
        }
        const existingView =
          curr.views[params.viewId] ??
          makeDefaultView(params.viewId, params.canvasId, 'human')
        return {
          placements: { ...curr.placements, [placementId]: placement },
          canvases: {
            ...curr.canvases,
            [params.canvasId]: {
              ...canvas,
              placementIds: [...canvas.placementIds, placementId],
            },
          },
          views: {
            ...curr.views,
            [params.viewId]: existingView,
          },
          eventTrace: [
            ...curr.eventTrace,
            {
              seq: curr.eventTrace.length + 1,
              timestampIso: new Date().toISOString(),
              commandId: 'theorem.xanadu.transfer-seed',
              actor: 'human-pointer',
              category: 'xanadu-transfer',
              viewId: params.viewId,
              objectId: seed.objectId,
              beforeRevision: seed.revision,
              afterRevision: seed.revision,
              outcome: 'completed',
              detail: { seedId: seed.seedId, placementId },
            },
          ],
        }
      })
      return placement
    },

    startContinuationFromPinnedSeeds: (params) => {
      const state = get()
      const seeds = params.seedIds.map((id) => {
        const found = state.settledSeeds[id]
        if (!found) throw new Error(`Seed "${id}" not found.`)
        return found
      })
      if (seeds.length === 0) {
        throw new Error('Continuation requires at least one pinned seed.')
      }
      const continuationRunId = `run:cont:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
      const discussionId = `disc:${Object.keys(state.discussions).length + 1}`
      const parentThreadIds = [
        ...new Set(seeds.map((s) => s.sourceThreadId)),
      ]
      const discussion: SpatialDiscussionRecord = {
        discussionId,
        title: params.title,
        parentThreadIds,
        seedRefs: seeds.map((s) => ({
          seedId: s.seedId,
          objectId: s.objectId,
          revision: s.revision,
          sourceSha256: s.sourceSha256,
          subanchorSelector: s.subanchorSelector,
        })),
        worldAnchorScene: params.worldAnchorScene ?? [6, -10, 2],
        participantLanes: [
          {
            participantId: 'human',
            displayName: 'Human Designer',
            role: 'human',
            runState: 'idle',
          },
          {
            participantId: 'agent:cad-analyst',
            displayName: 'CAD Analyst',
            role: 'foreground_agent',
            runState: 'running',
            activeRunId: continuationRunId,
          },
        ],
        events: [],
      }

      set((curr) => ({
        discussions: { ...curr.discussions, [discussionId]: discussion },
        graph: {
          ...curr.graph,
          executionIds: [...curr.graph.executionIds, continuationRunId],
        },
        eventTrace: [
          ...curr.eventTrace,
          {
            seq: curr.eventTrace.length + 1,
            timestampIso: new Date().toISOString(),
            commandId: 'theorem.xanadu.start-continuation',
            actor: 'human-pointer',
            category: 'graph-execution',
            outcome: 'completed',
            detail: {
              discussionId,
              continuationRunId,
              seedRefs: discussion.seedRefs,
            },
          },
        ],
      }))
      return { discussion, continuationRunId }
    },

    recordAgentObservationOrProposal: (discussionId, event) => {
      // Explicitly never modifies any human view's camera, selection, or chatContinuity.unsentDraft (SSX10-R17, R18)!
      set((state) => {
        const disc = state.discussions[discussionId]
        if (!disc) return {}
        const fullEvent: ParticipantLaneEvent = {
          ...event,
          eventId: `evt:${disc.events.length + 1}`,
          createdAtMs: Date.now(),
        } as ParticipantLaneEvent
        return {
          discussions: {
            ...state.discussions,
            [discussionId]: {
              ...disc,
              events: [...disc.events, fullEvent],
            },
          },
        }
      })
    },

    relocateLiveTerminal: (sessionId, targetSurface) => {
      set((state) => {
        const term = state.chatContinuity.terminalSessions[sessionId]
        if (!term) return {}
        return {
          chatContinuity: {
            ...state.chatContinuity,
            terminalSessions: {
              ...state.chatContinuity.terminalSessions,
              [sessionId]: {
                ...term,
                // Preserves exact sessionId, ptyId, and scrollbackLines across relocation (SSX10-R14).
                surface: targetSurface,
              },
            },
          },
        }
      })
    },

    migrateFlatCanvasSnapshot: (flatPayload) => {
      if (flatPayload.requiredUnsupportedVersion) {
        return {
          ok: false,
          error: `Unsupported required schema "${flatPayload.schema}"; refusing destructive rewrite.`,
        }
      }
      const nextPlacements: Record<string, SpatialPlacementRecord> = {}
      const placementIds: string[] = []
      for (const node of flatPayload.nodes) {
        const pid = `place:migrated:${node.id}`
        placementIds.push(pid)
        nextPlacements[pid] = {
          placementId: pid,
          canvasId: flatPayload.canvasId,
          subjectKind: 'graph-node',
          objectId: node.objectId,
          followPolicy: 'follow-current',
          graphPlacement: [node.x, node.y],
          // Assigns explicit XY plane coordinates without fabricating CAD millimeter units (SSX10-R27).
          scenePosition: [node.x * 0.05, -node.y * 0.05, 0],
          frameless: false,
          label: node.label,
          unknownExtensions: node.unknownMeta,
        }
      }
      const migratedCanvas: SpatialCanvasRecord = {
        schema: 'theorem.spatial-canvas/1',
        canvasId: flatPayload.canvasId,
        title: flatPayload.title,
        declaredSceneUnit: 'wu',
        placementIds,
        preMigrationSnapshot: structuredClone(flatPayload),
        unknownExtensions: flatPayload.unknownCanvasMeta,
      }
      const viewId = `view:migrated:${flatPayload.canvasId}`
      set((state) => ({
        placements: { ...state.placements, ...nextPlacements },
        canvases: { ...state.canvases, [flatPayload.canvasId]: migratedCanvas },
        views: {
          ...state.views,
          [viewId]: {
            ...makeDefaultView(viewId, flatPayload.canvasId, 'human'),
            camera: switchCameraProjection(
              createDefaultSpatialCamera({ pivot: [0, 0, 0], orthoHeightScene: 40 }),
              'orthographic',
            ),
          },
        },
      }))
      return { ok: true, canvas: migratedCanvas }
    },

    resetToReferenceScene: () => {
      const fresh = buildInitialWorkspaceData()
      const freshObject = createCadCanonicalObject({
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
      fresh.cadObjects[freshObject.objectId] = freshObject
      set(fresh)
    },
  }),
)

// --- Internal Semantic Observation & Command Seam (SSX10-R28, CDF12-A06) ---

export type SurfaceSemanticObservation = {
  viewId: string
  canvasId: string
  mountId: string | null
  cameraGeneration: number
  projection: ProjectionMode
  showWorldGrid: boolean
  occlusionRegions: readonly OcclusionRegion[]
  visibleSubjects: ReadonlyArray<{
    placementId: string
    objectId: string
    revision: string | null
    frameless: boolean
    scenePosition: Vec3
    graphPlacement: Vec2
  }>
  selectedObjectIds: readonly string[]
  selectedSubentity: ScopedSpatialViewState['selectedSubentity']
  supportedCommands: readonly string[]
}

export function observeSpatialSurface(
  viewId: string,
): SurfaceSemanticObservation | null {
  const state = useSpatialWorkspaceStore.getState()
  const view = state.views[viewId]
  if (!view) return null
  const canvas = state.canvases[view.canvasId]
  const visibleSubjects = (canvas?.placementIds ?? [])
    .map((pid) => state.placements[pid])
    .filter((p): p is SpatialPlacementRecord => Boolean(p))
    .map((p) => ({
      placementId: p.placementId,
      objectId: p.objectId,
      revision: p.pinnedRevision ?? state.cadObjects[p.objectId]?.revision ?? null,
      frameless: p.frameless,
      scenePosition: p.scenePosition,
      graphPlacement: p.graphPlacement,
    }))

  return {
    viewId,
    canvasId: view.canvasId,
    mountId: state.activeMountIdsByView[viewId] ?? null,
    cameraGeneration: view.camera.generation,
    projection: view.camera.projection,
    showWorldGrid: view.showWorldGrid,
    occlusionRegions: state.occlusionsByView[viewId] ?? [],
    visibleSubjects,
    selectedObjectIds: view.selectedObjectIds,
    selectedSubentity: view.selectedSubentity,
    supportedCommands: [
      SHARED_GRID_TOGGLE_COMMAND_ID,
      'theorem.surface.camera.orbit',
      'theorem.surface.camera.projection',
      'theorem.surface.placement.move',
      'theorem.cad.edit-parameter',
      'theorem.graph.execute',
    ],
  }
}

export function dispatchSpatialSurfaceCommand(command: {
  commandId: string
  viewId: string
  actor?: SurfaceActionEvent['actor']
  args?: Record<string, unknown>
}): { ok: boolean; commandId: string; result?: unknown; error?: string } {
  const store = useSpatialWorkspaceStore.getState()
  const actor = command.actor ?? 'agent-seam'
  switch (command.commandId) {
    case SHARED_GRID_TOGGLE_COMMAND_ID: {
      const next = store.toggleViewGrid(command.viewId, actor)
      return {
        ok: true,
        commandId: SHARED_GRID_TOGGLE_COMMAND_ID,
        result: { showWorldGrid: next },
      }
    }
    case 'theorem.surface.camera.orbit': {
      const dyaw = Number(command.args?.deltaYawDeg ?? 0)
      const dpitch = Number(command.args?.deltaPitchDeg ?? 0)
      store.orbitViewCamera(command.viewId, dyaw, dpitch, actor)
      return { ok: true, commandId: command.commandId }
    }
    case 'theorem.surface.camera.projection': {
      const mode =
        command.args?.projection === 'orthographic'
          ? 'orthographic'
          : 'perspective'
      store.setViewProjection(command.viewId, mode, actor)
      return { ok: true, commandId: command.commandId }
    }
    case 'theorem.graph.execute': {
      const executionId = store.runGraphExplicitly(actor)
      return {
        ok: true,
        commandId: command.commandId,
        result: { executionId },
      }
    }
    default:
      return {
        ok: false,
        commandId: command.commandId,
        error: `Unsupported surface command "${command.commandId}".`,
      }
  }
}

// Keep RectCss referenced in module type closure
export type { RectCss }
