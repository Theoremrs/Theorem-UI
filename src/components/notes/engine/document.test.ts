// SOURCING: the mounted note's own save path -- ./document over the shared sync
// core (`@/lib/sync` `createSync`, the Automerge page adapter and the shared
// Documents v2 transport), against ./test-pages' authority (the SDK's own
// request and answer types over a real Automerge page, with revisions whose
// content digests are the `sha256:` of the bytes they state) and
// `@/lib/workbench/layout/test-storage`' device (an in-memory database behind
// the account store).
//
// What these cases are for: the differences a person can see. An edit is on the
// device before the note says so; an edit made while the authority is
// unreachable is still there after a reload and goes out once when it is
// reachable; another client's edit arrives without being pushed back; a refusal
// is kept and never retried on its own; and a device that could not keep the
// work never says `saved`.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Node } from '@rustyreddb/browser'
import { waitFor } from '../../../../test/workspace'
import * as A from '@automerge/automerge'
import { decodeHeads } from '@theorem/automerge-editorjs'
import type { PageRoot } from '@theorem/automerge-editorjs'
import type { SyncScope } from '@/lib/sync'
import { contentDigest } from '@/lib/theorem/note-canonical'
import { fromBase64, toBase64 } from '@/lib/sync/base64'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { domError, memoryDatabase } from '@/lib/workbench/layout/test-storage'
import type { MemoryDatabase } from '@/lib/workbench/layout/test-storage'
import {
  NoteEngineDocument,
  closeEngineDocuments,
  openEngineDocument,
  settleClosedEngineNote,
} from './document'
import type { EngineDocumentDeps } from './document'
import { SCHEMA, blockText, pagesServer, pageWithParagraph } from './test-pages'
import type { PagesServer } from './test-pages'

const DOCUMENT = 'note-engine-1'
const BLOCK = 'b'
const SCOPE: SyncScope = { account: 't1:p1', tenant: 't1' }

/** One device: the account's database, which survives a reload. */
interface Device {
  readonly nodes: Map<string, Node>
  readonly database: MemoryDatabase
}

function device(): Device {
  const nodes = new Map<string, Node>()
  return { nodes, database: memoryDatabase(nodes) }
}

/** The authority: one note's page, as the routes answer for it. */
interface Authority {
  readonly server: PagesServer
  /** The head the note opens at: the bytes a push is folded on. */
  readonly openedAt: Uint8Array
  /** The note's paragraph block. */
  readonly block: string
}

function authority(text = 'Body'): Authority {
  const server = pagesServer({
    documentId: DOCUMENT,
    contentDigest: true,
    page: pageWithParagraph(BLOCK, text),
  })
  // One revision for the seed, as the authority would have moved it.
  server.position = 1n
  return {
    server,
    openedAt: A.save(server.doc),
    block: BLOCK,
  }
}

/** How one note is mounted: its routes, its device, its scope, and what it reported. */
interface Mounted {
  readonly deps: EngineDocumentDeps
  readonly statuses: string[]
  readonly committed: { count: number }
}

function mounted(
  here: Authority,
  where: Device,
  scope: SyncScope = SCOPE,
): Mounted {
  const statuses: string[] = []
  const committed = { count: 0 }
  return {
    statuses,
    committed,
    deps: {
      // The one fake serves both halves the app's own client serves: the
      // session's `snapshot` and the sync core's `updates`/`transact`.
      sync: {
        routes: here.server,
        store: (account) =>
          createLocalStore({
            directory: account,
            account,
            open: async () => where.database,
          }),
        scope: async () => scope,
      },
      csrfToken: async () => here.server.csrf,
      status: (_documentId, status) => {
        statuses.push(status)
      },
      onCommitted: () => {
        committed.count += 1
      },
    },
  }
}

/** Every transaction the authority was asked for, in order. */
const transacts = (here: Authority) =>
  here.server.calls.flatMap((call) =>
    call.method === 'transact' ? [call.request] : [],
  )

const calls = (here: Authority, method: 'get' | 'snapshot' | 'updates') =>
  here.server.calls.filter((call) => call.method === method).length

const nodesOf = (where: Device, prefix: string) =>
  [...where.nodes.keys()].filter((id) => id.startsWith(prefix))

