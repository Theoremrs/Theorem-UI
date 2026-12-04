/**
 * Direct-manipulation outcome comparison & baseline-keep component over real
 * `scenerystack@3.0.0` (`Node`, `Rectangle`, `Text`, `FireListener`,
 * `KeyboardListener`, `Property`, `BooleanProperty`, `Tandem`) and shared
 * screen-sized `RectangularPushButton` controls.
 *
 * Satisfies TR-26 / AC-26 / P-08 and Immersive 1.1 progressive disclosure:
 * - Keep-first default: before any outcome is kept, renders a single compact
 *   `Keep Outcome` button instead of an empty 3-button panel.
 * - Once a baseline is kept, exposes screen-sized `Keep`, `Compare`, and
 *   `Clear` controls plus expandable, viewport-clamped delta rows with
 *   construction revision and run identity intact.
 * - Exclusion-aware placement via `placeSceneryOverlay` + `surface.exclusions`
 *   so expanding comparison never covers the active subject or composer.
 * - Backed strictly by `Comparison` (`@theorem/sdk`).
 */
import '../init'
import { useEffect } from 'react'
import { BooleanProperty, Property } from 'scenerystack/axon'
import {
  FireListener,
  KeyboardListener,
  Node,
  Rectangle,
  Text,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import { comparison, format } from '@theorem/sdk'
import type {
  ComparedSide,
  Comparison,
  ComparisonLook,
  Difference,
  Measurement,
  SideName,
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

export interface SceneryCompareKeepOptions<TValue = number> {
  surface: ScenerySurfaceHandle
  parent?: Node
  /** Subject ID associated with this comparison surface (for provenance). */
  subjectId: string
  /** Optional pre-existing SDK `Comparison` instance (created automatically if omitted). */
  comparison?: Comparison<TValue>
  /** Reads current live measurements from canonical instruments/run when Keep or Compare is pressed. */
  readCurrentMeasurements: () => ReadonlyArray<Measurement<TValue>>
  /** Optional explicit starting position in CSS pixels; if omitted, uses `placeSceneryOverlay`. */
  position?: { x: number; y: number }
  /** Whether detailed comparison rows start expanded (default: false — Keep-first progressive disclosure). */
  initiallyExpanded?: boolean
  /** Optional stage-space obstacles (e.g. subject board, memory choices) to avoid. */
  avoidRects?: () => ReadonlyArray<SceneryRect>
  /** Preferred overlay anchor when auto-placed (default: `'bottom-start'`). */
  preferredAnchor?: SceneryOverlayAnchor
  /** Panel heading text (default: 'Compare Outcomes'). */
  title?: string
  onChange?: (look: ComparisonLook<TValue>) => void
}

export interface SceneryCompareKeepInstance<TValue = number> {
  readonly subjectId: string
  readonly node: Node
  readonly nodeInstanceId: string
  readonly comparison: Comparison<TValue>
  readonly keepListener: FireListener
  readonly compareListener: FireListener
  readonly clearListener: FireListener
  readonly keyboardListener: KeyboardListener<
    readonly ['k', 'c', 'x', 'enter', 'escape']
  >
  readonly listenerInstanceIds: ReadonlyArray<string>
  /** Human-readable summary line of the current comparison. */
  readonly summaryProperty: Property<string>
  /** Whether detailed comparison rows are expanded (presentation-only). */
  readonly expandedProperty: BooleanProperty
  /** Opens or collapses detailed comparison rows without mutating kept outcomes or provenance. */
  setExpanded: (expanded: boolean) => void
  /** Current stage-space bounding box of the compare button/panel. */
  boundsRect: () => SceneryRect
  /** Current SDK `ComparisonLook`. */
  look: () => ComparisonLook<TValue>
  /** Captures measurements as baseline (`left`) and marks `left` as kept. */
  keepBaseline: (
    measurements?: ReadonlyArray<Measurement<TValue>>,
  ) => ComparedSide<TValue> | undefined
  /** Captures measurements as comparison candidate (`right`) against the baseline. */
  compareCurrent: (
    measurements?: ReadonlyArray<Measurement<TValue>>,
  ) => ComparedSide<TValue> | undefined
  /** Releases the unkept side (`right` when `left` is kept, or any unkept side). */
  clearUnkept: () => boolean
  /** Holds explicit measurements on a named side (`left` | `right`). */
  holdSide: (
    side: SideName,
    measurements: ReadonlyArray<Measurement<TValue>>,
  ) => ComparedSide<TValue>
  sync: () => void
  dispose: () => void
}

function formatDifferenceRow<TValue>(diff: Difference<TValue>): string {
  const unit = diff.instrument.unit
  const leftStr = diff.left
    ? `${format(diff.left.value)} ${unit} [rev ${diff.left.construction}, ${diff.left.at.runId}]`
    : '—'
  const rightStr = diff.right
    ? `${format(diff.right.value)} ${unit} [rev ${diff.right.construction}, ${diff.right.at.runId}]`
    : '—'
  const deltaStr =
    diff.delta !== undefined
      ? `Δ ${diff.delta >= 0 ? '+' : ''}${format(diff.delta)} ${unit}${
          diff.share !== undefined
            ? ` (${diff.share >= 0 ? '+' : ''}${(diff.share * 100).toFixed(1)}%)`
            : ''
        }`
      : diff.same
        ? 'same'
        : 'pending'
  return `${diff.instrument.name}: ${leftStr} → ${rightStr} | ${deltaStr}`
}

export function createSceneryCompareKeep<TValue = number>(
  options: SceneryCompareKeepOptions<TValue>,
): SceneryCompareKeepInstance<TValue> {
  if (!options?.surface) {
    throw new Error('createSceneryCompareKeep requires `surface` (a ScenerySurfaceHandle).')
  }
  if (!options.subjectId) {
    throw new Error('createSceneryCompareKeep requires `subjectId` (string).')
  }
  if (typeof options.readCurrentMeasurements !== 'function') {
    throw new Error(
      'createSceneryCompareKeep requires `readCurrentMeasurements: () => Measurement[]` returning canonical measurements.',
    )
  }
  const {
    surface,
    subjectId,
    readCurrentMeasurements,
    position,
    initiallyExpanded = false,
    avoidRects,
    preferredAnchor = 'bottom-start',
    title = 'Compare Outcomes',
    onChange,
  } = options

  const parent = options.parent ?? surface.root
  const comp = options.comparison ?? comparison<TValue>()

  const summaryProperty = new Property<string>('No outcome kept yet.')
  const expandedProperty = new BooleanProperty(initiallyExpanded)
  const propIds = [
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
  ]

  const dark = detectSurfaceDarkTheme()
  const initialTargetH = controlTargetHeight(surface.transform.viewport.width)

  const panelBg = new Rectangle(0, 0, 152, initialTargetH + 12, 12, 12, {
    fill: dark ? 'rgba(15, 23, 42, 0.90)' : 'rgba(255, 255, 255, 0.94)',
    stroke: dark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.48)',
    lineWidth: 1.25,
    pickable: false,
  })
  const statusText = new Text('', {
    font: `500 ${SCENERY_CONTROL_TOKENS.metaFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`,
    fill: dark ? '#94a3b8' : '#475569',
    pickable: false,
    visible: false,
  })
  const rowsLayer = new Node({ visible: false })
  const buttonsLayer = new Node()

  const statusPdomNode = new Node({
    tagName: 'p',
    innerContent: summaryProperty.value,
    pickable: false,
  })

  const rootNode = new Node({
    children: [panelBg, buttonsLayer, statusText, rowsLayer, statusPdomNode],
    x: position?.x ?? SCENERY_CONTROL_TOKENS.edgeInsetPx,
    y: position?.y ?? SCENERY_CONTROL_TOKENS.edgeInsetPx,
    tagName: 'div',
    focusable: true,
    ariaRole: 'region',
    accessibleName: title,
  })
  parent.addChild(rootNode)

  const rootNodeInstanceId = registerNodeInstance(rootNode, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
  })

  let disposed = false
  const rowNodes: Array<Text> = []
  let panelWidth = 152
  let panelHeight = initialTargetH + 12
  let lastPlacement: { x: number; y: number } | null = position
    ? { x: position.x, y: position.y }
    : null

  const keepListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) keepBaseline()
    },
  })
  const compareListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) compareCurrent()
    },
  })
  const clearListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) clearUnkept()
    },
  })

  const keepBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Keep Outcome',
    accessibleName: 'Keep current outcome as baseline',
    emphasis: 'secondary',
    icon: 'spark',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    subjectId,
    onPress: () => {
      if (!disposed) keepListener.fire(null)
    },
  })
  const compareBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Compare',
    accessibleName: 'Compare current outcome against baseline',
    emphasis: 'primary',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    visible: false,
    subjectId,
    onPress: () => {
      if (!disposed) compareListener.fire(null)
    },
  })
  const clearBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Clear',
    accessibleName: 'Clear unkept comparison side',
    emphasis: 'ghost',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    visible: false,
    subjectId,
    onPress: () => {
      if (!disposed) clearListener.fire(null)
    },
  })
  const detailsBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Details',
    accessibleName: 'Toggle detailed comparison differences',
    emphasis: 'ghost',
    icon: 'chevron-down',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    visible: false,
    subjectId,
    onPress: () => {
      if (!disposed) {
        const next = !expandedProperty.value
        setExpanded(next)
        if (!next) detailsBtn.focus()
      }
    },
  })

  const clearRows = () => {
    for (const r of rowNodes) {
      try {
        r.dispose()
      } catch {
        // Ignore already disposed text.
      }
    }
    rowNodes.length = 0
    rowsLayer.removeAllChildren()
  }

  const placePanel = (resetSticky = false) => {
    if (disposed || surface.disposed) return
    const vp = surface.transform.viewport
    const placed = placeSceneryOverlay({
      viewport: vp,
      size: { width: panelWidth, height: panelHeight },
      exclusions: surface.exclusions,
      obstacles: avoidRects?.() ?? [],
      composerRect: surface.composerRect,
      preferredAnchor,
      previous: resetSticky ? null : lastPlacement,
    })
    lastPlacement = { x: placed.x, y: placed.y }
    rootNode.setTranslation(placed.x, placed.y)
  }

  const layoutPanel = (
    currentLook: ComparisonLook<TValue>,
    resetSticky = false,
  ) => {
    if (disposed || surface.disposed) return
    const vp = surface.transform.viewport
    const targetH = controlTargetHeight(vp.width)
    const pad = 8
    const gap = SCENERY_CONTROL_TOKENS.gapPx
    const maxPanelWidth = Math.max(
      180,
      Math.min(440, vp.width - SCENERY_CONTROL_TOKENS.edgeInsetPx * 2),
    )
    const maxRowWidth = Math.max(120, Math.min(360, vp.width - 52))

    keepBtn.setMinHeight(targetH)
    compareBtn.setMinHeight(targetH)
    clearBtn.setMinHeight(targetH)
    detailsBtn.setMinHeight(targetH)

    const left = currentLook.sides.left
    const right = currentLook.sides.right
    const hasBaseline = Boolean(left || right)
    const hasDiffs = currentLook.differences.length > 0

    // Keep-first mode: before any outcome is kept (and not explicitly forced open),
    // show only a single clean `Keep Outcome` button.
    const compactKeepOnly = !hasBaseline && !expandedProperty.value
    const wasCompareFocused = compareBtn.node.focused
    const wasClearFocused = clearBtn.node.focused
    const wasDetailsFocused = detailsBtn.node.focused

    keepBtn.setLabel(compactKeepOnly ? 'Keep Outcome' : 'Keep')
    keepBtn.setIcon(compactKeepOnly ? 'spark' : null)
    keepBtn.setVisible(true)
    compareBtn.setVisible(!compactKeepOnly)
    clearBtn.setVisible(!compactKeepOnly && hasBaseline)
    detailsBtn.setVisible(!compactKeepOnly && hasDiffs)
    detailsBtn.setLabel(expandedProperty.value ? 'Hide' : 'Details')
    detailsBtn.setIcon(expandedProperty.value ? 'chevron-up' : 'chevron-down')

    // Focus recovery when a focused button becomes hidden.
    if (
      (wasCompareFocused && !compareBtn.node.visible) ||
      (wasClearFocused && !clearBtn.node.visible) ||
      (wasDetailsFocused && !detailsBtn.node.visible)
    ) {
      keepBtn.focus()
    }

    const visibleBtns = [keepBtn, compareBtn, clearBtn, detailsBtn].filter(
      (b) => b.node.visible,
    )
    let curX = pad
    let curY = pad
    let rowMaxH = targetH
    let maxBtnRight = pad
    for (const btn of visibleBtns) {
      const bw = Math.ceil(btn.node.width)
      const bh = Math.ceil(btn.node.height)
      if (curX > pad && curX + bw > maxPanelWidth - pad) {
        curX = pad
        curY += rowMaxH + gap
        rowMaxH = bh
      }
      btn.node.left = curX
      btn.node.top = curY
      curX += bw + gap
      rowMaxH = Math.max(rowMaxH, bh)
      maxBtnRight = Math.max(maxBtnRight, curX - gap)
    }

    let contentBottom = curY + rowMaxH
    let contentMaxW = maxBtnRight + pad

    clearRows()

    if (compactKeepOnly) {
      statusText.visible = false
      rowsLayer.visible = false
    } else {
      const leftMeta = left
        ? `rev ${left.construction.revision} (${left.runs.map((r) => r.id).join(', ')})${currentLook.kept === 'left' ? ' ★' : ''}`
        : '—'
      const rightMeta = right
        ? `rev ${right.construction.revision} (${right.runs.map((r) => r.id).join(', ')})${currentLook.kept === 'right' ? ' ★' : ''}`
        : '—'
      statusText.string = `Baseline: ${leftMeta} | Current: ${rightMeta}`
      statusText.maxWidth = maxRowWidth
      statusText.left = pad
      statusText.top = contentBottom + 8
      statusText.visible = true
      contentBottom = Math.ceil(statusText.bottom)
      contentMaxW = Math.max(contentMaxW, Math.ceil(statusText.width) + pad * 2)

      if (hasDiffs && expandedProperty.value) {
        rowsLayer.visible = true
        rowsLayer.x = pad
        rowsLayer.y = contentBottom + 8
        let yOffset = 0
        for (const diff of currentLook.differences) {
          const line = new Text(formatDifferenceRow(diff), {
            font: `500 ${SCENERY_CONTROL_TOKENS.metaFontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`,
            fill: dark ? '#e2e8f0' : '#0f172a',
            maxWidth: maxRowWidth,
            left: 0,
            top: yOffset,
            pickable: false,
          })
          rowsLayer.addChild(line)
          rowNodes.push(line)
          contentMaxW = Math.max(contentMaxW, Math.ceil(line.width) + pad * 2)
          yOffset += 20
        }
        contentBottom = rowsLayer.y + yOffset
      } else {
        rowsLayer.visible = false
      }
    }

    panelWidth = Math.min(maxPanelWidth, Math.max(120, contentMaxW))
    panelHeight = Math.max(targetH + pad * 2, contentBottom + pad)
    panelBg.setRect(0, 0, panelWidth, panelHeight, 12, 12)
    placePanel(resetSticky)
  }

  const sync = () => {
    if (disposed || surface.disposed) return
    const currentLook = comp.look()
    const left = currentLook.sides.left
    const right = currentLook.sides.right

    layoutPanel(currentLook, false)

    const summary = currentLook.words ?? 'No outcome kept yet.'
    summaryProperty.value = summary
    statusPdomNode.innerContent = `${title}: ${summary}`

    updateBindingFeedback(rootNodeInstanceId, {
      kept: currentLook.kept ?? null,
      expanded: expandedProperty.value,
      leftRevision: left?.construction.revision ?? null,
      leftRuns: left?.runs ?? [],
      rightRevision: right?.construction.revision ?? null,
      rightRuns: right?.runs ?? [],
      differences: currentLook.differences.map((d) => ({
        comparable: d.comparable,
        delta: d.delta,
        share: d.share,
        same: d.same,
      })),
    })
    onChange?.(currentLook)
    surface.renderNow()
  }

  const setExpanded = (expanded: boolean) => {
    if (disposed) return
    if (expandedProperty.value === expanded) return
    expandedProperty.value = expanded
    layoutPanel(comp.look(), true)
    surface.renderNow()
  }

  const holdSide = (
    side: SideName,
    measurements: ReadonlyArray<Measurement<TValue>>,
  ): ComparedSide<TValue> => {
    const held = comp.hold(side, measurements)
    sync()
    return held
  }

  const keepBaseline = (
    measurements?: ReadonlyArray<Measurement<TValue>>,
  ): ComparedSide<TValue> | undefined => {
    const list = measurements ?? readCurrentMeasurements()
    if (list.length === 0) return undefined
    comp.hold('left', list)
    const kept = comp.keep('left')
    sync()
    return kept
  }

  const compareCurrent = (
    measurements?: ReadonlyArray<Measurement<TValue>>,
  ): ComparedSide<TValue> | undefined => {
    const list = measurements ?? readCurrentMeasurements()
    if (list.length === 0) return undefined
    const held = comp.hold('right', list)
    if (comp.look().differences.length > 0) {
      expandedProperty.value = true
    }
    sync()
    return held
  }

  const clearUnkept = (): boolean => {
    const releasedRight = comp.release('right')
    const releasedLeft = releasedRight ? false : comp.release('left')
    if (comp.look().differences.length === 0) {
      expandedProperty.value = false
    }
    sync()
    return releasedRight || releasedLeft
  }

  const keyList = ['k', 'c', 'x', 'enter', 'escape'] as const
  const keyboardListener = new KeyboardListener({
    keys: keyList,
    fire: (_event, keysPressed) => {
      if (disposed) return
      if (keysPressed === 'k') keepBaseline()
      else if (keysPressed === 'c' || keysPressed === 'enter') compareCurrent()
      else if (keysPressed === 'x') clearUnkept()
      else if (keysPressed === 'escape' && expandedProperty.value) {
        setExpanded(false)
        if (detailsBtn.node.visible) detailsBtn.focus()
        else keepBtn.focus()
      }
    },
  })
  rootNode.addInputListener(keyboardListener)

  const keepListenerId = registerInputListenerInstance(
    keepListener,
    surface.artifactId,
    keepBtn.nodeInstanceId,
  )
  const compareListenerId = registerInputListenerInstance(
    compareListener,
    surface.artifactId,
    compareBtn.nodeInstanceId,
  )
  const clearListenerId = registerInputListenerInstance(
    clearListener,
    surface.artifactId,
    clearBtn.nodeInstanceId,
  )
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    rootNodeInstanceId,
  )

  for (const listenerId of [
    keepListenerId,
    compareListenerId,
    clearListenerId,
    keyListenerId,
  ]) {
    registerSceneryBinding({
      artifactId: surface.artifactId,
      subjectId,
      operationOrReadId: 'comparison.keep',
      sceneNodeInstanceId: rootNodeInstanceId,
      inputListenerInstanceId: listenerId,
      displayInstanceId: surface.displayInstanceId,
      role: 'compare',
    })
  }

  const subIds = [
    registerOwnedResource('subscription', surface.artifactId),
    registerOwnedResource('subscription', surface.artifactId),
  ]
  const unsubTransform = surface.transform.subscribe(() => {
    layoutPanel(comp.look(), false)
    surface.renderNow()
  })
  const unsubExclusions = surface.subscribeExclusions(() => {
    layoutPanel(comp.look(), false)
    surface.renderNow()
  })

  sync()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    unsubTransform()
    unsubExclusions()
    for (const id of subIds) markInstanceDisposed(id)
    clearRows()

    if (rootNode.hasInputListener(keyboardListener)) {
      rootNode.removeInputListener(keyboardListener)
    }
    try {
      keepListener.dispose()
      compareListener.dispose()
      clearListener.dispose()
      keyboardListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(keepListenerId)
    markInstanceDisposed(compareListenerId)
    markInstanceDisposed(clearListenerId)
    markInstanceDisposed(keyListenerId)

    keepBtn.dispose()
    compareBtn.dispose()
    clearBtn.dispose()
    detailsBtn.dispose()

    try {
      expandedProperty.dispose()
      summaryProperty.dispose()
    } catch {
      // Ignore already disposed property.
    }
    for (const id of propIds) markInstanceDisposed(id)

    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed subtree.
    }
    markInstanceDisposed(rootNodeInstanceId)
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    subjectId,
    node: rootNode,
    nodeInstanceId: rootNodeInstanceId,
    comparison: comp,
    keepListener,
    compareListener,
    clearListener,
    keyboardListener,
    listenerInstanceIds: [
      keepListenerId,
      compareListenerId,
      clearListenerId,
      keyListenerId,
    ],
    summaryProperty,
    expandedProperty,
    setExpanded,
    boundsRect: () => ({
      x: rootNode.x,
      y: rootNode.y,
      width: panelWidth,
      height: panelHeight,
    }),
    look: () => comp.look(),
    keepBaseline,
    compareCurrent,
    clearUnkept,
    holdSide,
    sync,
    dispose,
  }
}

export type SceneryCompareKeepProps<TValue = number> = Omit<
  SceneryCompareKeepOptions<TValue>,
  'surface'
> & {
  onReady?: (handle: SceneryCompareKeepInstance<TValue>) => void
}

export function SceneryCompareKeep<TValue = number>(
  props: SceneryCompareKeepProps<TValue>,
): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryCompareKeep({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.subjectId])
  return null
}
