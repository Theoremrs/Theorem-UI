// SOURCING: ./document (`NoteEngineDocument`, over the shared sync core and the Automerge page adapter),
// ./test-pages' authority and `@/lib/workbench/layout/test-storage`' device, as ./document.test.ts uses them.
//
// What these cases are for: an edit that is not yet on the device when the page goes. A reload (or a tab
// closed) cannot wait for the device's worker, so what has not been written is kept by a synchronous last
// write, and the next open of the note puts it back. The chip says `saving` for as long as anything is
// only in memory, and a person's typing is not one write per key.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Node } from '@rustyreddb/browser'
import * as A from '@automerge/automerge'
import type { SyncScope } from '@/lib/sync'
import { fromBase64, toBase64 } from '@/lib/sync/base64'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { domError, memoryDatabase } from '@/lib/workbench/layout/test-storage'
import type { MemoryDatabase } from '@/lib/workbench/layout/test-storage'
import {
  closeEngineDocuments,
  keepOpenNotesForLeaving,
  openEngineDocument,
} from './document'
import type { EngineDocumentDeps ,
  NoteEngineDocument} from './document'
import { blockText, pagesServer, pageWithParagraph } from './test-pages'
import type { PagesServer } from './test-pages'

const DOCUMENT = 'note-engine-1'
const BLOCK = 'b'
const SCOPE: SyncScope = { account: 't1:p1', tenant: 't1' }

interface Device {
  readonly nodes: Map<string, Node>
  database: MemoryDatabase
}

/** One device: the account's database, which survives a reload. A reload gets a new handle on the same nodes. */
function device(): Device {
  const nodes = new Map<string, Node>()
  return { nodes, database: memoryDatabase(nodes) }
}

/** localStorage, as far as the last write uses it. */
function storage() {
  const values = new Map<string, string>()
  return {
    values,
    full: false,
    get length() {
      return values.size
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      if (this.full) throw new DOMException('full', 'QuotaExceededError')
      values.set(key, value)
    },
    removeItem: (key: string) => void values.delete(key),
  }
}
type Storage = ReturnType<typeof storage>

function authority(text = 'Body'): { server: PagesServer } {
  const server = pagesServer({
    documentId: DOCUMENT,
    contentDigest: true,
    page: pageWithParagraph(BLOCK, text),
  })
  server.position = 1n
  return { server }
}

function mounted(
  here: { server: PagesServer },
  where: Device,
  leaving: Storage | undefined,
  scope: SyncScope = SCOPE,
) {
  const statuses: string[] = []
  const deps: EngineDocumentDeps = {
    sync: {
      routes: here.server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => where.database,
        }),
      scope: async () => scope,
      ...(leaving === undefined ? {} : { leaving }),
    },
    csrfToken: async () => here.server.csrf,
    status: (_documentId, status) => {
      statuses.push(status)
    },
  }
  return { deps, statuses }
}

const text = (document: NoteEngineDocument) => blockText(document.session.doc, BLOCK)
const type = (document: NoteEngineDocument, chars: string) =>
  document.session.insertText(BLOCK, text(document).length, chars)
const serverText = (here: { server: PagesServer }) => blockText(here.server.doc, BLOCK)
const transacts = (here: { server: PagesServer }) =>
  here.server.calls.filter((call) => call.method === 'transact').length

/** The segments the device was asked to write: one per commit of the outbox. */
const segmentWrites = (where: Device) =>
  where.database.batches.filter((batch) =>
    (batch.upsertNodes ?? []).some((node) => node.id.startsWith('theorem-sync:seg:')),
  ).length

/** The device's worker takes this long over a write, as a loaded machine's does. */
function slow(where: Device, ms: number): void {
  const mutate = where.database.mutate.bind(where.database)
  where.database.mutate = async (batch) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    return mutate(batch)
  }
}

