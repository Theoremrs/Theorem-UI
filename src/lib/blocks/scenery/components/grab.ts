/**
 * Direct-manipulation grab & vector handle components over real `scenerystack@3.0.0`
 * (`Node`, `Circle`, `Path`, `Text`, `RichDragListener`, `KeyboardDragListener`,
 * `Property`, `DerivedProperty`, `Vector2`, `Bounds2`, `Shape`, `Tandem`).
 *
 * Satisfies TR-26 / AC-26 / SI-02:
 * - Zero slider widgets: direct manipulation on the subject itself.
 * - Single canonical store: Axon Properties hold view projections / transient previews ONLY.
 * - SI-02 cancellation fence: Escape, focus-lost, pointer-cancel, listener.interrupted, or
 *   disposal cancels the `Gesture` WITHOUT committing; normal release commits ONCE (1 undo unit).
 * - Full keyboard parity via `RichDragListener`'s `KeyboardDragListener` + `nudgeBy`/`moveTo`.
 * - Integrates `beginGesture`, `SharedControl`, and `grabbable` feedback.
 */
import { useEffect } from 'react'
import { DerivedProperty, Property } from 'scenerystack/axon'
import { Bounds2, Vector2 } from 'scenerystack/dot'
import { Shape } from 'scenerystack/kite'
import {
  Circle,
  KeyboardDragListener,
  Node,
  Path,
  RichDragListener,
  Text,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import type { ArtifactSourceRef, ContextSession } from '@theorem/runtime'
import { beginGesture, grabbable } from '@theorem/sdk'
import type {
  Construction,
  Entry,
  Gesture,
  GestureEnd,
  GrabFeedback,
  GrabLook,
  GrabPhase,
  InteractionEnd,
  InteractionLease,
  Receipt,
  SharedControl,
} from '@theorem/sdk'
import { bindScenerySubject } from '../binding'
import type { AnchorWriter } from '../binding'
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

export interface GrabPoint {
  x: number
  y: number
}

export interface SceneryGrabHandleOptions<TState = unknown, TArgs = unknown> {
  surface: ScenerySurfaceHandle
  parent?: Node
  construction: Construction
  subjectId: string
  operation: string
  /** Reads canonical domain coordinates from subject state (view projection only). */
  readPosition: (state: TState) => GrabPoint
  /** Maps domain coordinates to the canonical operation arguments. */
  toArgs: (point: GrabPoint, state: TState | undefined) => TArgs
  /** Optional inclusive model-space bounds (e.g. `new Bounds2(-4, -4, 4, 4)`). */
  dragBounds?: Bounds2 | null
  /** Optional model-space constraint projector (e.g. radial arc for a pendulum bob). */
  mapPosition?: (point: Vector2) => Vector2
  /** Optional shared control coordinator for human/agent lease handoff. */
  control?: SharedControl
  /** Optional context session for focus/selection provenance. */
  context?: ContextSession
  /** Source ref used to auto-initialize an unset ContextSession before focus/select. */
  source?: ArtifactSourceRef
  /** Optional annotation anchor store (`object:<subjectId>`). */
  anchors?: AnchorWriter
  /** Visual radius in CSS pixels (default: 14). */
  radius?: number
  /** Primary handle fill color. */
  fill?: string
  /** Primary handle stroke color. */
  stroke?: string
  /** Optional label prefix for readout & accessibility. */
  label?: string
  /** Optional invitation hint shown on hover/focus. */
  invitation?: string
  /** Formats compact readout text beside the handle. */
  formatReadout?: (point: GrabPoint, phase: GrabPhase) => string
  /** Whether pointer drags preserve grab-point offset (default: true; set false for center-locked handles). */
  applyOffset?: boolean
  /** Domain-unit step for standard keyboard arrow moves (default: 0.25). */
  keyboardStep?: number
  /** Domain-unit step for precision Shift+arrow moves (default: 0.05). */
  keyboardPrecisionStep?: number
  /** Called whenever `grabbable` feedback look changes. */
  onLookChange?: (look: GrabLook) => void
  /** Called after a normal release commits to Construction. */
  onCommit?: (receipt: Receipt | undefined) => void
  /** Called when an active gesture cancels without committing. */
  onCancel?: (reason: Exclude<GestureEnd, 'committed'>) => void
}

export interface SceneryGrabHandleInstance {
  readonly subjectId: string
  readonly node: Node
  readonly nodeInstanceId: string
  readonly listener: RichDragListener
  readonly listenerInstanceIds: ReadonlyArray<string>
  readonly feedback: GrabFeedback
  /** View-projection / transient drag preview position (never canonical authority). */
  readonly positionProperty: Property<Vector2>
  /** View-projection phase property derived from `grabbable` feedback. */
  readonly phaseProperty: Property<GrabPhase>
  /** Latest `GrabLook` snapshot. */
  look: () => GrabLook
  /** Moves target to domain `(x, y)` through the exact same canonical gesture path. */
  moveTo: (x: number, y: number, entry?: Entry) => Promise<Receipt | undefined>
  /** Nudges target by domain `(dx, dy)` through the exact same canonical gesture path. */
  nudgeBy: (dx: number, dy: number, entry?: Entry) => Promise<Receipt | undefined>
  /** Explicitly cancels any open gesture without committing. */
  cancel: (reason?: Exclude<GestureEnd, 'committed'>) => void
  /** Resolves once any in-flight preview/commit promise settles. */
  whenSettled: () => Promise<Receipt | undefined>
  /** Re-projects current canonical state onto the Scenery Node. */
  sync: () => void
  /** Disposes all Nodes, listeners, Properties, subscriptions, and registry records. */
  dispose: () => void
}

const PHASE_HALO_STROKE: Record<GrabPhase, string> = {
  idle: 'transparent',
  invited: '#38bdf8',
  held: '#2563eb',
  constrained: '#f59e0b',
  released: '#10b981',
  cancelled: '#ef4444',
}

function clampAndMap(
  point: Vector2,
  dragBounds: Bounds2 | null | undefined,
  mapPosition: ((p: Vector2) => Vector2) | undefined,
): Vector2 {
  const clamped = dragBounds ? dragBounds.closestPointTo(point) : point.copy()
  return mapPosition ? mapPosition(clamped) : clamped
}

export function createSceneryGrabHandle<TState = unknown, TArgs = unknown>(
  options: SceneryGrabHandleOptions<TState, TArgs>,
): SceneryGrabHandleInstance {
  const {
    surface,
    construction,
    subjectId,
    operation,
    readPosition,
    toArgs,
    dragBounds,
    mapPosition,
    control,
    context,
    source,
    anchors,
    radius = 14,
    fill = '#38bdf8',
    stroke = '#0f172a',
    label,
    invitation,
    formatReadout,
    applyOffset = true,
    keyboardStep = 0.25,
    keyboardPrecisionStep = 0.05,
    onLookChange,
    onCommit,
    onCancel,
  } = options

  const parent = options.parent ?? surface.root
  const initialInstance = construction.object(subjectId)
  if (!initialInstance) {
    throw new Error(
      `createSceneryGrabHandle: subject "${subjectId}" does not exist in Construction.`,
    )
  }

  const initialPos = readPosition(initialInstance.state as TState)
  const feedback = grabbable({
    construction,
    target: subjectId,
    operation,
    ...(invitation !== undefined && { invitation }),
  })

  // View-projection / transient drag preview Properties (never canonical store).
  const positionProperty = new Property<Vector2>(
    new Vector2(initialPos.x, initialPos.y),
  )
  const phaseProperty = new Property<GrabPhase>('idle')
  const dragBoundsProperty = new Property<Bounds2 | null>(dragBounds ?? null)
  const readoutProperty = new DerivedProperty(
    [positionProperty, phaseProperty],
    (pos: Vector2, phase: GrabPhase) => {
      if (formatReadout) return formatReadout({ x: pos.x, y: pos.y }, phase)
      const prefix = label ?? feedback.look().object.label
      return `${prefix} (${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})`
    },
  )

  const propResourceIds = [
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
  ]

  // Build real Scenery Node hierarchy.
  const haloCircle = new Circle(radius + 6, {
    fill: 'rgba(56, 189, 248, 0.14)',
    stroke: 'transparent',
    lineWidth: 2,
    visible: false,
    pickable: false,
  })
  const ringCircle = new Circle(radius + 3, {
    fill: null,
    stroke: 'transparent',
    lineWidth: 2.5,
    visible: false,
    pickable: false,
  })
  const bodyCircle = new Circle(radius, {
    fill,
    stroke,
    lineWidth: 2,
    cursor: 'grab',
  })
  const isDark =
    typeof document !== 'undefined' &&
    (document.documentElement.classList.contains('dark') ||
      document.documentElement.dataset.theme === 'dark')
  const readoutText = new Text(readoutProperty.value, {
    font: '600 12px ui-monospace, SFMono-Regular, Menlo, monospace',
    fill: isDark ? '#f1f5f9' : '#0f172a',
    left: radius + 8,
    centerY: 0,
    pickable: false,
  })

  const rootNode = new Node({
    children: [haloCircle, ringCircle, bodyCircle, readoutText],
    tagName: 'div',
    focusable: true,
    ariaRole: 'application',
    accessibleName: label ?? feedback.look().object.label,
    innerContent: readoutProperty.value,
    cursor: 'grab',
  })
  parent.addChild(rootNode)

  let disposed = false
  let syncingFromCanonical = false
  let activeGesture: Gesture<TArgs> | undefined
  let activeLease: InteractionLease | undefined
  let leaseEndReason: InteractionEnd = 'committed'
  let cancelled = false
  let interrupting = false
  let unregisterActiveGesture: (() => void) | undefined
  let pendingUpdate: Promise<unknown> = Promise.resolve()
  let lastCommitPromise: Promise<Receipt | undefined> = Promise.resolve(undefined)

  const currentCanonicalState = (): TState | undefined =>
    construction.object(subjectId)?.state as TState | undefined

  const readCanonicalVector = (): Vector2 => {
    const st = currentCanonicalState()
    if (!st) return positionProperty.value.copy()
    const pt = readPosition(st)
    return new Vector2(pt.x, pt.y)
  }

  const updateVisualPosition = (pos: Vector2) => {
    if (disposed || surface.disposed) return
    const viewPt = surface.transform.modelToView(pos)
    rootNode.setTranslation(viewPt.x, viewPt.y)
    // Flip readout to the left side of the handle when near the right viewport edge
    const vpWidth = surface.transform.viewport.width
    const rightOverflow = viewPt.x + radius + 8 + readoutText.width > vpWidth - 12
    if (rightOverflow && viewPt.x - (radius + 8) - readoutText.width >= 12) {
      readoutText.right = -(radius + 8)
    } else {
      readoutText.left = radius + 8
    }
    surface.renderNow()
  }

  const applyLook = (look: GrabLook) => {
    if (disposed) return
    phaseProperty.value = look.phase
    const haloColor = PHASE_HALO_STROKE[look.phase]
    haloCircle.visible = look.phase !== 'idle'
    haloCircle.stroke = haloColor
    ringCircle.visible =
      look.phase === 'held' ||
      look.phase === 'constrained' ||
      look.phase === 'cancelled'
    ringCircle.stroke = haloColor
    bodyCircle.cursor = look.held ? 'grabbing' : 'grab'
    rootNode.cursor = look.held ? 'grabbing' : 'grab'

    const pos = positionProperty.value
    const summary = `${look.object.label}: ${look.phase} (${pos.x.toFixed(2)}, ${pos.y.toFixed(2)})`
    rootNode.innerContent = summary

    updateBindingFeedback(binding.nodeInstanceId, {
      phase: look.phase,
      held: look.held,
      preview: look.preview,
      position: { x: pos.x, y: pos.y },
      ...(look.constraint && { constraint: look.constraint.text }),
      ...(look.refusal && { refusal: look.refusal }),
    })
    onLookChange?.(look)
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
      // Do not clobber transient drag preview mid-gesture.
      if (activeGesture && !activeGesture.closed) return
      const pt = readPosition(state)
      syncingFromCanonical = true
      try {
        positionProperty.value = new Vector2(pt.x, pt.y)
        updateVisualPosition(positionProperty.value)
      } finally {
        syncingFromCanonical = false
      }
    },
  })

  const positionListener = (pos: Vector2) => {
    if (disposed) return
    updateVisualPosition(pos)
  }
  const readoutListener = (text: string) => {
    if (disposed) return
    readoutText.string = text
    surface.renderNow()
  }
  positionProperty.link(positionListener)
  readoutProperty.link(readoutListener)

  const revertToCanonical = () => {
    if (disposed) return
    const canonical = readCanonicalVector()
    syncingFromCanonical = true
    try {
      positionProperty.value = canonical
      updateVisualPosition(canonical)
    } finally {
      syncingFromCanonical = false
    }
  }

  const cancelGesture = (
    reason: Exclude<GestureEnd, 'committed'> = 'escape',
  ) => {
    if (disposed) return
    const hadActive = Boolean(activeGesture && !activeGesture.closed)
    cancelled = true
    leaseEndReason = reason
    unregisterActiveGesture?.()
    unregisterActiveGesture = undefined
    if (activeGesture && !activeGesture.closed) {
      const g = activeGesture
      g.cancel(reason)
      activeGesture = undefined
      applyLook(feedback.watch(g))
    }
    if (!interrupting) {
      interrupting = true
      try {
        richDragListener.interrupt()
      } catch {
        // Ignore re-entrant interrupt errors.
      } finally {
        interrupting = false
      }
    }
    revertToCanonical()
    if (hadActive) {
      onCancel?.(reason)
    }
  }

  const viewStepForDomain = (domainStep: number) =>
    Math.max(1, domainStep * surface.transform.pixelsPerUnit)

  const richDragListener = new RichDragListener({
    positionProperty,
    transform: surface.transform.toTransform3(),
    dragBoundsProperty,
    mapPosition: mapPosition ?? null,
    translateNode: false,
    tandem: Tandem.OPT_OUT,
    dragListenerOptions: {
      applyOffset,
    },
    keyboardDragListenerOptions: {
      dragDelta: viewStepForDomain(keyboardStep),
      shiftDragDelta: viewStepForDomain(keyboardPrecisionStep),
    },
    start: (event, listener) => {
      if (disposed || surface.disposed) return
      cancelled = false
      leaseEndReason = 'committed'
      const isKeyboard =
        listener instanceof KeyboardDragListener ||
        Boolean(
          (event as { isFromPDOM?: () => boolean } | null)?.isFromPDOM?.(),
        )
      const entry: Entry = isKeyboard ? 'keyboard' : 'pointer'
      binding.focusSubject()
      activeLease = binding.acquireHumanLease()
      const startPt = clampAndMap(
        positionProperty.value,
        dragBounds,
        mapPosition,
      )
      if (!startPt.equals(positionProperty.value)) {
        positionProperty.value = startPt
      }
      const g = beginGesture<TArgs>({
        construction,
        operation,
        target: binding.objectRef,
        entry,
        args: toArgs(
          { x: startPt.x, y: startPt.y },
          currentCanonicalState(),
        ),
        release: () => {
          if (activeLease) {
            binding.releaseHumanLease(activeLease, leaseEndReason)
            activeLease = undefined
          }
        },
      })
      activeGesture = g
      pendingUpdate = Promise.resolve()
      unregisterActiveGesture = surface.registerActiveGesture((reason) => {
        cancelGesture(reason)
      })
      applyLook(feedback.watch(g))
    },
    drag: (_event, listener) => {
      if (
        disposed ||
        syncingFromCanonical ||
        cancelled ||
        listener.interrupted ||
        !activeGesture ||
        activeGesture.closed
      ) {
        return
      }
      const constrained = clampAndMap(
        positionProperty.value,
        dragBounds,
        mapPosition,
      )
      if (!constrained.equals(positionProperty.value)) {
        positionProperty.value = constrained
      }
      const g = activeGesture
      const args = toArgs(
        { x: constrained.x, y: constrained.y },
        currentCanonicalState(),
      )
      pendingUpdate = pendingUpdate.then(async () => {
        if (disposed || cancelled || g.closed) return
        await g.update(args)
        if (!disposed && !cancelled && !g.closed) {
          applyLook(feedback.look())
        }
      })
    },
    end: (_event, listener) => {
      unregisterActiveGesture?.()
      unregisterActiveGesture = undefined
      const g = activeGesture
      activeGesture = undefined
      const interrupted = cancelled || Boolean(listener?.interrupted)
      if (!g || g.closed || interrupted) {
        if (g && !g.closed) {
          const reason: Exclude<GestureEnd, 'committed'> =
            leaseEndReason !== 'committed' ? leaseEndReason : 'pointer-cancel'
          leaseEndReason = reason
          g.cancel(reason)
          applyLook(feedback.watch(g))
          onCancel?.(reason)
        }
        revertToCanonical()
        return
      }
      const chain = pendingUpdate
      lastCommitPromise = chain.then(async () => {
        if (disposed || cancelled || g.closed) {
          revertToCanonical()
          return undefined
        }
        leaseEndReason = 'committed'
        const receipt = await g.commit()
        revertToCanonical()
        if (!disposed) {
          applyLook(feedback.watch(g))
        }
        onCommit?.(receipt)
        return receipt
      })
    },
  })

  rootNode.addInputListener(richDragListener)

  // Hover & focus invitation listeners on the underlying Scenery DragListener properties.
  const onOverChange = (over: boolean) => {
    if (disposed || (activeGesture && !activeGesture.closed)) return
    applyLook(over ? feedback.invite('pointer') : feedback.leave())
  }
  const onFocusChange = (focused: boolean) => {
    if (disposed || (activeGesture && !activeGesture.closed)) return
    applyLook(focused ? feedback.invite('keyboard') : feedback.leave())
  }
  richDragListener.dragListener.isOverProperty.lazyLink(onOverChange)
  richDragListener.dragListener.isFocusedProperty.lazyLink(onFocusChange)

  const listenerInstanceId = registerInputListenerInstance(
    richDragListener,
    surface.artifactId,
    binding.nodeInstanceId,
  )
  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: operation,
    sceneNodeInstanceId: binding.nodeInstanceId,
    inputListenerInstanceId: listenerInstanceId,
    displayInstanceId: surface.displayInstanceId,
    role: 'grab',
    feedbackObservation: {
      phase: 'idle',
      position: { x: initialPos.x, y: initialPos.y },
    },
  })

  // Keep keyboard step synced if viewport zoom/size changes.
  const unsubscribeTransform = surface.transform.subscribe(() => {
    if (disposed) return
    richDragListener.keyboardDragListener.dragDelta =
      viewStepForDomain(keyboardStep)
    richDragListener.keyboardDragListener.shiftDragDelta = viewStepForDomain(
      keyboardPrecisionStep,
    )
    updateVisualPosition(positionProperty.value)
  })
  const transformSubId = registerOwnedResource('subscription', surface.artifactId)

  const moveTo = async (
    x: number,
    y: number,
    entry: Entry = 'keyboard',
  ): Promise<Receipt | undefined> => {
    if (disposed || surface.disposed) return undefined
    const targetPt = clampAndMap(new Vector2(x, y), dragBounds, mapPosition)
    binding.focusSubject()
    const lease = binding.acquireHumanLease()
    const startPt = readCanonicalVector()
    let endReason: InteractionEnd = 'committed'
    const g = beginGesture<TArgs>({
      construction,
      operation,
      target: binding.objectRef,
      entry,
      args: toArgs({ x: startPt.x, y: startPt.y }, currentCanonicalState()),
      release: () => {
        if (lease) binding.releaseHumanLease(lease, endReason)
      },
    })
    applyLook(feedback.watch(g))
    const args = toArgs(
      { x: targetPt.x, y: targetPt.y },
      currentCanonicalState(),
    )
    const preview = await g.update(args)
    if (!preview.accepted) {
      endReason = 'escape'
      g.cancel('escape')
      revertToCanonical()
      applyLook(feedback.watch(g))
      return undefined
    }
    positionProperty.value = targetPt
    endReason = 'committed'
    const receipt = await g.commit()
    revertToCanonical()
    applyLook(feedback.watch(g))
    onCommit?.(receipt)
    return receipt
  }

  const nudgeBy = (
    dx: number,
    dy: number,
    entry: Entry = 'keyboard',
  ): Promise<Receipt | undefined> => {
    const cur = readCanonicalVector()
    return moveTo(cur.x + dx, cur.y + dy, entry)
  }

  const dispose = () => {
    if (disposed) return
    cancelGesture('surface-removed')
    disposed = true
    unregisterCleanup()
    unsubscribeTransform()
    markInstanceDisposed(transformSubId)

    richDragListener.dragListener.isOverProperty.unlink(onOverChange)
    richDragListener.dragListener.isFocusedProperty.unlink(onFocusChange)
    if (rootNode.hasInputListener(richDragListener)) {
      rootNode.removeInputListener(richDragListener)
    }
    try {
      richDragListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(listenerInstanceId)

    positionProperty.unlink(positionListener)
    readoutProperty.unlink(readoutListener)
    try {
      readoutProperty.dispose()
      phaseProperty.dispose()
      dragBoundsProperty.dispose()
      positionProperty.dispose()
    } catch {
      // Ignore already disposed properties.
    }
    for (const id of propResourceIds) {
      markInstanceDisposed(id)
    }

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
    listener: richDragListener,
    listenerInstanceIds: [listenerInstanceId],
    feedback,
    positionProperty,
    phaseProperty,
    look: () => feedback.look(),
    moveTo,
    nudgeBy,
    cancel: cancelGesture,
    whenSettled: async () => {
      await pendingUpdate
      return lastCommitPromise
    },
    sync: () => binding.sync(),
    dispose,
  }
}

