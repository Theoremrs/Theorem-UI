/**
 * Direct-manipulation port & relationship connection component over real
 * `scenerystack@3.0.0` (`Node`, `Circle`, `Path`, `Rectangle`, `Text`,
 * `DragListener`, `FireListener`, `KeyboardListener`, `Shape`, `Vector2`, `Tandem`).
 *
 * Satisfies TR-26 / AC-26 / P-08:
 * - Renders visible port handles on subjects, existing relationship curves,
 *   a live rubber-band compatibility preview (green when valid, red/amber when refused),
 *   and a named refusal callout (`Rectangle` + `Text`).
 * - Backed strictly by `connectionPoint` (`@theorem/sdk`) and
 *   `CONSTRUCTION_ACTS.connect` / `CONSTRUCTION_ACTS.disconnect`.
 * - Uses real `DragListener` on source port, `FireListener` on existing edges to
 *   disconnect, and `KeyboardListener` for Arrow-cycle + Enter connect/disconnect.
 */
import { useEffect } from 'react'
import { Property } from 'scenerystack/axon'
import { Vector2 } from 'scenerystack/dot'
import { Shape } from 'scenerystack/kite'
import {
  Circle,
  DragListener,
  FireListener,
  KeyboardListener,
  Node,
  Path,
  Rectangle,
  Text,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import { CONSTRUCTION_ACTS, connectionPoint } from '@theorem/sdk'
import type {
  Attachment,
  ConnectionCandidate,
  ConnectionCommit,
  ConnectionLook,
  ConnectionPoint,
  Construction,
  Entry,
  ObjectRef,
  Reason,
  Relationship,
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

export interface PortPosition {
  x: number
  y: number
}

export interface SceneryConnectionOptions {
  surface: ScenerySurfaceHandle
  parent?: Node
  construction: Construction
  /** Source subject holding the outgoing/originating port. */
  from: ObjectRef
  /** Source port name (required for `'signal-connection'`). */
  fromPort?: string
  /** Relationship kind managed by this connection surface. */
  kind: Relationship['kind']
  /** Candidate target attachments offered by the scene. */
  points: () => ReadonlyArray<Attachment>
  /** Stable relationship identifier factory (never a screen coordinate). */
  name: (point: Attachment) => string
  /** Optional domain acceptance rule returning a named refusal reason. */
  accepts?: (
    point: Attachment,
    construction: Construction,
  ) => Reason | undefined
  /** Optional constraint parameters in domain units. */
  parameters?: (point: Attachment) => Record<string, unknown>
  /** Resolves domain-space position for any `(objectId, port)` handle. */
  portPosition: (objectId: string, port: string) => PortPosition
  /** Snap radius in domain units for pointer drag onto a target port (default: 0.75). */
  snapRadius?: number
  /** Visual radius of port circles in CSS pixels (default: 8). */
  portRadius?: number
  label?: string
  onCommit?: (result: ConnectionCommit) => void
  onDisconnect?: (result: ConnectionCommit) => void
  onRefusal?: (result: ConnectionCommit) => void
}

export interface SceneryConnectionInstance {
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
      'enter',
      'space',
      'backspace',
      'delete',
      'escape',
    ]
  >
  readonly listenerInstanceIds: ReadonlyArray<string>
  readonly connectionPoint: ConnectionPoint
  /** Current refusal callout text (empty string when no refusal is shown). */
  readonly refusalTextProperty: Property<string>
  /** Currently focused candidate index for keyboard navigation. */
  readonly focusedCandidateIndexProperty: Property<number>
  /** Reads current `ConnectionLook` from `ConnectionPoint`. */
  look: () => ConnectionLook
  /** Previews connecting to a specific target attachment (updates rubber-band + callout). */
  previewTo: (point: Attachment) => ConnectionCandidate
  /** Attempts to commit a connection to `point` via `ConnectionPoint.commit`. */
  connectTo: (point: Attachment, entry?: Entry) => Promise<ConnectionCommit>
  /** Disconnects an existing relationship via `ConnectionPoint.disconnect`. */
  disconnectRelationship: (
    relationship: Relationship,
    entry?: Entry,
  ) => Promise<ConnectionCommit>
  /** Clears any active rubber-band preview or refusal callout. */
  clearPreview: () => void
  /** Lists active canonical relationships involving `from`. */
  existingRelationships: () => ReadonlyArray<Relationship>
  whenSettled: () => Promise<ConnectionCommit | undefined>
  sync: () => void
  dispose: () => void
}

function cubicEdgeShape(fromView: Vector2, toView: Vector2): Shape {
  const dx = toView.x - fromView.x
  const cpOffset = Math.max(28, Math.abs(dx) * 0.45)
  return new Shape()
    .moveTo(fromView.x, fromView.y)
    .cubicCurveTo(
      fromView.x + cpOffset,
      fromView.y,
      toView.x - cpOffset,
      toView.y,
      toView.x,
      toView.y,
    )
}

export function createSceneryConnection(
  options: SceneryConnectionOptions,
): SceneryConnectionInstance {
  const {
    surface,
    construction,
    from,
    fromPort = 'out',
    kind,
    points,
    name,
    accepts,
    parameters,
    portPosition,
    snapRadius = 0.75,
    portRadius = 8,
    label = `Connections from ${from.id}`,
    onCommit,
    onDisconnect,
    onRefusal,
  } = options

  const parent = options.parent ?? surface.root

  const makePoint = (entry: Entry = 'pointer') =>
    connectionPoint({
      construction,
      from,
      kind,
      fromPort,
      points,
      name,
      accepts,
      parameters,
      entry,
    })

  const cp = makePoint('pointer')

  const refusalTextProperty = new Property<string>('')
  const focusedCandidateIndexProperty = new Property<number>(0)
  const propIds = [
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
  ]

  const edgesLayer = new Node()
  const portsLayer = new Node()
  const previewPath = new Path(null, {
    stroke: '#10b981',
    lineWidth: 2.5,
    lineDash: [6, 4],
    visible: false,
    pickable: false,
  })

  const calloutText = new Text('', {
    font: '600 11px ui-sans-serif, system-ui, sans-serif',
    fill: '#991b1b',
    left: 10,
    top: 6,
  })
  const calloutBg = new Rectangle(0, 0, 220, 26, 6, 6, {
    fill: '#fef2f2',
    stroke: '#ef4444',
    lineWidth: 1.5,
  })
  const calloutNode = new Node({
    children: [calloutBg, calloutText],
    visible: false,
    pickable: false,
  })

  const sourcePortNode = new Circle(portRadius, {
    fill: '#2563eb',
    stroke: '#ffffff',
    lineWidth: 2,
    cursor: 'pointer',
    tagName: 'button',
    accessibleName: `${from.id}:${fromPort} source port`,
  })

  const statusPdomNode = new Node({
    tagName: 'p',
    innerContent: label,
    pickable: false,
  })

  const rootNode = new Node({
    children: [
      edgesLayer,
      previewPath,
      portsLayer,
      sourcePortNode,
      calloutNode,
      statusPdomNode,
    ],
    tagName: 'div',
    focusable: true,
    ariaRole: 'group',
    accessibleName: label,
  })
  parent.addChild(rootNode)

  const rootNodeInstanceId = registerNodeInstance(rootNode, surface.artifactId, {
    subjectId: from.id,
    displayInstanceId: surface.displayInstanceId,
  })
  const sourcePortNodeInstanceId = registerNodeInstance(
    sourcePortNode,
    surface.artifactId,
    {
      subjectId: from.id,
      displayInstanceId: surface.displayInstanceId,
    },
  )

  let disposed = false
  let hoveredCandidate: ConnectionCandidate | undefined
  let unregisterActiveGesture: (() => void) | undefined
  let lastActionPromise: Promise<ConnectionCommit | undefined> =
    Promise.resolve(undefined)

  // Dynamic edge listeners tracked for clean disposal on re-render / unmount.
  const edgeDisposers: Array<() => void> = []
  const activeEdgeListenerIds = new Set<string>()
  const targetPortCircles: Array<Circle> = []

  const existingRelationships = (): ReadonlyArray<Relationship> => {
    if (kind === 'signal-connection') {
      return construction
        .connections()
        .filter((c) => c.from.object.id === from.id)
    }
    if (kind === 'physical-constraint') {
      return construction
        .constraints()
        .filter((c) => c.between.some((obj) => obj.id === from.id))
    }
    return construction
      .containment()
      .filter((c) => c.parent.id === from.id)
  }

  const showRefusal = (message: string, anchorView?: Vector2) => {
    refusalTextProperty.value = message
    calloutText.string = message
    const w = Math.max(180, calloutText.width + 20)
    const h = Math.max(26, calloutText.height + 12)
    calloutBg.setRect(0, 0, w, h, 6, 6)
    if (anchorView) {
      calloutNode.setTranslation(anchorView.x + 12, anchorView.y - h - 8)
    } else {
      const src = portPosition(from.id, fromPort)
      const v = surface.transform.modelToViewXY(src.x, src.y)
      calloutNode.setTranslation(v.x + 12, v.y - h - 8)
    }
    calloutNode.visible = message.length > 0
    statusPdomNode.innerContent = message || label
    surface.renderNow()
  }

  const clearPreview = () => {
    hoveredCandidate = undefined
    previewPath.visible = false
    previewPath.shape = null
    refusalTextProperty.value = ''
    calloutNode.visible = false
    surface.renderNow()
  }

  const previewTo = (point: Attachment): ConnectionCandidate => {
    const candidate = cp.preview(point)
    hoveredCandidate = candidate
    const srcDom = portPosition(from.id, fromPort)
    const dstDom = portPosition(point.object.id, point.port)
    const srcView = surface.transform.modelToViewXY(srcDom.x, srcDom.y)
    const dstView = surface.transform.modelToViewXY(dstDom.x, dstDom.y)
    previewPath.shape = cubicEdgeShape(srcView, dstView)
    previewPath.stroke = candidate.ok ? '#10b981' : '#ef4444'
    previewPath.visible = true
    if (!candidate.ok) {
      showRefusal(candidate.words, dstView)
    } else {
      refusalTextProperty.value = ''
      calloutNode.visible = false
      statusPdomNode.innerContent = candidate.words
    }
    updateBindingFeedback(rootNodeInstanceId, {
      phase: 'preview',
      target: point,
      ok: candidate.ok,
      words: candidate.words,
      refusals: candidate.refusals,
    })
    surface.renderNow()
    return candidate
  }

  const connectTo = async (
    point: Attachment,
    entry: Entry = 'pointer',
  ): Promise<ConnectionCommit> => {
    const activeCp = makePoint(entry)
    const result = await activeCp.commit(point)
    previewPath.visible = false
    previewPath.shape = null
    if (!result.committed) {
      const dstDom = portPosition(point.object.id, point.port)
      const dstView = surface.transform.modelToViewXY(dstDom.x, dstDom.y)
      showRefusal(result.words, dstView)
      updateBindingFeedback(rootNodeInstanceId, {
        phase: 'refused',
        target: point,
        refusal: result.refusal,
        words: result.words,
      })
      onRefusal?.(result)
    } else {
      refusalTextProperty.value = ''
      calloutNode.visible = false
      statusPdomNode.innerContent = result.words
      updateBindingFeedback(rootNodeInstanceId, {
        phase: 'connected',
        relationship: result.relationship,
        words: result.words,
      })
      onCommit?.(result)
    }
    renderGraph()
    return result
  }

  const disconnectRelationship = async (
    relationship: Relationship,
    entry: Entry = 'pointer',
  ): Promise<ConnectionCommit> => {
    const activeCp = makePoint(entry)
    const result = await activeCp.disconnect(relationship)
    if (result.committed) {
      refusalTextProperty.value = ''
      calloutNode.visible = false
      statusPdomNode.innerContent = result.words
      updateBindingFeedback(rootNodeInstanceId, {
        phase: 'disconnected',
        relationship,
        words: result.words,
      })
      onDisconnect?.(result)
    } else {
      showRefusal(result.words)
      onRefusal?.(result)
    }
    renderGraph()
    return result
  }

  const disposeEdges = () => {
    for (const fn of edgeDisposers) {
      try {
        fn()
      } catch {
        // Ignore cleanup errors.
      }
    }
    edgeDisposers.length = 0
    edgesLayer.removeAllChildren()
  }

  const disposeTargetPorts = () => {
    for (const c of targetPortCircles) {
      try {
        c.dispose()
      } catch {
        // Ignore already disposed circle.
      }
    }
    targetPortCircles.length = 0
    portsLayer.removeAllChildren()
  }

  const endpointsOf = (
    rel: Relationship,
  ): { fromView: Vector2; toView: Vector2 } => {
    if (rel.kind === 'signal-connection') {
      const a = portPosition(rel.from.object.id, rel.from.port)
      const b = portPosition(rel.to.object.id, rel.to.port)
      return {
        fromView: surface.transform.modelToViewXY(a.x, a.y),
        toView: surface.transform.modelToViewXY(b.x, b.y),
      }
    }
    if (rel.kind === 'physical-constraint') {
      const aObj = rel.between[0] ?? from
      const bObj = rel.between[1] ?? from
      const a = portPosition(aObj.id, fromPort)
      const b = portPosition(bObj.id, 'anchor')
      return {
        fromView: surface.transform.modelToViewXY(a.x, a.y),
        toView: surface.transform.modelToViewXY(b.x, b.y),
      }
    }
    const a = portPosition(rel.parent.id, fromPort)
    const b = portPosition(rel.child.id, 'body')
    return {
      fromView: surface.transform.modelToViewXY(a.x, a.y),
      toView: surface.transform.modelToViewXY(b.x, b.y),
    }
  }

  const renderGraph = () => {
    if (disposed || surface.disposed) return

    const srcDom = portPosition(from.id, fromPort)
    const srcView = surface.transform.modelToViewXY(srcDom.x, srcDom.y)
    sourcePortNode.setTranslation(srcView.x, srcView.y)

    // Render candidate target port handles.
    disposeTargetPorts()
    const currentLook = cp.look()
    const focusIdx =
      currentLook.points.length > 0
        ? ((focusedCandidateIndexProperty.value % currentLook.points.length) +
            currentLook.points.length) %
          currentLook.points.length
        : 0

    currentLook.points.forEach((candidate, idx) => {
      const pt = portPosition(candidate.point.object.id, candidate.point.port)
      const v = surface.transform.modelToViewXY(pt.x, pt.y)
      const circle = new Circle(portRadius, {
        x: v.x,
        y: v.y,
        fill: candidate.ok ? '#10b981' : '#f59e0b',
        stroke: idx === focusIdx ? '#0f172a' : '#ffffff',
        lineWidth: idx === focusIdx ? 3 : 1.5,
      })
      portsLayer.addChild(circle)
      targetPortCircles.push(circle)
    })

    // Render existing canonical relationships with real Scenery FireListeners to disconnect.
    disposeEdges()
    for (const rel of existingRelationships()) {
      const { fromView, toView } = endpointsOf(rel)
      const edgePath = new Path(cubicEdgeShape(fromView, toView), {
        stroke: '#0284c7',
        lineWidth: 3,
        cursor: 'pointer',
        tagName: 'button',
        accessibleName: `Disconnect ${rel.kind === 'visual-containment' ? `${rel.parent.id}-${rel.child.id}` : rel.id}`,
      })
      const fireListener = new FireListener({
        tandem: Tandem.OPT_OUT,
        fire: () => {
          lastActionPromise = disconnectRelationship(rel, 'pointer')
        },
      })
      edgePath.addInputListener(fireListener)
      edgesLayer.addChild(edgePath)

      const edgeNodeId = registerNodeInstance(edgePath, surface.artifactId, {
        subjectId: from.id,
        displayInstanceId: surface.displayInstanceId,
      })
      const fireId = registerInputListenerInstance(
        fireListener,
        surface.artifactId,
        edgeNodeId,
      )
      activeEdgeListenerIds.add(fireId)
      registerSceneryBinding({
        artifactId: surface.artifactId,
        subjectId: from.id,
        operationOrReadId: CONSTRUCTION_ACTS.disconnect,
        sceneNodeInstanceId: edgeNodeId,
        inputListenerInstanceId: fireId,
        displayInstanceId: surface.displayInstanceId,
        role: 'connect',
      })

      edgeDisposers.push(() => {
        if (edgePath.hasInputListener(fireListener)) {
          edgePath.removeInputListener(fireListener)
        }
        try {
          fireListener.dispose()
          edgePath.dispose()
        } catch {
          // Ignore already disposed edge.
        }
        detachNodeFromDisplay(surface.displayInstanceId, edgeNodeId)
        activeEdgeListenerIds.delete(fireId)
        markInstanceDisposed(fireId)
        markInstanceDisposed(edgeNodeId)
      })
    }

    surface.renderNow()
  }

  const findNearestCandidate = (modelPt: Vector2): Attachment | undefined => {
    let best: Attachment | undefined
    let bestDist = snapRadius
    for (const candidate of cp.look().points) {
      const pos = portPosition(candidate.point.object.id, candidate.point.port)
      const dist = Math.hypot(modelPt.x - pos.x, modelPt.y - pos.y)
      if (dist <= bestDist) {
        bestDist = dist
        best = candidate.point
      }
    }
    return best
  }

  let dragCancelled = false
  const dragListener = new DragListener({
    transform: surface.transform.toTransform3(),
    translateNode: false,
    tandem: Tandem.OPT_OUT,
    start: () => {
      if (disposed) return
      dragCancelled = false
      hoveredCandidate = undefined
      unregisterActiveGesture = surface.registerActiveGesture(() => {
        dragCancelled = true
        clearPreview()
        dragListener.interrupt()
      })
    },
    drag: (_event, listener) => {
      if (disposed || dragCancelled || listener.interrupted) return
      const modelPt = listener.modelPoint
      const nearest = findNearestCandidate(modelPt)
      if (nearest) {
        previewTo(nearest)
      } else {
        hoveredCandidate = undefined
        const srcDom = portPosition(from.id, fromPort)
        const srcView = surface.transform.modelToViewXY(srcDom.x, srcDom.y)
        const curView = surface.transform.modelToView(modelPt)
        previewPath.shape = cubicEdgeShape(srcView, curView)
        previewPath.stroke = '#64748b'
        previewPath.visible = true
        calloutNode.visible = false
        surface.renderNow()
      }
    },
    end: (_event, listener) => {
      unregisterActiveGesture?.()
      unregisterActiveGesture = undefined
      if (disposed || dragCancelled || listener.interrupted) {
        clearPreview()
        return
      }
      const target = hoveredCandidate?.point
      hoveredCandidate = undefined
      if (target) {
        lastActionPromise = connectTo(target, 'pointer')
      } else {
        clearPreview()
      }
    },
  })

  const keyList = [
    'arrowLeft',
    'arrowRight',
    'arrowUp',
    'arrowDown',
    'enter',
    'space',
    'backspace',
    'delete',
    'escape',
  ] as const

  const keyboardListener = new KeyboardListener({
    keys: keyList,
    fire: (_event, keysPressed) => {
      if (disposed) return
      const candidates = cp.look().points
      if (keysPressed === 'escape') {
        clearPreview()
        return
      }
      if (keysPressed === 'backspace' || keysPressed === 'delete') {
        const rel = existingRelationships()[0]
        if (rel) {
          lastActionPromise = disconnectRelationship(rel, 'keyboard')
        }
        return
      }
      if (candidates.length === 0) return
      if (keysPressed === 'arrowRight' || keysPressed === 'arrowDown') {
        const next = (focusedCandidateIndexProperty.value + 1) % candidates.length
        focusedCandidateIndexProperty.value = next
        previewTo(candidates[next]!.point)
        renderGraph()
        return
      }
      if (keysPressed === 'arrowLeft' || keysPressed === 'arrowUp') {
        const next =
          (focusedCandidateIndexProperty.value - 1 + candidates.length) %
          candidates.length
        focusedCandidateIndexProperty.value = next
        previewTo(candidates[next]!.point)
        renderGraph()
        return
      }
      if (keysPressed === 'enter' || keysPressed === 'space') {
        const idx =
          ((focusedCandidateIndexProperty.value % candidates.length) +
            candidates.length) %
          candidates.length
        const selected = candidates[idx]
        if (selected) {
          lastActionPromise = connectTo(selected.point, 'keyboard')
        }
      }
    },
  })

  sourcePortNode.addInputListener(dragListener)
  rootNode.addInputListener(keyboardListener)

  const dragListenerId = registerInputListenerInstance(
    dragListener,
    surface.artifactId,
    sourcePortNodeInstanceId,
  )
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    rootNodeInstanceId,
  )

  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId: from.id,
    operationOrReadId: CONSTRUCTION_ACTS.connect,
    sceneNodeInstanceId: rootNodeInstanceId,
    inputListenerInstanceId: dragListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'connect',
    feedbackObservation: { phase: 'idle', kind },
  })
  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId: from.id,
    operationOrReadId: CONSTRUCTION_ACTS.connect,
    sceneNodeInstanceId: rootNodeInstanceId,
    inputListenerInstanceId: keyListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'connect',
    feedbackObservation: { phase: 'idle', kind },
  })

  const subIds = [
    registerOwnedResource('subscription', surface.artifactId),
    registerOwnedResource('subscription', surface.artifactId),
  ]
  const unsubConstruction = construction.subscribe(() => renderGraph())
  const unsubTransform = surface.transform.subscribe(() => renderGraph())

  renderGraph()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterActiveGesture?.()
    unregisterActiveGesture = undefined
    unregisterCleanup()
    unsubConstruction()
    unsubTransform()
    for (const id of subIds) markInstanceDisposed(id)

    disposeEdges()
    disposeTargetPorts()

    if (sourcePortNode.hasInputListener(dragListener)) {
      sourcePortNode.removeInputListener(dragListener)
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
      refusalTextProperty.dispose()
      focusedCandidateIndexProperty.dispose()
    } catch {
      // Ignore already disposed properties.
    }
    for (const id of propIds) markInstanceDisposed(id)

    detachNodeFromDisplay(surface.displayInstanceId, sourcePortNodeInstanceId)
    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)
    if (parent.hasChild(rootNode)) {
      parent.removeChild(rootNode)
    }
    try {
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed children.
    }
    markInstanceDisposed(sourcePortNodeInstanceId)
    markInstanceDisposed(rootNodeInstanceId)
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    subjectId: from.id,
    node: rootNode,
    nodeInstanceId: rootNodeInstanceId,
    dragListener,
    keyboardListener,
    get listenerInstanceIds() {
      return [dragListenerId, keyListenerId, ...activeEdgeListenerIds]
    },
    connectionPoint: cp,
    refusalTextProperty,
    focusedCandidateIndexProperty,
    look: () => cp.look(),
    previewTo,
    connectTo,
    disconnectRelationship,
    clearPreview,
    existingRelationships,
    whenSettled: () => lastActionPromise,
    sync: renderGraph,
    dispose,
  }
}

export type SceneryConnectionProps = Omit<
  SceneryConnectionOptions,
  'surface'
> & {
  onReady?: (handle: SceneryConnectionInstance) => void
}

export function SceneryConnection(props: SceneryConnectionProps): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryConnection({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.construction, props.from.id, props.kind, props.fromPort])
  return null
}
