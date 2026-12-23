// SOURCING: none: a construction — one artifact's live scene — as the SDK holds
// it: the objects in it by durable identity, their domain state at a revision,
// the three relationship graphs over their refs, and the one path a call takes.
//
// The state here is the scene's working copy, the way `spatial/view.ts` holds
// the model it draws; what is acknowledged is written by `durable.ts` into the
// artifact store's own run records, and read back from there. Nothing in this
// file is a second operation dispatcher: a call is validated here and then
// INVOKED through `@theorem/runtime`'s `Operations`, so exact-key reuse,
// receipts, result references and discovery are that owner's.
//
// The same path carries the construction acts (SPEC 4.4, TR-04): creating,
// duplicating, deleting and extracting are registered operations like any other
// and are applied here, in `apply`, which is the only place a scene changes.
// What differs between them is declared, not named: an act says which identity
// it names (`scope`) and whether it reads the scene (`reads`), and `check`
// applies that rule to all of them alike.
import { Operations, digestOf } from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  BuildRef,
  Digest,
  IntegerText,
  SubjectRef,
} from '@theorem/runtime'
import { readState, writeState } from './codec'
import type { OpaqueCodec, StoredState } from './codec'
import {
  checkPreconditions,
  isArtifactLevel,
  scopeOf,
  semanticDescriptor,
} from './operations'
import type {
  AppliedScene,
  Change,
  DefinitionSummary,
  Preview,
  Receipt,
  SceneEdit,
  SceneView,
  SemanticCall,
  SemanticOperation,
  SemanticOperationDescriptor,
  SemanticRequest,
} from './operations'
import { connectionVerdict, writerConflicts } from './port'
import { Refused, reasonOf, refuse } from './refusal'
import type { Reason } from './refusal'
import { EFFECTS, SDK_SCHEMA, objectRef, sameObject } from './types'
import type {
  AnyDefinition,
  ConstructionRevisions,
  DefinitionRef,
  ExtractedDefinition,
  ObjectInstance,
  ObjectRef,
  PhysicalConstraint,
  PortAddress,
  PortDescriptor,
  Relationship,
  SignalConnection,
  VisualContainment,
} from './types'

/** An object read back from durable storage, put into the scene as it was acknowledged. */
export interface RestoredObject {
  id: string
  definition: DefinitionRef
  slot?: string
  revision: IntegerText
  state: unknown
}

/** An identity that was taken out of the scene, and stays taken out (TR-04). */
export interface Tombstone {
  /** What the object was, by identity and definition. */
  object: ObjectRef
  /** The revision its state was at when it was taken out. */
  revision: IntegerText
  /** The construction revision the act that took it out made. */
  at: IntegerText
}

/** An identity the scene has taken out, as it is written down. */
export interface DurableTombstone {
  id: string
  definition: DefinitionRef
  slot: string
  revision: IntegerText
  /** The state it was at, as its codec wrote it (the snapshot's own form). */
  state: StoredState
  /** The construction revision the act that took it out made. */
  at: IntegerText
}

/** What an identity resolves to: still here, taken out, or never here. */
export type Resolution =
  | { status: 'held'; object: ObjectInstance }
  | { status: 'deleted'; tombstone: Tombstone }
  | { status: 'unknown' }

/** What a construction is made of. */
export interface ConstructionOptions {
  /** The definitions its objects may have; the versions in use are part of its revision record. */
  definitions: ReadonlyArray<AnyDefinition>
  /** The artifact revision its accepted calls keep their results under. */
  source: ArtifactSourceRef
  build?: BuildRef['id']
  /**
   * The construction revision the scene is at, when it is read back or forked.
   * A scene reopened at revision 7 is at 7: a prepared edit's expected revision
   * keeps meaning the same thing across a reopen.
   */
  revision?: IntegerText
  /** Objects read back from the store (`reopenConstruction`); no other path restores a state. */
  restore?: ReadonlyArray<RestoredObject>
  /** Identities the scene has taken out, read back with it: an identity is never reused. */
  retired?: ReadonlyArray<{
    id: string
    definition: DefinitionRef
    slot?: string
    revision: IntegerText
    state: StoredState
    at?: IntegerText
  }>
  /** Definitions an extract act saved, read back with the scene. */
  declare?: ReadonlyArray<ExtractedDefinition>
  /**
   * The scene's relationships, read back with it (`reopenConstruction`, a fork,
   * an opened package): no other path restores one, and building a scene's
   * composition is the author's rather than an act's — as `instantiate` is for
   * objects. Read back, a tie is part of what the scene IS, so an object that
   * arrived by a save or a branch takes part in it exactly as one that was
   * authored there.
   */
  related?: ReadonlyArray<Relationship>
}

/** One accepted construction edit, and the states it replaced. */
export interface UndoEntry {
  operation: { name: string; version: string }
  edits: ReadonlyArray<{ object: ObjectRef; before: unknown }>
  /** Objects the edit brought into being: undo takes them out as tombstones. */
  added?: ReadonlyArray<ObjectRef>
  /** Objects it took out, with the relationships that named them: undo puts both back. */
  removed?: ReadonlyArray<{
    instance: ObjectInstance
    relationships: ReadonlyArray<Relationship>
  }>
  /** Relationships it added: undo removes exactly these. */
  addedRelationships?: ReadonlyArray<Relationship>
  /** Relationships it took away: undo puts exactly these back. */
  removedRelationships?: ReadonlyArray<Relationship>
  /** Definitions it saved: undo takes the declaration back out. */
  defined?: ReadonlyArray<DefinitionRef>
  /** The construction revision the edit produced. */
  revision: IntegerText
}

/** What an undo restored. */
export interface UndoResult {
  operation: { name: string; version: string }
  /** The revision the restore made: a new one, never a rewind. */
  revision: IntegerText
  restored: ReadonlyArray<{ object: ObjectRef; state: unknown }>
  /** Objects the undo brought back into the scene. */
  returned: ReadonlyArray<ObjectRef>
  /** Objects the undo took out, because the edit it undoes had created them. */
  removed: ReadonlyArray<ObjectRef>
}

/** The most calls kept for deduplication, oldest forgotten first. */
const DEDUPLICATED = 64

export class Construction {
  /** The artifact's own operation registry: the one discovery and dispatch read. */
  readonly operations: Operations
  private readonly definitions = new Map<string, AnyDefinition>()
  /** Definitions an extract act saved, as declared: the composed definition derives from these. */
  private readonly declarations = new Map<string, ExtractedDefinition>()
  private readonly held = new Map<string, ObjectInstance>()
  private readonly retired = new Map<
    string,
    { instance: ObjectInstance; at: IntegerText }
  >()
  private readonly undoable: Array<UndoEntry> = []
  /** Accepted calls by their exact key, so a retry is one edit while nothing has changed. */
  private readonly accepted = new Map<
    Digest,
    { object: string; revision: IntegerText; receipt: Receipt }
  >()
  private readonly listeners = new Set<() => void>()
  private readonly containmentGraph: Array<VisualContainment> = []
  private readonly constraintGraph: Array<PhysicalConstraint> = []
  private readonly connectionGraph: Array<SignalConnection> = []
  private readonly source: ArtifactSourceRef
  private readonly build: BuildRef['id'] | undefined
  private counts = { construction: 0n, presentation: 0n }

  constructor(options: ConstructionOptions) {
    this.operations = new Operations({
      source: options.source,
      ...(options.build && { build: options.build }),
    })
    this.source = options.source
    this.build = options.build
    for (const definition of options.definitions) {
      if (this.definitions.has(definition.id))
        throw refuse(
          'definition-twice',
          `${definition.id} is declared twice: a construction holds one version of a definition.`,
        )
      this.definitions.set(definition.id, definition)
    }
    if (options.revision !== undefined)
      this.counts.construction = BigInt(options.revision)
    // What an extract act saved is registered before the objects that use it.
    for (const declaration of options.declare ?? []) this.declare(declaration)
    for (const restored of options.restore ?? []) this.restore(restored)
    for (const gone of options.retired ?? []) this.restoreTombstone(gone)
    for (const relationship of options.related ?? [])
      this.addRelationship(relationship)
  }