/** The device's record for this note. */
const headOf = (where: Device) => {
  const [id] = nodesOf(where, 'theorem-sync:head:')
  if (id === undefined) throw new Error('the device holds no head for the note')
  return where.nodes.get(id)!
}

/** The note's own text, in the authority's page. */
const serverText = (here: Authority) => blockText(here.server.doc, here.block)

/** The note's own text, as the open page holds it. */
const documentText = (document: NoteEngineDocument) =>
  blockText(document.session.doc, BLOCK)

/** One edit at the end of the note's paragraph, as the editor commits it. */
function type(document: NoteEngineDocument, text: string): void {
  const at = blockText(document.session.doc, BLOCK).length
  document.session.insertText(BLOCK, at, text)
}

/** Another client appends to the note's paragraph, straight on the authority. */
function otherClient(here: Authority, text: string): void {
  here.server.write(here.block, text)
}

/** The page a payload produces when applied to the head it was folded on. */
function appliedTo(payload: string, on: Uint8Array) {
  return A.loadIncremental(A.load<PageRoot>(on), fromBase64(payload))
}

beforeEach(async () => {
  await closeEngineDocuments()
})

afterEach(async () => {
  await closeEngineDocuments()
})

describe('a note opened over Documents v2', () => {
  test('opens from the authority once, and a pane session reuses the open document', async () => {
    const here = authority()
    const note = mounted(here, device())
    const first = await openEngineDocument(DOCUMENT, note.deps)
    expect(calls(here, 'snapshot')).toBe(1)
    expect(documentText(first)).toBe('Body')

    const again = await openEngineDocument(DOCUMENT, note.deps)
    expect(again).toBe(first)
    expect(calls(here, 'snapshot')).toBe(1)

    // The last pane to let go closes it; the next ask opens again.
    await first.retain()()
    const third = await openEngineDocument(DOCUMENT, note.deps)
    expect(third).not.toBe(first)
    expect(calls(here, 'snapshot')).toBe(2)
  })
})

describe('a page that is not the one the server named', () => {
  /** Leave a valid copy on the device, then answer the next open with `canonical`. */
  async function reopened(
    canonical: { bytesBase64: string; size: number },
    digest?: string,
  ) {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const first = await NoteEngineDocument.open(DOCUMENT, note.deps)
    first.retain()
    first.dispose()

    const snapshot = here.server.snapshot.bind(here.server)
    here.server.snapshot = async (request) => {
      const answer = await snapshot(request)
      return {
        ...answer,
        summary: {
          ...answer.summary,
          revision: {
            ...answer.summary.revision,
            ...(digest === undefined ? {} : { contentDigest: digest }),
          },
        },
        canonical: {
          placement: 'inline',
          bytesBase64: canonical.bytesBase64,
          size: canonical.size,
          digest: digest ?? answer.summary.revision.contentDigest,
        },
      }
    }
    return { here, note }
  }

  test('refuses bytes that do not match the revision, even with a device copy', async () => {
    const { here, note } = await reopened(
      {
        bytesBase64: toBase64(A.save(pageWithParagraph(BLOCK, 'Body'))),
        size: A.save(pageWithParagraph(BLOCK, 'Body')).length,
      },
      'sha256:0000',
    )
    await expect(NoteEngineDocument.open(DOCUMENT, note.deps)).rejects.toThrow(
      'do not match their revision',
    )
    expect(here.server.calls.some((call) => call.method === 'transact')).toBe(
      false,
    )
  })

  test('refuses empty canonical bytes instead of founding a new page', async () => {
    const { note } = await reopened({ bytesBase64: '', size: 0 })
    await expect(NoteEngineDocument.open(DOCUMENT, note.deps)).rejects.toThrow()
  })

  test('refuses malformed Automerge bytes instead of using the device copy', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4])
    const { note } = await reopened({
      bytesBase64: toBase64(bytes),
      size: bytes.length,
    })
    await expect(NoteEngineDocument.open(DOCUMENT, note.deps)).rejects.toThrow()
  })

  test('refuses a valid Automerge document that is not a theorem.page', async () => {
    const foreign = A.save(
      A.change(A.init<Record<string, unknown>>(), (draft) => {
        draft.kind = 'not a page'
      }),
    )
    const { note } = await reopened(
      { bytesBase64: toBase64(foreign), size: foreign.length },
      await contentDigest(foreign),
    )
    await expect(NoteEngineDocument.open(DOCUMENT, note.deps)).rejects.toThrow(
      'not a theorem.page document',
    )
  })
})

