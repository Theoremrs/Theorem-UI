// SOURCING: ../engine/document (`NoteEngineDocument`: the owner's `edit` and `insert`), lib/pages/write-specs
// (`writeSpecs`), lib/pages/note-markdown (`importNoteBlocks`), lib/theorem/embeds (`EMBED_LANGUAGE`) and
// ./page-paste-plan (what to write and where).
//
// What a paste or a drop writes into the page. Every function answers with what happened, never throws for
// a refusal, so the caller can show the owner's reason; none of them touches an event or a React state.
import { blockView, marksOf, outline, sectionBlocks, subtreeBlocks, toHtml } from '@theorem/automerge-editorjs'
import type { MarkSpan, PageCapabilities, PageDocument, PageSession } from '@theorem/automerge-editorjs'
import type { Across, PasteDecision } from './page-paste-plan'
import { protectedRootOf, sliceOf } from '@/lib/pages/editorcn-owner'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import type { BlockSpec } from '@/lib/pages/markdown-blocks'
import { MAX_MARKS_PER_BLOCK, sessionWriter, writeSpecs } from '@/lib/pages/write-specs'
import { EMBED_LANGUAGE } from '@/lib/theorem/embeds'
import type { NoteEngineDocument as NotePageDocument } from '../engine/document'
import {
  isEmptyTextLine,
  nearestLiveBlock,
  placementOf,
} from './page-paste-plan'

/** Where the next thing goes, or why nothing was written. */
export type Placed =
  | { readonly anchor: string | null; readonly offset?: number }
  | { readonly error: string }

/**
 * Inserts `specs` (and any nested children + marks) into a live `PageSession`, optionally trashing an
 * empty `replace` block. Returns the inserted top-level block IDs.
 */
export function insertBlockSpecsInSession(
  session: PageSession,
  specs: readonly BlockSpec[],
  capabilities: PageCapabilities,
  options: {
    parent: string | null
    after: string | null
    replace?: string | null
  },
): string[] {
  const { top } = writeSpecs(
    sessionWriter(session),
    specs,
    capabilities,
    options,
  )
  if (options.replace) takeOut(session, [options.replace], top.at(-1) ?? null, top)
  return top
}

/** The end of what `blockId` says, where the caret goes after it was pasted; null for a block with no text to stand in. */
export function endOfText(doc: NotePageDocument, blockId: string | null): number | null {
  if (blockId === null || doc.session.doc.blocks[blockId] === undefined) return null
  const view = blockView(doc.session.doc, blockId)
  if (view.trashed || doc.capabilities.kinds.get(view.kind)?.textBearing !== true) return null
  return view.text.length
}

/** `specs` after `anchor` (which an empty text line gives way to), taking `over`'s selected text out first. */
export function pasteBlocks(
  doc: NotePageDocument,
  specs: readonly BlockSpec[],
  anchor: string | null,
  over: { blockId: string; start: number; end: number } | null = null,
): Placed {
  let last: string | null = anchor
  const result = doc.owner.edit('paste markdown', (session) => {
    const at = nearestLiveBlock(session.doc, anchor)
    if (over && at === over.blockId) {
      session.deleteText(over.blockId, over.start, over.end - over.start)
    }
    const view = at ? blockView(session.doc, at) : undefined
    const replace = at && isEmptyTextLine(doc.capabilities, view) ? at : null
    const created = insertBlockSpecsInSession(
      session,
      specs,
      doc.capabilities,
      {
        parent: view?.parent ?? null,
        after: at,
        replace,
      },
    )
    last = created.at(-1) ?? at
  })
  return result.status === 'refused'
    ? { error: result.message }
    : { anchor: last }
}

/** The ids of the live blocks in reading order, narrowed to the session's slice when scoped. */
function liveOrder(session: PageSession): string[] {
  const page = session.doc
  const slice = sliceOf(session)
  let allowed: Set<string> | null = null
  if (slice !== undefined) {
    if (slice.kind === 'section') allowed = new Set(sectionBlocks(page, slice.headingBlockId))
    else if (slice.kind === 'block') allowed = new Set(subtreeBlocks(page, slice.blockId))
    else allowed = new Set(slice.resolve(page))
  }
  return outline(page).ordered
    .map(([id]) => id)
    .filter((id) => !blockView(page, id).trashed && (allowed === null || allowed.has(id)))
}

