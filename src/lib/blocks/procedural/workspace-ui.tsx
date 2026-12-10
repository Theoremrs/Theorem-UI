/**
 * Reusable, domain-independent Procedural Stage & Artifact Interaction Profile 0.1
 * (`<ProceduralStageView />`) exported by `@theorem/procedural`.
 *
 * Implements Theorem Artifact Interaction Profile 0.1 (narrow consumer of
 * Composable Design Framework 1.1):
 *  - Four coherent reusable surfaces:
 *      1. Subject interaction: full-bleed WebGL2 canvas + contextual spatial handles
 *         revealed only on selection/focus (zero always-visible parameter pills).
 *      2. Shared Artifact Dock: ONE quiet frosted-glass row positioned dynamically
 *         above the measured floating composer via `window.theorem.presentation`
 *         exclusions + `ResizeObserver` + `visualViewport` (zero hardcoded bottom
 *         offsets, zero default permanent global top toolbar).
 *      3. Selection Inspector: contextual floating panel (right-anchored on wide
 *         desktop, scrollable sheet above dock/composer on mobile) with exact
 *         numeric inputs, units, ranges, intermediate operator inspection, and
 *         asset provenance — zero visible scalar sliders.
 *      4. Commands & Construction: shared `More` actions menu, live Operator
 *         Network & Authored Source drawer, Appearance panel (`Dusk` / `Graphite`
 *         / `Pearl`, Reduce motion, Solid surfaces, explicit layout override),
 *         and open compatible presenter panels for agent-contributed actions.
 *  - Registers all supported actions, handles, and open contributions onto
 *    Theorem's existing `window.theorem.controls` bridge and `window.theorem.select`
 *    so direct manipulation, exact entry, and agent calls share one canonical
 *    `ProceduralWorld` owner and instance-scoped dispatch fence.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ARTIFACT_THEMES,
  DEFAULT_LAYOUT_COMPOSITION,
  computeStageLayout,
  formatTimecode,
  resolveContributionPlacement,
  resolveThemeTokens,
} from './interaction-profile'
import type {
  ArtifactAppearanceState,
  ArtifactContributionDescriptor,
  ArtifactLayoutComposition,
  ArtifactThemeId,
  ExclusionBox,
} from './interaction-profile'
import { ProceduralPlayCanvasRenderer } from './playcanvas-renderer'
import type { ProceduralPresentationMode } from './playcanvas-renderer'
import { computeFittedCameraOrbit, computeGeometryBounds } from './framing'
import {
  ProceduralStatePersistenceCoordinator,
  buildFreshSelectionBinding,
  computeProceduralPersistKey,
} from './state-persistence'
import type {
  PersistedSelectionIdentity,
  PersistenceStatusSnapshot,
} from './state-persistence'
import type { ProceduralRenderReceipt } from './webgl-renderer'
import type { ExtensionEditPlan, ProceduralWorld } from './world'
import type {
  GraphEvaluationResult,
  NodeEvaluationTrace,
  OperatorFamily,
  ReusableComponentPackage,
  Vec3,
} from './types'

export interface StageDirectHandle {
  readonly id: string
  readonly label: string
  readonly worldPoint: Vec3
  readonly valueLabel: string
  readonly value: number
  readonly step: number
  readonly min: number
  readonly max: number
  readonly unit?: string
  readonly description?: string
  readonly onChange: (nextValue: number) => void
}

export interface ProceduralStageViewProps {
  readonly world: ProceduralWorld
  /** Optional direct-manipulation handles projected onto 3D scene subjects when selected. */
  readonly resolveHandles?: (
    evalResult: GraphEvaluationResult,
    world: ProceduralWorld,
  ) => ReadonlyArray<StageDirectHandle>
  /** Standalone fallback bottom clearance when no host exclusion bridge is present. */
  readonly composerClearancePx?: number
  /** Start playing automatically on mount (default false for deterministic initial frame). */
  readonly autoPlay?: boolean
  /** Initial view drawers state (primarily for explicit inspection entry points). */
  readonly initialGraphOpen?: boolean
  readonly initialInspectorOpen?: boolean
  /** Initial appearance profile override (default: Dusk dark glass, respects system prefs). */
  readonly initialAppearance?: Partial<ArtifactAppearanceState>
  /** Initial explicit layout composition override (default: dock above composer, no top bar). */
  readonly initialLayout?: Partial<ArtifactLayoutComposition>
  /** Optional reset-view callback for domain-specific camera/view restoration. */
  readonly onResetView?: (world: ProceduralWorld) => void
  /** Optional quiet subject hint displayed only before selection. */
  readonly subjectHint?: string
  /** Initial PlayCanvas / textmode presentation mode (default: 'shaded'). */
  readonly initialPresentationMode?: ProceduralPresentationMode
  /** Optional callback receiving each live PlayCanvas render receipt. */
  readonly onRenderReceipt?: (receipt: ProceduralRenderReceipt) => void
}

type ActivePanelId =
  | null
  | 'more'
  | 'playback'
  | 'views'
  | 'inspector'
  | 'construction'
  | 'appearance'
  | `contrib:${string}`

interface TheoremBridgePresentation {
  mode?: 'inline' | 'panel' | 'expanded'
  width?: number
  height?: number
  dpr?: number
  exclusions?: ReadonlyArray<ExclusionBox>
  visible?: boolean
}

interface TheoremBridgeControlSpec {
  name: string
  label: string
  kind: 'number' | 'boolean' | 'choice' | 'text' | 'action'
  read?: () => unknown
  set?: (value: unknown) => void
  invoke?: () => void
  min?: number
  max?: number
  step?: number
  options?: Array<string>
  disabled?: () => boolean
}

export interface PickedStageEntity {
  readonly id: string
  readonly label: string
  readonly value?: number
  readonly unit?: string
  readonly provenance?: string
  readonly uncertainty?: number | string
  readonly sourceFrameToken: string
  readonly sceneRevision: number
  readonly metadata?: Record<string, unknown>
}

interface TheoremBridge {
  presentation?: {
    now?: () => TheoremBridgePresentation | undefined
    onChange?: (listener: (presentation: TheoremBridgePresentation) => void) => () => void
  }
  controls?: {
    register?: (spec: TheoremBridgeControlSpec) => () => void
  }
  select?: (selection: { label: string; ids?: Array<string>; state?: Record<string, unknown> } | null) => Promise<void>
  stage?: (info: {
    tone?: 'dark' | 'light'
    presentationMode?: string
    title?: string
    degradedReason?: string
  }) => Promise<void>
  state?: (collection: string) => Promise<{
    get?: (key: string) => unknown
    set?: (key: string, value: unknown) => Promise<void>
  }>
  requireExplicitReadiness?: (policy?: {
    explicitOnly?: boolean
    kind?: 'app' | 'procedural' | 'scene' | '3d'
    requireSceneEvidence?: boolean
  }) => Promise<void>
  readyForInteraction?: (detail?: {
    kind?: 'app' | 'procedural' | 'scene' | '3d'
    hydrated?: boolean
    stateRestored?: boolean
    subjectRendered?: boolean
    firstSubjectRendered?: boolean
    shadersReady?: boolean
    assetsReady?: boolean
    drawnPrimitives?: number
    interactionReady?: boolean
    stateSchemaVersion?: string
    constructionRevision?: number
    packageDigest?: string
  }) => Promise<void>
  handoff?: {
    registerExporter?: (
      exporter: () => {
        schema: string
        required?: boolean
        revision?: number
        stateDigest?: string
        payload: Record<string, unknown>
      } | null,
    ) => () => void
    registerAdopter?: (
      adopter: (snapshot: {
        schema: string
        required?: boolean
        revision?: number
        stateDigest?: string
        payload: Record<string, unknown>
      }) =>
        | {
            ok: true
            adoptedSchema?: string
            revision?: number
            stateDigest?: string
            summary?: string
          }
        | { ok: false; reason: string }
        | Promise<
            | {
                ok: true
                adoptedSchema?: string
                revision?: number
                stateDigest?: string
                summary?: string
              }
            | { ok: false; reason: string }
          >,
    ) => () => void
    registerDeltaExporter?: (
      exporter: (sinceSeq: number) => Array<Record<string, unknown>>,
    ) => () => void
    registerDeltaApplier?: (
      applier: (deltas: Array<Record<string, unknown>>) => { appliedDeltaIds: Array<string> },
    ) => () => void
  }
  construction?: {
    register?: (
      handler: (request: {
        action:
          | 'inspect'
          | 'set_params'
          | 'prepare'
          | 'activate'
          | 'cancel_prepared'
          | 'extract_component'
          | 'install_component'
        nodeId?: string
        params?: Record<string, unknown>
        label?: string
        expectedRevision?: number
        expectedBindingRevision?: string
        writeSet?: Array<string>
        operationKey?: string
        legacyMode?: boolean
        plan?: Record<string, unknown>
        preparedId?: string
        opType?: string
        name?: string
        description?: string
        version?: string
        component?: Record<string, unknown>
      }) => unknown,
    ) => () => void
  }
}

const FAMILY_ACCENT: Record<OperatorFamily, string> = {
  TIMING: '#22d3ee',
  SIGNAL: '#38bdf8',
  GEOMETRY: '#f59e0b',
  CAMERA: '#a78bfa',
  RENDER: '#34d399',
  COMP: '#fb7185',
  FIELD: '#06b6d4',
  MEDIA: '#ec4899',
  DATA: '#60a5fa',
  STYLE: '#c084fc',
}

function getTheoremBridge(): TheoremBridge | undefined {
  return (globalThis as { theorem?: TheoremBridge }).theorem
}

function shortShotLabel(label: string): string {
  // Trim trailing timestamp suffixes like "Sweep 3.5s" -> "Sweep" for calm dock buttons
  const trimmed = label.replace(/\s+\d+(?:\.\d+)?s$/i, '').trim()
  return trimmed || label
}

function formatContributionBadge(val: unknown): string | null {
  if (val === null || val === undefined) return null
  if (typeof val === 'number') return Number.isFinite(val) ? String(Number(val.toFixed(2))) : null
  if (typeof val === 'boolean') return val ? 'On' : 'Off'
  if (typeof val === 'string') {
    const trimmed = val.trim()
    return trimmed.length > 0 && trimmed.length <= 24 ? trimmed : null
  }
  return null
}