describe('a save is the bytes this note authored', () => {
  test('the edit is on the device first, then one coalesced delta against the head', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    // From the edit on: what the chip said before it was the open note's.
    note.statuses.length = 0

    type(document, ' text')
    await document.flush()

    // The device holds the batch, and the note is saved only once the authority
    // has it: the chip goes through saving and edited before that.
    expect(note.statuses).toContain('saving')
    expect(note.statuses.slice(0, -1)).not.toContain('saved')
    expect(note.statuses.at(-1)).toBe('saved')
    expect(document.state().status).toBe('idle')
    expect(document.dirty).toBe(false)
    // The accepted batch is not left beside the head: it is folded into the
    // device's recoverable copy in the same commit that retires it.
    expect(headOf(where).properties.status).toBe('idle')
    expect(typeof headOf(where).properties.baseB64).toBe('string')

    const [pushed] = transacts(here)
    expect(pushed?.expectedRevision).toMatchObject({ position: 1n })
    expect(pushed?.['If-Match']).toBe('1')
    expect(pushed?.['X-CSRF-Token']).toBe(here.server.csrf)
    // One coalesced delta, not one entry per keystroke.
    const updates = pushed?.updatesBase64.map(fromBase64) ?? []
    expect(updates).toHaveLength(1)
    // A delta, not the document: on its own it depends on history it does not
    // carry, which is what the head it names is for.
    const alone = A.loadIncremental(A.init<PageRoot>(), updates[0]!)
    expect(A.getMissingDeps(alone, []).length).toBeGreaterThan(0)
    // Replayed on the head it was folded on, it produces exactly the edit.
    const head = appliedTo(pushed!.updatesBase64[0]!, here.openedAt)
    expect(blockText(head, here.block)).toBe('Body text')
    expect(serverText(here)).toBe('Body text')
    expect(note.committed.count).toBeGreaterThan(0)
  })

  test('a save with nothing authored sends nothing', async () => {
    const here = authority()
    const note = mounted(here, device())
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    await document.flush()
    expect(transacts(here)).toHaveLength(0)
    // The head this device read is kept as its copy's base; nothing is held and
    // nothing was sent.
    expect(document.state().status).toBe('idle')
    expect(document.dirty).toBe(false)
  })
})

describe('work taken while the authority was unreachable', () => {
  test('survives a reload and goes out once when the note is opened again', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const first = await openEngineDocument(DOCUMENT, note.deps)
    first.retain()

    // The authority cannot be reached for this cycle.
    here.server.down = true
    type(first, ' X')
    await first.flush()

    // The transaction was attempted and never landed.
    expect(here.server.applied).toHaveLength(0)
    expect(here.server.keys.size).toBe(0)
    expect(first.state().status).toBe('uncertain')
    expect(note.statuses.at(-1)).toBe('pending')
    expect(first.dirty).toBe(true)
    // What the device kept: the head and the batch it holds.
    expect(nodesOf(where, 'theorem-sync:head:')).toHaveLength(1)
    expect(nodesOf(where, 'theorem-sync:seg:')).not.toHaveLength(0)

    // The app closes. A new session opens the note from the authority's head and
    // puts the device's copy back into it before anything is asked for.
    first.dispose()
    here.server.down = false
    const second = await NoteEngineDocument.open(DOCUMENT, note.deps)
    expect(second.state().recovered).toBe(true)
    expect(documentText(second)).toBe('Body X')

    // Nothing was sent by the reload; the first cycle of the new session is what
    // delivers it, and it lands once.
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    // One delivery landed, whatever a failed attempt before the reload cost.
    expect(here.server.applied).toHaveLength(1)
    expect(here.server.keys.size).toBe(1)
    expect(second.state().status).toBe('idle')
    expect(note.statuses.at(-1)).toBe('saved')
  })

  test('reopens a coalesced copy with unpushed changes while offline', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const first = await NoteEngineDocument.open(DOCUMENT, note.deps)
    first.retain()
    type(first, ' X')
    await first.flush()
    expect(serverText(here)).toBe('Body X')

    // Offline, the next edit is held. Coalescing folds it into the device's
    // base while the revision stays at the last accepted one, so the base is
    // not the bytes the server's digest names. (A frozen push would refuse to
    // fold, so this coalesces the held batch before any cycle freezes it.)
    here.server.down = true
    type(first, ' Y')
    await waitFor(() => first.state().segments.count > 0)
    await (
      first as unknown as {
        sync: { coalesce: () => Promise<unknown> }
      }
    ).sync.coalesce()
    expect(first.state().segments.count).toBe(0)
    expect(first.state().status).toBe('pending')
    first.dispose()

    // The reopen is the device's copy: it decodes, it holds the accepted head,
    // and it keeps the unpushed edit. It is not rejected for failing a byte
    // comparison against the server's revision.
    const second = await NoteEngineDocument.open(DOCUMENT, note.deps)
    expect(documentText(second)).toBe('Body X Y')
    expect(second.state().recovered).toBe(true)

    here.server.down = false
    await new Promise((resolve) => setTimeout(resolve, 600))
    await second.flush()
    expect(serverText(here)).toBe('Body X Y')
    expect(second.state().status).toBe('idle')
  })

  test('is retried before the later work that depends on it, and only then said to be saved', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()

    where.database.failWrite = domError('QuotaExceededError', 'quota')
    type(document, ' X')
    await document.flush()

    // The bytes are in this tab's memory and nowhere else: not saved, and the
    // record holds nothing for them.
    expect(document.state().segments.count).toBe(0)
    expect(note.statuses.at(-1)).toBe('error')

    // The device is well again and the note is typed in. The later batch depends
    // on the bytes the device could not keep, so it is written only after the
    // earlier batch is retried: the authority never sees the later work without
    // the earlier, and the note is saved only once both are there.
    where.database.failWrite = undefined
    type(document, ' Y')
    await document.flush()
    expect(serverText(here)).toBe('Body X Y')
    expect(note.statuses.at(-1)).toBe('saved')
    expect(document.state().status).toBe('idle')
    expect(document.state().segments.count).toBe(0)
  })
})

