import { describe, expect, test } from 'bun:test'
import {
  AsyncComputationCoordinator,
  CpuQuadraticExecution,
  DurableAssetEffectLedger,
  MultiViewWorldHost,
  PreparedActivationCoordinator,
  QUADRATIC_SET_ALPHA_OP,
  QUADRATIC_STEP_OP,
  TypedPortGraph,
  compileReusableMeasurement,
  createCantileverBeamSpecimen,
  createLiveConstruction,
  createSmilodonStudySpecimen,
  evaluateQuadraticObjective,
  measureBoundingExtent,
  measureLandmarkDistance,
  measureThreePointAngle,
  modelView,
  packageNativeGeometry,
} from './index'
import type { QuadraticWorldState } from './index'

const SOURCE = {
  kind: 'document' as const,
  documentId: 'lc-unit-test',
  position: '1',
  contentDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
}

describe('Live Computation 1.0 SDK owners', () => {
  test('LC-AC-01: CPU quadratic generalizes over shifted, unstable, and high-dim fixtures', async () => {
    const cases = [
      { coefficients: [1, 4], center: [0, 0], initial: [3, 2], alpha: 0.1, steps: 8 },
      { coefficients: [1, 4], center: [0, 0], initial: [3, 2], alpha: 0.3, steps: 8 },
      { coefficients: [0.5, 2, 4], center: [2, -3, 1], initial: [-1, 2, 4], alpha: 0.05, steps: 7 },
    ]
    for (const q of cases) {
      const { construction, objectId } = createLiveConstruction({ source: SOURCE, problem: q })
      const exec = await CpuQuadraticExecution.open({
        model: modelView(construction),
        objectId,
        run: { id: `run-${q.alpha}` },
      })
      for (let n = 1; n <= q.steps; n++) {
        await exec.advance('1')
        const s = exec.state()
        expect(s.step).toBe(n)
        for (let i = 0; i < q.coefficients.length; i++) {
          const expected = q.center[i]! + (q.initial[i]! - q.center[i]!) * Math.pow(1 - 2 * q.alpha * q.coefficients[i]!, n)
          expect(Math.abs(s.position[i]! - expected)).toBeLessThan(1e-10 * (1 + Math.abs(expected)))
        }
        expect(Math.abs(s.objective - evaluateQuadraticObjective(q.coefficients, q.center, s.position))).toBeLessThan(1e-10)
      }
      exec.dispose()
    }
  })

  test('LC-AC-04: typed port graph enforces metadata, explicit conversion, and delay feedback', () => {
    const graph = new TypedPortGraph(
      [
        { id: 'source', direction: 'out', dtype: 'f32', shape: [3], unit: 'm', frame: 'world', clock: 'model' },
        { id: 'sink', direction: 'in', dtype: 'f32', shape: [3], unit: 'm', frame: 'world', clock: 'model' },
        { id: 'incompatible-source', direction: 'out', dtype: 'f32', shape: [3], unit: 'm', frame: 'world', clock: 'model' },
        { id: 'centimeter-source', direction: 'out', dtype: 'f32', shape: [3], unit: 'cm', frame: 'world', clock: 'model' },
      ],
      { source: [1, 2, 3], sink: [0, 0, 0] },
    )
    expect(graph.connect({ from: 'source', to: 'sink' }).status).toBe('applied')
    graph.setPort('source', [2, 3, 5])
    expect(graph.readPort('sink')).toEqual([2, 3, 5])

    const revBefore = graph.revision
    for (const [field, value] of [
      ['shape', [2]],
      ['dtype', 'u32'],
      ['unit', 's'],
      ['frame', 'camera'],
      ['clock', 'historical'],
    ] as const) {
      const res = graph.connect({
        from: 'incompatible-source',
        to: 'sink',
        sourceOverride: { [field]: value },
        replace: true,
      })
      expect(res.status).toBe('rejected')
      expect(graph.revision).toBe(revBefore)
      expect(graph.readPort('sink')).toEqual([2, 3, 5])
    }

    expect(
      graph.connect({ from: 'centimeter-source', to: 'sink', converter: 'cm-to-m', replace: true }).status,
    ).toBe('applied')
    graph.setPort('centimeter-source', [100, 250, -50])
    expect(graph.readPort('sink')).toEqual([1, 2.5, -0.5])

    expect(graph.connect({ from: 'sink', to: 'source', instantaneous: true }).status).toBe('rejected')
    expect(graph.connect({ from: 'sink', to: 'source', delay: { modelTicks: 1 } }).status).toBe('applied')
    graph.tickModel()
    expect(graph.readPort('source')).toEqual([1, 2.5, -0.5])
  })

  test('LC-AC-05: multi-view world observes one world and drains resources cleanly', () => {
    const host = new MultiViewWorldHost({
      artifactId: 'art-1',
      constructionId: 'c-1',
      worldId: 'world-1',
    })
    const baseline = host.liveOwnedResources()
    const v1 = host.openView({ kind: 'scene', canvasId: 'canvas-0' })
    const v2 = host.openView({ kind: 'table', canvasId: 'canvas-1' })
    const v3 = host.openView({ kind: 'scene', canvasId: 'canvas-2' })
    expect(host.liveOwnedResources().length).toBe(baseline.length + 3)
    host.recordRenderFrames(120)
    const snap = host.readView(v1.viewId, { runId: 'run-1', step: 4, position: [1, 2] })
    expect(snap.worldId).toBe('world-1')
    expect(snap.renderFramesObserved).toBe(120)
    host.closeView(v1.viewId)
    host.closeView(v2.viewId)
    host.closeView(v3.viewId)
    expect(host.liveOwnedResources()).toEqual(baseline)
  })

  test('LC-AC-06: dual-fence prepared activation preserves live state and requires lineage for algorithm changes', async () => {
    const { construction, objectId } = createLiveConstruction({
      source: SOURCE,
      problem: { coefficients: [1, 4], center: [0, 0], initial: [3, 2], alpha: 0.1 },
    })
    const obj = construction.object(objectId)!
    const coord = new PreparedActivationCoordinator()
    let runId = 'run-1'
    let parentRunId: string | null = null

    const prep1 = coord.prepare(
      {
        kind: 'observer-build',
        slot: 'measurement',
        variant: 'norm-v1',
        expectedConstructionRevision: construction.revision,
        expectedActiveBindingRevision: coord.activeBindingRevision,
      },
      { constructionRevision: construction.revision },
    )
    expect(prep1.status).toBe('prepared')

    // Human edits construction -> bumps construction revision
    await construction.dispatch(QUADRATIC_SET_ALPHA_OP, {
      target: { id: obj.id, definition: obj.definition },
      args: { value: 0.08 },
      expectedRevision: obj.revision,
      entry: 'pointer',
    })

    const staleConstruction = coord.activate(prep1.preparedId!, {
      constructionRevision: construction.revision,
      runId,
      createSuccessorRun: (p) => `${p}-branch`,
    })
    expect(staleConstruction.status).toBe('conflict')

    // Prepare two competing observer builds on current revisions
    const prepA = coord.prepare(
      {
        kind: 'observer-build',
        slot: 'measurement',
        variant: 'norm-v2',
        expectedConstructionRevision: construction.revision,
        expectedActiveBindingRevision: coord.activeBindingRevision,
      },
      { constructionRevision: construction.revision },
    )
    const prepB = coord.prepare(
      {
        kind: 'observer-build',
        slot: 'measurement',
        variant: 'norm-v3',
        expectedConstructionRevision: construction.revision,
        expectedActiveBindingRevision: coord.activeBindingRevision,
      },
      { constructionRevision: construction.revision },
    )

    // Advance model 3 steps (intervention does not alter construction revision)
    const obj2 = construction.object(objectId)!
    const revBeforeStep = construction.revision
    await construction.dispatch(QUADRATIC_STEP_OP, {
      target: { id: obj2.id, definition: obj2.definition },
      args: { count: 3 },
      expectedRevision: obj2.revision,
      entry: 'agent',
    })
    const liveStep = (construction.state(objectId) as QuadraticWorldState).step
    expect(liveStep).toBe(3)
    expect(construction.revision).toBe(revBeforeStep)

    const actA = coord.activate(prepA.preparedId!, {
      constructionRevision: construction.revision,
      runId,
      createSuccessorRun: (p) => `${p}-branch`,
    })
    expect(actA.status).toBe('applied')
    expect((construction.state(objectId) as QuadraticWorldState).step).toBe(3)

    const actB = coord.activate(prepB.preparedId!, {
      constructionRevision: construction.revision,
      runId,
      createSuccessorRun: (p) => `${p}-branch`,
    })
    expect(actB.status).toBe('conflict')

    const unsafe = coord.prepare(
      { kind: 'stateful-algorithm-change', migration: null, successorRun: false },
      { constructionRevision: construction.revision },
    )
    expect(unsafe.status).toBe('rejected')

    const branch = coord.prepare(
      { kind: 'stateful-algorithm-change', migration: null, successorRun: true },
      { constructionRevision: construction.revision },
    )
    expect(branch.status).toBe('prepared')
    const branched = coord.activate(branch.preparedId!, {
      constructionRevision: construction.revision,
      runId,
      createSuccessorRun: (p) => {
        parentRunId = p
        runId = `${p}-succ-2`
        return runId
      },
    })
    expect(branched.status).toBe('applied')
    expect(branched.runId).not.toBe('run-1')
    expect(String(parentRunId)).toBe('run-1')
  })

  test('LC-AC-07 & LC-AC-08 & LC-AC-09: async cancellation, effect idempotency, and reusable measurement', () => {
    const asyncCoord = new AsyncComputationCoordinator(2)
    asyncCoord.registerSubmission({
      jobId: 'job-a',
      runId: 'run-1',
      constructionRevision: '1',
      activeBindingRevision: 'binding-1',
      inputDigest: 'in-a',
      environmentDigest: 'env-1',
    })
    asyncCoord.registerSubmission({
      jobId: 'job-b',
      runId: 'run-1',
      constructionRevision: '1',
      activeBindingRevision: 'binding-1',
      inputDigest: 'in-b',
      environmentDigest: 'env-1',
    })
    asyncCoord.deliverCompletion({ jobId: 'job-b', value: 6.4, providerEvidenceRefs: [] })
    asyncCoord.deliverCompletion({ jobId: 'job-a', value: 25, providerEvidenceRefs: [] })
    expect(asyncCoord.activeComputationId).toBe('job-b')

    asyncCoord.registerSubmission({
      jobId: 'job-c',
      runId: 'run-1',
      constructionRevision: '1',
      activeBindingRevision: 'binding-1',
      inputDigest: 'in-c',
      environmentDigest: 'env-1',
    })
    expect(asyncCoord.cancel('job-c').status).toBe('cancelled')
    const late = asyncCoord.deliverCompletion({ jobId: 'job-c', value: 1.2, providerEvidenceRefs: [] })
    expect(late.visibility).toBe('historical')
    expect(late.cancelRequested).toBe(true)
    expect(asyncCoord.activeComputationId).toBe('job-b')

    const ledger = new DurableAssetEffectLedger()
    ledger.recordSettledEffect({
      operationId: 'img-op-1',
      receiptId: 'rcpt-1',
      inputDigest: 'sha-input-1',
      providerSubmissionId: 'sub-1',
      physicalEffectId: 'eff-1',
      settledAt: '2026-12-04T00:00:00Z',
    })
    expect(ledger.reconcileEffect({ operationId: 'img-op-1', inputDigest: 'sha-input-1' }).status).toBe('reconciled')
    expect(ledger.reconcileEffect({ operationId: 'img-op-1', inputDigest: 'sha-input-changed' }).status).toBe('conflict')

    const measure = compileReusableMeasurement(
      `export function measure(grad) { return grad.reduce((acc, v) => acc + v * v, 0); }`,
    )
    expect(measure([1, 2])).toBe(5)
    expect(measure([1, -2, 3, -4, 5, -6, 7])).toBe(140)
  })

  test('LC-AC-12: Slice C native geometry preserves source + valid GLB + independent geometric oracles', async () => {
    const smilodon = createSmilodonStudySpecimen(180)
    const pkg = await packageNativeGeometry(smilodon)
    // Verify GLB binary magic "glTF" (0x46546c67) and version 2
    const dv = new DataView(pkg.glbBytes.buffer, pkg.glbBytes.byteOffset, pkg.glbBytes.byteLength)
    expect(dv.getUint32(0, true)).toBe(0x46546c67)
    expect(dv.getUint32(4, true)).toBe(2)

    const prov = { nativeSourceSha256: pkg.nativeSha256, derivedGlbSha256: pkg.glbSha256 }
    const canineDist = measureLandmarkDistance(smilodon, 'landmark:canine-alveolus', 'landmark:canine-apex', prov)
    expect(Math.abs(canineDist.value - Math.hypot(-10, -180, 0))).toBeLessThan(1e-9)
    expect(canineDist.unit).toBe('mm')
    expect(canineDist.category).toBe('scientific-evidence')

    const jawAngle = measureThreePointAngle(
      smilodon,
      'landmark:canine-apex',
      'landmark:glenoid-fossa',
      'landmark:mandibular-symphysis',
      prov,
    )
    expect(jawAngle.unit).toBe('deg')
    expect(jawAngle.value).toBeGreaterThan(10)
    expect(jawAngle.value).toBeLessThan(90)

    const extent = measureBoundingExtent(smilodon, prov)
    expect(extent.extent.y).toBe(202)

    // Reuse same measurement functions on a completely different specimen
    const beam = createCantileverBeamSpecimen(250)
    const beamPkg = await packageNativeGeometry(beam)
    const beamDist = measureLandmarkDistance(beam, 'landmark:root-origin', 'landmark:free-tip', {
      nativeSourceSha256: beamPkg.nativeSha256,
      derivedGlbSha256: beamPkg.glbSha256,
    })
    expect(beamDist.value).toBe(250)
  })
})
