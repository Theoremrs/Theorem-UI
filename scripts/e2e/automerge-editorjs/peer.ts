// SOURCING: `src/lib/sync/automerge` (`createPageAdapter`, `pageCursor`), `src/lib/sync/document-transport.ts`
// (`createDocumentTransport`, given a page's cursor), and `@theorem/automerge-editorjs`'s `PageSession`.
//
// One live peer of a page: the app's sync adapter and transport over the real routes, driven by a small
// explicit loop (pull, apply, push, on a conflict pull and push again) instead of the durable sync core.
// The core's outbox, coalescing and crash recovery are not exercised here (that is AT-NC-09's OPFS row);
// what is exercised is every byte a page sends and takes, through the server that admits it.

import { createPageAdapter, pageCursor } from '../../../src/lib/sync/automerge/adapter'
import { createDocumentTransport } from '../../../src/lib/sync/document-transport'
import type { SyncRefusal, SyncRevision } from '../../../src/lib/sync/adapter'
import { PageSession, loadPage } from '../../../packages/automerge-editorjs/src/index.ts'
import { SCHEMA, documentClient } from './routes'

export interface PeerStatus {
  pushes: number
  pulls: number
  conflicts: number
  refusals: SyncRefusal[]
}

export async function openPeer(
  client: ReturnType<typeof documentClient>,
  documentId: string,
  actor: string,
) {
  const transport = createDocumentTransport({
    documentId,
    schema: SCHEMA,
    routes: client.routes,
    csrf: client.csrf,
    cursorOf: pageCursor,
  })
  const head = await transport.bootstrap()
  if (head.remote === undefined) throw new Error('the page has no state to read')
  const session = new PageSession(loadPage(head.remote, actor))
  const adapter = createPageAdapter(
    { scope: { account: actor, tenant: 'pages-e2e' }, recordId: documentId, session },
    transport,
  )
  let accepted: string = head.cursor
  let revision: SyncRevision | undefined = head.revision
  const status: PeerStatus = { pushes: 0, pulls: 0, conflicts: 0, refusals: [] }

  async function pull(): Promise<void> {
    const answer = await adapter.pull({ since: accepted })
    status.pulls += 1
    if (answer.remote !== undefined) await adapter.applyRemote(answer.remote)
    accepted = answer.cursor
    if (answer.revision !== undefined) revision = answer.revision
  }

  /** Send what the server does not hold. Returns the refusal when the server refused it. */
  async function push(): Promise<SyncRefusal | undefined> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const pending = await adapter.pending(accepted)
      if (pending.cursorAfter === accepted) return undefined
      try {
        const result = await adapter.push({
          key: crypto.randomUUID(),
          payload: pending.payload,
          cursorAfter: pending.cursorAfter,
          expected: revision,
        })
        status.pushes += 1
        accepted = result.cursor
        revision = result.revision ?? revision
        return undefined
      } catch (error) {
        const refusal = adapter.classify(error, 'push')
        if (refusal.class === 'conflict') {
          status.conflicts += 1
          await pull()
          continue
        }
        status.refusals.push(refusal)
        return refusal
      }
    }
    throw new Error('push kept conflicting')
  }

  /** Send raw bytes as a transaction on the current head, outside the session: refusal probes. */
  async function pushRaw(bytes: Uint8Array): Promise<(SyncRefusal & { detail?: string; admission?: string }) | undefined> {
    try {
      const result = await adapter.push({
        key: crypto.randomUUID(),
        payload: btoa(String.fromCharCode(...bytes)),
        cursorAfter: accepted,
        expected: revision,
      })
      revision = result.revision ?? revision
      return undefined
    } catch (error) {
      // A page admission refusal keeps `code: projection_mismatch` and names its reason in
      // `admission` (servers before it carried the reason only in `detail`, as
      // `page_admission[<code>]`). The probe keeps both as evidence.
      const body = (error as { body?: { detail?: unknown; admission?: unknown } }).body
      const detail = typeof body?.detail === 'string' ? body.detail : undefined
      const admission =
        typeof body?.admission === 'string'
          ? body.admission
          : detail?.match(/^page_admission\[([a-z_]+)\]/)?.[1]
      return { ...adapter.classify(error, 'push'), detail, admission }
    }
  }

  return {
    session,
    status,
    pull,
    push,
    pushRaw,
    revision: () => revision,
    cursor: () => accepted,
  }
}

export type Peer = Awaited<ReturnType<typeof openPeer>>
