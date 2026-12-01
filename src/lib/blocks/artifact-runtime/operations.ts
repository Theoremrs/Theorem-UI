// SOURCING: none: an artifact's authored operations, discoverable with their
// signatures, examples and recovery (the general-creation addendum, "Execution
// and recovery are capabilities"). There is no universal step function: an
// operation may solve a parameter set, run a batch, edit data, render or
// advance a simulation, and says what it can recover by. The host and the
// authoring agent list them and read their source; nothing branches on a name.
import {
  RECONCILIATION_POLICIES,
  bindEdit,
  editReceiptProblem,
  resultRef,
} from './context'
import type {
  EditAndSelectionReceipt,
  EditBinding,
  ReconciliationPolicy,
  ResultRef,
  SelectionRef,
  Versioned,
} from './context'
import { canonicalJson, digestOf } from './digest'
import {
  readReferenceResource,
  resourceIdentity,
  revisionsAgree,
  sameSource,
} from './session'
import type {
  ArtifactSourceRef,
  BuildRef,
  Digest,
  ReferenceLocation,
  ReferenceResource,
  Reproducibility,
} from './types'

/**
 * How an operation's results can be had again. `rerun`: run it again on the
 * same inputs (a reproducible batch or solve). `input-replay`: replay the
 * recorded inputs from a start. `checkpoint-restore`: restore a saved
 * complete state. `reopen`: read the stored result; it cannot be remade.
 * `x-…`: a recovery an adapter defines.
 */
export type Recovery =
  'rerun' | 'input-replay' | 'checkpoint-restore' | 'reopen' | `x-${string}`

/** What an operation says about itself: what the agent and the host discover. */
export interface OperationDescriptor {
  /** Stable within the artifact: `solve`, `book`, `slider.position`. */
  name: string
  /** Changes whenever the operation's meaning changes; results cache by it. */
  version: string
  summary: string
  /** The input and output, as JSON Schema or the authored representation's own description. */
  input: unknown
  output: unknown
  /** What the result means, when it has a named representation. */
  representation?: Versioned
  reproducibility: Reproducibility
  recovery: Array<Recovery>
  /** Worked examples: real inputs, and the output they produce when it is stated. */
  examples?: Array<{ input: unknown; output?: unknown; note?: string }>
  /** Other operations, libraries or data it reads. */
  dependencies?: Array<string>
  /** Where it is written, `solver.ts:12`; the host fills it from the source when it can. */
  source?: { file: string; line: number }
  /**
   * The digest of what the operation's results actually depend on: its own
   * code and the libraries, data and options it reads, as the artifact
   * fingerprints them. Given, results are kept by it instead of by the whole
   * source revision, so a presentation-only revision (a colormap, a layout)
   * reuses them and a change to any of it does not.
   */
  implementation?: Digest
  /**
   * Set when the operation proposes an edit to a native document (IMP-COR-013).
   * Its invocations are bound to the revision they inspected, are never
   * reused (an edit asked for twice is two proposals), and are decided by the
   * document's owner: `settleEdit` joins one to the receipt that says what the
   * owner did. `reconcile` is the only way a stale proposal may still land.
   */
  edit?: { document: ReferenceResource; reconcile?: ReconciliationPolicy }
}

/** An operation: its descriptor and the code that runs it. */
export interface Operation<
  TInput = unknown,
  TOutput = unknown,
> extends OperationDescriptor {
  /** Refuses an input that is not this operation's, before it runs. */
  accepts?: (input: unknown) => input is TInput
  run: (input: TInput) => TOutput | Promise<TOutput>
}

/** One invocation's output, and the result reference it is stored under. */
export interface Invocation<TOutput = unknown> {
  output: TOutput
  result: ResultRef
  /** Whether the output came from an earlier invocation with the same key. */
  reused: boolean
  /** What an edit operation's proposal is bound to: the revision it inspected and its selector. */
  edit?: EditBinding
}

/** What an edit operation's invocation is bound to when it is proposed. */
export interface EditInvocation {
  /** The native revision of the declared document the proposal inspected. */
  expectedRevision?: ReferenceLocation
  /** The native domain selector, in that revision, the edit is about. */
  selection?: SelectionRef
}

const NAME = /^[A-Za-z][\w.-]{0,79}$/

/** What differs between a kept result and an invocation now. */
export type ReuseChange =
  | 'operation'
  | 'version'
  | 'implementation'
  | 'input'
  | 'source'
  | 'build'
  /** The operation edits a document: no earlier proposal stands for a new one. */
  | 'edit'

/** Whether a kept result can stand for an invocation now, and if not, why. */
export type ReuseVerdict =
  { reusable: true } | { reusable: false; changed: Array<ReuseChange> }

