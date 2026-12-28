// SOURCING: none: the construction as acts (SPEC 4.4, TR-04). Creating,
// duplicating, deleting and extracting are semantic operations like any other:
// they are registered in the artifact's own `Operations`, validated by
// `Construction.dispatch` (target identity, definition version, expected
// revision, preconditions) and applied by it in one place, so they are one
// undo, one construction revision and one saved observation — the same path a
// pointer drag takes.
//
// What each act decides is in its own code, and what it cannot carry it says
// out loud: a duplicate declares the relationships it could not copy, and an
// extract declares every relationship that touched the selection, either as a
// boundary port or as a declaration with its reason. Nothing is severed in
// silence, and nothing is invented to fill the gap.
import { refuse } from './refusal'
import type { Construction } from './construction'
import { CONSTRUCTION_TARGET } from './operations'
import type {
  DeclaredDependency,
  DefinitionSummary,
  SceneView,
  SemanticCall,
  SemanticOperation,
} from './operations'
import { SDK_SCHEMA, sameObject } from './types'
import type {
  DefinitionRef,
  DependencyClosure,
  ExtractedDefinition,
  ExtractedDependency,
  ExtractedOperationBinding,
  ExtractedSettingSpec,
  ObjectRef,
  PortDescriptor,
  Relationship,
  SignalConnection,
} from './types'

/** Creates one object of a definition, as an act of the construction. */
export const CONSTRUCTION_CREATE = 'construction.create'
/** Copies one object into a new identity, declaring what it could not carry. */
export const CONSTRUCTION_DUPLICATE = 'construction.duplicate'
/** Takes one object out, leaving a tombstone where it was. */
export const CONSTRUCTION_DELETE = 'construction.delete'
/** Saves a selection of the scene as a reusable definition, declaring its needs. */
export const CONSTRUCTION_EXTRACT = 'construction.extract'
/** Joins two objects in a relationship the scene's own graph holds. */
export const CONSTRUCTION_CONNECT = 'construction.connect'
/** Takes one relationship out of the scene, by the identity it is known by. */
export const CONSTRUCTION_DISCONNECT = 'construction.disconnect'

/** What a connection names: the relationship to add or take away, exactly. */
export interface ConnectionArgs {
  /** The relationship itself: its kind, its identity and the two ends. */
  relationship: Relationship
}

/** What a duplicate names: the object the copy starts from. */
export interface DuplicateArgs {
  /** The object to copy, by identity and definition version. */
  from: ObjectRef
}

/** What an extract names: the definition to save, and the objects it is cut from. */
export interface ExtractArgs {
  /** The identity the saved definition will be known by. */
  definition: DefinitionRef
  /** The objects it composes, in order: at least one, each named exactly. */
  members: ReadonlyArray<ObjectRef>
  /** Optional member operations to expose on the extracted definition (`BS-012`). */
  exportOperations?: ReadonlyArray<ExtractedOperationBinding>
  /** Optional typed settings to preserve on the extracted definition (`BS-012`). */
  settings?: ReadonlyArray<ExtractedSettingSpec>
}

/** Whether a call is the shape this act takes: the SDK fills the rest of it. */
const takesCall = (input: unknown): input is SemanticCall<never> =>
  typeof input === 'object' && input !== null && 'args' in input

/**
 * An operation on the construction itself, declared once. Its `target` is the
 * construction rather than one definition's instances, so it is discovered
 * beside them and offered by whatever surface the artifact draws.
 */
const act = {
  version: '1',
  effect: 'construction' as const,
  target: CONSTRUCTION_TARGET,
  representation: { schema: SDK_SCHEMA, version: '1' },
  reproducibility: 'deterministic' as const,
  recovery: ['rerun', 'reopen'] as Array<'rerun' | 'reopen'>,
}

/**
 * Creates one object of a definition. The request names the identity being
 * made and the definition it is made of; its arguments are that definition's
 * own, and its start state is the definition's `initial` for them, decided
 * before any code of the operation runs.
 */
export const createObject: SemanticOperation<unknown> = {
  ...act,
  name: CONSTRUCTION_CREATE,
  summary:
    'Creates one object of a definition as an act of the construction: one undo, one revision, one saved observation.',
  scope: 'new-object',
  input: {
    type: 'object',
    description: "The definition's own initial arguments.",
  },
  output: {
    type: 'object',
    description: 'The object it created, at its first revision.',
  },
  accepts: takesCall,
  run: (call) => ({ state: call.state }),
}

/**
 * Copies one object into a new identity. Its state comes from the object it
 * copies, and so do the wires that object reads; anything else it took part in
 * is declared back to the caller with the reason it was not carried — a copy is
 * never silently wired, never silently unwired, and never given state the
 * source did not have.
 */