  /** Registers one semantic operation on the artifact's operations, and answers it. */
  define<TArgs, TOutput extends Change>(
    operation: SemanticOperation<TArgs, TOutput>,
  ): SemanticOperation<TArgs, TOutput> {
    this.operations.define(operation)
    return operation
  }

  definition(id: string): AnyDefinition | undefined {
    return this.definitions.get(id)
  }

  /**
   * Where a state slot can be put, given the object whose state it would own.
   * An object owns one slot (TR-04: an owned instance, never a second reader of
   * one slot), so a slot another object already holds is refused, not shared.
   */
  slotOwner(slot: string): string | undefined {
    for (const instance of this.held.values())
      if (instance.slot === slot) return instance.id
    return undefined
  }

  /**
   * Adds one object. Its identity is given, never derived from a position, a
   * renderer or an engine index; the same identity is what an observation, a
   * question or a connection names afterwards.
   *
   * Building the scene's composition is the author's, not yet an act: it does
   * not raise the construction revision, and it records no undo. Creating,
   * duplicating and deleting objects as acts of their own is
   * `construction-ops.ts`, through `dispatch` like every other operation.
   */
  instantiate(given: {
    id: string
    definition: DefinitionRef
    args?: unknown
    slot?: string
  }): ObjectInstance {
    if (this.held.has(given.id) || this.retired.has(given.id))
      throw refuse(
        'object-exists',
        `${given.id} is already an object of this construction; an identity is never reused.`,
      )
    const slot = given.slot ?? `object/${given.id}`
    const owner = this.slotOwner(slot)
    if (owner)
      throw refuse(
        'slot-taken',
        `The state slot ${slot} already belongs to ${owner}: an object owns its slot, never shares one.`,
        { slot, owner },
      )
    const definition = this.definitionOf(given.definition)
    const initial = definition.state.codec.decode(
      writeState(definition.state.codec, definition.initial(given.args)).value,
    )
    const instance: ObjectInstance = {
      schema: SDK_SCHEMA,
      id: given.id,
      definition: {
        id: definition.id,
        version: definition.version,
      },
      slot,
      revision: '0',
      state: initial,
    }
    this.held.set(instance.id, instance)
    return this.copyOf(instance)
  }

  /**
   * Takes an object out of the scene without an operation behind it: the
   * author's own edit, kept for building a scene before it is acted on. An
   * identity stays taken out either way, and nothing else is rebound onto it.
   * Deleting as an act of its own — undoable, persisted, refused when stale — is
   * `construction.delete` (`construction-ops.ts`).
   */
  retire(id: string): boolean {
    const instance = this.held.get(id)
    if (!instance) return false
    this.held.delete(id)
    this.retired.set(id, {
      instance,
      at: String(this.counts.construction),
    })
    this.notify()
    return true
  }

  /** What a retired object was, for history that still names it (AC-03). */
  tombstone(id: string): ObjectInstance | undefined {
    const retired = this.retired.get(id)?.instance
    return retired && this.copyOf(retired)
  }

  /** The identities the scene has taken out, as they are written down. */
  tombstones(): Array<DurableTombstone> {
    return [...this.retired.values()]
      .map((gone) => ({
        ...this.durable(gone.instance),
        slot: gone.instance.slot,
        at: gone.at,
      }))
      .sort((a, b) => a.id.localeCompare(b.id))
  }

  /**
   * What an identity resolves to (TR-04): the object, the tombstone of one that
   * was taken out, or nothing at all. A reference to a taken-out object is
   * answered as explicitly deleted — never re-bound to whatever holds its place.
   */
  resolve(id: string): Resolution {
    const instance = this.held.get(id)
    if (instance) return { status: 'held', object: this.copyOf(instance) }
    const gone = this.retired.get(id)
    if (gone)
      return {
        status: 'deleted',
        tombstone: {
          object: objectRef(gone.instance),
          revision: gone.instance.revision,
          at: gone.at,
        },
      }
    return { status: 'unknown' }
  }

  object(id: string): ObjectInstance | undefined {
    const instance = this.held.get(id)
    return instance && this.copyOf(instance)
  }

  /** The objects in the scene, by identity. A copy: nothing here is a state setter. */
  objects(): Array<ObjectInstance> {
    return [...this.held.values()].map((instance) => this.copyOf(instance))
  }

  /** An object's state, as a copy. */
  state(id: string): unknown {
    const instance = this.held.get(id)
    if (!instance) throw refuse('unknown-target', `There is no object ${id}.`)
    return structuredClone(instance.state)
  }

  /** What an object is, by identity and revision, with the state it showed (TR-03). */
  subject(id: string): SubjectRef | undefined {
    const instance = this.held.get(id)
    if (!instance) return undefined
    const definition = this.definitionOf(instance.definition)
    return {
      kind: 'object',
      object: {
        id: instance.id,
        definition: instance.definition,
        revision: instance.revision,
        state: writeState(definition.state.codec, instance.state),
      },
    }
  }

  /**
   * The one path an act takes (SPEC 4.2, TR-02): pointer, touch, keyboard,
   * precision entry and an agent all arrive here. The call is validated here —
   * target, definition, declared operation, conditional revision,
   * preconditions — and then invoked through the artifact's operations.
   */
  async dispatch<TArgs = unknown>(
    name: string,
    request: SemanticRequest<TArgs>,
  ): Promise<Receipt> {
    const checked = this.check(name, request)
    if (!checked.ok) {
      // A call whose exact request was accepted already is that edit retried,
      // not a second one — including a create, whose identity being taken is
      // what `check` sees on the second call. Once something has changed the
      // object it made, the same request is a new act, and the refusal stands.
      const earlier =
        checked.reason.code === 'object-exists'
          ? await this.alreadyMade(name, request)
          : undefined
      if (earlier) return { ...structuredClone(earlier), deduped: true }
      return this.receiptOf({
        operation: operationOfNamed(
          name,
          semanticDescriptor(this.operations, name),
        ),
        target: checked.target,
        entry: request.entry,
        revision: checked.revision,
        outcome: checked.outcome,
        refusal: checked.reason,
      })
    }
    const { descriptor, instance, definition } = checked
    const target = instance ? objectRef(instance) : request.target
    const call: SemanticCall<TArgs> = {
      target,
      // What the act works from: the target's own state, or — for an identity
      // that is not here yet — the state its definition starts it at.
      state: structuredClone(
        instance ? instance.state : definition.initial(request.args),
      ),
      ...(request.expectedRevision !== undefined && {
        expectedRevision: request.expectedRevision,
      }),
      args: structuredClone(request.args),
      ...(descriptor.reads === 'scene' && { scene: this.sceneView() }),
    }
    // What the caller asked for, as it asked it: the operation at its version,
    // the target, the revision it expected and the arguments. The policy is
    // that a repeated request is one edit while nothing else has changed the
    // target (a retry, a double click, a request sent again); once something
    // has, the same request is a new edit, because it acts on other state. An
    // act that reads the scene is one edit while the scene is one revision.
    const requestKey = await this.requestKeyOf(name, descriptor, request)
    const earlier = this.accepted.get(requestKey)
    if (
      earlier?.object === target.id &&
      earlier.revision === (instance?.revision ?? '0')
    )
      return { ...structuredClone(earlier.receipt), deduped: true }
    let output: Change
    try {
      const invocation = await this.operations.invoke<Change>(name, call)
      output = invocation.output
      return this.apply({
        descriptor,
        target,
        ...(instance && { instance }),
        definition,
        request,
        change: output,
        result: invocation.result,
        requestKey,
      })
    } catch (error) {
      return this.receiptOf({
        operation: operationOf(descriptor),
        target,
        entry: request.entry,
        revision: instance?.revision ?? '0',
        outcome: 'rejected',
        refusal: changeRefusalOf(error),
      })
    }
  }