/**
 * The operations an artifact defines, and their results by exact key: the
 * operation's name and version, the digest of the input, and either the
 * operation's implementation digest or, when it declares none, the source
 * and build it runs in. Anything else (a colormap, a camera) is not in the
 * key, so changing it reuses the result; changing any of those is a miss.
 */
export class Operations {
  private readonly defined = new Map<string, Operation>()
  private readonly results = new Map<string, Invocation>()

  constructor(
    private readonly runsIn: {
      source: ArtifactSourceRef
      build?: BuildRef['id']
    },
  ) {}

  define<TInput, TOutput>(
    operation: Operation<TInput, TOutput>,
  ): Operation<TInput, TOutput> {
    if (!NAME.test(operation.name))
      throw new Error(`"${operation.name}" is not an operation name`)
    if (this.defined.has(operation.name))
      throw new Error(`${operation.name} is already defined`)
    if (operation.edit) {
      const { document, reconcile } = operation.edit
      if (!readReferenceResource(document))
        throw new Error(`${operation.name} edits something that is not a document`)
      if (reconcile !== undefined && !RECONCILIATION_POLICIES.includes(reconcile))
        throw new Error(`${operation.name} declares a reconciliation that does not exist`)
    }
    this.defined.set(operation.name, operation as Operation)
    return operation
  }