function sectionRootOf(session: PageSession): string | null {
  return sliceOf(session)?.kind === 'section' ? protectedRootOf(session) : null
}

/**
 * Takes the blocks `ids` (in reading order) out of the page. A block that holds blocks nobody selected leaves them
 * standing: they move to the place it held, at its own depth, in their own order. A trashed block takes everything
 * nested in it, so what stays is moved out first, deepest blocks first (a selected child is out before its parent).
 * A slice's protected root cannot be trashed and keeps its children inside it; blocks in `keep` (newly inserted
 * replacements) stay where they were placed.
 */
export function takeOut(
  session: PageSession,
  ids: readonly string[],
  after?: string | null,
  keep?: readonly string[],
): void {
  const protectedRoot = protectedRootOf(session)
  const isSectionSlice = sliceOf(session)?.kind === 'section'
  const skip = new Set(keep ?? [])
  let anchor = after ?? null
  for (const id of [...ids].reverse()) {
    const view = blockView(session.doc, id)
    if (view.trashed) continue
    if (id === protectedRoot) {
      if (!isSectionSlice && view.text.length > 0) session.deleteText(id, 0, view.text.length)
      continue
    }
    const children = outline(session.doc).ordered
      .map(([child]) => child)
      .filter(
        (child) =>
          !skip.has(child) &&
          child !== anchor &&
          blockView(session.doc, child).parent === id &&
          !blockView(session.doc, child).trashed,
      )
    for (const child of children) {
      // Standing where the selection was: after `after` (what was pasted there), else where the block they were in stood.
      if (anchor === null) session.moveBlock(child, view.parent, { at: 'before', block: id })
      else session.moveBlock(child, blockView(session.doc, anchor).parent, { at: 'after', block: anchor })
      if (anchor !== null) anchor = child
    }
    session.trashBlock(id)
  }
}

/** A lone paragraph of plain words, which a paste into the middle of a line joins to its words. */
function loneLine(specs: readonly BlockSpec[]): BlockSpec | null {
  const only = specs.length === 1 ? specs[0]! : undefined
  return only && only.kind === 'paragraph' && !only.children?.length && !only.text.includes('\n') ? only : null
}

/**
 * `specs` pasted over a selection that spans several blocks, as one step (one undo gives the selection back).
 * Whole selected blocks go and `specs` stand where they were. A range from the middle of one block to the middle
 * of another loses what it covered: one line of words joins what is left of the two blocks around them; blocks
 * stand between what is left of the first and of the last (a part left empty goes).
 */