  /**
   * What the call would make the target's state, or why it would be refused —
   * through the same checks and the operation's own code, keeping and applying
   * nothing. A gesture draws this; only `dispatch` changes a construction.
   */
  async preview<TArgs = unknown>(
    name: string,
    request: SemanticRequest<TArgs>,
  ): Promise<Preview> {
    const checked = this.check(name, request)
    if (!checked.ok) return { accepted: false, refusal: checked.reason }
    const { descriptor, instance, definition } = checked
    const call: SemanticCall<TArgs> = {
      target: instance ? objectRef(instance) : request.target,
      state: structuredClone(
        instance ? instance.state : definition.initial(request.args),
      ),
      ...(request.expectedRevision !== undefined && {
        expectedRevision: request.expectedRevision,
      }),
      args: structuredClone(request.args),
      ...(descriptor.reads === 'scene' && { scene: this.sceneView() }),
    }
    try {
      const change = await this.operations.evaluate<Change>(name, call)
      if (change.state === undefined)
        return { accepted: true, state: structuredClone(instance?.state) }
      const read = readState(
        definition.state.codec,
        writeState(definition.state.codec, change.state),
      )
      return read.status === 'refused'
        ? {
            accepted: false,
            refusal: { code: 'state-invalid', message: read.reason.message },
          }
        : { accepted: true, state: read.state }
    } catch (error) {
      return { accepted: false, refusal: changeRefusalOf(error) }
    }
  }

  /** Whether at least one construction edit can be undone. */
  get canUndo(): boolean {
    return this.undoable.length > 0
  }

  /** Number of undoable construction edits currently on the stack. */
  get undoDepth(): number {
    return this.undoable.length
  }

  /**
   * Undoes the last construction edit as a new revision, never as a rewind
   * (SPEC 4.3: undo-edit is not seek-run). An intervention's samples are not
   * here: they were applied to a run, and cancelling or undoing an edit cannot
   * pretend they were not.
   */
  undo(): UndoResult | undefined {
    const entry = this.undoable.pop()
    if (!entry) return undefined
    const revision = String(this.counts.construction + 1n)
    const restored: Array<{ object: ObjectRef; state: unknown }> = []
    const returned: Array<ObjectRef> = []
    const removed: Array<ObjectRef> = []
    for (const edit of entry.edits) {
      const instance = this.held.get(edit.object.id)
      if (!instance || !sameObject(objectRef(instance), edit.object)) continue
      const definition = this.definitionOf(instance.definition)
      instance.state = definition.state.codec.decode(
        writeState(definition.state.codec, edit.before).value,
      )
      instance.revision = bump(instance.revision)
      restored.push({
        object: objectRef(instance),
        state: structuredClone(instance.state),
      })
    }
    // An object the edit created is taken out again — a tombstone, never a
    // rewind: the identity it had is not free, and nothing is rebound onto it.
    for (const object of entry.added ?? []) {
      const instance = this.held.get(object.id)
      if (!instance || !sameObject(objectRef(instance), object)) continue
      this.held.delete(instance.id)
      this.retired.set(instance.id, { instance, at: revision })
      removed.push(objectRef(instance))
    }
    // An object the edit took out comes back at a new revision, with every
    // relationship that named it.
    for (const gone of entry.removed ?? []) {
      const instance: ObjectInstance = {
        ...structuredClone(gone.instance),
        revision: bump(gone.instance.revision),
      }
      this.held.set(instance.id, instance)
      this.retired.delete(instance.id)
      for (const relationship of gone.relationships)
        this.addRelationship(relationship)
      returned.push(objectRef(instance))
      restored.push({
        object: objectRef(instance),
        state: structuredClone(instance.state),
      })
    }
    // Relationships the edit added no longer connect anything.
    for (const relationship of entry.addedRelationships ?? [])
      this.removeRelationship(relationship)
    // Relationships the edit took away connect again: a replaced wire is undone
    // as its removal, and its replacement is its own act.
    for (const relationship of entry.removedRelationships ?? [])
      this.addRelationship(relationship)
    // A definition the edit saved is no longer one this construction has.
    for (const defined of entry.defined ?? []) {
      this.declarations.delete(defined.id)
      this.definitions.delete(defined.id)
    }
    this.counts.construction += 1n
    this.notify()
    return {
      operation: entry.operation,
      revision,
      restored,
      returned,
      removed,
    }
  }

  /**
   * Every object as it is written down: identity, definition, slot, revision and
   * the state in its codec's own form. What a save writes (`durable.ts`), in a
   * stable order so two saves of one scene are one digest.
   */
  durableObjects(): Array<{
    id: string
    definition: DefinitionRef
    slot: string
    revision: IntegerText
    state: StoredState
  }> {
    return [...this.held.values()]
      .map((instance) => this.durable(instance))
      .sort((a, b) => a.id.localeCompare(b.id))
  }

  /** An operation as discovery answers it, for an adapter that needs its effect. */
  describe(name: string): SemanticOperationDescriptor | undefined {
    return semanticDescriptor(this.operations, name)
  }

  /**
   * Whether a call would be accepted as the scene stands: the same checks
   * `dispatch` makes, running nothing and keeping nothing. What a prepared edit
   * and an accessibility node ask before they offer an act.
   */
  verdict<TArgs>(
    name: string,
    request: SemanticRequest<TArgs>,
  ):
    | { ok: true }
    | { ok: false; outcome: 'rejected' | 'superseded'; reason: Reason } {
    const checked = this.check(name, request)
    return checked.ok
      ? { ok: true }
      : { ok: false, outcome: checked.outcome, reason: checked.reason }
  }

  /** The definitions an extract act saved, as they were declared. */
  extracted(): Array<ExtractedDefinition> {
    return structuredClone([...this.declarations.values()])
  }

  /**
   * Who depends on a definition now (TR-04): the objects that are instances of
   * it, and the extracted definitions that name it as a member or a dependency.
   */
  dependents(definitionId: string): {
    objects: Array<ObjectRef>
    declarations: Array<DefinitionRef>
  } {
    return {
      objects: [...this.held.values()]
        .filter((instance) => instance.definition.id === definitionId)
        .map((instance) => objectRef(instance)),
      declarations: [...this.declarations.values()]
        .filter(
          (declaration) =>
            declaration.members.some(
              (member) => member.definition.id === definitionId,
            ) ||
            declaration.dependencies.definitions.some(
              (dependency) => dependency.id === definitionId,
            ),
        )
        .map((declaration) => ({
          id: declaration.id,
          version: declaration.version,
        })),
    }
  }

  /**
   * What replacing a definition with `next` would affect, and whether what is
   * already written can be read by it — asked, never done: the definition in use
   * stays the one in use. `construction-ops.ts` refuses an update that cannot be
   * read, rather than migrating objects the new codec cannot read.
   */
  impact(next: AnyDefinition): {
    definition: DefinitionRef
    from: DefinitionRef | undefined
    dependents: {
      objects: Array<ObjectRef>
      declarations: Array<DefinitionRef>
    }
    compatibility:
      | { compatible: true; steps: number }
      | { compatible: false; code: string; message: string }
  } {
    const from = this.definitions.get(next.id)
    return {
      definition: { id: next.id, version: next.version },
      from: from && { id: from.id, version: from.version },
      dependents: this.dependents(next.id),
      compatibility: compatibilityOf(from, next),
    }
  }

  /**
   * What a definition needs, transitively: its dependencies' definitions and
   * what those declare they need, each once (TR-04: the closure an export or an
   * import resolves). A cycle is refused, naming the path — one composition
   * graph, not a second one.
   */
  closure(id: string): {
    definitions: Array<DefinitionRef>
    requirements?: Array<string>
  } {
    const root = this.definitions.get(id)
    if (!root)
      throw refuse('unknown-definition', `There is no definition ${id}.`)
    const seen = new Set<string>([id])
    const definitions: Array<DefinitionRef> = []
    const requirements = new Set<string>()
    const visit = (ref: DefinitionRef, path: ReadonlyArray<string>): void => {
      if (path.includes(ref.id))
        throw refuse(
          'dependency-cycle',
          `${[...path, ref.id].join(' → ')} is a cycle: a definition of this construction cannot need itself.`,
          { path: [...path, ref.id] },
        )
      if (seen.has(ref.id)) return
      seen.add(ref.id)
      definitions.push({ id: ref.id, version: ref.version })
      const declared = this.definitions.get(ref.id)
      if (!declared) return
      for (const need of declared.dependencies.requirements ?? [])
        requirements.add(need)
      for (const need of declared.dependencies.definitions)
        visit(need, [...path, ref.id])
    }
    for (const dependency of root.dependencies.definitions)
      visit(dependency, [id])
    return {
      definitions,
      ...(requirements.size > 0 && { requirements: [...requirements].sort() }),
    }
  }