export const duplicateObject: SemanticOperation<DuplicateArgs> = {
  ...act,
  name: CONSTRUCTION_DUPLICATE,
  summary:
    'Copies an object into a new identity: its state and the wires it reads, with everything it could not carry declared.',
  scope: 'new-object',
  reads: 'scene',
  input: {
    type: 'object',
    required: ['from'],
    additionalProperties: false,
    properties: {
      from: {
        type: 'object',
        description: 'the object the copy starts from, by identity',
      },
    },
  },
  output: {
    type: 'object',
    description: 'The copy, and what was not carried into it.',
  },
  accepts: takesCall,
  run: (call) => {
    const scene = call.scene
    if (!scene)
      throw refuse(
        'scene-missing',
        'A duplicate reads the scene it copies from.',
      )
    const source = scene.objects.find(
      (entry) => entry.object.id === call.args.from.id,
    )
    if (!source)
      throw refuse(
        'unknown-target',
        `${call.args.from.id} is not an object of this construction, so there is nothing to copy.`,
      )
    if (!sameObject(source.object, call.args.from))
      throw refuse(
        'target-moved',
        `${call.args.from.id} is ${source.object.definition.id}@${source.object.definition.version}, not ${call.args.from.definition.id}@${call.args.from.definition.version}.`,
      )
    if (source.object.definition.id !== call.target.definition.id)
      throw refuse(
        'wrong-target',
        `${call.target.id} would be ${call.target.definition.id}; a copy is of the definition it copies (${source.object.definition.id}).`,
      )
    const { relates, declares } = carried(call.target, source.object, scene)
    return {
      state: structuredClone(source.state),
      ...(relates.length > 0 || declares.length > 0
        ? {
            scene: {
              ...(relates.length > 0 && { relates }),
              ...(declares.length > 0 && { declares }),
            },
          }
        : {}),
    }
  },
}

/**
 * Takes one object out of the construction. Its identity stays taken out — a
 * tombstone, never a free slot — and every relationship that named it goes with
 * it, recorded on the receipt and restored by an undo.
 */
export const deleteObject: SemanticOperation<Record<string, never>> = {
  ...act,
  name: CONSTRUCTION_DELETE,
  summary:
    'Takes one object out as an act: its identity is kept as a tombstone, and what named it resolves as deleted.',
  scope: 'object',
  input: { type: 'object', additionalProperties: false, properties: {} },
  output: {
    type: 'object',
    description: 'The tombstone it left, and the relationships it took out.',
  },
  accepts: takesCall,
  run: (call) => ({ scene: { retires: [call.target] } }),
}

/**
 * Saves a selection of the scene as a reusable definition. What it composes,
 * what it needs and every relationship that crossed its boundary are written
 * into the saved record; the definition it becomes is derived from those and
 * from its members, never from a second copy of their code.
 */
export const extractSelection: SemanticOperation<ExtractArgs> = {
  ...act,
  name: CONSTRUCTION_EXTRACT,
  summary:
    'Saves a selection of the construction as a reusable definition, with its dependency closure and every relationship that crossed its boundary declared.',
  scope: 'object',
  reads: 'scene',
  input: {
    type: 'object',
    required: ['definition', 'members'],
    additionalProperties: false,
    properties: {
      definition: {
        type: 'object',
        description: 'the identity the saved definition is known by',
      },
      members: {
        type: 'array',
        description: 'the objects it composes, in order',
      },
      exportOperations: {
        type: 'array',
        description:
          'optional member operations exported on the extracted definition',
      },
      settings: {
        type: 'array',
        description:
          'optional typed settings preserved on the extracted definition',
      },
    },
  },
  output: {
    type: 'object',
    description: 'The definition it saved, and what it declared.',
  },
  accepts: takesCall,
  run: (call) => {
    const scene = call.scene
    if (!scene)
      throw refuse('scene-missing', 'An extract reads the scene it cuts from.')
    return { scene: { defines: [extracted(call.target, call.args, scene)] } }
  },
}

/**
 * Joins two objects in a relationship the scene's own graphs hold: a signal
 * connection, a constraint or a containment. One act, one undo; the scene's own
 * verdicts refuse a second writer, an unknown port or an absent object.
 */
