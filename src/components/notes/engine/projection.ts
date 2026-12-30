// SOURCING: the registry's own declaration of a projection block (a
// `BlockToolDescriptor` whose `class` is `projection` and whose `dataSchema`
// declares one structured reference field), and the native read that resolves
// it (`GET /api/documents/v2/documents/:documentId/blocks/:blockId/projection`,
// `theorem-surface-contracts::projection`). The read is injected: this module
// never opens a transport, so the app mounts the generated SDK method here and a
// component test mounts a stand-in, as `@theorem/document-engine` does for the
// Documents v2 routes.
//
// Why derivation rather than a per-kind switch: a block is a projection because
// its REGISTRY declaration says so (`class.class === 'projection'`) and names a
// reference field, not because its kind is called `transclusion`. A kind the
// roster adds later -- or a tenant-declared extension -- is a projection with no
// code change, and a kind whose name happens to be `transclusion` but whose
// declaration is authored is not one.
//
// The rules this module holds, because each is a way a read can lie:
//
// - **A refusal carries no content.** A state other than `resolved` is rendered
//   as its diagnosis with `blocks` and `markdown` dropped locally, even if an
//   answer put them there: nothing a caller may not read is drawn.
// - **The revision is exact decimal text.** It is kept as the string the route
//   answered, never parsed to a number, because a counter past 2^53 loses digits
//   on the way (SPEC §7.2). It is what a nested read passes back as its source
//   revision.
// - **A pinned source is not re-read at the head.** A nested read inside a
//   resolved projection asks for its block at the revision the projection was
//   read at, so a historical placement cannot quietly show today's block.
// - **Resolving writes nothing.** There is no session here and no operation but
//   the read: an embed shows a target, an authored inline reference is what
//   asserts an edge (decision F).
// - **A cycle is refused before the read.** A chain at the substrate's depth bound
//   answers `recursive` locally, so a client cannot make the server walk it.
import type { BlockDescriptor } from '@/lib/pages/registry/registry'
import type { Theorem } from '@theoremharness/sdk'

/** The schema identifier a projection answer carries. */
export const PROJECTION_WIRE_SCHEMA = 'theorem-document-projection/1'

/**
 * How deep a projection chain may nest.
 *
 * The substrate applies the same bound (`MAX_PROJECTION_DEPTH` in
 * `theorem-doc-store/src/projection.rs`), and the Markdown surface bounds a
 * transclusion chain at three; the client refuses at the bound here so the
 * request is not made at all.
 */
export const MAX_PROJECTION_DEPTH = 3

/**
 * What a projection read says, as this surface renders it.
 *
 * `pending` is the client's own state: the read has not answered yet, or it
 * could not be made (offline). The rest are the route's states, spelled as the
 * wire spells them.
 */
export type ProjectionState =
  'pending' | 'resolved' | 'missing' | 'denied' | 'recursive' | 'unsupported'

/** The reference the source block declared, as the store read it. */
export type ProjectionReference = Theorem.DocumentProjectionReference

/** One block of the target, as the route answers it. */
export type ProjectionBlockView = Theorem.DocumentProjectionBlock

/**
 * One projection read.
 *
 * The generated SDK type is the contract (`theorem().documents.projection`), not
 * a second client: adding a fetch in this module would be a parallel SDK and is
 * deliberately absent. `reason` and `revision` are nullable on that contract
 * because a refusal and a collection have neither; this surface spells both as
 * `undefined` once normalized.
 */
export type ProjectionAnswer = Theorem.DocumentProjection

/** What one projection read asks for. */
export interface ProjectionRequest {
  /** The document holding the projection block. */
  readonly documentId: string
  readonly blockId: string
  /**
   * The revision of the holding document being read, as exact decimal text.
   * Absent reads the head; a historical placement passes its own revision so the
   * source block is read as it stood then.
   */
  readonly revision?: string
  /**
   * The projections already being rendered, outermost first, each
   * `documentId@revision`. The substrate refuses a target already on the chain.
   */
  readonly open?: readonly string[]
}

