/**
 * Live runtime instance, binding, and owned-resource registry for `@theorem/scenery`.
 *
 * Records actual constructed `Display`, `Node`, and input-listener objects from
 * `scenerystack@3.0.0`, along with owned timers, observers, and Axon properties,
 * so lifecycle disposal (TR-06 / P-05) and real runtime provenance (TR-25 / P-08)
 * are directly observable without synthetic markers.
 */
import { SCENERY_MODULE_IDS } from './init'

export type SceneryInstanceCategory = 'display' | 'node' | 'input-listener'

export type SceneryResourceType =
  | 'display'
  | 'node'
  | 'input-listener'
  | 'property'
  | 'observer'
  | 'timer'
  | 'subscription'

export type SceneryPrimitiveRole =
  | 'grab'
  | 'paint'
  | 'connect'
  | 'probe'
  | 'compare'
  | 'edit'

export interface SceneryInstanceRecord {
  readonly instanceId: string
  readonly category: SceneryInstanceCategory
  readonly constructorName: string
  readonly moduleId: string
  readonly creationStack: string
  readonly artifactId: string
  subjectId?: string
  targetNodeInstanceId?: string
  renderedNodeInstanceIds?: Array<string>
  disposed: boolean
}

export interface SceneryResourceRecord {
  readonly id: string
  readonly type: SceneryResourceType
  readonly ownerArtifactId: string
  disposed: boolean
}

export interface SceneryBindingRecord {
  readonly artifactId: string
  readonly subjectId: string
  readonly operationOrReadId: string
  readonly sceneNodeInstanceId: string
  readonly inputListenerInstanceId: string
  readonly displayInstanceId: string
  readonly role?: SceneryPrimitiveRole
  feedbackObservation?: Record<string, unknown>
}

export interface SceneryRegistrySnapshot {
  readonly resources: ReadonlyArray<SceneryResourceRecord>
  readonly instances: ReadonlyArray<SceneryInstanceRecord>
  readonly bindings: ReadonlyArray<SceneryBindingRecord>
}

interface InternalRegistry {
  serial: number
  readonly instances: Map<string, SceneryInstanceRecord>
  readonly resources: Map<string, SceneryResourceRecord>
  readonly bindings: Array<SceneryBindingRecord>
}

const REGISTRY_KEY = Symbol.for('theorem.scenery.registry.v1')

interface RegistryGlobal {
  [REGISTRY_KEY]?: InternalRegistry
  __theoremSceneryRegistry?: {
    readResources: () => { resources: Array<SceneryResourceRecord> }
    readIntegration: (artifactId?: string) => SceneryRegistrySnapshot
  }
}

function getRegistry(): InternalRegistry {
  const holder = globalThis as unknown as RegistryGlobal
  if (!holder[REGISTRY_KEY]) {
    holder[REGISTRY_KEY] = {
      serial: 0,
      instances: new Map(),
      resources: new Map(),
      bindings: [],
    }
    holder.__theoremSceneryRegistry = {
      readResources: () => readSceneryResources(),
      readIntegration: (artifactId?: string) => readSceneryIntegration(artifactId),
    }
  }
  return holder[REGISTRY_KEY]
}

function nextId(prefix: string): string {
  const reg = getRegistry()
  reg.serial += 1
  return `${prefix}:${reg.serial}`
}

function stackOf(): string {
  return new Error().stack ?? 'scenery-instance'
}

function constructorNameOf(obj: unknown, fallback: string): string {
  if (obj && typeof obj === 'object') {
    const ctor = (obj as { constructor?: { name?: string } }).constructor
    if (ctor?.name && ctor.name !== 'Object') return ctor.name
  }
  return fallback
}

export function registerDisplayInstance(
  display: unknown,
  artifactId: string,
  moduleId: string = SCENERY_MODULE_IDS.scenery,
): string {
  const reg = getRegistry()
  const instanceId = nextId('scenery-display')
  const record: SceneryInstanceRecord = {
    instanceId,
    category: 'display',
    constructorName: constructorNameOf(display, 'Display'),
    moduleId,
    creationStack: stackOf(),
    artifactId,
    renderedNodeInstanceIds: [],
    disposed: false,
  }
  reg.instances.set(instanceId, record)
  reg.resources.set(instanceId, {
    id: instanceId,
    type: 'display',
    ownerArtifactId: artifactId,
    disposed: false,
  })
  return instanceId
}

