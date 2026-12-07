// SOURCING: none: the accessible object model (SPEC 5.4, TR-22), derived from
// the scene it describes: a node per object, its role and words from the
// definition that owns them, its state spoken by the codec's own state, the
// relationships it is in, and the operations discovery already answers. There is
// no second action registry and no hand-written accessible tree: a definition
// that declares nothing is still projected, with its definition's name and the
// state as it is written, rather than left out or guessed at.
//
// What a person with a screen reader hears is the same semantic operation a
// pointer and an agent reach (`perform` is `dispatch` with the keyboard as its
// entry), and a change is announced at an edit boundary with the words it
// produced — never per frame.
import type { IntegerText } from '@theorem/runtime'
import { writeState } from './codec'
import type { Construction } from './construction'
import { isArtifactLevel, scopeOf, semanticDescriptor } from './operations'
import type {
  Receipt,
  SemanticOperationDescriptor,
  SemanticRequest,
} from './operations'
import type {
  AccessibilityDescriptor,
  AccessibleRole,
  AnyDefinition,
  Relationship,
} from './types'

/** One relationship an object is in, in the scene's own vocabulary. */
export interface SemanticRelationship {
  kind: Relationship['kind']
  /** The identities at the other end, by durable id. */
  with: ReadonlyArray<string>
  /** What this object is in it: the container or what is drawn inside it, a reader or a writer. */
  as: 'parent' | 'child' | 'reader' | 'writer'
  /** What it is, in a sentence a person hears. */
  text: string
}

/** One object of the scene, as a person who cannot see it is told about it. */
export interface SemanticNode {
  /** Its durable identity: what focus and a change are about. */
  id: string
  /** The element it is drawn as, derived from the identity — never from the order. */
  domId: string
  /** The construction revision it describes. */
  revision: IntegerText
  role: AccessibleRole
  /** The definition's own word for what this is, where the role is a stand-in. */
  roleDescription?: string
  label: string
  summary?: string
  /** Its state as a person hears it. */
  value: string
  relationships: ReadonlyArray<SemanticRelationship>
  /** The operations discoverable on it: the same descriptors a pointer and an agent reach. */
  operations: ReadonlyArray<SemanticOperationDescriptor>
  /** Whether it takes focus, and which element focus lands on. */
  focus: { tabIndex: 0 | -1; domId: string }
  /** How a change to it is announced, and which rule chose that. */
  live: { politeness: 'off' | 'polite' | 'assertive'; because: string }
  /** Motion: a decoration left out, or motion that carries the model's meaning. */
  motion: 'suppressed' | 'kept'
}

/** The scene's semantic model: its own node, and the objects in it. */
export interface AccessibilityProjection {
  revision: IntegerText
  root: SemanticNode
  objects: ReadonlyArray<SemanticNode>
}

/** What the page says about itself, and what the person asked of it. */
export interface ProjectionOptions {
  /** What the scene is called; the artifact's own words. */
  label?: string
  /** Whether the person asked for reduced motion (TR-22). */
  reduceMotion?: boolean
}

/** A change worth saying, once, at the boundary it happened at. */
export interface Announcement {
  /** The identity it is about (the scene itself, for a structure change). */
  object: string
  politeness: 'polite' | 'assertive'
  text: string
}

/**
 * The scene as an accessible model, derived now. Every part of it comes from
 * what the scene already holds: the definition's own descriptor, the state its
 * codec writes, the relationships the three graphs keep, and the operations its
 * registry answers — so nothing here can disagree with the scene it describes.
 */
export function projectSemantics(
  construction: Construction,
  options: ProjectionOptions = {},
): AccessibilityProjection {
  const revision = construction.revision
  const descriptors = descriptorsOf(construction)
  const relationships = relationshipsOf(construction)
  const objects = construction.objects().map((instance) =>
    nodeOf({
      instance,
      definition: construction.definition(instance.definition.id),
      construction,
      descriptors,
      relationships,
      revision,
      options,
    }),
  )
  return {
    revision,
    root: {
      id: 'construction',
      domId: 'theorem-construction',
      revision,
      role: 'region',
      label: options.label ?? 'Construction',
      value: `${objects.length} object${objects.length === 1 ? '' : 's'}`,
      relationships: [],
      operations: descriptors.filter(
        (descriptor) =>
          isArtifactLevel(descriptor) && scopeOf(descriptor) === 'new-object',
      ),
      focus: { tabIndex: -1, domId: 'theorem-construction' },
      live: {
        politeness: 'polite',
        because: 'the scene announces what is added to it and taken out of it',
      },
      motion: 'kept',
    },
    objects,
  }
}