/** The injected read. One method: resolving a projection is a read, never a write. */
export interface ProjectionHost {
  read: (request: ProjectionRequest) => Promise<ProjectionAnswer>
}

/**
 * A projection host bound to the note whose blocks are being edited.
 *
 * The tool knows the block, not the document; a host made for the editor knows
 * both, and `revision` is read when the block is drawn so a commit or a remote
 * pull moves the source revision the next read names.
 */
export interface NoteProjectionHost extends ProjectionHost {
  /** The document the edited blocks belong to. */
  readonly documentId: string
  /**
   * The accepted revision of that document, as exact decimal text.
   *
   * A function because it moves: a push this device makes, or another
   * client's work it reads, changes the revision the source block is read at.
   */
  readonly revision: () => string | undefined
  /**
   * The accepted revision moved, with no block patch to say so.
   *
   * A projection block that was written locally cannot be read until its own
   * commit is accepted (the route does not know the block before that), and a
   * live source's head can move without this note changing. Both are retried
   * from here. A pinned resolution needs no retry: its answer cannot change
   * because this note's revision did. A stand-in host that only answers may
   * omit this; nothing polls in its place.
   */
  readonly subscribe?: (listener: () => void) => () => void
}

/** One projection, resolved or diagnosed, as the surface draws it. */
export interface ProjectionOutcome {
  readonly state: ProjectionState
  /**
   * The document the projection block is in, once an answer named one.
   *
   * Not the target: that is `reference.id`. A nested read opens the target's
   * document at `revision`, which is the reference's, not this one's.
   */
  readonly documentId?: string
  /** The reference the store read, not the one the client sent. */
  readonly reference?: ProjectionReference
  readonly pinned: boolean
  /** Exact decimal text of the revision the target was read at. */
  readonly revision?: string
  readonly blocks: readonly ProjectionBlockView[]
  readonly markdown: string
  /** Why it did not resolve, for a tooltip or a log. Never another target's text. */
  readonly reason?: string
}

/** What a block's declaration says it projects, or why it cannot be read. */
export type ProjectionDerivation =
  | {
      readonly kind: 'projection'
      /** The declared reference field the source is held in. */
      readonly field: string
      /** The target the field admits, when the declaration spells one. */
      readonly target?: string
      readonly reference: ProjectionReference
    }
  /** A projection kind whose stored source is absent or not a reference. */
  | { readonly kind: 'malformed'; readonly reason: string }
  /** A declared kind that writers author, not a projection. */
  | { readonly kind: 'authored' }
  /** A kind this build's registration does not declare. */
  | { readonly kind: 'unknown' }

/** Canonical decimal text, the only spelling an exact position has. */
const EXACT_POSITION = /^(0|[1-9][0-9]*)$/

/** The reference targets the vocabulary holds, as the registry spells them. */
const REFERENCE_TARGETS: Readonly<Record<string, readonly string[]>> = {
  document: ['document'],
  collection_or_view: ['collection', 'view'],
  // A saved artifact, named by its document id. Its own owner reads it, so the
  // projection route is never asked for it (TR-U06).
  artifact: ['artifact'],
}

/**
 * The reference field a descriptor declares, if any.
 *
 * Read from the declaration rather than by field name: the wire carries
 * `value: { reference: { target } }`, typed by the generated `BlockFieldType`.
 * A kind may declare at most one (the registry owns that rule), so the first is
 * the one the substrate itself reads.
 */
function referenceField(
  descriptor: BlockDescriptor,
): { readonly field: string; readonly target?: string } | undefined {
  for (const field of descriptor.dataSchema.fields) {
    const value = field.value
    if (typeof value === 'string') continue
    if (!('reference' in value)) continue
    return { field: field.name, target: value.reference.target }
  }
  return undefined
}

