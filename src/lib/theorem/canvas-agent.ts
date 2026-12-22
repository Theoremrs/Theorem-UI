// SOURCING: @theoremharness/sdk chat client (threads.create, messages.send with spaceContext, runs.cancel) and the runtime's tailRun; a record goes as the CRM's record reference (crm/reference), the one its Ask Theorem button sends
//
// Each canvas request is its own conversation in the project, so the chat
// thread's adapter options stay untouched. Canonical document references pin
// the saved sources for the front and workers; Space references retain placement.
import type { TheoremContextReference } from '@theoremharness/sdk'
import type { ComposerReference } from '@/components/chat/composer-references'
import { recordReference } from '@/components/crm/reference'
import type { RecordReference } from '@/components/crm/reference'
import { mutate, theorem } from './client'
import type { Theorem } from './client'
import type { ObjectEntry } from '@/lib/objects/library'
import { isDetachedAbort, tailRun } from './runtime'

export type CanvasSource = {
  documentId: string
  title: string
  /** The note's Markdown when the request is about the whole note. */
  markdown: string
  savedMarkdown: string
  revision: Theorem.DocumentRevision
  /** Placement on the saved Space; unplaced notes still carry document context. */
  placementId?: string
  /** A text selection inside the note. */
  selection?: { quote: string; range?: { start: number; end: number } }
}

/**
 * A saved record as context: its class by the register's singular name (the
 * reference's `objectType`) and id, and what was seen of it (its revision
 * when the surface holds one, else the values shown), which the composer
 * checks again before it sends.
 */
/** A record as Theorem context: its class and id, with the values it was seen with. */
export const recordSourceOf = (entry: ObjectEntry): RecordSource[] =>
  entry.record
    ? [
        {
          objectTypeId: entry.cls.type.object_type_id,
          objectType: entry.cls.type.name_singular,
          objectId: entry.record.id,
          title: entry.title,
          observed: entry.record.values,
        },
      ]
    : []

export type RecordSource = {
  objectTypeId: string
  objectType: string
  objectId: string
  title: string
  version?: number
  observed?: Record<string, unknown>
}

export type CanvasAction = { id: string; label: string; prompt: string }

export const CANVAS_ACTIONS: readonly CanvasAction[] = [
  { id: 'summarize', label: 'Summarize', prompt: 'Summarize this.' },
  { id: 'explain', label: 'Explain', prompt: 'Explain this clearly.' },
  {
    id: 'connections',
    label: 'Find connections',
    prompt: 'Find the connections, tensions and shared ideas across this.',
  },
  {
    id: 'critique',
    label: 'Critique',
    prompt:
      'Critique this: weak claims, gaps, and what would make it stronger.',
  },
  {
    id: 'evidence',
    label: 'Find evidence',
    prompt:
      'Find the evidence behind this: what supports it, what contradicts it, and where each comes from.',
  },
  {
    id: 'improve',
    label: 'Suggest improvements',
    prompt:
      'Suggest improvements to this. Where a change to a saved record would help, propose it for my approval instead of making it.',
  },
  {
    id: 'continue',
    label: 'Continue writing',
    prompt: 'Continue writing from where this leaves off, in the same voice.',
  },
]

/** Server limits on one request's references. */
const MAX_SELECTED = 64
const MAX_LOCATORS = 256

function contextReferencesFor(
  sources: readonly CanvasSource[],
  records: readonly RecordSource[],
): Array<TheoremContextReference | RecordReference> {
  const documents = sources.map((source): TheoremContextReference => {
    if (source.markdown !== source.savedMarkdown)
      throw new Error(
        'The selected note has unsaved changes. Save or refresh the note, then select it again.',
      )
    return {
      location: {
        resource: { kind: 'graph-object', objectId: source.documentId },
        revision: String(source.revision.position),
      },
      label: source.title,
      excerpt: source.selection?.quote,
    }
  })
  return [
    ...documents,
    ...records.map((r) => recordReference(r.objectType, r.objectId, r.title)),
  ]
}