/** The device's worker does not answer: a write that is still under way when the page goes. The return lets it finish. */
function hang(where: Device): () => void {
  const real = where.database.mutate.bind(where.database)
  const waiting: Array<() => void> = []
  where.database.mutate = (batch) =>
    new Promise((resolve, reject) => {
      waiting.push(() => void real(batch).then(resolve, reject))
    })
  return () => {
    where.database.mutate = real
    for (const run of waiting.splice(0)) run()
  }
}

/** A reload: the memory goes, the device and what the page wrote to localStorage stay. */
async function reload(where: Device): Promise<void> {
  await closeEngineDocuments()
  where.database = memoryDatabase(where.nodes)
}

beforeEach(async () => {
  await closeEngineDocuments()
})

afterEach(async () => {
  await closeEngineDocuments()
})

describe('typing is not one write per key', () => {
  test('what is typed while a write is under way goes to the device as one write', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where, storage())
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    slow(where, 30)
    const before = segmentWrites(where)

    type(document, 'a')
    // The device is busy with the first key while the rest are typed.
    await new Promise((resolve) => setTimeout(resolve, 5))
    for (const key of 'bcdefghijklmnopqrst') type(document, key)
    await document.flush()

    expect(segmentWrites(where) - before).toBeLessThanOrEqual(2)
    expect(serverText(here)).toBe('Bodyabcdefghijklmnopqrst')
    expect(document.state().status).toBe('idle')
  })

  test('the chip says saving for as long as a batch is only in memory, not edited', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where, storage())
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    slow(where, 20)
    note.statuses.length = 0

    type(document, 'a')
    await new Promise((resolve) => setTimeout(resolve, 5))
    type(document, 'b')
    await document.flush()

    // The first key reached the device while `b` still waited: that is not `pending` yet.
    const firstPending = note.statuses.indexOf('pending')
    const lastSaving = note.statuses.lastIndexOf('saving')
    expect(note.statuses.slice(0, -1)).not.toContain('saved')
    expect(firstPending === -1 || firstPending > lastSaving).toBe(true)
    expect(note.statuses.at(-1)).toBe('saved')
  })

  test('text still in the editor is not called saved', async () => {
    const here = authority()
    const note = mounted(here, device(), storage())
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    note.statuses.length = 0

    document.setEditing(true)
    expect(note.statuses.at(-1)).toBe('saving')
    document.setEditing(false)
    expect(note.statuses.at(-1)).toBe('saved')
  })
})

describe('a page that goes before the device has answered', () => {
  test('keeps what only the page held, and the next open of the note puts it back', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const note = mounted(here, where, leaving)
    const first = await openEngineDocument(DOCUMENT, note.deps)
    first.retain()
    hang(where)

    type(first, ' X')
    type(first, 'Y')
    // The reload: the device's worker will never answer for these.
    expect(first.keepForLeaving()).toBe(true)
    expect(leaving.values.size).toBe(1)
    const [key] = [...leaving.values.keys()]
    expect(key).toContain(encodeURIComponent('t1:p1'))
    expect(key).toContain(DOCUMENT)

    await reload(where)
    const second = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    expect(text(second)).toBe('Body XY')
    // Gone from localStorage once the device has it.
    expect(leaving.values.size).toBe(0)

    await second.flush()
    expect(serverText(here)).toBe('Body XY')
    expect(transacts(here)).toBe(1)
  })

  test('is recovered once, however many times the record is read', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    first.keepForLeaving()
    const record = [...leaving.values.entries()][0]!

    await reload(where)
    const second = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    expect(transacts(here)).toBe(1)

    // A page that died after the device had the batch (and after it went out) leaves the same record.
    await reload(where)
    leaving.values.set(record[0], record[1])
    const third = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    await third.flush()
    expect(text(third)).toBe('Body X')
    expect(serverText(here)).toBe('Body X')
    expect(transacts(here)).toBe(1)
    expect(leaving.values.size).toBe(0)
  })

  test('is read only for the account and the note it was kept for', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    first.keepForLeaving()
    const [key, value] = [...leaving.values.entries()][0]!

    await reload(where)
    // Another account on the same browser never reads it, whatever its key says.
    const other: SyncScope = { account: 't2:p2', tenant: 't2' }
    leaving.values.set(key.replace(encodeURIComponent('t1:p1'), encodeURIComponent('t2:p2')), value)
    const stranger = await openEngineDocument(DOCUMENT, mounted(here, device(), leaving, other).deps)
    expect(text(stranger)).toBe('Body')
    expect(transacts(here)).toBe(0)
    // Its own record is still there for its own account.
    expect(leaving.values.has(key)).toBe(true)
  })

  test('does not say it is safe when the browser would not take it', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    hang(where)
    type(document, ' X')
    leaving.full = true
    expect(document.keepForLeaving()).toBe(false)
    expect(leaving.values.size).toBe(0)
  })

  test('work the device refused is exposed until the browser keeps it', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    where.database.failWrite = domError('QuotaExceededError', 'quota')
    type(document, ' X')
    await document.flush()
    // In this page's memory and nowhere else: leaving now would lose it.
    expect(document.exposed).toBe(true)
    expect(document.keepForLeaving()).toBe(true)
    expect(document.exposed).toBe(false)
  })

  test('holds nothing back when the device already has everything', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    type(document, ' X')
    await document.flush()
    expect(document.keepForLeaving()).toBe(true)
    expect(leaving.values.size).toBe(0)
  })

  test('every open note is kept when the page goes, whether or not a pane shows it', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    const release = document.retain()
    const unhang = hang(where)
    type(document, ' X')
    void release()
    keepOpenNotesForLeaving()
    expect(leaving.values.size).toBe(1)
    unhang()
  })
})