/**
 * What one edit is worth saying. Two projections, one boundary: an object that
 * appears or goes is said once, and so is one whose spoken state changed. An
 * object whose edit changed nothing a person would hear says nothing, and an
 * object whose definition asked to be silent is not announced — which is what
 * keeps an animation's frames out of the live region: frames are not edits, and
 * an edit that changes no words is not an announcement.
 */
export function announcements(
  was: AccessibilityProjection,
  now: AccessibilityProjection,
): Array<Announcement> {
  const said: Array<Announcement> = []
  const before = new Map(was.objects.map((node) => [node.id, node]))
  const after = new Map(now.objects.map((node) => [node.id, node]))
  for (const node of now.objects) {
    const held = before.get(node.id)
    if (!held) {
      said.push({
        object: node.id,
        politeness: politenessOf(now.root),
        text: `${node.label} was added`,
      })
      continue
    }
    if (held.label === node.label && held.value === node.value) continue
    if (node.live.politeness === 'off') continue
    said.push({
      object: node.id,
      politeness: node.live.politeness,
      text: `${node.label}: ${node.value}`,
    })
  }
  for (const node of was.objects) {
    if (after.has(node.id)) continue
    said.push({
      object: node.id,
      politeness: politenessOf(now.root),
      text: `${node.label} was removed`,
    })
  }
  return said
}

/**
 * Where focus goes when what it was on is gone: the thing that contained it,
 * walking out until something survives, and the scene itself when nothing does.
 */
export function focusAfterLoss(given: {
  was: AccessibilityProjection
  now: AccessibilityProjection
  /** The identities that are no longer there, in the order they were lost. */
  lost: ReadonlyArray<string>
}): { domId: string; because: 'container' | 'root'; label: string } {
  const before = new Map(given.was.objects.map((node) => [node.id, node]))
  const after = new Map(given.now.objects.map((node) => [node.id, node]))
  for (const id of given.lost) {
    let held = before.get(id)
    while (held) {
      const parent = held.relationships.find(
        (relationship) =>
          relationship.kind === 'visual-containment' &&
          relationship.as === 'child',
      )
      const container = parent?.with[0]
      if (!container) break
      const survivor = after.get(container)
      if (survivor)
        return {
          domId: survivor.focus.domId,
          because: 'container',
          label: survivor.label,
        }
      held = before.get(container)
    }
  }
  return {
    domId: given.now.root.focus.domId,
    because: 'root',
    label: given.now.root.label,
  }
}

/**
 * Makes a node's operation, from the keyboard: the same call a pointer makes and
 * an agent makes, through the same validated path. A node is what a person was
 * told, so it names the revision it describes: a scene that moved on refuses the
 * call as superseded rather than acting on something else.
 */
export function perform(
  construction: Construction,
  given: {
    node: SemanticNode
    /** The operation's name, from the node's own `operations`. */
    operation: string
    args: unknown
  },
): Promise<Receipt> {
  const request: SemanticRequest = {
    target: {
      id: given.node.id,
      definition: definitionOfNode(construction, given.node.id),
    },
    args: given.args,
    expectedRevision: given.node.revision,
    entry: 'keyboard',
  }
  return construction.dispatch(given.operation, request)
}

/** The operations the whole scene offers, as discovery answers them (for a legend or a menu). */
export function discoverOperations(
  construction: Construction,
): Array<SemanticOperationDescriptor> {
  return descriptorsOf(construction)
}

/** Every semantic operation registered on the scene, once. */
function descriptorsOf(
  construction: Construction,
): Array<SemanticOperationDescriptor> {
  const described: Array<SemanticOperationDescriptor> = []
  for (const listed of construction.operations.list()) {
    const descriptor = semanticDescriptor(construction.operations, listed.name)
    if (descriptor) described.push(descriptor)
  }
  return described
}

/** The relationships of the scene, by the identity they touch. */
function relationshipsOf(
  construction: Construction,
): Map<string, Array<Relationship>> {
  const byObject = new Map<string, Array<Relationship>>()
  const add = (id: string, relationship: Relationship) => {
    const held = byObject.get(id)
    if (held) held.push(relationship)
    else byObject.set(id, [relationship])
  }
  for (const relationship of construction.containment()) {
    add(relationship.parent.id, relationship)
    add(relationship.child.id, relationship)
  }
  for (const relationship of construction.constraints())
    for (const ref of relationship.between) add(ref.id, relationship)
  for (const relationship of construction.connections()) {
    add(relationship.from.object.id, relationship)
    add(relationship.to.object.id, relationship)
  }
  return byObject
}

