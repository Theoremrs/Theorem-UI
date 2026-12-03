/**
 * Direct-manipulation probe / gate instrument component over real
 * `scenerystack@3.0.0` (`Node`, `Circle`, `Path`, `Rectangle`, `Text`,
 * `RichDragListener`, `FireListener`, `KeyboardListener`, `Property`,
 * `DerivedProperty`, `Bounds2`, `Vector2`, `Shape`, `Tandem`).
 *
 * Satisfies TR-26 / AC-26 / P-08:
 * - Renders a real draggable Scenery gate/crosshair + live readout card displaying
 *   canonical value, unit, sampling state, and explicit model assumption.
 * - Reads strictly from `MeasurementInstrument` + `ReadingSite` (canonical model/run
 *   observations, NEVER fabricated from pixels).
 * - Uses real `RichDragListener` to position the gate in domain space, `FireListener`
 *   to toggle `instrument.arm()` / `instrument.stop(site)`, and `KeyboardListener`
 *   to step through historical moments and toggle sampling from the keyboard.
 */
import { useEffect } from 'react'
import { DerivedProperty, Property } from 'scenerystack/axon'
import { Bounds2, Vector2 } from 'scenerystack/dot'
import { Shape } from 'scenerystack/kite'
import {
  Circle,
  FireListener,
  KeyboardListener,
  Node,
  Path,
  Rectangle,
  RichDragListener,
  Text,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import { format } from '@theorem/sdk'
import type {
  InstrumentLook,
  Measurement,
  MeasurementInstrument,
  ReadingSite,
  SamplingState,
} from '@theorem/sdk'
import {
  detachNodeFromDisplay,
  markInstanceDisposed,
  registerInputListenerInstance,
  registerNodeInstance,
  registerOwnedResource,
  registerSceneryBinding,
  updateBindingFeedback,
} from '../registry'
import { useScenerySurface } from '../surface'
import type { ScenerySurfaceHandle } from '../surface'

export interface ProbePosition {
  x: number
  y: number
}

export interface SceneryProbeGateOptions<TValue = number> {
  surface: ScenerySurfaceHandle
  parent?: Node
  /** Canonical measurement instrument (`@theorem/sdk`). */
  instrument: MeasurementInstrument<TValue>
  /** Canonical reading site (`{ run, construction }`) or getter returning current site. */
  site: ReadingSite | (() => ReadingSite)
  /** Initial domain-space gate position (default: `{ x: 0, y: 0 }`). */
  initialPosition?: ProbePosition
  /** Optional model-space drag bounds for positioning the probe gate. */
  dragBounds?: Bounds2 | null
  /** Optional callback whenever the gate is repositioned in domain space. */
  onPositionChange?: (position: ProbePosition) => void
  /** Called whenever sampling state or displayed measurement changes. */
  onLookChange?: (look: InstrumentLook<TValue>) => void
  /** Gate line half-height in CSS pixels (default: 44). */
  gateHalfHeight?: number
  /** Accent color (default: '#0ea5e9'). */
  accent?: string
}

export interface SceneryProbeGateInstance<TValue = number> {
  readonly subjectId: string
  readonly instrumentId: string
  readonly node: Node
  readonly nodeInstanceId: string
  readonly dragListener: RichDragListener
  readonly toggleListener: FireListener
  readonly keyboardListener: KeyboardListener<
    readonly ['space', 'enter', 'pageUp', 'pageDown', 'home', 'end']
  >
  readonly listenerInstanceIds: ReadonlyArray<string>
  /** Gate placement in domain coordinates (view/placement projection). */
  readonly positionProperty: Property<Vector2>
  /** Current readout line text (`value unit (assumption)`). */
  readonly readoutProperty: Property<string>
  /** Current sampling state (`sampling | reading | stopped | idle`). */
  readonly samplingStateProperty: Property<SamplingState>
  /** Current `InstrumentLook` read strictly from `MeasurementInstrument`. */
  look: () => InstrumentLook<TValue>
  /** All canonical measurements supported by the run right now. */
  readings: () => ReadonlyArray<Measurement<TValue>>
  /** Currently inspected measurement (latest by default, or selected historical moment). */
  inspectedReading: () => Measurement<TValue> | undefined
  /** Arms the instrument so live observations resume. */
  arm: () => InstrumentLook<TValue>
  /** Stops/freezes the instrument at the current canonical site snapshot. */
  stop: () => InstrumentLook<TValue>
  /** Toggles between armed and stopped. */
  toggleSampling: () => InstrumentLook<TValue>
  /** Inspects a specific historical reading index (0 = oldest). */
  inspectMoment: (index: number) => Measurement<TValue> | undefined
  /** Returns inspection focus to the newest reading. */
  inspectLatest: () => Measurement<TValue> | undefined
  /** Repositions the gate in domain coordinates. */
  moveGateTo: (x: number, y: number) => Vector2
  sync: () => void
  dispose: () => void
}

const STATE_BADGE_COLORS: Record<SamplingState, string> = {
  reading: '#10b981',
  sampling: '#0ea5e9',
  stopped: '#f59e0b',
  idle: '#64748b',
}

function isDarkSurface(): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  return (
    root.classList.contains('dark') ||
    root.dataset.theme === 'dark' ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      !root.classList.contains('light') &&
      root.dataset.theme !== 'light' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches)
  )
}

