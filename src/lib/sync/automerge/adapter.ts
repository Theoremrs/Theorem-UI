// SOURCING: ../adapter.ts (the `SyncDomainAdapter` seam and `withTransport`, the
// `crdt` payload contract), ../document-transport.ts (the same typed
// `/api/documents/v2` routes, given a page's cursor through `cursorOf`), `@theorem/automerge-editorjs`'s
// `PageSession` and head cursor (`encodeHeads`: sorted 32-byte change hashes, the Rust page's
// `PageDoc::encode_heads`), and `@automerge/automerge` 3.5.0-nteract.1 (`save`, `saveSince`, `load`,
// `loadIncremental`, `getHeads`, `hasHeads`, `getMissingDeps`).
//
// A page (`automerge/1`) as the core's `crdt` payload kind. The rules:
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

const MAGIC = [0x85, 0x6f, 0x4a, 0x83]

/**
 * The chunks of Automerge bytes: magic, checksum, a type byte and a length, then the body. Null when the bytes
 * hold anything but change chunks (a whole document is not a change), or are not well formed.
 */
export function changeChunks(bytes: Uint8Array): Uint8Array[] | null {
  const chunks: Uint8Array[] = []
  let at = 0
  while (at < bytes.length) {
    if (bytes.length - at < 10 || MAGIC.some((byte, i) => bytes[at + i] !== byte)) return null
    const type = bytes[at + 8] as number
    if (type !== 1 && type !== 2) return null
    let length = 0
    let shift = 0
    let end = at + 9
    for (;;) {
      const byte = bytes[end]
      if (byte === undefined || shift > 28) return null
      end += 1
      length += (byte & 0x7f) * 2 ** shift
      shift += 7
      if ((byte & 0x80) === 0) break
    }
    if (end + length > bytes.length) return null
    chunks.push(bytes.slice(at, end + length))
    at = end + length
  }
  return chunks
}

const joinChunks = (chunks: Uint8Array[]): Uint8Array => {
  const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let at = 0
  for (const chunk of chunks) {
    joined.set(chunk, at)
    at += chunk.length
  }
  return joined
}

/** What one push of changes since a cursor carries. */
export interface PushOfChanges {
  bytes: Uint8Array
  /** The heads of the page once exactly these changes are on it. */
  heads: A.Heads
  /** How many changes the bytes carry, and the hashes of them. */
  parts: number
  hashes: Set<string>
  /** Changes after these are still unsent. */
  more: boolean
}

/**
 * The first changes a document holds since `since`, up to `limit`, ending before the first change that writes the
 * `kind` of a block an earlier change of the push wrote (or made). The server judges a push by the block's kind
 * at its end: a field written while the block was of another kind (a list's `style`, a heading's `level`), then
 * the kind changed again or undone, is "undeclared" for the kind it ends as, though each change is legal alone
 * and in order. So such a change starts the next push, and the server judges each on its own final state. A push
 * of fewer than two changes, or one that cannot be read, is sent whole, without reading a change.
 */
export function deliverSince(doc: AnyDoc, since: A.Heads, limit?: number): PushOfChanges {
  const bytes = A.saveSince(doc, since)
  const whole = (): PushOfChanges => ({ bytes, heads: A.getHeads(doc), parts: 0, hashes: new Set(), more: false })
  const chunks = changeChunks(bytes)
  if (chunks === null || chunks.length < 2) return { ...whole(), parts: chunks?.length ?? 0 }
  let infos: A.DecodedChange[]
  try {
    infos = chunks.map((chunk) => A.decodeChange(chunk))
  } catch {
    return whole()
  }
  const most = Math.max(1, limit ?? infos.length)
  const written = new Set<string>()
  let taken = 0
  for (const info of infos) {
    if (taken >= most) break
    const kinds = info.ops.filter((op) => op.key === 'kind' && op.action === 'set').map((op) => op.obj)
    if (taken > 0 && kinds.some((obj) => written.has(obj))) break
    for (const obj of kinds) written.add(obj)
    taken += 1
  }
  if (taken === infos.length) return { ...whole(), parts: taken, hashes: new Set(infos.map((info) => info.hash)) }
  const prefix = infos.slice(0, taken)
  const hashes = new Set(prefix.map((info) => info.hash))
  const covered = new Set(prefix.flatMap((info) => info.deps))
  const heads = [...new Set([...since, ...hashes])].filter((hash) => !covered.has(hash)).sort()
  return { bytes: joinChunks(chunks.slice(0, taken)), heads, parts: taken, hashes, more: true }
}

/** How many leading stored batches the changes of a push carry in full (a batch that cannot be read ends it). */
function coveredBatches(payloads: string[], hashes: Set<string>): number {
  let covers = 0
  for (const payload of payloads) {
    const chunks = changeChunks(fromBase64(payload))
    if (chunks === null) break
    try {
      if (!chunks.every((chunk) => hashes.has(A.decodeChange(chunk).hash))) break
    } catch {
      break
    }
    covers += 1
  }
  return covers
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
      delivery: async (base, payloads, cursor, limit) => {
        const doc = foldInto(base, payloads)
        // A page the server holds nothing of is sent whole: there is no cursor to judge changes from.
        if (cursor === undefined) return since(doc, cursor, '')
        const heads = decodeHeads(fromBase64(cursor))
        // Exporting past heads this copy does not hold would leave the batch short of what it claims to follow.
        if (!A.hasHeads(doc, heads)) {
          throw codedError(
            'document_behind_cursor',
            'The stored copy is behind the cursor its head records; restore it before pushing',
          )
        }
        const push = deliverSince(doc, heads, limit)
        return {
          payload: toBase64(push.bytes),
          cursorAfter: cursorOfHeads(push.heads),
          ...(push.parts > 0 ? { parts: push.parts } : {}),
          ...(push.more ? { more: true, covers: coveredBatches(payloads, push.hashes) } : {}),
        }
      },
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