  /**
   * A copy of the scene as it stands, to branch from (TR-08: a prepared edit
   * that found the scene changed under it is applied on a fork, not over
   * someone else's revision). The same identities, states, definitions and
   * tombstones; nothing of the original is shared with it.
   */
  fork(at?: IntegerText): Construction {
    return new Construction({
      definitions: [...this.definitions.values()].filter(
        (definition) => !this.declarations.has(definition.id),
      ),
      declare: this.extracted(),
      source: this.source,
      ...(this.build && { build: this.build }),
      revision: at ?? String(this.counts.construction),
      // A restore reads the codec's value, the form `reopenConstruction` hands
      // it; a tombstone is read in the snapshot's own wrapper, as it is written.
      restore: [...this.held.values()]
        .map((instance) => {
          const written = this.durable(instance)
          return { ...written, state: written.state.value }
        })
        .sort((a, b) => a.id.localeCompare(b.id)),
      retired: this.tombstones(),
      // A branch is a scene of its own, and the three graphs are part of what it
      // is: a tie that vanished into a fork would be the path into the scene
      // deciding, after the fact, that its objects were never joined.
      related: [
        ...this.containment(),
        ...this.constraints(),
        ...this.connections(),
      ],
    })
  }

  /** The construction revision now: raised by each accepted construction edit. */
  get revision(): IntegerText {
    return String(this.counts.construction)
  }

  /** What the construction has changed, by kind (TR-03). */
  async revisions(): Promise<ConstructionRevisions> {
    return {
      construction: String(this.counts.construction),
      presentation: String(this.counts.presentation),
      definitions: await this.definitionDigest(),
    }
  }

  /** The digest of one object as it stands: identity, definition, revision and state. */
  async objectDigest(id: string): Promise<Digest> {
    const instance = this.held.get(id)
    if (!instance) throw refuse('unknown-target', `There is no object ${id}.`)
    return digestOf(this.durable(instance))
  }

  /** The digest of the whole scene: every object's identity, definition, revision and state. */
  digest(): Promise<Digest> {
    return digestOf(
      [...this.held.values()]
        .map((instance) => this.durable(instance))
        .sort((a, b) => a.id.localeCompare(b.id)),
    )
  }

  /** The definitions in use, and the codec versions they write with. */
  definitionDigest(): Promise<Digest> {
    return digestOf(
      [...new Set([...this.held.values()].map((held) => held.definition.id))]
        .sort()
        .map((id) => {
          const definition = this.definition(id)!
          return {
            id: definition.id,
            version: definition.version,
            state: definition.state.schema,
            codec: {
              name: definition.state.codec.name,
              version: definition.state.codec.version,
            },
          }
        }),
    )
  }

  /** Adds one relationship. The three graphs stay distinct: each takes its own kind. */
  relate(relationship: Relationship): Relationship {
    this.addRelationship(relationship)
    this.notify()
    return structuredClone(relationship)
  }

  containment(): Array<VisualContainment> {
    return structuredClone(this.containmentGraph)
  }

  constraints(): Array<PhysicalConstraint> {
    return structuredClone(this.constraintGraph)
  }

  connections(): Array<SignalConnection> {
    return structuredClone(this.connectionGraph)
  }

  /** Told when an accepted call, an undo, or a relationship changed the scene. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private definitionOf(ref: DefinitionRef): AnyDefinition {
    const definition = this.definitions.get(ref.id)
    if (!definition)
      throw refuse(
        'unknown-definition',
        `This construction has no definition ${ref.id}; it has ${[...this.definitions.keys()].join(', ') || 'none'}.`,
      )
    if (definition.version !== ref.version)
      throw refuse(
        'unknown-definition-version',
        `${ref.id} is here at version ${definition.version}, not ${ref.version}.`,
      )
    return definition
  }

  private restore(restored: RestoredObject): void {
    const definition = this.definitionOf(restored.definition)
    const read = readState(definition.state.codec, {
      codec: {
        name: definition.state.codec.name,
        version: definition.state.codec.version,
      },
      value: restored.state,
    })
    if (read.status === 'refused')
      throw refuse('restore-refused', read.reason.message, read.reason)
    this.held.set(restored.id, {
      schema: SDK_SCHEMA,
      id: restored.id,
      definition: {
        id: definition.id,
        version: definition.version,
      },
      slot: restored.slot ?? `object/${restored.id}`,
      revision: restored.revision,
      state: read.state,
    })
    this.counts.construction = max(
      this.counts.construction,
      BigInt(restored.revision),
    )
  }

  /** Every check a call must pass, before any code of the operation's runs. */
  private check<TArgs>(
    name: string,
    request: SemanticRequest<TArgs>,
  ):
    | {
        ok: true
        descriptor: SemanticOperationDescriptor
        /** The object named, when the act's target is one that is here. */
        instance?: ObjectInstance
        definition: AnyDefinition
      }
    | {
        ok: false
        outcome: 'rejected' | 'superseded'
        reason: Reason
        /** The object as it stands, when the call found one (the target otherwise). */
        target: ObjectRef
        revision: IntegerText
      } {
    const descriptor = semanticDescriptor(this.operations, name)
    if (!descriptor) {
      const described = this.operations.describe(name)
      return {
        ok: false,
        outcome: 'rejected',
        target: request.target,
        revision: this.held.get(request.target.id)?.revision ?? '0',
        reason: described
          ? {
              code: 'not-semantic',
              message: `${name} is not actable on an object: it declares no effect.`,
            }
          : {
              code: 'unknown-operation',
              message: `No operation is named ${name}.`,
            },
      }
    }
    const instance = this.held.get(request.target.id)
    // An identity that is not here: an act that names a new one (TR-04: create,
    // duplicate) is what may proceed, and only with a definition this scene has.
    if (!instance) {
      if (scopeOf(descriptor) !== 'new-object')
        return {
          ok: false,
          outcome: 'rejected',
          target: request.target,
          revision: '0',
          reason: this.retired.has(request.target.id)
            ? {
                code: 'deleted-target',
                message: `${request.target.id} was taken out of this construction.`,
              }
            : {
                code: 'unknown-target',
                message: `There is no object ${request.target.id}.`,
              },
        }
      if (this.retired.has(request.target.id))
        return {
          ok: false,
          outcome: 'rejected',
          target: request.target,
          revision: '0',
          reason: {
            code: 'object-exists',
            message: `${request.target.id} was taken out of this construction; an identity is never reused.`,
          },
        }
      let created: AnyDefinition
      try {
        created = this.definitionOf(request.target.definition)
      } catch (error) {
        return {
          ok: false,
          outcome: 'rejected',
          target: request.target,
          revision: '0',
          reason: reasonOf(error),
        }
      }
      const preconditions = checkPreconditions(descriptor, request.args)
      if (!preconditions.ok)
        return {
          ok: false,
          outcome: 'rejected',
          target: request.target,
          revision: '0',
          reason: preconditions.reason,
        }
      return { ok: true, descriptor, definition: created }
    }
    // The identity is here, and an act that names a new one has nothing to do.
    if (scopeOf(descriptor) === 'new-object')
      return {
        ok: false,
        outcome: 'rejected',
        target: objectRef(instance),
        revision: instance.revision,
        reason: {
          code: 'object-exists',
          message: `${request.target.id} is already an object of this construction; an identity is never reused.`,
        },
      }
    const target = objectRef(instance)
    const here = { ok: false as const, target, revision: instance.revision }
    if (!sameObject(target, request.target))
      return {
        ...here,
        outcome: 'rejected',
        reason: {
          code: 'target-moved',
          message: `${target.id} is ${target.definition.id}@${target.definition.version}, not ${request.target.definition.id}@${request.target.definition.version}.`,
        },
      }
    // An act on the construction itself names no one definition's instances;
    // an act on a definition is refused for any other object, as it was.
    if (
      !isArtifactLevel(descriptor) &&
      descriptor.target !== instance.definition.id
    )
      return {
        ...here,
        outcome: 'rejected',
        reason: {
          code: 'wrong-target',
          message: `${name} acts on ${descriptor.target}, not ${instance.definition.id}.`,
        },
      }
    const definition = this.definitions.get(instance.definition.id)!
    if (!isArtifactLevel(descriptor) && !definition.operations.includes(name))
      return {
        ...here,
        outcome: 'rejected',
        reason: {
          code: 'undeclared-operation',
          message: `${instance.definition.id} does not declare ${name}; its operations are ${definition.operations.join(', ') || 'none'}.`,
        },
      }
    if (
      request.expectedRevision !== undefined &&
      request.expectedRevision !== instance.revision
    )
      return {
        ...here,
        outcome: 'superseded',
        reason: {
          code: 'stale-revision',
          message: `${target.id} is at revision ${instance.revision}, not the ${request.expectedRevision} the caller expected.`,
          detail: {
            expected: request.expectedRevision,
            revision: instance.revision,
          },
        },
      }
    const preconditions = checkPreconditions(descriptor, request.args)
    if (!preconditions.ok)
      return { ...here, outcome: 'rejected', reason: preconditions.reason }
    return { ok: true, descriptor, instance, definition }
  }