function nodeOf(given: {
  instance: {
    id: string
    definition: { id: string; version: string }
    revision: IntegerText
    state: unknown
  }
  definition: AnyDefinition | undefined
  construction: Construction
  descriptors: ReadonlyArray<SemanticOperationDescriptor>
  relationships: ReadonlyMap<string, Array<Relationship>>
  revision: IntegerText
  options: ProjectionOptions
}): SemanticNode {
  const { instance, definition, options } = given
  const words = definition?.accessibility as
    AccessibilityDescriptor<unknown> | undefined
  const described = words?.describe
    ? safeDescribe(words, instance.state)
    : writtenState(definition, instance.state)
  const operations = given.descriptors.filter((descriptor) =>
    isArtifactLevel(descriptor)
      ? scopeOf(descriptor) === 'object'
      : descriptor.target === instance.definition.id &&
        (definition?.operations.includes(descriptor.name) ?? false),
  )
  const domId = `object-${instance.id}`
  return {
    id: instance.id,
    domId,
    revision: instance.revision,
    role: words?.role ?? 'group',
    ...(words?.roleDescription && { roleDescription: words.roleDescription }),
    // A definition that says nothing is still named: by what it is (its
    // definition), never by the object's identity, which is a machine's.
    label: words?.label ?? humanized(instance.definition.id),
    ...(words?.summary && { summary: words.summary }),
    value: described,
    relationships: relatedOf(
      given.relationships.get(instance.id) ?? [],
      instance.id,
    ),
    operations,
    focus: { tabIndex: operations.length > 0 ? 0 : -1, domId },
    live: {
      politeness: words?.announce ?? 'polite',
      because: words?.announce
        ? 'its definition says how a change to it is announced'
        : 'a construction object announces the edits it accepts',
    },
    motion: motionOf(words, options),
  }
}

/** What the definition says its state is, or the state as it is written. */
function safeDescribe(
  words: AccessibilityDescriptor<unknown>,
  state: unknown,
): string {
  try {
    return (words.describe as (state: unknown) => string)(state)
  } catch {
    // A definition that cannot describe this state says nothing it cannot
    // stand behind; the projection keeps working with what it has.
    return ''
  }
}

function writtenState(
  definition: AnyDefinition | undefined,
  state: unknown,
): string {
  if (!definition) return ''
  try {
    const written = writeState(definition.state.codec, state)
    return JSON.stringify(written.value)
  } catch {
    return ''
  }
}

/** `theorem.example/mass` → `mass`: the definition's own name, not an identity. */
function humanized(id: string): string {
  const last = id.split('/').at(-1) ?? id
  return last.replace(/[-_]+/g, ' ')
}

function motionOf(
  words: AccessibilityDescriptor<unknown> | undefined,
  options: ProjectionOptions,
): 'suppressed' | 'kept' {
  if (!options.reduceMotion) return 'kept'
  // Reduced motion takes out what is decoration and keeps what carries the
  // model's meaning: a moving mass is the simulation, not an animation of it.
  return words?.motion === 'meaningful' ? 'kept' : 'suppressed'
}

function politenessOf(node: SemanticNode): 'polite' | 'assertive' {
  return node.live.politeness === 'assertive' ? 'assertive' : 'polite'
}

function relationshipText(
  relationship: Relationship,
  id: string,
): SemanticRelationship {
  if (relationship.kind === 'visual-containment')
    return {
      kind: relationship.kind,
      with: [relationship.parent.id, relationship.child.id].filter(
        (other) => other !== id,
      ),
      as: relationship.parent.id === id ? 'parent' : 'child',
      text:
        relationship.parent.id === id
          ? `drawn around ${relationship.child.id}`
          : `drawn inside ${relationship.parent.id}`,
    }
  if (relationship.kind === 'physical-constraint')
    return {
      kind: relationship.kind,
      with: relationship.between
        .map((ref) => ref.id)
        .filter((other) => other !== id),
      as: 'parent',
      text: `held by the constraint ${relationship.id}`,
    }
  return {
    kind: relationship.kind,
    with: [relationship.from.object.id, relationship.to.object.id].filter(
      (other) => other !== id,
    ),
    as: relationship.to.object.id === id ? 'reader' : 'writer',
    text:
      relationship.to.object.id === id
        ? `reads ${relationship.from.object.id}'s ${relationship.from.port} on its ${relationship.to.port}`
        : `feeds ${relationship.to.object.id}'s ${relationship.to.port} from its ${relationship.from.port}`,
  }
}

function relatedOf(
  relationships: ReadonlyArray<Relationship>,
  id: string,
): Array<SemanticRelationship> {
  return relationships.map((relationship) => relationshipText(relationship, id))
}

/** The definition a node's identity carries now, for a call made from it. */
function definitionOfNode(
  construction: Construction,
  id: string,
): { id: string; version: string } {
  const instance = construction.object(id)
  if (!instance) throw new Error(`there is no object ${id}`)
  return instance.definition
}