export function createSceneryProbeGate<TValue = number>(
  options: SceneryProbeGateOptions<TValue>,
): SceneryProbeGateInstance<TValue> {
  const {
    surface,
    instrument: inst,
    site: siteOrGetter,
    initialPosition = { x: 0, y: 0 },
    dragBounds = null,
    onPositionChange,
    onLookChange,
    gateHalfHeight = 44,
    accent = '#0ea5e9',
  } = options

  const parent = options.parent ?? surface.root
  const resolveSite = (): ReadingSite =>
    typeof siteOrGetter === 'function' ? siteOrGetter() : siteOrGetter

  const positionProperty = new Property<Vector2>(
    new Vector2(initialPosition.x, initialPosition.y),
  )
  const dragBoundsProperty = new Property<Bounds2 | null>(dragBounds)
  const readoutProperty = new Property<string>('—')
  const samplingStateProperty = new Property<SamplingState>('idle')
  const inspectedIndexProperty = new Property<number | null>(null)
  const statusLabelProperty = new DerivedProperty(
    [samplingStateProperty],
    (s: SamplingState) => (s === 'stopped' || s === 'idle' ? 'Arm' : 'Freeze'),
  )

  const propIds = [
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
  ]

  // Build real Scenery probe gate + readout card + toggle button.
  const gateShape = new Shape()
    .moveTo(0, -gateHalfHeight)
    .lineTo(0, gateHalfHeight)
    .moveTo(-10, 0)
    .lineTo(10, 0)

  const gatePath = new Path(gateShape, {
    stroke: accent,
    lineWidth: 2,
    lineDash: [5, 3],
    pickable: false,
  })
  const crosshairHandle = new Circle(9, {
    fill: '#ffffff',
    stroke: accent,
    lineWidth: 2.5,
    cursor: 'grab',
  })

  const dark = isDarkSurface()
  const titleText = new Text(inst.declaration.name, {
    font: '700 11px ui-sans-serif, system-ui, sans-serif',
    fill: dark ? '#f1f5f9' : '#0f172a',
    left: 10,
    top: 8,
  })
  const stateBadge = new Text('idle', {
    font: '600 10px ui-monospace, SFMono-Regular, Menlo, monospace',
    fill: dark ? '#94a3b8' : '#64748b',
    left: 10,
    top: 24,
  })
  const valueText = new Text('—', {
    font: '700 13px ui-monospace, SFMono-Regular, Menlo, monospace',
    fill: dark ? '#f8fafc' : '#0f172a',
    left: 10,
    top: 38,
  })
  const assumptionText = new Text(
    inst.declaration.assumes ? `Assumes: ${inst.declaration.assumes}` : '',
    {
      font: '500 10px ui-sans-serif, system-ui, sans-serif',
      fill: dark ? '#94a3b8' : '#475569',
      maxWidth: 236,
      left: 10,
      top: 56,
    },
  )

  const toggleBtnBg = new Rectangle(0, 0, 56, 22, 5, 5, {
    fill: dark ? 'rgba(148, 163, 184, 0.16)' : '#e2e8f0',
    stroke: dark ? 'rgba(148, 163, 184, 0.3)' : '#94a3b8',
    lineWidth: 1,
  })
  const toggleBtnLabel = new Text(statusLabelProperty.value, {
    font: '600 10px ui-sans-serif, system-ui, sans-serif',
    fill: dark ? '#e2e8f0' : '#0f172a',
    centerX: 28,
    centerY: 11,
  })
  const toggleButton = new Node({
    children: [toggleBtnBg, toggleBtnLabel],
    cursor: 'pointer',
    tagName: 'button',
    accessibleName: `Toggle sampling for ${inst.declaration.name}`,
    left: 10,
    top: 74,
  })

  const cardBg = new Rectangle(0, 0, 210, 104, 8, 8, {
    fill: dark ? 'rgba(20, 23, 30, 0.88)' : 'rgba(255, 255, 255, 0.92)',
    stroke: dark ? 'rgba(148, 163, 184, 0.22)' : '#cbd5e1',
    lineWidth: 1.25,
  })
  const cardNode = new Node({
    children: [
      cardBg,
      titleText,
      stateBadge,
      valueText,
      assumptionText,
      toggleButton,
    ],
    left: 16,
    top: -52,
  })

  const statusPdomNode = new Node({
    tagName: 'p',
    innerContent: `${inst.declaration.name}: idle`,
    pickable: false,
  })

  const rootNode = new Node({
    children: [gatePath, crosshairHandle, cardNode, statusPdomNode],
    tagName: 'div',
    focusable: true,
    ariaRole: 'region',
    accessibleName: `${inst.declaration.name} probe (${inst.declaration.unit})`,
  })
  parent.addChild(rootNode)

  const rootNodeInstanceId = registerNodeInstance(rootNode, surface.artifactId, {
    subjectId: inst.declaration.subject.id,
    displayInstanceId: surface.displayInstanceId,
  })
  const toggleNodeInstanceId = registerNodeInstance(
    toggleButton,
    surface.artifactId,
    {
      subjectId: inst.declaration.subject.id,
      displayInstanceId: surface.displayInstanceId,
    },
  )

  let disposed = false

  const positionCardInsideViewport = (cardWidth: number) => {
    const vp = surface.transform.viewport
    const preferredRightX = rootNode.x + 16
    const maxLocalX = vp.width - cardWidth - 12 - rootNode.x
    const minLocalX = 12 - rootNode.x
    let localX = 16
    if (preferredRightX + cardWidth > vp.width - 12) {
      // Flip to the left of the gate if room, otherwise clamp within viewport
      const flipLeftX = -16 - cardWidth
      localX =
        rootNode.x + flipLeftX >= 12
          ? flipLeftX
          : Math.max(minLocalX, Math.min(maxLocalX, localX))
    }
    const minLocalY = 12 - rootNode.y
    const maxLocalY = vp.height - 116 - rootNode.y
    const localY = Math.max(minLocalY, Math.min(maxLocalY, -52))
    cardNode.x = localX
    cardNode.y = localY
  }

  const updateGateTranslation = (pos: Vector2) => {
    if (disposed || surface.disposed) return
    const viewPt = surface.transform.modelToView(pos)
    rootNode.setTranslation(viewPt.x, viewPt.y)
    positionCardInsideViewport(cardBg.rectWidth)
    surface.renderNow()
  }

  const sync = (): InstrumentLook<TValue> => {
    const site = resolveSite()
    const currentLook = inst.look(site)
    if (disposed || surface.disposed) return currentLook

    const allReadings = inst.observe(site)
    const idx = inspectedIndexProperty.value
    const displayed =
      idx !== null && idx >= 0 && idx < allReadings.length
        ? allReadings[idx]
        : currentLook.latest

    samplingStateProperty.value = currentLook.sampling
    const readout = displayed
      ? `${format(displayed.value)} ${currentLook.unit}${
          idx !== null && idx < allReadings.length - 1
            ? ` [@${displayed.at.index}]`
            : ''
        }`
      : `— ${currentLook.unit}`
    readoutProperty.value = readout

    stateBadge.string = `${currentLook.sampling} (${currentLook.readings} readings)`
    stateBadge.fill = STATE_BADGE_COLORS[currentLook.sampling]
    valueText.string = readout
    assumptionText.string = currentLook.assumes
      ? `Assumes: ${currentLook.assumes}`
      : ''

    const cardWidth = Math.min(
      Math.max(204, surface.transform.viewport.width - 24),
      Math.max(
        196,
        titleText.width + 20,
        valueText.width + 20,
        assumptionText.width + 20,
      ),
    )
    cardBg.setRect(0, 0, cardWidth, 104, 8, 8)
    positionCardInsideViewport(cardWidth)
    toggleBtnLabel.string = statusLabelProperty.value
    toggleBtnLabel.centerX = 28

    const accessibleSummary = currentLook.words
      ? `${currentLook.name}: ${currentLook.words} [${currentLook.sampling}]`
      : `${currentLook.name}: ${readout} [${currentLook.sampling}]`
    statusPdomNode.innerContent = accessibleSummary

    updateBindingFeedback(rootNodeInstanceId, {
      instrumentId: inst.declaration.id,
      sampling: currentLook.sampling,
      readings: currentLook.readings,
      latestValue: displayed?.value,
      unit: currentLook.unit,
      assumes: currentLook.assumes,
      position: { x: positionProperty.value.x, y: positionProperty.value.y },
    })
    onLookChange?.(currentLook)
    surface.renderNow()
    return currentLook
  }

  const posLink = (pos: Vector2) => {
    if (disposed) return
    updateGateTranslation(pos)
    onPositionChange?.({ x: pos.x, y: pos.y })
  }
  positionProperty.link(posLink)

  const arm = () => {
    inst.arm()
    inspectedIndexProperty.value = null
    return sync()
  }

  const stop = () => {
    inst.stop(resolveSite())
    return sync()
  }

  const toggleSampling = () => (inst.sampling ? stop() : arm())

  const inspectMoment = (index: number): Measurement<TValue> | undefined => {
    const all = inst.observe(resolveSite())
    if (all.length === 0) return undefined
    const clamped = Math.max(0, Math.min(all.length - 1, Math.trunc(index)))
    inspectedIndexProperty.value = clamped
    sync()
    return all[clamped]
  }

  const inspectLatest = (): Measurement<TValue> | undefined => {
    inspectedIndexProperty.value = null
    const all = inst.observe(resolveSite())
    sync()
    return all.at(-1)
  }

  const moveGateTo = (x: number, y: number): Vector2 => {
    const raw = new Vector2(x, y)
    const next = dragBounds ? dragBounds.closestPointTo(raw) : raw
    positionProperty.value = next
    return next
  }

  const dragListener = new RichDragListener({
    positionProperty,
    transform: surface.transform.toTransform3(),
    dragBoundsProperty,
    translateNode: false,
    tandem: Tandem.OPT_OUT,
    drag: () => {
      if (!disposed) sync()
    },
  })

  const toggleListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) toggleSampling()
    },
  })

  const keyList = [
    'space',
    'enter',
    'pageUp',
    'pageDown',
    'home',
    'end',
  ] as const

  const keyboardListener = new KeyboardListener({
    keys: keyList,
    fire: (_event, keysPressed) => {
      if (disposed) return
      if (keysPressed === 'space' || keysPressed === 'enter') {
        toggleSampling()
        return
      }
      const all = inst.observe(resolveSite())
      if (all.length === 0) return
      const cur = inspectedIndexProperty.value ?? all.length - 1
      if (keysPressed === 'pageUp') inspectMoment(cur - 1)
      else if (keysPressed === 'pageDown') inspectMoment(cur + 1)
      else if (keysPressed === 'home') inspectMoment(0)
      else if (keysPressed === 'end') inspectLatest()
    },
  })

  crosshairHandle.addInputListener(dragListener)
  toggleButton.addInputListener(toggleListener)
  rootNode.addInputListener(keyboardListener)

  const dragListenerId = registerInputListenerInstance(
    dragListener,
    surface.artifactId,
    rootNodeInstanceId,
  )
  const toggleListenerId = registerInputListenerInstance(
    toggleListener,
    surface.artifactId,
    toggleNodeInstanceId,
  )
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    rootNodeInstanceId,
  )

  for (const listenerId of [dragListenerId, toggleListenerId, keyListenerId]) {
    registerSceneryBinding({
      artifactId: surface.artifactId,
      subjectId: inst.declaration.subject.id,
      operationOrReadId: `instrument:${inst.declaration.id}`,
      sceneNodeInstanceId: rootNodeInstanceId,
      inputListenerInstanceId: listenerId,
      displayInstanceId: surface.displayInstanceId,
      role: 'probe',
    })
  }

  const subIds = [
    registerOwnedResource('subscription', surface.artifactId),
    registerOwnedResource('subscription', surface.artifactId),
  ]
  const unsubConstruction = resolveSite().construction.subscribe(() => sync())
  const unsubTransform = surface.transform.subscribe(() =>
    updateGateTranslation(positionProperty.value),
  )

  updateGateTranslation(positionProperty.value)
  sync()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    unsubConstruction()
    unsubTransform()
    for (const id of subIds) markInstanceDisposed(id)

    if (crosshairHandle.hasInputListener(dragListener)) {
      crosshairHandle.removeInputListener(dragListener)
    }
    if (toggleButton.hasInputListener(toggleListener)) {
      toggleButton.removeInputListener(toggleListener)
    }
    if (rootNode.hasInputListener(keyboardListener)) {
      rootNode.removeInputListener(keyboardListener)
    }
    try {
      dragListener.dispose()
      toggleListener.dispose()
      keyboardListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(dragListenerId)
    markInstanceDisposed(toggleListenerId)
    markInstanceDisposed(keyListenerId)

    positionProperty.unlink(posLink)
    try {
      statusLabelProperty.dispose()
      inspectedIndexProperty.dispose()
      samplingStateProperty.dispose()
      readoutProperty.dispose()
      dragBoundsProperty.dispose()
      positionProperty.dispose()
    } catch {
      // Ignore already disposed properties.
    }
    for (const id of propIds) markInstanceDisposed(id)

    detachNodeFromDisplay(surface.displayInstanceId, toggleNodeInstanceId)
    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed children.
    }
    markInstanceDisposed(toggleNodeInstanceId)
    markInstanceDisposed(rootNodeInstanceId)
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    subjectId: inst.declaration.subject.id,
    instrumentId: inst.declaration.id,
    node: rootNode,
    nodeInstanceId: rootNodeInstanceId,
    dragListener,
    toggleListener,
    keyboardListener,
    listenerInstanceIds: [dragListenerId, toggleListenerId, keyListenerId],
    positionProperty,
    readoutProperty,
    samplingStateProperty,
    look: () => inst.look(resolveSite()),
    readings: () => inst.observe(resolveSite()),
    inspectedReading: () => {
      const all = inst.observe(resolveSite())
      const idx = inspectedIndexProperty.value
      return idx !== null && idx >= 0 && idx < all.length
        ? all[idx]
        : all.at(-1)
    },
    arm,
    stop,
    toggleSampling,
    inspectMoment,
    inspectLatest,
    moveGateTo,
    sync: () => {
      sync()
    },
    dispose,
  }
}

export type SceneryProbeGateProps<TValue = number> = Omit<
  SceneryProbeGateOptions<TValue>,
  'surface'
> & {
  onReady?: (handle: SceneryProbeGateInstance<TValue>) => void
}

export function SceneryProbeGate<TValue = number>(
  props: SceneryProbeGateProps<TValue>,
): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryProbeGate({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.instrument])
  return null
}