  /**
   * Applies one accepted change: the state written by the codec, the scene edit
   * validated and applied, then kept. The only place a construction changes.
   */
  private apply(given: {
    descriptor: SemanticOperationDescriptor
    /** The identity the request named: the object it acted on, or the one it made. */
    target: ObjectRef
    instance?: ObjectInstance
    definition: AnyDefinition
    request: SemanticRequest<unknown>
    change: Change
    result: Receipt['result']
    requestKey: Digest
  }): Receipt {
    const { descriptor, instance, definition, request, change } = given
    const policy = EFFECTS[descriptor.effect]
    const scope = scopeOf(descriptor)
    const before = instance?.revision ?? '0'
    let target = given.target
    let revision = before
    let scene: AppliedScene | undefined
    let changed = false
    // What this edit will be undone by, filled while it is applied.
    const entry: UndoEntry = {
      operation: { name: descriptor.name, version: descriptor.version },
      edits: [],
      revision: String(this.counts.construction + 1n),
    }

    // One object that is here: its own state, written by its own codec.
    if (change.state !== undefined && scope === 'object') {
      let read
      try {
        read = readState(
          definition.state.codec,
          writeState(definition.state.codec, change.state),
        )
      } catch (error) {
        const reason = reasonOf(error)
        return this.receiptOf({
          operation: operationOf(descriptor),
          target,
          entry: request.entry,
          revision,
          outcome: 'rejected',
          refusal: { code: 'state-invalid', message: reason.message },
        })
      }
      if (read.status === 'refused')
        return this.receiptOf({
          operation: operationOf(descriptor),
          target,
          entry: request.entry,
          revision,
          outcome: 'rejected',
          refusal: { code: 'state-invalid', message: read.reason.message },
        })
      entry.edits = [{ object: target, before: instance!.state }]
      instance!.state = read.state
      instance!.revision = bump(before)
      revision = instance!.revision
      changed = true
    }

    // The scene itself: an identity brought into being, relationships, a
    // tombstone, a definition saved (TR-04).
    if (scope === 'new-object' || change.scene) {
      const created =
        scope === 'new-object'
          ? {
              id: target.id,
              definition: target.definition,
              slot: `object/${target.id}`,
              state: change.state,
            }
          : undefined
      if (scope === 'new-object' && change.state === undefined)
        return this.receiptOf({
          operation: operationOf(descriptor),
          target,
          entry: request.entry,
          revision,
          outcome: 'rejected',
          refusal: {
            code: 'state-invalid',
            message: `${descriptor.name} did not say what state ${target.id} is created with.`,
          },
        })
      const applied = this.applyScene(
        { ...(change.scene ?? {}), ...(created && { create: created }) },
        policy.undo ? entry : undefined,
      )
      if (!applied.ok)
        return this.receiptOf({
          operation: operationOf(descriptor),
          target,
          entry: request.entry,
          revision,
          outcome: 'rejected',
          refusal: applied.reason,
        })
      scene = applied.applied
      if (applied.created) {
        target = applied.created
        revision = '0'
      }
      changed = true
    }

    if (changed) {
      if (policy.changes === 'construction') this.counts.construction += 1n
      if (policy.changes === 'view') this.counts.presentation += 1n
      if (policy.undo) this.undoable.push(entry)
    }
    const receipt = this.receiptOf({
      operation: operationOf(descriptor),
      target,
      entry: request.entry,
      revision,
      outcome: 'accepted',
      ...(scene && { scene }),
      ...(given.result && { result: given.result }),
      output: change,
    })
    this.accepted.set(given.requestKey, {
      object: target.id,
      revision,
      receipt,
    })
    while (this.accepted.size > DEDUPLICATED)
      this.accepted.delete(this.accepted.keys().next().value!)
    this.notify()
    return structuredClone(receipt)
  }

  private receiptOf(given: {
    operation: Receipt['operation']
    target: ObjectRef
    entry: SemanticRequest['entry']
    revision: IntegerText
    outcome: Receipt['outcome']
    result?: Receipt['result']
    output?: unknown
    scene?: AppliedScene
    refusal?: Receipt['refusal']
  }): Receipt {
    return {
      outcome: given.outcome,
      operation: given.operation,
      target: given.target,
      entry: given.entry,
      revision: given.revision,
      ...(given.result && { result: given.result }),
      ...(given.output !== undefined && { output: given.output }),
      ...(given.scene && { scene: given.scene }),
      ...(given.refusal && { refusal: given.refusal }),
    }
  }

  /** One object as it is written: identity, definition, revision and the codec's state. */
  private durable(instance: ObjectInstance) {
    const definition = this.definitionOf(instance.definition)
    return {
      id: instance.id,
      definition: instance.definition,
      slot: instance.slot,
      revision: instance.revision,
      state: writeState(definition.state.codec, instance.state),
    }
  }

