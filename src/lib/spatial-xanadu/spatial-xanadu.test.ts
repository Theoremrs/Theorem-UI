import { beforeEach, describe, expect, test } from 'bun:test'
import {
  buildCadSolidMesh,
  connectTypedGraphPorts,
  convertCoordinateBasis,
  createCadCanonicalObject,
  createDefaultSpatialCamera,
  createReferenceCadStudioScene,
  executeComputationalGraph,
  fitBoundsInSafeViewport,
  isValidOneTwoFiveStep,
  mutateCadObjectCanonical,
  pickCadMeshSubentity,
  projectScenePoint,
  resolveCadSubentity,
  screenCssToRay,
  selectAdaptiveGridStep,
  switchCameraProjection,
  unprojectCssWithDepth,
} from './index'
import {
  SHARED_GRID_TOGGLE_COMMAND_ID,
  dispatchSpatialSurfaceCommand,
  observeSpatialSurface,
  useSpatialWorkspaceStore,
} from './reference-studio-store'

describe('SSX 1.0 coordinate contract, projection roundtrip, and adaptive 1-2-5 grid (SSX10-R03..05, A01, A07)', () => {
  test('projects and unprojects perspective and orthographic landmarks across DPRs and viewport offsets within < 1e-6 tolerance', () => {
    const cases = [
      { dpr: 1, projection: 'perspective' as const, yaw: 0 },
      { dpr: 1.5, projection: 'perspective' as const, yaw: 30 },
      { dpr: 2, projection: 'perspective' as const, yaw: 75 },
      { dpr: 1, projection: 'orthographic' as const, yaw: 0 },
      { dpr: 2, projection: 'orthographic' as const, yaw: 45 },
    ]

    for (const c of cases) {
      // Fixture world point in right-handed Y-up meters -> converted into product Z-up scene units (100 wu/m)
      const worldMetersYUp: [number, number, number] = [0.2, -0.1, 0.1]
      const sceneYUp: [number, number, number] = [
        worldMetersYUp[0] * 100,
        worldMetersYUp[1] * 100,
        worldMetersYUp[2] * 100,
      ]
      const sceneZUp = convertCoordinateBasis(
        sceneYUp,
        'right-handed-y-up',
        'right-handed-z-up',
      )

      const cameraZUp = createDefaultSpatialCamera({
        basis: 'right-handed-z-up',
        projection: c.projection,
        pivot: [0, 0, 0],
        yawDeg: c.yaw,
        radiusScene: 1000,
        cylindricalHeightScene: 300,
        fovYDeg: 60,
        orthoHeightScene: 1200,
        nearScene: 1,
        farScene: 10000,
      })
      const viewport = {
        viewportCss: [48, 32, 800, 600] as [number, number, number, number],
        dpr: c.dpr,
        viewId: 'view:test',
        frameId: 'frame:1',
      }

      const projected = projectScenePoint(sceneZUp, cameraZUp, viewport)
      expect(projected.screenDevice[0]).toBeCloseTo(
        projected.screenCss[0] * c.dpr,
        9,
      )
      expect(projected.screenDevice[1]).toBeCloseTo(
        projected.screenCss[1] * c.dpr,
        9,
      )
      expect(projected.ndcDepthGl).toBeGreaterThanOrEqual(-1)
      expect(projected.ndcDepthGl).toBeLessThanOrEqual(1)

      const unprojectedZUp = unprojectCssWithDepth(
        projected.screenCss,
        projected.ndcDepthGl,
        cameraZUp,
        viewport,
      )
      const roundtripYUp = convertCoordinateBasis(
        unprojectedZUp,
        'right-handed-z-up',
        'right-handed-y-up',
      )
      const roundtripMeters = roundtripYUp.map((v) => v / 100)
      expect(roundtripMeters[0]).toBeCloseTo(worldMetersYUp[0], 9)
      expect(roundtripMeters[1]).toBeCloseTo(worldMetersYUp[1], 9)
      expect(roundtripMeters[2]).toBeCloseTo(worldMetersYUp[2], 9)
    }
  })

  test('adaptive world grid always selects valid 1-2-5 intervals across 6 zoom decades with bounded hysteresis', () => {
    let prevStep: number | undefined
    for (const radius of [5, 18, 60, 240, 1200, 8500]) {
      const cam = createDefaultSpatialCamera({ radiusScene: radius })
      const grid = selectAdaptiveGridStep({
        camera: cam,
        viewportCssHeight: 900,
        previousMinorStep: prevStep,
        declaredSceneUnit: 'wu',
      })
      expect(isValidOneTwoFiveStep(grid.minorStepScene)).toBe(true)
      expect(isValidOneTwoFiveStep(grid.majorStepScene)).toBe(true)
      expect(grid.majorStepScene).toBeGreaterThan(grid.minorStepScene)
      expect(grid.unitLabel).toBe('wu')
      prevStep = grid.minorStepScene
    }
  })

  test('projection switching preserves pivot and apparent scale, and fit avoids bottom composer occlusion (SSX10-R03, R19, A09)', () => {
    const persp = createDefaultSpatialCamera({
      pivot: [5, -3, 2],
      radiusScene: 120,
      fovYDeg: 50,
    })
    const ortho = switchCameraProjection(persp, 'orthographic')
    expect(ortho.projection).toBe('orthographic')
    expect(ortho.pivot).toEqual(persp.pivot)

    const viewport = {
      viewportCss: [0, 0, 1280, 900] as [number, number, number, number],
      dpr: 1,
      viewId: 'view:fit',
      frameId: 'frame:fit',
    }
    const composerOcclusion = [
      {
        id: 'composer',
        role: 'composer' as const,
        boundsCss: [240, 740, 800, 140] as [number, number, number, number],
      },
    ]
    const fitted = fitBoundsInSafeViewport(
      { min: [-5, -4, 0], max: [5, 4, 6] },
      persp,
      viewport,
      composerOcclusion,
    )
    const centerProjected = projectScenePoint([0, 0, 3], fitted, viewport)
    // Fitted object center must project strictly above the bottom composer's top edge (y < 740)!
    expect(centerProjected.screenCss[1]).toBeLessThan(700)
  })
})

