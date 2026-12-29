// SOURCING: @theorem/automerge-editorjs (`createPage`, `createBlock`, `setMark`, `outline`, `blockView`,
// `marksOf`), ./markdown-blocks (`newBlockId`, `markExpand`).
//
// A page copied block for block into a new page: the same kinds, text, attributes, marks, nesting and
// unregistered payloads, under fresh block ids and a new actor. Nothing passes through Markdown.
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  marksOf,
  outline,
  setMark,
} from '@theorem/automerge-editorjs'
import type {
  PageCapabilities,
  PageDocument,
  PageRoot,
} from '@theorem/automerge-editorjs'
import { markExpand, newBlockId } from './markdown-blocks'

export interface CopyOptions {
  /** Appended to the title block (the first with text); a page with no text gets an "Untitled" one. */
  readonly titleSuffix?: string
}

/** The longest title a page gives its note. */
const TITLE_LIMIT = 120

/** A page's title: the first line of its first block with text, else "Untitled note". */
export function pageTitle(page: PageRoot): string {
  for (const [id] of outline(page).ordered) {
    const line = blockView(page, id).text.trim().split('\n', 1)[0]!.trim()
    if (line !== '') return line.slice(0, TITLE_LIMIT)
  }
  return 'Untitled note'
}

/** A new page by `actor` holding a copy of `source`'s live blocks, as one change. */
export function copyPage(
  actor: string,
  source: PageDocument,
  capabilities: PageCapabilities,
  options: CopyOptions = {},
): PageDocument {
  const order = outline(source).ordered
  const titled = order.find(
    ([id]) => blockView(source, id).text.trim() !== '',
  )?.[0]
  const suffix = options.titleSuffix ?? ''
  return A.change(createPage(actor), { message: 'copy' }, (doc) => {
    if (suffix !== '' && titled === undefined) {
      createBlock(
        doc,
        newBlockId(),
        { kind: 'paragraph', text: `Untitled${suffix}` },
        null,
        {
          at: 'last',
        },
      )
    }
    // A block's copy sits under the copy of its parent: the nearest shallower block before it.
    const parents: string[] = []
    for (const [id, depth] of order) {
      const view = blockView(source, id)
      const copy = newBlockId()
      const titleBlock = suffix !== '' && id === titled
      const text = titleBlock ? `${view.text.trimEnd()}${suffix}` : view.text
      const kept = titleBlock ? view.text.trimEnd().length : text.length
      createBlock(
        doc,
        copy,
        {
          kind: view.kind,
          text,
          attrs: view.attrs,
          ...(view.unknownPayload === null
            ? {}
            : { unknownPayload: view.unknownPayload }),
        },
        depth === 0 ? null : (parents[depth - 1] ?? null),
        { at: 'last' },
      )
      parents[depth] = copy
      parents.length = depth + 1
      for (const mark of marksOf(source, id)) {
        const end = Math.min(mark.end, kept)
        if (end <= mark.start) continue
        setMark(
          doc,
          copy,
          mark.start,
          end,
          mark.name,
          mark.value,
          markExpand(capabilities, view.kind, mark.name),
        )
      }
    }
  })
}
