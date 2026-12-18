// SOURCING: ../adapter.ts (the `SyncDomainAdapter` seam and `withTransport`), ../loro/adapter.ts (the
// `crdt` payload contract this mirrors member for member), ../document-transport.ts (the same typed
// `/api/documents/v2` routes, given a page's cursor through `cursorOf`), `@theorem/automerge-editorjs`'s
// `PageSession` and head cursor (`encodeHeads`: sorted 32-byte change hashes, the Rust page's
// `PageDoc::encode_heads`), and `@automerge/automerge` 3.5.0-nteract.1 (`save`, `saveSince`, `load`,
// `loadIncremental`, `getHeads`, `hasHeads`, `getMissingDeps`).
//
// A page (`automerge/1`) as the core's `crdt` payload kind. The rules are the Loro adapter's:
// - What a push carries is exactly the stored batches folded on their base and exported since the
//   accepted cursor, never the live document's bytes.
// - Inbound bytes are applied only through `PageSession.importRemote`, so they are never on the person's
//   undo stack.
// A cursor is the server's head for the page, base64 of the concatenated change hashes. It is only ever
// one the server returned or one computed from bytes the server sent.

import * as A from '@automerge/automerge'
import type { PageSession } from '@theorem/automerge-editorjs'
import { decodeHeads, encodeHeads } from '@theorem/automerge-editorjs'
import type { SyncDomainAdapter, SyncScope } from '../adapter'
import { withTransport } from '../adapter'
import { fromBase64, toBase64 } from '../base64'
import { codedError } from '../document-transport'
import type { DocumentTransport } from '../document-transport'

export interface PageAdapterOptions {
  scope: SyncScope
  /** The resource these records are for: the document's id. */
  recordId: string
  /** The live page this adapter reads and applies to. */
  session: PageSession
}

type AnyDoc = A.Doc<unknown>

const cursorOfHeads = (heads: A.Heads): string => toBase64(encodeHeads(heads))

/** The cursor the server holds for exactly these bytes: the heads of the page they encode. */
export function pageCursor(bytes: Uint8Array): string {
  return cursorOfHeads(A.getHeads(A.load<unknown>(bytes)))
}

/** Whether a document still waits for changes it was given the dependants of. */
const waiting = (doc: AnyDoc): boolean => A.getMissingDeps(doc, []).length > 0

function foldInto(base: string | undefined, payloads: string[]): AnyDoc {
  let doc: AnyDoc = base === undefined ? A.init<unknown>() : A.load<unknown>(fromBase64(base))
  for (const payload of payloads) {
    const bytes = fromBase64(payload)
    if (bytes.length === 0) continue
    doc = A.loadIncremental(doc, bytes)
  }
  if (waiting(doc)) {
    throw codedError(
      'pending_dependency',
      'A stored batch depends on changes this device does not hold',
    )
  }
  return doc
}

function since(doc: AnyDoc, cursor: string | undefined, behind: string) {
  if (cursor === undefined) {
    return { payload: toBase64(A.save(doc)), cursorAfter: cursorOfHeads(A.getHeads(doc)) }
  }
  const heads = decodeHeads(fromBase64(cursor))
  // Exporting past heads this copy does not hold would leave the batch short of what it claims to follow.
  if (!A.hasHeads(doc, heads)) throw codedError('document_behind_cursor', behind)
  return {
    payload: toBase64(A.saveSince(doc, heads)),
    cursorAfter: cursorOfHeads(A.getHeads(doc)),
  }
}

export function createPageAdapter(
  options: PageAdapterOptions,
  transport: DocumentTransport,
): SyncDomainAdapter<Uint8Array> {
  const { session } = options
  const restore = async (payload: string) => {
    session.importRemote(fromBase64(payload))
    if (waiting(session.doc as AnyDoc)) {
      throw codedError(
        'history_pending',
        'The kept copy does not hold the whole history its page needs',
      )
    }
  }

  return withTransport(
    {
      scope: options.scope,
      recordId: options.recordId,
      kind: 'crdt',
      snapshot: async () => toBase64(session.save()),
      restore,
      applyCheckpoint: async (base, cursor) => {
        // Another tab of this device got further: join its copy, as inbound bytes.
        if (!A.hasHeads(session.doc as AnyDoc, decodeHeads(fromBase64(cursor)))) await restore(base)
      },
      cursor: () => cursorOfHeads(session.heads()),
      pending: async (cursor) =>
        since(
          session.doc as AnyDoc,
          cursor,
          'The open page is behind the state its sync head records; restore it before pushing',
        ),
      delivery: async (base, payloads, cursor) =>
        since(
          foldInto(base, payloads),
          cursor,
          'The stored copy is behind the cursor its head records; restore it before pushing',
        ),
      fold: async (base, payloads) => toBase64(A.save(foldInto(base, payloads))),
      applyRemote: async (update) => {
        session.importRemote(update)
        if (!waiting(session.doc as AnyDoc)) return
        const whole = await transport.bootstrap()
        if (whole.remote === undefined) {
          throw codedError(
            'bootstrap_unavailable',
            'The page has no state to read, so its history could not be completed',
          )
        }
        session.importRemote(whole.remote)
        if (waiting(session.doc as AnyDoc)) {
          throw codedError(
            'history_pending',
            'This page is missing history the server no longer holds; deciding what its local changes become is a product decision (D8)',
          )
        }
      },
    },
    transport,
  )
}
