// SOURCING: `@automerge/automerge` 3.5.0-nteract.1 (`change`, `getConflicts`), the page model (./page.ts), and
// the server's App layout: rustyred-thg-server `conversation_apps.rs` (kind `theorem.app`; one depth-0 `code`
// block whose text is the source and whose `language` is the form) and theorem-doc-session's App state
// (`APP_STATE_KEY` = root `appState`, collection -> key -> any JSON; text, counters and bytes refused).
//
// An App is a page. Its state collections, and a desktop workspace's (a plain Automerge document with the
// collections at its root), are maps of maps read and written here the same way.

import * as A from '@automerge/automerge'
import { blockView, createBlock, createPage, editText, outline, plainJson, putJson } from './page.ts'
import type { PageDocument, PageRoot } from './page.ts'

export const APP_KIND = 'theorem.app'
/** The source block's attribute naming the App's form (`conversation_apps.rs` `FORM_FIELD`). */
export const APP_FORM_ATTR = 'language'
export const APP_STATE_KEY = 'appState'
const HTML_APP = 'html-app'

/** An App's one source block. */
export interface AppSource {
  blockId: string
  source: string
  form: string
}

/** A page that may hold an App's state beside its blocks. */
export type AppPageRoot = PageRoot & { appState?: Record<string, unknown> }

/** The App's source block, or null for any other layout (more than one block, or not code). */
export function appSource(doc: PageRoot): AppSource | null {
  const { ordered } = outline(doc)
  const [only] = ordered
  if (ordered.length !== 1 || only === undefined || only[1] !== 0) return null
  const view = blockView(doc, only[0])
  if (view.kind !== 'code') return null
  const form = view.attrs[APP_FORM_ATTR]
  return { blockId: view.id, source: view.text, form: typeof form === 'string' && form !== '' ? form : HTML_APP }
}

/**
 * A new App page: the founding change (the four root registers, all admission takes in it), then one change
 * holding the source block and the empty state map, so the App's peers write into one map.
 */
export function createAppPage(actor: string, blockId: string, source: string, form: string): PageDocument {
  return A.change(createPage(actor), (draft) => {
    createBlock(draft, blockId, { kind: 'code', text: source, attrs: { [APP_FORM_ATTR]: form } }, null, {
      at: 'last',
    })
    ;(draft as AppPageRoot).appState = {}
  })
}

/** The App with its source replaced by one splice of what changed, so its characters keep their ids. */
export function reviseAppSource(doc: PageDocument, source: string): PageDocument {
  const app = appSource(doc)
  if (app === null) throw new Error('This App uses an unsupported page layout')
  const before = app.source
  if (before === source) return doc
  let start = 0
  const shorter = Math.min(before.length, source.length)
  while (start < shorter && before[start] === source[start]) start += 1
  let end = 0
  while (
    end < shorter - start &&
    before[before.length - 1 - end] === source[source.length - 1 - end]
  ) {
    end += 1
  }
  return A.change(doc, (draft) =>
    editText(draft, app.blockId, start, before.length - start - end, source.slice(start, source.length - end)),
  )
}

type Holder = Record<string, unknown>

/**
 * Every copy of collection `name` in `holder`. Two peers that each made the collection before seeing the
 * other's leave a conflict: Automerge shows one map, and the other's keys are only reachable here.
 */
function copies(holder: Holder, name: string): Holder[] {
  const conflicts = A.getConflicts(holder as A.Doc<Holder>, name)
  const values = conflicts === undefined ? [holder[name]] : Object.values(conflicts)
  return values.filter((value): value is Holder => value !== null && typeof value === 'object' && !Array.isArray(value))
}

/**
 * Collection `name` of `holder` as plain JSON: the keys of every copy of it, the one Automerge shows winning
 * where two copies hold the same key.
 */
export function readCollection(holder: Holder | undefined, name: string): Record<string, unknown> {
  if (holder === undefined) return {}
  const shown = holder[name]
  const out: Record<string, unknown> = {}
  for (const copy of copies(holder, name)) {
    if (copy === shown) continue
    Object.assign(out, plainJson(copy) as Record<string, unknown>)
  }
  if (shown !== null && typeof shown === 'object') Object.assign(out, plainJson(shown) as Record<string, unknown>)
  return out
}

/**
 * Write `key` of collection `name` in a change (`undefined` removes it). `draft` is the holder in the change,
 * `view` the same holder in the document the change started on. The collection is made when missing. When
 * two peers each made it (a conflict), it is written again whole, as the merge `readCollection` shows: that
 * write supersedes both copies, so the conflict ends and a key removed later stays removed.
 */
export function writeCollection(draft: Holder, view: Holder | undefined, name: string, key: string, value: unknown): void {
  const held = view === undefined ? [] : copies(view, name)
  if (held.length > 1) {
    const merged = readCollection(view, name)
    if (value === undefined) delete merged[key]
    else merged[key] = value
    putJson(draft, name, merged)
    return
  }
  if (draft[name] === undefined || draft[name] === null || typeof draft[name] !== 'object') draft[name] = {}
  const collection = draft[name] as Holder
  if (value === undefined) delete collection[key]
  else putJson(collection, key, value)
}
