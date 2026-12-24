// SOURCING: @theorem/automerge-editorjs (`blockView`, the session's text, mark and block writes),
// lib/theorem/embeds (`EMBED_LANGUAGE`), ./page-link-api (the link addresses and the note lookup) and
// ./page-suggest-items (`PageSuggestion`).
//
// What picking a suggestion writes. `planSelection` does the lookups a pick needs and says what to write;
// `applyPlan` writes it where the typed query is when it writes, which is not where it was when the pick
// began if the person kept typing.
import { blockView } from '@theorem/automerge-editorjs'
import type { PageCapabilities, PageSession } from '@theorem/automerge-editorjs'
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
 * Locates the exact UTF-16 span `[from, to)` of the typed trigger + query inside the canonical block text,
 * accounting for list/checklist `<li>` newlines and any trailing closing brackets (`]]` or `))`).
 */
export function findTypedSpan(
  blockText: string,
  range: InsertTriggerRange,
  trigger: string,
  closeSequence?: string,
): { from: number; to: number; isEmbed: boolean; query: string } {
  const isEmbed =
    trigger === '[[' &&
    range.triggerStart > 0 &&
    range.before[range.triggerStart - 1] === '!'
  const query = range.before.slice(range.triggerStart + trigger.length)
  const token = `${isEmbed ? '!' : ''}${trigger}${query}`
  const expectedStart = isEmbed ? Math.max(0, range.start - 1) : range.start

  let bestFrom = -1
  let bestDistance = Number.POSITIVE_INFINITY
  if (token.length > 0) {
    let idx = blockText.indexOf(token)
    while (idx !== -1) {
      const distance = Math.abs(idx - expectedStart)
      if (distance < bestDistance) {
        bestDistance = distance
        bestFrom = idx
      }
      idx = blockText.indexOf(token, idx + 1)
    }
  }

  const from =
    bestFrom >= 0
      ? bestFrom
      : Math.max(0, Math.min(expectedStart, blockText.length))
  let to =
    bestFrom >= 0
      ? bestFrom + token.length
      : Math.max(from, Math.min(range.end, blockText.length))
  if (
    closeSequence !== undefined &&
    blockText.slice(to, to + closeSequence.length) === closeSequence
  ) {
    to += closeSequence.length
  }
  return { from, to, isEmbed, query }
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

function writeLink(
  edit: Edit,
  capabilities: PageCapabilities | undefined,
  at: TypedQuery,
  plan: Extract<WritePlan, { type: 'link' }>,
): ExecuteResult {
  const { blockId } = at
  return edit('insert link', (session) => {
    const current = blockView(session.doc, blockId)
    const { from, to } = findTypedSpan(
      current.text,
      at.range,
      at.trigger,
      at.closeSequence,
    )
    if (to > from) session.deleteText(blockId, from, to - from)
    const end = from + plan.display.length
    if (plan.display.length === 0) return
    session.insertText(blockId, from, plan.display)
    session.setMark(blockId, from, end, 'link', plan.href, 'none')
    if (
      plan.reference !== undefined &&
      blockAllowsReferenceMark(capabilities, current.kind)
    ) {
      session.setMark(
        blockId,
        from,
        end,
        'reference',
        JSON.stringify(plan.reference),
        'none',
      )
    }
  })
}

function writeEmbed(
  edit: Edit,
  at: TypedQuery,
  plan: Extract<WritePlan, { type: 'embed' }>,
): ExecuteResult {
  const { blockId } = at
  return edit('insert note embed', (session) => {
    const current = blockView(session.doc, blockId)
    const { from, to } = findTypedSpan(
      current.text,
      at.range,
      at.trigger,
      at.closeSequence,
    )
    const remaining = `${current.text.slice(0, from)}${current.text.slice(to)}`
    if (remaining.trim() !== '' && to > from)
      session.deleteText(blockId, from, to - from)
    const embedId = newBlockId()
    session.createBlock(
      embedId,
      { kind: 'code', text: plan.json, attrs: { language: EMBED_LANGUAGE } },
      current.parent,
      { at: 'after', block: blockId },
    )
    // A line that held nothing but the typed query is replaced by the embed, not left empty above it.
    if (remaining.trim() === '') takeOut(session, [blockId], embedId, [embedId])
  })
}

/** Writes `plan` over the typed query `at`, as one undo step. */
export function applyPlan(
  edit: Edit,
  capabilities: PageCapabilities | undefined,
  plan: WritePlan,
  at: TypedQuery,
): ExecuteResult {
  return plan.type === 'link'
    ? writeLink(edit, capabilities, at, plan)
    : writeEmbed(edit, at, plan)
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
    const target = {
      documentId: docId,
      title: parsed.target || item.detail || 'Note',
      ...(fragment && !fragment.startsWith('^') ? { heading: fragment } : {}),
      ...(fragment?.startsWith('^') ? { block: fragment.slice(1) } : {}),
    }
    return {
      type: 'embed',
      json: JSON.stringify(linkBlockRef(target, 'embed')),
    }
  }
  const display =
    explicitAlias ??
    item.alias ??
    (ctx.trigger === '((' ? item.label : item.value)
  return docId
    ? link(
        display,
        noteHrefForDocument(docId, fragment),
        documentReferenceTarget(docId, fragment),
      )
    : unresolved(display, item.value)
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
