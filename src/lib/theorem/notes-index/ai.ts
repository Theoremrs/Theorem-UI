// SOURCING: theoremJson (the SDK passthrough, for the document, revision and backlink reads whose contract fields the vendored SDK predates), the history lib's listRevisions (the one revisions read), crm/api readRecordChanges (a record's saved changes with who made each, as the record page reads them), @tanstack/react-query. Contract: "Block reads and block-scoped writes", "Schema register additions" and "Conversations in backlinks" in docs/plans/notes-port/contracts.md. Nothing here reads or filters what the agent wrote: spans say which blocks it touched and who, and the person's Undo is their own write.
import { useQuery } from '@tanstack/react-query'
import { readRecordChanges } from '@/components/crm/api'
import type { FieldSpec } from '@/components/records/contract'
import { listRevisions } from './history'
import { theoremJson } from '../passthrough'

const DOCS = '/api/documents/v2'
const FILES = '/api/files/v1'
const DOCUMENT_SCHEMA = 'theorem-document/2'
const FILES_SCHEMA = 'theorem-files/1'
const enc = encodeURIComponent

type Raw = Record<string, unknown>
const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
const pick = (raw: Raw, snake: string, camel: string) =>
  raw[snake] ?? raw[camel]

// Agent edits (NP-AI-01)

/** One run of a block's text and who wrote it, as `DocumentSnapshot.provenance` reports. */
export type ProvenanceSpan = {
  blockId: string
  start: number
  end: number
  actorId: string
  provenanceKind?: string
}

export type DocumentBlockRead = { blockId: string; markdown: string }

export type BlockRead = {
  revision: number | undefined
  /** The document's top-level blocks, in order. */
  blocks: DocumentBlockRead[]
  provenance: ProvenanceSpan[]
}

/** The actor of an agent's write: `agent:...`, or a span the server marks as the agent's. */
export const isAgentActor = (actorId: string, provenanceKind?: string) =>
  /^agent([:_-]|$)/iu.test(actorId) || provenanceKind === 'agent'

export function decodeBlockRead(body: unknown): BlockRead {
  const raw = isRaw(body) ? body : {}
  const summary = isRaw(raw.summary) ? raw.summary : {}
  const position = isRaw(summary.revision)
    ? summary.revision.position
    : (summary.revision ?? raw.revision)
  const blocks = Array.isArray(raw.blocks) ? raw.blocks : []
  const spans = Array.isArray(raw.provenance) ? raw.provenance : []
  return {
    revision: typeof position === 'number' ? position : undefined,
    blocks: blocks.flatMap((block): DocumentBlockRead[] => {
      if (!isRaw(block)) return []
      const blockId = text(pick(block, 'block_id', 'blockId'))
      if (!blockId) return []
      return [{ blockId, markdown: text(block.markdown ?? block.text) ?? '' }]
    }),
    provenance: spans.flatMap((span): ProvenanceSpan[] => {
      if (!isRaw(span)) return []
      const blockId = text(pick(span, 'block_id', 'blockId'))
      const actorId = text(pick(span, 'actor_id', 'actorId'))
      if (!blockId || !actorId) return []
      return [
        {
          blockId,
          start: Number(span.start) || 0,
          end: Number(span.end) || 0,
          actorId,
          provenanceKind: text(pick(span, 'provenance_kind', 'provenanceKind')),
        },
      ]
    }),
  }
}

const readDocument = async (documentId: string) =>
  decodeBlockRead(
    await theoremJson<unknown>(
      `${DOCS}/documents/${enc(documentId)}?schema=${enc(DOCUMENT_SCHEMA)}`,
    ),
  )

const readRevisionBlocks = async (documentId: string, revision: number) =>
  decodeBlockRead(
    await theoremJson<unknown>(
      `${DOCS}/documents/${enc(documentId)}/revisions/${revision}?schema=${enc(DOCUMENT_SCHEMA)}`,
    ),
  )

/** A block the agent wrote or changed, with what it was before. */
export type AgentBlockEdit = {
  blockId: string
  actorId: string
  /** The block now. */
  after: string
  /** The block before the agent's revision; null where the agent added it. */
  before: string | null
}

/** The blocks of `read` that the agent's spans touch, one edit per block. */
export function agentBlocksOf(read: BlockRead) {
  const byBlock = new Map<string, ProvenanceSpan>()
  for (const span of read.provenance)
    if (
      isAgentActor(span.actorId, span.provenanceKind) &&
      !byBlock.has(span.blockId)
    )
      byBlock.set(span.blockId, span)
  return read.blocks.flatMap((block): Array<[DocumentBlockRead, string]> => {
    const span = byBlock.get(block.blockId)
    return span ? [[block, span.actorId]] : []
  })
}