describe('a batch is a run of Automerge changes', () => {
  test('batches written one after another are one valid batch when joined', () => {
    const base = A.change(A.init<{ text: string }>(), (draft) => {
      draft.text = 'a'
    })
    const heads = A.getHeads(base)
    const one = A.change(base, (draft) => {
      draft.text += 'b'
    })
    const mid = A.getHeads(one)
    const two = A.change(one, (draft) => {
      draft.text += 'c'
    })
    const parts = [A.saveSince(one, heads), A.saveSince(two, mid)]
    const joined = new Uint8Array(parts[0]!.length + parts[1]!.length)
    joined.set(parts[0]!, 0)
    joined.set(parts[1]!, parts[0]!.length)
    const there = A.loadIncremental(A.load<{ text: string }>(A.save(base)), joined)
    expect(there.text).toBe('abc')
    expect(fromBase64(toBase64(joined))).toEqual(joined)
  })
})

describe('a change the page was never told of', () => {
  /** The session writes `chars` and tells nobody: what a listener that threw before ours, or a path that never emitted, leaves. */
  function untold(document: NoteEngineDocument, chars: string): void {
    const session = document.session as unknown as { emit: (change: unknown) => void }
    const emit = session.emit
    session.emit = () => {}
    try {
      type(document, chars)
    } finally {
      session.emit = emit
    }
  }

  test('is sent by the next flush: the page compares what it recorded with what it holds', async () => {
    const here = authority()
    const document = await openEngineDocument(DOCUMENT, mounted(here, device(), storage()).deps)
    document.retain()
    untold(document, ' X')
    expect(serverText(here)).toBe('Body')
    await document.flush()
    expect(serverText(here)).toBe('Body X')
    expect(document.state().status).toBe('idle')
  })

  test('is kept when the page goes, before anything else is asked', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    hang(where)
    untold(document, ' X')
    expect(document.keepForLeaving()).toBe(true)
    expect(leaving.values.size).toBe(1)
  })

  test('is not swallowed by another client\'s work arriving first', async () => {
    const here = authority()
    const document = await openEngineDocument(DOCUMENT, mounted(here, device(), storage()).deps)
    document.retain()
    untold(document, ' X')
    // Another client's change reaches the page before the note's own next change.
    here.server.write(BLOCK, ' Y')
    await document.refresh()
    await document.flush()
    expect(serverText(here)).toContain(' X')
    expect(serverText(here)).toContain(' Y')
    expect(text(document)).toBe(serverText(here))
  })
})