describe('work the device could not keep', () => {
  test('stays in the session after the last pane closes, blocks Trash, and is retried on reopen', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const first = await openEngineDocument(DOCUMENT, note.deps)
    const release = first.retain()

    // The store refuses the edit: it exists only in this session now.
    where.database.failWrite = domError('QuotaExceededError', 'quota')
    type(first, ' X')
    await first.flush()
    expect(note.statuses.at(-1)).toBe('error')

    // The last pane goes away. The edit is not on the device, so the document
    // must not be disposed with it.
    await release()
    await expect(settleClosedEngineNote(DOCUMENT, note.deps)).rejects.toThrow()
    expect(serverText(here)).toBe('Body')

    // Reopening finds the same session and its unsaved edit.
    const reopened = await openEngineDocument(DOCUMENT, note.deps)
    expect(reopened).toBe(first)
    expect(documentText(reopened)).toBe('Body X')

    // The store takes the edit now; settlement delivers it and Trash may go on.
    where.database.failWrite = undefined
    await settleClosedEngineNote(DOCUMENT, note.deps)
    expect(serverText(here)).toBe('Body X')
    expect(note.statuses.at(-1)).toBe('saved')
  })
})

describe('the head moved under the note', () => {
  test('the other writer is pulled and merged, the retry names the new head, and only this note’s bytes go out', async () => {
    const here = authority()
    const note = mounted(here, device())
    const document = await NoteEngineDocument.open(DOCUMENT, note.deps)

    type(document, ' a')
    await document.flush()
    // The head this note's next edit is based on, as the authority has it now.
    const basedOn = A.save(here.server.doc)

    // Another client commits while this one is idle, and this one keeps typing.
    otherClient(here, ' Z')
    type(document, ' b')
    await document.flush()

    // The conflict was pulled, merged into the live note, and retried.
    expect(documentText(document)).toContain('Z')
    expect(documentText(document)).toContain('b')
    expect(serverText(here)).toContain('Z')
    expect(serverText(here)).toContain('b')

    const pushed = transacts(here)
    // The delivery the head refused and the retry: a conflict never reuses a key.
    expect(pushed.length).toBe(3)
    expect(pushed[1]?.idempotencyKey).not.toBe(pushed[2]?.idempotencyKey)
    // The retry names the head it pulled, not the one it had.
    expect(pushed[2]?.expectedRevision).toMatchObject({ position: 3n })
    // And it carries this note's ops only: the other writer's bytes, just
    // applied to the live page, are not sent back.
    const carried = appliedTo(pushed[2]!.updatesBase64[0]!, basedOn)
    expect(blockText(carried, here.block)).not.toContain('Z')
    expect(blockText(carried, here.block)).toContain('b')
    expect(document.state().status).toBe('idle')
  })
})

