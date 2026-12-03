/**
 * Direct-manipulation outcome comparison & baseline-keep component over real
 * `scenerystack@3.0.0` (`Node`, `Rectangle`, `Text`, `FireListener`,
 * `KeyboardListener`, `Property`, `Tandem`).
 *
 * Satisfies TR-26 / AC-26 / P-08:
 * - Renders a real interactive Scenery comparison bar/panel with Keep, Compare,
 *   and Clear buttons (each wired to real `FireListener` + `KeyboardListener`)
 *   and visible correspondence/delta rows showing signed difference, construction
 *   revision, and run identity.
 * - Backed strictly by `Comparison` (`@theorem/sdk`): kept historical outcomes
 *   retain their construction revision & runId even as the person keeps editing.
 */
import { useEffect } from 'react'
import { Property } from 'scenerystack/axon'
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

export interface SceneryCompareKeepOptions<TValue = number> {
  surface: ScenerySurfaceHandle
  parent?: Node
  /** Subject ID associated with this comparison surface (for provenance). */
  subjectId: string
  /** Optional pre-existing SDK `Comparison` instance (created automatically if omitted). */
  comparison?: Comparison<TValue>
  /** Reads current live measurements from canonical instruments/run when Keep or Compare is pressed. */
  readCurrentMeasurements: () => ReadonlyArray<Measurement<TValue>>
  /** Top-left panel position in CSS pixels (default: `{ x: 16, y: 16 }`). */
  position?: { x: number; y: number }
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
  readonly keyboardListener: KeyboardListener<readonly ['k', 'c', 'x', 'enter']>
  readonly listenerInstanceIds: ReadonlyArray<string>
  /** Human-readable summary line of the current comparison. */
  readonly summaryProperty: Property<string>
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

function makeButton(
  label: string,
  fill: string,
  textColor: string,
  accessibleName: string,
  stroke = 'rgba(15, 23, 42, 0.16)',
): { node: Node; bg: Rectangle; text: Text } {
  const text = new Text(label, {
    font: '600 11px ui-sans-serif, system-ui, sans-serif',
    fill: textColor,
    left: 10,
    top: 6,
  })
  const width = Math.max(64, text.width + 20)
  const bg = new Rectangle(0, 0, width, 24, 5, 5, {
    fill,
    stroke,
    lineWidth: 1,
  })
  text.centerX = width / 2
  text.centerY = 12
  const node = new Node({
    children: [bg, text],
    cursor: 'pointer',
    tagName: 'button',
    accessibleName,
  })
  return { node, bg, text }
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
  const {
    surface,
    subjectId,
    readCurrentMeasurements,
    position = { x: 16, y: 16 },
    title = 'Compare Outcomes',
    onChange,
  } = options

  const parent = options.parent ?? surface.root
  const comp = options.comparison ?? comparison<TValue>()

  const summaryProperty = new Property<string>('No outcome kept yet.')
  const propId = registerOwnedResource('property', surface.artifactId)

  const dark = isDarkSurface()
  const btnStroke = dark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.16)'
  const headerText = new Text(title, {
    font: '700 12px ui-sans-serif, system-ui, sans-serif',
    fill: dark ? '#f1f5f9' : '#0f172a',
    left: 12,
    top: 10,
  })
  const statusText = new Text('Baseline: —   |   Current: —', {
    font: '500 10px ui-monospace, SFMono-Regular, Menlo, monospace',
    fill: dark ? '#94a3b8' : '#475569',
    left: 12,
    top: 28,
  })

  const keepBtn = makeButton(
    'Keep Baseline',
    dark ? 'rgba(59, 130, 246, 0.22)' : '#dbeafe',
    dark ? '#93c5fd' : '#1e3a8a',
    'Keep current outcome as baseline',
    btnStroke,
  )
  const compareBtn = makeButton(
    'Compare',
    dark ? 'rgba(16, 185, 129, 0.22)' : '#dcfce7',
    dark ? '#6ee7b7' : '#14532d',
    'Compare current outcome against baseline',
    btnStroke,
  )
  const clearBtn = makeButton(
    'Clear',
    dark ? 'rgba(148, 163, 184, 0.14)' : '#f1f5f9',
    dark ? '#cbd5e1' : '#334155',
    'Clear unkept comparison side',
    btnStroke,
  )

  keepBtn.node.left = 12
  keepBtn.node.top = 46
  compareBtn.node.left = keepBtn.node.right + 8
  compareBtn.node.top = 46
  clearBtn.node.left = compareBtn.node.right + 8
  clearBtn.node.top = 46

  const rowsLayer = new Node({ x: 12, y: 80 })
  const panelBg = new Rectangle(0, 0, 320, 108, 8, 8, {
    fill: dark ? 'rgba(20, 23, 30, 0.88)' : 'rgba(255, 255, 255, 0.92)',
    stroke: dark ? 'rgba(148, 163, 184, 0.22)' : '#cbd5e1',
    lineWidth: 1.25,
  })

  const statusPdomNode = new Node({
    tagName: 'p',
    innerContent: summaryProperty.value,
    pickable: false,
  })