function renderIcon(name: string, size = 18) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'aria-hidden': true as const,
    style: { flexShrink: 0, display: 'block' },
  }
  switch (name) {
    case 'pause':
      return (
        <svg {...props}>
          <path d="M9 6v12M15 6v12" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      )
    case 'play':
      return (
        <svg {...props}>
          <path d="m9 6 9 6-9 6Z" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'chevron-down':
      return (
        <svg {...props} width={12} height={12} viewBox="0 0 20 20">
          <path d="m5 8 5 5 5-5" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'more':
      return (
        <svg {...props} fill="currentColor" stroke="none">
          <circle cx="5" cy="12" r="1.7" />
          <circle cx="12" cy="12" r="1.7" />
          <circle cx="19" cy="12" r="1.7" />
        </svg>
      )
    case 'inspect':
      return (
        <svg {...props}>
          <circle cx="10.5" cy="10.5" r="5.5" strokeWidth="1.6" />
          <path d="m15 15 4.5 4.5" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )
    case 'nodes':
      return (
        <svg {...props}>
          <rect x="3" y="3" width="6" height="6" rx="1.5" strokeWidth="1.5" />
          <rect x="15" y="15" width="6" height="6" rx="1.5" strokeWidth="1.5" />
          <path d="M6 9v9h9" strokeWidth="1.5" />
        </svg>
      )
    case 'palette':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="8" strokeWidth="1.6" />
          <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" opacity="0.4" stroke="none" />
        </svg>
      )
    case 'undo':
      return (
        <svg {...props}>
          <path d="M8 7H4V3M4 7a8 8 0 1 1-1 9" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'reset':
      return (
        <svg {...props}>
          <path d="M18 7h3V4M21 7a8 8 0 1 0 1 8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'close':
      return (
        <svg {...props} width={16} height={16}>
          <path d="m6 6 12 12M18 6 6 18" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )
    case 'spark':
    default:
      return (
        <svg {...props}>
          <path
            d="M12 3v4m0 10v4M3 12h4m10 0h4m-2.8-6.2-2.8 2.8m-6.8 6.8-2.8 2.8m0-12.4 2.8 2.8m6.8 6.8 2.8 2.8"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      )
  }
}

export function ProceduralStageView({
  world,
  resolveHandles,
  composerClearancePx,
  autoPlay = false,
  initialGraphOpen = false,
  initialInspectorOpen = false,
  initialAppearance,
  initialLayout,
  onResetView,
  subjectHint,
  initialPresentationMode = 'shaded',
  onRenderReceipt,
}: ProceduralStageViewProps) {
  const scopeId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dockRef = useRef<HTMLElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const moreBtnRef = useRef<HTMLButtonElement | null>(null)
  const rendererRef = useRef<ProceduralPlayCanvasRenderer | null>(null)
  const onRenderReceiptRef = useRef(onRenderReceipt)
  onRenderReceiptRef.current = onRenderReceipt
  const [presentationMode, setPresentationMode] = useState<ProceduralPresentationMode>(initialPresentationMode)
  const presentationModeRef = useRef<ProceduralPresentationMode>(presentationMode)
  presentationModeRef.current = presentationMode
  const [renderEngine, setRenderEngine] = useState<'playcanvas' | 'webgl2-fallback'>('playcanvas')
  const [deviceLossStatus, setDeviceLossStatus] = useState<{ readonly lost: boolean; readonly reason?: string }>({
    lost: false,
  })
  const focusReturnRef = useRef<HTMLElement | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const lastPanelTriggerRectRef = useRef<DOMRect | null>(null)

  const [, setVersion] = useState(0)
  const [activePanel, setActivePanel] = useState<ActivePanelId>(() =>
    initialGraphOpen ? 'construction' : initialInspectorOpen ? 'inspector' : null,
  )
  const [selectedSubject, setSelectedSubject] = useState<boolean>(initialInspectorOpen)
  const selectedSubjectRef = useRef<boolean>(selectedSubject)
  selectedSubjectRef.current = selectedSubject
  const [pickedEntity, setPickedEntity] = useState<PickedStageEntity | null>(null)
  const pickedEntityRef = useRef<PickedStageEntity | null>(null)
  pickedEntityRef.current = pickedEntity
  const [selectedHandleId, setSelectedHandleId] = useState<string | null>(null)
  const selectedHandleIdRef = useRef<string | null>(null)
  selectedHandleIdRef.current = selectedHandleId
  const stateHydratedRef = useRef(false)
  const pendingRestoredSelectionRef = useRef<PersistedSelectionIdentity | null>(null)
  const persistenceCoordinatorRef = useRef<ProceduralStatePersistenceCoordinator | null>(null)
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatusSnapshot>({
    dirty: false,
    inFlight: false,
    lastDurableKey: '',
    lastDurableSeq: 0,
    lastError: null,
    conflict: null,
  })
  const [selectedNodeId, setSelectedNodeId] = useState<string>(() => world.listNodes()[0]?.id ?? '')
  const [inspectorTab, setInspectorTab] = useState<'subject' | 'operator'>('subject')
  const [timeInput, setTimeInput] = useState(() => world.getTimeline().currentTime.toFixed(1))
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight || 720 : 720,
    vvTop: 0,
    vvHeight: typeof window !== 'undefined' ? window.innerHeight || 720 : 720,
  }))
  const [hostExclusions, setHostExclusions] = useState<ReadonlyArray<ExclusionBox>>(() => {
    return getTheoremBridge()?.presentation?.now?.()?.exclusions ?? []
  })
  const [dockHeight, setDockHeight] = useState(52)
  const [appearance, setAppearance] = useState<ArtifactAppearanceState>(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const prefersReducedTransparency =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches)
    return {
      theme: initialAppearance?.theme ?? 'dusk',
      reducedMotion: initialAppearance?.reducedMotion ?? prefersReducedMotion,
      reducedTransparency: initialAppearance?.reducedTransparency ?? prefersReducedTransparency,
    }
  })
  const [layoutComp, setLayoutComp] = useState<ArtifactLayoutComposition>(() => ({
    dockPosition: initialLayout?.dockPosition ?? DEFAULT_LAYOUT_COMPOSITION.dockPosition,
    shotNavigation: initialLayout?.shotNavigation ?? DEFAULT_LAYOUT_COMPOSITION.shotNavigation,
  }))
  const [toastMessage, setToastMessage] = useState<string>('')
  const [toastVisible, setToastVisible] = useState(false)
  const [liveStatus, setLiveStatus] = useState('')
  const [dragState, setDragState] = useState<{
    handleId: string
    startX: number
    startVal: number
    step: number
    min: number
    max: number
    moved: boolean
  } | null>(null)

  const timeline = world.getTimeline()
  const shots = world.getShots()
  const nodes = world.listNodes()
  const edges = world.listEdges()
  const assets = world.listAssets()
  const evaluation = world.getLatestEvaluation()
  const contributions = world.listContributions()
  const tokens = resolveThemeTokens(appearance)

  const notify = useCallback((message: string) => {
    setToastMessage(message)
    setToastVisible(true)
    setLiveStatus(message)
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastVisible(false)
      toastTimerRef.current = null
    }, 3200)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  // Track live OS/browser reduced-motion preference changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => {
      setAppearance((prev) => ({ ...prev, reducedMotion: event.matches }))
      if (event.matches && world.getTimeline().playing) {
        world.setPlaying(false)
      }
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [world])

  const inferredStageTone = useMemo<'dark' | 'light'>(() => {
    const lin01 = (c01: number) => {
      const c = Math.min(1, Math.max(0, c01))
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }
    const evalBg =
      evaluation?.renderScene?.backgroundColor ??
      evaluation?.composite?.scene?.backgroundColor
    if (
      Array.isArray(evalBg) &&
      evalBg.length >= 3 &&
      typeof evalBg[0] === 'number' &&
      typeof evalBg[1] === 'number' &&
      typeof evalBg[2] === 'number'
    ) {
      const scale =
        Math.max(evalBg[0], evalBg[1], evalBg[2]) > 1.01 ? 1 / 255 : 1
      const lum =
        0.2126 * lin01(evalBg[0] * scale) +
        0.7152 * lin01(evalBg[1] * scale) +
        0.0722 * lin01(evalBg[2] * scale)
      return lum < 0.36 ? 'dark' : 'light'
    }
    const lineSceneNode = nodes.find((n) => n.opType === 'render.lineScene')
    const rawBg = lineSceneNode?.params?.backgroundColor
    if (Array.isArray(rawBg) && rawBg.length >= 3) {
      const r = Number(rawBg[0])
      const g = Number(rawBg[1])
      const b = Number(rawBg[2])
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        const scale = Math.max(r, g, b) > 1.01 ? 1 / 255 : 1
        const lum =
          0.2126 * lin01(r * scale) +
          0.7152 * lin01(g * scale) +
          0.0722 * lin01(b * scale)
        return lum < 0.36 ? 'dark' : 'light'
      }
    }
    if (typeof rawBg === 'string' && rawBg.trim().length > 0) {
      const str = rawBg.trim()
      const hex = str.startsWith('#') ? str.slice(1) : undefined
      let rgb255: [number, number, number] | undefined
      if (hex && (hex.length === 6 || hex.length === 8)) {
        const r = Number.parseInt(hex.slice(0, 2), 16)
        const g = Number.parseInt(hex.slice(2, 4), 16)
        const b = Number.parseInt(hex.slice(4, 6), 16)
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          rgb255 = [r, g, b]
        }
      } else if (hex && (hex.length === 3 || hex.length === 4)) {
        const r = Number.parseInt(hex[0]!, 16) * 17
        const g = Number.parseInt(hex[1]!, 16) * 17
        const b = Number.parseInt(hex[2]!, 16) * 17
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
          rgb255 = [r, g, b]
        }
      } else {
        const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(str)
        if (m) {
          rgb255 = [Number(m[1]), Number(m[2]), Number(m[3])]
        }
      }
      if (rgb255) {
        const lum =
          0.2126 * lin01(rgb255[0] / 255) +
          0.7152 * lin01(rgb255[1] / 255) +
          0.0722 * lin01(rgb255[2] / 255)
        return lum < 0.36 ? 'dark' : 'light'
      }
    }
    return appearance.theme === 'pearl' ? 'light' : 'dark'
  }, [
    evaluation?.renderScene?.backgroundColor,
    evaluation?.composite?.scene?.backgroundColor,
    nodes,
    appearance.theme,
  ])

  // Announce real stage tone & active presentation mode to mounted Theorem shell
  useEffect(() => {
    const degradedReason =
      deviceLossStatus.reason ?? lastRenderReceiptRef.current?.degradedReason
    void getTheoremBridge()?.stage?.({
      tone: inferredStageTone,
      presentationMode,
      title: world.title,
      ...(degradedReason ? { degradedReason } : {}),
    })
  }, [inferredStageTone, presentationMode, world.title, deviceLossStatus.reason])

  // Hydrate & coordinate durable persistence via `window.theorem.state('procedural-world')`
  // with monotonic write sequencing, conflict fencing, unmount-before-debounce flush,
  // and fresh presented-frame selection rebinding.
  const [stateReady, setStateReady] = useState(false)

  const readPersistedUiState = useCallback(() => {
    const tl = world.getTimeline()
    const currentPick = pickedEntityRef.current
    return {
      presentationMode: presentationModeRef.current,
      selection: currentPick
        ? {
            id: currentPick.id,
            label: currentPick.label,
            selectedHandleId: selectedHandleIdRef.current,
          }
        : null,
      timelinePlaying: tl.playing,
      timelineTimeSec: tl.currentTime,
    }
  }, [world])

  const refreshSelectionOnFreshFrame = useCallback(
    (targetId: string, fallbackLabel: string) => {
      const renderer = rendererRef.current
      let freshReceipt: ProceduralRenderReceipt | null = lastRenderReceiptRef.current
      if (renderer) {
        const latest = world.getLatestEvaluation()
        freshReceipt = renderer.render(
          latest.composite,
          (id) => world.getAsset(id)?.dataUrl,
        )
        lastRenderReceiptRef.current = freshReceipt
        onRenderReceiptRef.current?.(freshReceipt)
      }
      const bound = buildFreshSelectionBinding(
        world,
        targetId,
        fallbackLabel,
        freshReceipt?.sourceFrameToken
          ? {
              sourceFrameToken: freshReceipt.sourceFrameToken,
              sceneRevision: freshReceipt.sceneRevision ?? world.revision,
            }
          : null,
      )
      if (!bound) return
      const refreshed: PickedStageEntity = {
        id: bound.id,
        label: bound.label,
        ...(bound.value !== undefined ? { value: bound.value } : {}),
        ...(bound.unit !== undefined ? { unit: bound.unit } : {}),
        ...(bound.provenance !== undefined ? { provenance: bound.provenance } : {}),
        ...(bound.uncertainty !== undefined ? { uncertainty: bound.uncertainty } : {}),
        sourceFrameToken: bound.sourceFrameToken,
        sceneRevision: bound.sceneRevision,
        ...(bound.metadata ? { metadata: bound.metadata } : {}),
      }
      setPickedEntity(refreshed)
      pickedEntityRef.current = refreshed
      void getTheoremBridge()?.select?.({
        label: refreshed.label,
        ids: [refreshed.id],
        state: {
          entityId: refreshed.id,
          entityLabel: refreshed.label,
          ...(refreshed.value !== undefined ? { value: refreshed.value } : {}),
          ...(refreshed.unit ? { unit: refreshed.unit } : {}),
          ...(refreshed.provenance ? { provenance: refreshed.provenance } : {}),
          ...(refreshed.uncertainty !== undefined ? { uncertainty: refreshed.uncertainty } : {}),
          sourceFrameToken: refreshed.sourceFrameToken,
          sceneRevision: refreshed.sceneRevision,
          presentationMode: presentationModeRef.current,
          worldId: world.worldId,
          instanceId: world.instanceId,
          revision: world.revision,
        },
      })
    },
    [world],
  )

  useEffect(() => {
    const coord = new ProceduralStatePersistenceCoordinator(
      world,
      null,
      readPersistedUiState,
      {
        debounceMs: 150,
        onStatusChange: (status) => {
          setPersistenceStatus(status)
        },
        onDurableCommit: () => {
          const currentPick = pickedEntityRef.current
          if (currentPick) {
            refreshSelectionOnFreshFrame(currentPick.id, currentPick.label)
          }
        },
      },
    )
    persistenceCoordinatorRef.current = coord

    const openState = getTheoremBridge()?.state
    if (!openState) {
      coord.hydrate()
      stateHydratedRef.current = true
      setStateReady(true)
      return () => {
        void coord.dispose()
        if (persistenceCoordinatorRef.current === coord) {
          persistenceCoordinatorRef.current = null
        }
      }
    }

    let alive = true
    void Promise.resolve(openState('procedural-world'))
      .then((collection) => {
        if (!alive) return
        if (collection && typeof collection === 'object') {
          coord.setStore(collection)
          const hydrated = coord.hydrate()
          if (hydrated.adopted) {
            setVersion((v) => v + 1)
          }
          if (
            hydrated.presentationMode === 'shaded' ||
            hydrated.presentationMode === 'raster-ascii' ||
            hydrated.presentationMode === 'semantic-glyphs'
          ) {
            setPresentationMode(hydrated.presentationMode)
            presentationModeRef.current = hydrated.presentationMode
          }
          if (hydrated.timeline) {
            setTimeInput(hydrated.timeline.currentTime.toFixed(1))
          }
          if (hydrated.selection) {
            pendingRestoredSelectionRef.current = hydrated.selection
            setSelectedSubject(true)
            setSelectedHandleId(hydrated.selection.selectedHandleId ?? null)
            // If renderer already painted a frame, re-bind immediately against that fresh token
            if (lastRenderReceiptRef.current?.sourceFrameToken) {
              const target = pendingRestoredSelectionRef.current
              pendingRestoredSelectionRef.current = null
              refreshSelectionOnFreshFrame(target.id, target.label)
            }
          }
        }
      })
      .catch((err) => {
        console.warn('[procedural] state hydrate failed', err)
      })
      .finally(() => {
        if (!alive) return
        stateHydratedRef.current = true
        setStateReady(true)
      })
    return () => {
      alive = false
      void coord.dispose()
      if (persistenceCoordinatorRef.current === coord) {
        persistenceCoordinatorRef.current = null
      }
    }
  }, [world, readPersistedUiState, refreshSelectionOnFreshFrame])

  const persistKey = computeProceduralPersistKey(world, {
    presentationMode,
    selection: pickedEntity
      ? { id: pickedEntity.id, label: pickedEntity.label, selectedHandleId }
      : null,
    timelinePlaying: timeline.playing,
    timelineTimeSec: timeline.currentTime,
  })
  useEffect(() => {
    if (!stateReady || !stateHydratedRef.current) return
    persistenceCoordinatorRef.current?.schedulePersist()
  }, [stateReady, persistKey])

  // Subscribe to Theorem's real presentation/exclusion bridge (`BlockFrame` -> `followPresentation`)
  useEffect(() => {
    const bridge = getTheoremBridge()
    if (!bridge?.presentation?.onChange) return
    const current = bridge.presentation.now?.()
    if (current?.exclusions) setHostExclusions(current.exclusions)
    return bridge.presentation.onChange((p) => {
      setHostExclusions(p.exclusions ?? [])
    })
  }, [])

  // Compute measured composer/viewport layout (zero hardcoded offsets when host exclusions exist)
  const layoutMetrics = useMemo(() => {
    const effectiveExclusions: ReadonlyArray<ExclusionBox> =
      hostExclusions.length > 0
        ? hostExclusions
        : composerClearancePx !== undefined
          ? [
              {
                x: Math.round(viewport.width * 0.15),
                y: Math.max(120, viewport.height - composerClearancePx),
                width: Math.round(viewport.width * 0.7),
                height: composerClearancePx,
              },
            ]
          : []
    return computeStageLayout({
      width: viewport.width,
      height: viewport.height,
      visualViewportTop: viewport.vvTop,
      visualViewportHeight: viewport.vvHeight,
      exclusions: effectiveExclusions,
      dockHeight,
      layout: layoutComp,
    })
  }, [hostExclusions, composerClearancePx, viewport, dockHeight, layoutComp])

  const placement = useMemo(
    () => resolveContributionPlacement(contributions, { compact: layoutMetrics.compact }),
    [contributions, layoutMetrics.compact],
  )

  // Register views on the single canonical world (unmount never disposes world: AIC-09)
  useEffect(() => {
    const unmountStage = world.mountView('stage-3d')
    return () => unmountStage()
  }, [world])

  useEffect(() => {
    if (activePanel !== 'construction') return
    const unmount = world.mountView('operator-graph')
    return () => unmount()
  }, [world, activePanel])

  useEffect(() => {
    if (activePanel !== 'inspector') return
    const unmount = world.mountView('data-inspector')
    return () => unmount()
  }, [world, activePanel])

  // Subscribe to canonical world mutations
  useEffect(() => {
    return world.subscribe(() => {
      setVersion((v) => v + 1)
      setTimeInput(world.getTimeline().currentTime.toFixed(1))
    })
  }, [world])

  // Initialize hardware WebGL2 renderer & observe container + visualViewport + dock height
  const lastRenderReceiptRef = useRef<ProceduralRenderReceipt | null>(null)
  const announcedReadyRef = useRef(false)
  const assetsSettledRef = useRef(false)

  const maybeAnnounceSceneReady = useCallback(
    (receipt: ProceduralRenderReceipt | null, stateRestored = true) => {
      if (announcedReadyRef.current) return
      if (!receipt || !receipt.shadersReady || !receipt.subjectRendered) return
      if (!assetsSettledRef.current) return
      const bridge = getTheoremBridge()
      if (!bridge?.readyForInteraction) return
      announcedReadyRef.current = true
      const latestEval = world.getLatestEvaluation()
      void bridge
        .readyForInteraction({
          kind: 'procedural',
          hydrated: true,
          stateRestored,
          subjectRendered: true,
          firstSubjectRendered: true,
          shadersReady: receipt.shadersReady,
          assetsReady: true,
          drawnPrimitives: receipt.drawnPrimitives,
          interactionReady: true,
          stateSchemaVersion: 'theorem.procedural-handoff/1',
          constructionRevision: world.revision,
          packageDigest: latestEval.stateDigest,
        })
        .catch(() => {})
    },
    [world],
  )

  // Declare explicit 3D/procedural readiness policy immediately on mount so the
  // host's 180ms layout-resize fallback never promotes an unrendered WebGL2 scene.
  useEffect(() => {
    announcedReadyRef.current = false
    const bridge = getTheoremBridge()
    void bridge?.requireExplicitReadiness?.({
      explicitOnly: true,
      kind: 'procedural',
      requireSceneEvidence: true,
    })
  }, [world])

  // Register live simulation/procedural handoff exporter + adopter so standby
  // replacements adopt the live graph, timeline, camera, and human edits.
  useEffect(() => {
    const handoff = getTheoremBridge()?.handoff
    if (!handoff) return
    const unregExport = handoff.registerExporter?.(() => {
      const latestEval = world.getLatestEvaluation()
      return {
        schema: 'theorem.procedural-handoff/1',
        required: true,
        revision: world.revision,
        stateDigest: latestEval.stateDigest,
        payload: {
          package: world.exportPackage(),
          deltaSeqWatermark: world.currentDeltaSeq,
        },
      }
    })
    const unregDeltaExport = handoff.registerDeltaExporter?.((sinceSeq) =>
      world.exportDeltasSince(sinceSeq) as unknown as Array<Record<string, unknown>>,
    )
    const unregDeltaApply = handoff.registerDeltaApplier?.((deltas) => {
      const res = world.applyHandoffDeltas(
        deltas as unknown as ReadonlyArray<import('./types').ProceduralMutationDelta>,
      )
      const renderer = rendererRef.current
      if (renderer) {
        const latest = world.getLatestEvaluation()
        lastRenderReceiptRef.current = renderer.render(
          latest.composite,
          (id) => world.getAsset(id)?.dataUrl,
        )
      }
      return res
    })
    const unregAdopt = handoff.registerAdopter?.((snapshot) => {
      const outcome = world.adoptHandoff(snapshot)
      if (!outcome.ok) return outcome
      const renderer = rendererRef.current
      if (renderer) {
        const latest = world.getLatestEvaluation()
        const receipt = renderer.render(
          latest.composite,
          (id) => world.getAsset(id)?.dataUrl,
        )
        lastRenderReceiptRef.current = receipt
        if (!receipt.shadersReady || !receipt.subjectRendered) {
          return {
            ok: false,
            reason:
              'Adopted procedural state failed to render a visible WebGL2 subject frame.',
          }
        }
      }
      return {
        ok: true,
        adoptedSchema: outcome.adoptedSchema,
        revision: outcome.revision,
        stateDigest: outcome.stateDigest,
        summary: outcome.summary,
      }
    })
    return () => {
      unregExport?.()
      unregAdopt?.()
      unregDeltaExport?.()
      unregDeltaApply?.()
    }
  }, [world])

  // Register live construction bridge so an agent can inspect, edit params, and
  // prepare/activate dual-fenced extensions on the running world via `app.control`.
  useEffect(() => {
    const reg = getTheoremBridge()?.construction?.register
    if (!reg) return
    return reg((request) => {
      const rerenderNow = () => {
        const renderer = rendererRef.current
        if (!renderer) return lastRenderReceiptRef.current
        const latest = world.getLatestEvaluation()
        const receipt = renderer.render(
          latest.composite,
          (id) => world.getAsset(id)?.dataUrl,
        )
        lastRenderReceiptRef.current = receipt
        return receipt
      }
      switch (request.action) {
        case 'inspect': {
          const latest = world.getLatestEvaluation()
          return {
            ok: true,
            status: 'ok',
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: world.revision,
            activeBindingRevision: world.activeBindingRevision,
            stateDigest: latest.stateDigest,
            data: {
              title: world.title,
              timeline: world.getTimeline(),
              nodes: world.listNodes().map((n) => ({
                id: n.id,
                opType: n.opType,
                family: n.family,
                label: n.label,
                bypass: Boolean(n.bypass),
                params: n.params,
              })),
              edges: world.listEdges(),
              authoredOperators: world.listAuthoredOperators().map((op) => ({
                id: op.id,
                opType: op.opType,
                family: op.family,
                label: op.label,
              })),
              reusableComponents: world.listReusableComponents().map((c) => ({
                id: c.id,
                name: c.name,
                version: c.version,
              })),
              contributions: world.listContributions().map((c) => ({
                id: c.id,
                label: c.label,
                kind: c.kind,
              })),
              presentationMode: presentationModeRef.current,
              selection: pickedEntityRef.current
                ? {
                    ...pickedEntityRef.current,
                    selectedHandleId: selectedHandleIdRef.current,
                  }
                : selectedSubjectRef.current
                  ? {
                      id: world.id,
                      label: world.title,
                      selectedHandleId: selectedHandleIdRef.current,
                      sourceFrameToken: lastRenderReceiptRef.current?.sourceFrameToken ?? '',
                    }
                  : null,
              semanticGraph: world.getSemanticGraph(),
              visualEncoding: world.getVisualEncoding(),
              traces: latest.traces.map((tr) => ({
                nodeId: tr.nodeId,
                opType: tr.opType,
                label: tr.label,
                durationMs: Number(tr.durationMs.toFixed(2)),
                cached: Boolean(tr.cached),
                summary: tr.summary,
                error: tr.error,
              })),
              renderer: lastRenderReceiptRef.current,
              rendererTelemetry: rendererRef.current?.getTelemetry() ?? null,
            },
          }
        }
        case 'set_params': {
          if (!request.nodeId || !request.params) {
            return {
              ok: false,
              status: 'invalid',
              reason: 'world.set_params requires nodeId and params.',
            }
          }
          const hasFence =
            request.expectedRevision !== undefined ||
            request.expectedBindingRevision !== undefined ||
            request.operationKey !== undefined ||
            request.writeSet !== undefined
          if (hasFence) {
            const fenced = world.setNodeParamsFenced(request.nodeId, request.params, {
              label: request.label,
              expectedRevision: request.expectedRevision,
              expectedBindingRevision: request.expectedBindingRevision,
              writeSet: request.writeSet,
              operationKey: request.operationKey,
              legacyMode: request.legacyMode,
            })
            if (fenced.status !== 'applied' && fenced.status !== 'already-applied') {
              return {
                ok: false,
                status: fenced.status,
                reason: fenced.reason,
                worldId: world.worldId,
                instanceId: world.instanceId,
                revision: fenced.revision,
                activeBindingRevision: fenced.activeBindingRevision,
              }
            }
            const receipt = rerenderNow()
            const latest = world.getLatestEvaluation()
            return {
              ok: true,
              status: fenced.status,
              worldId: world.worldId,
              instanceId: world.instanceId,
              revision: world.revision,
              activeBindingRevision: world.activeBindingRevision,
              stateDigest: latest.stateDigest,
              data: {
                nodeId: request.nodeId,
                deltaId: fenced.deltaId,
                params: world.getNode(request.nodeId)?.params ?? null,
                renderer: receipt,
              },
            }
          }
          world.setNodeParams(request.nodeId, request.params, request.label)
          const receipt = rerenderNow()
          const latest = world.getLatestEvaluation()
          return {
            ok: true,
            status: 'applied',
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: world.revision,
            activeBindingRevision: world.activeBindingRevision,
            stateDigest: latest.stateDigest,
            data: {
              nodeId: request.nodeId,
              params: world.getNode(request.nodeId)?.params ?? null,
              renderer: receipt,
            },
          }
        }
        case 'cancel_prepared': {
          if (!request.preparedId) {
            return {
              ok: false,
              status: 'invalid',
              reason: 'world.cancel_prepared requires preparedId.',
            }
          }
          const cancelled = world.cancelPreparedExtension(request.preparedId)
          return {
            ok: cancelled.status === 'cancelled',
            status: cancelled.status,
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: world.revision,
            activeBindingRevision: world.activeBindingRevision,
          }
        }
        case 'prepare': {
          if (!request.plan) {
            return {
              ok: false,
              status: 'invalid',
              reason: 'world.prepare requires a plan object.',
            }
          }
          const handle = world.prepareExtension(
            request.plan as unknown as ExtensionEditPlan,
          )
          return {
            ok: true,
            status: 'prepared',
            worldId: world.worldId,
            instanceId: world.instanceId,
            preparedId: handle.preparedId,
            revision: handle.expectedConstructionRevision,
            activeBindingRevision: handle.expectedActiveBindingRevision,
          }
        }
        case 'activate': {
          if (!request.preparedId) {
            return {
              ok: false,
              status: 'invalid',
              reason: 'world.activate requires preparedId.',
            }
          }
          const outcome = world.activateExtension(request.preparedId, request.operationKey)
          if (outcome.status !== 'applied' && outcome.status !== 'activated' && outcome.status !== 'already-applied') {
            return {
              ok: false,
              status: outcome.status,
              worldId: world.worldId,
              instanceId: world.instanceId,
              revision: outcome.constructionRevision,
              activeBindingRevision: outcome.activeBindingRevision,
              preservedConcurrentEdits: [...outcome.preservedConcurrentEdits],
              reason: outcome.reason,
            }
          }
          const receipt = rerenderNow()
          const latest = world.getLatestEvaluation()
          return {
            ok: true,
            status: outcome.status === 'already-applied' ? 'already-applied' : 'applied',
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: outcome.constructionRevision,
            activeBindingRevision: outcome.activeBindingRevision,
            preservedConcurrentEdits: [...outcome.preservedConcurrentEdits],
            stateDigest: latest.stateDigest,
            data: { renderer: receipt },
          }
        }
        case 'extract_component': {
          if (!request.opType || !request.name) {
            return {
              ok: false,
              status: 'invalid',
              reason: 'world.extract_component requires opType and name.',
            }
          }
          const pkg = world.extractReusableComponent({
            opType: request.opType,
            nodeId: request.nodeId,
            name: request.name,
            description: request.description ?? '',
            version: request.version,
          })
          return {
            ok: true,
            status: 'extracted',
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: world.revision,
            data: { component: pkg },
          }
        }
        case 'install_component': {
          if (!request.component) {
            return {
              ok: false,
              status: 'invalid',
              reason: 'world.install_component requires component.',
            }
          }
          const def = world.installReusableComponent(
            request.component as unknown as ReusableComponentPackage,
          )
          const receipt = rerenderNow()
          const latest = world.getLatestEvaluation()
          return {
            ok: true,
            status: 'installed',
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: world.revision,
            stateDigest: latest.stateDigest,
            data: { opType: def.opType, renderer: receipt },
          }
        }
        default:
          return {
            ok: false,
            status: 'invalid',
            reason: `Unsupported live construction action "${String((request as { action?: unknown }).action)}".`,
          }
      }
    })
  }, [world])

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const renderer = new ProceduralPlayCanvasRenderer(canvas, {
      presentationMode,
      onAsciiReady: () => {
        setVersion((v) => v + 1)
      },
      onDeviceLossChange: (status) => {
        setDeviceLossStatus(status)
        setVersion((v) => v + 1)
      },
    })
    rendererRef.current = renderer
    setRenderEngine(renderer.getEngine())

    const assetsToLoad = world.listAssets().filter((a) => Boolean(a.dataUrl))
    assetsSettledRef.current = assetsToLoad.length === 0

    const syncSize = () => {
      const rect = container.getBoundingClientRect()
      const w = Math.max(280, Math.round(rect.width))
      const h = Math.max(240, Math.round(rect.height))
      const vv = window.visualViewport
      const vvTop = vv ? vv.offsetTop : 0
      const vvHeight = vv ? vv.height : h
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      renderer.resize(w, h, dpr)
      setViewport((prev) =>
        prev.width === w &&
        prev.height === h &&
        prev.vvTop === vvTop &&
        prev.vvHeight === vvHeight
          ? prev
          : { width: w, height: h, vvTop, vvHeight },
      )
      const receipt = renderer.render(
        world.getLatestEvaluation().composite,
        (id) => world.getAsset(id)?.dataUrl,
      )
      lastRenderReceiptRef.current = receipt
      onRenderReceiptRef.current?.(receipt)
      maybeAnnounceSceneReady(receipt, true)
    }

    syncSize()
    const ro = new ResizeObserver(syncSize)
    ro.observe(container)
    window.addEventListener('resize', syncSize)
    window.visualViewport?.addEventListener('resize', syncSize)
    window.visualViewport?.addEventListener('scroll', syncSize)

    if (assetsToLoad.length > 0) {
      let alive = true
      void Promise.allSettled(
        assetsToLoad.map((asset) => renderer.preloadAsset(asset.id, asset.dataUrl!)),
      ).then(() => {
        if (!alive) return
        assetsSettledRef.current = true
        const receipt = renderer.render(
          world.getLatestEvaluation().composite,
          (id) => world.getAsset(id)?.dataUrl,
        )
        lastRenderReceiptRef.current = receipt
        maybeAnnounceSceneReady(receipt, true)
      })
      return () => {
        alive = false
        ro.disconnect()
        window.removeEventListener('resize', syncSize)
        window.visualViewport?.removeEventListener('resize', syncSize)
        window.visualViewport?.removeEventListener('scroll', syncSize)
        renderer.dispose()
        rendererRef.current = null
      }
    }

    return () => {
      ro.disconnect()
      window.removeEventListener('resize', syncSize)
      window.visualViewport?.removeEventListener('resize', syncSize)
      window.visualViewport?.removeEventListener('scroll', syncSize)
      renderer.dispose()
      rendererRef.current = null
    }
  }, [world, maybeAnnounceSceneReady])

  // Track measured dock height dynamically
  useEffect(() => {
    const dock = dockRef.current
    if (!dock) return
    const syncDock = () => {
      const h = Math.round(dock.getBoundingClientRect().height)
      if (h > 20) setDockHeight((prev) => (prev === h ? prev : h))
    }
    syncDock()
    const ro = new ResizeObserver(syncDock)
    ro.observe(dock)
    return () => ro.disconnect()
  }, [])

  // Re-render PlayCanvas / textmode scene whenever evaluated composite or presentation mode updates
  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    renderer.setPresentationMode(presentationMode)
    const receipt = renderer.render(
      evaluation.composite,
      (id) => world.getAsset(id)?.dataUrl,
    )
    lastRenderReceiptRef.current = receipt
    onRenderReceiptRef.current?.(receipt)
    maybeAnnounceSceneReady(receipt, true)
    // Bind any restored selection from reopen strictly onto the first fresh presented frame
    if (pendingRestoredSelectionRef.current && receipt.sourceFrameToken) {
      const restored = pendingRestoredSelectionRef.current
      pendingRestoredSelectionRef.current = null
      refreshSelectionOnFreshFrame(restored.id, restored.label)
    }
  }, [evaluation, world, viewport, presentationMode, maybeAnnounceSceneReady, refreshSelectionOnFreshFrame])

  // Single shared playback loop (never advances per view; reducedMotion slows/pauses cleanly)
  useEffect(() => {
    if (autoPlay && !appearance.reducedMotion && !world.getTimeline().playing) {
      world.setPlaying(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, world])

  useEffect(() => {
    if (!timeline.playing) return
    let rafId = 0
    let lastTs = performance.now()
    const speedScale = appearance.reducedMotion ? 0.5 : 1.0

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000)) * speedScale
      lastTs = now
      world.advanceClock(dt, true)
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [timeline.playing, appearance.reducedMotion, world])

  const handles = useMemo(
    () => (resolveHandles ? resolveHandles(evaluation, world) : []),
    [resolveHandles, evaluation, world],
  )
  const handlesRef = useRef(handles)
  handlesRef.current = handles

  const activeShot = useMemo(() => {
    if (shots.length === 0) return null
    let best = shots[0]!
    let bestDist = Math.abs(timeline.currentTime - best.time)
    for (const s of shots) {
      const d = Math.abs(timeline.currentTime - s.time)
      if (d < bestDist) {
        best = s
        bestDist = d
      }
    }
    return best
  }, [shots, timeline.currentTime])

  // Open & close floating panels with faithful focus return (AIC-07)
  const openPanel = useCallback((panel: Exclude<ActivePanelId, null>, trigger?: HTMLElement | null) => {
    const resolvedTrigger =
      trigger ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    if (resolvedTrigger && resolvedTrigger !== document.body && !resolvedTrigger.closest('[data-floating-panel]')) {
      focusReturnRef.current = resolvedTrigger
      lastPanelTriggerRectRef.current = resolvedTrigger.getBoundingClientRect()
    } else if (!focusReturnRef.current) {
      focusReturnRef.current = moreBtnRef.current
      lastPanelTriggerRectRef.current = moreBtnRef.current?.getBoundingClientRect() ?? null
    }
    if (panel === 'inspector') {
      setSelectedSubject(true)
    }
    setActivePanel(panel)
    window.requestAnimationFrame(() => {
      const el = panelRef.current
      const first = el?.querySelector<HTMLElement>(
        'input:not([disabled]), button:not([disabled]):not([data-panel-close]), select:not([disabled]), textarea:not([disabled])',
      ) ?? el?.querySelector<HTMLElement>('button:not([disabled])')
      first?.focus({ preventScroll: true })
    })
  }, [])

  const closePanel = useCallback((returnFocus = true) => {
    setActivePanel(null)
    if (returnFocus && focusReturnRef.current && focusReturnRef.current.isConnected) {
      const target = focusReturnRef.current
      window.requestAnimationFrame(() => target.focus({ preventScroll: true }))
    }
    focusReturnRef.current = null
  }, [])

  const resolvePickedSemanticEntity = useCallback(
    (pickedId: string, sourceFrameToken: string, sceneRevision: number): PickedStageEntity => {
      const normalized = pickedId
        .replace(/^solid:/, '')
        .replace(/:edges$/, '')
        .replace(/:curve$/, '')
        .replace(/:pts$/, '')
      const graph = world.getSemanticGraph()
      const matchedNode = graph?.nodes.find(
        (n) =>
          n.id === pickedId ||
          n.id === normalized ||
          normalized.endsWith(`:${n.id}`) ||
          normalized.endsWith(`-${n.id}`) ||
          normalized.includes(n.id),
      )
      if (matchedNode) {
        const { id, label, value, unit, provenance, uncertainty, ...rest } = matchedNode
        return {
          id,
          label: label ?? id,
          value,
          ...(unit !== undefined ? { unit } : {}),
          ...(provenance !== undefined ? { provenance } : {}),
          ...(uncertainty !== undefined ? { uncertainty } : {}),
          sourceFrameToken,
          sceneRevision,
          metadata: Object.keys(rest).length > 0 ? rest : undefined,
        }
      }
      const matchedHandle = handlesRef.current.find(
        (h) => h.id === normalized || normalized.includes(h.id),
      )
      if (matchedHandle) {
        return {
          id: matchedHandle.id,
          label: matchedHandle.label,
          value: matchedHandle.value,
          ...(matchedHandle.unit ? { unit: matchedHandle.unit } : {}),
          sourceFrameToken,
          sceneRevision,
        }
      }
      return {
        id: normalized,
        label: normalized,
        sourceFrameToken,
        sceneRevision,
      }
    },
    [world],
  )

  const selectEntity = useCallback(
    (entity: PickedStageEntity, openInspector = false, trigger?: HTMLElement | null) => {
      setSelectedSubject(true)
      setPickedEntity(entity)
      pickedEntityRef.current = entity
      const bridge = getTheoremBridge()
      void bridge?.select?.({
        label: entity.label,
        ids: [entity.id],
        state: {
          entityId: entity.id,
          label: entity.label,
          ...(entity.value !== undefined ? { value: entity.value } : {}),
          ...(entity.unit !== undefined ? { unit: entity.unit } : {}),
          ...(entity.provenance !== undefined ? { provenance: entity.provenance } : {}),
          ...(entity.uncertainty !== undefined ? { uncertainty: entity.uncertainty } : {}),
          sourceFrameToken: entity.sourceFrameToken,
          sceneRevision: entity.sceneRevision,
          presentationMode,
          worldId: world.worldId,
          instanceId: world.instanceId,
          revision: world.revision,
          time: Number(world.getTimeline().currentTime.toFixed(2)),
          ...(entity.metadata ? { metadata: entity.metadata } : {}),
        },
      })
      setLiveStatus(
        `Selected ${entity.label}${entity.value !== undefined ? `: ${entity.value}${entity.unit ? ` ${entity.unit}` : ''}` : ''}.`,
      )
      if (openInspector) {
        setInspectorTab('subject')
        openPanel('inspector', trigger)
      }
    },
    [world, openPanel, presentationMode],
  )

  const selectSubject = useCallback(
    (openInspector = false, trigger?: HTMLElement | null) => {
      setSelectedSubject(true)
      const token = lastRenderReceiptRef.current?.sourceFrameToken ?? ''
      const graph = world.getSemanticGraph()
      const firstNode = graph?.nodes[0]
      const entity: PickedStageEntity = firstNode
        ? {
            id: firstNode.id,
            label: firstNode.label ?? firstNode.id,
            value: firstNode.value,
            ...(firstNode.unit ? { unit: firstNode.unit } : {}),
            ...(firstNode.provenance ? { provenance: firstNode.provenance } : {}),
            ...(firstNode.uncertainty !== undefined ? { uncertainty: firstNode.uncertainty } : {}),
            sourceFrameToken: token,
            sceneRevision: world.revision,
          }
        : {
            id: world.id,
            label: world.title,
            sourceFrameToken: token,
            sceneRevision: world.revision,
          }
      setPickedEntity(entity)
      pickedEntityRef.current = entity
      const bridge = getTheoremBridge()
      void bridge?.select?.({
        label: entity.label,
        ids: [entity.id, ...handlesRef.current.map((h) => h.id)],
        state: {
          entityId: entity.id,
          label: entity.label,
          ...(entity.value !== undefined ? { value: entity.value } : {}),
          ...(entity.unit !== undefined ? { unit: entity.unit } : {}),
          ...(entity.provenance !== undefined ? { provenance: entity.provenance } : {}),
          ...(entity.uncertainty !== undefined ? { uncertainty: entity.uncertainty } : {}),
          sourceFrameToken: token,
          presentationMode,
          worldId: world.worldId,
          instanceId: world.instanceId,
          revision: world.revision,
          time: Number(world.getTimeline().currentTime.toFixed(2)),
        },
      })
      if (openInspector) {
        setInspectorTab('subject')
        openPanel('inspector', trigger)
      }
    },
    [world, openPanel, presentationMode],
  )

  const clearSelection = useCallback(() => {
    setSelectedSubject(false)
    setPickedEntity(null)
    pickedEntityRef.current = null
    setSelectedHandleId(null)
    if (activePanel === 'inspector') {
      setActivePanel(null)
    }
    void getTheoremBridge()?.select?.(null)
  }, [activePanel])

  const fitCameraToScene = useCallback(() => {
    const camNode = world.listNodes().find((n) => n.opType === 'camera.orbit')
    const geom = world.getLatestEvaluation().renderScene?.geometry
    if (!camNode || !geom) return false
    const bounds = computeGeometryBounds(geom)
    if (bounds.empty) return false
    const aspect = viewport.width / Math.max(1, viewport.height)
    const pose = computeFittedCameraOrbit(bounds, {
      aspectRatio: aspect,
      fovDeg: typeof camNode.params.fovDeg === 'number' ? camNode.params.fovDeg : 44,
      azimuthDeg:
        typeof camNode.params.startAngleDeg === 'number' ? camNode.params.startAngleDeg : 42,
    })
    world.setNodeParams(
      camNode.id,
      {
        target: pose.target,
        radius: pose.radius,
        elevation: pose.elevation,
        ...(Array.isArray(camNode.params.offset) ? { offset: [0, 0, 0] } : {}),
      },
      'Fit camera to scene bounds',
    )
    return true
  }, [world, viewport.width, viewport.height])

  const handleResetView = useCallback(() => {
    if (onResetView) {
      onResetView(world)
    } else if (!fitCameraToScene()) {
      // Domain-independent default view reset: reset camera offset if a camera rig exposes `offset`
      const camNode = world.listNodes().find((n) => n.family === 'CAMERA' && Array.isArray(n.params.offset))
      if (camNode) {
        const cur = camNode.params.offset as [number, number, number]
        if (cur[0] !== 0 || cur[1] !== 0 || cur[2] !== 0) {
          world.setNodeParams(camNode.id, { offset: [0, 0, 0] }, 'Reset camera offset')
        }
      }
    }
    setSelectedSubject(false)
    setPickedEntity(null)
    pickedEntityRef.current = null
    setSelectedHandleId(null)
    closePanel(true)
    notify('View fitted. Your construction and playback time are preserved.')
  }, [onResetView, fitCameraToScene, world, closePanel, notify])

  // Register shared controls on Theorem's existing `window.theorem.controls` bridge (AIC-03, AIC-06, AIC-09)
  const contributionIdsKey = contributions.map((c) => `${c.id}:${c.label}:${c.kind}`).join('|')
  const handleIdsKey = handles.map((h) => `${h.id}:${h.label}:${h.min}:${h.max}:${h.step}`).join('|')
  const shotIdsKey = shots.map((s) => s.id).join('|')

  useEffect(() => {
    const reg = getTheoremBridge()?.controls?.register
    if (!reg) return
    const unsubs: Array<() => void> = []

    unsubs.push(
      reg({
        name: 'transport.playing',
        label: timeline.continuous ? 'Run animation' : 'Play animation',
        kind: 'boolean',
        read: () => world.getTimeline().playing,
        set: (val) => world.setPlaying(Boolean(val)),
      }),
    )

    if (!timeline.continuous && timeline.duration > 0) {
      unsubs.push(
        reg({
          name: 'transport.time',
          label: 'Playback time',
          kind: 'number',
          min: 0,
          max: timeline.duration,
          step: 0.1,
          read: () => Number(world.getTimeline().currentTime.toFixed(2)),
          set: (val) => {
            world.setPlaying(false)
            world.seek(Number(val))
          },
        }),
      )
    }

    if (shots.length > 0) {
      unsubs.push(
        reg({
          name: 'view.shot',
          label: 'View / Shot',
          kind: 'choice',
          options: shots.map((s) => s.id),
          read: () => {
            const cur = world.getTimeline().currentTime
            let best = shots[0]!
            let bestD = Math.abs(cur - best.time)
            for (const s of shots) {
              const d = Math.abs(cur - s.time)
              if (d < bestD) {
                best = s
                bestD = d
              }
            }
            return best.id
          },
          set: (val) => {
            const match = shots.find((s) => s.id === String(val) || s.label === String(val))
            if (match) {
              world.setPlaying(false)
              world.seek(match.time)
            }
          },
        }),
      )
    }

    unsubs.push(
      reg({
        name: 'view.presentation',
        label: 'Presentation mode',
        kind: 'choice',
        options: ['shaded', 'raster-ascii', 'semantic-glyphs'],
        read: () => presentationMode,
        set: (val) => {
          const next = String(val)
          if (next === 'shaded' || next === 'raster-ascii' || next === 'semantic-glyphs') {
            setPresentationMode(next)
          }
        },
      }),
    )

    unsubs.push(
      reg({
        name: 'history.undo',
        label: 'Undo change',
        kind: 'action',
        disabled: () => !world.canUndo,
        invoke: () => {
          world.undo()
        },
      }),
    )

    for (const h of handlesRef.current) {
      const handleId = h.id
      unsubs.push(
        reg({
          name: `subject.${handleId}`,
          label: h.label,
          kind: 'number',
          min: h.min,
          max: h.max,
          step: h.step,
          read: () => handlesRef.current.find((item) => item.id === handleId)?.value,
          set: (val) => {
            const currentHandle = handlesRef.current.find((item) => item.id === handleId)
            if (currentHandle && typeof val === 'number' && Number.isFinite(val)) {
              currentHandle.onChange(val)
            }
          },
        }),
      )
    }

    for (const c of world.listContributions()) {
      const cid = c.id
      const bridgeKind: TheoremBridgeControlSpec['kind'] =
        c.kind === 'custom' ? 'action' : c.kind
      unsubs.push(
        reg({
          name: `contribution.${cid}`,
          label: c.label,
          kind: bridgeKind,
          ...(c.schema?.min !== undefined ? { min: c.schema.min } : {}),
          ...(c.schema?.max !== undefined ? { max: c.schema.max } : {}),
          ...(c.schema?.step !== undefined ? { step: c.schema.step } : {}),
          ...(c.schema?.options ? { options: c.schema.options.map((o) => o.value) } : {}),
          ...(c.read ? { read: () => world.getContribution(cid)?.read?.() } : {}),
          disabled: () => {
            const latest = world.getContribution(cid)
            return latest?.available ? !latest.available() : false
          },
          ...(bridgeKind === 'action'
            ? {
                invoke: () => {
                  void world.dispatchContribution(cid, undefined, {
                    expectedInstanceId: world.instanceId,
                    source: 'agent',
                    notify,
                  })
                },
              }
            : {
                set: (val) => {
                  void world.dispatchContribution(cid, val, {
                    expectedInstanceId: world.instanceId,
                    source: 'agent',
                    notify,
                  })
                },
              }),
        }),
      )
    }

    return () => {
      for (const fn of unsubs) fn()
    }
  }, [world, timeline.continuous, timeline.duration, shotIdsKey, handleIdsKey, contributionIdsKey, notify, presentationMode])

  // Keyboard hygiene: Escape closes active panel & restores focus; Space/Arrows never hijack inputs (AIC-07)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null
      if (e.key === 'Escape') {
        if (e.isComposing) return
        if (activePanel !== null) {
          e.preventDefault()
          e.stopPropagation()
          closePanel(true)
        } else if (selectedSubject) {
          e.preventDefault()
          e.stopPropagation()
          clearSelection()
          canvasRef.current?.focus({ preventScroll: true })
        }
        return
      }
      // Never intercept typing or editing inside any input, textarea, select, or contenteditable
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
        return
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (world.canUndo) {
          e.preventDefault()
          world.undo()
          notify('Undid last construction edit.')
        }
        return
      }
      if (
        e.code === 'Space' &&
        (target === canvasRef.current || target === containerRef.current || target === document.body)
      ) {
        e.preventDefault()
        const next = !world.getTimeline().playing
        world.setPlaying(next)
        notify(next ? 'Playback started.' : 'Playback paused.')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activePanel, selectedSubject, world, closePanel, clearSelection, notify])

  // Expose live deterministic inspection & AIC verification handle (preserving Proof 1/2/3 compatibility)
  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    win.__THEOREM_PROCEDURAL_APP__ = {
      world,
      instanceId: world.instanceId,
      getRenderer: () => rendererRef.current,
      getEvaluation: () => world.getLatestEvaluation(),
      getAppearance: () => ({ ...appearance }),
      setAppearance: (patch: Partial<ArtifactAppearanceState>) => {
        setAppearance((prev) => {
          const next = { ...prev, ...patch }
          if (patch.reducedMotion === true) {
            world.setPlaying(false)
          }
          return next
        })
      },
      getLayout: () => ({ ...layoutComp }),
      setLayout: (patch: Partial<ArtifactLayoutComposition>) => {
        setLayoutComp((prev) => ({ ...prev, ...patch }))
      },
      resetLayout: () => {
        setLayoutComp({ ...DEFAULT_LAYOUT_COMPOSITION })
      },
      getMeasuredMetrics: () => ({
        viewport,
        hostExclusions,
        layoutMetrics,
        dockHeight,
      }),
      getPlacementReport: () =>
        resolveContributionPlacement(world.listContributions(), { compact: layoutMetrics.compact }),
      getActivePanel: () => activePanel,
      getSelectedSubject: () => selectedSubject,
      getPersistenceStatus: () => persistenceCoordinatorRef.current?.getStatus() ?? persistenceStatus,
      retryPersist: () => persistenceCoordinatorRef.current?.retryPersist() ?? Promise.resolve({ status: 'noop' }),
      flushPersist: () => persistenceCoordinatorRef.current?.flushNow() ?? Promise.resolve({ status: 'noop' }),
      fitView: () => fitCameraToScene(),
      selectSubject: (openInspector = false) => selectSubject(openInspector),
      clearSelection: () => clearSelection(),
      openPanel: (panel: Exclude<ActivePanelId, null>) => openPanel(panel),
      closePanel: () => closePanel(true),
      seekAndRender: async (t: number) => {
        const renderer = rendererRef.current
        if (renderer) {
          for (const asset of world.listAssets()) {
            if (asset.dataUrl) await renderer.preloadAsset(asset.id, asset.dataUrl)
          }
        }
        const ev = world.seek(t)
        if (renderer) {
          renderer.render(ev.composite, (id) => world.getAsset(id)?.dataUrl)
        }
        return {
          time: ev.time,
          revision: ev.revision,
          activeBindingRevision: ev.activeBindingRevision,
          stateDigest: ev.stateDigest,
          worldId: ev.worldId,
          runId: ev.runId,
          instanceId: world.instanceId,
          mountedViews: world.mountedViewCount(),
          traces: ev.traces,
          frameDataUrl: renderer ? renderer.capturePngDataUrl() : null,
        }
      },
      setPanels: (opts: { graph?: boolean; inspector?: boolean; selectedNodeId?: string }) => {
        if (typeof opts.selectedNodeId === 'string') setSelectedNodeId(opts.selectedNodeId)
        if (opts.graph === true) {
          setActivePanel('construction')
        } else if (opts.inspector === true) {
          setSelectedSubject(true)
          if (opts.selectedNodeId) setInspectorTab('operator')
          setActivePanel('inspector')
        } else if (opts.graph === false && opts.inspector === false) {
          setActivePanel(null)
        }
      },
    }
    return () => {
      delete win.__THEOREM_PROCEDURAL_APP__
    }
  }, [
    world,
    appearance,
    layoutComp,
    viewport,
    hostExclusions,
    layoutMetrics,
    dockHeight,
    activePanel,
    selectedSubject,
    selectSubject,
    clearSelection,
    openPanel,
    closePanel,
  ])

  // Contextual spatial handles: ONLY projected when the subject is selected/active,
  // and filtered strictly against the live safe region so offscreen/occluded anchors
  // never leave stale detached pills (AIC-01, AIC-05, §7).
  const projectedHandles = useMemo(() => {
    const renderer = rendererRef.current
    if (!selectedSubject || !renderer || handles.length === 0) return []
    const minX = Math.max(28, layoutMetrics.safeLeftX + 24)
    const maxX = Math.max(minX + 40, viewport.width - (layoutMetrics.compact ? 148 : 176))
    const minY = layoutMetrics.safeTopY + 14
    const maxY = Math.max(minY + 40, layoutMetrics.safeBottomY - 14)

    return handles
      .map((h) => ({
        handle: h,
        screen: renderer.projectWorldToScreen(h.worldPoint),
      }))
      .filter(
        (item) =>
          item.screen.visible &&
          item.screen.x >= minX &&
          item.screen.x <= viewport.width - 20 &&
          item.screen.y >= minY &&
          item.screen.y <= maxY,
      )
      .map((item) => ({
        handle: item.handle,
        screen: {
          ...item.screen,
          x: Math.max(minX, Math.min(maxX, item.screen.x)),
          y: Math.max(minY, Math.min(maxY, item.screen.y)),
        },
      }))
  }, [selectedSubject, handles, viewport, layoutMetrics, evaluation])

  const onHandlePointerDown = useCallback(
    (h: StageDirectHandle, e: ReactPointerEvent<HTMLButtonElement>) => {
      e.preventDefault()
      e.stopPropagation()
      e.currentTarget.setPointerCapture(e.pointerId)
      setSelectedHandleId(h.id)
      setDragState({
        handleId: h.id,
        startX: e.clientX,
        startVal: h.value,
        step: h.step,
        min: h.min,
        max: h.max,
        moved: false,
      })
    },
    [],
  )

  const onHandlePointerMove = useCallback(
    (h: StageDirectHandle, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!dragState || dragState.handleId !== h.id) return
      const dx = e.clientX - dragState.startX
      if (Math.abs(dx) > 4 && !dragState.moved) {
        setDragState((prev) => (prev ? { ...prev, moved: true } : null))
      }
      const deltaSteps = Math.round(dx / 18)
      const next = Math.max(
        dragState.min,
        Math.min(dragState.max, Number((dragState.startVal + deltaSteps * dragState.step).toFixed(3))),
      )
      if (next !== h.value) {
        h.onChange(next)
        setLiveStatus(`${h.label} set to ${next}${h.unit ? ` ${h.unit}` : ''}.`)
      }
    },
    [dragState],
  )

  const onHandlePointerUp = useCallback(
    (h: StageDirectHandle, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!dragState || dragState.handleId !== h.id) return
      const wasClick = !dragState.moved
      setDragState(null)
      if (wasClick) {
        setInspectorTab('subject')
        openPanel('inspector', e.currentTarget)
      }
    },
    [dragState, openPanel],
  )

  const onHandleKeyDown = useCallback(
    (h: StageDirectHandle, e: ReactKeyboardEvent<HTMLButtonElement>) => {
      const mult = e.shiftKey ? 2 : 1
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = Math.min(h.max, Number((h.value + h.step * mult).toFixed(3)))
        h.onChange(next)
        setLiveStatus(`${h.label} increased to ${next}${h.unit ? ` ${h.unit}` : ''}.`)
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault()
        const next = Math.max(h.min, Number((h.value - h.step * mult).toFixed(3)))
        h.onChange(next)
        setLiveStatus(`${h.label} decreased to ${next}${h.unit ? ` ${h.unit}` : ''}.`)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        setInspectorTab('subject')
        openPanel('inspector', e.currentTarget)
      }
    },
    [openPanel],
  )

  const selectedTrace: NodeEvaluationTrace | undefined = useMemo(
    () => evaluation.traces.find((tr) => tr.nodeId === selectedNodeId) ?? evaluation.traces[0],
    [evaluation.traces, selectedNodeId],
  )

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === (selectedTrace?.nodeId ?? selectedNodeId)),
    [nodes, selectedTrace, selectedNodeId],
  )

  const authoredSource = useMemo(() => {
    if (!selectedNode) return null
    const authored = world.listAuthoredOperators().find((a) => a.opType === selectedNode.opType)
    if (authored) return authored.source
    if (typeof selectedNode.params.source === 'string') return selectedNode.params.source
    return null
  }, [selectedNode, world])

  const commitTimeInput = () => {
    const parsed = Number.parseFloat(timeInput)
    if (Number.isFinite(parsed)) {
      world.setPlaying(false)
      world.seek(parsed)
      notify(`Seeked to ${Math.max(0, Math.min(timeline.duration, parsed)).toFixed(1)}s.`)
    } else {
      setTimeInput(timeline.currentTime.toFixed(1))
    }
  }

  const invokeContribution = useCallback(
    async (c: ArtifactContributionDescriptor, trigger?: HTMLElement | null) => {
      if (c.presenter?.kind === 'panel' || c.requestedSurface === 'panel') {
        openPanel(`contrib:${c.id}`, trigger)
        return
      }
      const outcome = await world.dispatchContribution(c.id, undefined, {
        expectedInstanceId: world.instanceId,
        source: trigger?.closest('[data-artifact-dock]') ? 'dock' : 'menu',
        notify,
      })
      if (outcome.status === 'refused' || outcome.status === 'error' || outcome.status === 'stale-instance') {
        notify(outcome.reason ?? `${c.label} could not run.`)
      } else if (c.kind === 'action') {
        closePanel(true)
      }
    },
    [world, openPanel, closePanel, notify],
  )

  // Compute responsive floating panel geometry (right-anchored on wide desktop for inspector/construction/custom,
  // anchored above dock/trigger otherwise, centered scrollable sheet above dock/composer on compact phone)
  const panelStyle = useMemo<CSSProperties>(() => {
    const bg = appearance.reducedTransparency ? tokens.solid : tokens.surface
    const base: CSSProperties = {
      position: 'fixed',
      zIndex: 35,
      borderRadius: 20,
      background: bg,
      color: tokens.text,
      border: `1px solid ${tokens.edge}`,
      boxShadow: tokens.shadow,
      backdropFilter: appearance.reducedTransparency ? 'none' : 'blur(24px)',
      WebkitBackdropFilter: appearance.reducedTransparency ? 'none' : 'blur(24px)',
      maxHeight: `${layoutMetrics.panelMaxHeightPx}px`,
      overflowY: 'auto',
      overscrollBehavior: 'contain',
      padding: 12,
      boxSizing: 'border-box',
    }
    const isSidePanel =
      activePanel === 'inspector' ||
      activePanel === 'construction' ||
      (typeof activePanel === 'string' && activePanel.startsWith('contrib:'))

    if (layoutMetrics.wideDesktop && isSidePanel) {
      const top = Math.max(layoutMetrics.safeTopY + 12, Math.round(layoutMetrics.safeTopY + 56))
      return {
        ...base,
        width: activePanel === 'construction' ? 332 : 316,
        right: 20,
        top,
      }
    }

    const panelWidth = layoutMetrics.compact
      ? Math.min(viewport.width - 24, 380)
      : activePanel === 'construction'
        ? 332
        : 308
    if (layoutMetrics.compact) {
      return {
        ...base,
        width: panelWidth,
        left: '50%',
        transform: 'translateX(-50%)',
        bottom:
          layoutComp.dockPosition === 'above-composer'
            ? layoutMetrics.dockBottomPx + dockHeight + 10
            : Math.max(16, viewport.height - layoutMetrics.safeBottomY),
      }
    }

    const tr = lastPanelTriggerRectRef.current
    const minLeft = Math.max(16, layoutMetrics.safeLeftX + 16)
    const left = tr
      ? Math.max(minLeft, Math.min(viewport.width - panelWidth - 16, Math.round(tr.right - panelWidth)))
      : Math.max(minLeft, Math.round(layoutMetrics.stageCenterX - panelWidth / 2))

    if (layoutComp.dockPosition === 'top') {
      return {
        ...base,
        width: panelWidth,
        left,
        top: layoutMetrics.safeTopY + 8,
      }
    }
    return {
      ...base,
      width: panelWidth,
      left,
      bottom: layoutMetrics.dockBottomPx + dockHeight + 10,
    }
  }, [appearance.reducedTransparency, tokens, layoutMetrics, activePanel, viewport, layoutComp, dockHeight])

  const activeCustomContribution =
    typeof activePanel === 'string' && activePanel.startsWith('contrib:')
      ? world.getContribution(activePanel.slice('contrib:'.length))
      : undefined

  const glassStyle: CSSProperties = {
    background: appearance.reducedTransparency ? tokens.solid : tokens.surface,
    border: `1px solid ${tokens.edge}`,
    boxShadow: tokens.shadow,
    backdropFilter: appearance.reducedTransparency ? 'none' : 'blur(24px)',
    WebkitBackdropFilter: appearance.reducedTransparency ? 'none' : 'blur(24px)',
  }

  const isLayoutCustomized =
    layoutComp.dockPosition !== DEFAULT_LAYOUT_COMPOSITION.dockPosition ||
    layoutComp.shotNavigation !== DEFAULT_LAYOUT_COMPOSITION.shotNavigation

  const scopedClass = `thm-ap-${scopeId}`
  const isCompact = layoutMetrics.compact
  const buttonHeight = isCompact ? 44 : 40

  return (
    <div
      ref={containerRef}
      className={scopedClass}
      data-procedural-stage="ready"
      data-render-engine={renderEngine}
      data-presentation-mode={presentationMode}
      data-interaction-profile="0.1"
      data-theme={appearance.theme}
      data-reduced-motion={String(appearance.reducedMotion)}
      data-reduced-transparency={String(appearance.reducedTransparency)}
      data-world-id={world.worldId}
      data-run-id={world.runId}
      data-instance-id={world.instanceId}
      data-revision={world.revision}
      onClick={(e) => {
        if (
          activePanel !== null &&
          !(e.target as Element).closest('[data-floating-panel]') &&
          !(e.target as Element).closest('[data-artifact-dock]') &&
          !(e.target as Element).closest('[data-stage-handle]') &&
          e.target !== canvasRef.current
        ) {
          closePanel(false)
        }
      }}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: '100vh',
        overflow: 'hidden',
        background: 'linear-gradient(180deg, #0d1524 0%, #090e19 56%, #070a12 100%)',
        color: tokens.text,
        colorScheme: tokens.colorScheme,
        fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        userSelect: dragState ? 'none' : 'auto',
      }}
    >
      <style>{`
        .${scopedClass} button, .${scopedClass} input, .${scopedClass} select {
          font: inherit;
          touch-action: manipulation;
        }
        .${scopedClass} button {
          border: 0;
          color: inherit;
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
        }
        .${scopedClass} button:disabled {
          cursor: not-allowed;
          opacity: 0.42;
        }
        .${scopedClass} :focus-visible {
          outline: 2px solid ${tokens.focus} !important;
          outline-offset: 3px !important;
        }
        .${scopedClass} canvas:focus-visible {
          outline: 2px solid ${tokens.focus} !important;
          outline-offset: -8px !important;
        }
        .${scopedClass} .ap-btn:hover:not(:disabled) {
          background: ${tokens.control} !important;
        }
        .${scopedClass} .ap-primary:hover:not(:disabled) {
          filter: brightness(1.06);
        }
        .${scopedClass} .ap-choice:hover {
          background: ${tokens.control};
        }
        @media (prefers-reduced-motion: reduce) {
          .${scopedClass} *, .${scopedClass} *::before, .${scopedClass} *::after {
            transition: none !important;
            scroll-behavior: auto !important;
          }
        }
        .${scopedClass}[data-reduced-motion="true"] * {
          transition: none !important;
        }
        @media (prefers-reduced-transparency: reduce) {
          .${scopedClass} [data-ap-material="glass"] {
            background: ${tokens.solid} !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
          }
        }
      `}</style>

      {/* Surface 1: Full-bleed Hardware WebGL2 + Image Compositor Subject Canvas */}
      <canvas
        ref={canvasRef}
        id={`scene-${scopeId}`}
        tabIndex={0}
        aria-label={`${world.title}. Press Enter or click to select an object or the subject; press Space to play or pause. Open More actions for exact values, construction, and appearance.`}
        onClick={(e) => {
          if (activePanel !== null && activePanel !== 'inspector') {
            closePanel(false)
            return
          }
          const canvas = canvasRef.current
          const renderer = rendererRef.current
          if (canvas && renderer) {
            const rect = canvas.getBoundingClientRect()
            const x = e.clientX - rect.left
            const y = e.clientY - rect.top
            void renderer.pickAt(x, y).then((hit) => {
              if (hit && hit.status === 'hit' && hit.pickedId) {
                const semanticIds = new Set(
                  (world.getSemanticGraph()?.nodes ?? []).map((n) => n.id),
                )
                const resolvedId =
                  hit.candidates?.find((id) => semanticIds.has(id)) ?? hit.pickedId
                const entity = resolvePickedSemanticEntity(
                  resolvedId,
                  hit.binding.sourceFrameToken,
                  hit.binding.sceneRevision,
                )
                selectEntity(entity, false)
                return
              }
              if (!selectedSubject) {
                selectSubject(false)
              } else {
                clearSelection()
              }
            })
            return
          }
          if (!selectedSubject) {
            selectSubject(false)
          } else {
            clearSelection()
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            selectSubject(true, e.currentTarget)
          }
        }}
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
        }}
      />

      {(deviceLossStatus.lost || lastRenderReceiptRef.current?.degradedReason) && (
        <div
          role="alert"
          data-stage-degraded=""
          style={{
            position: 'fixed',
            top: 14,
            right: 16,
            zIndex: 25,
            padding: '6px 12px',
            borderRadius: 10,
            background: 'rgba(24, 18, 12, 0.9)',
            border: '1px solid rgba(251, 191, 36, 0.55)',
            color: '#fef3c7',
            fontSize: 12,
            fontWeight: 500,
            maxWidth: 320,
          }}
        >
          {deviceLossStatus.lost
            ? `Graphics context interrupted (${deviceLossStatus.reason ?? 'recovering'})`
            : `Fallback active: ${lastRenderReceiptRef.current?.degradedReason}`}
        </div>
      )}

      {/* Screen-reader polite status announcements */}
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
        }}
      >
        {liveStatus}
      </div>

      {/* Optional compact semantic legend chip when semantic graph carries explicit units/assumptions */}
      {(() => {
        const semNodes = world.getSemanticGraph()?.nodes ?? []
        const semEdges = world.getSemanticGraph()?.edges ?? []
        const units = Array.from(
          new Set(
            [
              ...semNodes.map((n) => n.unit),
              ...semEdges.map((e) => e.unit),
            ].filter((u): u is string => typeof u === 'string' && u.trim().length > 0),
          ),
        )
        const hasAssumptions = semNodes.some(
          (n) =>
            typeof n.provenance === 'string' &&
            /assumed|illustrative|proxy|model/i.test(n.provenance),
        )
        if (units.length === 0 || activePanel !== null || isCompact) return null
        return (
          <button
            type="button"
            data-semantic-legend=""
            onClick={(e) => {
              setInspectorTab('subject')
              openPanel('inspector', e.currentTarget)
            }}
            style={{
              ...glassStyle,
              position: 'fixed',
              top: `${Math.max(12, layoutMetrics.safeTopY + 10)}px`,
              left: `${Math.max(16, layoutMetrics.safeLeftX + 16)}px`,
              zIndex: 18,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 11px',
              borderRadius: 999,
              color: tokens.text,
              fontSize: 11.5,
              fontWeight: 500,
              letterSpacing: '0.01em',
            }}
          >
            <span style={{ opacity: 0.92 }}>{units.slice(0, 3).join(' · ')}</span>
            {hasAssumptions && (
              <span style={{ opacity: 0.68, fontWeight: 400 }}>· Model assumptions</span>
            )}
          </button>
        )
      })()}

      {/* Honest persistence error / concurrent conflict alert (never hides real save faults) */}
      {(persistenceStatus.conflict || persistenceStatus.lastError) && (
        <div
          role="alert"
          data-persistence-alert=""
          style={{
            position: 'fixed',
            top: `${Math.max(12, layoutMetrics.safeTopY + 10)}px`,
            right: 16,
            zIndex: 36,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 12px',
            borderRadius: 12,
            background: 'rgba(34, 16, 18, 0.94)',
            border: '1px solid rgba(248, 113, 113, 0.55)',
            color: '#fee2e2',
            fontSize: 12,
            maxWidth: 380,
          }}
        >
          <span style={{ flex: 1 }}>
            {persistenceStatus.conflict
              ? 'External edit conflict detected. Reload latest state before overwriting.'
              : `Save failed (${persistenceStatus.lastError}). Draft kept locally.`}
          </span>
          {persistenceStatus.conflict ? (
            <button
              type="button"
              onClick={() => {
                const coord = persistenceCoordinatorRef.current
                if (!coord) return
                coord.supersedeEpoch()
                const hydrated = coord.hydrate()
                if (hydrated.adopted) setVersion((v) => v + 1)
              }}
              style={{
                padding: '4px 9px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.14)',
                color: '#fff',
                fontSize: 11.5,
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              Reload latest
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void persistenceCoordinatorRef.current?.retryPersist()}
              style={{
                padding: '4px 9px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.14)',
                color: '#fff',
                fontSize: 11.5,
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              Retry save
            </button>
          )}
        </div>
      )}

      {/* Quiet passive subject whisper before selection (hidden whenever selection, panel, or alert is active) */}
      {!selectedSubject &&
        pickedEntity === null &&
        activePanel === null &&
        !persistenceStatus.lastError &&
        !persistenceStatus.conflict &&
        handles.length > 0 &&
        layoutComp.dockPosition === 'above-composer' && (
        <p
          data-scene-caption=""
          style={{
            position: 'fixed',
            left: layoutMetrics.safeLeftX > 0 ? `${layoutMetrics.stageCenterX}px` : '50%',
            transform: 'translateX(-50%)',
            bottom: `${layoutMetrics.dockBottomPx + dockHeight + 10}px`,
            margin: 0,
            padding: '3px 11px',
            borderRadius: 999,
            background:
              tokens.colorScheme === 'dark'
                ? 'rgba(14, 12, 20, 0.68)'
                : 'rgba(242, 237, 246, 0.86)',
            color: tokens.muted,
            fontSize: 12,
            lineHeight: 1.35,
            letterSpacing: '0.015em',
            pointerEvents: 'none',
            maxWidth: 'calc(100% - 24px)',
            textAlign: 'center',
            whiteSpace: isCompact ? 'normal' : 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            zIndex: 6,
          }}
        >
          {subjectHint ?? 'Select the subject to adjust or inspect'}
        </p>
      )}

      {/* Surface 1b: Contextual spatial handles — shown ONLY when subject is selected */}
      {projectedHandles.map(({ handle, screen }) => {
        const active = selectedHandleId === handle.id
        return (
          <button
            key={handle.id}
            type="button"
            data-stage-handle={handle.id}
            aria-label={`${handle.label} ${handle.valueLabel}. Drag horizontally or use arrow keys to adjust. Press Enter to open exact-value inspector.`}
            onPointerDown={(e) => onHandlePointerDown(handle, e)}
            onPointerMove={(e) => onHandlePointerMove(handle, e)}
            onPointerUp={(e) => onHandlePointerUp(handle, e)}
            onPointerCancel={() => setDragState(null)}
            onKeyDown={(e) => onHandleKeyDown(handle, e)}
            style={{
              position: 'fixed',
              left: `${screen.x}px`,
              top: `${screen.y}px`,
              transform: 'translate(-17px, -50%)',
              zIndex: 14,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              background: 'transparent',
              padding: 6,
              borderRadius: 14,
              cursor: 'ew-resize',
              touchAction: 'none',
              userSelect: 'none',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                border: `2px solid ${tokens.handleDotBorder}`,
                background: tokens.handleDotBg,
                boxShadow: active
                  ? `0 0 0 5px color-mix(in srgb, ${tokens.accent} 32%, transparent)`
                  : `0 0 0 4px rgba(0, 0, 0, 0.25)`,
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: '50%',
                  background: tokens.handleDotCore,
                }}
              />
            </span>
            <span
              style={{
                fontSize: isCompact ? 11 : 12,
                fontWeight: 500,
                color: tokens.handleText,
                padding: '6px 10px',
                borderRadius: 10,
                background: tokens.handleBg,
                border: `1px solid ${active ? tokens.accent : tokens.handleBorder}`,
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
                boxShadow: '0 4px 16px rgba(0,0,0,0.34)',
              }}
            >
              {handle.label} · {handle.valueLabel}
            </span>
          </button>
        )
      })}

      {/* Explicit user layout override ONLY (AIC-10): never rendered in the shared default! */}
      {layoutComp.shotNavigation === 'top-bar' && shots.length > 0 && (
        <nav
          data-layout-override-top-bar="true"
          data-ap-material="glass"
          aria-label="Custom top shot navigation"
          style={{
            ...glassStyle,
            position: 'fixed',
            top: 14,
            left: layoutMetrics.safeLeftX > 0 ? `${layoutMetrics.stageCenterX}px` : '50%',
            transform: 'translateX(-50%)',
            zIndex: 22,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: 5,
            borderRadius: 16,
            maxWidth: 'calc(100vw - 24px)',
            overflowX: 'auto',
          }}
        >
          {shots.map((shot) => {
            const isCurrent = activeShot?.id === shot.id
            return (
              <button
                key={shot.id}
                type="button"
                data-shot-id={shot.id}
                aria-pressed={isCurrent}
                className="ap-btn"
                onClick={() => {
                  world.setPlaying(false)
                  world.seek(shot.time)
                  notify(`View: ${shortShotLabel(shot.label)}`)
                }}
                style={{
                  height: buttonHeight - 4,
                  padding: '0 12px',
                  borderRadius: 10,
                  background: isCurrent ? tokens.control : 'transparent',
                  color: tokens.text,
                  fontSize: 13,
                  fontWeight: isCurrent ? 600 : 500,
                  whiteSpace: 'nowrap',
                }}
              >
                {shortShotLabel(shot.label)}
              </button>
            )
          })}
        </nav>
      )}

      {/* Surface 2: ONE shared quiet frosted-glass Artifact Dock directly above the measured composer */}
      <nav
        ref={dockRef}
        data-artifact-dock="true"
        data-dock-position={layoutComp.dockPosition}
        data-ap-material="glass"
        aria-label="Artifact controls"
        style={{
          ...glassStyle,
          position: 'fixed',
          left: layoutMetrics.safeLeftX > 0 ? `${layoutMetrics.stageCenterX}px` : '50%',
          transform: 'translateX(-50%)',
          ...(layoutComp.dockPosition === 'top'
            ? { top: layoutComp.shotNavigation === 'top-bar' && shots.length > 0 ? 72 : 14 }
            : { bottom: `${layoutMetrics.dockBottomPx}px` }),
          zIndex: 24,
          display: 'inline-flex',
          alignItems: 'center',
          gap: isCompact ? 2 : 4,
          padding: isCompact ? 5 : 6,
          borderRadius: isCompact ? 16 : 17,
          maxWidth: 'calc(100vw - 20px)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {/* 1. Primary Transport button (restrained theme accent, never scene-recolored) */}
        <button
          type="button"
          data-control="play-pause"
          className="ap-primary"
          aria-label={
            timeline.playing
              ? 'Pause animation'
              : timeline.continuous
                ? 'Run animation'
                : 'Play animation'
          }
          onClick={() => {
            const next = !timeline.playing
            world.setPlaying(next)
            setLiveStatus(next ? 'Playback started.' : 'Playback paused.')
          }}
          style={{
            height: buttonHeight,
            minWidth: isCompact ? 44 : 92,
            width: isCompact ? 44 : 'auto',
            padding: isCompact ? 0 : '0 14px',
            borderRadius: 11,
            background: tokens.accent,
            color: tokens.accentInk,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            fontSize: 14,
            fontWeight: 600,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {renderIcon(timeline.playing ? 'pause' : 'play', 18)}
          {!isCompact && (
            <span>
              {timeline.playing ? 'Pause' : timeline.continuous ? 'Run' : 'Play'}
            </span>
          )}
        </button>

        {/* 2. Compact Time button opening exact-entry + step Playback popover */}
        {timeline.duration > 0 && (
          <button
            type="button"
            data-panel-trigger="playback"
            className="ap-btn"
            aria-expanded={activePanel === 'playback'}
            aria-controls={`panel-playback-${scopeId}`}
            aria-label={
              timeline.continuous
                ? `Elapsed time ${formatTimecode(timeline.currentTime)}`
                : `Playback time ${formatTimecode(timeline.currentTime)} of ${formatTimecode(timeline.duration)}. Open exact time and stepping.`
            }
            onClick={(e) => {
              if (activePanel === 'playback') closePanel(true)
              else openPanel('playback', e.currentTarget)
            }}
            style={{
              height: buttonHeight,
              padding: isCompact ? '0 8px' : '0 11px',
              borderRadius: 11,
              background: activePanel === 'playback' ? tokens.control : 'transparent',
              color: tokens.text,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              fontSize: isCompact ? 13 : 14,
              fontWeight: 500,
              whiteSpace: 'nowrap',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>{formatTimecode(timeline.currentTime)}</span>
            {!timeline.continuous && (
              <span style={{ fontSize: isCompact ? 11 : 12, color: tokens.muted }}>
                / {formatTimecode(timeline.duration)}
              </span>
            )}
          </button>
        )}

        {/* 3. Shared Shot / View picker (shown ONLY when artifact defines views/shots and not overridden to top bar) */}
        {shots.length > 0 && layoutComp.shotNavigation === 'dock-picker' && (
          <>
            <span
              aria-hidden="true"
              style={{
                width: 1,
                height: 20,
                background: tokens.edge,
                margin: isCompact ? '0 2px' : '0 3px',
                flexShrink: 0,
              }}
            />
            <button
              type="button"
              data-panel-trigger="views"
              data-control="view-picker"
              className="ap-btn"
              aria-expanded={activePanel === 'views'}
              aria-controls={`panel-views-${scopeId}`}
              aria-label={`Current view ${shortShotLabel(activeShot?.label ?? shots[0]!.label)}. Change view or shot.`}
              onClick={(e) => {
                if (activePanel === 'views') closePanel(true)
                else openPanel('views', e.currentTarget)
              }}
              style={{
                height: buttonHeight,
                padding: isCompact ? '0 10px' : '0 12px',
                borderRadius: 11,
                background: activePanel === 'views' ? tokens.control : 'transparent',
                color: tokens.text,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                fontSize: isCompact ? 13 : 14,
                fontWeight: 500,
                whiteSpace: 'nowrap',
                maxWidth: isCompact ? 132 : 180,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {shortShotLabel(activeShot?.label ?? shots[0]!.label)}
              </span>
              <span style={{ color: tokens.muted, display: 'inline-flex' }}>
                {renderIcon('chevron-down', 12)}
              </span>
            </button>
          </>
        )}

        {/* 4. Optional single promoted open contribution (within host-enforced dock budget) */}
        {placement.dockItems.map((c) => {
          const isBusy = world.isContributionBusy(c.id)
          const isAvailable = c.available ? c.available() : true
          const isPanelOpen = activePanel === `contrib:${c.id}`
          return (
            <button
              key={c.id}
              type="button"
              data-contribution-id={c.id}
              data-contribution-surface="dock"
              className="ap-btn"
              disabled={!isAvailable}
              aria-busy={isBusy || undefined}
              aria-expanded={c.presenter?.kind === 'panel' ? isPanelOpen : undefined}
              aria-label={c.accessibleName ?? c.label}
              title={!isAvailable ? c.unavailableReason?.() : c.description}
              onClick={(e) => void invokeContribution(c, e.currentTarget)}
              style={{
                height: buttonHeight,
                padding: '0 12px',
                borderRadius: 11,
                background: isPanelOpen ? tokens.control : 'transparent',
                color: tokens.text,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                fontSize: 14,
                fontWeight: 500,
                whiteSpace: 'nowrap',
              }}
            >
              {renderIcon(c.icon ?? 'spark', 16)}
              <span>{isBusy ? 'Working…' : (c.shortLabel ?? c.label)}</span>
            </button>
          )
        })}

        {/* 5. Compact More (···) button opening shared Artifact Actions menu */}
        <button
          ref={moreBtnRef}
          type="button"
          data-panel-trigger="more"
          data-control="more-actions"
          className="ap-btn"
          aria-expanded={activePanel === 'more'}
          aria-controls={`panel-more-${scopeId}`}
          aria-label="More artifact actions"
          onClick={(e) => {
            if (activePanel === 'more') closePanel(true)
            else openPanel('more', e.currentTarget)
          }}
          style={{
            height: buttonHeight,
            width: buttonHeight,
            padding: 0,
            borderRadius: 11,
            background: activePanel === 'more' ? tokens.control : 'transparent',
            color: tokens.text,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          {renderIcon('more', 18)}
        </button>
      </nav>

      {/* FLOATING PANEL: Artifact Actions Menu (`More`) */}
      {activePanel === 'more' && (
        <section
          ref={panelRef}
          id={`panel-more-${scopeId}`}
          role="dialog"
          aria-label="Artifact actions"
          data-floating-panel="more"
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <h2 style={panelTitleStyle}>{world.title}</h2>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label="Close actions"
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <button
              type="button"
              data-menu-action="inspector.open"
              className="ap-btn"
              onClick={(e) => {
                setInspectorTab('subject')
                selectSubject(true, e.currentTarget)
              }}
              style={menuRowStyle(isCompact)}
            >
              {renderIcon('inspect', 18)}
              <span>Inspect subject</span>
            </button>
            <button
              type="button"
              data-menu-action="construction.open"
              className="ap-btn"
              onClick={(e) => openPanel('construction', e.currentTarget)}
              style={menuRowStyle(isCompact)}
            >
              {renderIcon('nodes', 18)}
              <span>Construction</span>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: tokens.muted }}>
                {nodes.length} ops
              </span>
            </button>
            <button
              type="button"
              data-menu-action="appearance.open"
              className="ap-btn"
              onClick={(e) => openPanel('appearance', e.currentTarget)}
              style={menuRowStyle(isCompact)}
            >
              {renderIcon('palette', 18)}
              <span>Appearance</span>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: tokens.muted }}>
                {tokens.label}
              </span>
            </button>

            {/* Open contributed actions & compatible presenters (AIC-02) */}
            {placement.moreItems.length > 0 && (
              <>
                <div style={{ height: 1, background: tokens.edge, margin: '5px 10px' }} />
                {placement.moreItems.map((c) => {
                  const isBusy = world.isContributionBusy(c.id)
                  const isAvailable = c.available ? c.available() : true
                  const reason = !isAvailable ? c.unavailableReason?.() : undefined
                  const badgeText = !isBusy && c.read ? formatContributionBadge(c.read()) : null
                  return (
                    <button
                      key={c.id}
                      type="button"
                      data-contribution-id={c.id}
                      data-contribution-role={c.role}
                      data-contribution-surface="more"
                      className="ap-btn"
                      disabled={!isAvailable}
                      aria-busy={isBusy || undefined}
                      aria-label={c.accessibleName ?? c.label}
                      title={reason ?? c.description}
                      onClick={(e) => void invokeContribution(c, e.currentTarget)}
                      style={menuRowStyle(isCompact)}
                    >
                      {renderIcon(c.icon ?? 'spark', 18)}
                      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                        <span>{c.label}</span>
                        {reason && (
                          <small style={{ fontSize: 11, color: tokens.muted }}>{reason}</small>
                        )}
                      </span>
                      {isBusy ? (
                        <span style={{ marginLeft: 'auto', fontSize: 11, color: tokens.accent }}>
                          Working…
                        </span>
                      ) : badgeText ? (
                        <span
                          style={{
                            marginLeft: 'auto',
                            fontSize: 12,
                            color: tokens.muted,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {badgeText}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </>
            )}

            <div style={{ height: 1, background: tokens.edge, margin: '5px 10px' }} />

            <button
              type="button"
              data-control="undo"
              data-menu-action="history.undo"
              className="ap-btn"
              disabled={!world.canUndo}
              onClick={() => {
                if (world.undo()) {
                  notify('Undid last construction edit.')
                }
              }}
              style={menuRowStyle(isCompact)}
            >
              {renderIcon('undo', 18)}
              <span>Undo change</span>
              {world.undoDepth > 0 && (
                <span style={{ marginLeft: 'auto', fontSize: 12, color: tokens.muted }}>
                  {world.undoDepth}
                </span>
              )}
            </button>

            <button
              type="button"
              data-menu-action="view.reset"
              className="ap-btn"
              onClick={handleResetView}
              style={menuRowStyle(isCompact)}
            >
              {renderIcon('reset', 18)}
              <span>Reset view</span>
            </button>
          </div>
        </section>
      )}

      {/* FLOATING PANEL: Playback Exact Entry & Stepping */}
      {activePanel === 'playback' && (
        <section
          ref={panelRef}
          id={`panel-playback-${scopeId}`}
          role="dialog"
          aria-label="Playback time"
          data-floating-panel="playback"
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <h2 style={panelTitleStyle}>Playback</h2>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label="Close playback"
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>
          {!timeline.continuous ? (
            <>
              <label style={fieldRowStyle}>
                <span style={{ fontSize: 14 }}>
                  Current time
                  <small style={{ display: 'block', fontSize: 11, color: tokens.quiet, marginTop: 3 }}>
                    Seconds · 0 to {timeline.duration.toFixed(0)}
                  </small>
                </span>
                <input
                  type="number"
                  data-control="time-input"
                  aria-label="Current time in seconds"
                  min={0}
                  max={timeline.duration}
                  step={0.1}
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                  onBlur={commitTimeInput}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitTimeInput()
                    }
                  }}
                  style={numberInputStyle(tokens, isCompact)}
                />
              </label>
              <div style={{ display: 'flex', gap: 8, padding: '2px 8px 10px' }}>
                <button
                  type="button"
                  data-control="step-back"
                  className="ap-btn"
                  aria-label="Step back 0.5 seconds"
                  onClick={() => {
                    world.setPlaying(false)
                    world.seek(Math.max(0, timeline.currentTime - 0.5))
                  }}
                  style={stepBtnStyle(tokens, isCompact)}
                >
                  − 0.5 seconds
                </button>
                <button
                  type="button"
                  data-control="step-forward"
                  className="ap-btn"
                  aria-label="Step forward 0.5 seconds"
                  onClick={() => {
                    world.setPlaying(false)
                    world.seek(Math.min(timeline.duration, timeline.currentTime + 0.5))
                  }}
                  style={stepBtnStyle(tokens, isCompact)}
                >
                  + 0.5 seconds
                </button>
              </div>
              <p style={{ fontSize: 12, color: tokens.muted, lineHeight: 1.55, margin: '4px 8px 6px' }}>
                Enter an exact moment or step through the construction. Loops every {timeline.duration.toFixed(0)} seconds.
              </p>
            </>
          ) : (
            <div style={{ padding: '4px 8px 8px' }}>
              <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 6 }}>
                Continuous live field · {timeline.currentTime.toFixed(1)}s
              </div>
              <p style={{ fontSize: 12, color: tokens.muted, lineHeight: 1.55, margin: '0 0 10px' }}>
                This procedural field evolves continuously with deterministic seed {timeline.seed}. Pause at any frame to inspect or edit parameters.
              </p>
              <button
                type="button"
                className="ap-btn"
                onClick={() => {
                  world.seek(0)
                  notify('Field phase restarted at 0.0s.')
                }}
                style={{ ...stepBtnStyle(tokens, isCompact), width: '100%' }}
              >
                Restart phase (0.0s)
              </button>
            </div>
          )}
        </section>
      )}

      {/* FLOATING PANEL: Shared View / Shot Picker */}
      {activePanel === 'views' && shots.length > 0 && (
        <section
          ref={panelRef}
          id={`panel-views-${scopeId}`}
          role="dialog"
          aria-label="Views and shots"
          data-floating-panel="views"
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <h2 style={panelTitleStyle}>View</h2>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label="Close views"
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {shots.map((shot) => {
              const isSelected = activeShot?.id === shot.id
              return (
                <button
                  key={shot.id}
                  type="button"
                  data-shot-id={shot.id}
                  aria-pressed={isSelected}
                  className="ap-btn"
                  onClick={() => {
                    world.setPlaying(false)
                    world.seek(shot.time)
                    closePanel(true)
                    notify(`View: ${shortShotLabel(shot.label)} (${shot.time.toFixed(1)}s)`)
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    width: '100%',
                    minHeight: 44,
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 11,
                    background: isSelected ? tokens.control : 'transparent',
                    color: tokens.text,
                    fontSize: 14,
                  }}
                >
                  <span>
                    <span style={{ display: 'block', fontWeight: isSelected ? 600 : 500 }}>
                      {shortShotLabel(shot.label)}
                    </span>
                    {shot.description && (
                      <small style={{ display: 'block', color: tokens.muted, fontSize: 11, marginTop: 3 }}>
                        {shot.description}
                      </small>
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 16,
                      color: tokens.accent,
                      fontWeight: 700,
                      visibility: isSelected ? 'visible' : 'hidden',
                      flexShrink: 0,
                    }}
                  >
                    ✓
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Surface 3: Contextual Selection Inspector (exact numeric inputs + units + operator data + provenance) */}
      {activePanel === 'inspector' && (
        <section
          ref={panelRef}
          id={`panel-inspector-${scopeId}`}
          role="dialog"
          aria-label={`${world.title} inspector`}
          data-floating-panel="inspector"
          data-panel="data-inspector"
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <h2 style={panelTitleStyle}>{world.title}</h2>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label="Close inspector"
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>

          {/* Sub-switch between Subject exact controls and Operator/Asset details */}
          <div
            role="tablist"
            aria-label="Inspector sections"
            style={{
              display: 'flex',
              gap: 4,
              padding: 3,
              marginBottom: 8,
              borderRadius: 11,
              background: tokens.control,
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'subject'}
              onClick={() => setInspectorTab('subject')}
              style={{
                flex: 1,
                height: 34,
                borderRadius: 8,
                background: inspectorTab === 'subject' ? tokens.solid : 'transparent',
                color: inspectorTab === 'subject' ? tokens.text : tokens.muted,
                fontSize: 13,
                fontWeight: inspectorTab === 'subject' ? 600 : 500,
              }}
            >
              Subject
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={inspectorTab === 'operator'}
              onClick={() => setInspectorTab('operator')}
              style={{
                flex: 1,
                height: 34,
                borderRadius: 8,
                background: inspectorTab === 'operator' ? tokens.solid : 'transparent',
                color: inspectorTab === 'operator' ? tokens.text : tokens.muted,
                fontSize: 13,
                fontWeight: inspectorTab === 'operator' ? 600 : 500,
              }}
            >
              Operator & Data
            </button>
          </div>

          {inspectorTab === 'subject' ? (
            <div>
              {handles.length === 0 && placement.inspectorItems.length === 0 ? (
                <p style={{ fontSize: 12, color: tokens.muted, padding: '8px', margin: 0 }}>
                  No direct subject properties exposed at this moment. Switch to Operator &amp; Data to inspect all nodes.
                </p>
              ) : (
                <>
                  {handles.map((h) => (
                    <label key={h.id} style={fieldRowStyle}>
                      <span style={{ fontSize: 14, minWidth: 0 }}>
                        {h.label}
                        <small style={{ display: 'block', fontSize: 11, color: tokens.quiet, marginTop: 3 }}>
                          {h.unit ? `${h.unit} · ` : ''}
                          {h.min} to {h.max}
                        </small>
                      </span>
                      <input
                        type="number"
                        data-inspector-handle={h.id}
                        aria-label={`${h.label}${h.unit ? ` (${h.unit})` : ''}`}
                        min={h.min}
                        max={h.max}
                        step={h.step}
                        value={Number(h.value.toFixed(3))}
                        onChange={(e) => {
                          const parsed = Number.parseFloat(e.target.value)
                          if (Number.isFinite(parsed)) {
                            const clamped = Math.max(h.min, Math.min(h.max, parsed))
                            h.onChange(clamped)
                          }
                        }}
                        style={numberInputStyle(tokens, isCompact)}
                      />
                    </label>
                  ))}

                  {placement.inspectorItems.map((c) => {
                    const isAvailable = c.available ? c.available() : true
                    const currentVal = c.read?.()
                    return (
                      <label key={c.id} style={fieldRowStyle} data-contribution-id={c.id}>
                        <span style={{ fontSize: 14, minWidth: 0 }}>
                          {c.label}
                          {c.description && (
                            <small style={{ display: 'block', fontSize: 11, color: tokens.quiet, marginTop: 3 }}>
                              {c.description}
                            </small>
                          )}
                        </span>
                        {c.kind === 'number' ? (
                          <input
                            type="number"
                            disabled={!isAvailable}
                            min={c.schema?.min}
                            max={c.schema?.max}
                            step={c.schema?.step ?? 0.1}
                            value={typeof currentVal === 'number' ? currentVal : 0}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value)
                              if (Number.isFinite(parsed)) {
                                void world.dispatchContribution(c.id, parsed, {
                                  expectedInstanceId: world.instanceId,
                                  source: 'inspector',
                                  notify,
                                })
                              }
                            }}
                            style={numberInputStyle(tokens, isCompact)}
                          />
                        ) : (
                          <button
                            type="button"
                            className="ap-btn"
                            disabled={!isAvailable}
                            onClick={(e) => void invokeContribution(c, e.currentTarget)}
                            style={{ ...stepBtnStyle(tokens, isCompact), flex: 'none', padding: '0 12px' }}
                          >
                            {c.shortLabel ?? 'Run'}
                          </button>
                        )}
                      </label>
                    )
                  })}
                </>
              )}

              <p style={{ fontSize: 12, color: tokens.muted, lineHeight: 1.55, margin: '8px 8px 10px' }}>
                Drag a handle on the subject or type an exact value here. Both edit the same live construction and share one Undo history.
              </p>
              <div style={{ display: 'flex', gap: 8, padding: '2px 8px 6px' }}>
                <button
                  type="button"
                  data-inspector-undo=""
                  className="ap-btn"
                  disabled={!world.canUndo}
                  onClick={() => {
                    if (world.undo()) notify('Undid last construction edit.')
                  }}
                  style={stepBtnStyle(tokens, isCompact)}
                >
                  Undo change{world.undoDepth > 0 ? ` (${world.undoDepth})` : ''}
                </button>
                <button
                  type="button"
                  className="ap-btn"
                  onClick={handleResetView}
                  style={stepBtnStyle(tokens, isCompact)}
                >
                  Reset view
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 4px' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: tokens.muted }}>
                <span>Operator node</span>
                <select
                  aria-label="Inspect operator node"
                  value={selectedNode?.id ?? ''}
                  onChange={(e) => setSelectedNodeId(e.target.value)}
                  style={{
                    height: isCompact ? 44 : 38,
                    borderRadius: 10,
                    padding: '0 10px',
                    background: tokens.control,
                    color: tokens.text,
                    border: `1px solid ${tokens.edge}`,
                  }}
                >
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label} ({n.opType})
                    </option>
                  ))}
                </select>
              </label>

              {selectedTrace && (
                <div
                  style={{
                    borderRadius: 12,
                    background: tokens.control,
                    padding: 10,
                    fontSize: 12,
                  }}
                >
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>{selectedTrace.label}</div>
                  <div style={{ fontSize: 11, color: tokens.muted, marginBottom: 6 }} translate="no">
                    {selectedTrace.opType} · {selectedTrace.durationMs.toFixed(2)}ms · rev {world.revision}
                  </div>
                  <div style={{ fontSize: 12, marginBottom: 6 }}>{selectedTrace.summary}</div>
                  <pre
                    style={{
                      margin: 0,
                      padding: 8,
                      borderRadius: 8,
                      background: 'rgba(0,0,0,0.22)',
                      color: tokens.text,
                      fontSize: 11,
                      overflowX: 'auto',
                      maxHeight: 130,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    }}
                    translate="no"
                  >
                    {JSON.stringify(selectedTrace.preview, null, 2)}
                  </pre>
                </div>
              )}

              {selectedNode && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {Object.entries(selectedNode.params)
                    .filter(([, v]) => typeof v === 'number' || typeof v === 'boolean')
                    .slice(0, 6)
                    .map(([key, val]) => (
                      <label key={key} style={{ ...fieldRowStyle, padding: '6px 4px' }}>
                        <span style={{ fontSize: 12, color: tokens.muted }} translate="no">
                          {key}
                        </span>
                        {typeof val === 'boolean' ? (
                          <input
                            type="checkbox"
                            checked={val}
                            onChange={(e) =>
                              world.setNodeParams(
                                selectedNode.id,
                                { [key]: e.target.checked },
                                `Toggle ${selectedNode.id}.${key}`,
                              )
                            }
                            style={{ width: 18, height: 18, accentColor: tokens.accent }}
                          />
                        ) : (
                          <input
                            type="number"
                            step="any"
                            value={val as number}
                            onChange={(e) => {
                              const parsed = Number.parseFloat(e.target.value)
                              if (Number.isFinite(parsed)) {
                                world.setNodeParams(
                                  selectedNode.id,
                                  { [key]: parsed },
                                  `Edit ${selectedNode.id}.${key}`,
                                )
                              }
                            }}
                            style={numberInputStyle(tokens, isCompact)}
                          />
                        )}
                      </label>
                    ))}
                </div>
              )}

              {authoredSource && (
                <div>
                  <div style={{ fontSize: 11, color: tokens.muted, marginBottom: 4 }}>Authored operator source</div>
                  <pre
                    style={{
                      margin: 0,
                      padding: 8,
                      borderRadius: 10,
                      background: tokens.control,
                      color: tokens.text,
                      fontSize: 11,
                      overflowX: 'auto',
                      maxHeight: 140,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    }}
                    translate="no"
                  >
                    {authoredSource}
                  </pre>
                </div>
              )}

              {/* Stored asset provenance (honestly distinguished from procedural geometry rendering) */}
              {assets.length > 0 && (
                <div
                  data-asset-provenance=""
                  style={{
                    borderRadius: 12,
                    background: tokens.control,
                    padding: 10,
                    fontSize: 11,
                    color: tokens.muted,
                  }}
                >
                  <div style={{ fontWeight: 600, color: tokens.text, marginBottom: 4 }}>
                    Referenced media assets ({assets.length})
                  </div>
                  {assets.map((asset) => (
                    <div key={asset.id} style={{ marginTop: 4 }}>
                      <div style={{ color: tokens.text }}>{asset.name}</div>
                      <div translate="no">
                        {asset.id} · {asset.mimeType} · sha256 {asset.sha256.slice(0, 12)}…
                      </div>
                      {asset.provenance && <div>{asset.provenance}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Surface 4a: Construction / Operator Network Panel */}
      {activePanel === 'construction' && (
        <section
          ref={panelRef}
          id={`panel-construction-${scopeId}`}
          role="dialog"
          aria-label="Construction operator network"
          data-floating-panel="construction"
          data-panel="operator-graph"
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <div>
              <h2 style={panelTitleStyle}>Construction</h2>
              <div style={{ fontSize: 11, color: tokens.muted }} translate="no">
                rev {world.revision} · {nodes.length} ops · {edges.length} links · {world.mountedViewCount()} views
              </div>
            </div>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label="Close construction"
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '2px 2px 6px' }}>
            {evaluation.traces.map((tr) => {
              const node = nodes.find((n) => n.id === tr.nodeId)
              const active = selectedTrace?.nodeId === tr.nodeId
              const accent = FAMILY_ACCENT[tr.family]
              const inEdges = edges.filter((e) => e.toNode === tr.nodeId)
              return (
                <div
                  key={tr.nodeId}
                  data-graph-node={tr.nodeId}
                  style={{
                    borderRadius: 11,
                    border: active ? `1px solid ${tokens.accent}` : `1px solid ${tokens.edge}`,
                    background: tokens.control,
                    padding: '9px 10px',
                    opacity: tr.bypassed ? 0.56 : 1,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedNodeId(tr.nodeId)
                        setInspectorTab('operator')
                        openPanel('inspector')
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        background: 'transparent',
                        padding: 0,
                        textAlign: 'left',
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: 6,
                          background: `${accent}24`,
                          color: accent,
                          flexShrink: 0,
                        }}
                        translate="no"
                      >
                        {tr.family}
                      </span>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          color: tokens.text,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {tr.label}
                      </span>
                    </button>
                    {node && (
                      <button
                        type="button"
                        data-node-bypass={node.id}
                        aria-label={`${node.bypass ? 'Enable' : 'Bypass'} ${node.label}`}
                        aria-pressed={Boolean(node.bypass)}
                        onClick={() => {
                          world.setNodeBypass(node.id, !node.bypass)
                          notify(`${node.label} ${!node.bypass ? 'bypassed' : 'enabled'}.`)
                        }}
                        style={{
                          height: 28,
                          padding: '0 8px',
                          borderRadius: 7,
                          border: `1px solid ${tokens.edge}`,
                          background: node.bypass ? 'transparent' : tokens.solid,
                          color: tokens.text,
                          fontSize: 11,
                          fontWeight: 500,
                        }}
                      >
                        {node.bypass ? 'Off' : 'On'}
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: tokens.muted, marginTop: 4 }} translate="no">
                    {tr.summary}
                  </div>
                  {inEdges.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                      {inEdges.map((edge) => (
                        <span
                          key={edge.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 6px',
                            borderRadius: 6,
                            background: tokens.solid,
                            color: tokens.muted,
                            fontSize: 10,
                          }}
                          translate="no"
                        >
                          {edge.fromNode}.{edge.fromPort} → {edge.toPort}
                          <button
                            type="button"
                            data-edge-disconnect={edge.id}
                            aria-label={`Disconnect ${edge.fromNode} from ${edge.toNode}`}
                            onClick={() => {
                              world.disconnect(edge.id)
                              notify(`Disconnected ${edge.fromNode} → ${edge.toNode}.`)
                            }}
                            style={{
                              background: 'transparent',
                              color: tokens.text,
                              padding: '0 2px',
                              fontSize: 11,
                            }}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Surface 4b: Appearance & Intentional Layout Customization Panel (AIC-04, AIC-08, AIC-10) */}
      {activePanel === 'appearance' && (
        <section
          ref={panelRef}
          id={`panel-appearance-${scopeId}`}
          role="dialog"
          aria-label="Interface appearance"
          data-floating-panel="appearance"
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <h2 style={panelTitleStyle}>Appearance</h2>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label="Close appearance"
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>
          {(['dusk', 'graphite', 'pearl'] as ReadonlyArray<ArtifactThemeId>).map((tid) => {
            const t = ARTIFACT_THEMES[tid]
            return (
              <label key={tid} className="ap-choice" style={choiceRowStyle}>
                <input
                  type="radio"
                  name={`theme-${scopeId}`}
                  value={tid}
                  checked={appearance.theme === tid}
                  onChange={() => setAppearance((prev) => ({ ...prev, theme: tid }))}
                  style={{ accentColor: tokens.accent, width: 16, height: 16 }}
                />
                <span>{t.label}</span>
                <span
                  aria-hidden="true"
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 7,
                    background: t.swatch,
                    border: '1px solid rgba(128,128,128,0.45)',
                    marginLeft: 'auto',
                  }}
                />
              </label>
            )
          })}

          <div style={{ height: 1, background: tokens.edge, margin: '6px 10px' }} />

          <label className="ap-choice" style={choiceRowStyle}>
            <input
              type="checkbox"
              data-control="reduced-motion"
              checked={appearance.reducedMotion}
              onChange={(e) => {
                const checked = e.target.checked
                setAppearance((prev) => ({ ...prev, reducedMotion: checked }))
                if (checked) world.setPlaying(false)
              }}
              style={{ accentColor: tokens.accent, width: 16, height: 16 }}
            />
            <span>Reduce motion</span>
          </label>

          <label className="ap-choice" style={choiceRowStyle}>
            <input
              type="checkbox"
              data-control="reduced-transparency"
              checked={appearance.reducedTransparency}
              onChange={(e) =>
                setAppearance((prev) => ({ ...prev, reducedTransparency: e.target.checked }))
              }
              style={{ accentColor: tokens.accent, width: 16, height: 16 }}
            />
            <span>Solid surfaces</span>
          </label>

          <div style={{ height: 1, background: tokens.edge, margin: '6px 10px' }} />

          <div style={{ padding: '4px 10px 6px' }}>
            <div style={{ fontSize: 12, color: tokens.muted, marginBottom: 6 }}>
              Presentation (PlayCanvas / textmode.js)
            </div>
            {(
              [
                ['shaded', 'Shaded 3D'],
                ['raster-ascii', 'Raster ASCII'],
                ['semantic-glyphs', 'Semantic Glyphs'],
              ] as ReadonlyArray<readonly [ProceduralPresentationMode, string]>
            ).map(([modeId, modeLabel]) => (
              <label key={modeId} className="ap-choice" style={{ ...choiceRowStyle, minHeight: 36, padding: '4px 6px' }}>
                <input
                  type="radio"
                  name={`presentation-${scopeId}`}
                  value={modeId}
                  data-control={`presentation-${modeId}`}
                  checked={presentationMode === modeId}
                  onChange={() => setPresentationMode(modeId)}
                  style={{ accentColor: tokens.accent, width: 16, height: 16 }}
                />
                <span style={{ fontSize: 13 }}>{modeLabel}</span>
              </label>
            ))}
          </div>

          <div style={{ height: 1, background: tokens.edge, margin: '6px 10px' }} />

          <div style={{ padding: '4px 10px 6px' }}>
            <div style={{ fontSize: 12, color: tokens.muted, marginBottom: 6 }}>
              Layout composition (view only)
            </div>
            <label className="ap-choice" style={{ ...choiceRowStyle, minHeight: 38, padding: '4px 6px' }}>
              <input
                type="checkbox"
                data-control="layout-top-shots"
                checked={layoutComp.shotNavigation === 'top-bar'}
                onChange={(e) =>
                  setLayoutComp((prev) => ({
                    ...prev,
                    shotNavigation: e.target.checked ? 'top-bar' : 'dock-picker',
                  }))
                }
                style={{ accentColor: tokens.accent, width: 16, height: 16 }}
              />
              <span style={{ fontSize: 13 }}>Place views along top bar</span>
            </label>
            {isLayoutCustomized && (
              <button
                type="button"
                data-control="layout-reset"
                className="ap-btn"
                onClick={() => {
                  setLayoutComp({ ...DEFAULT_LAYOUT_COMPOSITION })
                  notify('Layout reset to shared default. Domain data unchanged.')
                }}
                style={{ ...stepBtnStyle(tokens, isCompact), width: '100%', marginTop: 6 }}
              >
                Reset layout to default
              </button>
            )}
          </div>

          <p style={{ fontSize: 12, color: tokens.muted, lineHeight: 1.55, margin: '6px 10px 4px' }}>
            Interface colors and layout change independently of the scene and never reset playback, selection, or your composer draft.
          </p>
        </section>
      )}

      {/* Surface 4c: Open Compatible Presenter Panel for Agent/App Contributions (AIC-02) */}
      {activeCustomContribution && (
        <section
          ref={panelRef}
          id={`panel-contrib-${activeCustomContribution.id}-${scopeId}`}
          role="dialog"
          aria-label={activeCustomContribution.presenter?.title ?? activeCustomContribution.label}
          data-floating-panel={`contrib:${activeCustomContribution.id}`}
          data-contribution-presenter={activeCustomContribution.presenter?.id ?? 'default-fallback'}
          data-ap-material="glass"
          style={panelStyle}
        >
          <div style={panelHeadingStyle}>
            <div>
              <h2 style={panelTitleStyle}>
                {activeCustomContribution.presenter?.title ?? activeCustomContribution.label}
              </h2>
              {activeCustomContribution.presenter?.subtitle && (
                <div style={{ fontSize: 11, color: tokens.muted }}>
                  {activeCustomContribution.presenter.subtitle}
                </div>
              )}
            </div>
            <button
              type="button"
              data-panel-close=""
              className="ap-btn"
              aria-label={`Close ${activeCustomContribution.label}`}
              onClick={() => closePanel(true)}
              style={closeBtnStyle(isCompact)}
            >
              {renderIcon('close', 16)}
            </button>
          </div>

          {activeCustomContribution.presenter?.render ? (
            activeCustomContribution.presenter.render({
              contribution: activeCustomContribution,
              instanceId: world.instanceId,
              world,
              appearance,
              tokens,
              value: activeCustomContribution.read?.(),
              busy: world.isContributionBusy(activeCustomContribution.id),
              available: activeCustomContribution.available
                ? activeCustomContribution.available()
                : true,
              unavailableReason: activeCustomContribution.unavailableReason?.(),
              dispatch: (payload?: unknown) =>
                world.dispatchContribution(activeCustomContribution.id, payload, {
                  expectedInstanceId: world.instanceId,
                  source: 'presenter',
                  notify,
                }),
              closePanel: () => closePanel(true),
              notify,
            })
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 6px 6px' }}>
              {activeCustomContribution.description && (
                <p style={{ fontSize: 12, color: tokens.muted, lineHeight: 1.55, margin: '0 2px' }}>
                  {activeCustomContribution.description}
                </p>
              )}
              {activeCustomContribution.presenter?.summary && (
                <div
                  data-presenter-summary=""
                  style={{
                    borderRadius: 10,
                    background: tokens.control,
                    padding: '9px 10px',
                    fontSize: 12,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {activeCustomContribution.presenter.summary()}
                </div>
              )}
              {activeCustomContribution.presenter?.fields?.map((field) => {
                const val = field.read()
                return (
                  <label key={field.key} style={{ ...fieldRowStyle, padding: '8px 2px' }}>
                    <span style={{ fontSize: 13 }}>
                      {field.label}
                      {(field.unit || field.description) && (
                        <small style={{ display: 'block', fontSize: 11, color: tokens.quiet, marginTop: 2 }}>
                          {field.description ?? `${field.unit ?? ''} · ${field.min ?? ''}–${field.max ?? ''}`}
                        </small>
                      )}
                    </span>
                    {field.kind === 'number' ? (
                      <input
                        type="number"
                        data-presenter-field={field.key}
                        min={field.min}
                        max={field.max}
                        step={field.step ?? 0.1}
                        value={typeof val === 'number' ? val : 0}
                        onChange={(e) => {
                          const parsed = Number.parseFloat(e.target.value)
                          if (Number.isFinite(parsed)) void field.write(parsed)
                        }}
                        style={numberInputStyle(tokens, isCompact)}
                      />
                    ) : field.kind === 'boolean' ? (
                      <input
                        type="checkbox"
                        data-presenter-field={field.key}
                        checked={Boolean(val)}
                        onChange={(e) => void field.write(e.target.checked)}
                        style={{ width: 18, height: 18, accentColor: tokens.accent }}
                      />
                    ) : field.kind === 'choice' && field.options ? (
                      <select
                        data-presenter-field={field.key}
                        value={String(val ?? '')}
                        onChange={(e) => void field.write(e.target.value)}
                        style={{
                          height: isCompact ? 44 : 38,
                          borderRadius: 10,
                          padding: '0 8px',
                          background: tokens.control,
                          color: tokens.text,
                          border: `1px solid ${tokens.edge}`,
                        }}
                      >
                        {field.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        data-presenter-field={field.key}
                        value={String(val ?? '')}
                        onChange={(e) => void field.write(e.target.value)}
                        style={{ ...numberInputStyle(tokens, isCompact), width: 130, textAlign: 'left' }}
                      />
                    )}
                  </label>
                )
              })}
              <button
                type="button"
                data-presenter-run={activeCustomContribution.id}
                className="ap-primary"
                disabled={
                  (activeCustomContribution.available
                    ? !activeCustomContribution.available()
                    : false) || world.isContributionBusy(activeCustomContribution.id)
                }
                aria-busy={world.isContributionBusy(activeCustomContribution.id) || undefined}
                onClick={() =>
                  void world.dispatchContribution(activeCustomContribution.id, undefined, {
                    expectedInstanceId: world.instanceId,
                    source: 'presenter',
                    notify,
                  })
                }
                style={{
                  height: buttonHeight,
                  borderRadius: 11,
                  background: tokens.accent,
                  color: tokens.accentInk,
                  fontSize: 14,
                  fontWeight: 600,
                }}
              >
                {world.isContributionBusy(activeCustomContribution.id)
                  ? 'Working…'
                  : (activeCustomContribution.presenter?.primaryActionLabel ??
                    `Run ${activeCustomContribution.label}`)}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Polite Toast Confirmation above Dock */}
      <div
        role="status"
        aria-live="polite"
        data-ap-toast={toastVisible ? 'visible' : 'hidden'}
        style={{
          position: 'fixed',
          zIndex: 42,
          left: layoutMetrics.safeLeftX > 0 ? `${layoutMetrics.stageCenterX}px` : '50%',
          transform: 'translateX(-50%)',
          bottom:
            layoutComp.dockPosition === 'above-composer'
              ? `${layoutMetrics.dockBottomPx + dockHeight + 14}px`
              : `${Math.max(24, viewport.height - layoutMetrics.safeBottomY)}px`,
          maxWidth: 'calc(100vw - 36px)',
          padding: '10px 16px',
          borderRadius: 14,
          background: tokens.toastBg,
          color: tokens.toastText,
          border: `1px solid ${tokens.toastBorder}`,
          boxShadow: tokens.shadow,
          fontSize: 13,
          textAlign: 'center',
          pointerEvents: 'none',
          opacity: toastVisible ? 1 : 0,
          transition: appearance.reducedMotion ? 'none' : 'opacity 0.18s ease',
        }}
      >
        {toastMessage}
      </div>
    </div>
  )
}

const panelHeadingStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 10,
  marginBottom: 8,
  padding: '2px 2px 2px 8px',
}

const panelTitleStyle: CSSProperties = {
  fontSize: 15,
  fontWeight: 600,
  letterSpacing: '-0.01em',
  margin: 0,
}

const fieldRowStyle: CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: 12,
  padding: '10px 8px',
}

const choiceRowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  minHeight: 44,
  padding: '8px 10px',
  borderRadius: 11,
  fontSize: 14,
  cursor: 'pointer',
}

function closeBtnStyle(compact: boolean): CSSProperties {
  return {
    width: compact ? 44 : 36,
    height: compact ? 44 : 36,
    borderRadius: 10,
    display: 'grid',
    placeItems: 'center',
    background: 'transparent',
    flexShrink: 0,
  }
}

function menuRowStyle(compact: boolean): CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    minHeight: compact ? 44 : 42,
    padding: '0 10px',
    borderRadius: 11,
    background: 'transparent',
    fontSize: 14,
    textAlign: 'left',
  }
}

function controlSurfaceStyle(
  tokens: ReturnType<typeof resolveThemeTokens>,
  compact: boolean,
  extra: CSSProperties,
): CSSProperties {
  return {
    height: compact ? 44 : 40,
    borderRadius: 10,
    background: tokens.control,
    color: tokens.text,
    ...extra,
  }
}

function numberInputStyle(tokens: ReturnType<typeof resolveThemeTokens>, compact: boolean): CSSProperties {
  return controlSurfaceStyle(tokens, compact, {
    width: 88,
    textAlign: 'right',
    padding: '0 10px',
    border: `1px solid ${tokens.edge}`,
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
  })
}

function stepBtnStyle(tokens: ReturnType<typeof resolveThemeTokens>, compact: boolean): CSSProperties {
  return controlSurfaceStyle(tokens, compact, {
    flex: 1,
    fontSize: 13,
    fontWeight: 500,
  })
}
