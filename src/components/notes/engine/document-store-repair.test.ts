// SOURCING: ./document (`NoteEngineDocument`) over ./store-repair's `repairingStore`, ./test-pages' authority and
// `@/lib/workbench/layout/test-storage`' databases, one per directory. What these cases are for: a page killed in
// the middle of a device commit leaves the account's store refusing every write for good. A note that is being
// edited goes on being saved, what the device held for it is not lost, and when what it held could not be read
// the chip says so instead of "saved".
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SyncScope } from '@/lib/sync'
import { RECORD_LABELS } from '@/lib/sync/records'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import type { MemoryDatabase } from '@/lib/workbench/layout/test-storage'
import {
  closeEngineDocuments,
  openEngineDocument,
} from './document'
import type { EngineDocumentDeps, NoteEngineDocument } from './document'
import { blockText, pagesServer, pageWithParagraph } from './test-pages'
import type { PagesServer } from './test-pages'
import { memoryGenerations, repairingStore } from './store-repair'
import type { StoreReplaced } from './store-repair'

const DOCUMENT = 'note-engine-1'
const BLOCK = 'b'
const SCOPE: SyncScope = { account: 't1:p1', tenant: 't1' }

const damaged = () =>
  Object.assign(new Error('Prolly tree chunk sha256:ab12 is missing'), {
    code: 'graph_tree_chunk_missing',
  })

/** One device: a database per directory, which survives a reload, and the account's generation. */
function device() {
  const databases = new Map<string, MemoryDatabase>()
  const generations = memoryGenerations()
  const replaced: StoreReplaced[] = []
  const listeners = new Set<(event: StoreReplaced) => void>()
  const database = (directory: string) => {
    let held = databases.get(directory)
    if (!held) databases.set(directory, (held = memoryDatabase()))
    return held
  }
  return { databases, generations, replaced, database, listeners }
}
type Device = ReturnType<typeof device>

function authority(text = 'Body'): PagesServer {
  const server = pagesServer({
    documentId: DOCUMENT,
    contentDigest: true,
    page: pageWithParagraph(BLOCK, text),
  })
  server.position = 1n
  return server
}

function mounted(here: PagesServer, where: Device) {
  const statuses: string[] = []
  const deps: EngineDocumentDeps = {
    sync: {
      routes: here,
      store: (account) =>
        repairingStore({
          account,
          directory: (generation) => `dir.${generation}`,
          make: (directory) =>
            createLocalStore({ directory, account, open: async () => where.database(directory) }),
          generations: where.generations,
          labels: RECORD_LABELS,
          onReplaced: (event) => {
            where.replaced.push(event)
            for (const listener of where.listeners) listener(event)
          },
        }),
      scope: async () => SCOPE,
      replaced: (listener) => {
        where.listeners.add(listener)
        return () => void where.listeners.delete(listener)
      },
    },
    csrfToken: async () => here.csrf,
    status: (_documentId, status) => {
      statuses.push(status)
    },
  }
  return { deps, statuses }
}

const text = (document: NoteEngineDocument) => blockText(document.session.doc, BLOCK)
const type = (document: NoteEngineDocument, chars: string) =>
  document.session.insertText(BLOCK, text(document).length, chars)
const serverText = (here: PagesServer) => blockText(here.doc, BLOCK)

beforeEach(async () => {
  await closeEngineDocuments()
})
afterEach(async () => {
  await closeEngineDocuments()
})

describe('a device store that was cut off in the middle of a commit', () => {
  test('does not stop a note being saved: the edit goes to the replacement and on to the server', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    where.database('dir.0').failWrite = damaged()
    note.statuses.length = 0

    type(document, ' typed')
    await document.flush()

    expect(serverText(here)).toBe('Body typed')
    expect(where.generations.read()).toBe(1)
    expect(note.statuses).not.toContain('error')
    expect(note.statuses.at(-1)).toBe('saved')
  })

  test('keeps what the device held for the note that the server has not got', async () => {
    const here = authority()
    const where = device()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where).deps)
    document.retain()
    here.down = true
    type(document, ' one')
    await document.flush().catch(() => {})
    // It is on the device, and not on the server.
    expect(serverText(here)).toBe('Body')
    where.database('dir.0').failWrite = damaged()
    type(document, ' two')
    await document.flush().catch(() => {})
    expect(where.generations.read()).toBe(1)
    await closeEngineDocuments()

    // A reload: the memory goes, the device and its generation stay; the server is back.
    here.down = false
    const again = await openEngineDocument(DOCUMENT, mounted(here, where).deps)
    again.retain()
    await again.flush()
    expect(serverText(here)).toBe('Body one two')
  })

  test('says the note is not saved, and not "saved", when what the device held could not be read', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    where.database('dir.0').failWrite = damaged()
    where.database('dir.0').failRead = damaged()

    type(document, ' typed')
    await document.flush()

    expect(where.replaced).toEqual([{ from: 0, to: 1, copied: 0, complete: false }])
    expect(note.statuses.at(-1)).toBe('error')
  })

  test('tells a note that was idle, when another note found the file unreadable, that it may not be saved', async () => {
    const here = authority()
    const where = device()
    const note = mounted(here, where)
    const document = await openEngineDocument(DOCUMENT, note.deps)
    document.retain()
    expect(note.statuses.at(-1)).toBe('saved')
    where.database('dir.0').failWrite = damaged()
    where.database('dir.0').failRead = damaged()

    // Another note of the account writes, and is the one that finds it.
    await note.deps.sync.store(SCOPE.account).write('TheoremSyncHead', 'theorem-sync:head:t1:crdt:other', { n: 1 })

    expect(where.replaced).toEqual([{ from: 0, to: 1, copied: 0, complete: false }])
    expect(note.statuses.at(-1)).toBe('error')
  })

  test('a store that is only busy is not replaced, and the edit is kept for the next try', async () => {
    const here = authority()
    const where = device()
    const document = await openEngineDocument(DOCUMENT, mounted(here, where).deps)
    document.retain()
    const busy = Object.assign(new Error('another open Access Handle'), { name: 'NoModificationAllowedError' })
    where.database('dir.0').failWrite = busy
    type(document, ' typed')
    await document.flush().catch(() => {})
    expect(where.generations.read()).toBe(0)
    where.database('dir.0').failWrite = undefined
    await document.flush()
    expect(serverText(here)).toBe('Body typed')
  })
})
