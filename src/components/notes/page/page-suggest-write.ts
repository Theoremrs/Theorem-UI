// SOURCING: @theorem/automerge-editorjs (`blockView`, the session's text, mark and block writes),
// lib/theorem/embeds (`EMBED_LANGUAGE`), ./page-link-api (the link addresses and the note lookup) and
// ./page-suggest-items (`PageSuggestion`).
//
// A suggestion anchors the typed text before looking up its target, then writes through the page owner.
import { blockView } from '@theorem/automerge-editorjs'
import type { BlockView, CursorAnchor, PageCapabilities, PageSession } from '@theorem/automerge-editorjs'
import type { QueryClient } from '@tanstack/react-query'
import type { ExecuteResult } from 'editorjs-cn/controller'
import type { InsertTriggerRange } from 'editorjs-cn/react'
import { parseWikiTarget } from '#/server/desktop/workspace/markdown'
import type { ObjectClass } from '@/lib/objects/classes'
import { noteLink, parseLinkAlias, tagLink } from '@/lib/pages/inline-syntax'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import { takeOut } from './page-paste-write'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import {
  classLinkView,
  linkBlockRef,
  lookUp,
  noteHrefForDocument,
  noteHrefForRecord,
} from './page-link-api'
import type { LinkApi, LinkView } from './page-link-api'
import type { PageSuggestion } from './page-suggest-items'

/**
 * Verify the typed token at its canonical UTF-16 caret position. A matching token elsewhere in the block
 * may belong to a different reference.
 */
export function findTypedSpan(
  blockText: string,
  range: InsertTriggerRange,
  trigger: string,
  caret: number,
  closeSequence?: string,
): { from: number; to: number } | null {
  const isEmbed =
    trigger === '[[' &&
    range.triggerStart > 0 &&
    range.before[range.triggerStart - 1] === '!'
  const token = range.before.slice(range.triggerStart - Number(isEmbed)).replaceAll('\u00a0', ' ')
  const from = caret - token.length
  if (token.length === 0 || from < 0 || blockText.slice(from, caret) !== token) return null
  const closes =
    closeSequence !== undefined &&
    !token.endsWith(closeSequence) &&
    blockText.startsWith(closeSequence, caret)
  return { from, to: closes ? caret + closeSequence.length : caret }
}

function blockAllowsReferenceMark(
  capabilities: PageCapabilities | undefined,
  kind: string,
): boolean {
  if (capabilities === undefined) return true
  return (
    capabilities.kinds
      .get(kind)
      ?.marks.some((mark) => mark.key === 'reference') ?? false
  )
}

function recordReferenceTarget(
  objectRef: string | undefined,
): Record<string, unknown> | undefined {
  if (!objectRef) return undefined
  const colon = objectRef.indexOf(':')
  if (colon > 0 && colon < objectRef.length - 1) {
    return {
      type: 'record',
      id: objectRef.slice(colon + 1),
      class: objectRef.slice(0, colon),
    }
  }
  return { type: 'record', id: objectRef }
}