export function pasteAcross(
  doc: NotePageDocument,
  across: Across,
  specs: readonly BlockSpec[],
): Placed {
  let last: string | null = null
  let offset: number | undefined
  const result = doc.owner.edit('paste over blocks', (session) => {
    const order = liveOrder(session)
    if (across.kind === 'blocks') {
      // A drag marks the blocks it starts and ends in: what lies between them was dragged over too.
      const marked = order.map((id, at) => (across.ids.includes(id) ? at : -1)).filter((at) => at >= 0)
      if (marked.length === 0) return
      const ids = order.slice(marked[0], marked.at(-1)! + 1)
      // What replaces them stands at the level of the first marked block (never inside one that is about to go).
      const start = ids[0]!
      const created = insertBlockSpecsInSession(session, specs, doc.capabilities, {
        parent: blockView(session.doc, start).parent,
        after: start,
      })
      takeOut(session, ids, created.at(-1) ?? null, created)
      last = created.at(-1) ?? null
      return
    }
    let { from, to } = across
    if (order.indexOf(from.blockId) > order.indexOf(to.blockId)) [from, to] = [to, from]
    const first = blockView(session.doc, from.blockId)
    const lastView = blockView(session.doc, to.blockId)
    const between = order.slice(order.indexOf(from.blockId) + 1, order.indexOf(to.blockId))
    takeOut(session, between)
    const sectionRoot = sectionRootOf(session)
    const keepFirst = from.blockId === sectionRoot
    const firstText = !keepFirst && doc.capabilities.kinds.get(first.kind)?.textBearing === true
    const lastText = doc.capabilities.kinds.get(lastView.kind)?.textBearing === true
    const at = firstText ? Math.min(from.offset, first.text.length) : first.text.length
    if (firstText && first.text.length > at) session.deleteText(from.blockId, at, first.text.length - at)
    const upto = lastText ? Math.min(to.offset, lastView.text.length) : 0
    if (lastText && upto > 0) session.deleteText(to.blockId, 0, upto)
    const line = loneLine(specs)
    if (line !== null && firstText && lastText) {
      session.joinBlocks(to.blockId, from.blockId, doc.capabilities)
      insertMarked(
        session,
        from.blockId,
        at,
        line.text,
        (line.marks ?? []).map((mark) => ({ start: mark.start, end: mark.end, name: mark.mark, value: mark.value as string | true | null })),
      )
      last = from.blockId
      offset = at + line.text.length
      return
    }
    // When `from` is an ancestor of `to`, `takeOut(between)` lifted `to` to be `from`'s first live child: inserting
    // `specs` first under `from` keeps reading order between `from`'s prefix and `to`'s tail, and promotes them
    // together if `from` is emptied below.
    const nestedEnd = blockView(session.doc, to.blockId).parent === from.blockId
    const created = insertBlockSpecsInSession(session, specs, doc.capabilities, {
      parent: nestedEnd ? from.blockId : first.parent,
      after: nestedEnd ? null : from.blockId,
    })
    // Deepest end first (`to` before `from`), promoting unselected nested children before trashing any emptied end.
    for (const id of keepFirst ? [to.blockId] : [to.blockId, from.blockId]) {
      if (isEmptyTextLine(doc.capabilities, blockView(session.doc, id))) takeOut(session, [id])
    }
    last =
      created.at(-1) ??
      (keepFirst && !blockView(session.doc, to.blockId).trashed ? to.blockId : from.blockId)
  })
  return result.status === 'refused'
    ? { error: result.message }
    : offset === undefined
      ? { anchor: last }
      : { anchor: last, offset }
}

/**
 * Deletes what a cross-block selection (`across`) covers in one undo step, leaving unselected nested children
 * standing in reading order. Returns where the caret belongs afterwards (`anchor: null` when the page emptied).
 */
export function deleteAcross(doc: NotePageDocument, across: Across): Placed {
  let anchor: string | null = null
  let offset = 0
  const result = doc.owner.edit('delete blocks', (session) => {
    const order = liveOrder(session)
    const sectionRoot = sectionRootOf(session)
    if (across.kind === 'blocks') {
      const marked = order.map((id, at) => (across.ids.includes(id) ? at : -1)).filter((at) => at >= 0)
      if (marked.length === 0) return
      const firstAt = marked[0]!
      const ids = order.slice(firstAt, marked.at(-1)! + 1)
      takeOut(session, ids)
      const remaining = liveOrder(session)
      if (remaining.length === 0) {
        anchor = null
        offset = 0
      } else if (firstAt < remaining.length) {
        const candidate = remaining[firstAt]!
        anchor =
          candidate === sectionRoot
            ? (remaining.find((id) => id !== sectionRoot) ?? candidate)
            : candidate
        offset = 0
      } else {
        const prev = remaining.at(-1)!
        const prevView = blockView(session.doc, prev)
        anchor = prev
        offset = doc.capabilities.kinds.get(prevView.kind)?.textBearing === true ? prevView.text.length : 0
      }
      return
    }
    let { from, to } = across
    if (order.indexOf(from.blockId) > order.indexOf(to.blockId)) [from, to] = [to, from]
    const first = blockView(session.doc, from.blockId)
    const lastView = blockView(session.doc, to.blockId)
    const between = order.slice(order.indexOf(from.blockId) + 1, order.indexOf(to.blockId))
    takeOut(session, between)
    const keepFirst = from.blockId === sectionRoot
    const firstText = !keepFirst && doc.capabilities.kinds.get(first.kind)?.textBearing === true
    const lastText = doc.capabilities.kinds.get(lastView.kind)?.textBearing === true
    const at = firstText ? Math.min(from.offset, first.text.length) : first.text.length
    if (firstText && first.text.length > at) session.deleteText(from.blockId, at, first.text.length - at)
    const upto = lastText ? Math.min(to.offset, lastView.text.length) : 0
    if (lastText && upto > 0) session.deleteText(to.blockId, 0, upto)
    if (firstText && lastText) {
      session.joinBlocks(to.blockId, from.blockId, doc.capabilities)
      anchor = from.blockId
      offset = at
      return
    }
    for (const id of keepFirst ? [to.blockId] : [to.blockId, from.blockId]) {
      if (isEmptyTextLine(doc.capabilities, blockView(session.doc, id))) takeOut(session, [id])
    }
    const remaining = liveOrder(session)
    if (keepFirst) {
      anchor = !blockView(session.doc, to.blockId).trashed
        ? to.blockId
        : (remaining.find((id) => id !== sectionRoot) ?? sectionRoot)
      offset = 0
    } else {
      anchor = !blockView(session.doc, from.blockId).trashed ? from.blockId : (remaining[0] ?? null)
      offset = anchor === from.blockId ? at : 0
    }
  })
  return result.status === 'refused' ? { error: result.message } : { anchor, offset }
}

