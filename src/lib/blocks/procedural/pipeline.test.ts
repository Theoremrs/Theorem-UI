import { describe, expect, test } from 'bun:test'
import {
  ProceduralWorld,
  applyOrderedBayerDither4x4,
  buildDecorativeDelaunayOverlay,
  computeAffineScalarField,
  computeSobel3x3,
  delaunayTriangulate2D,
  evaluateLocalMaximaSequence,
  evaluateRecordedBandModulation,
  extractIsolineContour,
  subdivideQuadtree,
  traceStreamlineCase,
} from './index'
import type { DurableBlobOwner, ProceduralPackage, SemanticGraphData } from './index'
import { PLAYCANVAS_PIN } from '../playcanvas'
import { ASCII_FONT_ATLAS_PIN, TEXTMODE_PIN, mapLuminanceToGlyph } from '../ascii'

describe('PlayCanvas Artifact Pipeline 1.0 — procedural graph, operators, fencing & durable v2', () => {
  test('pinned PlayCanvas and textmode.js runtime + deterministic font atlas metadata', () => {
    expect(PLAYCANVAS_PIN.version).toBe('2.24.3')
    expect(PLAYCANVAS_PIN.license).toBe('MIT')
    expect(TEXTMODE_PIN.version).toBe('0.18.2')
    expect(ASCII_FONT_ATLAS_PIN.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(ASCII_FONT_ATLAS_PIN.metricsSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(ASCII_FONT_ATLAS_PIN.luminanceCalibrationSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(mapLuminanceToGlyph(0)).toBe(' ')
    expect(mapLuminanceToGlyph(1)).toBe('@')
  })

  test('PAP-T03: incremental subgraph caching preserves unaffected branch resourceId & evaluation count', () => {
    const world = new ProceduralWorld({
      id: 'cache-test',
      title: 'Incremental Cache Test',
      nodes: [
        { id: 'affected', opType: 'field.affine', family: 'FIELD', label: 'Affected', params: { width: 4, height: 3, a: 1, b: 2, c: 0 } },
        { id: 'unaffected', opType: 'field.affine', family: 'FIELD', label: 'Unaffected', params: { width: 4, height: 3, a: 0.5, b: 0.5, c: 1 } },
      ],
      edges: [],
      outputNodeId: 'affected',
    })

    world.evaluateAt(0, 1)
    const affCountBefore = world.getNodeEvaluationCount('affected')
    const unaffCountBefore = world.getNodeEvaluationCount('unaffected')
    const unaffResBefore = world.getNodeResourceId('unaffected')
    expect(affCountBefore).toBe(1)
    expect(unaffCountBefore).toBe(1)
    expect(unaffResBefore).toBeTruthy()

    world.setNodeParams('affected', { a: 2.5 })
    world.evaluateAt(0, 1)

    expect(world.getNodeEvaluationCount('affected')).toBe(affCountBefore + 1)
    expect(world.getNodeEvaluationCount('unaffected')).toBe(unaffCountBefore)
    expect(world.getNodeResourceId('unaffected')).toBe(unaffResBefore)
    world.dispose()
  })

  test('PAP-T05: authored operator source runs verbatim across sample-field and weighted-network domains', () => {
    const source = 'return samples.map(s => ({ id: s.id, value: s.value * gain + bias }));'
    const world = new ProceduralWorld({
      id: 'open-grammar',
      title: 'Open Grammar',
      authoredOperators: [
        {
          id: 'op-1',
          opType: 'authored.affineTransform',
          family: 'DATA',
          label: 'Affine Transform',
          description: 'Scales and shifts any sample stream.',
          inputs: [{ name: 'samples', kind: 'table' }],
          outputs: [{ name: 'values', kind: 'table' }],
          defaultParams: { gain: 2, bias: -1 },
          source,
        },
      ],
      nodes: [
        {
          id: 'domain_a',
          opType: 'authored.affineTransform',
          family: 'DATA',
          label: 'Field',
          params: { samples: [{ id: 'p0', value: 3 }, { id: 'p1', value: -2 }], gain: 1.5, bias: 0.5 },
        },
        {
          id: 'domain_b',
          opType: 'authored.affineTransform',
          family: 'DATA',
          label: 'Network',
          params: { samples: [{ id: 'n0', value: 4 }, { id: 'n1', value: 10 }], gain: 1.5, bias: 0.5 },
        },
      ],
      edges: [],
      outputNodeId: 'domain_a',
    })

    const res = world.evaluateAt(0, 1)
    const outA = res.nodeOutputs.get('domain_a')?.values as Array<{ id: string; value: number }>
    const outB = res.nodeOutputs.get('domain_b')?.values as Array<{ id: string; value: number }>
    expect(outA).toEqual([{ id: 'p0', value: 5 }, { id: 'p1', value: -2.5 }])
    expect(outB).toEqual([{ id: 'n0', value: 6.5 }, { id: 'n1', value: 15.5 }])
    world.dispose()
  })

  test('PAP-T07: failure, cancellation, supersession, idempotent retry, and atomic pre-publish fault rollback', async () => {
    const world = new ProceduralWorld({
      id: 'atomic-test',
      title: 'Atomic Authority',
      nodes: [
        { id: 'box', opType: 'geom.box', family: 'GEOMETRY', label: 'Box', params: { width: 4 } },
      ],
      edges: [],
      outputNodeId: 'box',
    })
    world.evaluateAt(0, 1)
    const beforePub = await world.getPublicationSnapshot()

    // 1. Pre-publish fault injection leaves live publication completely unchanged
    const prepFault = world.prepareExtension({
      targetSlot: 'slot-main',
      addNodes: [{ id: 'extra_fault', opType: 'geom.box', family: 'GEOMETRY', label: 'Fault', params: {} }],
      touchedNodeIds: ['extra_fault'],
    })
    const faultOutcome = await world.activateExtensionAtomic(prepFault.preparedId, {
      onBeforePublish: async () => {
        throw new Error('Simulated GPU resource upload failure before publish')
      },
    })
    expect(faultOutcome.status).toBe('failed')
    expect(await world.getPublicationSnapshot()).toEqual(beforePub)

    // 2. Cancelled plan returns cancelled without bumping revision
    const prepCancel = world.prepareExtension({
      targetSlot: 'slot-cancel',
      addNodes: [{ id: 'extra_cancel', opType: 'geom.box', family: 'GEOMETRY', label: 'Cancel', params: {} }],
      touchedNodeIds: ['extra_cancel'],
    })
    expect(world.cancelPreparedExtension(prepCancel.preparedId).status).toBe('cancelled')
    const cancelOutcome = await world.activateExtensionAtomic(prepCancel.preparedId)
    expect(cancelOutcome.status).toBe('cancelled')
    expect(world.revision).toBe(beforePub.constructionRevision)

    // 3. Supersession: preparing a second plan on same slot supersedes the first
    const prepOld = world.prepareExtension({
      targetSlot: 'slot-supersede',
      addNodes: [{ id: 'extra_old', opType: 'geom.box', family: 'GEOMETRY', label: 'Old', params: {} }],
      touchedNodeIds: ['extra_old'],
    })
    const prepNew = world.prepareExtension({
      targetSlot: 'slot-supersede',
      operationKey: 'op-key-activate-1',
      addNodes: [{ id: 'extra_new', opType: 'geom.box', family: 'GEOMETRY', label: 'New', params: {} }],
      touchedNodeIds: ['extra_new'],
    })
    expect((await world.activateExtensionAtomic(prepOld.preparedId)).status).toBe('superseded')

    // Concurrent unrelated edit during pre-publish barrier survives
    const actOutcome = await world.activateExtensionAtomic(prepNew.preparedId, {
      onBeforePublish: async () => {
        world.setNodeParams('box', { width: 21 })
      },
    })
    expect(actOutcome.status).toBe('activated')
    expect(world.getNode('box')?.params.width).toBe(21)

    const afterPub = await world.getPublicationSnapshot()
    expect(afterPub.bindingEpoch).toBe(beforePub.bindingEpoch + 1)
    expect(afterPub.constructionRevision).toBeGreaterThan(beforePub.constructionRevision)
    expect(afterPub.resourceMapSha256).not.toBe(beforePub.resourceMapSha256)

    // 4. Retry with same operationKey returns already-applied without bumping revision
    const replayOutcome = await world.activateExtensionAtomic(prepNew.preparedId, {
      operationKey: 'op-key-activate-1',
    })
    expect(replayOutcome.status).toBe('already-applied')
    expect(world.revision).toBe(afterPub.constructionRevision)
    world.dispose()
  })

  test('PAP-T08 & PAP-T10: concurrent delta reconciliation & single clock owner with isolated multi-view state', () => {
    const worldA = new ProceduralWorld({
      id: 'handoff-world',
      title: 'Handoff',
      timeline: { duration: 20, fps: 30, seed: 1, currentTime: 3.25 },
      nodes: [{ id: 'n1', opType: 'geom.box', family: 'GEOMETRY', label: 'N1', params: { width: 5 } }],
      edges: [],
      outputNodeId: 'n1',
    })

    const snap = worldA.exportHandoff()
    // Concurrent edit AFTER snapshot export
    const editReceipt = worldA.setNodeParamsFenced('n1', { width: 19 }, { operationKey: 'delta-k1' })
    expect(editReceipt.status).toBe('applied')
    const deltas = worldA.exportDeltasSince(snap.deltaSeqWatermark!)
    expect(deltas).toHaveLength(1)

    const worldB = new ProceduralWorld({
      id: 'handoff-world',
      title: 'Handoff Replacement',
      worldId: worldA.worldId,
      nodes: [{ id: 'n1', opType: 'geom.box', family: 'GEOMETRY', label: 'N1', params: { width: 1 } }],
      edges: [],
      outputNodeId: 'n1',
    })
    const adopted = worldB.adoptHandoff(snap, deltas)
    expect(adopted.ok).toBe(true)
    if (adopted.ok) {
      expect(adopted.appliedDeltaIds).toEqual([editReceipt.deltaId!])
    }
    expect(worldB.getNode('n1')?.params.width).toBe(19)
    // Idempotent replay applies 0 additional deltas
    expect(worldB.applyHandoffDeltas(deltas).appliedDeltaIds).toEqual([])

    // Single clock owner across 2 views + isolated camera/selection
    const u1 = worldB.mountView('view-a')
    const u2 = worldB.mountView('view-b')
    expect(worldB.currentClockOwnerId).toBe('view-a')
    worldB.tickCoordinator(0.5, 'view-a', false)
    worldB.tickCoordinator(0.5, 'view-b', false) // ignored because view-b is not clock owner
    expect(worldB.totalCoordinatorTicks).toBe(1)
    expect(worldB.getTimeline().currentTime).toBeCloseTo(3.75, 5)
    worldB.setViewCameraOffset('view-a', [1, 0, 0])
    worldB.setViewSelection('view-a', 'item-1')
    worldB.setViewSelection('view-b', 'item-2')
    expect(worldB.getViewState('view-a').cameraOffset).toEqual([1, 0, 0])
    expect(worldB.getViewState('view-b').cameraOffset).toEqual([0, 0, 0])
    expect(worldB.getViewState('view-a').selectedId).toBe('item-1')
    expect(worldB.getViewState('view-b').selectedId).toBe('item-2')
    u1()
    u2()
    worldA.dispose()
    worldB.dispose()
  })

  test('PAP-T11 & PAP-T12: durable v2 real SHA-256, v1 migration, materialization rollback, and semantic graph invariance', async () => {
    const graph: SemanticGraphData = {
      nodes: [
        { id: 'a', value: 1.5, unit: 'm/s' },
        { id: 'b', value: -2.0, unit: 'm/s' },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'b', weight: 0.75 }],
    }
    const world = new ProceduralWorld({
      id: 'durable-world',
      title: 'Durable World',
      semanticGraph: graph,
      assets: [
        {
          id: 'tex-1',
          name: 'calibration.txt',
          mimeType: 'text/plain',
          dataUrl: 'data:text/plain;base64,aGVsbG8gdGhlb3JlbQ==',
          sha256: 'legacy',
          license: 'MIT',
          provenance: 'test-fixture',
        },
      ],
      nodes: [{ id: 'box', opType: 'geom.box', family: 'GEOMETRY', label: 'Box', params: { width: 12 } }],
      edges: [],
      outputNodeId: 'box',
    })

    // Visual topology overlay must never mutate factual semanticGraph
    world.setVisualEncoding(
      'delaunay-ascii',
      buildDecorativeDelaunayOverlay([[0, 0], [2, 0], [2, 1], [0, 1], [0.8, 0.4]]),
    )
    expect(world.getSemanticGraph()).toEqual(graph)

    // Materialize successfully via blob owner
    const blobs = new Map<string, Uint8Array>()
    const okOwner: DurableBlobOwner = {
      async putBlob(bytes) {
        const digest = `sha256:${'a'.repeat(64)}`
        blobs.set(digest, bytes)
        return { digest, sizeBytes: bytes.byteLength }
      },
    }
    const pkgV2 = await world.saveDurablePackage(okOwner)
    expect(pkgV2.schema).toBe('theorem.procedural-package/2')
    expect(pkgV2.sourceSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(pkgV2.packageSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(pkgV2.assetRefs).toHaveLength(1)
    expect(pkgV2.semanticGraph).toEqual(graph)

    // Materialization failure leaves published refs & package unchanged
    const failOwner: DurableBlobOwner = {
      async putBlob() {
        throw new Error('Blob store unavailable')
      },
    }
    await expect(world.saveDurablePackage(failOwner)).rejects.toThrow(/Blob store unavailable/)
    expect(world.getPublishedAssetRefs()).toEqual([...pkgV2.assetRefs])

    // Legacy v1 reopen & migration
    const v1: ProceduralPackage = world.exportPackage()
    const reopenedV1 = ProceduralWorld.fromPackage(v1)
    expect(reopenedV1.canonicalWritesDuringRead).toBe(0)
    const migration = await ProceduralWorld.migratePackageV1ToV2(v1)
    expect(migration.migrated.schema).toBe('theorem.procedural-package/2')
    expect(migration.migrated.migratedFrom).toBe('theorem.procedural-package/1')
    expect(migration.legacyAssetBytesSha256).toBe(migration.migratedAssetBytesSha256)
    expect(migration.migratedAssetBytesSha256).toMatch(/^[a-f0-9]{64}$/)

    world.dispose()
    reopenedV1.dispose()
  })

  test('PAP-T13: Sobel, marching-squares contour, Delaunay, maxima hysteresis, streamlines, quadtree, Bayer dither, modulation', () => {
    // Sobel & Contour on affine image
    const w = 9
    const h = 7
    const a = 0.017
    const b = 0.023
    const c = 0.05
    const field = computeAffineScalarField(w, h, a, b, c)
    const sobel = computeSobel3x3(w, h, field.values)
    expect(sobel).toHaveLength((w - 2) * (h - 2))
    for (const s of sobel) {
      expect(s.gx).toBeCloseTo(8 * a, 8)
      expect(s.gy).toBeCloseTo(8 * b, 8)
    }

    const threshold = a * 3.71 + b * 2.39 + c
    const contour = extractIsolineContour(w, h, field.values, threshold)
    expect(contour.length).toBeGreaterThanOrEqual(2)
    for (const [px, py] of contour) {
      expect(a * px + b * py + c).toBeCloseTo(threshold, 6)
    }

    // Delaunay on rectangle + interior point -> 4 CCW triangles
    const pts: Array<[number, number]> = [[0, 0], [2.5, 0], [2.5, 1.4], [0, 1.4], [0.9, 0.6]]
    const tris = delaunayTriangulate2D(pts)
    expect(tris).toHaveLength(4)

    // Maxima with 2-cell plateau + hysteresis + non-reuse of retired IDs
    const makeFrame = (id: string, pVal: number) => {
      const vals = Array(35).fill(0.01)
      vals[1 * 7 + 1] = pVal
      vals[1 * 7 + 2] = pVal
      return { frameId: id, values: vals }
    }
    const maxRes = evaluateLocalMaximaSequence({
      width: 7,
      height: 5,
      birthThreshold: 0.7,
      retainThreshold: 0.4,
      frames: [makeFrame('f0', 0.8), makeFrame('f1', 0.5), makeFrame('f2', 0.3), makeFrame('f3', 0.85)],
    })
    expect(maxRes.frames[0]!.features).toHaveLength(1)
    expect(maxRes.frames[0]!.features[0]!.x).toBe(1) // smallest row-major index
    expect(maxRes.frames[1]!.features[0]!.id).toBe(maxRes.frames[0]!.features[0]!.id) // retained
    expect(maxRes.frames[2]!.features).toHaveLength(0) // died
    expect(maxRes.frames[3]!.features[0]!.id).not.toBe(maxRes.frames[0]!.features[0]!.id) // new lifetime ID
    expect(maxRes.replay).toEqual(maxRes.frames)

    // Streamlines (boundary, max-steps, stationary)
    const slBound = traceStreamlineCase({ id: 'b', bounds: [0, 0, 1, 1], start: [0.25, 0.5], vector: [1, 0], step: 0.2, maxSteps: 10 })
    expect(slBound.termination).toBe('boundary')
    expect(slBound.points.at(-1)!.x).toBeCloseTo(1, 6)
    const slCap = traceStreamlineCase({ id: 'c', bounds: [0, 0, 5, 5], start: [1, 1], vector: [0.5, 0.5], step: 0.2, maxSteps: 3 })
    expect(slCap.termination).toBe('max-steps')
    expect(slCap.points).toHaveLength(4)
    const slStat = traceStreamlineCase({ id: 's', bounds: [0, 0, 1, 1], start: [0.3, 0.4], vector: [0, 0], step: 0.2, maxSteps: 5 })
    expect(slStat.termination).toBe('stationary')
    expect(slStat.points).toHaveLength(1)

    // Quadtree
    const leaves = subdivideQuadtree({
      bounds: [0, 0, 1, 1],
      maxDepth: 2,
      splitThreshold: 0.45,
      highRegion: [0, 0, 0.5, 0.5],
      insideImportance: 0.85,
      outsideImportance: 0.15,
    })
    expect(leaves).toHaveLength(7) // 3 depth-1 outside + 4 depth-2 inside

    // Ordered Bayer dither 4x4
    const dither = applyOrderedBayerDither4x4({
      width: 8,
      height: 8,
      ranks: [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]],
      offset: [1, 2],
      fields: [{ id: 'u50', values: Array(64).fill(0.5) }],
    })
    expect(dither[0]!.bits.reduce((acc, v) => acc + v, 0)).toBe(32)

    // Recorded-band modulation
    const mod = evaluateRecordedBandModulation({
      recording: { id: 'r', times: [0, 1, 2], bands: { low: [0, 1, 0], high: [1, 0, 1] } },
      selectedBand: 'low',
      queryTimes: [0, 0.5, 1, 2],
      bias: 0.2,
      gain: 2,
      timeSlope: 0.5,
    })
    expect(mod[1]!.value).toBeCloseTo(0.2 + 2 * 0.5 + 0.5 * 0.5, 8)
  })
})