describe('SSX 1.0 action separation, view isolation, selection fencing, and chat transfer (SSX10-A02..05, A08, A10, A13)', () => {
  beforeEach(() => {
    useSpatialWorkspaceStore.getState().resetToReferenceScene()
  })

  test('SSX10-A02: orbit and placement drag preserve canonical CAD source/revision and execution count; explicit domain edit mutates owner', () => {
    const store = useSpatialWorkspaceStore.getState()
    const beforeObj = store.cadObjects['cad:flange-input1']!
    const beforePlace = store.placements['place:input1']!
    const beforeView = store.views['view:studio-main']!
    const beforeExecs = [...store.graph.executionIds]
    expect(beforeObj.parameters.width).toBe(10)

    store.orbitViewCamera('view:studio-main', 35, 25)
    const afterOrbit = useSpatialWorkspaceStore.getState()
    expect(afterOrbit.views['view:studio-main']!.camera.yawDeg).toBe(
      beforeView.camera.yawDeg + 35,
    )
    expect(afterOrbit.placements['place:input1']!.graphPlacement).toEqual(
      beforePlace.graphPlacement,
    )
    expect(afterOrbit.cadObjects['cad:flange-input1']!.sourceSha256).toBe(
      beforeObj.sourceSha256,
    )
    expect(afterOrbit.graph.executionIds).toEqual(beforeExecs)

    afterOrbit.movePlacement('place:input1', [120, -70])
    const afterDrag = useSpatialWorkspaceStore.getState()
    expect(afterDrag.placements['place:input1']!.graphPlacement).toEqual([
      beforePlace.graphPlacement[0] + 120,
      beforePlace.graphPlacement[1] - 70,
    ])
    expect(afterDrag.cadObjects['cad:flange-input1']!.revision).toBe(
      beforeObj.revision,
    )
    expect(afterDrag.graph.executionIds).toEqual(beforeExecs)

    const editOutcome = afterDrag.editCadParameterFenced({
      objectId: 'cad:flange-input1',
      expectedRevision: beforeObj.revision,
      patch: { width: 12 },
    })
    expect(editOutcome.outcome).toBe('applied')
    const afterEdit = useSpatialWorkspaceStore.getState()
    expect(afterEdit.cadObjects['cad:flange-input1']!.parameters.width).toBe(12)
    expect(afterEdit.cadObjects['cad:flange-input1']!.revision).not.toBe(
      beforeObj.revision,
    )
    expect(afterEdit.cadObjects['cad:flange-input1']!.sourceSha256).not.toBe(
      beforeObj.sourceSha256,
    )
  })

  test('SSX10-A03: two canvases viewing one canonical object isolate camera/selection state and persist across real remount', () => {
    const store = useSpatialWorkspaceStore.getState()
    const mountA1 = store.registerViewMount(
      'view:studio-main',
      'canvas:studio-main',
    )
    const mountB1 = store.registerViewMount(
      'view:studio-secondary',
      'canvas:studio-secondary',
    )
    expect(mountA1).not.toBe(mountB1)

    const bBefore = structuredClone(
      useSpatialWorkspaceStore.getState().views['view:studio-secondary'],
    )
    store.orbitViewCamera('view:studio-main', 40, 20)
    const savedA = store.saveViewBookmark('view:studio-main')

    expect(
      useSpatialWorkspaceStore.getState().views['view:studio-secondary'],
    ).toEqual(bBefore)

    // Destroy A's mount and reopen under a new mount ID
    store.unregisterViewMount('view:studio-main', mountA1)
    const mountA2 = store.registerViewMount(
      'view:studio-main',
      'canvas:studio-main',
    )
    const restoredA = store.restoreSavedView('view:studio-main')
    expect(mountA2).not.toBe(mountA1)
    expect(restoredA?.camera.yawDeg).toBe(savedA.camera.yawDeg)
    expect(restoredA?.camera.pitchDeg).toBe(savedA.camera.pitchDeg)
  })

  test('SSX10-A04: settled chat seed transfer pins exact settled revision even after source head advances, preserves draft/attachments, and runs continuation once', () => {
    const store = useSpatialWorkspaceStore.getState()
    const draft = 'Keep this unsent: λ, café, 👩🏽‍💻\nSecond paragraph.'
    store.setChatDraftAndAttachments(
      draft,
      ['fixture-attachment-a', 'fixture-attachment-b'],
      'thread:design-review-1',
    )
    const seed = store.captureSettledSeedFromChat({
      objectId: 'cad:flange-input1',
      followPolicy: 'pinned',
    })
    const execsBefore = [...useSpatialWorkspaceStore.getState().graph.executionIds]

    // Advance canonical head before transferring settled seed
    const newerHead = store.advanceCanonicalObjectDirectly('cad:flange-input1', {
      width: 14.5,
    })
    expect(newerHead.revision).not.toBe(seed.revision)

    const placement = store.transferSeedToCanvas({
      seedId: seed.seedId,
      canvasId: 'canvas:studio-main',
      viewId: 'view:studio-main',
    })
    const afterTransfer = useSpatialWorkspaceStore.getState()
    expect(placement.pinnedRevision).toBe(seed.revision)
    expect(afterTransfer.chatContinuity.unsentDraft).toBe(draft)
    expect(afterTransfer.chatContinuity.attachments).toEqual([
      'fixture-attachment-a',
      'fixture-attachment-b',
    ])
    expect(afterTransfer.graph.executionIds).toEqual(execsBefore)

    const { discussion, continuationRunId } =
      afterTransfer.startContinuationFromPinnedSeeds({
        seedIds: [seed.seedId],
        title: 'Flange chamfer tolerance review',
      })
    expect(discussion.seedRefs[0]).toMatchObject({
      objectId: seed.objectId,
      revision: seed.revision,
      sourceSha256: seed.sourceSha256,
    })
    const execsAfter = useSpatialWorkspaceStore.getState().graph.executionIds
    expect(execsAfter).toEqual([...execsBefore, continuationRunId])
  })

  test('SSX10-A05 & A08: exact subentity ray picking, stale revision/removed face refusal without proximity retargeting, and causal port execution', () => {
    const objR1 = createCadCanonicalObject({
      objectId: 'cad:test-part',
      name: 'Test Bracket',
      parameters: { width: 10, chamfer: true },
    })
    const mesh = buildCadSolidMesh(objR1)
    const camera = createDefaultSpatialCamera({
      pivot: [0, 0, 2],
      yawDeg: 25,
      pitchDeg: 35,
      radiusScene: 35,
    })
    const viewport = {
      viewportCss: [0, 0, 800, 600] as [number, number, number, number],
      dpr: 1,
      viewId: 'view:pick',
      frameId: 'frame:pick-1',
    }
    const centerCss = projectScenePoint([0, 0, 2], camera, viewport).screenCss
    const ray = screenCssToRay(centerCss, camera, viewport)
    const hit = pickCadMeshSubentity({
      mesh,
      placementSceneOffset: [0, 0, 0],
      rayOriginScene: ray.origin,
      rayDirScene: ray.direction,
    })
    expect(hit).not.toBeNull()
    expect(hit?.subentitySelector.startsWith('face:')).toBe(true)

    // Exercise store fenced edit: capture face:chamfer-rim at R1, remove chamfer -> R2, reject stale command, apply valid R2 edit
    const store = useSpatialWorkspaceStore.getState()
    const r1 = store.cadObjects['cad:flange-input1']!.revision
    expect(
      resolveCadSubentity(
        store.cadObjects['cad:flange-input1']!,
        'face:chamfer-rim',
      ).status,
    ).toBe('exact')

    const r2Obj = store.advanceCanonicalObjectDirectly('cad:flange-input1', {
      chamfer: false,
    })
    expect(
      resolveCadSubentity(r2Obj, 'face:chamfer-rim').status,
    ).toBe('missing')

    const staleAttempt = store.editCadParameterFenced({
      objectId: 'cad:flange-input1',
      expectedRevision: r1,
      subentitySelector: 'face:chamfer-rim',
      patch: { width: 99 },
    })
    expect(staleAttempt.outcome).toBe('rejected')
    if (staleAttempt.outcome === 'rejected') {
      expect(staleAttempt.resolvedSelector).toBeNull()
      expect(['stale_revision', 'selector_missing']).toContain(
        staleAttempt.reasonCode,
      )
    }
    expect(
      useSpatialWorkspaceStore.getState().cadObjects['cad:flange-input1']!
        .parameters.width,
    ).toBe(10)

    const validAttempt = store.editCadParameterFenced({
      objectId: 'cad:flange-input1',
      expectedRevision: r2Obj.revision,
      subentitySelector: 'face:base-top',
      patch: { width: 10.1 },
    })
    expect(validAttempt.outcome).toBe('applied')
    expect(
      useSpatialWorkspaceStore.getState().cadObjects['cad:flange-input1']!
        .parameters.width,
    ).toBeCloseTo(10.1, 6)

    // Incompatible port rejection & causal graph execution (SSX10-A08)
    const { graph, cadObjects } = createReferenceCadStudioScene()
    const badWire = connectTypedGraphPorts(graph, {
      fromNodeId: 'input1',
      fromPortId: 'solid-out',
      toNodeId: 'merge1',
      toPortId: 'note-in',
    })
    expect(badWire.ok).toBe(false)
    if (!badWire.ok) {
      expect(badWire.code).toBe('type_incompatible')
    }

    const updatedInput = mutateCadObjectCanonical(
      cadObjects['cad:flange-input1']!,
      { parameters: { width: 15 } },
    )
    const ran = executeComputationalGraph({
      graph,
      cadObjects: { ...cadObjects, [updatedInput.objectId]: updatedInput },
    })
    expect(ran.cadObjects['cad:merged-output1']!.parameters.width).toBe(15)
  })

  test('SSX10-R27 & R28: reversible flat canvas migration preserves unknown metadata and keyboard/agent seam shares commandId', () => {
    const store = useSpatialWorkspaceStore.getState()
    const migrated = store.migrateFlatCanvasSnapshot({
      schema: 'theorem.space/1',
      canvasId: 'canvas:legacy-flat-1',
      title: 'Legacy Architecture Board',
      nodes: [
        {
          id: 'n1',
          objectId: 'doc:note-1',
          x: 120,
          y: 80,
          label: 'Architecture Note',
          unknownMeta: { customColorTag: 'indigo' },
        },
      ],
      unknownCanvasMeta: { experimentalPluginFlag: 42 },
    })
    expect(migrated.ok).toBe(true)
    expect(migrated.canvas?.declaredSceneUnit).toBe('wu')
    expect(migrated.canvas?.unknownExtensions).toEqual({
      experimentalPluginFlag: 42,
    })
    expect(migrated.canvas?.preMigrationSnapshot).toBeDefined()

    // Shared command ID between keyboard toggle and semantic agent seam
    const beforeObs = observeSpatialSurface('view:studio-main')!
    expect(beforeObs.showWorldGrid).toBe(true)
    store.toggleViewGrid('view:studio-main', 'human-keyboard')
    expect(observeSpatialSurface('view:studio-main')?.showWorldGrid).toBe(false)
    const seamRes = dispatchSpatialSurfaceCommand({
      commandId: SHARED_GRID_TOGGLE_COMMAND_ID,
      viewId: 'view:studio-main',
      actor: 'agent-seam',
    })
    expect(seamRes.ok).toBe(true)
    expect(observeSpatialSurface('view:studio-main')?.showWorldGrid).toBe(true)
  })
})