  const rootNode = new Node({
    children: [
      panelBg,
      headerText,
      statusText,
      keepBtn.node,
      compareBtn.node,
      clearBtn.node,
      rowsLayer,
      statusPdomNode,
    ],
    x: position.x,
    y: position.y,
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
  const keepNodeId = registerNodeInstance(keepBtn.node, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
  })
  const compareNodeId = registerNodeInstance(
    compareBtn.node,
    surface.artifactId,
    {
      subjectId,
      displayInstanceId: surface.displayInstanceId,
    },
  )
  const clearNodeId = registerNodeInstance(clearBtn.node, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
  })

  let disposed = false
  const rowNodes: Array<Text> = []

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

  const sync = () => {
    if (disposed || surface.disposed) return
    const currentLook = comp.look()
    const left = currentLook.sides.left
    const right = currentLook.sides.right

    const leftMeta = left
      ? `rev ${left.construction.revision} (${left.runs.map((r) => r.id).join(', ')})${currentLook.kept === 'left' ? ' ★' : ''}`
      : '—'
    const rightMeta = right
      ? `rev ${right.construction.revision} (${right.runs.map((r) => r.id).join(', ')})${currentLook.kept === 'right' ? ' ★' : ''}`
      : '—'
    statusText.string = `Baseline: ${leftMeta}   |   Current: ${rightMeta}`

    clearRows()
    let maxW = Math.max(
      320,
      statusText.width + 24,
      clearBtn.node.right + 12,
    )
    let yOffset = 0
    if (currentLook.differences.length === 0) {
      const empty = new Text('Press Keep Baseline to capture an outcome.', {
        font: '500 11px ui-sans-serif, system-ui, sans-serif',
        fill: dark ? '#94a3b8' : '#64748b',
        left: 0,
        top: 0,
      })
      rowsLayer.addChild(empty)
      rowNodes.push(empty)
      maxW = Math.max(maxW, empty.width + 24)
      yOffset = 18
    } else {
      for (const diff of currentLook.differences) {
        const line = new Text(formatDifferenceRow(diff), {
          font: '500 11px ui-monospace, SFMono-Regular, Menlo, monospace',
          fill: dark ? '#e2e8f0' : '#0f172a',
          left: 0,
          top: yOffset,
        })
        rowsLayer.addChild(line)
        rowNodes.push(line)
        maxW = Math.max(maxW, line.width + 24)
        yOffset += 18
      }
    }

    const totalH = Math.max(108, 86 + yOffset + 8)
    panelBg.setRect(0, 0, maxW, totalH, 8, 8)

    const summary = currentLook.words ?? 'No outcome kept yet.'
    summaryProperty.value = summary
    statusPdomNode.innerContent = `${title}: ${summary}`

    updateBindingFeedback(rootNodeInstanceId, {
      kept: currentLook.kept ?? null,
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
    sync()
    return held
  }

  const clearUnkept = (): boolean => {
    const releasedRight = comp.release('right')
    const releasedLeft = releasedRight ? false : comp.release('left')
    sync()
    return releasedRight || releasedLeft
  }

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

  const keyList = ['k', 'c', 'x', 'enter'] as const
  const keyboardListener = new KeyboardListener({
    keys: keyList,
    fire: (_event, keysPressed) => {
      if (disposed) return
      if (keysPressed === 'k') keepBaseline()
      else if (keysPressed === 'c' || keysPressed === 'enter') compareCurrent()
      else if (keysPressed === 'x') clearUnkept()
    },
  })

  keepBtn.node.addInputListener(keepListener)
  compareBtn.node.addInputListener(compareListener)
  clearBtn.node.addInputListener(clearListener)
  rootNode.addInputListener(keyboardListener)

  const keepListenerId = registerInputListenerInstance(
    keepListener,
    surface.artifactId,
    keepNodeId,
  )
  const compareListenerId = registerInputListenerInstance(
    compareListener,
    surface.artifactId,
    compareNodeId,
  )
  const clearListenerId = registerInputListenerInstance(
    clearListener,
    surface.artifactId,
    clearNodeId,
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

  sync()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    clearRows()

    if (keepBtn.node.hasInputListener(keepListener)) {
      keepBtn.node.removeInputListener(keepListener)
    }
    if (compareBtn.node.hasInputListener(compareListener)) {
      compareBtn.node.removeInputListener(compareListener)
    }
    if (clearBtn.node.hasInputListener(clearListener)) {
      clearBtn.node.removeInputListener(clearListener)
    }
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

    try {
      summaryProperty.dispose()
    } catch {
      // Ignore already disposed property.
    }
    markInstanceDisposed(propId)

    detachNodeFromDisplay(surface.displayInstanceId, keepNodeId)
    detachNodeFromDisplay(surface.displayInstanceId, compareNodeId)
    detachNodeFromDisplay(surface.displayInstanceId, clearNodeId)
    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed subtree.
    }
    markInstanceDisposed(keepNodeId)
    markInstanceDisposed(compareNodeId)
    markInstanceDisposed(clearNodeId)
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