/**
 * What the agent changed in a note: the blocks its spans mark, each with the
 * text it replaced, read from the revision before the agent's newest.
 */
export async function fetchAgentEdits(documentId: string) {
  const [now, revisions] = await Promise.all([
    readDocument(documentId),
    listRevisions(documentId),
  ])
  const marked = agentBlocksOf(now)
  const ordered = [...revisions].sort((a, b) => b.revision - a.revision)
  const newest = ordered.findIndex((entry) => entry.author.kind === 'agent')
  const previous = newest < 0 ? undefined : ordered[newest + 1]
  const before = previous
    ? new Map(
        (await readRevisionBlocks(documentId, previous.revision)).blocks.map(
          (block) => [block.blockId, block.markdown] as const,
        ),
      )
    : new Map<string, string>()
  return {
    order: now.blocks.map((block) => block.blockId),
    edits: marked.map(([block, actorId]): AgentBlockEdit => ({
      blockId: block.blockId,
      actorId,
      after: block.markdown,
      before: before.get(block.blockId) ?? null,
    })),
  }
}

export const agentEditsKey = (documentId: string) =>
  ['theorem', 'note', documentId, 'agent-edits'] as const

export const useAgentEdits = (documentId: string) =>
  useQuery({
    queryKey: agentEditsKey(documentId),
    queryFn: () => fetchAgentEdits(documentId),
    staleTime: 10_000,
    retry: false,
  })

// Conversations in backlinks (NP-AI-04)

/** A chat thread that read or wrote this note. */
export type ConversationBacklink = {
  threadId: string
  title: string
  at: string | undefined
}

export function decodeConversation(
  raw: unknown,
): ConversationBacklink | undefined {
  if (!isRaw(raw) || raw.kind !== 'conversation') return undefined
  const threadId = text(pick(raw, 'thread_id', 'threadId'))
  if (!threadId) return undefined
  return {
    threadId,
    title: text(raw.title) ?? 'Conversation',
    at: text(raw.at),
  }
}

/**
 * The conversations in a note's backlinks. The contract returns them beside
 * the note links, as `kind: "conversation"` rows; a list of their own under
 * `conversations` is read as well.
 */
export async function fetchConversations(path: string) {
  const body = await theoremJson<Raw>(
    `${FILES}/backlinks?${new URLSearchParams({ schema: FILES_SCHEMA, path })}`,
  )
  const rows = [body.backlinks, body.links, body.conversations].flatMap(
    (list) => (Array.isArray(list) ? list : []),
  )
  const seen = new Set<string>()
  return rows.flatMap((raw): ConversationBacklink[] => {
    const row = decodeConversation(
      isRaw(raw) && raw.kind === undefined
        ? { ...raw, kind: 'conversation' }
        : raw,
    )
    if (!row || seen.has(row.threadId)) return []
    seen.add(row.threadId)
    return [row]
  })
}

export const useConversations = (path: string | undefined) =>
  useQuery({
    queryKey: ['theorem', 'notes-index', 'conversations', path] as const,
    enabled: !!path,
    queryFn: () => fetchConversations(path!),
    staleTime: 30_000,
    retry: false,
  })

// Fields the agent fills (NP-AI-03)

export type AgentFills = { instructions: string }

/** A declared field with the contract's `agent_fills` setting. */
export type AgentFillsField = FieldSpec & { agent_fills?: AgentFills }

export const agentFillsOf = (field: FieldSpec): AgentFills | undefined => {
  const setting = (field as AgentFillsField).agent_fills
  return setting && typeof setting.instructions === 'string'
    ? setting
    : undefined
}

/** `field` with the setting on, or off when `fills` is undefined. */
export function withAgentFills(
  field: FieldSpec,
  fills: AgentFills | undefined,
): AgentFillsField {
  const { agent_fills: _previous, ...rest } = field as AgentFillsField
  return fills ? { ...rest, agent_fills: fills } : rest
}

/** Who set a field's value last, from the record's saved changes. */
export type FilledBy = { actor: string; agent: boolean; atMs: number }

export async function fetchFilledBy(
  recordId: string,
  fieldKey: string,
): Promise<FilledBy | undefined> {
  const changes = await readRecordChanges(recordId)
  const change = changes.find((c) => fieldKey in c.changed)
  if (!change?.actor) return undefined
  return {
    actor: change.actor,
    agent: isAgentActor(change.actor),
    atMs: change.atMs,
  }
}

export const useFilledBy = (recordId: string, fieldKey: string, on: boolean) =>
  useQuery({
    queryKey: ['theorem', 'record', recordId, 'filled-by', fieldKey] as const,
    enabled: on,
    queryFn: () => fetchFilledBy(recordId, fieldKey),
    staleTime: 30_000,
    retry: false,
  })