describe('a record that cannot be read', () => {
  /** A good record of one edit, and the key and value it lives under. */
  async function leftOne(here: { server: PagesServer }, where: Device, leaving: Storage) {
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    first.keepForLeaving()
    const [key, value] = [...leaving.values.entries()][0]!
    await reload(where)
    return { key, value }
  }

  test('does not hold back the good ones, is kept, and the note is not called saved', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const { key, value } = await leftOne(here, where, leaving)
    // Another tab's record of the same note, of bytes this version cannot read.
    const broken = key.replace(/[^/]+$/, 'other-tab')
    leaving.values.set(
      broken,
      JSON.stringify({ ...JSON.parse(value), batches: [{ id: 'junk', payload: toBase64(new Uint8Array([1, 2, 3, 4, 5])) }] }),
    )
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    expect(text(second)).toBe('Body X')
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    // The record that could not be read is still there, and says so.
    expect(leaving.values.has(broken)).toBe(true)
    expect(leaving.values.has(key)).toBe(false)
    expect(note.statuses.at(-1)).toBe('error')
  })

  test('a good batch before a bad one in the same record is still applied', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const { key, value } = await leftOne(here, where, leaving)
    const record = JSON.parse(value)
    record.batches.push({ id: 'junk', payload: toBase64(new Uint8Array([1, 2, 3, 4, 5])) })
    leaving.values.set(key, JSON.stringify(record))
    const second = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    expect(leaving.values.has(key)).toBe(true)
  })
})

describe('a remote import that moves the heads and draws nothing', () => {
  test('is not sent back as the note\'s own change', async () => {
    const here = authority()
    const document = await openEngineDocument(DOCUMENT, mounted(here, device(), storage()).deps)
    document.retain()
    await document.flush()
    const peer = A.clone(document.session.doc)
    const quiet = A.emptyChange(peer, { message: 'nothing' })
    document.session.importRemote(A.saveSince(quiet, A.getHeads(peer)))
    await document.flush()
    expect(transacts(here)).toBe(0)
  })
})

describe('a last write the browser cannot take', () => {
  test('does not delete the earlier one it did take', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    hang(where)
    type(document, ' X')
    // The first last-write fits.
    expect(document.keepForLeaving()).toBe(true)
    expect(leaving.values.size).toBe(1)
    const [key, value] = [...leaving.values.entries()][0]!
    // More is typed; the page is hidden again and the browser's store is now full.
    type(document, 'Y')
    leaving.full = true
    expect(document.keepForLeaving()).toBe(false)
    // The earlier record still holds " X": it must not be thrown away because a larger one did not fit.
    expect(leaving.values.get(key)).toBe(value)
  })

  test('leaves the next open what the first write held', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    hang(where)
    type(document, ' X')
    expect(document.keepForLeaving()).toBe(true)
    type(document, 'Y')
    leaving.full = true
    document.keepForLeaving()
    // The page is killed with the browser's store still full (the dispose at reload cannot write either).
    await reload(where)
    leaving.full = false
    const second = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    expect(text(second)).toContain(' X')
  })

  test('switching account with edits only in memory leaves them for that account, and not for the other', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    const other: SyncScope = { account: 't2:p2', tenant: 't2' }
    const stranger = await openEngineDocument(DOCUMENT, mounted(here, device(), leaving, other).deps)
    expect(text(stranger)).not.toContain('X')
    expect([...leaving.values.keys()].some((key) => key.includes(encodeURIComponent('t1:p1')))).toBe(true)
    await closeEngineDocuments()
    await reload(where)
    const back = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    expect(text(back)).toBe('Body X')
  })
})