function flattenSpecs(specs: readonly BlockSpec[], out: BlockSpec[] = []): BlockSpec[] {
  for (const spec of specs) {
    out.push(spec)
    if (spec.children?.length) flattenSpecs(spec.children, out)
  }
  return out
}

/** Plain text representation of copied block specs, for external clipboard consumers. */
export function specsPlainText(specs: readonly BlockSpec[]): string {
  return flattenSpecs(specs)
    .map((spec) => spec.text)
    .join('\n\n')
}

const specMarks = (spec: BlockSpec): MarkSpan[] =>
  (spec.marks ?? []).flatMap((mark) =>
    mark.end > mark.start && (typeof mark.value === 'string' || mark.value === true)
      ? [{ start: mark.start, end: mark.end, name: mark.mark, value: mark.value }]
      : [],
  )

/** Formatted HTML representation of copied block specs, preserving inline marks for external clipboard consumers. */
export function specsHtml(specs: readonly BlockSpec[]): string {
  return flattenSpecs(specs)
    .map((spec) => `<p>${toHtml(spec.text, specMarks(spec))}</p>`)
    .join('')
}

/** Minimal Editor.js clipboard payload so consumers inspecting `application/x-editor-js` see the cut blocks. */
export function specsEditorJs(specs: readonly BlockSpec[]): string {
  return JSON.stringify(
    flattenSpecs(specs).map((spec) => ({
      tool: 'paragraph',
      data: { text: toHtml(spec.text, specMarks(spec)) },
    })),
  )
}

/** A Markdown file, imported as blocks after `anchor`; nothing to do for an empty one. */
export async function placeMarkdownFile(
  doc: NotePageDocument,
  file: File,
  anchor: string | null,
): Promise<Placed> {
  const specs = importNoteBlocks(await file.text(), doc.capabilities)
  if (specs.length === 0) return { anchor }
  return pasteBlocks(doc, specs, anchor)
}

/** What an uploaded file becomes: an image or an attachment block with its fields, or the fence of a file embed. */
function uploadedBlock(
  file: File,
  uploadId: string,
  capabilities: PageCapabilities,
):
  | { readonly kind: 'image' | 'attachment'; readonly attrs: Record<string, unknown> }
  | { readonly kind: 'embed'; readonly json: string } {
  const kind = placementOf(file, capabilities)
  if (kind === 'image') return { kind, attrs: { upload_id: uploadId } }
  if (kind === 'attachment') return { kind, attrs: { upload_id: uploadId, name: file.name } }
  return {
    kind: 'embed',
    json: JSON.stringify({
      kind: 'file',
      id: uploadId,
      title: file.name,
      ...(file.type ? { mime: file.type } : {}),
    }),
  }
}