/** The chat spaceContext for the sources that are placed on the saved Space. */
export function spaceContextFor(
  spaceId: string,
  sources: readonly CanvasSource[],
) {
  const placed = sources.filter((s) => s.placementId)
  if (!placed.length) return undefined
  const selected = [
    ...new Map(
      placed.map((s) => [s.documentId, { kind: 'document', id: s.documentId }]),
    ).values(),
  ].slice(0, MAX_SELECTED)
  const locators = placed
    .filter((s) => s.selection?.range)
    .slice(0, MAX_LOCATORS)
    .map((s) => ({
      object: { kind: 'document', id: s.documentId },
      revision: String(s.revision.position),
      placement: s.placementId,
      at: {
        text_range: {
          start: s.selection!.range!.start,
          end: s.selection!.range!.end,
          quote: s.selection!.quote.slice(0, 4096),
        },
      },
    }))
  return {
    space: spaceId,
    selected,
    ...(locators.length ? { locators } : {}),
  }
}

/** Text parts of a streamed assistant message. */
function textOf(content: readonly { type: string; text?: string }[]) {
  return content
    .filter((part) => part.type === 'text' && part.text)
    .map((part) => part.text)
    .join('\n\n')
}

export type CanvasRunUpdate = {
  threadId: string
  runId: string
  text: string
  /** The message's parts as streamed, for the data parts a surface draws (a proposed record change). */
  parts: readonly { type: string; name?: string; data?: unknown }[]
  done: boolean
  failed: boolean
}

const AND = new Intl.ListFormat('en', { type: 'conjunction' })

/**
 * What "this" is, in words the message carries: the references give the model
 * the things themselves, and a prompt that says only "this" leaves it reading
 * the conversation for a subject.
 */
export function subjectOf(
  sources: readonly CanvasSource[],
  records: readonly RecordSource[],
  references: readonly ComposerReference[] = [],
) {
  const names = [
    ...sources.map((s) =>
      s.selection
        ? `a passage of the note “${s.title}”`
        : `the note “${s.title}”`,
    ),
    ...records.map((r) => `the ${r.objectType.toLowerCase()} “${r.title}”`),
    ...references.map((ref) =>
      ref.label ? `the code selection “${ref.label}”` : 'the selected code',
    ),
  ]
  return names.length ? `This is ${AND.format(names)}.` : undefined
}

/** Start a conversation for one canvas request and stream its answer. */
export async function* askOnCanvas({
  projectId,
  spaceId,
  prompt,
  sources,
  records = [],
  references = [],
  signal,
}: {
  projectId: string
  spaceId: string
  prompt: string
  sources: readonly CanvasSource[]
  records?: readonly RecordSource[]
  references?: readonly ComposerReference[]
  signal: AbortSignal
}): AsyncGenerator<CanvasRunUpdate, void> {
  const contextReferences = [
    ...contextReferencesFor(sources, records),
    ...references,
  ]
  const first = sources[0]?.title ?? records[0]?.title ?? references[0]?.label
  const title = first
    ? `${prompt.split('\n')[0]!.slice(0, 40)}: ${first}`
    : prompt.split('\n')[0]!.slice(0, 60)
  const { record: thread } = await mutate((headers) =>
    theorem().chat.threads.create({ projectId, title, ...headers }),
  )
  const spaceContext = spaceContextFor(spaceId, sources)
  const subject = subjectOf(sources, records, references)
  const turn = await mutate((headers) =>
    theorem().chat.messages.send({
      ...headers,
      'If-Match': String(thread.revision),
      threadId: thread.threadId,
      branchId: thread.selectedBranchId,
      text: subject ? `${prompt}\n\n${subject}` : prompt,
      ...(contextReferences.length
        ? {
            contextReferences:
              contextReferences as Theorem.ChatContextReference[],
          }
        : {}),
      ...(spaceContext ? { spaceContext } : {}),
    }),
  )
  const { runId } = turn.run
  let settled = false
  let parts: CanvasRunUpdate['parts'] = []
  try {
    for await (const step of tailRun(runId, signal)) {
      // A step without content leaves the parts as they were.
      parts = (step.content as CanvasRunUpdate['parts'] | undefined) ?? parts
      const text = textOf(parts)
      settled = step.status !== undefined
      yield {
        threadId: thread.threadId,
        runId,
        text,
        parts,
        done: settled,
        failed: step.status?.type === 'incomplete',
      }
    }
  } finally {
    if (!settled && signal.aborted && !isDetachedAbort(signal))
      await mutate((headers) =>
        theorem().chat.runs.cancel({
          runId,
          ...headers,
          reason: 'Stopped from the Theorem UI canvas',
        }),
      ).catch(() => undefined)
  }
}