/** A declaration's class word, without assuming the descriptor's version. */
function classOf(descriptor: BlockDescriptor): string | undefined {
  const value: unknown = descriptor.class
  if (typeof value !== 'object' || value === null) return undefined
  const kind = (value as { class?: unknown }).class
  return typeof kind === 'string' ? kind : undefined
}

/**
 * Whether a declaration says its kind's content lives outside the document.
 *
 * The one rule for both halves of this module: a block is drawn from a resolved
 * source only when its declaration is a projection, whatever it is called.
 */
export function isProjectionKind(
  descriptor: BlockDescriptor | undefined,
): boolean {
  return descriptor !== undefined && classOf(descriptor) === 'projection'
}

/**
 * The block's declaration and stored data as a projection, or why it is not one.
 *
 * The two halves are both the registry's: the class says a projection is what
 * this kind is, and the field says where its source lives. A stored value that
 * is not the reference the field admits is malformed -- a dead embed still draws
 * as a block, but it is not a target whose content may be shown.
 */
export function deriveProjection(
  descriptor: BlockDescriptor | undefined,
  attrs: Readonly<Record<string, unknown>>,
): ProjectionDerivation {
  // A kind this build does not declare: its text is all there is to show.
  if (descriptor === undefined) return { kind: 'unknown' }
  if (!isProjectionKind(descriptor)) return { kind: 'authored' }
  const field = referenceField(descriptor)
  if (field === undefined)
    return {
      kind: 'malformed',
      reason: `a ${descriptor.kind} declares no reference field to project`,
    }
  const source = attrs[field.field]
  if (source === undefined || source === null || source === '')
    return {
      kind: 'malformed',
      reason: `a ${descriptor.kind} holds no \`${field.field}\` to project`,
    }
  const parsed = parseReference(source)
  if ('reason' in parsed) return { kind: 'malformed', reason: parsed.reason }
  const admitted =
    field.target === undefined ? undefined : REFERENCE_TARGETS[field.target]
  if (admitted !== undefined && !admitted.includes(parsed.reference.type))
    return {
      kind: 'malformed',
      reason: `a ${parsed.reference.type} reference does not fit a field of ${
        field.target ?? 'this kind'
      }`,
    }
  return {
    kind: 'projection',
    field: field.field,
    ...(field.target === undefined ? {} : { target: field.target }),
    reference: parsed.reference,
  }
}

/**
 * Read the stored reference: JSON text in the attr map, or the object itself.
 *
 * The block's data carries it as the JSON text `Reference::to_json_text`
 * writes, so the text is the stored contract; accepting an object as well lets a
 * caller pass a value it already decoded without a second spelling of the rule.
 */
function parseReference(
  source: unknown,
): { readonly reference: ProjectionReference } | { readonly reason: string } {
  let value: unknown = source
  if (typeof source === 'string') {
    try {
      value = JSON.parse(source)
    } catch {
      return { reason: 'the stored source is not the JSON a reference is' }
    }
  }
  if (typeof value !== 'object' || value === null)
    return { reason: 'the stored source is not a reference object' }
  const record = value as Record<string, unknown>
  const type = record.type
  if (typeof type !== 'string')
    return {
      reason: `the stored source names no reference type (${String(type)})`,
    }
  if (
    type !== 'document' &&
    type !== 'collection' &&
    type !== 'view' &&
    type !== 'artifact'
  )
    return {
      reason: `the stored source names an unknown reference type (${type})`,
    }
  const id = record.id
  if (typeof id !== 'string' || id.trim() === '')
    return { reason: 'the stored source names no target' }
  const block = record.block
  const heading = record.heading
  if (block !== undefined && typeof block !== 'string')
    return { reason: 'the stored source names a block that is not text' }
  if (heading !== undefined && typeof heading !== 'string')
    return { reason: 'the stored source names a heading that is not text' }
  if (block !== undefined && heading !== undefined)
    return {
      reason: 'the stored source names a heading and a block, not one extent',
    }
  if (type !== 'document' && (block !== undefined || heading !== undefined))
    return { reason: 'only a document reference names a block or heading' }
  const pin = record.pinnedRevision
  if (pin !== undefined) {
    if (type !== 'document')
      return { reason: 'only a document reference carries a pinned revision' }
    if (typeof pin !== 'string' || !EXACT_POSITION.test(pin))
      return {
        reason: `the pinned revision ${JSON.stringify(pin)} is not exact decimal text`,
      }
  }
  return {
    reference: {
      type,
      id,
      ...(typeof block === 'string' ? { block } : {}),
      ...(typeof heading === 'string' ? { heading } : {}),
      ...(typeof pin === 'string' ? { pinnedRevision: pin } : {}),
    },
  }
}