/** Where an upload goes: after the live block nearest `anchor`, taking the place of an empty text line there. */
function uploadPlace(
  page: PageDocument,
  capabilities: PageCapabilities,
  anchor: string | null,
) {
  const at = nearestLiveBlock(page, anchor)
  const view = at ? blockView(page, at) : undefined
  return {
    at,
    parent: view?.parent ?? null,
    replace: at && isEmptyTextLine(capabilities, view) ? at : null,
  }
}

/** An uploaded file as an image, an attachment or a file embed, after `anchor` or the block nearest to it. */
export function placeUploaded(
  doc: NotePageDocument,
  file: File,
  uploadId: string,
  anchor: string | null,
): Placed {
  const made = uploadedBlock(file, uploadId, doc.capabilities)
  const { at, parent, replace } = uploadPlace(doc.session.doc, doc.capabilities, anchor)
  if (made.kind !== 'embed') {
    const inserted = doc.owner.insert(made.kind, made.attrs, { after: at, replace })
    return inserted.status === 'accepted'
      ? { anchor: inserted.blockId }
      : { error: inserted.message }
  }
  const embedId = newBlockId()
  const result = doc.owner.edit('insert uploaded file', (session) => {
    writeEmbedFence(session, embedId, made.json, parent, at, replace)
  })
  return result.status === 'refused'
    ? { error: result.message }
    : { anchor: embedId }
}

function writeEmbedFence(
  session: PageSession,
  id: string,
  json: string,
  parent: string | null,
  at: string | null,
  replace: string | null,
): void {
  session.createBlock(
    id,
    { kind: 'code', text: json, attrs: { language: EMBED_LANGUAGE } },
    parent,
    at === null ? { at: 'first' } : { at: 'after', block: at },
  )
  if (replace) takeOut(session, [replace], id, [id])
}

/**
 * The same, written into a page session the caller holds: for a file whose note is no longer open in an
 * editor when its upload finishes (`editPageNote`). Returns the block it made.
 */
export function writeUploaded(
  session: PageSession,
  capabilities: PageCapabilities,
  file: File,
  uploadId: string,
  anchor: string | null,
): string {
  const made = uploadedBlock(file, uploadId, capabilities)
  const { at, parent, replace } = uploadPlace(session.doc, capabilities, anchor)
  const id = newBlockId()
  if (made.kind === 'embed') writeEmbedFence(session, id, made.json, parent, at, replace)
  else
    session.insertBlock(id, made.kind, capabilities, {
      attrs: made.attrs,
      after: at,
      ...(replace !== null && { replace }),
    })
  return id
}

/**
 * `text` written into a block at `at` with `marks` over it (`start`/`end` within the text). A mark that ends or starts at
 * the caret would grow over what is written (typing at the end of a bold word goes on in bold); pasted words
 * carry only the marks they came with, so it is taken off them, unless the caret is inside it.
 */
function insertMarked(
  session: PageSession,
  blockId: string,
  at: number,
  text: string,
  marks: ReadonlyArray<{ start: number; end: number; name: string; value: string | true | null }>,
): void {
  const inside = new Set(
    marksOf(session.doc, blockId).filter((mark) => mark.start < at && mark.end > at).map((mark) => mark.name),
  )
  session.insertText(blockId, at, text)
  const end = at + text.length
  const grown = new Set(
    marksOf(session.doc, blockId).filter((mark) => mark.end > at && mark.start < end).map((mark) => mark.name),
  )
  for (const name of grown) {
    if (!inside.has(name)) session.setMark(blockId, at, end, name, null, 'none')
  }
  // Pasted words with more marks than a person writes are pasted as plain words (see MAX_MARKS_PER_BLOCK).
  if (marks.length > MAX_MARKS_PER_BLOCK) return
  session.setMarks(
    blockId,
    marks.map((mark) => ({ start: at + mark.start, end: at + mark.end, name: mark.name, value: mark.value, expand: 'none' as const })),
  )
}

