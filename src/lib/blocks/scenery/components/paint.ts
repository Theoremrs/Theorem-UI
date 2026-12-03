/**
 * Direct-manipulation region brush / cell grid painting component over real
 * `scenerystack@3.0.0` (`Node`, `Rectangle`, `Circle`, `DragListener`,
 * `KeyboardListener`, `Property`, `Bounds2`, `Vector2`, `Tandem`).
 *
 * Satisfies TR-26 / AC-26 / P-08:
 * - Renders an interactive `width x height` Scenery `Rectangle` cell grid +
 *   hover brush ring `Circle` + live stroke preview overlay.
 * - Uses exact segment-to-cell-center distance (`<= radius`) for stroke coverage.
 * - Commits ONE coherent canonical `paint` operation via `Construction.dispatch`
 *   on normal release; cancels without committing on Escape / pointer-cancel / interrupt.
 * - Keyboard parity: Arrow keys move cell focus cursor, Space/Enter paints, Escape cancels.
 */
import { useEffect } from 'react'
import { Property } from 'scenerystack/axon'
import { Bounds2 } from 'scenerystack/dot'
import {
  Circle,
  DragListener,
  KeyboardListener,
  Node,
  Rectangle,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import type { ArtifactSourceRef, ContextSession } from '@theorem/runtime'
import type {
  Construction,
  Entry,
  GestureEnd,
  InteractionEnd,
  InteractionLease,
  Receipt,
  SharedControl,
} from '@theorem/sdk'
import { bindScenerySubject } from '../binding'
import type { AnchorWriter } from '../binding'
import {
  markInstanceDisposed,
  registerInputListenerInstance,
  registerOwnedResource,
  registerSceneryBinding,
  updateBindingFeedback,
} from '../registry'
import { useScenerySurface } from '../surface'
import type { ScenerySurfaceHandle } from '../surface'

export interface GridCell {
  col: number
  row: number
}

export interface PaintStrokePoint {
  x: number
  y: number
}

export interface SceneryRegionBrushOptions<
  TState = unknown,
  TCell = number,
  TArgs = unknown,
> {
  surface: ScenerySurfaceHandle
  parent?: Node
  construction: Construction
  subjectId: string
  operation: string
  /** Number of columns in the cell grid. */
  width: number
  /** Number of rows in the cell grid. */
  height: number
  /** Domain rectangle occupied by the grid (default: `new Bounds2(0, 0, width, height)`). */
  gridBounds?: Bounds2
  /** Brush radius in domain units (default: 0.5). */
  radius?: number
  /** Active brush paint value passed to `toArgs` (default: `1 as unknown as TCell`). */
  brushValue?: TCell
  /** Reads canonical cell value at `(col, row)` from subject state. */
  readCell: (state: TState, col: number, row: number) => TCell
  /** Maps painted cells and stroke polyline into canonical operation arguments. */
  toArgs: (given: {
    cells: ReadonlyArray<GridCell>
    stroke: ReadonlyArray<PaintStrokePoint>
    radius: number
    value: TCell
  }) => TArgs
  /** Maps canonical cell value (+ preview flag) to a CSS fill string. */
  cellFill?: (value: TCell, isPreview: boolean) => string
  /** Optional shared control coordinator for human/agent lease handoff. */
  control?: SharedControl
  /** Optional context session for focus/selection provenance. */
  context?: ContextSession
  source?: ArtifactSourceRef
  anchors?: AnchorWriter
  label?: string
  onCommit?: (receipt: Receipt | undefined) => void
  onCancel?: (reason: Exclude<GestureEnd, 'committed'>) => void
}

export interface SceneryRegionBrushInstance<TCell = number> {
  readonly subjectId: string
  readonly node: Node
  readonly nodeInstanceId: string
  readonly dragListener: DragListener
  readonly keyboardListener: KeyboardListener<
    readonly [
      'arrowLeft',
      'arrowRight',
      'arrowUp',
      'arrowDown',
      'space',
      'enter',
      'escape',
    ]
  >
  readonly listenerInstanceIds: ReadonlyArray<string>
  /** Transient brush value property (view/tool state only). */
  readonly brushValueProperty: Property<TCell>
  /** Focused keyboard cursor cell. */
  readonly cursorProperty: Property<GridCell>
  /** Returns cells currently highlighted in the transient stroke preview. */
  getPreviewCells: () => ReadonlyArray<GridCell>
  /** Starts an interactive stroke preview at a domain point (does not commit yet). */
  beginStroke: (point: PaintStrokePoint) => void
  /** Extends the active stroke preview to a domain point using exact segment-to-cell distance. */
  extendStroke: (point: PaintStrokePoint) => void
  /** Commits the active stroke as ONE canonical operation. */
  endStroke: (entry?: Entry) => Promise<Receipt | undefined>
  /** Cancels any active stroke without committing. */
  cancelStroke: (reason?: Exclude<GestureEnd, 'committed'>) => void
  /** Convenience: runs a full pointer/keyboard stroke across domain points and commits once. */
  stroke: (
    points: ReadonlyArray<PaintStrokePoint>,
    entry?: Entry,
  ) => Promise<Receipt | undefined>
  /** Moves the keyboard focus cursor by `(dCol, dRow)`. */
  moveCursor: (dCol: number, dRow: number) => GridCell
  /** Paints the currently focused keyboard cell (plus radius neighbors) via canonical dispatch. */
  paintFocusedCell: (entry?: Entry) => Promise<Receipt | undefined>
  /** Resolves once any in-flight commit settles. */
  whenSettled: () => Promise<Receipt | undefined>
  sync: () => void
  dispose: () => void
}

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax
  const aby = by - ay
  const lenSq = abx * abx + aby * aby
  if (lenSq <= 1e-12) {
    return Math.hypot(px - ax, py - ay)
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq),
  )
  const cx = ax + t * abx
  const cy = ay + t * aby
  return Math.hypot(px - cx, py - cy)
}