describe('two clients of one note', () => {
  test('see each other’s edits, and neither pushes the other’s bytes back', async () => {
    const here = authority()
    const mine = mounted(here, device())
    const theirs = mounted(here, device())
    const a = await NoteEngineDocument.open(DOCUMENT, mine.deps)
    const b = await NoteEngineDocument.open(DOCUMENT, theirs.deps)

    type(a, 'x')
    await a.flush()
    expect(serverText(here)).toBe('Bodyx')

    // The second client's head is stale: it pulls the first client's bytes,
    // merges them and retries on the head it pulled.
    type(b, 'y')
    await b.flush()
    // Both typed at the end of the same paragraph, so the merge order of the
    // two characters is the CRDT's; that both are here is what matters.
    const merged = serverText(here)
    expect(merged).toHaveLength('Body'.length + 2)
    expect(merged).toContain('x')
    expect(merged).toContain('y')
    expect(documentText(b)).toBe(merged)

    // The first client reads the head it has nothing to push to, and the second
    // client's work arrives -- inbound, through the import path.
    await a.refresh()
    expect(documentText(a)).toBe(merged)

    // Reading does not send: two deliveries landed, one from each client, and
    // neither carries the other's bytes.
    expect(here.server.applied).toHaveLength(2)
    expect(
      blockText(appliedTo(here.server.applied[0]!, here.openedAt), here.block),
    ).toBe('Bodyx')
    expect(a.state().status).toBe('idle')
    expect(b.state().status).toBe('idle')
    expect(a.dirty).toBe(false)
    expect(b.dirty).toBe(false)
  })
})

describe('material the authority will not hold', () => {
  test('is kept whole, reported as not saved, and never sent again on its own', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await NoteEngineDocument.open(DOCUMENT, note.deps)

    type(document, ' Q')
    here.server.refuse = {
      code: 'schema_unsupported',
      status: 422,
      title: 'This build cannot hold that block',
    }
    await document.flush()

    expect(document.state().status).toBe('refused')
    expect(document.state().refused).toMatchObject({
      code: 'schema_unsupported',
    })
    expect(note.statuses.at(-1)).toBe('error')
    // Nothing accepted: the note is not saved, and what was refused is kept
    // whole beside the head for its owner to decide about.
    expect(serverText(here)).toBe('Body')
    expect(nodesOf(where, 'theorem-sync:refused:')).toHaveLength(1)
    expect(nodesOf(where, 'theorem-sync:seg:')).not.toHaveLength(0)

    const sent = transacts(here).length
    await document.flush()
    expect(transacts(here)).toHaveLength(sent)
    expect(document.state().status).toBe('refused')

    // The person keeps typing. Those batches depend on what was refused, so they
    // are kept on the device beside the refusal and the note keeps saying it is
    // not saved -- the refusal is not laundered into `pending` and nothing is
    // re-sent.
    type(document, ' more')
    await document.flush()
    expect(document.state().status).toBe('refused')
    expect(document.state().segments.count).toBeGreaterThan(1)
    expect(transacts(here)).toHaveLength(sent)
    expect(note.statuses.at(-1)).toBe('error')
    expect(serverText(here)).toBe('Body')
  })

  test('a session that has ended is refused, not retried', async () => {
    const here = authority()
    const note = mounted(here, device())
    const document = await NoteEngineDocument.open(DOCUMENT, note.deps)

    type(document, ' R')
    here.server.refuse = {
      code: 'signed_out',
      status: 403,
      title: 'Your session has ended',
    }
    await document.flush()

    expect(document.state().status).toBe('refused')
    expect(note.statuses.at(-1)).toBe('error')
    expect(serverText(here)).toBe('Body')
  })
})

