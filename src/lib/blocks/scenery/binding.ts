/**
 * Canonical subject binding and entry-independent reconciliation for `@theorem/scenery`.
 *
 * Preserves Theorem's single canonical owner (D-02 / TR-03 / TR-08):
 * - A Scenery `Node` is a view projection of an existing `Construction` subject ID,
 *   never a second persistent store or durable ID.
 * - Owned Axon `Property` instances project canonical readback into Scenery geometry
 *   and dispose cleanly on removal or unmount.
 * - Entry-independent reconciliation (`reconcileScenerySubjects`) binds subjects
 *   whether they arrive by program, person, agent, import, or revision — without
 *   tearing down unrelated live subject nodes mid-gesture.
 */
import { Property } from 'scenerystack/axon'
import type { Node } from 'scenerystack/scenery'
import { ARTIFACT_RUNTIME_SCHEMA, ENTITY_SELECTOR } from '@theorem/runtime'
import type { ArtifactSourceRef, ContextSession } from '@theorem/runtime'
import type {
  Construction,
  InteractionEnd,
  InteractionLease,
  ObjectInstance,
  ObjectRef,
  SharedControl,
} from '@theorem/sdk'
import { objectAnchor } from '@theorem/sdk'
import {
  detachNodeFromDisplay,
  markInstanceDisposed,
  registerNodeInstance,
  registerOwnedResource,
} from './registry'
import type { ScenerySurfaceHandle } from './surface'

export interface AnchorWriter {
  set: (
    id: string,
    anchor: {
      box: { x: number; y: number; width: number; height: number }
      visible: boolean
    },
  ) => void
  commit: () => void
}

export interface BindScenerySubjectOptions<TState = unknown> {
  surface: ScenerySurfaceHandle
  construction: Construction
  subjectId: string
  node: Node
  /** Optional shared control coordinator for human/agent lease handoff. */
  control?: SharedControl
  /** Optional context session for focus/selection provenance. */
  context?: ContextSession
  /** Source ref used to auto-initialize an unset ContextSession before focus/select. */
  source?: ArtifactSourceRef
  /** Optional annotation anchor store (`object:<subjectId>`). */
  anchors?: AnchorWriter
  /** Projects canonical state onto the Scenery Node (never writes back to Construction). */
  project: (state: TState, node: Node, instance: ObjectInstance<TState>) => void
  /** Optional callback invoked when the subject is deleted/retired from Construction. */
  onRemoved?: () => void
}

export interface ScenerySubjectBinding<TState = unknown> {
  readonly subjectId: string
  readonly objectRef: ObjectRef
  readonly node: Node
  readonly nodeInstanceId: string
  /** Read-only derived Axon Property projecting canonical state (never authoritative). */
  readonly stateProperty: Property<TState | undefined>
  /** Re-projects current canonical state onto the Scenery node and updates anchors. */
  sync: () => void
  /** Acquires a human lease on SharedControl (if provided). */
  acquireHumanLease: () => InteractionLease | undefined
  /** Releases an active human lease on SharedControl. */
  releaseHumanLease: (lease: InteractionLease | undefined, end: InteractionEnd) => void
  /** Focuses and selects this subject in ContextSession (if provided). */
  focusSubject: () => void
  /** Unsubscribes and disposes owned Property/resources cleanly. */
  dispose: () => void
}

function updateNodeAnchor(
  anchors: AnchorWriter | undefined,
  surface: ScenerySurfaceHandle,
  subjectId: string,
  node: Node,
  visible: boolean,
): void {
  if (!anchors) return
  const b = node.bounds
  const hasBox = b.isValid() && b.isFinite()
  anchors.set(objectAnchor(subjectId), {
    box: hasBox
      ? { x: b.minX, y: b.minY, width: Math.max(1, b.width), height: Math.max(1, b.height) }
      : { x: 0, y: 0, width: 0, height: 0 },
    visible: visible && hasBox && !surface.disposed,
  })
  anchors.commit()
}