describe('what a record left behind may put back', () => {
  test('a record whose batch waits for history this device lacks is kept, applies nothing, and the chip says error', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    const afterFirst = first.session.heads()
    type(first, 'Y')
    const onlySecond = first.session.exportSince(afterFirst)
    leaving.full = true // the reload below cannot write its own record
    await reload(where)
    leaving.full = false
    leaving.values.clear()
    const key = `theorem-note-leaving/${encodeURIComponent(SCOPE.account)}/${encodeURIComponent(SCOPE.tenant)}/${encodeURIComponent(DOCUMENT)}/crafted`
    leaving.values.set(
      key,
      JSON.stringify({ v: 1, account: SCOPE.account, tenant: SCOPE.tenant, documentId: DOCUMENT, batches: [{ id: 'b2', payload: toBase64(onlySecond) }] }),
    )
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    expect(text(second)).toBe('Body')
    expect(leaving.values.has(key)).toBe(true)
    expect(note.statuses.at(-1)).toBe('error')
  })

  test('a record under this account\'s key that says another account or note is not applied, and is left alone', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    expect(first.keepForLeaving()).toBe(true)
    const [key, value] = [...leaving.values.entries()][0]!
    for (const [field, other] of [['account', 'someone-else'], ['tenant', 'other-tenant'], ['documentId', 'other-note']] as const) {
      await closeEngineDocuments()
      leaving.full = true
      await reload(where)
      leaving.full = false
      leaving.values.clear()
      leaving.values.set(key, JSON.stringify({ ...JSON.parse(value), [field]: other }))
      const reopened = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
      expect(text(reopened)).toBe('Body')
      expect(leaving.values.has(key)).toBe(true)
    }
  })
})

describe('the page without a browser store to keep things in', () => {
  test('cannot keep anything, says so, and is still saved through the device', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where, undefined)
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    const unhang = hang(where)
    type(document, ' X')
    expect(document.keepForLeaving()).toBe(false)
    unhang()
    await document.flush()
    expect(serverText(here)).toBe('Body X')
    expect(note.statuses.at(-1)).toBe('saved')
  })

  test('a note that was closed keeps nothing and says it holds nothing exposed', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    const release = document.retain()
    await release()
    expect(document.keepForLeaving()).toBe(true)
    expect(leaving.values.size).toBe(0)
  })
})

describe('what the device has not taken yet', () => {
  test('two batches waiting for a busy device go as one write, not two', async () => {
    const here = authority()
    const where = device()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, storage()).deps)
    document.retain()
    slow(where, 30)
    const before = segmentWrites(where)
    type(document, 'a')
    await new Promise((resolve) => setTimeout(resolve, 5))
    type(document, 'b')
    type(document, 'c')
    await document.flush()
    expect(segmentWrites(where) - before).toBe(2)
    expect(serverText(here)).toBe('Bodyabc')
  })

  test('a note with nothing unwritten is not exposed, and says so after its record was forgotten', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    expect(document.exposed).toBe(false)
    const unhang = hang(where)
    type(document, ' X')
    expect(document.keepForLeaving()).toBe(true)
    unhang()
    await document.flush()
    expect(leaving.values.size).toBe(0)
    // The record is gone and the work is the device's: a later edit the browser cannot keep is exposed again.
    hang(where)
    type(document, ' Y')
    leaving.full = true
    expect(document.keepForLeaving()).toBe(false)
    expect(document.exposed).toBe(false)
  })
})