/**
 * Exact segment-to-cell-center coverage (`distance <= radius`) over `width x height`
 * cells occupying `gridBounds`.
 */
export function cellsCoveredBySegment(
  a: PaintStrokePoint,
  b: PaintStrokePoint,
  radius: number,
  width: number,
  height: number,
  gridBounds: Bounds2,
): Array<GridCell> {
  const cellW = gridBounds.width / Math.max(1, width)
  const cellH = gridBounds.height / Math.max(1, height)
  const hits: Array<GridCell> = []
  const eps = 1e-9
  for (let row = 0; row < height; row++) {
    const cy = gridBounds.minY + (row + 0.5) * cellH
    for (let col = 0; col < width; col++) {
      const cx = gridBounds.minX + (col + 0.5) * cellW
      const d = pointToSegmentDistance(cx, cy, a.x, a.y, b.x, b.y)
      if (d <= radius + eps) {
        hits.push({ col, row })
      }
    }
  }
  return hits
}

const cellKey = (col: number, row: number) => `${col},${row}`

const defaultCellFill = (value: unknown, isPreview: boolean): string => {
  if (isPreview) return 'rgba(56, 189, 248, 0.72)'
  if (typeof value === 'boolean') return value ? '#0284c7' : '#f8fafc'
  if (typeof value === 'number') {
    return value > 0 ? '#0284c7' : '#f8fafc'
  }
  if (typeof value === 'string' && value.length > 0 && value !== 'empty') {
    return '#0284c7'
  }
  return '#f8fafc'
}

export function createSceneryRegionBrush<
  TState = unknown,
  TCell = number,
  TArgs = unknown,