export interface SceneryVectorHandleOptions<TState = unknown, TArgs = unknown>
  extends SceneryGrabHandleOptions<TState, TArgs> {
  /** Domain-space tail origin of the rendered vector arrow. */
  origin: GrabPoint | ((state: TState) => GrabPoint)
  /** Arrow shaft & head stroke/fill color (default: '#f59e0b'). */
  vectorStroke?: string
  /** Shaft line width in CSS pixels (default: 2.5). */
  vectorLineWidth?: number
  /** Arrowhead size in CSS pixels (default: 10). */
  headSize?: number
}

export interface SceneryVectorHandleInstance extends SceneryGrabHandleInstance {
  readonly arrowNode: Path
  readonly arrowNodeInstanceId: string
}

function buildArrowShape(
  fromView: Vector2,
  toView: Vector2,
  headSize: number,
): Shape {
  const shape = new Shape()
  const dx = toView.x - fromView.x
  const dy = toView.y - fromView.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-3) return shape

  const ux = dx / len
  const uy = dy / len
  const headLen = Math.min(headSize, len * 0.45)
  const headHalfW = headLen * 0.55
  const baseX = toView.x - ux * headLen
  const baseY = toView.y - uy * headLen

  shape.moveTo(fromView.x, fromView.y)
  shape.lineTo(baseX, baseY)
  shape.moveTo(toView.x, toView.y)
  shape.lineTo(baseX - uy * headHalfW, baseY + ux * headHalfW)
  shape.lineTo(baseX + uy * headHalfW, baseY - ux * headHalfW)
  shape.close()
  return shape
}