describe('the open documents belong to one account', () => {
  test('another account opens its own, and the previous one is put down', async () => {
    const here = authority()
    const mine = await openEngineDocument(
      DOCUMENT,
      mounted(here, device(), { account: 't1:p1', tenant: 't1' }).deps,
    )
    mine.retain()
    type(mine, ' mine')

    const other = await openEngineDocument(
      DOCUMENT,
      mounted(here, device(), { account: 't2:p9', tenant: 't2' }).deps,
    )
    expect(other).not.toBe(mine)

    // Nothing read under the account left behind is used by the new one: the
    // document that was open stops answering rather than pushing its work under
    // somebody else's session.
    const sent = transacts(here).length
    await mine.flush()
    expect(transacts(here)).toHaveLength(sent)

    // The account that is signed in keeps reusing its own document.
    expect(
      await openEngineDocument(
        DOCUMENT,
        mounted(here, device(), { account: 't2:p9', tenant: 't2' }).deps,
      ),
    ).toBe(other)
  })
})

describe('the schema this note saves under', () => {
  test('is the canonical document schema', () => {
    expect(SCHEMA).toBe('theorem-document/2')
  })
})

describe('a refused note keeps its material through a read', () => {
  test('another client’s work is not read over what the authority refused', async () => {
    const here = authority()
    const note = mounted(here, device())
    const document = await NoteEngineDocument.open(DOCUMENT, note.deps)

    type(document, ' Q')
    here.server.refuse = {
      code: 'schema_unsupported',
      status: 422,
      title: 'This build cannot hold that block',
    }
    await document.flush()
    expect(document.state().status).toBe('refused')
    const sent = transacts(here).length

    // The interval read finds the authority moved; the refusal stands, and the
    // material is not re-sent by the read that found it.
    otherClient(here, ' Z')
    await document.refresh()
    expect(document.state().status).toBe('refused')
    expect(documentText(document)).not.toContain('Z')
    await document.flush()
    expect(transacts(here)).toHaveLength(sent)
  })
})

describe('a note this device already has', () => {
  test('opens from the device while the authority cannot be reached at all', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const first = await NoteEngineDocument.open(DOCUMENT, note.deps)
    first.retain()
    type(first, ' X')
    await first.flush()
    expect(serverText(here)).toBe('Body X')
    first.dispose()

    // The authority answers nothing: not the head, not the snapshot.
    here.server.down = true
    const second = await NoteEngineDocument.open(DOCUMENT, note.deps)
    // The note is drawn from the copy this device kept, at the revision it was
    // read at -- no read of the authority answered, and the open still resolved.
    expect(documentText(second)).toBe('Body X')
    expect(second.state().recovered).toBe(true)
    expect(second.state()).toMatchObject({ status: 'idle' })

    // And it is editable while the authority is still unreachable: the edit is on
    // the device and the note says it is not saved.
    type(second, ' Y')
    await second.flush()
    expect(here.server.applied).toHaveLength(1)
    expect(second.dirty).toBe(true)
    expect(note.statuses.at(-1)).toBe('pending')

    // Reachable again: the frozen bytes wait out the core's backoff for the
    // answer that was lost, and then go out once.
    here.server.down = false
    await new Promise((resolve) => setTimeout(resolve, 600))
    await second.flush()
    expect(serverText(here)).toBe('Body X Y')
    expect(second.state().status).toBe('idle')
    expect(note.statuses.at(-1)).toBe('saved')
  })

  test('is not shown when the authority refuses the read', async () => {
    const here = authority()
    const note = mounted(here, device())
    const first = await NoteEngineDocument.open(DOCUMENT, note.deps)
    type(first, ' X')
    await first.flush()
    first.dispose()
    expect(here.server.applied).toHaveLength(1)

    // The copy exists on this device. A refusal is still the authority's answer
    // about this person, and a copy is not a way around it.
    for (const [code, status] of [
      ['signed_out', 401],
      ['forbidden', 403],
      ['not_found', 404],
    ] as const) {
      here.server.refuseRead = { code, status, title: code }
      await expect(
        NoteEngineDocument.open(DOCUMENT, note.deps),
      ).rejects.toThrow()
    }
  })
})