export const connectObjects: SemanticOperation<ConnectionArgs> = {
  ...act,
  name: CONSTRUCTION_CONNECT,
  summary:
    'Joins two objects in a relationship — a wire, a constraint or a containment — as one act of the construction.',
  input: {
    type: 'object',
    required: ['relationship'],
    additionalProperties: false,
    properties: {
      relationship: {
        type: 'object',
        description:
          'the relationship itself: its kind, its id and its two ends',
      },
    },
  },
  output: {
    type: 'object',
    description: 'The relationship it joined, and what the scene refused.',
  },
  accepts: takesCall,
  run: (call) => ({ scene: { relates: [call.args.relationship] } }),
}

/**
 * Takes one relationship out of the scene, by the identity it is known by. What
 * read it stops reading it; nothing else moves, and an undo puts it back.
 */
export const disconnectObjects: SemanticOperation<ConnectionArgs> = {
  ...act,
  name: CONSTRUCTION_DISCONNECT,
  summary:
    'Takes one relationship out of the scene, by the identity it is known by: the wire stops connecting and everything else stands.',
  input: {
    type: 'object',
    required: ['relationship'],
    additionalProperties: false,
    properties: {
      relationship: {
        type: 'object',
        description: 'the relationship it takes away',
      },
    },
  },
  output: {
    type: 'object',
    description: 'The relationship it took away, and what it freed.',
  },
  accepts: takesCall,
  run: (call) => ({ scene: { unrelates: [call.args.relationship] } }),
}

/** The six acts, by the name an agent or a surface reaches them by. */
export const CONSTRUCTION_ACTS = {
  create: CONSTRUCTION_CREATE,
  duplicate: CONSTRUCTION_DUPLICATE,
  delete: CONSTRUCTION_DELETE,
  extract: CONSTRUCTION_EXTRACT,
  connect: CONSTRUCTION_CONNECT,
  disconnect: CONSTRUCTION_DISCONNECT,
} as const

/**
 * Registers the construction's acts on a scene. A scene that registers them
 * offers creating and duplicating at the construction, and deleting and
 * extracting on any object: discovery reads the desk's own registry, so there
 * is no second action list anywhere.
 */
export function defineConstructionOperations(construction: Construction): void {
  construction.define(createObject)
  construction.define(duplicateObject)
  construction.define(deleteObject)
  construction.define(extractSelection)
  construction.define(connectObjects)
  construction.define(disconnectObjects)
}

/** A relationship, said out loud instead of dropped. */
const declared = (
  relationship: Relationship,
  code: string,
  reason: string,
): DeclaredDependency => ({
  relationship: structuredClone(relationship),
  code,
  reason,
})

/** The same, in an extract's vocabulary: named here, not materialized by the record. */
const named = (
  relationship: Relationship,
  code: string,
  reason: string,
): ExtractedDependency => ({
  ...declared(relationship, code, reason),
  carriedBy: 'declared',
})

/**
 * What a copy carries: the wires the source read (the copy reads them too, one
 * writer still), and — declared, not copied — everything else it was part of. A
 * copy's output is not wired to the source's readers (that would be a second
 * writer), and it is not the child or the body a constraint names.
 */
function carried(
  target: ObjectRef,
  source: ObjectRef,
  scene: SceneView,
): { relates: Array<Relationship>; declares: Array<DeclaredDependency> } {
  const relates: Array<Relationship> = []
  const declares: Array<DeclaredDependency> = []
  const isSource = (ref: ObjectRef) => ref.id === source.id
  for (const connection of scene.connections) {
    if (isSource(connection.from.object) && isSource(connection.to.object)) {
      declares.push(
        declared(
          connection,
          'self-wire-not-carried',
          `${source.id} feeds itself; a copy's own wiring is a new relationship, not a copy of one.`,
        ),
      )
      continue
    }
    if (isSource(connection.to.object)) {
      relates.push({
        kind: 'signal-connection',
        id: `wire/${target.id}/${connection.to.port}`,
        from: structuredClone(connection.from),
        to: { object: target, port: connection.to.port },
      })
      continue
    }
    if (isSource(connection.from.object))
      declares.push(
        declared(
          connection,
          'output-wire-not-carried',
          `${connection.to.object.id}'s ${connection.to.port} already has its one writer; the copy's output is wired by whoever wants it.`,
        ),
      )
  }
  for (const constraint of scene.constraints) {
    if (!constraint.between.some(isSource)) continue
    declares.push(
      declared(
        constraint,
        'constraint-names-bodies',
        `The constraint ${constraint.id} is between the bodies it names; a copy of one is not that body.`,
      ),
    )
  }
  for (const containment of scene.containment) {
    if (containment.child.id === source.id)
      declares.push(
        declared(
          containment,
          'contained-not-carried',
          `The copy is not the child ${containment.parent.id} has; where it is drawn is the caller's to say.`,
        ),
      )
    else if (containment.parent.id === source.id)
      declares.push(
        declared(
          containment,
          'container-not-carried',
          `The copy is not the parent ${containment.child.id} is drawn in.`,
        ),
      )
  }
  return { relates, declares }
}