/** A reference's identity, for deciding whether a drawn projection is still current. */
export function referenceKey(reference: ProjectionReference): string {
  return [
    reference.type,
    reference.id,
    reference.block ?? '',
    reference.heading ?? '',
    reference.pinnedRevision ?? '',
  ].join('\u0000')
}

/**
 * Resolve one projection, bounded and diagnosed.
 *
 * The local depth check answers `recursive` without asking the host: the
 * substrate applies the same bound, and a request at it can only walk a chain
 * that is already too deep. Everything else is the host's answer, normalized so
 * a refusal cannot carry content.
 */
export async function readProjection(
  host: ProjectionHost,
  request: ProjectionRequest,
): Promise<ProjectionOutcome> {
  const depth = request.open?.length ?? 0
  if (depth >= MAX_PROJECTION_DEPTH)
    return diagnosed(
      'recursive',
      undefined,
      `a projection nests at most ${MAX_PROJECTION_DEPTH} deep`,
    )
  let answer: ProjectionAnswer
  try {
    answer = await host.read(request)
  } catch (error) {
    // Not an answer: the source is not being shown as missing or refused, it is
    // simply not read yet. The surface says so and a later draw asks again.
    return diagnosed('pending', undefined, reasonOf(error))
  }
  return normalizeAnswer(answer, request)
}

/** The outcome an answer means, with every refusal stripped of content. */
function normalizeAnswer(
  answer: ProjectionAnswer,
  request: ProjectionRequest,
): ProjectionOutcome {
  if (answer.schema !== PROJECTION_WIRE_SCHEMA)
    return diagnosed(
      'unsupported',
      answer,
      `the read answered schema ${JSON.stringify(answer.schema)}, not ${PROJECTION_WIRE_SCHEMA}`,
    )
  if (
    answer.documentId !== request.documentId ||
    answer.blockId !== request.blockId
  )
    return diagnosed(
      'unsupported',
      answer,
      'the read answered about another block',
    )
  const reference = answer.reference
  if (typeof reference.id !== 'string' || reference.id.trim() === '')
    return diagnosed('unsupported', answer, 'the read named no source')
  const revision = answer.revision ?? undefined
  const reason = answer.reason ?? undefined
  switch (answer.state) {
    case 'resolved': {
      if (reference.type === 'document' && revision === undefined)
        return diagnosed(
          'unsupported',
          answer,
          'a resolved document projection must name the revision it was read at',
        )
      if (revision !== undefined && !EXACT_POSITION.test(revision))
        return diagnosed(
          'unsupported',
          answer,
          `the read named revision ${JSON.stringify(revision)}, which is not exact decimal text`,
        )
      return {
        state: 'resolved',
        documentId: answer.documentId,
        reference,
        pinned: answer.pinned,
        ...(revision === undefined ? {} : { revision }),
        // A malformed answer is drawn as the content it actually carries, not
        // trusted to be the arrays the contract names.
        blocks: Array.isArray(answer.blocks) ? answer.blocks : [],
        markdown: typeof answer.markdown === 'string' ? answer.markdown : '',
        ...(reason === undefined ? {} : { reason }),
      }
    }
    case 'missing':
    case 'denied':
    case 'recursive':
    case 'unsupported':
      return diagnosed(answer.state, answer, reason)
    default:
      return diagnosed(
        'unsupported',
        answer,
        `the read answered a state this build does not know (${String(
          (answer as { state: unknown }).state,
        )})`,
      )
  }
}