describe('a pane of an account that was left behind', () => {
  test('a pending close cannot hand a stale opener the next account’s note', async () => {
    const here = authority()
    const first = await openEngineDocument(
      DOCUMENT,
      mounted(here, device()).deps,
    )
    const release = first.retain()
    const transact = here.server.transact.bind(here.server)
    let resume!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    let entered!: () => void
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    here.server.transact = async (request) => {
      entered()
      await gate
      return transact(request)
    }
    type(first, ' pending')
    const closing = release()
    await started

    const stale = mounted(authority('stale'), device(), {
      tenant: 't2',
      account: 't2:p2',
    })
    const current = mounted(authority('current'), device(), {
      tenant: 't3',
      account: 't3:p3',
    })
    const oldOpen = openEngineDocument(DOCUMENT, stale.deps)
    // Let the second account claim the cache and wait for the first close.
    await Bun.sleep(0)
    const newOpen = openEngineDocument(DOCUMENT, current.deps)
    resume()
    await closing
    await expect(oldOpen).rejects.toThrow('account changed')
    const opened = await newOpen
    expect(documentText(opened)).toBe('current')
    expect(await openEngineDocument(DOCUMENT, current.deps)).toBe(opened)
  })

  test('letting go later does not forget the account now signed in', async () => {
    const here = authority()
    const first = await openEngineDocument(
      DOCUMENT,
      mounted(here, device(), { account: 't1:p1', tenant: 't1' }).deps,
    )
    const release = first.retain()

    const other = mounted(here, device(), { account: 't2:p9', tenant: 't2' })
    const second = await openEngineDocument(DOCUMENT, other.deps)
    expect(second).not.toBe(first)

    // The old pane finally unmounts: its release must forget only its own entry.
    await release()
    expect(await openEngineDocument(DOCUMENT, other.deps)).toBe(second)
  })
})

describe('the connection coming back', () => {
  test('is what sends a push that was frozen while it was down', async () => {
    const here = authority()
    const note = mounted(here, device())
    const document = await NoteEngineDocument.open(DOCUMENT, note.deps)
    here.server.down = true
    type(document, ' X')
    await document.flush()
    expect(here.server.applied).toHaveLength(0)

    // The page hears the browser is online again: no explicit flush, no edit.
    here.server.down = false
    window.dispatchEvent(new Event('online'))
    // The frozen bytes wait out the core's backoff for the answer that was lost,
    // and the next time the page hears it is online they go out.
    await new Promise((resolve) => setTimeout(resolve, 600))
    window.dispatchEvent(new Event('online'))
    for (
      let attempt = 0;
      attempt < 50 && here.server.applied.length === 0;
      attempt++
    )
      await new Promise((resolve) => setTimeout(resolve, 20))

    expect(serverText(here)).toBe('Body X')
    expect(here.server.applied).toHaveLength(1)
    expect(document.state().status).toBe('idle')
  })
})

describe('a step that throws', () => {
  test('does not strand the queue: the next cycle still delivers the work', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    // A listener the surface registers may throw; that must not poison the
    // queue, or a frozen push from before a reload would never be sent again.
    const deps: EngineDocumentDeps = {
      ...note.deps,
      onCommitted: () => {
        throw new Error('the note view threw')
      },
    }
    const document = await NoteEngineDocument.open(DOCUMENT, deps)
    type(document, ' X')
    await document.flush()
    // The cycle was interrupted after the bytes went out, before its answer was
    // read back as the note's.
    expect(note.statuses.at(-1)).toBe('error')

    // The next ask runs a cycle, and the note settles.
    await document.flush()
    expect(serverText(here)).toBe('Body X')
    expect(document.state().status).toBe('idle')
  })
})

describe('a mounted note holds one queue, not two', () => {
  test('the session keeps none of the batches the outbox already has', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await NoteEngineDocument.open(DOCUMENT, note.deps)
    document.retain()

    type(document, ' one')
    type(document, ' two')
    await document.flush()

    // The batches are in the account's outbox and on the authority; the session
    // that produced them queued nothing of its own, so a second flush sends
    // nothing more.
    expect(document.state().segments.count).toBe(0)
    expect(serverText(here)).toBe('Body one two')
    expect(here.server.applied).toHaveLength(1)
    await document.flush()
    expect(here.server.applied).toHaveLength(1)
  })
})

// Keep the cursor codec honest for the test authority itself: a head cursor is
// a whole number of 32-byte hashes.
test('a page cursor decodes to whole hashes', () => {
  const heads = A.getHeads(A.load<PageRoot>(authority().openedAt))
  const decoded = decodeHeads(new Uint8Array(heads.length * 32))
  expect(decoded).toHaveLength(heads.length)
})