  /** Every operation's descriptor, by name; the code is not included. */
  list(): Array<OperationDescriptor> {
    return [...this.defined.values()]
      .map(describe)
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  describe(name: string): OperationDescriptor | undefined {
    const operation = this.defined.get(name)
    return operation && describe(operation)
  }

  /** The exact key an invocation's result is kept under. */
  async key(name: string, input: unknown): Promise<Digest> {
    const operation = this.defined.get(name)
    if (!operation) throw new Error(`No operation is named ${name}`)
    return this.keyOf(operation, await digestOf(input))
  }

  private keyOf(operation: Operation, input: Digest): Promise<Digest> {
    const operationKey = { name: operation.name, version: operation.version }
    return operation.implementation
      ? digestOf({
          implementation: operation.implementation,
          operation: operationKey,
          input,
        })
      : digestOf({
          source: this.runsIn.source,
          build: this.runsIn.build ?? null,
          operation: operationKey,
          input,
        })
  }

  /**
   * Whether `previous` (a result this or an earlier revision made, perhaps
   * read back from the store) can stand for invoking `name` on `input` now,
   * and if not, what changed. Read from the result's own provenance, so it
   * holds after the App that made it is gone.
   */
  async explain(
    name: string,
    given: unknown,
    givenPrevious: ResultRef,
  ): Promise<ReuseVerdict> {
    const input: unknown = structuredClone(given)
    const previous = structuredClone(givenPrevious)
    const operation = this.defined.get(name)
    if (!operation) throw new Error(`No operation is named ${name}`)
    if (operation.edit) return { reusable: false, changed: ['edit'] }
    const from = previous.provenance
    if (from.kind !== 'computed' || !from.operation)
      return { reusable: false, changed: ['operation'] }
    const changed: Array<ReuseChange> = []
    if (from.operation.name !== name) changed.push('operation')
    if (from.operation.version !== operation.version) changed.push('version')
    if (from.inputs?.input !== (await digestOf(input))) changed.push('input')
    if (operation.implementation) {
      if (from.inputs?.implementation !== operation.implementation)
        changed.push('implementation')
    } else {
      if (!sameSource(from.source, this.runsIn.source)) changed.push('source')
      if ((from.build ?? null) !== (this.runsIn.build ?? null))
        changed.push('build')
    }
    return changed.length === 0
      ? { reusable: true }
      : { reusable: false, changed }
  }

  /**
   * Keeps a stored result for later invocations, once `explain` says it
   * stands for `name` on `input` now and `output` is the content it names.
   * Answers the verdict; nothing is kept unless it is reusable.
   */
  async adopt(
    name: string,
    given: unknown,
    givenOutput: unknown,
    givenPrevious: ResultRef,
  ): Promise<ReuseVerdict> {
    // Owned copies, taken before the first wait, used for every check and kept.
    const input: unknown = structuredClone(given)
    const output: unknown = structuredClone(givenOutput)
    const previous = structuredClone(givenPrevious)
    const verdict = await this.explain(name, input, previous)
    if (!verdict.reusable) return verdict
    if ((await digestOf(output)) !== previous.content)
      throw new Error(
        `The output given is not the content ${previous.id} names`,
      )
    const operation = this.defined.get(name)!
    this.results.set(await this.keyOf(operation, await digestOf(input)), {
      output,
      result: previous,
      reused: false,
    })
    return verdict
  }

  /**
   * Runs an operation, or returns the result already made for the same exact
   * key when the operation is deterministic. The output must be JSON. An
   * operation that edits a document is bound to the revision it inspected
   * and is neither reused nor kept: each call is a new proposal, and what the
   * owner decided about it is the receipt `settleEdit` joins to it.
   */
  async invoke<TOutput = unknown>(
    name: string,
    given: unknown,
    edit: EditInvocation = {},
  ): Promise<Invocation<TOutput>> {
    const operation = this.defined.get(name)
    if (!operation) throw new Error(`No operation is named ${name}`)
    let binding: EditBinding | undefined
    if (operation.edit) {
      if (!edit.expectedRevision)
        throw new Error(
          `${name} edits a document; propose it against the revision it inspected`,
        )
      binding = bindEdit(operation.edit, edit.expectedRevision, edit.selection)
    } else if (edit.expectedRevision || edit.selection) {
      throw new Error(`${name} does not edit a document`)
    }
    // Taken now: a caller changing its object while this waits changes nothing.
    const input: unknown = structuredClone(given)
    if (operation.accepts && !operation.accepts(input))
      throw new Error(`${name} does not accept this input`)
    const inputDigest = await digestOf(input)
    const key = await this.keyOf(operation, inputDigest)
    const kept = binding ? undefined : this.results.get(key)
    if (kept && operation.reproducibility === 'deterministic')
      return { ...(structuredClone(kept) as Invocation<TOutput>), reused: true }
    const output = structuredClone(
      await operation.run(structuredClone(input)),
    ) as TOutput
    const json = canonicalJson(output)
    const result = await resultRef({
      content: await digestOf(output),
      bytes: String(new TextEncoder().encode(json).length),
      mediaType: 'application/json',
      ...(operation.representation && {
        representation: operation.representation,
      }),
      provenance: {
        kind: 'computed',
        source: this.runsIn.source,
        ...(this.runsIn.build && { build: this.runsIn.build }),
        operation: {
          name,
          version: operation.version,
          schema: 'theorem.operation',
        },
        inputs: {
          input: inputDigest,
          ...(operation.implementation && {
            implementation: operation.implementation,
          }),
          // A proposal is a different result against another revision or selector.
          ...(binding && { edit: await digestOf(binding) }),
        },
      },
      reproducibility: operation.reproducibility,
    })
    const invocation: Invocation<TOutput> = {
      output,
      result,
      reused: false,
      ...(binding && { edit: binding }),
    }
    // The kept copy is private: what a caller does to its copy is not reused.
    if (!binding) this.results.set(key, structuredClone(invocation))
    return invocation
  }
}

/**
 * What an edit invocation became once its owner decided. `committed`: the
 * owner wrote it, and the output is what the document now holds. Otherwise
 * the output is only what was proposed: it is kept to be shown or revised,
 * and nothing may treat it as the document's content.
 */
export type Settled<TOutput = unknown> =
  | {
      committed: true
      output: TOutput
      result: ResultRef
      receipt: EditAndSelectionReceipt
    }
  | {
      committed: false
      proposed: Invocation<TOutput>
      receipt: EditAndSelectionReceipt
    }

/**
 * Joins an edit invocation to the receipt of the owner's decision about it.
 * Refuses a receipt that is not about this proposal (another document or
 * another expected revision), one that contradicts itself, and one that says
 * the owner reconciled a stale proposal the operation never declared it
 * could: the owner may refuse or apply, never quietly widen what was agreed.
 */
export function settleEdit<TOutput>(
  invocation: Invocation<TOutput>,
  receipt: EditAndSelectionReceipt,
): Settled<TOutput> {
  const bound = invocation.edit
  if (!bound) throw new Error('This invocation proposed no edit, so no receipt settles it')
  const { schema: _schema, id: _id, ...parts } = receipt
  const problem = editReceiptProblem(parts)
  if (problem) throw new Error(`The receipt is refused: ${problem}`)
  if (resourceIdentity(receipt.document) !== resourceIdentity(bound.document))
    throw new Error('The receipt is for another document than the proposal')
  if (
    receipt.expectedRevision.revision === undefined ||
    bound.expectedRevision.revision === undefined ||
    !revisionsAgree(receipt.expectedRevision.revision, bound.expectedRevision.revision)
  )
    throw new Error('The receipt is for another revision than the proposal inspected')
  const { disposition } = receipt
  if (disposition.kind === 'reconciled' && bound.reconcile !== disposition.policy)
    throw new Error(
      `The owner reconciled by ${disposition.policy}; the operation declared ${bound.reconcile}`,
    )
  if (disposition.kind === 'applied' || disposition.kind === 'reconciled')
    return {
      committed: true,
      output: invocation.output,
      result: invocation.result,
      receipt,
    }
  return { committed: false, proposed: invocation, receipt }
}

function describe(operation: Operation): OperationDescriptor {
  const { run: _run, accepts: _accepts, ...descriptor } = operation
  return structuredClone(descriptor)
}
