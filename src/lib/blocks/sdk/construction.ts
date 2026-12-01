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
import { Operations, digestOf } from '@theorem/runtime'
import type {
  ArtifactSourceRef,
  BuildRef,
  Digest,
  IntegerText,
  SubjectRef,
} from '@theorem/runtime'
import { readState, writeState } from './codec'
import type { StoredState } from './codec'
import { checkPreconditions, semanticDescriptor } from './operations'
import type {
  Change,
  Preview,
  Receipt,
  SemanticOperation,
  SemanticOperationDescriptor,
  SemanticCall,
  SemanticRequest,
} from './operations'
import { Refused, reasonOf, refuse } from './refusal'
import type { Reason } from './refusal'
import { EFFECTS, SDK_SCHEMA, objectRef, sameObject } from './types'
import type {
  AnyDefinition,
  ConstructionRevisions,
  DefinitionRef,
  ObjectInstance,
  ObjectRef,
  PhysicalConstraint,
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

/** What a construction is made of. */
export interface ConstructionOptions {
  /** The definitions its objects may have; the versions in use are part of its revision record. */
  definitions: ReadonlyArray<AnyDefinition>
  /** The artifact revision its accepted calls keep their results under. */
  source: ArtifactSourceRef
  build?: BuildRef['id']
  /** Objects read back from the store (`reopenConstruction`); no other path restores a state. */
  restore?: ReadonlyArray<RestoredObject>
}

/** One accepted construction edit, and the states it replaced. */
export interface UndoEntry {
  operation: { name: string; version: string }
  edits: ReadonlyArray<{ object: ObjectRef; before: unknown }>
  /** The construction revision the edit produced. */
  revision: IntegerText
}

/** What an undo restored. */
export interface UndoResult {
  operation: { name: string; version: string }
  /** The revision the restore made: a new one, never a rewind. */
  revision: IntegerText
  restored: ReadonlyArray<{ object: ObjectRef; state: unknown }>
}

/** The most calls kept for deduplication, oldest forgotten first. */
const DEDUPLICATED = 64

export class Construction {
  /** The artifact's own operation registry: the one discovery and dispatch read. */
  readonly operations: Operations
  private readonly definitions = new Map<string, AnyDefinition>()
  private readonly held = new Map<string, ObjectInstance>()
  private readonly retired = new Map<string, ObjectInstance>()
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
  private counts = { construction: 0n, presentation: 0n }

  constructor(options: ConstructionOptions) {
    this.operations = new Operations({
      source: options.source,
      ...(options.build && { build: options.build }),
    })
    for (const definition of options.definitions) {
      if (this.definitions.has(definition.id))
        throw refuse(
          'definition-twice',
          `${definition.id} is declared twice: a construction holds one version of a definition.`,
        )
      this.definitions.set(definition.id, definition)
    }
    for (const restored of options.restore ?? []) this.restore(restored)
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
   * Adds one object. Its identity is given, never derived from a position, a
   * renderer or an engine index; the same identity is what an observation, a
   * question or a connection names afterwards.
   *
   * Building the scene's composition is the author's, not yet an act: it does
   * not raise the construction revision, and it records no undo. Creating,
   * duplicating and deleting objects as semantic operations — with their own
   * effect, undo and persistence — is the next work package's (SPEC 4.4, TR-04).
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
      slot: given.slot ?? `object/${given.id}`,
      revision: '0',
      state: initial,
    }
    this.held.set(instance.id, instance)
    return this.copyOf(instance)
  }

  /**
   * Takes an object out of the scene; its identity is kept as a tombstone, never
   * reused. Like `instantiate`, taking an object out is the author's for now:
   * deleting a subject as a semantic operation is TR-04's next work package.
   */
  retire(id: string): boolean {
    const instance = this.held.get(id)
    if (!instance) return false
    this.held.delete(id)
    this.retired.set(id, instance)
    this.notify()
    return true
  }

  /** What a retired object was, for history that still names it (AC-03). */
  tombstone(id: string): ObjectInstance | undefined {
    const retired = this.retired.get(id)
    return retired && this.copyOf(retired)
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
    if (!checked.ok)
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
    const { descriptor, instance, definition } = checked
    const call: SemanticCall<TArgs> = {
      target: objectRef(instance),
      state: structuredClone(instance.state),
      ...(request.expectedRevision !== undefined && {
        expectedRevision: request.expectedRevision,
      }),
      args: structuredClone(request.args),
    }
    // What the caller asked for, as it asked it: the operation at its version,
    // the target, the revision it expected and the arguments. The policy is
    // that a repeated request is one edit while nothing else has changed the
    // target (a retry, a double click, a request sent again); once something
    // has, the same request is a new edit, because it acts on other state.
    const requestKey = await digestOf({
      operation: { name, version: descriptor.version },
      target: request.target,
      expectedRevision: request.expectedRevision ?? null,
      args: request.args,
    })
    const earlier = this.accepted.get(requestKey)
    if (
      earlier?.object === instance.id &&
      earlier.revision === instance.revision
    )
      return { ...structuredClone(earlier.receipt), deduped: true }
    let output: Change
    try {
      const invocation = await this.operations.invoke<Change>(name, call)
      output = invocation.output
      return this.apply({
        descriptor,
        instance,
        definition,
        request,
        change: output,
        result: invocation.result,
        requestKey,
      })
    } catch (error) {
      return this.receiptOf({
        operation: operationOf(descriptor),
        target: objectRef(instance),
        entry: request.entry,
        revision: instance.revision,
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
    const { instance, definition } = checked
    const call: SemanticCall<TArgs> = {
      target: objectRef(instance),
      state: structuredClone(instance.state),
      ...(request.expectedRevision !== undefined && {
        expectedRevision: request.expectedRevision,
      }),
      args: structuredClone(request.args),
    }
    try {
      const change = await this.operations.evaluate<Change>(name, call)
      if (change.state === undefined)
        return { accepted: true, state: structuredClone(instance.state) }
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

  /**
   * Undoes the last construction edit as a new revision, never as a rewind
   * (SPEC 4.3: undo-edit is not seek-run). An intervention's samples are not
   * here: they were applied to a run, and cancelling or undoing an edit cannot
   * pretend they were not.
   */
  undo(): UndoResult | undefined {
    const entry = this.undoable.pop()
    if (!entry) return undefined
    const restored: Array<{ object: ObjectRef; state: unknown }> = []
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
    this.counts.construction += 1n
    this.notify()
    return {
      operation: entry.operation,
      revision: String(this.counts.construction),
      restored,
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
    if (relationship.kind === 'visual-containment')
      this.containmentGraph.push(relationship)
    else if (relationship.kind === 'physical-constraint')
      this.constraintGraph.push(relationship)
    else this.connectionGraph.push(relationship)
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
        instance: ObjectInstance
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
    if (!instance)
      return {
        ok: false,
        outcome: 'rejected',
        target: request.target,
        revision: '0',
        reason: {
          code: 'unknown-target',
          message: this.retired.has(request.target.id)
            ? `${request.target.id} was taken out of this construction.`
            : `There is no object ${request.target.id}.`,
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
    if (descriptor.target !== instance.definition.id)
      return {
        ...here,
        outcome: 'rejected',
        reason: {
          code: 'wrong-target',
          message: `${name} acts on ${descriptor.target}, not ${instance.definition.id}.`,
        },
      }
    const definition = this.definitions.get(instance.definition.id)!
    if (!definition.operations.includes(name))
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

  /** Applies one accepted change: written by the codec, then kept. The only place a state changes. */
  private apply(given: {
    descriptor: SemanticOperationDescriptor
    instance: ObjectInstance
    definition: AnyDefinition
    request: SemanticRequest<unknown>
    change: Change
    result: Receipt['result']
    requestKey: Digest
  }): Receipt {
    const {
      descriptor,
      instance,
      definition,
      request,
      change,
      result,
      requestKey,
    } = given
    const policy = EFFECTS[descriptor.effect]
    const revision = instance.revision
    if (change.state !== undefined) {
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
          target: objectRef(instance),
          entry: request.entry,
          revision,
          outcome: 'rejected',
          refusal: { code: 'state-invalid', message: reason.message },
        })
      }
      if (read.status === 'refused')
        return this.receiptOf({
          operation: operationOf(descriptor),
          target: objectRef(instance),
          entry: request.entry,
          revision,
          outcome: 'rejected',
          refusal: { code: 'state-invalid', message: read.reason.message },
        })
      if (policy.undo)
        this.undoable.push({
          operation: { name: descriptor.name, version: descriptor.version },
          edits: [{ object: objectRef(instance), before: instance.state }],
          revision: bump(revision),
        })
      instance.state = read.state
      instance.revision = bump(revision)
      if (policy.changes === 'construction') this.counts.construction += 1n
      if (policy.changes === 'view') this.counts.presentation += 1n
    }
    const receipt = this.receiptOf({
      operation: operationOf(descriptor),
      target: objectRef(instance),
      entry: request.entry,
      revision: instance.revision,
      outcome: 'accepted',
      ...(result && { result }),
      output: change,
    })
    this.accepted.set(requestKey, {
      object: instance.id,
      revision: instance.revision,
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