export function createSceneryVectorHandle<TState = unknown, TArgs = unknown>(
  options: SceneryVectorHandleOptions<TState, TArgs>,
): SceneryVectorHandleInstance {
  const {
    surface,
    construction,
    subjectId,
    origin,
    vectorStroke = '#f59e0b',
    vectorLineWidth = 2.5,
    headSize = 10,
  } = options
  const parent = options.parent ?? surface.root

  const arrowNode = new Path(null, {
    stroke: vectorStroke,
    fill: vectorStroke,
    lineWidth: vectorLineWidth,
    lineCap: 'round',
    lineJoin: 'round',
    pickable: false,
  })
  parent.addChild(arrowNode)
  const arrowNodeInstanceId = registerNodeInstance(
    arrowNode,
    surface.artifactId,
    {
      subjectId,
      displayInstanceId: surface.displayInstanceId,
    },
  )

  const handle = createSceneryGrabHandle(options)

  const resolveOrigin = (): GrabPoint => {
    if (typeof origin !== 'function') return origin
    const st = construction.object(subjectId)?.state as TState | undefined
    return st ? origin(st) : { x: 0, y: 0 }
  }

  let disposed = false
  const redrawArrow = () => {
    if (disposed || surface.disposed) return
    const tail = resolveOrigin()
    const tip = handle.positionProperty.value
    const fromView = surface.transform.modelToViewXY(tail.x, tail.y)
    const toView = surface.transform.modelToView(tip)
    arrowNode.shape = buildArrowShape(fromView, toView, headSize)
    surface.renderNow()
  }

  const posListener = () => redrawArrow()
  handle.positionProperty.link(posListener)
  const unsubTransform = surface.transform.subscribe(redrawArrow)
  const subId = registerOwnedResource('subscription', surface.artifactId)

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    unsubTransform()
    markInstanceDisposed(subId)
    if (handle.positionProperty.hasListener(posListener)) {
      handle.positionProperty.unlink(posListener)
    }
    handle.dispose()
    detachNodeFromDisplay(surface.displayInstanceId, arrowNodeInstanceId)
    if (parent.hasChild(arrowNode)) {
      parent.removeChild(arrowNode)
    }
    try {
      arrowNode.dispose()
    } catch {
      // Ignore already disposed path.
    }
    markInstanceDisposed(arrowNodeInstanceId)
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    ...handle,
    arrowNode,
    arrowNodeInstanceId,
    sync: () => {
      handle.sync()
      redrawArrow()
    },
    dispose,
  }
}

export type SceneryGrabHandleProps<TState = unknown, TArgs = unknown> = Omit<
  SceneryGrabHandleOptions<TState, TArgs>,
  'surface'
> & {
  onReady?: (handle: SceneryGrabHandleInstance) => void
}

export function SceneryGrabHandle<TState = unknown, TArgs = unknown>(
  props: SceneryGrabHandleProps<TState, TArgs>,
): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryGrabHandle({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.construction, props.subjectId, props.operation])
  return null
}

export type SceneryVectorHandleProps<TState = unknown, TArgs = unknown> = Omit<
  SceneryVectorHandleOptions<TState, TArgs>,
  'surface'
> & {
  onReady?: (handle: SceneryVectorHandleInstance) => void
}

export function SceneryVectorHandle<TState = unknown, TArgs = unknown>(
  props: SceneryVectorHandleProps<TState, TArgs>,
): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryVectorHandle({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.construction, props.subjectId, props.operation])
  return null
}