export function registerNodeInstance(
  node: unknown,
  artifactId: string,
  options: {
    subjectId?: string
    displayInstanceId?: string
    moduleId?: string
  } = {},
): string {
  const reg = getRegistry()
  const instanceId = nextId('scenery-node')
  const record: SceneryInstanceRecord = {
    instanceId,
    category: 'node',
    constructorName: constructorNameOf(node, 'Node'),
    moduleId: options.moduleId ?? SCENERY_MODULE_IDS.scenery,
    creationStack: stackOf(),
    artifactId,
    ...(options.subjectId !== undefined && { subjectId: options.subjectId }),
    disposed: false,
  }
  reg.instances.set(instanceId, record)
  reg.resources.set(instanceId, {
    id: instanceId,
    type: 'node',
    ownerArtifactId: artifactId,
    disposed: false,
  })
  if (options.displayInstanceId) {
    attachNodeToDisplay(options.displayInstanceId, instanceId)
  }
  return instanceId
}

export function registerInputListenerInstance(
  listener: unknown,
  artifactId: string,
  targetNodeInstanceId: string,
  moduleId: string = SCENERY_MODULE_IDS.scenery,
): string {
  const reg = getRegistry()
  const instanceId = nextId('scenery-listener')
  const record: SceneryInstanceRecord = {
    instanceId,
    category: 'input-listener',
    constructorName: constructorNameOf(listener, 'InputListener'),
    moduleId,
    creationStack: stackOf(),
    artifactId,
    targetNodeInstanceId,
    disposed: false,
  }
  reg.instances.set(instanceId, record)
  reg.resources.set(instanceId, {
    id: instanceId,
    type: 'input-listener',
    ownerArtifactId: artifactId,
    disposed: false,
  })
  return instanceId
}

export function registerOwnedResource(
  type: SceneryResourceType,
  ownerArtifactId: string,
): string {
  const reg = getRegistry()
  const id = nextId(`scenery-${type}`)
  reg.resources.set(id, {
    id,
    type,
    ownerArtifactId,
    disposed: false,
  })
  return id
}

export function attachNodeToDisplay(
  displayInstanceId: string,
  nodeInstanceId: string,
): void {
  const display = getRegistry().instances.get(displayInstanceId)
  if (!display || display.category !== 'display') return
  const list = display.renderedNodeInstanceIds ?? []
  if (!list.includes(nodeInstanceId)) {
    list.push(nodeInstanceId)
    display.renderedNodeInstanceIds = list
  }
}

export function detachNodeFromDisplay(
  displayInstanceId: string,
  nodeInstanceId: string,
): void {
  const display = getRegistry().instances.get(displayInstanceId)
  if (!display?.renderedNodeInstanceIds) return
  display.renderedNodeInstanceIds = display.renderedNodeInstanceIds.filter(
    (id) => id !== nodeInstanceId,
  )
}

export function registerSceneryBinding(
  binding: SceneryBindingRecord,
): SceneryBindingRecord {
  const reg = getRegistry()
  const existing = reg.bindings.find(
    (entry) =>
      entry.artifactId === binding.artifactId &&
      entry.sceneNodeInstanceId === binding.sceneNodeInstanceId &&
      entry.inputListenerInstanceId === binding.inputListenerInstanceId &&
      entry.operationOrReadId === binding.operationOrReadId,
  )
  if (existing) {
    if (binding.feedbackObservation) {
      existing.feedbackObservation = structuredClone(binding.feedbackObservation)
    }
    return existing
  }
  const copy = structuredClone(binding)
  reg.bindings.push(copy)
  return copy
}

export function updateBindingFeedback(
  sceneNodeInstanceId: string,
  feedbackObservation: Record<string, unknown>,
): void {
  const reg = getRegistry()
  for (const entry of reg.bindings) {
    if (entry.sceneNodeInstanceId === sceneNodeInstanceId) {
      entry.feedbackObservation = structuredClone(feedbackObservation)
    }
  }
}

export function markInstanceDisposed(instanceId: string): void {
  const reg = getRegistry()
  const inst = reg.instances.get(instanceId)
  if (inst) {
    inst.disposed = true
  }
  const res = reg.resources.get(instanceId)
  if (res) {
    res.disposed = true
  }
}

export function readSceneryResources(): {
  resources: Array<SceneryResourceRecord>
} {
  const reg = getRegistry()
  return {
    resources: [...reg.resources.values()].map((item) => ({ ...item })),
  }
}

export function readSceneryIntegration(
  artifactId?: string,
): SceneryRegistrySnapshot {
  const reg = getRegistry()
  const match = (id: string) => artifactId === undefined || id === artifactId
  return {
    resources: [...reg.resources.values()]
      .filter((r) => match(r.ownerArtifactId))
      .map((r) => ({ ...r })),
    instances: [...reg.instances.values()]
      .filter((i) => match(i.artifactId))
      .map((i) => ({
        ...i,
        ...(i.renderedNodeInstanceIds && {
          renderedNodeInstanceIds: [...i.renderedNodeInstanceIds],
        }),
      })),
    bindings: reg.bindings
      .filter((b) => match(b.artifactId))
      .map((b) => structuredClone(b)),
  }
}