  private copyOf(instance: ObjectInstance): ObjectInstance {
    return structuredClone(instance)
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  /** The exact key a request is deduplicated by, as the caller asked it. */
  private requestKeyOf(
    name: string,
    descriptor: SemanticOperationDescriptor,
    request: SemanticRequest<unknown>,
  ): Promise<Digest> {
    return digestOf({
      operation: { name, version: descriptor.version },
      target: request.target,
      expectedRevision: request.expectedRevision ?? null,
      args: request.args,
      // An act that reads the scene is one edit while the scene is one revision.
      ...(descriptor.reads === 'scene' && {
        scene: String(this.counts.construction),
      }),
    })
  }

  /**
   * The receipt an exact request already answered, when what it made is still as
   * it left it. A create retried while nothing has touched the object is the
   * same edit; anything else is a new act, which the identity being taken
   * refuses rather than re-applies.
   */
  private async alreadyMade(
    name: string,
    request: SemanticRequest<unknown>,
  ): Promise<Receipt | undefined> {
    const descriptor = semanticDescriptor(this.operations, name)
    if (!descriptor) return undefined
    const earlier = this.accepted.get(
      await this.requestKeyOf(name, descriptor, request),
    )
    if (!earlier) return undefined
    const instance = this.held.get(earlier.object)
    if (!instance || instance.revision !== earlier.revision) return undefined
    return earlier.receipt
  }

  /** The scene as an act that reads it is given it: a snapshot, taken now. */
  private sceneView(): SceneView {
    return {
      revision: String(this.counts.construction),
      objects: [...this.held.values()].map((instance) => ({
        object: objectRef(instance),
        slot: instance.slot,
        revision: instance.revision,
        state: structuredClone(instance.state),
      })),
      definitions: [...this.definitions.values()].map((definition) =>
        summaryOf(definition),
      ),
      containment: structuredClone(this.containmentGraph),
      constraints: structuredClone(this.constraintGraph),
      connections: structuredClone(this.connectionGraph),
      declared: this.extracted().map((declaration) => ({
        id: declaration.id,
        version: declaration.version,
      })),
    }
  }

  /**
   * Applies one scene-level edit (TR-04): the object an act creates, the
   * relationships it adds or takes away with what it retires, and the
   * definitions it saves. Every check runs before anything changes, so a
   * refused edit leaves the scene exactly as it was; what it did is recorded in
   * the undo entry it is given.
   */
  private applyScene(
    given: SceneEdit & {
      create?: {
        id: string
        definition: DefinitionRef
        slot: string
        state: unknown
      }
    },
    entry?: UndoEntry,
  ):
    | { ok: true; applied: AppliedScene; created?: ObjectRef }
    | { ok: false; reason: Reason } {
    const applied = {
      added: [] as Array<ObjectRef>,
      retired: [] as Array<ObjectRef>,
      related: [] as Array<Relationship>,
      removed: [] as Array<Relationship>,
      declared: [...(given.declares ?? [])],
      defined: [] as Array<DefinitionRef>,
    }
    let created:
      { instance: ObjectInstance; definition: AnyDefinition } | undefined
    if (given.create) {
      const wanted = given.create
      if (this.held.has(wanted.id) || this.retired.has(wanted.id))
        return {
          ok: false,
          reason: {
            code: 'object-exists',
            message: `${wanted.id} is already an object of this construction; an identity is never reused.`,
          },
        }
      let definition: AnyDefinition
      try {
        definition = this.definitionOf(wanted.definition)
      } catch (error) {
        return { ok: false, reason: reasonOf(error) }
      }
      let read
      try {
        read = readState(
          definition.state.codec,
          writeState(definition.state.codec, wanted.state),
        )
      } catch (error) {
        return {
          ok: false,
          reason: { code: 'state-invalid', message: reasonOf(error).message },
        }
      }
      if (read.status === 'refused')
        return {
          ok: false,
          reason: { code: 'state-invalid', message: read.reason.message },
        }
      created = {
        instance: {
          schema: SDK_SCHEMA,
          id: wanted.id,
          definition: { id: definition.id, version: definition.version },
          slot: wanted.slot,
          revision: '0',
          state: read.state,
        },
        definition,
      }
    }
    const retiring: Array<ObjectInstance> = []
    for (const ref of given.retires ?? []) {
      if (created?.instance.id === ref.id)
        return {
          ok: false,
          reason: {
            code: 'conflicting-edit',
            message: `${ref.id} cannot be created and taken out by one act.`,
          },
        }
      const instance = this.held.get(ref.id)
      if (!instance)
        return {
          ok: false,
          reason: this.retired.has(ref.id)
            ? {
                code: 'deleted-target',
                message: `${ref.id} was already taken out of this construction.`,
              }
            : {
                code: 'unknown-target',
                message: `There is no object ${ref.id}.`,
              },
        }
      if (!sameObject(objectRef(instance), ref))
        return {
          ok: false,
          reason: {
            code: 'target-moved',
            message: `${ref.id} is ${instance.definition.id}@${instance.definition.version}, not ${ref.definition.id}@${ref.definition.version}.`,
          },
        }
      retiring.push(instance)
    }
    for (const relationship of given.relates ?? []) {
      const reason = this.relationshipVerdict(
        relationship,
        created?.instance,
        given.relates ?? [],
      )
      if (reason) return { ok: false, reason }
    }
    const unlinking: Array<Relationship> = []
    for (const relationship of given.unrelates ?? []) {
      const key = relationshipKey(relationship)
      const held = [
        ...this.containmentGraph,
        ...this.constraintGraph,
        ...this.connectionGraph,
      ].find((candidate) => relationshipKey(candidate) === key)
      if (!held)
        return {
          ok: false,
          reason: {
            code: 'unknown-relationship',
            message: `${namedOf(relationship)} is not a relationship of this construction, so there is nothing to take away.`,
          },
        }
      if (
        (given.relates ?? []).some(
          (candidate) => relationshipKey(candidate) === key,
        )
      )
        return {
          ok: false,
          reason: {
            code: 'conflicting-edit',
            message: `${namedOf(relationship)} cannot be added and taken away by one act.`,
          },
        }
      unlinking.push(held)
    }
    for (const declaration of given.defines ?? []) {
      if (this.definitions.has(declaration.id))
        return {
          ok: false,
          reason: {
            code: 'definition-exists',
            message: `${declaration.id} is already a definition of this construction.`,
          },
        }
      if (declaration.members.length === 0)
        return {
          ok: false,
          reason: {
            code: 'empty-selection',
            message: `${declaration.id} would compose nothing: an extract names at least one object.`,
          },
        }
      for (const member of declaration.members) {
        const instance = this.held.get(member.id)
        if (!instance || !sameObject(objectRef(instance), member))
          return {
            ok: false,
            reason: {
              code: 'unknown-target',
              message: `${member.id} is not an object of this construction at ${member.definition.id}@${member.definition.version}.`,
            },
          }
        if (!this.definitions.has(member.definition.id))
          return {
            ok: false,
            reason: {
              code: 'unknown-definition',
              message: `${member.id} is ${member.definition.id}, which this construction does not have.`,
            },
          }
      }
      const cycle = this.cycleThrough(declaration)
      if (cycle)
        return {
          ok: false,
          reason: {
            code: 'dependency-cycle',
            message: `${cycle.join(' → ')} is a cycle: no definition of this construction can need itself.`,
            detail: { path: cycle },
          },
        }
    }

    if (created) {
      this.held.set(created.instance.id, created.instance)
      applied.added.push(objectRef(created.instance))
      if (entry)
        entry.added = [...(entry.added ?? []), objectRef(created.instance)]
    }
    for (const relationship of given.relates ?? []) {
      this.addRelationship(relationship)
      applied.related.push(structuredClone(relationship))
    }
    if (entry && applied.related.length > 0)
      entry.addedRelationships = [
        ...(entry.addedRelationships ?? []),
        ...applied.related.map((relationship) => structuredClone(relationship)),
      ]
    for (const relationship of unlinking) {
      this.removeRelationship(relationship)
      applied.removed.push(structuredClone(relationship))
    }
    if (entry && unlinking.length > 0)
      entry.removedRelationships = [
        ...(entry.removedRelationships ?? []),
        ...unlinking.map((relationship) => structuredClone(relationship)),
      ]
    for (const instance of retiring) {
      this.held.delete(instance.id)
      this.retired.set(instance.id, {
        instance,
        at: entry?.revision ?? String(this.counts.construction),
      })
      applied.retired.push(objectRef(instance))
      // What named it goes with it: a wire to nothing connects nothing, and the
      // removal is recorded rather than left dangling.
      const naming = this.relationshipsOf(instance.id)
      for (const relationship of naming) this.removeRelationship(relationship)
      applied.removed.push(...naming)
      if (entry)
        entry.removed = [
          ...(entry.removed ?? []),
          { instance: structuredClone(instance), relationships: naming },
        ]
    }
    for (const declaration of given.defines ?? []) {
      this.declare(declaration)
      const ref = { id: declaration.id, version: declaration.version }
      applied.defined.push(ref)
      if (entry) entry.defined = [...(entry.defined ?? []), ref]
    }
    return {
      ok: true,
      applied,
      ...(created && { created: objectRef(created.instance) }),
    }
  }

  /**
   * Registers a definition an extract act saved, composing it from the members
   * it names. The composed definition derives from the declaration and those
   * members; no member's state shape is copied into a second place. When the
   * extraction explicitly exports member operations (`BS-012`), each exported
   * operation is registered and routes once to the remapped member identity
   * `${outerInstanceId}::${memberId}` inside the target outer instance.
   */
  private declare(declaration: ExtractedDefinition): void {
    if (this.definitions.has(declaration.id))
      throw refuse(
        'definition-exists',
        `${declaration.id} is already a definition of this construction.`,
      )
    const members = declaration.members.map((member) => {
      const definition = this.definitions.get(member.definition.id)
      if (!definition)
        throw refuse(
          'unknown-definition',
          `${declaration.id} composes ${member.definition.id}, which this construction does not have.`,
        )
      if (definition.version !== member.definition.version)
        throw refuse(
          'unknown-definition-version',
          `${declaration.id} composes ${member.definition.id}@${member.definition.version}; this construction has it at ${definition.version}.`,
        )
      return { id: member.id, definition }
    })
    this.declarations.set(declaration.id, structuredClone(declaration))
    this.definitions.set(
      declaration.id,
      composedDefinition(declaration, members),
    )

    const memberMap = new Map(members.map((m) => [m.id, m.definition]))
    for (const binding of declaration.operations ?? []) {
      if (this.operations.describe(binding.name)) continue
      const memberDef = memberMap.get(binding.memberId)
      if (!memberDef) continue
      const underlying = semanticDescriptor(
        this.operations,
        binding.memberOperation,
      )
      const effect = underlying?.effect ?? 'construction'
      const routedOperation: SemanticOperation<unknown, Change> = {
        name: binding.name,
        version: declaration.version,
        summary: `Exported member operation ${binding.memberId}.${binding.memberOperation} on ${declaration.id}.`,
        effect,
        target: declaration.id,
        input: underlying?.input ?? { type: 'object' },
        output: underlying?.output ?? { type: 'object' },
        representation: { schema: SDK_SCHEMA, version: declaration.version },
        reproducibility: 'deterministic',
        recovery: ['rerun', 'reopen'],
        ...(underlying?.units && { units: underlying.units }),
        ...(underlying?.preconditions && {
          preconditions: underlying.preconditions,
        }),
        accepts: (input): input is SemanticCall<unknown> =>
          typeof input === 'object' && input !== null && 'args' in input,
        run: async (call) => {
          const composed =
            (call.state as {
              members?: Record<string, unknown>
              settings?: Record<string, unknown>
            }) ?? {}
          const currentMembers = composed.members ?? {}
          const remappedId = `${call.target.id}::${binding.memberId}`
          const memberCall: SemanticCall<unknown> = {
            target: {
              id: remappedId,
              definition: { id: memberDef.id, version: memberDef.version },
            },
            state: structuredClone(currentMembers[binding.memberId]),
            args: structuredClone(call.args),
          }
          const memberChange = await this.operations.evaluate<Change>(
            binding.memberOperation,
            memberCall,
          )
          const nextMembers = {
            ...structuredClone(currentMembers),
            ...(memberChange.state !== undefined
              ? { [binding.memberId]: memberChange.state }
              : {}),
          }
          return {
            state: {
              members: nextMembers,
              ...(composed.settings !== undefined
                ? { settings: structuredClone(composed.settings) }
                : {}),
            },
            'x-change': {
              routedMemberId: remappedId,
              memberId: binding.memberId,
              memberOperation: binding.memberOperation,
              outerInstanceId: call.target.id,
            },
          }
        },
      }
      this.operations.define(routedOperation)
    }
  }

  /** Canonical remapped member identity for an outer extracted instance (`BS-012`). */
  remappedMemberId(outerInstanceId: string, memberId: string): string {
    return `${outerInstanceId}::${memberId}`
  }

  /**
   * Whether a declaration's dependencies lead back to itself: the one
   * composition graph this construction has, walked with the cycle named.
   */
  private cycleThrough(
    declaration: ExtractedDefinition,
  ): Array<string> | undefined {
    const seen = new Set<string>()
    const walk = (
      ref: DefinitionRef,
      path: ReadonlyArray<string>,
    ): Array<string> | undefined => {
      const here = [...path, ref.id]
      if (ref.id === declaration.id) return [...here, declaration.id]
      if (seen.has(ref.id)) return undefined
      seen.add(ref.id)
      const declared = this.declarations.get(ref.id)
      const needs =
        declared?.dependencies.definitions ??
        this.definitions.get(ref.id)?.dependencies.definitions ??
        []
      for (const need of needs) {
        const found = walk(need, here)
        if (found) return found
      }
      return undefined
    }
    for (const need of declaration.dependencies.definitions) {
      const found = walk(need, [declaration.id])
      if (found) return found
    }
    return undefined
  }

  /** Why a relationship cannot be added to this scene, or nothing when it can. */
  private relationshipVerdict(
    relationship: Relationship,
    incoming: ObjectInstance | undefined,
    adding: ReadonlyArray<Relationship>,
  ): Reason | undefined {
    if (relationship.kind === 'visual-containment') {
      for (const ref of [relationship.parent, relationship.child]) {
        const reason = this.absent(ref, incoming)
        if (reason) return reason
      }
      return undefined
    }
    if (relationship.kind === 'physical-constraint') {
      if (this.constraintGraph.some((held) => held.id === relationship.id))
        return {
          code: 'relationship-exists',
          message: `The constraint ${relationship.id} is already in this construction.`,
        }
      for (const ref of relationship.between) {
        const reason = this.absent(ref, incoming)
        if (reason) return reason
      }
      return undefined
    }
    if (this.connectionGraph.some((held) => held.id === relationship.id))
      return {
        code: 'relationship-exists',
        message: `The connection ${relationship.id} is already in this construction.`,
      }
    for (const ref of [relationship.from.object, relationship.to.object]) {
      const reason = this.absent(ref, incoming)
      if (reason) return reason
    }
    const from = this.portOf(relationship.from, incoming)
    const to = this.portOf(relationship.to, incoming)
    if (!from)
      return {
        code: 'unknown-port',
        message: `${relationship.from.object.id} has no port ${relationship.from.port}.`,
      }
    if (!to)
      return {
        code: 'unknown-port',
        message: `${relationship.to.object.id} has no port ${relationship.to.port}.`,
      }
    const verdict = connectionVerdict(from, to)
    if (!verdict.ok)
      return {
        code: verdict.refusals[0]!.code,
        message: verdict.refusals.map((refusal) => refusal.message).join(' '),
        detail: { refusals: verdict.refusals },
      }
    // One writer for every input: what is already wired, and every connection
    // this same act is adding.
    const writers = writerConflicts([
      ...this.connectionGraph.map((held) => held.to),
      ...adding
        .filter((candidate) => candidate.kind === 'signal-connection')
        .map((candidate) => candidate.to),
    ])
    if (writers.length > 0)
      return {
        code: 'writer-conflict',
        message: `${relationship.to.object.id}'s ${relationship.to.port} is written by more than one connection; one quantity has one writer.`,
        detail: { writers },
      }
    return undefined
  }

  private absent(
    ref: ObjectRef,
    incoming?: ObjectInstance,
  ): Reason | undefined {
    if (this.held.has(ref.id))
      return sameObject(objectRef(this.held.get(ref.id)!), ref)
        ? undefined
        : {
            code: 'target-moved',
            message: `${ref.id} is ${this.held.get(ref.id)!.definition.id}@${this.held.get(ref.id)!.definition.version}, not ${ref.definition.id}@${ref.definition.version}.`,
          }
    if (incoming?.id === ref.id)
      return sameObject(objectRef(incoming), ref)
        ? undefined
        : {
            code: 'target-moved',
            message: `${ref.id} is ${incoming.definition.id}@${incoming.definition.version}, not ${ref.definition.id}@${ref.definition.version}.`,
          }
    return {
      code: 'unknown-target',
      message: `${ref.id} is not an object of this construction.`,
    }
  }

  private portOf(
    address: PortAddress,
    incoming?: ObjectInstance,
  ): PortDescriptor | undefined {
    const id = address.object.id === incoming?.id ? incoming : undefined
    const definition = id
      ? this.definitions.get(id.definition.id)
      : this.definitions.get(address.object.definition.id)
    return definition?.ports.find((port) => port.id === address.port)
  }

  /** The relationships that name an object, in whichever graph. */
  private relationshipsOf(id: string): Array<Relationship> {
    return [
      ...this.containmentGraph.filter(
        (held) => held.parent.id === id || held.child.id === id,
      ),
      ...this.constraintGraph.filter((held) =>
        held.between.some((ref) => ref.id === id),
      ),
      ...this.connectionGraph.filter(
        (held) => held.from.object.id === id || held.to.object.id === id,
      ),
    ].map((held) => structuredClone(held))
  }

  /** Adds one relationship to its own graph. The three graphs stay distinct. */
  private addRelationship(relationship: Relationship): void {
    if (relationship.kind === 'visual-containment')
      this.containmentGraph.push(relationship)
    else if (relationship.kind === 'physical-constraint')
      this.constraintGraph.push(relationship)
    else this.connectionGraph.push(relationship)
  }

  /** Takes one relationship out of its own graph, by the identity it is known by. */
  private removeRelationship(relationship: Relationship): void {
    const key = relationshipKey(relationship)
    if (relationship.kind === 'visual-containment') {
      const index = this.containmentGraph.findIndex(
        (held) => relationshipKey(held) === key,
      )
      if (index >= 0) this.containmentGraph.splice(index, 1)
      return
    }
    if (relationship.kind === 'physical-constraint') {
      const index = this.constraintGraph.findIndex(
        (held) => relationshipKey(held) === key,
      )
      if (index >= 0) this.constraintGraph.splice(index, 1)
      return
    }
    const index = this.connectionGraph.findIndex(
      (held) => relationshipKey(held) === key,
    )
    if (index >= 0) this.connectionGraph.splice(index, 1)
  }

  /** An identity read back as taken out: what it was, and the revision it left at. */
  private restoreTombstone(gone: {
    id: string
    definition: DefinitionRef
    slot?: string
    revision: IntegerText
    state: StoredState
    at?: IntegerText
  }): void {
    const definition = this.definitionOf(gone.definition)
    const read = readState(definition.state.codec, gone.state)
    if (read.status === 'refused')
      throw refuse('restore-refused', read.reason.message, read.reason)
    this.retired.set(gone.id, {
      instance: {
        schema: SDK_SCHEMA,
        id: gone.id,
        definition: { id: definition.id, version: definition.version },
        slot: gone.slot ?? `object/${gone.id}`,
        revision: gone.revision,
        state: read.state,
      },
      at: gone.at ?? String(this.counts.construction),
    })
    this.counts.construction = max(
      this.counts.construction,
      BigInt(gone.revision),
    )
  }
}

/**
 * A refusal read from anything thrown: the domain's own code when the operation
 * refused, and `change-failed` when it threw or produced something the artifact
 * store cannot take at all. A state the codec cannot write is refused before
 * this, as `state-invalid`.
 */
const changeRefusalOf = (error: unknown): Reason =>
  error instanceof Refused
    ? reasonOf(error)
    : {
        code: 'change-failed',
        message: `The operation did not produce a storable change: ${reasonOf(error).message}`,
      }

/** The operation a receipt names, from its descriptor. */
const operationOf = (descriptor: SemanticOperationDescriptor) => ({
  name: descriptor.name,
  version: descriptor.version,
  effect: descriptor.effect,
})

/** The same, for a call made before anything could be checked: the name, and a descriptor when there is one. */
const operationOfNamed = (
  name: string,
  descriptor: SemanticOperationDescriptor | undefined,
) => (descriptor ? operationOf(descriptor) : { name })

/** The next revision: a counter in decimal text, never a JavaScript number. */
const bump = (revision: IntegerText): IntegerText =>
  BigInt(revision) === 0n ? '1' : String(BigInt(revision) + 1n)

const max = (a: bigint, b: bigint) => (a > b ? a : b)

/** A relationship's identity within its own graph: a constraint and a connection carry one; a containment is its pair. */
/** A relationship as a message names it: its id, or what a containment joins. */
const namedOf = (relationship: Relationship): string =>
  relationship.kind === 'visual-containment'
    ? `${relationship.parent.id} contains ${relationship.child.id}`
    : relationship.id

const relationshipKey = (relationship: Relationship): string =>
  relationship.kind === 'visual-containment'
    ? `containment\u0000${relationship.parent.id}\u0000${relationship.child.id}`
    : `${relationship.kind}\u0000${relationship.id}`

/** A definition as a scene-reading act sees it: the parts that are written in JSON. */
const summaryOf = (definition: AnyDefinition): DefinitionSummary => ({
  id: definition.id,
  version: definition.version,
  operations: [...definition.operations],
  ports: structuredClone(definition.ports),
  dependencies: structuredClone(definition.dependencies),
  state: {
    schema: definition.state.schema,
    codec: {
      name: definition.state.codec.name,
      version: definition.state.codec.version,
    },
  },
})

/**
 * Whether a state written by `from` can be read by `next`: the same state
 * schema, the same codec, and declared steps from the version in use to the
 * one the new codec reads. A definition whose state has another shape is an
 * incompatible update to the objects already written, and is named as one
 * rather than migrated by guesswork (TR-04).
 */
const compatibilityOf = (
  from: AnyDefinition | undefined,
  next: AnyDefinition,
):
  | { compatible: true; steps: number }
  | { compatible: false; code: string; message: string } => {
  if (!from) return { compatible: true, steps: 0 }
  if (from.state.schema !== next.state.schema)
    return {
      compatible: false,
      code: 'state-schema-changed',
      message: `${next.id}@${from.version} writes ${from.state.schema}; ${next.id}@${next.version} writes ${next.state.schema}. Every object of it has to be re-authored, not migrated.`,
    }
  if (from.state.codec.name !== next.state.codec.name)
    return {
      compatible: false,
      code: 'codec-changed',
      message: `${from.version} was written by ${from.state.codec.name}; ${next.version} reads ${next.state.codec.name}.`,
    }
  if (from.state.codec.version === next.state.codec.version)
    return { compatible: true, steps: 0 }
  const steps = (next.state.codec.migrations ?? []).length
  let version = from.state.codec.version
  let taken = 0
  while (version !== next.state.codec.version && taken <= steps) {
    const step = (next.state.codec.migrations ?? []).find(
      (candidate) => candidate.from === version,
    )
    if (!step) break
    version = step.to
    taken += 1
  }
  return version === next.state.codec.version
    ? { compatible: true, steps: taken }
    : {
        compatible: false,
        code: 'no-migration',
        message: `${next.state.codec.name}@${next.state.codec.version} declares no steps from ${from.state.codec.version}, which every object of ${next.id} was written at.`,
      }
}

/**
 * The definition an extract act's declaration names: its state composes its
 * members' states under their own codecs, so a member's shape lives in one
 * place. Its operations are its own and none are composed yet — acting on the
 * member of a compound object needs a member-scoped target, which is a later
 * package's; declaring that here beats faking an operation that would act on the
 * wrong object.
 */
function composedDefinition(
  declaration: ExtractedDefinition,
  members: ReadonlyArray<{ id: string; definition: AnyDefinition }>,
): AnyDefinition {
  const hasSettings = (declaration.settings?.length ?? 0) > 0
  const defaultSettings = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (const spec of declaration.settings ?? []) {
      if (spec.default !== undefined)
        out[spec.name] = structuredClone(spec.default)
    }
    return out
  }
  const codec: OpaqueCodec = {
    name: declaration.state.codec.name,
    version: declaration.state.codec.version,
    encode: (state: never) => {
      const composed =
        (state as
          | {
              members?: Record<string, unknown>
              settings?: Record<string, unknown>
            }
          | undefined) ?? {}
      const written: Record<string, unknown> = {}
      for (const member of members)
        written[member.id] = writeState(
          member.definition.state.codec,
          composed.members?.[member.id],
        ).value
      return hasSettings
        ? {
            members: written,
            settings: structuredClone(composed.settings ?? defaultSettings()),
          }
        : { members: written }
    },
    decode: (encoded) => {
      const composed =
        (encoded as
          | {
              members?: Record<string, unknown>
              settings?: Record<string, unknown>
            }
          | undefined) ?? {}
      const read: Record<string, unknown> = {}
      for (const member of members) {
        const state = readState(member.definition.state.codec, {
          codec: {
            name: member.definition.state.codec.name,
            version: member.definition.state.codec.version,
          },
          value: composed.members?.[member.id],
        })
        if (state.status === 'refused')
          throw new Error(`${member.id}: ${state.reason.message}`)
        read[member.id] = state.state
      }
      return hasSettings
        ? {
            members: read,
            settings: structuredClone(composed.settings ?? defaultSettings()),
          }
        : { members: read }
    },
  }
  return {
    id: declaration.id,
    version: declaration.version,
    operations: (declaration.operations ?? []).map((binding) => binding.name),
    ports: structuredClone(declaration.ports),
    dependencies: structuredClone(declaration.dependencies),
    state: { schema: declaration.state.schema, codec },
    initial: (args?: unknown) => {
      const argSettings =
        args && typeof args === 'object' && 'settings' in args
          ? ((args as { settings?: Record<string, unknown> }).settings ?? {})
          : {}
      const baseMembers = Object.fromEntries(
        members.map((member) => [
          member.id,
          member.definition.initial(undefined),
        ]),
      )
      return hasSettings
        ? {
            members: baseMembers,
            settings: { ...defaultSettings(), ...structuredClone(argSettings) },
          }
        : { members: baseMembers }
    },
  }
}
