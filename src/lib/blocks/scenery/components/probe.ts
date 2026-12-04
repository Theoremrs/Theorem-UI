/**
 * Direct-manipulation probe / gate instrument component over real
 * `scenerystack@3.0.0` (`Node`, `Circle`, `Path`, `Rectangle`, `Text`,
 * `RichDragListener`, `FireListener`, `KeyboardListener`, `Property`,
 * `BooleanProperty`, `DerivedProperty`, `Bounds2`, `Vector2`, `Shape`,
 * `Tandem`) and shared screen-sized `RectangularPushButton` controls.
 *
 * Satisfies TR-26 / AC-26 / P-08 and Immersive 1.1 framing/controls:
 * - Compact by default: shows a clean screen-sized pill (`name + value + unit`)
 *   anchored near the measured subject without competing with the workspace.
 * - Expands via click, touch, or keyboard to reveal sampling state, explicit
 *   model assumption, and Freeze/Arm + Hide controls built on real
 *   `scenerystack/sun` `RectangularPushButton`s.
 * - Exclusion-aware placement via `placeSceneryOverlay` + `surface.exclusions`
 *   so neither the compact pill nor expanded card covers the active subject,
 *   memory choices, or floating composer.
 * - Reads strictly from `MeasurementInstrument` + `ReadingSite` (canonical
 *   model/run observations, NEVER fabricated from pixels).
 */
import '../init'
import { useEffect } from 'react'
import { BooleanProperty, DerivedProperty, Property } from 'scenerystack/axon'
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
  SCENERY_CONTROL_TOKENS,
  controlTargetHeight,
  detectSurfaceDarkTheme,
  placeSceneryOverlay,
} from '../layout'
import type { SceneryOverlayAnchor, SceneryRect } from '../layout'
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
import { createSceneryActionButton } from './controls'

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
  /** Whether the full instrument details card starts open (default: false — compact pill). */
  initiallyExpanded?: boolean
  /** Optional stage-space obstacles (e.g. subject board, memory choices) to avoid. */
  avoidRects?: () => ReadonlyArray<SceneryRect>
  /** Preferred overlay anchor relative to the probe gate (default: `'subject-right'`). */
  preferredAnchor?: SceneryOverlayAnchor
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
    readonly ['space', 'enter', 'pageUp', 'pageDown', 'home', 'end', 'escape']
  >
  readonly listenerInstanceIds: ReadonlyArray<string>
  /** Gate placement in domain coordinates (view/placement projection). */
  readonly positionProperty: Property<Vector2>
  /** Current readout line text (`value unit`). */
  readonly readoutProperty: Property<string>
  /** Current sampling state (`sampling | reading | stopped | idle`). */
  readonly samplingStateProperty: Property<SamplingState>
  /** Whether the detailed probe instrument card is expanded (presentation-only). */
  readonly expandedProperty: BooleanProperty
  /** Opens or collapses the detailed probe instrument card without mutating canonical state. */
  setExpanded: (expanded: boolean) => void
  /** Toggles between compact pill and expanded probe card. */
  toggleExpanded: () => void
  /** Current stage-space bounding box of the visible probe pill or card. */
  boundsRect: () => SceneryRect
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

function tryFocus(node: Node): void {
  try {
    if (node.visible && node.focusable && typeof node.focus === 'function') {
      node.focus()
    }
  } catch {
    // Safe no-op in headless environments.
  }
}