>(
  options: SceneryRegionBrushOptions<TState, TCell, TArgs>,
): SceneryRegionBrushInstance<TCell> {
  const {
    surface,
    construction,
    subjectId,
    operation,
    width,
    height,
    gridBounds = new Bounds2(0, 0, width, height),
    radius = 0.5,
    brushValue = 1 as unknown as TCell,
    readCell,
    toArgs,
    cellFill = defaultCellFill,
    control,
    context,
    source,
    anchors,
    label = 'Region brush grid',
    onCommit,
    onCancel,
  } = options

  const parent = options.parent ?? surface.root
  const initialInstance = construction.object(subjectId)
  if (!initialInstance) {
    throw new Error(
      `createSceneryRegionBrush: subject "${subjectId}" does not exist in Construction.`,
    )
  }

  const brushValueProperty = new Property<TCell>(brushValue)
  const cursorProperty = new Property<GridCell>({ col: 0, row: 0 })
  const propIds = [
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
  ]

  const cellsLayer = new Node()
  const cellRects: Array<Array<Rectangle>> = []
  for (let row = 0; row < height; row++) {
    const rowArr: Array<Rectangle> = []
    for (let col = 0; col < width; col++) {
      const rect = new Rectangle(0, 0, 10, 10, {
        fill: '#f8fafc',
        stroke: 'rgba(15, 23, 42, 0.14)',
        lineWidth: 1,
      })
      cellsLayer.addChild(rect)
      rowArr.push(rect)
    }
    cellRects.push(rowArr)
  }

  const cursorRect = new Rectangle(0, 0, 10, 10, {
    fill: null,
    stroke: '#2563eb',
    lineWidth: 2,
    pickable: false,
  })
  const brushRing = new Circle(
    Math.max(4, radius * surface.transform.pixelsPerUnit),
    {
      fill: 'rgba(56, 189, 248, 0.16)',
      stroke: '#0284c7',
      lineWidth: 1.5,
      visible: false,
      pickable: false,
    },
  )

  const rootNode = new Node({
    children: [cellsLayer, cursorRect, brushRing],
    tagName: 'div',
    focusable: true,
    ariaRole: 'grid',
    accessibleName: label,
    innerContent: `${label}: cell (0, 0)`,
    cursor: 'crosshair',
  })
  parent.addChild(rootNode)

  let disposed = false
  let stroking = false
  let cancelled = false
  let strokePoints: Array<PaintStrokePoint> = []
  const previewCells = new Map<string, GridCell>()
  let activeLease: InteractionLease | undefined
  let unregisterActiveGesture: (() => void) | undefined
  let lastCommitPromise: Promise<Receipt | undefined> = Promise.resolve(undefined)

  const cellBoundsInView = (col: number, row: number) => {
    const cellW = gridBounds.width / Math.max(1, width)
    const cellH = gridBounds.height / Math.max(1, height)
    const x0 = gridBounds.minX + col * cellW
    const x1 = x0 + cellW
    const y0 = gridBounds.minY + row * cellH
    const y1 = y0 + cellH
    const corners = [
      surface.transform.modelToViewXY(x0, y0),
      surface.transform.modelToViewXY(x1, y0),
      surface.transform.modelToViewXY(x1, y1),
      surface.transform.modelToViewXY(x0, y1),
    ]
    const minX = Math.min(...corners.map((c) => c.x))
    const maxX = Math.max(...corners.map((c) => c.x))
    const minY = Math.min(...corners.map((c) => c.y))
    const maxY = Math.max(...corners.map((c) => c.y))
    return {
      x: minX,
      y: minY,
      w: Math.max(1, maxX - minX),
      h: Math.max(1, maxY - minY),
    }
  }

  const updateCursorVisual = () => {
    if (disposed) return
    const { col, row } = cursorProperty.value
    const box = cellBoundsInView(col, row)
    cursorRect.setRect(box.x, box.y, box.w, box.h)
    rootNode.innerContent = `${label}: cell (${col}, ${row})${
      previewCells.size > 0 ? `, previewing ${previewCells.size} cells` : ''
    }`
  }

  const renderCells = (state: TState | undefined) => {
    if (disposed || surface.disposed) return
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const rect = cellRects[row]![col]!
        const box = cellBoundsInView(col, row)
        rect.setRect(box.x, box.y, box.w, box.h)
        const isPreview = previewCells.has(cellKey(col, row))
        const val = isPreview
          ? brushValueProperty.value
          : state !== undefined
            ? readCell(state, col, row)
            : brushValueProperty.value
        rect.fill = cellFill(val, isPreview)
      }
    }
    brushRing.radius = Math.max(4, radius * surface.transform.pixelsPerUnit)
    updateCursorVisual()
    surface.renderNow()
  }

  const binding = bindScenerySubject<TState>({
    surface,
    construction,
    subjectId,
    node: rootNode,
    control,
    context,
    source,
    anchors,
    project: (state) => {
      renderCells(state)
    },
  })

  const releaseLease = (end: InteractionEnd) => {
    if (activeLease) {
      binding.releaseHumanLease(activeLease, end)
      activeLease = undefined
    }
  }

  const addSegmentToPreview = (a: PaintStrokePoint, b: PaintStrokePoint) => {
    const hits = cellsCoveredBySegment(a, b, radius, width, height, gridBounds)
    for (const cell of hits) {
      previewCells.set(cellKey(cell.col, cell.row), cell)
    }
    const state = construction.object(subjectId)?.state as TState | undefined
    renderCells(state)
    updateBindingFeedback(binding.nodeInstanceId, {
      phase: 'stroking',
      previewCount: previewCells.size,
    })
  }

  const beginStroke = (point: PaintStrokePoint) => {
    if (disposed || surface.disposed) return
    cancelled = false
    stroking = true
    strokePoints = [{ x: point.x, y: point.y }]
    previewCells.clear()
    binding.focusSubject()
    activeLease = binding.acquireHumanLease()
    unregisterActiveGesture = surface.registerActiveGesture((reason) => {
      cancelStroke(reason)
    })
    const viewPt = surface.transform.modelToViewXY(point.x, point.y)
    brushRing.setTranslation(viewPt.x, viewPt.y)
    brushRing.visible = true
    addSegmentToPreview(point, point)
  }

  const extendStroke = (point: PaintStrokePoint) => {
    if (disposed || !stroking || cancelled) return
    const prev = strokePoints[strokePoints.length - 1] ?? point
    strokePoints.push({ x: point.x, y: point.y })
    const viewPt = surface.transform.modelToViewXY(point.x, point.y)
    brushRing.setTranslation(viewPt.x, viewPt.y)
    addSegmentToPreview(prev, point)
  }

  const cancelStroke = (
    reason: Exclude<GestureEnd, 'committed'> = 'escape',
  ) => {
    if (disposed) return
    const wasActive = stroking
    cancelled = true
    stroking = false
    unregisterActiveGesture?.()
    unregisterActiveGesture = undefined
    previewCells.clear()
    strokePoints = []
    brushRing.visible = false
    releaseLease(reason)
    const state = construction.object(subjectId)?.state as TState | undefined
    renderCells(state)
    updateBindingFeedback(binding.nodeInstanceId, {
      phase: 'cancelled',
      reason,
      previewCount: 0,
    })
    if (wasActive) {
      onCancel?.(reason)
    }
  }

  const endStroke = async (
    entry: Entry = 'pointer',
  ): Promise<Receipt | undefined> => {
    unregisterActiveGesture?.()
    unregisterActiveGesture = undefined
    brushRing.visible = false
    if (disposed || !stroking || cancelled) {
      stroking = false
      previewCells.clear()
      strokePoints = []
      releaseLease('pointer-cancel')
      return undefined
    }
    stroking = false
    const cells = [...previewCells.values()].sort(
      (a, b) => a.row - b.row || a.col - b.col,
    )
    const points = [...strokePoints]
    previewCells.clear()
    strokePoints = []
    if (cells.length === 0) {
      releaseLease('committed')
      return undefined
    }
    const expectedRevision = construction.object(subjectId)?.revision
    const args = toArgs({
      cells,
      stroke: points,
      radius,
      value: brushValueProperty.value,
    })
    const receipt = await construction.dispatch(operation, {
      target: binding.objectRef,
      args,
      ...(expectedRevision !== undefined && { expectedRevision }),
      entry,
    })
    releaseLease('committed')
    const state = construction.object(subjectId)?.state as TState | undefined
    renderCells(state)
    updateBindingFeedback(binding.nodeInstanceId, {
      phase: 'committed',
      paintedCount: cells.length,
      outcome: receipt.outcome,
    })
    onCommit?.(receipt)
    return receipt
  }

  const stroke = async (
    points: ReadonlyArray<PaintStrokePoint>,
    entry: Entry = 'pointer',
  ): Promise<Receipt | undefined> => {
    if (points.length === 0) return undefined
    beginStroke(points[0]!)
    for (let i = 1; i < points.length; i++) {
      extendStroke(points[i]!)
    }
    return endStroke(entry)
  }

  const moveCursor = (dCol: number, dRow: number): GridCell => {
    const cur = cursorProperty.value
    const next: GridCell = {
      col: Math.max(0, Math.min(width - 1, cur.col + dCol)),
      row: Math.max(0, Math.min(height - 1, cur.row + dRow)),
    }
    cursorProperty.value = next
    updateCursorVisual()
    surface.renderNow()
    return next
  }

  const paintFocusedCell = async (
    entry: Entry = 'keyboard',
  ): Promise<Receipt | undefined> => {
    const { col, row } = cursorProperty.value
    const cellW = gridBounds.width / Math.max(1, width)
    const cellH = gridBounds.height / Math.max(1, height)
    const cx = gridBounds.minX + (col + 0.5) * cellW
    const cy = gridBounds.minY + (row + 0.5) * cellH
    return stroke([{ x: cx, y: cy }], entry)
  }

  const dragListener = new DragListener({
    transform: surface.transform.toTransform3(),
    translateNode: false,
    applyOffset: false,
    tandem: Tandem.OPT_OUT,
    start: (_event, listener) => {
      const pt = listener.modelPoint
      beginStroke({ x: pt.x, y: pt.y })
    },
    drag: (_event, listener) => {
      if (listener.interrupted || cancelled) return
      const pt = listener.modelPoint
      extendStroke({ x: pt.x, y: pt.y })
    },
    end: (_event, listener) => {
      if (cancelled || listener.interrupted) {
        cancelStroke('pointer-cancel')
        return
      }
      lastCommitPromise = endStroke('pointer')
    },
  })

  const keyboardKeys = [
    'arrowLeft',
    'arrowRight',
    'arrowUp',
    'arrowDown',
    'space',
    'enter',
    'escape',
  ] as const

  const keyboardListener = new KeyboardListener({
    keys: keyboardKeys,
    fire: (_event, keysPressed) => {
      if (disposed) return
      if (keysPressed === 'arrowLeft') moveCursor(-1, 0)
      else if (keysPressed === 'arrowRight') moveCursor(1, 0)
      else if (keysPressed === 'arrowUp') moveCursor(0, 1)
      else if (keysPressed === 'arrowDown') moveCursor(0, -1)
      else if (keysPressed === 'escape') cancelStroke('escape')
      else if (keysPressed === 'space' || keysPressed === 'enter') {
        lastCommitPromise = paintFocusedCell('keyboard')
      }
    },
  })

  rootNode.addInputListener(dragListener)
  rootNode.addInputListener(keyboardListener)

  const dragListenerId = registerInputListenerInstance(
    dragListener,
    surface.artifactId,
    binding.nodeInstanceId,
  )
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    binding.nodeInstanceId,
  )

  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: operation,
    sceneNodeInstanceId: binding.nodeInstanceId,
    inputListenerInstanceId: dragListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'paint',
    feedbackObservation: { phase: 'idle', width, height },
  })
  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: operation,
    sceneNodeInstanceId: binding.nodeInstanceId,
    inputListenerInstanceId: keyListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'paint',
    feedbackObservation: { phase: 'idle', width, height },
  })

  const dispose = () => {
    if (disposed) return
    cancelStroke('surface-removed')
    disposed = true
    unregisterCleanup()

    if (rootNode.hasInputListener(dragListener)) {
      rootNode.removeInputListener(dragListener)
    }
    if (rootNode.hasInputListener(keyboardListener)) {
      rootNode.removeInputListener(keyboardListener)
    }
    try {
      dragListener.dispose()
      keyboardListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(dragListenerId)
    markInstanceDisposed(keyListenerId)

    try {
      brushValueProperty.dispose()
      cursorProperty.dispose()
    } catch {
      // Ignore already disposed properties.
    }
    for (const id of propIds) markInstanceDisposed(id)

    binding.dispose()
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed children.
    }
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    subjectId,
    node: rootNode,
    nodeInstanceId: binding.nodeInstanceId,
    dragListener,
    keyboardListener,
    listenerInstanceIds: [dragListenerId, keyListenerId],
    brushValueProperty,
    cursorProperty,
    getPreviewCells: () => [...previewCells.values()],
    beginStroke,
    extendStroke,
    endStroke,
    cancelStroke,
    stroke,
    moveCursor,
    paintFocusedCell,
    whenSettled: () => lastCommitPromise,
    sync: () => binding.sync(),
    dispose,
  }
}

export type SceneryRegionBrushProps<
  TState = unknown,
  TCell = number,
  TArgs = unknown,
> = Omit<SceneryRegionBrushOptions<TState, TCell, TArgs>, 'surface'> & {
  onReady?: (handle: SceneryRegionBrushInstance<TCell>) => void
}

export function SceneryRegionBrush<
  TState = unknown,
  TCell = number,
  TArgs = unknown,
>(props: SceneryRegionBrushProps<TState, TCell, TArgs>): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryRegionBrush({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.construction, props.subjectId, props.operation])
  return null
}