describe('a record put back while the device will not take it', () => {
  async function leftOne(here: { server: PagesServer }, where: Device, leaving: Storage) {
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    first.keepForLeaving()
    const [key] = [...leaving.values.keys()]
    await reload(where)
    return key!
  }

  test('stays where it is until the device has its batches, and the note says it is not saved', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const key = await leftOne(here, where, leaving)
    where.database.failWrite = domError('QuotaExceededError', 'quota')
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    expect(text(second)).toBe('Body X')
    expect(leaving.values.has(key)).toBe(true)
    expect(note.statuses.at(-1)).toBe('error')
    where.database.failWrite = undefined
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    expect(leaving.values.has(key)).toBe(false)
    expect(note.statuses.at(-1)).toBe('saved')
  })

  test('is not removed when its own tab wrote something new under the same key while this page was still draining', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const key = await leftOne(here, where, leaving)
    where.database.failWrite = domError('QuotaExceededError', 'quota')
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    expect(text(second)).toBe('Body X')
    // The tab that wrote the record is alive after all, and writes again under the same key.
    const next = JSON.stringify({ ...JSON.parse(leaving.values.get(key)!), batches: [] , again: 'a later write' })
    leaving.values.set(key, next)
    where.database.failWrite = undefined
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    // What this page read has been used; what it did not read is left for its own tab or the next open.
    expect(leaving.values.get(key)).toBe(next)
  })

  test('is read as a record only when it is one, whatever else the browser keeps', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const key = await leftOne(here, where, leaving)
    const value = leaving.values.get(key)!
    const prefix = key.replace(/[^/]+$/, '')
    leaving.values.set('unrelated', 'not json at all')
    leaving.values.set(`${prefix}null`, 'null')
    leaving.values.set(`${prefix}old-version`, JSON.stringify({ ...JSON.parse(value), v: 2 }))
    leaving.values.set(`${prefix}no-batches`, JSON.stringify({ ...JSON.parse(value), batches: 'none' }))
    leaving.values.set(
      `${prefix}half`,
      JSON.stringify({ ...JSON.parse(value), batches: [{ id: 'x' }, { payload: 'y' }, null] }),
    )
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    await second.flush()
    expect(serverText(here)).toBe('Body X')
    expect(leaving.values.has(key)).toBe(false)
    // None of the others was this version's to use, so none was applied or deleted: a record that lists a
    // batch this version cannot read is kept whole, and the note says so.
    for (const other of ['unrelated', `${prefix}null`, `${prefix}old-version`, `${prefix}no-batches`, `${prefix}half`]) {
      expect(leaving.values.has(other)).toBe(true)
    }
    expect(note.statuses.at(-1)).toBe('error')
  })

  test('applied records leave the note saved, not in error', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    await leftOne(here, where, leaving)
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    await second.flush()
    expect(note.statuses.at(-1)).toBe('saved')
    expect(note.statuses).not.toContain('error')
  })
})

describe('whether the page may go without asking', () => {
  test('work the device refused and the browser could not keep either is exposed again', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    where.database.failWrite = domError('QuotaExceededError', 'quota')
    type(document, ' X')
    await document.flush()
    expect(document.keepForLeaving()).toBe(true)
    expect(document.exposed).toBe(false)
    type(document, 'Y')
    await document.flush()
    leaving.full = true
    expect(document.keepForLeaving()).toBe(false)
    // The earlier record is still there, and the newest work is in no store: the page asks.
    expect(leaving.values.size).toBe(1)
    expect(document.exposed).toBe(true)
  })

  test('work the device later refuses is exposed even after an earlier record was kept and given up', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    document.retain()
    const unhang = hang(where)
    type(document, ' X')
    expect(document.keepForLeaving()).toBe(true)
    unhang()
    await document.flush()
    expect(leaving.values.size).toBe(0)
    where.database.failWrite = domError('QuotaExceededError', 'quota')
    type(document, 'Y')
    await document.flush()
    expect(document.exposed).toBe(true)
  })
})

describe('a record whose batch holds no changes at all', () => {
  test('is not used up: it applies nothing, is kept, and the note says it is not saved', async () => {
    const here = authority()
    const where = device()
    const leaving = storage()
    const first = await openEngineDocument(DOCUMENT, mounted(here, where, leaving).deps)
    first.retain()
    hang(where)
    type(first, ' X')
    first.keepForLeaving()
    const [key, value] = [...leaving.values.entries()][0]!
    await reload(where)
    leaving.values.set(key, JSON.stringify({ ...JSON.parse(value), batches: [{ id: 'empty', payload: toBase64(new Uint8Array()) }] }))
    const note = mounted(here, where, leaving)
    const second = await openEngineDocument(DOCUMENT, note.deps)
    expect(text(second)).toBe('Body')
    expect(leaving.values.has(key)).toBe(true)
    expect(note.statuses.at(-1)).toBe('error')
  })
})
