// SOURCING: @theorem/automerge-editorjs (`PageSession`'s operations, `outline`, `blockView`, `marksOf`,
// `conversionFor`), ./markdown-blocks (`markExpand`, `newBlockId`).
//
// Restoring an old revision of a page, as page operations on the live page. A block keeps its id: an old
// block that is still in the page (a block is never removed, only trashed) is brought back, re-placed,
// re-kinded and re-written where it differs. What the old revision did not show is trashed. So links,
// annotations and cursors into a block survive a restore, and history only grows.
import {
  blockView,
  conversionFor,
  marksOf,
  outline,
} from '@theorem/automerge-editorjs'
import type {
  MarkSpan,
  PageCapabilities,
  PageDocument,
  PageSession,
  Placement,
} from '@theorem/automerge-editorjs'
import { markExpand, newBlockId } from './markdown-blocks'

/** Where each live block of `page` sits: its parent and the live siblings before it, in order. */
function layout(page: PageDocument) {
  const parentOf = new Map<string, string | null>()
  const children = new Map<string | null, string[]>()
  const parents: string[] = []
  for (const [id, depth] of outline(page).ordered) {
    const parent = depth === 0 ? null : (parents[depth - 1] ?? null)
    parents[depth] = id
    parents.length = depth + 1
    parentOf.set(id, parent)
    children.set(parent, [...(children.get(parent) ?? []), id])
  }
  return { parentOf, children }
}

const sameMarks = (a: readonly MarkSpan[], b: readonly MarkSpan[]) =>
  a.length === b.length &&
  a.every(
    (mark, index) =>
      mark.name === b[index]!.name &&
      mark.value === b[index]!.value &&
      mark.start === b[index]!.start &&
      mark.end === b[index]!.end,
  )

/** Make `id`'s text `text` by one splice over the part that differs. */
function rewrite(session: PageSession, id: string, text: string) {
  const now = blockView(session.doc, id).text
  if (now === text) return
  let start = 0
  while (
    start < now.length &&
    start < text.length &&
    now[start] === text[start]
  )
    start += 1
  let end = 0
  while (
    end < now.length - start &&
    end < text.length - start &&
    now[now.length - 1 - end] === text[text.length - 1 - end]
  )
    end += 1
  session.deleteText(id, start, now.length - start - end)
  session.insertText(id, start, text.slice(start, text.length - end))
}

/**
 * Make the live page show what `old` (an earlier revision of the same page) showed, inside the caller's
 * batch. Returns the ids of blocks that could not keep their id (a kind change the registry does not
 * declare), which were trashed and written again under new ones.
 */
export function restorePage(
  session: PageSession,
  old: PageDocument,
  capabilities: PageCapabilities,
): string[] {
  const was = layout(old)
  const now = layout(session.doc)
  const renamed = new Map<string, string>()
  const kept = (id: string) => renamed.get(id) ?? id

  // Contents first, each block where it is: back from the trash, its kind, attributes, text and marks.
  for (const id of was.parentOf.keys()) {
    const want = blockView(old, id)
    if (session.doc.blocks[id] === undefined) continue
    session.restoreBlock(id)
    const have = blockView(session.doc, id)
    if (have.kind !== want.kind) {
      let convertible = capabilities.kinds.has(want.kind)
      try {
        conversionFor(capabilities, have.kind, want.kind)
      } catch {
        convertible = false
      }
      if (convertible)
        session.changeKind(id, want.kind, capabilities, want.attrs)
      else {
        // The registry has no such conversion: the old block comes back as a new one.
        const copy = newBlockId()
        session.createBlock(
          copy,
          {
            kind: want.kind,
            text: want.text,
            attrs: want.attrs,
            ...(want.unknownPayload === null
              ? {}
              : { unknownPayload: want.unknownPayload }),
          },
          null,
          { at: 'last' },
        )
        session.trashBlock(id)
        renamed.set(id, copy)
      }
    }
    const target = kept(id)
    if (target === id && capabilities.kinds.has(want.kind)) {
      const cleared = Object.fromEntries(
        Object.keys(blockView(session.doc, id).attrs)
          .filter((name) => !(name in want.attrs))
          .map((name) => [name, null]),
      )
      session.setAttrs(id, { ...cleared, ...want.attrs }, capabilities)
    }
    rewrite(session, target, want.text)
    const marks = marksOf(old, id)
    const current = marksOf(session.doc, target)
    if (!sameMarks(current, marks)) {
      const kind = blockView(session.doc, target).kind
      for (const mark of current)
        session.setMark(
          target,
          mark.start,
          mark.end,
          mark.name,
          null,
          markExpand(capabilities, kind, mark.name),
        )
      for (const mark of marks)
        session.setMark(
          target,
          mark.start,
          mark.end,
          mark.name,
          mark.value,
          markExpand(capabilities, kind, mark.name),
        )
    }
  }

  // Then places: a parent whose children are already in the old order is left alone.
  for (const [parent, ids] of was.children) {
    const under = parent === null ? null : kept(parent)
    const wanted = ids.map(kept)
    const order = (now.children.get(under) ?? []).filter((id) =>
      wanted.includes(id),
    )
    const placed = wanted.every(
      (id, index) => order[index] === id && now.parentOf.get(id) === under,
    )
    if (placed && order.length === wanted.length) continue
    let previous: string | null = null
    for (const id of wanted) {
      const placement: Placement =
        previous === null ? { at: 'first' } : { at: 'after', block: previous }
      session.moveBlock(id, under, placement)
      previous = id
    }
  }

  // Last, what the old revision did not show: after the moves, so a kept child is out from under it.
  for (const id of now.parentOf.keys()) {
    if (!was.parentOf.has(id) && !blockView(session.doc, id).trashed)
      session.trashBlock(id)
  }
  return [...renamed.keys()]
}