function documentReferenceTarget(
  docId: string,
  fragment?: string,
): Record<string, unknown> {
  const cleaned = fragment?.replace(/^#/, '')
  if (cleaned?.startsWith('^') && cleaned.length > 1) {
    return { type: 'document', id: docId, block: cleaned.slice(1) }
  }
  if (cleaned && cleaned.length > 0) {
    return { type: 'document', id: docId, heading: cleaned }
  }
  return { type: 'document', id: docId }
}

/** The typed trigger and query to replace, and the block it is in. */
export interface TypedQuery {
  readonly blockId: string
  readonly range: InsertTriggerRange
  readonly caret: number
  readonly trigger: string
  readonly closeSequence?: string
}

/** What a pick writes: an inline link over the display text, or a block that embeds the target. */
export type WritePlan =
  | {
      readonly type: 'link'
      readonly display: string
      readonly href: string
      readonly reference?: Record<string, unknown>
    }
  | { readonly type: 'embed'; readonly json: string }

type Edit = (
  label: string,
  run: (session: PageSession) => void,
) => ExecuteResult

interface AnchoredQuery {
  readonly blockId: string
  readonly kind: string
  readonly first: CursorAnchor
  readonly last: CursorAnchor
  readonly text: string
}

const staleQuery = {
  status: 'conflict',
  reason: 'stale-target',
  message: 'The typed reference changed. Pick the suggestion again.',
} as const

function spanOf(text: string, at: TypedQuery) {
  return findTypedSpan(text, at.range, at.trigger, at.caret, at.closeSequence)
}

function resolveQuery(
  session: PageSession,
  current: BlockView,
  target: AnchoredQuery,
  live: TypedQuery | null,
): { from: number; to: number } | null {
  if (current.kind !== target.kind) return null
  const first = session.resolveCursor(target.first)
  const last = session.resolveCursor(target.last)
  if (first === null || last === null) return null
  const from = first.index - 1 // Every supported trigger starts with one ASCII character.
  const to = last.index
  // A deleted Automerge character can resolve to a neighbour. Verify the surviving endpoints and text.
  if (
    from < 0 ||
    current.text.slice(from, to) !== target.text ||
    session.captureCursor(current.id, first.index).cursor !== target.first.cursor ||
    session.captureCursor(current.id, to).cursor !== target.last.cursor
  ) return null
  const continuation = live?.blockId === current.id ? spanOf(current.text, live) : null
  return { from, to: continuation?.from === from ? Math.max(to, continuation.to) : to }
}

function writeLink(
  session: PageSession,
  capabilities: PageCapabilities | undefined,
  current: BlockView,
  { from, to }: { from: number; to: number },
  plan: Extract<WritePlan, { type: 'link' }>,
): void {
  const blockId = current.id
  session.deleteText(blockId, from, to - from)
  if (plan.display.length === 0) return
  const end = from + plan.display.length
  session.insertText(blockId, from, plan.display)
  session.setMark(blockId, from, end, 'link', plan.href, 'none')
  if (plan.reference !== undefined && blockAllowsReferenceMark(capabilities, current.kind)) {
    session.setMark(blockId, from, end, 'reference', JSON.stringify(plan.reference), 'none')
  }
}

function writeEmbed(
  session: PageSession,
  current: BlockView,
  { from, to }: { from: number; to: number },
  plan: Extract<WritePlan, { type: 'embed' }>,
): void {
  const blockId = current.id
  const empty = `${current.text.slice(0, from)}${current.text.slice(to)}`.trim() === ''
  if (!empty) session.deleteText(blockId, from, to - from)
  const embedId = newBlockId()
  session.createBlock(
    embedId,
    { kind: 'code', text: plan.json, attrs: { language: EMBED_LANGUAGE } },
    current.parent,
    { at: 'after', block: blockId },
  )
  // Replace a line that held only the typed query with the embed.
  if (empty) takeOut(session, [blockId], embedId, [embedId])
}

/** Capture before awaiting lookup. Only the original, still-present query can be replaced. */
export async function commitSuggestion(
  edit: Edit,
  capabilities: PageCapabilities | undefined,
  at: TypedQuery,
  prepare: () => Promise<WritePlan>,
  isMounted: () => boolean,
  readLive: () => TypedQuery | null,
): Promise<ExecuteResult> {
  const { blockId } = at
  let target: AnchoredQuery | undefined
  const captured = edit('capture typed reference', (session) => {
    if (session.doc.blocks[blockId] === undefined) return
    const { kind, text, trashed } = blockView(session.doc, blockId)
    const span = trashed ? null : spanOf(text, at)
    if (span === null) return
    target = {
      blockId,
      kind,
      first: session.captureCursor(blockId, span.from + 1),
      last: session.captureCursor(blockId, span.to),
      text: text.slice(span.from, span.to),
    }
  })
  if (captured.status !== 'accepted') return captured
  const anchored = target
  if (anchored === undefined) return staleQuery

  const plan = await prepare()
  if (!isMounted()) return staleQuery
  const live = readLive()
  const write = { applied: false }
  const result = edit(plan.type === 'link' ? 'insert link' : 'insert note embed', (session) => {
    if (session.doc.blocks[anchored.blockId] === undefined) return
    const current = blockView(session.doc, anchored.blockId)
    const span = resolveQuery(session, current, anchored, live)
    if (span === null) return
    if (plan.type === 'link') writeLink(session, capabilities, current, span, plan)
    else writeEmbed(session, current, span, plan)
    write.applied = true
  })
  return result.status === 'accepted' && !write.applied ? staleQuery : result
}

export interface PlanContext {
  readonly api: LinkApi
  readonly queryClient: QueryClient
  readonly classes: readonly ObjectClass[]
  /** The note the link is written in. */
  readonly source: string
  readonly trigger: string
  readonly typedQuery: string
}

const link = (
  display: string,
  href: string,
  reference?: Record<string, unknown>,
): WritePlan => ({
  type: 'link',
  display,
  href,
  ...(reference ? { reference } : {}),
})

const fromLink = ({ display, href }: { display: string; href: string }): WritePlan =>
  link(display, href)

/** A note no lookup found yet: the same link a pasted `[[Note]]` is, followed to find or make the note. */
const unresolved = (display: string, target: string): WritePlan =>
  fromLink(noteLink(target, display))

async function documentIdOfItem(
  item: PageSuggestion,
  api: LinkApi,
): Promise<string | undefined> {
  if (item.documentId) return item.documentId
  if (!item.entryRef?.path) return undefined
  return api.documentIdOf({
    path: item.entryRef.path,
    entryId: item.entryRef.entryId,
  })
}

/** A heading or block of a note: the block gets a stable reference first; `![[` embeds it. */
async function planFragment(
  item: PageSuggestion,
  ctx: PlanContext,
  isEmbed: boolean,
  explicitAlias: string | null,
): Promise<WritePlan> {
  const docId = await documentIdOfItem(item, ctx.api)
  let fragment = item.fragment
  if (docId && item.blockMatch) {
    try {
      fragment = `^${await ctx.api.referenceBlock(docId, item.blockMatch)}`
    } catch {
      // Keep the block id the entry already carries.
    }
  }
  if (isEmbed && docId) {
    const parsed = parseWikiTarget(item.value)
    const block = !item.headingBlockId && fragment?.startsWith('^') ? fragment.slice(1) : undefined
    const target = {
      documentId: docId,
      title: parsed.target || item.detail || 'Note',
      ...(fragment && block === undefined ? { heading: fragment } : {}),
      ...(block === undefined ? {} : { block }),
    }
    const ref = linkBlockRef(target, 'embed')
    if (item.headingBlockId) ref.settings = { ...ref.settings, headingBlockId: item.headingBlockId }
    return { type: 'embed', json: JSON.stringify(ref) }
  }
  const display =
    explicitAlias ??
    item.alias ??
    (ctx.trigger === '((' ? item.label : item.value)
  const anchor = item.headingBlockId ? `^${item.headingBlockId}` : fragment
  const unresolvedTarget = item.headingBlockId
    ? `${parseWikiTarget(item.value).target}#${anchor}`
    : item.value
  return docId
    ? link(
        display,
        noteHrefForDocument(docId, anchor),
        documentReferenceTarget(docId, anchor),
      )
    : unresolved(display, unresolvedTarget)
}

/**
 * The view a link to a note starts in. A note already held says its own class; one that is not is not
 * fetched just to learn it, so it starts as the default class says.
 */
function preferredView(
  ctx: PlanContext,
  docId: string,
  isEmbed: boolean,
): LinkView {
  if (isEmbed) return 'embed'
  const held = ctx.queryClient.getQueryData<Note>(noteKey(docId))
  return classLinkView(ctx.classes, held?.markdown) ?? 'inline'
}

/** A note or a date: resolved to a document when it can be, embedded when `![[` or its class says so. */
async function planNote(
  item: PageSuggestion,
  ctx: PlanContext,
  isEmbed: boolean,
  explicitAlias: string | null,
): Promise<WritePlan> {
  const docId =
    (await documentIdOfItem(item, ctx.api)) ??
    (await lookUp(ctx.api, ctx.source, item.value))?.documentId
  if (docId && (isEmbed || ctx.trigger === '[[')) {
    const view = preferredView(ctx, docId, isEmbed)
    if (view !== 'inline') {
      const ref = linkBlockRef({ documentId: docId, title: item.value }, view)
      return { type: 'embed', json: JSON.stringify(ref) }
    }
  }
  const display = explicitAlias ?? item.alias ?? item.value
  return docId
    ? link(display, noteHrefForDocument(docId), documentReferenceTarget(docId))
    : unresolved(display, item.value)
}

/** The lookups a pick needs (a document id, a block reference, a new object) and what to write for it. */
export async function planSelection(
  item: PageSuggestion,
  ctx: PlanContext,
  isEmbed: boolean,
): Promise<WritePlan> {
  const explicitAlias =
    ctx.trigger === '[[' ? parseLinkAlias(ctx.typedQuery).alias : null
  switch (item.kind) {
    case 'tag':
      return fromLink(tagLink(item.value))
    case 'create-object':
      if (item.createType !== undefined)
        await ctx.api.createObject(item.createType, item.value)
      return fromLink(noteLink(item.value, item.value))
    case 'object': {
      const href = item.documentId
        ? noteHrefForDocument(item.documentId)
        : noteHrefForRecord(item.objectRef ?? item.value)
      const reference = item.documentId
        ? documentReferenceTarget(item.documentId)
        : recordReferenceTarget(item.objectRef)
      return link(item.value, href, reference)
    }
    case 'fragment':
      return planFragment(item, ctx, isEmbed, explicitAlias)
    default:
      return planNote(item, ctx, isEmbed, explicitAlias)
  }
}