/**
 * The definition an extract saves: what it composes, what it needs, and every
 * relationship that touched the selection. A wire crossing the boundary becomes
 * a port the definition either needs (an input) or offers (an output); a
 * constraint, a containment and an interior wire are declared with the reason
 * this record cannot materialize them.
 */
function extracted(
  target: ObjectRef,
  args: ExtractArgs,
  scene: SceneView,
): ExtractedDefinition {
  const members = args.members
  if (members.length === 0)
    throw refuse(
      'empty-selection',
      `${args.definition.id} would compose nothing: name at least one object.`,
    )
  if (!members.some((member) => sameObject(member, target)))
    throw refuse(
      'wrong-target',
      `${args.definition.id} is cut from ${members.map((member) => member.id).join(', ')}, not ${target.id}.`,
    )
  const held = new Map(
    scene.objects.map((entry) => [entry.object.id, entry.object]),
  )
  const definitions = new Map<string, DefinitionSummary>(
    scene.definitions.map((definition) => [definition.id, definition]),
  )
  for (const member of members) {
    const object = held.get(member.id)
    if (!object)
      throw refuse(
        'unknown-target',
        `${member.id} is not an object of this construction.`,
      )
    if (!sameObject(object, member))
      throw refuse(
        'target-moved',
        `${member.id} is ${object.definition.id}@${object.definition.version}, not ${member.definition.id}@${member.definition.version}.`,
      )
    const definition = definitions.get(member.definition.id)
    if (!definition)
      throw refuse(
        'unknown-definition',
        `${member.id} is ${member.definition.id}, which this construction does not have.`,
      )
    if (definition.version !== member.definition.version)
      throw refuse(
        'incompatible-version',
        `${member.id} was cut at ${member.definition.id}@${member.definition.version}; this construction has it at ${definition.version}.`,
      )
  }
  const inside = new Set(members.map((member) => member.id))
  const interiorWires: Array<SignalConnection> = scene.connections
    .filter(
      (connection) =>
        inside.has(connection.from.object.id) &&
        inside.has(connection.to.object.id),
    )
    .map((connection) => structuredClone(connection))

  const exportedOperations: Array<ExtractedOperationBinding> = []
  const seenExportedNames = new Set<string>()
  for (const binding of args.exportOperations ?? []) {
    if (!inside.has(binding.memberId)) {
      throw refuse(
        'unknown-target',
        `Cannot export operation "${binding.name}": member "${binding.memberId}" is not in the extracted selection.`,
      )
    }
    if (seenExportedNames.has(binding.name)) {
      throw refuse(
        'duplicate-operation',
        `Exported operation "${binding.name}" is declared more than once on ${args.definition.id}.`,
      )
    }
    const memberObj = held.get(binding.memberId)!
    const memberDef = definitions.get(memberObj.definition.id)
    if (!memberDef || !memberDef.operations.includes(binding.memberOperation)) {
      throw refuse(
        'undeclared-operation',
        `Member "${binding.memberId}" (${memberObj.definition.id}) does not declare operation "${binding.memberOperation}".`,
      )
    }
    seenExportedNames.add(binding.name)
    exportedOperations.push({
      name: binding.name,
      memberId: binding.memberId,
      memberOperation: binding.memberOperation,
    })
  }

  const settings = args.settings?.length
    ? structuredClone(args.settings)
    : undefined

  return {
    id: args.definition.id,
    version: args.definition.version,
    state: {
      schema: `theorem.extracted-state/${args.definition.id}`,
      codec: {
        name: `theorem.extracted/${args.definition.id}`,
        version: args.definition.version,
      },
    },
    members: members.map((member) => ({
      id: member.id,
      definition: { ...member.definition },
    })),
    ports: boundaryPorts(inside, scene, held, definitions),
    dependencies: closureOf(members, definitions, args.definition.id),
    external: boundaries(inside, scene, held, definitions),
    ...(exportedOperations.length > 0 && { operations: exportedOperations }),
    ...(settings && { settings }),
    ...(interiorWires.length > 0 && { interiorWires }),
    at: scene.revision,
  }
}

