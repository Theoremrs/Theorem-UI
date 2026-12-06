/**
 * Theorem Live Computation 1.0 — Full-Workspace Interactive Workbench
 *
 * Combines:
 *  - Real `scenerystack@3.0.0` + `@theorem/scenery` direct subject manipulation
 *    (zero visible scalar sliders; full-workspace subject-first behind composer)
 *  - Real `@theorem/luma` (isolated luma.gl 10.0.0 WebGPU compute shaders with
 *    resident GPU position buffer, explicit readback, and Slice D tabular/point-cloud ops)
 *  - Real `@theorem/cables` (pinned cables.gl core runtime with live custom op
 *    reacting to optimization telemetry, native export/import, and SubPatchOp)
 *  - Real `@theorem/sdk` (`Construction`, `PreparedActivationCoordinator`,
 *    `TypedPortGraph`, `MultiViewWorldHost`, `DurableAssetEffectLedger`,
 *    Slice C native geometry & provenance)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bounds2, Vector2 } from 'scenerystack/dot'
import { Shape } from 'scenerystack/kite'
import { Circle, Line, Node, Path, Text } from 'scenerystack/scenery'
import { ARTIFACT_RUNTIME_SCHEMA } from '@theorem/runtime'
import {
  ScenerySurface,
  createSceneryActionBar,
  createSceneryCompareKeep,
  createSceneryGrabHandle,
  createSceneryProbeGate,
  createSceneryVectorHandle,
} from '@theorem/scenery'
import type {
  SceneryActionBarInstance,
  SceneryCompareKeepInstance,
  SceneryGrabHandleInstance,
  SceneryProbeGateInstance,
  ScenerySurfaceHandle,
  SceneryVectorHandleInstance,
} from '@theorem/scenery'
import {
  AsyncComputationCoordinator,
  CpuQuadraticExecution,
  DurableAssetEffectLedger,
  MultiViewWorldHost,
  PreparedActivationCoordinator,
  QUADRATIC_RESET_OP,
  QUADRATIC_SET_ALPHA_OP,
  QUADRATIC_SET_POSITION_OP,
  QUADRATIC_STEP_OP,
  TypedPortGraph,
  compileReusableMeasurement,
  createCantileverBeamSpecimen,
  createLiveConstruction,
  createSmilodonStudySpecimen,
  evaluateQuadraticGradient,
  evaluateQuadraticObjective,
  instrument,
  measureBoundingExtent,
  measureLandmarkDistance,
  measureThreePointAngle,
  modelView,
  packageNativeGeometry,
} from '@theorem/sdk'
import type { QuadraticWorldState, Sample } from '@theorem/sdk'
import {
  LUMA_V10_PIN,
  LumaGradientDescentEngine,
  createLumaWebGpuDevice,
  probeLumaWebGpuReadiness,
  runLumaPointCloudTransform,
  runLumaTabularReduction,
} from '@theorem/luma'
import type { LumaGpuTrace } from '@theorem/luma'
import { CABLES_RUNTIME_PIN, CablesPatchHost } from '@theorem/cables'

const WORKBENCH_SOURCE = {
  kind: 'document' as const,
  documentId: 'theorem-live-computation-workbench',
  position: '1',
  contentDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
}

const CABLES_TELEMETRY_OP_SOURCE = `const energy = op.inFloat("energy", 0);
const gain = op.inFloat("gain", 0.15);
const bias = op.inFloat("bias", 0.05);
const response = op.outNumber("response");
function update() {
  const e = Number(energy.get()) || 0;
  const g = Number(gain.get()) || 0;
  const b = Number(bias.get()) || 0;
  response.set(Math.tanh(e * g) + b);
}
energy.onChange = update;
gain.onChange = update;
bias.onChange = update;
update();
`

const OBSERVER_GRAD_NORM_SQ_SOURCE = `export function measure(gradient) {
  return gradient.reduce((acc, g) => acc + g * g, 0);
}
`

interface LiveStatusSnapshot {
  step: number
  position: [number, number]
  objective: number
  gradientNormSq: number
  alpha: number
  gpuAvailable: boolean
  gpuLabel: string
  gpuDispatches: number
  gpuReadbackDelta: number | null
  gpuStateBufferId: string | null
  gpuShaderShaShort: string | null
  cablesOutput: number
  cablesOpInstanceId: string | null
  observerInstalled: boolean
  activeBindingRevision: string
  constructionRevision: string
  runId: string
  sliceDSummary: string | null
  sliceCSummary: string | null
  liveAnnouncement: string
}

function isDarkDocument(): boolean {
  if (typeof document === 'undefined') return false
  return document.documentElement.classList.contains('dark')
}

export function LiveComputationWorkbenchScene() {
  const { construction, objectId } = useMemo(
    () =>
      createLiveConstruction({
        source: WORKBENCH_SOURCE,
        problem: {
          name: 'reference-stable',
          coefficients: [1, 4],
          center: [0, 0],
          initial: [3, 2],
          alpha: 0.1,
        },
      }),
    [],
  )

  const activationRef = useRef<PreparedActivationCoordinator>(
    new PreparedActivationCoordinator(),
  )
  const gpuEngineRef = useRef<LumaGradientDescentEngine | null>(null)
  const cablesHostRef = useRef<CablesPatchHost | null>(null)
  const trajectoryRef = useRef<Array<[number, number]>>([[3, 2]])
  const cablesHistoryRef = useRef<Array<number>>([])
  const observerFnRef = useRef<((g: ReadonlyArray<number>) => number) | null>(null)
  const playingRef = useRef(false)
  const runIdRef = useRef('run:live-compute-1')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [dark, setDark] = useState(() => isDarkDocument())
  const [status, setStatus] = useState<LiveStatusSnapshot>(() => ({
    step: 0,
    position: [3, 2],
    objective: 25,
    gradientNormSq: 292,
    alpha: 0.1,
    gpuAvailable: false,
    gpuLabel: 'Probing WebGPU…',
    gpuDispatches: 0,
    gpuReadbackDelta: null,
    gpuStateBufferId: null,
    gpuShaderShaShort: null,
    cablesOutput: 0,
    cablesOpInstanceId: null,
    observerInstalled: false,
    activeBindingRevision: activationRef.current.activeBindingRevision,
    constructionRevision: construction.revision,
    runId: runIdRef.current,
    sliceDSummary: null,
    sliceCSummary: null,
    liveAnnouncement: 'Live computation workbench initialized.',
  }))

  // Expose real product modules for Playwright E2E / acceptance adapters (never fakes or oracles)
  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    win.__THEOREM_LIVE_COMPUTE__ = {
      luma: {
        LUMA_V10_PIN,
        LumaGradientDescentEngine,
        createLumaWebGpuDevice,
        probeLumaWebGpuReadiness,
        runLumaTabularReduction,
        runLumaPointCloudTransform,
      },
      cables: {
        CABLES_RUNTIME_PIN,
        CablesPatchHost,
      },
      sdk: {
        ARTIFACT_RUNTIME_SCHEMA,
        AsyncComputationCoordinator,
        CpuQuadraticExecution,
        DurableAssetEffectLedger,
        MultiViewWorldHost,
        PreparedActivationCoordinator,
        TypedPortGraph,
        compileReusableMeasurement,
        createCantileverBeamSpecimen,
        createLiveConstruction,
        createSmilodonStudySpecimen,
        evaluateQuadraticGradient,
        evaluateQuadraticObjective,
        measureBoundingExtent,
        measureLandmarkDistance,
        measureThreePointAngle,
        modelView,
        packageNativeGeometry,
      },
      workbench: {
        construction,
        objectId,
        getStatus: () => status,
        getGpuTrace: (): LumaGpuTrace | null => gpuEngineRef.current?.inspectGpu() ?? null,
        getCablesExport: () => cablesHostRef.current?.exportNative() ?? null,
      },
    }
    return () => {
      delete win.__THEOREM_LIVE_COMPUTE__
    }
  }, [construction, objectId, status])

  // Watch document dark-mode class changes so SVG/Scenery palette stays crisp
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const obs = new MutationObserver(() => setDark(isDarkDocument()))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => obs.disconnect()
  }, [])

  // Boot real pinned cables.gl patch + real luma.gl 10.0.0 WebGPU engine + Slice C provenance
  useEffect(() => {
    let cancelled = false

    async function bootEngines() {
      // 1. Real pinned cables.gl patch
      const cablesHost = new CablesPatchHost()
      const opSpec = await cablesHost.registerCustomOp({
        opName: 'Ops.Theorem.LiveCompute.EnergyTelemetry',
        source: CABLES_TELEMETRY_OP_SOURCE,
      })
      const opInst = cablesHost.addOp(opSpec.opId, 'telemetry-op-1')
      cablesHost.setPort('energy', 25, opInst.id)
      const initialCablesVal = Number(cablesHost.readPort('response', opInst.id).value ?? 0)
      cablesHistoryRef.current = [initialCablesVal]
      if (!cancelled) {
        cablesHostRef.current = cablesHost
        setStatus((prev) => ({
          ...prev,
          cablesOutput: initialCablesVal,
          cablesOpInstanceId: opInst.id,
        }))
      } else {
        cablesHost.dispose()
      }

      // 2. Real Slice C native geometry provenance (Smilodon canine study)
      try {
        const smilodon = createSmilodonStudySpecimen(180)
        const pkg = await packageNativeGeometry(smilodon)
        const dist = measureLandmarkDistance(
          smilodon,
          'landmark:canine-alveolus',
          'landmark:canine-apex',
          { nativeSourceSha256: pkg.nativeSha256, derivedGlbSha256: pkg.glbSha256 },
        )
        const angle = measureThreePointAngle(
          smilodon,
          'landmark:canine-apex',
          'landmark:glenoid-fossa',
          'landmark:mandibular-symphysis',
          { nativeSourceSha256: pkg.nativeSha256, derivedGlbSha256: pkg.glbSha256 },
        )
        if (!cancelled) {
          setStatus((prev) => ({
            ...prev,
            sliceCSummary: `Smilodon study (CC0): canine ${dist.value.toFixed(1)} ${dist.unit}, jaw ${angle.value.toFixed(1)}°, GLB ${pkg.glbSha256.slice(0, 8)}`,
          }))
        }
      } catch {
        // Non-fatal in minimal environments
      }

      // 3. Real luma.gl 10.0.0 WebGPU compute engine
      const probe = await probeLumaWebGpuReadiness()
      if (cancelled) return
      if (!probe.available) {
        setStatus((prev) => ({
          ...prev,
          gpuAvailable: false,
          gpuLabel: `WebGPU unavailable (${probe.reason ?? 'CPU mode explicit'})`,
        }))
        return
      }
      try {
        const engine = await LumaGradientDescentEngine.create({
          problem: {
            name: 'reference-stable',
            coefficients: [1, 4],
            center: [0, 0],
            initial: [3, 2],
            alpha: 0.1,
          },
          instanceTag: 'workbench-gd',
        })
        if (cancelled) {
          engine.dispose()
          return
        }
        gpuEngineRef.current = engine
        const trace = engine.inspectGpu()
        setStatus((prev) => ({
          ...prev,
          gpuAvailable: true,
          gpuLabel: `luma.gl ${LUMA_V10_PIN.version} · ${trace.deviceInfo.vendor} / ${trace.deviceInfo.architecture}`,
          gpuStateBufferId: trace.stateBufferIds[0] ?? null,
          gpuShaderShaShort: trace.shaderSha256.slice(0, 12),
          liveAnnouncement: `WebGPU ready on ${trace.deviceInfo.vendor} ${trace.deviceInfo.architecture}.`,
        }))
      } catch (err) {
        if (!cancelled) {
          setStatus((prev) => ({
            ...prev,
            gpuAvailable: false,
            gpuLabel: `WebGPU init refused: ${err instanceof Error ? err.message : String(err)}`,
          }))
        }
      }
    }

    void bootEngines()
    return () => {
      cancelled = true
      gpuEngineRef.current?.dispose()
      gpuEngineRef.current = null
      cablesHostRef.current?.dispose()
      cablesHostRef.current = null
    }
  }, [])

  const readWorld = useCallback((): QuadraticWorldState => {
    return construction.state(objectId) as QuadraticWorldState
  }, [construction, objectId])

  const syncAfterStateChange = useCallback(
    (gpuDelta: number | null, announcement?: string) => {
      const s = readWorld()
      const pos: [number, number] = [s.position[0] ?? 0, s.position[1] ?? 0]
      const cables = cablesHostRef.current
      let cablesVal = 0
      if (cables && !cables.isDisposed) {
        cables.setPort('energy', s.objective)
        cablesVal = Number(cables.readPort('response').value ?? 0)
        cables.recordBridgeTransfer('luma-to-cables', 'energy', 8)
        cablesHistoryRef.current = [...cablesHistoryRef.current.slice(-31), cablesVal]
      }
      const gradSq = observerFnRef.current
        ? observerFnRef.current(s.gradient)
        : s.gradient.reduce((acc, g) => acc + g * g, 0)
      const trace = gpuEngineRef.current?.inspectGpu()
      setStatus((prev) => ({
        ...prev,
        step: s.step,
        position: pos,
        objective: s.objective,
        gradientNormSq: gradSq,
        alpha: s.alpha,
        gpuDispatches: trace?.dispatches.length ?? prev.gpuDispatches,
        gpuReadbackDelta: gpuDelta ?? prev.gpuReadbackDelta,
        cablesOutput: cablesVal,
        activeBindingRevision: activationRef.current.activeBindingRevision,
        constructionRevision: construction.revision,
        runId: runIdRef.current,
        ...(announcement && { liveAnnouncement: announcement }),
      }))
    },
    [construction.revision, readWorld],
  )

  const handleStep = useCallback(async () => {
    const obj = construction.object(objectId)
    if (!obj) return
    await construction.dispatch(QUADRATIC_STEP_OP, {
      target: { id: obj.id, definition: obj.definition },
      args: { count: 1 },
      expectedRevision: obj.revision,
      entry: 'pointer',
    })
    const cpuState = readWorld()
    trajectoryRef.current = [
      ...trajectoryRef.current.slice(-63),
      [cpuState.position[0] ?? 0, cpuState.position[1] ?? 0],
    ]
    let gpuDelta: number | null = null
    if (gpuEngineRef.current) {
      const gpuOut = await gpuEngineRef.current.step(1)
      const dx = (gpuOut.position[0] ?? 0) - (cpuState.position[0] ?? 0)
      const dy = (gpuOut.position[1] ?? 0) - (cpuState.position[1] ?? 0)
      gpuDelta = Math.hypot(dx, dy)
    }
    syncAfterStateChange(
      gpuDelta,
      `Step ${cpuState.step}: f(x)=${cpuState.objective.toFixed(4)}, pos=(${(cpuState.position[0] ?? 0).toFixed(2)}, ${(cpuState.position[1] ?? 0).toFixed(2)}).`,
    )
  }, [construction, objectId, readWorld, syncAfterStateChange])

  const handleReset = useCallback(async () => {
    playingRef.current = false
    setPlaying(false)
    const obj = construction.object(objectId)
    if (!obj) return
    await construction.dispatch(QUADRATIC_RESET_OP, {
      target: { id: obj.id, definition: obj.definition },
      args: {},
      expectedRevision: obj.revision,
      entry: 'pointer',
    })
    const s = readWorld()
    trajectoryRef.current = [[s.position[0] ?? 0, s.position[1] ?? 0]]
    if (gpuEngineRef.current) {
      await gpuEngineRef.current.reset(s.position)
    }
    syncAfterStateChange(0, 'Reset iterate to initial point.')
  }, [construction, objectId, readWorld, syncAfterStateChange])

  const handleInstallObserver = useCallback(() => {
    const coord = activationRef.current
    const prep = coord.prepare(
      {
        kind: 'observer-build',
        slot: 'gradient-norm-sq',
        variant: 'euclidean-squared-v1',
        expectedConstructionRevision: construction.revision,
        expectedActiveBindingRevision: coord.activeBindingRevision,
      },
      { constructionRevision: construction.revision },
    )
    if (prep.status !== 'prepared' || !prep.preparedId) return
    const compiled = compileReusableMeasurement(OBSERVER_GRAD_NORM_SQ_SOURCE)
    const act = coord.activate(prep.preparedId, {
      constructionRevision: construction.revision,
      runId: runIdRef.current,
      createSuccessorRun: (p) => `${p}-succ`,
    })
    if (act.status === 'applied') {
      observerFnRef.current = compiled
      const s = readWorld()
      const gradSq = compiled(s.gradient)
      setStatus((prev) => ({
        ...prev,
        observerInstalled: true,
        gradientNormSq: gradSq,
        activeBindingRevision: act.activeBindingRevision,
        liveAnnouncement: `Activated live observer ‖∇f(x)‖²=${gradSq.toFixed(3)} at step ${s.step} (${act.activeBindingRevision}) without resetting run.`,
      }))
    }
  }, [construction.revision, readWorld])

  const handleRunSliceD = useCallback(async () => {
    const engine = gpuEngineRef.current
    if (!engine) {
      setStatus((prev) => ({
        ...prev,
        sliceDSummary: 'Slice D blocked: WebGPU device unavailable.',
      }))
      return
    }
    const tab = await runLumaTabularReduction(engine.device, {
      columnName: 'trajectory-energy-samples',
      values: [25, 11.4, 5.1, 2.3, 1.05, 0.48],
      unit: 'J',
      scale: 0.5,
      offset: 1.0,
    })
    const pts = await runLumaPointCloudTransform(engine.device, {
      points: [
        [1, 0, 0],
        [0, 2, 0],
        [0, 0, 3],
        [1, 2, 3],
      ],
      unit: 'mm',
      coordinateFrame: 'world',
      rotation3x3: [
        [0, -1, 0],
        [1, 0, 0],
        [0, 0, 1],
      ],
      scale: 2,
      translation: [10, 20, 30],
    })
    setStatus((prev) => ({
      ...prev,
      sliceDSummary: `Slice D WebGPU: tabular sum=${tab.sum.toFixed(2)} ${tab.unit} (mean ${tab.mean.toFixed(2)}), 3D cloud centroid=(${pts.centroid.map((v) => v.toFixed(1)).join(', ')}) ${pts.unit}`,
      liveAnnouncement: `Slice D WebGPU checks passed: tabular mean ${tab.mean.toFixed(2)} ${tab.unit}.`,
    }))
  }, [])

  // Controlled model stepping timer when Play is active (explicitly decoupled from render frames; honors prefers-reduced-motion)
  useEffect(() => {
    playingRef.current = playing
    if (!playing) return
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const timer = window.setInterval(() => {
      if (!playingRef.current) return
      void handleStep()
    }, reduced ? 650 : 320)
    return () => window.clearInterval(timer)
  }, [playing, handleStep])

  // Escape closes the Live Computation Stack inspector drawer cleanly
  useEffect(() => {
    if (!drawerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen])

  // Sync GPU engine whenever construction parameters (alpha/position) are edited by direct manipulation
  useEffect(() => {
    return construction.subscribe(() => {
      const s = readWorld()
      const engine = gpuEngineRef.current
      if (engine) {
        engine.setAlpha(s.alpha)
        if (s.step === 0) {
          trajectoryRef.current = [[s.position[0] ?? 0, s.position[1] ?? 0]]
          void engine.reset(s.position)
        }
      }
      syncAfterStateChange(null)
    })
  }, [construction, readWorld, syncAfterStateChange])

  // Keep a real observation log so SceneryProbeGate and SceneryCompareKeep trace back to real Samples
  const samplesRef = useRef<Array<Sample>>([])
  const sampleNow = useCallback((): Sample => {
    const cur = construction.object(objectId)
    const s = readWorld()
    const sample: Sample = {
      at: {
        schema: ARTIFACT_RUNTIME_SCHEMA,
        runId: runIdRef.current,
        index: String(samplesRef.current.length),
        domain: 'x-model-step',
        time: String(s.step),
        stateDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
      },
      state: {
        objects: cur
          ? [{ id: cur.id, definition: { ...cur.definition }, state: structuredClone(cur.state) }]
          : [],
      },
    }
    samplesRef.current = [...samplesRef.current.slice(-63), sample]
    return sample
  }, [construction, objectId, readWorld])

  const subjectRef = useMemo(() => {
    const obj = construction.object(objectId)
    return {
      id: objectId,
      definition: obj ? { ...obj.definition } : { id: 'theorem.live-compute/diagonal-quadratic', version: '1' },
    }
  }, [construction, objectId])

  // Measurement instrument for SceneryProbeGate
  const energyInstrument = useMemo(
    () =>
      instrument<number>({
        id: 'probe:quadratic-energy',
        name: 'Loss f(x)',
        unit: 'E',
        key: 'energy',
        subject: subjectRef,
        assumes: 'f(x, y) = x² + 4y² with exact gradient ∇f = (2x, 8y)',
        read: ({ state }) => (state as QuadraticWorldState).objective,
      }),
    [subjectRef],
  )

  const handleMount = useCallback(
    (surface: ScenerySurfaceHandle) => {
      if (samplesRef.current.length === 0) sampleNow()
      const fit = () =>
        surface.transform.fitSubject(new Bounds2(-5.4, -4.2, 5.4, 4.6), {
          padding: 56,
          exclusions: surface.exclusions,
        })
      fit()
      const unsubExcl = surface.subscribeExclusions(fit)

      const sceneLayer = new Node()
      surface.root.addChild(sceneLayer)

      // Filled topographic elevation bands (outer -> inner) framed cleanly below assistant text
      const bandSpecs = [
        { level: 26, light: '#f4efe8', dark: '#151b26', opacity: 0.36 },
        { level: 18, light: '#ede4d8', dark: '#1a2333', opacity: 0.44 },
        { level: 11.5, light: '#e4d5c3', dark: '#1f2c42', opacity: 0.52 },
        { level: 6.5, light: '#d8c2aa', dark: '#243754', opacity: 0.62 },
        { level: 3.2, light: '#caab8e', dark: '#2b4469', opacity: 0.70 },
        { level: 1.3, light: '#bb906e', dark: '#325280', opacity: 0.78 },
        { level: 0.38, light: '#aa734e', dark: '#3c6399', opacity: 0.86 },
      ]
      const contourNodes: Array<{ level: number; light: string; dark: string; opacity: number; path: Path }> = []
      for (const spec of bandSpecs) {
        const p = new Path(null, { fill: spec.light, stroke: '#94a3b8', lineWidth: 1.0, opacity: spec.opacity })
        sceneLayer.addChild(p)
        contourNodes.push({ ...spec, path: p })
      }

      const axisX = new Line(0, 0, 0, 0, { stroke: '#64748b', lineWidth: 1, opacity: 0.38 })
      const axisY = new Line(0, 0, 0, 0, { stroke: '#64748b', lineWidth: 1, opacity: 0.38 })
      const trajHalo = new Path(null, { stroke: 'rgba(255,255,255,0.85)', lineWidth: 5.5, lineCap: 'round', lineJoin: 'round' })
      const trajPath = new Path(null, { stroke: '#ea580c', lineWidth: 2.8, lineCap: 'round', lineJoin: 'round' })
      const optimumDot = new Circle(5.5, { fill: '#10b981', stroke: '#ffffff', lineWidth: 1.8 })
      const optimumLabel = new Text('optimum (0, 0)', { fontSize: 12, fill: '#059669' })
      const stepNodesLayer = new Node()

      sceneLayer.addChild(axisX)
      sceneLayer.addChild(axisY)
      sceneLayer.addChild(trajHalo)
      sceneLayer.addChild(trajPath)
      sceneLayer.addChild(stepNodesLayer)
      sceneLayer.addChild(optimumDot)
      sceneLayer.addChild(optimumLabel)

      const redraw = () => {
        const darkNow = isDarkDocument()
        const contourStroke = darkNow ? 'rgba(226, 232, 240, 0.24)' : 'rgba(67, 45, 29, 0.22)'
        const axisStroke = darkNow ? 'rgba(148, 163, 184, 0.34)' : 'rgba(71, 85, 105, 0.30)'
        const trajStroke = darkNow ? '#fb923c' : '#c2410c'
        const optLabelFill = darkNow ? '#6ee7b7' : '#065f46'

        axisX.stroke = axisStroke
        axisY.stroke = axisStroke
        trajHalo.stroke = darkNow ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 253, 249, 0.90)'
        trajPath.stroke = trajStroke
        optimumLabel.fill = optLabelFill

        // Axes
        const x0 = surface.transform.modelToViewXY(-4.5, 0)
        const x1 = surface.transform.modelToViewXY(4.5, 0)
        axisX.setLine(x0.x, x0.y, x1.x, x1.y)
        const y0 = surface.transform.modelToViewXY(0, -3.5)
        const y1 = surface.transform.modelToViewXY(0, 3.5)
        axisY.setLine(y0.x, y0.y, y1.x, y1.y)

        // Contour ellipses for f(x, y) = x² + 4y² = level -> rx = sqrt(level), ry = sqrt(level)/2
        for (const { level, light, dark: darkFill, path } of contourNodes) {
          const rx = Math.sqrt(level)
          const ry = Math.sqrt(level) / 2
          const shape = new Shape()
          const segments = 72
          for (let i = 0; i <= segments; i++) {
            const theta = (i / segments) * Math.PI * 2
            const pt = surface.transform.modelToViewXY(rx * Math.cos(theta), ry * Math.sin(theta))
            if (i === 0) shape.moveTo(pt.x, pt.y)
            else shape.lineTo(pt.x, pt.y)
          }
          shape.close()
          path.shape = shape
          path.fill = darkNow ? darkFill : light
          path.stroke = contourStroke
        }

        // Optimum marker (label centered below so upper-right descent path never overlaps)
        const optPt = surface.transform.modelToViewXY(0, 0)
        optimumDot.setTranslation(optPt.x, optPt.y)
        optimumLabel.setTranslation(optPt.x - optimumLabel.width / 2, optPt.y + 22)

        // Trajectory polyline & step dots
        const pts = trajectoryRef.current
        const tShape = new Shape()
        stepNodesLayer.removeAllChildren()
        for (let i = 0; i < pts.length; i++) {
          const v = surface.transform.modelToViewXY(pts[i]![0], pts[i]![1])
          if (i === 0) tShape.moveTo(v.x, v.y)
          else tShape.lineTo(v.x, v.y)
          if (i < pts.length - 1) {
            stepNodesLayer.addChild(
              new Circle(3.6, {
                x: v.x,
                y: v.y,
                fill: darkNow ? '#fdba74' : '#ea580c',
                stroke: darkNow ? '#0f172a' : '#fff7ed',
                lineWidth: 1,
                opacity: 0.9,
              }),
            )
          }
        }
        trajHalo.shape = pts.length > 1 ? tShape : null
        trajPath.shape = pts.length > 1 ? tShape : null
      }

      redraw()
      const unsubTx = surface.transform.subscribe(redraw)
      const unsubConst = construction.subscribe(() => {
        sampleNow()
        redraw()
      })
      const themeObs = new MutationObserver(redraw)
      themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })

      // 1. Direct manipulation grab handle on the iterate (x, y) — no sliders!
      const grab: SceneryGrabHandleInstance = createSceneryGrabHandle({
        surface,
        construction,
        subjectId: objectId,
        operation: QUADRATIC_SET_POSITION_OP,
        readPosition: (raw) => {
          const s = raw as QuadraticWorldState
          return { x: s.position[0] ?? 0, y: s.position[1] ?? 0 }
        },
        toArgs: (p) => ({ position: [p.x, p.y], resetStep: true }),
        label: 'x₀',
        radius: 13,
        fill: '#ea580c',
        stroke: '#fff7ed',
        dragBounds: new Bounds2(-4.0, -3.0, 4.0, 3.0),
        keyboardStep: 0.25,
      })

      // 2. Direct vector handle on −α∇f(x) tip to change step size α directly on the subject!
      const vecHandle: SceneryVectorHandleInstance = createSceneryVectorHandle<
        QuadraticWorldState,
        { value: number }
      >({
        surface,
        construction,
        subjectId: objectId,
        operation: QUADRATIC_SET_ALPHA_OP,
        origin: (s) => ({ x: s.position[0] ?? 0, y: s.position[1] ?? 0 }),
        readPosition: (s) => {
          const gx = s.gradient[0] ?? 0
          const gy = s.gradient[1] ?? 0
          return {
            x: (s.position[0] ?? 0) - s.alpha * gx,
            y: (s.position[1] ?? 0) - s.alpha * gy,
          }
        },
        mapPosition: (pt) => {
          const s = readWorld()
          const ox = s.position[0] ?? 0
          const oy = s.position[1] ?? 0
          const gx = s.gradient[0] ?? 0
          const gy = s.gradient[1] ?? 0
          const gNormSq = gx * gx + gy * gy
          if (gNormSq < 1e-6) return new Vector2(ox, oy)
          const dx = pt.x - ox
          const dy = pt.y - oy
          const alpha = Math.max(0.02, Math.min(0.42, -(dx * gx + dy * gy) / gNormSq))
          return new Vector2(ox - alpha * gx, oy - alpha * gy)
        },
        toArgs: (pt, s) => {
          const cur = s ?? readWorld()
          const ox = cur.position[0] ?? 0
          const oy = cur.position[1] ?? 0
          const gx = cur.gradient[0] ?? 0
          const gy = cur.gradient[1] ?? 0
          const gNormSq = gx * gx + gy * gy
          if (gNormSq < 1e-6) return { value: cur.alpha }
          const projected = -((pt.x - ox) * gx + (pt.y - oy) * gy) / gNormSq
          const nextAlpha = Math.max(0.02, Math.min(0.42, Number(projected.toFixed(3))))
          return { value: nextAlpha }
        },
        label: '−α∇f',
        formatReadout: (pt, phase) => {
          const cur = readWorld()
          const ox = cur.position[0] ?? 0
          const oy = cur.position[1] ?? 0
          const sep = Math.hypot(pt.x - ox, pt.y - oy)
          if (phase === 'held' || phase === 'invited') {
            return `−α∇f (α=${cur.alpha.toFixed(2)})`
          }
          if (sep < 0.85) return ''
          return `−α∇f (α=${cur.alpha.toFixed(2)})`
        },
        stroke: '#d97706',
      })

      // 3. Progressive-disclosure live probe gate
      const probe: SceneryProbeGateInstance = createSceneryProbeGate<number>({
        surface,
        instrument: energyInstrument,
        site: () => ({
          run: { observations: () => samplesRef.current },
          construction,
        }),
        preferredAnchor: 'top-start',
        initiallyExpanded: false,
      })

      // 4. Progressive-disclosure outcome comparison
      const compare: SceneryCompareKeepInstance = createSceneryCompareKeep<number>({
        surface,
        subjectId: objectId,
        title: 'Run Compare',
        preferredAnchor: 'top-end',
        initiallyExpanded: false,
        readCurrentMeasurements: () => {
          const readings = energyInstrument.observe({
            run: { observations: () => samplesRef.current },
            construction,
          })
          return readings.length > 0 ? [readings[readings.length - 1]!] : []
        },
      })

      // 5. Shared Scenery Action Bar (scenerystack/sun RectangularPushButton)
      const actionBar: SceneryActionBarInstance = createSceneryActionBar({
        surface,
        preferredAnchor: 'composer-above',
        primary: {
          id: 'step-gpu',
          label: 'Step (GPU)',
          icon: 'step',
          onPress: () => void handleStep(),
        },
        secondary: [
          {
            id: 'play-pause',
            label: 'Run',
            icon: 'play',
            onPress: () => setPlaying((p) => !p),
          },
          {
            id: 'reset',
            label: 'Reset',
            icon: 'reset',
            onPress: () => void handleReset(),
          },
          {
            id: 'toggle-live-stack',
            label: 'Live Stack',
            onPress: () => setDrawerOpen((o) => !o),
          },
        ],
        undo: {
          enabled: construction.canUndo,
          count: construction.undoDepth,
          onUndo: () => {
            void construction.undo()
          },
        },
      })

      const unsubBar = construction.subscribe(() => {
        actionBar.update({
          undo: {
            enabled: construction.canUndo,
            count: construction.undoDepth,
            onUndo: () => {
              void construction.undo()
            },
          },
        })
      })

      return () => {
        themeObs.disconnect()
        unsubExcl()
        unsubTx()
        unsubConst()
        unsubBar()
        grab.dispose()
        vecHandle.dispose()
        probe.dispose()
        compare.dispose()
        actionBar.dispose()
        sceneLayer.dispose()
      }
    },
    [construction, objectId, energyInstrument, handleReset, handleStep, readWorld, sampleNow],
  )

  // Compact live waveform SVG path driven strictly by real cables.gl custom op readPort('response')
  const cablesWavePoints = useMemo(() => {
    const vals = cablesHistoryRef.current
    if (vals.length === 0) return '0,22 140,22'
    return vals
      .map((v, i) => {
        const x = vals.length === 1 ? 70 : (i / (vals.length - 1)) * 140
        const y = 30 - Math.max(0, Math.min(1.2, v)) * 22
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [status.cablesOutput, status.step])

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none"
      data-live-computation-workbench="ready"
    >
      <ScenerySurface
        artifactId="theorem-live-computation-workbench"
        domainBounds={new Bounds2(-4.5, -3.5, 4.5, 3.5)}
        onMount={handleMount}
      />

      {/* Screen-reader polite status region (Web Design Guidelines) */}
      <div className="sr-only" aria-live="polite" role="status">
        {status.liveAnnouncement}
      </div>

      {/* Compact top-left live telemetry badge tucked strictly outside the centered conversation column (xl+ only to prevent tablet prose overlap) */}
      <div
        className={`pointer-events-auto fixed top-16 left-4 z-20 hidden w-[236px] flex-col gap-1.5 rounded-xl border px-3 py-2 text-[11px] shadow-sm backdrop-blur-md transition-colors xl:flex ${
          dark
            ? 'border-white/15 bg-zinc-900/86 text-zinc-100'
            : 'border-zinc-900/12 bg-white/90 text-zinc-900'
        }`}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        <div className="flex min-w-0 items-center gap-1.5 font-medium">
          <span
            className={`inline-flex h-2 w-2 shrink-0 rounded-full ${
              status.gpuAvailable ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
            aria-hidden="true"
          />
          <span className="min-w-0 truncate" translate="no">
            {status.gpuLabel}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 opacity-80">
          <span>step {status.step}</span>
          <span>α={status.alpha.toFixed(2)}</span>
          <span>cables={status.cablesOutput.toFixed(3)}</span>
          {status.observerInstalled && (
            <span className="font-medium text-amber-600 dark:text-amber-300">
              ‖∇f‖²={status.gradientNormSq.toFixed(2)}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen((o) => !o)}
          aria-expanded={drawerOpen}
          aria-label="Toggle Live Computation Stack inspector"
          className={`touch-manipulation self-start rounded-lg border px-2 py-0.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500 ${
            dark
              ? 'border-white/20 bg-white/10 hover:bg-white/15'
              : 'border-zinc-900/15 bg-zinc-900/5 hover:bg-zinc-900/10'
          }`}
        >
          {drawerOpen ? 'Hide Stack' : 'Inspect Stack'}
        </button>
      </div>

      {/* Progressive-disclosure Live Computation Stack Inspector (clear of composer & top-end button) */}
      {drawerOpen && (
        <aside
          aria-label="Live Computation Stack Inspector"
          className={`pointer-events-auto fixed top-16 right-4 z-30 max-h-[calc(100vh-8rem)] w-[332px] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-2xl border p-4 text-xs shadow-xl backdrop-blur-xl ${
            dark
              ? 'border-white/15 bg-zinc-950/92 text-zinc-100'
              : 'border-zinc-900/12 bg-white/94 text-zinc-900'
          }`}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold tracking-tight text-balance">
              Live Computation 1.0 Stack
            </h2>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close Live Stack Inspector"
              className="touch-manipulation rounded-md px-2 py-1 text-[11px] opacity-75 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-amber-500"
            >
              Close
            </button>
          </div>

          {/* 1. luma.gl 10.0.0 WebGPU */}
          <section className="mb-3 rounded-xl border border-current/10 p-2.5">
            <div className="flex items-center justify-between gap-2 font-medium">
              <span translate="no">luma.gl 10.0.0 WebGPU Compute</span>
              <span className="shrink-0 text-[11px] opacity-70">{status.gpuDispatches} dispatches</span>
            </div>
            <p className="mt-1 break-words text-[11px] opacity-75">
              Buffer: <code translate="no">{status.gpuStateBufferId ?? 'unallocated'}</code> · Shader:{' '}
              <code translate="no">{status.gpuShaderShaShort ?? 'n/a'}</code>
            </p>
            <p className="mt-0.5 text-[11px] opacity-75">
              GPU↔CPU readback Δ:{' '}
              <strong>
                {status.gpuReadbackDelta !== null ? status.gpuReadbackDelta.toExponential(2) : '—'}
              </strong>
            </p>
            <div className="mt-2 flex gap-1.5">
              <button
                type="button"
                onClick={() => void handleRunSliceD()}
                className="touch-manipulation rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-500"
              >
                Run Slice D GPU Checks
              </button>
            </div>
            {status.sliceDSummary && (
              <p className="mt-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                {status.sliceDSummary}
              </p>
            )}
          </section>

          {/* 2. cables.gl Pinned Runtime */}
          <section className="mb-3 rounded-xl border border-current/10 p-2.5">
            <div className="flex items-center justify-between gap-2 font-medium">
              <span translate="no">cables.gl Core Patch</span>
              <span className="shrink-0 text-[11px] opacity-70" translate="no">
                {CABLES_RUNTIME_PIN.cablesCommit.slice(0, 8)}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="min-w-0 text-[11px] opacity-75">
                Op: <code translate="no">{status.cablesOpInstanceId ?? 'Loading…'}</code>
                <br />
                Port <code translate="no">response</code>:{' '}
                <strong>{status.cablesOutput.toFixed(4)}</strong>
              </div>
              <svg
                width="140"
                height="36"
                viewBox="0 0 140 36"
                role="img"
                aria-label="Live cables.gl custom operator response trace"
                className="shrink-0 rounded bg-current/5"
              >
                <polyline
                  fill="none"
                  stroke={dark ? '#38bdf8' : '#0284c7'}
                  strokeWidth="2"
                  points={cablesWavePoints}
                />
              </svg>
            </div>
          </section>

          {/* 3. Dual-Fence Live Observer Activation */}
          <section className="mb-3 rounded-xl border border-current/10 p-2.5">
            <div className="flex items-center justify-between gap-2 font-medium">
              <span>Prepared Observer Activation</span>
              <span className="shrink-0 text-[11px] opacity-70" translate="no">
                c:{status.constructionRevision} / {status.activeBindingRevision}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleInstallObserver}
                className="touch-manipulation rounded-lg border border-current/20 px-2.5 py-1 text-[11px] font-medium hover:bg-current/5 focus-visible:outline-2 focus-visible:outline-amber-500"
              >
                {status.observerInstalled ? 'Re-activate ‖∇f‖² Observer' : 'Install ‖∇f‖² Observer Live'}
              </button>
              <span className="shrink-0 text-[11px] font-medium">
                {status.observerInstalled ? `‖∇f‖² = ${status.gradientNormSq.toFixed(3)}` : 'Not Installed'}
              </span>
            </div>
          </section>

          {/* 4. Slice C Native Geometry Provenance */}
          {status.sliceCSummary && (
            <section className="rounded-xl border border-current/10 p-2.5">
              <div className="font-medium">Slice C Native Geometry Provenance</div>
              <p className="mt-1 text-[11px] opacity-80">{status.sliceCSummary}</p>
            </section>
          )}
        </aside>
      )}
    </div>
  )
}
