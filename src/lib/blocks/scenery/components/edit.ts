/**
 * Direct-manipulation structural edit controls component over real
 * `scenerystack@3.0.0` (`Node`, `Circle`, `Rectangle`, `Text`, `FireListener`,
 * `KeyboardListener`, `Property`, `Tandem`) and shared screen-sized
 * `RectangularPushButton` controls.
 *
 * Satisfies TR-26 / AC-26 / P-08 and Immersive 1.1 framing/controls:
 * - Renders screen-sized Scenery stage controls (`+ Add Subject`, contextual
 *   `Delete Selected`, and quiet `Undo`) built on real `scenerystack/sun`
 *   `RectangularPushButton`s.
 * - Exclusion-aware placement via `placeSceneryOverlay` + `surface.exclusions`
 *   when `position` is omitted (and clamps/avoids exclusions even when given).
 * - Backed strictly by `editable` (`@theorem/sdk`) and `CONSTRUCTION_ACTS`
 *   (`create`, `delete`, `connect`, `disconnect`), passing `expectedRevision`
 *   for stale-revision protection.
 */
import '../init'
import { useEffect } from 'react'
import { Property } from 'scenerystack/axon'
import {
  Circle,
  FireListener,
  KeyboardListener,
  Node,
  Rectangle,
  Text,
} from 'scenerystack/scenery'
import { Tandem } from 'scenerystack/tandem'
import type { IntegerText } from '@theorem/runtime'
import { CONSTRUCTION_ACTS, editable } from '@theorem/sdk'
import type {
  Construction,
  DefinitionRef,
  EditPreview,
  EditResult,
  EditUndo,
  Entry,
  Preview,
  Receipt,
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

export interface StructuralCreateSpec {
  id: string
  definition: DefinitionRef
  args: unknown
  /** Optional domain coordinates for rendering the live preview ghost node. */
  previewPosition?: { x: number; y: number }
}

export interface SceneryStructuralEditOptions {
  surface: ScenerySurfaceHandle
  parent?: Node
  construction: Construction
  /** Subject ID associated with provenance (or `'construction'` when artifact-level). */
  subjectId?: string
  /** Factory generating the next subject spec when Add Subject is triggered. */
  nextCreateSpec: () => StructuralCreateSpec
  /** Initially selected subject ID for Delete Selected. */
  initialSelectedId?: string | null
  /** Optional top-left toolbar position in CSS pixels; auto-placed via `placeSceneryOverlay` if omitted. */
  position?: { x: number; y: number }
  /** Optional stage-space obstacles (e.g. subject board, memory choices) to avoid. */
  avoidRects?: () => ReadonlyArray<SceneryRect>
  /** Preferred overlay anchor when auto-placed (default: `'top-start'`). */
  preferredAnchor?: SceneryOverlayAnchor
  /** Optional declared consequence callback forwarded to `editable(...)`. */
  consequence?: (given: {
    before: unknown
    after: unknown
  }) => ReadonlyArray<string>
  onCreate?: (receipt: Receipt) => void
  onDelete?: (receipt: Receipt) => void
  onUndo?: (undone: EditUndo) => void
}

export interface SceneryStructuralEditInstance {
  readonly subjectId: string
  readonly node: Node
  readonly nodeInstanceId: string
  readonly ghostNode: Circle
  readonly ghostNodeInstanceId: string
  readonly addListener: FireListener
  readonly deleteListener: FireListener
  readonly undoListener: FireListener
  readonly keyboardListener: KeyboardListener<
    readonly ['a', 'delete', 'backspace', 'z', 'escape']
  >
  readonly listenerInstanceIds: ReadonlyArray<string>
  /** Selected subject ID (view selection state only). */
  readonly selectedSubjectIdProperty: Property<string | null>
  /** Status / refusal / last undone words displayed in the toolbar. */
  readonly statusWordsProperty: Property<string>
  /** Selects a subject ID for deletion/inspection. */
  selectSubject: (subjectId: string | null) => void
  /** Previews creating a subject and displays the live ghost node on stage. */
  previewCreate: (spec?: StructuralCreateSpec) => Promise<Preview>
  /** Commits `CONSTRUCTION_ACTS.create` through `Construction.dispatch`. */
  createSubject: (
    spec?: StructuralCreateSpec,
    options?: { expectedRevision?: IntegerText; entry?: Entry },
  ) => Promise<Receipt>
  /** Previews a subject-level edit through `editable(...)`. */
  previewEdit: (
    targetId: string,
    operation: string,
    args: unknown,
  ) => Promise<EditPreview>
  /** Commits a subject-level edit with explicit `expectedRevision` stale-revision protection. */
  commitEdit: (
    targetId: string,
    operation: string,
    args: unknown,
    options?: { expectedRevision?: IntegerText; entry?: Entry },
  ) => Promise<EditResult>
  /** Deletes a subject through `CONSTRUCTION_ACTS.delete` with `expectedRevision` protection. */
  deleteSubject: (
    targetId?: string,
    options?: { expectedRevision?: IntegerText; entry?: Entry },
  ) => Promise<Receipt | undefined>
  /** Undoes the latest construction edit and reports the restored words. */
  undo: () => EditUndo | undefined
  /** Hides any active create preview ghost. */
  clearPreview: () => void
  whenSettled: () => Promise<unknown>
  sync: () => void
  dispose: () => void
}

export function createSceneryStructuralEdit(
  options: SceneryStructuralEditOptions,
): SceneryStructuralEditInstance {
  const {
    surface,
    construction,
    subjectId = 'construction',
    nextCreateSpec,
    initialSelectedId = null,
    position,
    avoidRects,
    preferredAnchor = 'top-start',
    consequence,
    onCreate,
    onDelete,
    onUndo,
  } = options

  const parent = options.parent ?? surface.root

  const selectedSubjectIdProperty = new Property<string | null>(
    initialSelectedId,
  )
  const statusWordsProperty = new Property<string>('Ready to edit.')
  const propIds = [
    registerOwnedResource('property', surface.artifactId),
    registerOwnedResource('property', surface.artifactId),
  ]

  // Live stage preview ghost for pending structural additions.
  const ghostNode = new Circle(14, {
    fill: 'rgba(16, 185, 129, 0.22)',
    stroke: '#10b981',
    lineWidth: 2,
    lineDash: [5, 3],
    visible: false,
    pickable: false,
  })
  parent.addChild(ghostNode)
  const ghostNodeInstanceId = registerNodeInstance(
    ghostNode,
    surface.artifactId,
    {
      subjectId,
      displayInstanceId: surface.displayInstanceId,
    },
  )

  const dark = detectSurfaceDarkTheme()
  const initialTargetH = controlTargetHeight(surface.transform.viewport.width)

  let disposed = false
  let activePreviewPosition: { x: number; y: number } | null = null
  let lastPending: Promise<unknown> = Promise.resolve(undefined)
  let lastPlacement: { x: number; y: number } | null = position
    ? { x: position.x, y: position.y }
    : null

  const buttonsLayer = new Node()
  const statusText = new Text(statusWordsProperty.value, {
    font: `500 ${SCENERY_CONTROL_TOKENS.metaFontPx}px ui-sans-serif, system-ui, sans-serif`,
    fill: dark ? '#cbd5e1' : '#334155',
    left: 10,
    top: initialTargetH + 18,
    pickable: false,
  })
  const barBg = new Rectangle(0, 0, 320, initialTargetH + 40, 12, 12, {
    fill: dark ? 'rgba(15, 23, 42, 0.90)' : 'rgba(255, 255, 255, 0.94)',
    stroke: dark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.48)',
    lineWidth: 1.25,
    pickable: false,
  })

  const statusPdomNode = new Node({
    tagName: 'p',
    innerContent: statusWordsProperty.value,
    pickable: false,
  })

  const rootNode = new Node({
    children: [barBg, buttonsLayer, statusText, statusPdomNode],
    x: position?.x ?? SCENERY_CONTROL_TOKENS.edgeInsetPx,
    y: position?.y ?? SCENERY_CONTROL_TOKENS.edgeInsetPx,
    tagName: 'div',
    focusable: true,
    ariaRole: 'toolbar',
    accessibleName: 'Structural edit controls',
  })
  parent.addChild(rootNode)

  const rootNodeInstanceId = registerNodeInstance(rootNode, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
  })

  const addListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) {
        lastPending = createSubject(undefined, { entry: 'pointer' })
      }
    },
  })
  const deleteListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) {
        lastPending = deleteSubject(undefined, { entry: 'pointer' })
      }
    },
  })
  const undoListener = new FireListener({
    tandem: Tandem.OPT_OUT,
    fire: () => {
      if (!disposed) undo()
    },
  })

  const addBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Add Subject',
    accessibleName: 'Add new subject to construction',
    emphasis: 'secondary',
    icon: 'plus',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    subjectId,
    onPress: () => {
      if (!disposed) addListener.fire(null)
    },
  })
  const deleteBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Delete Selected',
    accessibleName: 'Delete selected subject',
    emphasis: 'ghost',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    disabled: true,
    subjectId,
    onPress: () => {
      if (!disposed) deleteListener.fire(null)
    },
  })
  const undoBtn = createSceneryActionButton({
    surface,
    parent: buttonsLayer,
    label: 'Undo (0)',
    accessibleName: 'Undo latest edit',
    emphasis: 'ghost',
    icon: 'undo',
    fontSize: SCENERY_CONTROL_TOKENS.secondaryFontPx,
    minHeight: initialTargetH,
    disabled: true,
    subjectId,
    onPress: () => {
      if (!disposed) undoListener.fire(null)
    },
  })

  const layoutToolbar = () => {
    if (disposed || surface.disposed) return
    const vp = surface.transform.viewport
    const targetH = controlTargetHeight(vp.width)
    const pad = 8
    const gap = SCENERY_CONTROL_TOKENS.gapPx
    const maxToolbarW = Math.max(
      180,
      Math.min(460, vp.width - SCENERY_CONTROL_TOKENS.edgeInsetPx * 2),
    )

    addBtn.setMinHeight(targetH)
    deleteBtn.setMinHeight(targetH)
    undoBtn.setMinHeight(targetH)

    let curX = pad
    let curY = pad
    let rowMaxH = targetH
    let maxBtnRight = pad
    for (const btn of [addBtn, deleteBtn, undoBtn]) {
      const bw = Math.ceil(btn.node.width)
      const bh = Math.ceil(btn.node.height)
      if (curX > pad && curX + bw > maxToolbarW - pad) {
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

    statusText.maxWidth = Math.max(120, maxToolbarW - pad * 2)
    statusText.left = pad
    statusText.top = curY + rowMaxH + 8

    const w = Math.min(
      maxToolbarW,
      Math.max(
        220,
        maxBtnRight + pad,
        Math.ceil(statusText.width) + pad * 2,
      ),
    )
    const h = Math.ceil(statusText.bottom) + pad
    barBg.setRect(0, 0, w, h, 12, 12)

    const placed = placeSceneryOverlay({
      viewport: vp,
      size: { width: w, height: h },
      exclusions: surface.exclusions,
      obstacles: avoidRects?.() ?? [],
      composerRect: surface.composerRect,
      preferredAnchor,
      previous: lastPlacement,
    })
    lastPlacement = { x: placed.x, y: placed.y }
    rootNode.setTranslation(placed.x, placed.y)
  }

  const setStatus = (words: string) => {
    if (disposed) return
    statusWordsProperty.value = words
    statusText.string = words
    statusPdomNode.innerContent = words
    layoutToolbar()
    surface.renderNow()
  }

  const updateGhostPosition = () => {
    if (disposed || !activePreviewPosition) return
    const v = surface.transform.modelToViewXY(
      activePreviewPosition.x,
      activePreviewPosition.y,
    )
    ghostNode.setTranslation(v.x, v.y)
  }

  const sync = () => {
    if (disposed || surface.disposed) return
    const depth = construction.undoDepth
    const canUndo = construction.canUndo
    const objectCount = construction.objects().length

    addBtn.setEmphasis(objectCount === 0 ? 'primary' : 'secondary')

    undoBtn.setLabel(`Undo (${depth})`)
    undoBtn.setEmphasis(canUndo ? 'secondary' : 'ghost')
    undoBtn.setDisabled(!canUndo)

    const selected = selectedSubjectIdProperty.value
    const hasSelected = Boolean(selected && construction.object(selected))
    const wasDeleteFocused = deleteBtn.node.focused
    deleteBtn.setEmphasis(hasSelected ? 'danger' : 'ghost')
    deleteBtn.setDisabled(!hasSelected)
    if (wasDeleteFocused && !hasSelected) {
      addBtn.focus()
    }

    layoutToolbar()
    updateGhostPosition()
    updateBindingFeedback(rootNodeInstanceId, {
      revision: construction.revision,
      objectCount,
      canUndo,
      undoDepth: depth,
      selectedSubjectId: selected,
      status: statusWordsProperty.value,
    })
    surface.renderNow()
  }

  const clearPreview = () => {
    activePreviewPosition = null
    ghostNode.visible = false
    surface.renderNow()
  }

  const selectSubject = (id: string | null) => {
    selectedSubjectIdProperty.value = id
    sync()
  }

  const previewCreate = async (
    spec?: StructuralCreateSpec,
  ): Promise<Preview> => {
    const chosen = spec ?? nextCreateSpec()
    const preview = await construction.preview(CONSTRUCTION_ACTS.create, {
      target: { id: chosen.id, definition: chosen.definition },
      args: chosen.args,
      entry: 'pointer',
    })
    if (preview.accepted) {
      const pos = chosen.previewPosition ?? { x: 0, y: 0 }
      activePreviewPosition = pos
      updateGhostPosition()
      ghostNode.stroke = '#10b981'
      ghostNode.fill = 'rgba(16, 185, 129, 0.22)'
      ghostNode.visible = true
      setStatus(`Preview: would add ${chosen.id}.`)
    } else {
      ghostNode.visible = false
      setStatus(`Preview refused: ${preview.refusal.message}`)
    }
    sync()
    return preview
  }

  const createSubject = async (
    spec?: StructuralCreateSpec,
    opts: { expectedRevision?: IntegerText; entry?: Entry } = {},
  ): Promise<Receipt> => {
    const chosen = spec ?? nextCreateSpec()
    clearPreview()
    const receipt = await construction.dispatch(CONSTRUCTION_ACTS.create, {
      target: { id: chosen.id, definition: chosen.definition },
      args: chosen.args,
      ...(opts.expectedRevision !== undefined && {
        expectedRevision: opts.expectedRevision,
      }),
      entry: opts.entry ?? 'pointer',
    })
    if (receipt.outcome === 'accepted') {
      selectedSubjectIdProperty.value = chosen.id
      setStatus(`Added ${chosen.id} at revision ${receipt.revision}.`)
      onCreate?.(receipt)
    } else {
      setStatus(
        receipt.refusal?.message ??
          `Could not add ${chosen.id} (${receipt.outcome}).`,
      )
    }
    sync()
    return receipt
  }

  const previewEdit = async (
    targetId: string,
    operation: string,
    args: unknown,
  ): Promise<EditPreview> => {
    const fb = editable({
      construction,
      operation,
      target: targetId,
      ...(consequence && { consequence }),
    })
    const result = await fb.preview(args)
    setStatus(result.words)
    sync()
    return result
  }

  const commitEdit = async (
    targetId: string,
    operation: string,
    args: unknown,
    opts: { expectedRevision?: IntegerText; entry?: Entry } = {},
  ): Promise<EditResult> => {
    const instance = construction.object(targetId)
    if (!instance) {
      const missingReceipt = await construction.dispatch(operation, {
        target: { id: targetId, definition: { id: 'unknown', version: '1' } },
        args,
        ...(opts.expectedRevision !== undefined && {
          expectedRevision: opts.expectedRevision,
        }),
        entry: opts.entry ?? 'pointer',
      })
      const msg =
        missingReceipt.refusal?.message ??
        `Subject ${targetId} is not in this construction.`
      setStatus(msg)
      return {
        outcome: missingReceipt.outcome,
        receipt: missingReceipt,
        consequences: [],
        undoable: false,
        words: msg,
        ...(missingReceipt.refusal && { refusal: missingReceipt.refusal }),
      }
    }

    const expectedRevision = opts.expectedRevision ?? instance.revision
    const fb = editable({
      construction,
      operation,
      target: targetId,
      entry: opts.entry ?? 'pointer',
      ...(consequence && { consequence }),
    })
    const before = instance.state
    const receipt = await construction.dispatch(operation, {
      target: { id: instance.id, definition: instance.definition },
      args,
      expectedRevision,
      entry: opts.entry ?? 'pointer',
    })
    if (receipt.outcome !== 'accepted') {
      const msg =
        receipt.refusal?.message ?? `${targetId} edit was ${receipt.outcome}.`
      setStatus(msg)
      sync()
      return {
        outcome: receipt.outcome,
        receipt,
        consequences: [],
        undoable: false,
        words: msg,
        ...(receipt.refusal && { refusal: receipt.refusal }),
      }
    }
    const after = construction.object(targetId)?.state
    const declared = consequence ? consequence({ before, after }) : []
    const words =
      declared.length > 0
        ? declared.join(' ')
        : `Updated ${fb.object.id} at revision ${receipt.revision}.`
    setStatus(words)
    sync()
    return {
      outcome: receipt.outcome,
      receipt,
      state: after,
      consequences: declared,
      undoable: construction.canUndo,
      words,
    }
  }

  const deleteSubject = async (
    targetId?: string,
    opts: { expectedRevision?: IntegerText; entry?: Entry } = {},
  ): Promise<Receipt | undefined> => {
    const id = targetId ?? selectedSubjectIdProperty.value
    if (!id) return undefined
    const instance = construction.object(id)
    if (!instance) {
      setStatus(`Cannot delete ${id}: not found.`)
      return undefined
    }
    const expectedRevision = opts.expectedRevision ?? instance.revision
    const receipt = await construction.dispatch(CONSTRUCTION_ACTS.delete, {
      target: { id: instance.id, definition: instance.definition },
      args: {},
      expectedRevision,
      entry: opts.entry ?? 'pointer',
    })
    if (receipt.outcome === 'accepted') {
      if (selectedSubjectIdProperty.value === id) {
        const remaining = construction.objects()[0]?.id ?? null
        selectedSubjectIdProperty.value = remaining
      }
      setStatus(`Deleted ${id} at revision ${receipt.revision}.`)
      onDelete?.(receipt)
    } else {
      setStatus(
        receipt.refusal?.message ??
          `Delete ${id} refused (${receipt.outcome}).`,
      )
    }
    sync()
    return receipt
  }

  const undo = (): EditUndo | undefined => {
    const selected = selectedSubjectIdProperty.value
    const liveTarget =
      (selected && construction.object(selected)?.id) ||
      construction.objects()[0]?.id

    if (liveTarget) {
      const fb = editable({
        construction,
        operation: CONSTRUCTION_ACTS.delete,
        target: liveTarget,
      })
      const undone = fb.undo()
      if (!undone) {
        setStatus('Nothing to undo.')
        sync()
        return undefined
      }
      setStatus(undone.words)
      onUndo?.(undone)
      sync()
      return undone
    }

    const raw = construction.undo()
    if (!raw) {
      setStatus('Nothing to undo.')
      sync()
      return undefined
    }
    const undone: EditUndo = {
      operation: raw.operation,
      revision: raw.revision,
      restored: raw.restored.map((entry) => ({
        object: entry.object,
        words: `${entry.object.id}: ${JSON.stringify(entry.state)}`,
      })),
      words: `${raw.operation.name} undone at revision ${raw.revision}.`,
    }
    setStatus(undone.words)
    onUndo?.(undone)
    sync()
    return undone
  }

  const keyList = ['a', 'delete', 'backspace', 'z', 'escape'] as const
  const keyboardListener = new KeyboardListener({
    keys: keyList,
    fire: (_event, keysPressed) => {
      if (disposed) return
      if (keysPressed === 'a') {
        lastPending = createSubject(undefined, { entry: 'keyboard' })
      } else if (keysPressed === 'delete' || keysPressed === 'backspace') {
        lastPending = deleteSubject(undefined, { entry: 'keyboard' })
      } else if (keysPressed === 'z') {
        undo()
      } else if (keysPressed === 'escape') {
        clearPreview()
      }
    },
  })
  rootNode.addInputListener(keyboardListener)

  const addListenerId = registerInputListenerInstance(
    addListener,
    surface.artifactId,
    addBtn.nodeInstanceId,
  )
  const deleteListenerId = registerInputListenerInstance(
    deleteListener,
    surface.artifactId,
    deleteBtn.nodeInstanceId,
  )
  const undoListenerId = registerInputListenerInstance(
    undoListener,
    surface.artifactId,
    undoBtn.nodeInstanceId,
  )
  const keyListenerId = registerInputListenerInstance(
    keyboardListener,
    surface.artifactId,
    rootNodeInstanceId,
  )

  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: CONSTRUCTION_ACTS.create,
    sceneNodeInstanceId: rootNodeInstanceId,
    inputListenerInstanceId: addListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'edit',
  })
  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: CONSTRUCTION_ACTS.delete,
    sceneNodeInstanceId: rootNodeInstanceId,
    inputListenerInstanceId: deleteListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'edit',
  })
  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: 'construction.undo',
    sceneNodeInstanceId: rootNodeInstanceId,
    inputListenerInstanceId: undoListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'edit',
  })
  registerSceneryBinding({
    artifactId: surface.artifactId,
    subjectId,
    operationOrReadId: CONSTRUCTION_ACTS.create,
    sceneNodeInstanceId: rootNodeInstanceId,
    inputListenerInstanceId: keyListenerId,
    displayInstanceId: surface.displayInstanceId,
    role: 'edit',
  })

  const subIds = [
    registerOwnedResource('subscription', surface.artifactId),
    registerOwnedResource('subscription', surface.artifactId),
    registerOwnedResource('subscription', surface.artifactId),
  ]
  const unsubConstruction = construction.subscribe(() => sync())
  const unsubTransform = surface.transform.subscribe(() => {
    layoutToolbar()
    updateGhostPosition()
    surface.renderNow()
  })
  const unsubExclusions = surface.subscribeExclusions(() => {
    layoutToolbar()
    surface.renderNow()
  })

  sync()

  const dispose = () => {
    if (disposed) return
    disposed = true
    unregisterCleanup()
    unsubConstruction()
    unsubTransform()
    unsubExclusions()
    for (const id of subIds) markInstanceDisposed(id)

    if (rootNode.hasInputListener(keyboardListener)) {
      rootNode.removeInputListener(keyboardListener)
    }
    try {
      addListener.dispose()
      deleteListener.dispose()
      undoListener.dispose()
      keyboardListener.dispose()
    } catch {
      // Ignore partial disposal errors.
    }
    markInstanceDisposed(addListenerId)
    markInstanceDisposed(deleteListenerId)
    markInstanceDisposed(undoListenerId)
    markInstanceDisposed(keyListenerId)

    addBtn.dispose()
    deleteBtn.dispose()
    undoBtn.dispose()

    try {
      selectedSubjectIdProperty.dispose()
      statusWordsProperty.dispose()
    } catch {
      // Ignore already disposed properties.
    }
    for (const id of propIds) markInstanceDisposed(id)

    detachNodeFromDisplay(surface.displayInstanceId, ghostNodeInstanceId)
    detachNodeFromDisplay(surface.displayInstanceId, rootNodeInstanceId)

    if (parent.hasChild(ghostNode)) parent.removeChild(ghostNode)
    if (parent.hasChild(rootNode)) parent.removeChild(rootNode)
    try {
      ghostNode.dispose()
      rootNode.disposeSubtree()
    } catch {
      // Ignore already disposed nodes.
    }
    markInstanceDisposed(ghostNodeInstanceId)
    markInstanceDisposed(rootNodeInstanceId)
    surface.renderNow()
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    subjectId,
    node: rootNode,
    nodeInstanceId: rootNodeInstanceId,
    ghostNode,
    ghostNodeInstanceId,
    addListener,
    deleteListener,
    undoListener,
    keyboardListener,
    listenerInstanceIds: [
      addListenerId,
      deleteListenerId,
      undoListenerId,
      keyListenerId,
    ],
    selectedSubjectIdProperty,
    statusWordsProperty,
    selectSubject,
    previewCreate,
    createSubject,
    previewEdit,
    commitEdit,
    deleteSubject,
    undo,
    clearPreview,
    whenSettled: () => lastPending,
    sync,
    dispose,
  }
}

export type SceneryStructuralEditProps = Omit<
  SceneryStructuralEditOptions,
  'surface'
> & {
  onReady?: (handle: SceneryStructuralEditInstance) => void
}

export function SceneryStructuralEdit(props: SceneryStructuralEditProps): null {
  const surface = useScenerySurface()
  useEffect(() => {
    if (!surface || surface.disposed) return
    const handle = createSceneryStructuralEdit({ ...props, surface })
    props.onReady?.(handle)
    return () => handle.dispose()
  }, [surface, props.construction])
  return null
}