/** A state with nothing drawn from the target. */
function diagnosed(
  state: Exclude<ProjectionState, 'resolved'>,
  answer: ProjectionAnswer | undefined,
  reason: string | undefined,
): ProjectionOutcome {
  const revision = answer?.revision ?? undefined
  return {
    state,
    ...(answer === undefined
      ? {}
      : { documentId: answer.documentId, reference: answer.reference }),
    pinned: answer?.pinned === true,
    ...(revision === undefined ? {} : { revision }),
    blocks: [],
    markdown: '',
    ...(reason === undefined ? {} : { reason }),
  }
}

/**
 * The request for a projection found inside a resolved one.
 *
 * `parent.revision` is the revision the parent was read at, kept exactly: the
 * nested block is read from THAT revision, so a pinned placement cannot show the
 * target's head, and no head read is made to find it. A collection or saved view
 * has no revision of its own, so a block inside one has no source revision to
 * name; the caller renders a fallback rather than inventing one.
 */
export function nestedProjectionRequest(
  parent: ProjectionOutcome,
  blockId: string,
  open: readonly string[],
): ProjectionRequest | undefined {
  // The answer's `documentId` is the note the projection block is IN; the
  // document being rendered is the reference's target. The nested block belongs
  // to that target, at the revision the target was read at.
  const target = parent.reference
  if (
    parent.state !== 'resolved' ||
    target === undefined ||
    target.type !== 'document' ||
    parent.revision === undefined
  )
    return undefined
  return {
    documentId: target.id,
    blockId,
    revision: parent.revision,
    open: [...open, `${target.id}@${parent.revision}`],
  }
}

/** Resolve a projection found inside a resolved one, at its exact revision. */
export async function readNestedProjection(
  host: ProjectionHost,
  parent: ProjectionOutcome,
  blockId: string,
  open: readonly string[],
): Promise<ProjectionOutcome | undefined> {
  const request = nestedProjectionRequest(parent, blockId, open)
  if (request === undefined) return undefined
  return readProjection(host, request)
}

/**
 * What the surface says about a projection, in one short line and a detail.
 *
 * The short line is the state a person can act on; the detail is the reason the
 * route gave. Neither is content of a target that was not read.
 */
export function projectionDiagnosis(outcome: ProjectionOutcome): {
  readonly label: string
  readonly detail?: string
} {
  switch (outcome.state) {
    case 'resolved':
      return {
        label: outcome.pinned
          ? `Pinned at revision ${outcome.revision ?? 'unknown'}`
          : 'Live',
      }
    case 'pending':
      return {
        label: 'Not read yet',
        ...(outcome.reason === undefined ? {} : { detail: outcome.reason }),
      }
    case 'missing':
      return {
        label: 'The source is not here',
        ...(outcome.reason === undefined ? {} : { detail: outcome.reason }),
      }
    case 'denied':
      return {
        label: 'You cannot read the source',
        ...(outcome.reason === undefined ? {} : { detail: outcome.reason }),
      }
    case 'recursive':
      return {
        label: 'This would show the note itself',
        ...(outcome.reason === undefined ? {} : { detail: outcome.reason }),
      }
    case 'unsupported':
      return {
        label: 'This kind of source cannot be shown yet',
        ...(outcome.reason === undefined ? {} : { detail: outcome.reason }),
      }
  }
}

/** Why a host would not answer, as text a status can carry. */
function reasonOf(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== '')
    return error.message
  return 'the projection could not be read'
}