/** The ports a selection's boundary wires imply, named inside the saved definition. */
function boundaryPorts(
  inside: ReadonlySet<string>,
  scene: SceneView,
  held: ReadonlyMap<string, ObjectRef>,
  definitions: ReadonlyMap<string, DefinitionSummary>,
): Array<PortDescriptor> {
  const ports: Array<PortDescriptor> = []
  for (const connection of scene.connections) {
    const from = inside.has(connection.from.object.id)
    const to = inside.has(connection.to.object.id)
    if (from === to) continue
    const address = from ? connection.from : connection.to
    const object = held.get(address.object.id)!
    const port = definitions
      .get(object.definition.id)
      ?.ports.find((candidate) => candidate.id === address.port)
    if (!port) continue
    ports.push({
      ...structuredClone(port),
      id: `${address.object.id}/${port.id}`,
    })
  }
  return ports
}

/** Every relationship that touched the selection, and how the definition carries it. */
function boundaries(
  inside: ReadonlySet<string>,
  scene: SceneView,
  held: ReadonlyMap<string, ObjectRef>,
  definitions: ReadonlyMap<string, DefinitionSummary>,
): Array<ExtractedDependency> {
  const external: Array<ExtractedDependency> = []
  for (const connection of scene.connections) {
    const from = inside.has(connection.from.object.id)
    const to = inside.has(connection.to.object.id)
    if (!from && !to) continue
    if (from && to) {
      external.push(
        named(
          connection,
          'interior-wire',
          'A wire between two members is part of what the definition does; this record names it and leaves its behavior to the code that instantiates it.',
        ),
      )
      continue
    }
    const address = from ? connection.from : connection.to
    const object = held.get(address.object.id)!
    const port = definitions
      .get(object.definition.id)
      ?.ports.find((candidate) => candidate.id === address.port)
    if (!port) {
      external.push(
        named(
          connection,
          'port-unknown',
          `${address.object.id} declares no port ${address.port}, so the wire cannot become one of the definition's ports.`,
        ),
      )
      continue
    }
    external.push({
      relationship: structuredClone(connection),
      carriedBy: 'port',
      code: from ? 'offered-output' : 'required-input',
      reason: from
        ? `${connection.from.object.id} keeps feeding ${connection.to.object.id}; the definition offers that as ${address.object.id}/${port.id}.`
        : `${connection.from.object.id} still feeds ${connection.to.object.id}; the definition needs that as ${address.object.id}/${port.id}.`,
    })
  }
  for (const constraint of scene.constraints) {
    const touching = constraint.between.filter((ref) => inside.has(ref.id))
    if (touching.length === 0) continue
    external.push(
      named(
        constraint,
        touching.length === constraint.between.length
          ? 'interior-constraint'
          : 'constraint-names-outside-body',
        touching.length === constraint.between.length
          ? `The constraint ${constraint.id} is between members; it belongs to what the definition does, which this record cannot author.`
          : `The constraint ${constraint.id} is between a member and ${constraint.between
              .filter((ref) => !inside.has(ref.id))
              .map((ref) => ref.id)
              .join(', ')}, which the definition does not own.`,
      ),
    )
  }
  for (const containment of scene.containment) {
    const child = inside.has(containment.child.id)
    const parent = inside.has(containment.parent.id)
    if (!child && !parent) continue
    external.push(
      named(
        containment,
        child && parent
          ? 'interior-containment'
          : child
            ? 'contained-outside'
            : 'contains-outside',
        child && parent
          ? `A member is drawn inside another; that placement is the definition's own to draw.`
          : child
            ? `${containment.child.id} is drawn inside ${containment.parent.id}, which the definition does not own.`
            : `${containment.child.id} is drawn inside a member; it is not part of what the definition composes.`,
      ),
    )
  }
  return external
}

/** What a selection needs, transitively, with a self-reference refused by name. */
function closureOf(
  members: ReadonlyArray<ObjectRef>,
  definitions: ReadonlyMap<string, DefinitionSummary>,
  own: string,
): DependencyClosure {
  const seen = new Set<string>([own])
  const list: Array<DefinitionRef> = []
  const requirements = new Set<string>()
  const visit = (ref: DefinitionRef, path: ReadonlyArray<string>): void => {
    if (ref.id === own)
      throw refuse(
        'dependency-cycle',
        `${[...path, own].join(' → ')} is a cycle: ${own} cannot be one of its own needs.`,
        { path: [...path, own] },
      )
    if (seen.has(ref.id)) return
    seen.add(ref.id)
    list.push({ id: ref.id, version: ref.version })
    const summary = definitions.get(ref.id)
    if (!summary) return
    for (const requirement of summary.dependencies.requirements ?? [])
      requirements.add(requirement)
    for (const need of summary.dependencies.definitions)
      visit(need, [...path, ref.id])
  }
  for (const member of members) visit({ ...member.definition }, [own])
  return {
    definitions: list,
    ...(requirements.size > 0 && { requirements: [...requirements].sort() }),
  }
}