export function createSceneryProbeGate<TValue = number>(
  options: SceneryProbeGateOptions<TValue>,
): SceneryProbeGateInstance<TValue> {
  if (!options?.surface) {
    throw new Error('createSceneryProbeGate requires `surface` (a ScenerySurfaceHandle).')
  }
  if (!options.instrument || typeof options.instrument.look !== 'function') {
    throw new Error(
      'createSceneryProbeGate requires `instrument` (a MeasurementInstrument from @theorem/sdk `instrument(...)`).',
    )
  }
  if (!options.site) {
    throw new Error(
      'createSceneryProbeGate requires `site` (`{ construction }` or `() => ({ construction })`).',
    )
  }
  const {
    surface,
    instrument: inst,
    site: siteOrGetter,
    initialPosition = { x: 0, y: 0 },
    dragBounds = null,
    initiallyExpanded = false,
    avoidRects,
    preferredAnchor = 'subject-right',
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
  const expandedProperty = new BooleanProperty(initiallyExpanded)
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
    registerOwnedResource('property', surface.artifactId),
  ]

  // Build real Scenery probe gate crosshair.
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

  const dark = detectSurfaceDarkTheme()
  const surfaceFill = dark
    ? 'rgba(15, 23, 42, 0.90)'
    : 'rgba(255, 255, 255, 0.94)'
  const surfaceStroke = dark
    ? 'rgba(148, 163, 184, 0.28)'
    : 'rgba(148, 163, 184, 0.48)'

  // Compact live reading pill (default presentation).
  const initialTargetH = controlTargetHeight(surface.transform.viewport.width)
  const pillBg = new Rectangle(0, 0, 156, initialTargetH, 19, 19, {
    fill: surfaceFill,
    stroke: surfaceStroke,
    lineWidth: 1.25,
  })
  const pillStatusDot = new Circle(4.5, {
    fill: STATE_BADGE_COLORS.idle,
    pickable: false,
  })
  const pillNameText = new Text(inst.declaration.name, {
    font: `600 ${SCENERY_CONTROL_TOKENS.metaFontPx}px ui-sans-serif, system-ui, sans-serif`,
    fill: dark ? '#94a3b8' : '#475569',
    pickable: false,
  })
  const pillValueText = new Text('—', {
    font: `700 ${SCENERY_CONTROL_TOKENS.readoutFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`,
    fill: dark ? '#f8fafc' : '#0f172a',
    pickable: false,
  })
  const pillNode = new Node({
    children: [pillBg, pillStatusDot, pillNameText, pillValueText],
    cursor: 'pointer',
    tagName: 'button',
    accessibleName: `${inst.declaration.name} reading. Activate to inspect details.`,
  })

  // Expanded probe instrument details card.
  const cardBg = new Rectangle(0, 0, 260, 156, 12, 12, {
    fill: surfaceFill,
    stroke: surfaceStroke,
    lineWidth: 1.25,
    pickable: false,
  })
  const titleText = new Text(inst.declaration.name, {
    font: `700 ${SCENERY_CONTROL_TOKENS.secondaryFontPx}px ui-sans-serif, system-ui, sans-serif`,
    fill: dark ? '#f1f5f9' : '#0f172a',
    left: 14,
    top: 12,
    pickable: false,
  })
  const stateBadge = new Text('idle', {
    font: `600 ${SCENERY_CONTROL_TOKENS.metaFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`,
    fill: dark ? '#94a3b8' : '#64748b',
    left: 14,
    top: 32,
    pickable: false,
  })
  const valueText = new Text('—', {
    font: `700 ${SCENERY_CONTROL_TOKENS.readoutFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`,
    fill: dark ? '#f8fafc' : '#0f172a',
    left: 14,
    top: 52,
    pickable: false,
  })
  const assumptionText = new Text(
    inst.declaration.assumes ? `Assumes: ${inst.declaration.assumes}` : '',
    {
      font: `500 ${SCENERY_CONTROL_TOKENS.metaFontPx}px ui-sans-serif, system-ui, sans-serif`,
      fill: dark ? '#94a3b8' : '#475569',
      left: 14,
      top: 74,
      pickable: false,
    },
  )

  const expandedCardNode = new Node({
    children: [cardBg, titleText, stateBadge, valueText, assumptionText],
    visible: initiallyExpanded,
  })

  const cardNode = new Node({
    children: [pillNode, expandedCardNode],
    left: 16,
    top: -19,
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
  const pillNodeInstanceId = registerNodeInstance(pillNode, surface.artifactId, {
    subjectId: inst.declaration.subject.id,
    displayInstanceId: surface.displayInstanceId,
  })

  let disposed = false
  let currentCardW = 156
  let currentCardH = initialTargetH
  let lastCardStagePos: { x: number; y: number } | null = null

  const toggleListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) toggleSampling()
    },
  })

  const freezeBtn = createSceneryActionButton({
    surface,
    parent: expandedCardNode,
    label: statusLabelProperty.value,
    accessibleName: `Toggle sampling for ${inst.declaration.name}`,
    emphasis: 'secondary',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    subjectId: inst.declaration.subject.id,
    onPress: () => {
      if (!disposed) toggleListener.fire(null)
    },
  })

  const collapseBtn = createSceneryActionButton({
    surface,
    parent: expandedCardNode,
    label: 'Hide',
    accessibleName: `Collapse ${inst.declaration.name} details`,
    emphasis: 'ghost',
    icon: 'close',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    subjectId: inst.declaration.subject.id,
    onPress: () => {
      if (!disposed) {
        setExpanded(false)
        tryFocus(pillNode)
      }
    },
  })

  const pillExpandListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) {
        setExpanded(true)
        freezeBtn.focus()
      }
    },
  })
  pillNode.addInputListener(pillExpandListener)

  const placeOverlayCard = (resetSticky = false) => {
    if (disposed || surface.disposed) return
    const vp = surface.transform.viewport
    const gateSubjectRect: SceneryRect = {
      x: rootNode.x - 16,
      y: rootNode.y - 16,
      width: 32,
      height: 32,
    }
    const placed = placeSceneryOverlay({
      viewport: vp,
      size: { width: currentCardW, height: currentCardH },
      exclusions: surface.exclusions,
      obstacles: avoidRects?.() ?? [],
      subjectRect: gateSubjectRect,
      composerRect: surface.composerRect,
      preferredAnchor,
      previous: resetSticky ? null : lastCardStagePos,
    })
    lastCardStagePos = { x: placed.x, y: placed.y }
    cardNode.x = placed.x - rootNode.x
    cardNode.y = placed.y - rootNode.y
  }

  const layoutPresentation = (resetSticky = false) => {
    if (disposed || surface.disposed) return
    const vp = surface.transform.viewport
    const targetH = controlTargetHeight(vp.width)
    const maxCardWidth = Math.max(
      180,
      Math.min(320, vp.width - SCENERY_CONTROL_TOKENS.edgeInsetPx * 2),
    )
    const expanded = expandedProperty.value

    pillNode.visible = !expanded
    expandedCardNode.visible = expanded

    freezeBtn.setMinHeight(targetH)
    collapseBtn.setMinHeight(targetH)
    freezeBtn.setLabel(statusLabelProperty.value)

    if (!expanded) {
      const innerMaxW = Math.max(100, maxCardWidth - 36)
      pillNameText.maxWidth = Math.max(56, Math.floor(innerMaxW * 0.48))
      pillValueText.maxWidth = Math.max(64, Math.floor(innerMaxW * 0.56))
      pillStatusDot.centerX = 14
      pillStatusDot.centerY = targetH / 2
      pillNameText.left = 24
      pillNameText.centerY = targetH / 2
      pillValueText.left = pillNameText.right + 8
      pillValueText.centerY = targetH / 2
      currentCardW = Math.min(
        maxCardWidth,
        Math.max(120, Math.ceil(pillValueText.right + 14)),
      )
      currentCardH = targetH
      pillBg.setRect(
        0,
        0,
        currentCardW,
        currentCardH,
        Math.round(targetH / 2),
        Math.round(targetH / 2),
      )
    } else {
      const padX = 14
      const innerMaxW = Math.max(150, maxCardWidth - padX * 2)
      titleText.maxWidth = innerMaxW
      stateBadge.maxWidth = innerMaxW
      valueText.maxWidth = innerMaxW
      assumptionText.maxWidth = innerMaxW

      const hasAssumes = assumptionText.string.length > 0
      assumptionText.visible = hasAssumes
      const btnTop = hasAssumes ? 98 : 80
      freezeBtn.node.left = padX
      freezeBtn.node.top = btnTop
      collapseBtn.node.left = freezeBtn.node.right + SCENERY_CONTROL_TOKENS.gapPx
      collapseBtn.node.top = btnTop

      // Reflow second button onto next line if card would exceed viewport max width.
      let buttonsBottom = btnTop + Math.ceil(freezeBtn.node.height)
      let buttonsRight = collapseBtn.node.right
      if (collapseBtn.node.right + padX > maxCardWidth) {
        collapseBtn.node.left = padX
        collapseBtn.node.top = buttonsBottom + 8
        buttonsBottom = collapseBtn.node.top + Math.ceil(collapseBtn.node.height)
        buttonsRight = Math.max(freezeBtn.node.right, collapseBtn.node.right)
      }

      currentCardW = Math.min(
        maxCardWidth,
        Math.max(
          212,
          Math.ceil(titleText.width) + padX * 2,
          Math.ceil(stateBadge.width) + padX * 2,
          Math.ceil(valueText.width) + padX * 2,
          hasAssumes ? Math.ceil(assumptionText.width) + padX * 2 : 0,
          Math.ceil(buttonsRight) + padX,
        ),
      )
      currentCardH = buttonsBottom + 12
      cardBg.setRect(0, 0, currentCardW, currentCardH, 12, 12)
    }

    placeOverlayCard(resetSticky)
    surface.renderNow()
  }

  const updateGateTranslation = (pos: Vector2) => {
    if (disposed || surface.disposed) return
    const viewPt = surface.transform.modelToView(pos)
    rootNode.setTranslation(viewPt.x, viewPt.y)
    layoutPresentation(false)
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

    const stateColor = STATE_BADGE_COLORS[currentLook.sampling]
    pillStatusDot.fill = stateColor
    pillValueText.string = readout
    pillNode.accessibleName = `${currentLook.name}: ${readout} (${currentLook.sampling}). Activate to inspect details.`

    stateBadge.string = `${currentLook.sampling} (${currentLook.readings} readings)`
    stateBadge.fill = stateColor
    valueText.string = readout
    assumptionText.string = currentLook.assumes
      ? `Assumes: ${currentLook.assumes}`
      : ''

    layoutPresentation(false)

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
      expanded: expandedProperty.value,
      position: { x: positionProperty.value.x, y: positionProperty.value.y },
    })
    onLookChange?.(currentLook)
    surface.renderNow()
    return currentLook
  }

  const setExpanded = (expanded: boolean) => {
    if (disposed) return
    if (expandedProperty.value === expanded) return
    expandedProperty.value = expanded
    layoutPresentation(true)
  }

  const toggleExpanded = () => {
    setExpanded(!expandedProperty.value)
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

  const keyList = [
    'space',
    'enter',
    'pageUp',
    'pageDown',
    'home',
    'end',
    'escape',
  ] as const

  const keyboardListener = new KeyboardListener({
    keys: keyList,
    fire: (_event, keysPressed) => {
      if (disposed) return
      if (keysPressed === 'escape') {
        if (expandedProperty.value) {
          setExpanded(false)
          tryFocus(pillNode)
        }
        return
      }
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
  rootNode.addInputListener(keyboardListener)

  const dragListenerId = registerInputListenerInstance(
    dragListener,
    surface.artifactId,
    rootNodeInstanceId,
  )
  const toggleListenerId = registerInputListenerInstance(
    toggleListener,
    surface.artifactId,
    freezeBtn.nodeInstanceId,
  )
  const pillListenerId = registerInputListenerInstance(
    pillExpandListener,
    surface.artifactId,
    pillNodeInstanceId,
  )
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    rootNodeInstanceId,
  )

  for (const listenerId of [
    dragListenerId,
    toggleListenerId,
    pillListenerId,
    keyListenerId,
  ]) {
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
    registerOwnedResource('subscription', surface.artifactId),
  ]
  const unsubConstruction = resolveSite().construction.subscribe(() => sync())
  const unsubTransform = surface.transform.subscribe(() =>
    updateGateTranslation(positionProperty.value),
  )
  const unsubExclusions = surface.subscribeExclusions(() =>
    layoutPresentation(false),
  )

  updateGateTranslation(positionProperty.value)
  sync()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    unsubConstruction()
    unsubTransform()
    unsubExclusions()
    for (const id of subIds) markInstanceDisposed(id)

    if (crosshairHandle.hasInputListener(dragListener)) {
      crosshairHandle.removeInputListener(dragListener)
    }
    if (pillNode.hasInputListener(pillExpandListener)) {
      pillNode.removeInputListener(pillExpandListener)
    }
    if (rootNode.hasInputListener(keyboardListener)) {
      rootNode.removeInputListener(keyboardListener)
    }
    try {
      dragListener.dispose()
      toggleListener.dispose()
      pillExpandListener.dispose()
      keyboardListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(dragListenerId)
    markInstanceDisposed(toggleListenerId)
    markInstanceDisposed(pillListenerId)
    markInstanceDisposed(keyListenerId)

    freezeBtn.dispose()
    collapseBtn.dispose()

    positionProperty.unlink(posLink)
    try {
      statusLabelProperty.dispose()
      expandedProperty.dispose()
      inspectedIndexProperty.dispose()
      samplingStateProperty.dispose()
      readoutProperty.dispose()
      dragBoundsProperty.dispose()
      positionProperty.dispose()
    } catch {
      // Ignore already disposed properties.
    }
    for (const id of propIds) markInstanceDisposed(id)

    detachNodeFromDisplay(surface.displayInstanceId, pillNodeInstanceId)
    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed children.
    }
    markInstanceDisposed(pillNodeInstanceId)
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
    listenerInstanceIds: [
      dragListenerId,
      toggleListenerId,
      pillListenerId,
      keyListenerId,
    ],
    positionProperty,
    readoutProperty,
    samplingStateProperty,
    expandedProperty,
    setExpanded,
    toggleExpanded,
    boundsRect: () => ({
      x: rootNode.x + cardNode.x,
      y: rootNode.y + cardNode.y,
      width: currentCardW,
      height: currentCardH,
    }),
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