export function bindScenerySubject<TState = unknown>(
  options: BindScenerySubjectOptions<TState>,
): ScenerySubjectBinding<TState> {
  const { surface, construction, subjectId, node, control, context, source, anchors, project, onRemoved } =
    options

  const initial = construction.object(subjectId) as ObjectInstance<TState> | undefined
  if (!initial) {
    throw new Error(`Cannot bind Scenery node: subject "${subjectId}" does not exist in Construction.`)
  }
  const ref: ObjectRef = {
    id: initial.id,
    definition: { ...initial.definition },
  }

  const nodeInstanceId = registerNodeInstance(node, surface.artifactId, {
    subjectId,
    displayInstanceId: surface.displayInstanceId,
  })
  const propResourceId = registerOwnedResource('property', surface.artifactId)
  const subResourceId = registerOwnedResource('subscription', surface.artifactId)

  const stateProperty = new Property<TState | undefined>(structuredClone(initial.state))
  let disposed = false

  const applyProjection = (instance: ObjectInstance<TState>) => {
    if (disposed || surface.disposed) return
    project(instance.state, node, instance)
    updateNodeAnchor(anchors, surface, subjectId, node, node.visible)
    surface.renderNow()
  }

  // Initial projection directly from canonical readback (never mistaken for user edit).
  applyProjection(initial)

  const sync = () => {
    if (disposed || surface.disposed) return
    const current = construction.object(subjectId) as ObjectInstance<TState> | undefined
    if (!current) {
      updateNodeAnchor(anchors, surface, subjectId, node, false)
      onRemoved?.()
      return
    }
    stateProperty.value = structuredClone(current.state)
    applyProjection(current)
  }

  const unsubscribeConstruction = construction.subscribe(() => sync())
  const unsubscribeTransform = surface.transform.subscribe(() => {
    const current = construction.object(subjectId) as ObjectInstance<TState> | undefined
    if (current) applyProjection(current)
  })

  const ensureContextBinding = () => {
    if (!context) return
    if (!context.current && source) {
      context.set({
        schema: ARTIFACT_RUNTIME_SCHEMA,
        presentation: { source },
      })
    }
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    unsubscribeConstruction()
    unsubscribeTransform()
    updateNodeAnchor(anchors, surface, subjectId, node, false)
    detachNodeFromDisplay(surface.displayInstanceId, nodeInstanceId)
    try {
      stateProperty.dispose()
    } catch {
      // Ignore already disposed property.
    }
    markInstanceDisposed(propResourceId)
    markInstanceDisposed(subResourceId)
    markInstanceDisposed(nodeInstanceId)
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    subjectId,
    objectRef: ref,
    node,
    nodeInstanceId,
    stateProperty,
    sync,
    acquireHumanLease: () => {
      if (!control) return undefined
      return control.take(ref, { holder: 'human' })
    },
    releaseHumanLease: (lease, end) => {
      if (!control || !lease) return
      control.end(lease, end)
    },
    focusSubject: () => {
      if (!context) return
      ensureContextBinding()
      const subject = construction.subject(subjectId)
      if (!subject) return
      context.focus(subject)
      context.select({
        ...ENTITY_SELECTOR,
        value: { id: subjectId },
        label: subjectId,
      })
    },
    dispose: () => {
      unregisterCleanup()
      dispose()
    },
  }
}

export interface ReconcileScenerySubjectsOptions {
  surface: ScenerySurfaceHandle
  construction: Construction
  /** Optional filter selecting which canonical objects to mount in this layer. */
  filter?: (instance: ObjectInstance) => boolean
  /**
   * Factory creating the Scenery binding/subtree for a subject once when it enters
   * the Construction (via program, person, agent, import, or revision).
   * Returns a cleanup function invoked only when that specific subject leaves or
   * the reconciler disposes.
   */
  mount: (instance: ObjectInstance) => () => void
}

export interface ScenerySubjectReconciler {
  /** Currently bound canonical subject IDs. */
  boundIds: () => ReadonlyArray<string>
  /** Forces reconciliation against current Construction membership. */
  reconcile: () => void
  /** Disposes all mounted subject bindings and unsubscribes from Construction. */
  dispose: () => void
}

/**
 * Entry-independent subject reconciler.
 *
 * Unlike coarse full-scene rebinders, each subject is keyed by its durable
 * `(id, definition.id, definition.version)` identity so adding/removing a
 * sibling subject or relationship never tears down another subject's active
 * Scenery node or drag gesture.
 */
export function reconcileScenerySubjects(
  options: ReconcileScenerySubjectsOptions,
): ScenerySubjectReconciler {
  const { surface, construction, filter, mount } = options
  const mounted = new Map<string, { key: string; cleanup: () => void }>()
  const subResourceId = registerOwnedResource('subscription', surface.artifactId)
  let disposed = false

  const keyOf = (inst: ObjectInstance) =>
    `${inst.id}@${inst.definition.id}:${inst.definition.version}`

  const reconcile = () => {
    if (disposed || surface.disposed) return
    const desired = new Map<string, ObjectInstance>()
    for (const inst of construction.objects()) {
      if (filter && !filter(inst)) continue
      desired.set(inst.id, inst)
    }
    // Remove subjects that left or changed definition identity.
    for (const [id, entry] of [...mounted.entries()]) {
      const next = desired.get(id)
      if (!next || keyOf(next) !== entry.key) {
        mounted.delete(id)
        try {
          entry.cleanup()
        } catch {
          // Continue reconciling remaining subjects.
        }
      }
    }
    // Mount newly entered subjects (program, person, agent, import, or revision).
    for (const [id, inst] of desired.entries()) {
      if (mounted.has(id)) continue
      const cleanup = mount(inst)
      mounted.set(id, { key: keyOf(inst), cleanup })
    }
    surface.renderNow()
  }

  reconcile()
  const unsubscribe = construction.subscribe(() => reconcile())

  const dispose = () => {
    if (disposed) return
    disposed = true
    unsubscribe()
    for (const entry of [...mounted.values()]) {
      try {
        entry.cleanup()
      } catch {
        // Dispose all children cleanly.
      }
    }
    mounted.clear()
    markInstanceDisposed(subResourceId)
  }

  const unregisterCleanup = surface.registerCleanup(dispose)

  return {
    boundIds: () => [...mounted.keys()],
    reconcile,
    dispose: () => {
      unregisterCleanup()
      dispose()
    },
  }
}