/** Link mark over `[start, end)` of a block, as one step; the owner's reason when it refuses. */
export function linkSpan(
  doc: NotePageDocument,
  span: { blockId: string; start: number; end: number },
  url: string,
): string | undefined {
  const result = doc.owner.edit('paste link on selection', (session) => {
    const max = blockView(session.doc, span.blockId).text.length
    const from = Math.min(span.start, max)
    const to = Math.min(span.end, max)
    if (to > from) session.setMark(span.blockId, from, to, 'link', url, 'none')
  })
  return result.status === 'refused' ? result.message : undefined
}

/** The address as linked text at the caret (or the end), where it landed; or the owner's reason. */
export function insertLinkedUrl(
  doc: NotePageDocument,
  blockId: string,
  caret: number | null,
  url: string,
): { from: number; to: number } | { error: string } {
  let range = { from: 0, to: url.length }
  const result = doc.owner.edit('paste link', (session) => {
    const text = blockView(session.doc, blockId).text
    const from = caret === null ? text.length : Math.min(caret, text.length)
    range = { from, to: from + url.length }
    session.insertText(blockId, from, url)
    session.setMark(blockId, from, range.to, 'link', url, 'none')
  })
  return result.status === 'refused' ? { error: result.message } : range
}

/**
 * An address pasted as a link: over the selected text, or at the caret as linked text the person may still
 * turn into a bookmark or a Weblink (`choice`, which the bar completes with where to stand).
 */
export function pasteLink(
  doc: NotePageDocument,
  decision: Extract<PasteDecision, { kind: 'link' | 'link-selection' }>,
  caretAt: number | null,
): {
  error?: string
  choice?: {
    blockId: string
    url: string
    from: number
    to: number
    bookmarkable: boolean
  }
} {
  if (decision.kind === 'link-selection') {
    return { error: linkSpan(doc, decision.span, decision.url) }
  }
  const written = insertLinkedUrl(doc, decision.blockId, caretAt, decision.url)
  if ('error' in written) return { error: written.error }
  return {
    choice: {
      blockId: decision.blockId,
      url: decision.url,
      from: written.from,
      to: written.to,
      bookmarkable: doc.capabilities.kinds.has('bookmark'),
    },
  }
}

/**
 * A line with links in it written at the caret (the end of the block when there is none) or over the selected
 * text, as one step: the words as text and each link over the words it shows. The owner's reason when it refuses.
 */
export function pasteInline(
  doc: NotePageDocument,
  decision: Extract<PasteDecision, { kind: 'inline' }>,
  caret: number | null,
): string | undefined {
  const result = doc.owner.edit('paste links', (session) => {
    const { blockId } = decision
    const length = blockView(session.doc, blockId).text.length
    let at = Math.min(decision.over?.start ?? caret ?? length, length)
    if (decision.over !== null) {
      const to = Math.min(decision.over.end, length)
      if (to > at) session.deleteText(blockId, at, to - at)
    }
    for (const piece of decision.pieces) {
      const text = typeof piece === 'string' ? piece : piece.display
      const links = typeof piece === 'string' ? [] : [{ start: 0, end: text.length, name: 'link', value: piece.href }]
      insertMarked(session, blockId, at, text, links)
      at += text.length
    }
  })
  return result.status === 'refused' ? result.message : undefined
}

/**
 * A line copied with its formatting, written at the caret (the end of the block when there is none) or over
 * the selected text, as one step: the words, and each mark over the words it was on. The owner's reason when it refuses.
 */
export function pasteRich(
  doc: NotePageDocument,
  decision: Extract<PasteDecision, { kind: 'rich' }>,
  caret: number | null,
): string | undefined {
  const result = doc.owner.edit('paste formatted text', (session) => {
    const { blockId } = decision
    const length = blockView(session.doc, blockId).text.length
    const at = Math.min(decision.over?.start ?? caret ?? length, length)
    if (decision.over !== null) {
      const to = Math.min(decision.over.end, length)
      if (to > at) session.deleteText(blockId, at, to - at)
    }
    insertMarked(session, blockId, at, decision.text, decision.marks)
  })
  return result.status === 'refused' ? result.message : undefined
}
