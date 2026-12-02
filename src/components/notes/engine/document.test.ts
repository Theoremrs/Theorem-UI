// SOURCING: Documents v2 as `@theorem/document-engine` addresses it --
// `documents.get` (head), `documents.snapshot` (bootstrap), `documents.transact`
// (incremental commit) -- against a transport that records what it was asked.
// The point of these cases is the SHAPE of a save: the bytes this peer authored,
// against the head it read, never a whole snapshot and never Markdown.
import { afterEach, describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import {
  DOCUMENT_SCHEMA,
  contentDigest,
  fromBase64,
  toBase64,
} from '@theorem/document-engine'
import type {
  BlockRegistration,
  TheoremDocumentsTransport,
} from '@theorem/document-engine'
import { TheoremError } from '@theoremharness/sdk'
import { closeEngineDocuments, openEngineDocument } from './document'
import type { EngineDocumentDeps } from './document'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'

const REGISTRATION = registrationJson as unknown as BlockRegistration
const DOCUMENT = 'doc-1'

interface Recorded {
  readonly get: unknown[]
  readonly snapshot: unknown[]
  readonly transact: Array<Record<string, unknown>>
}

/** A document the authority holds: its canonical bytes and its head. */
async function seedDocument(): Promise<{
  bytes: Uint8Array
  revision: { position: number; contentDigest: string }
}> {
  const doc = new LoroDoc()
  doc.setPeerId('1')
  const tree = doc.getTree('blocks')
  const block = tree.createNode()
  doc.getMap(`attrs:${block.id}`).set('kind', 'paragraph')
  doc.getText(`text:${block.id}`).insert(0, 'Body')
  doc.commit()
  const bytes = doc.export({ mode: 'snapshot' })
  return {
    bytes,
    revision: { position: 7, contentDigest: await contentDigest(bytes) },
  }
}

function transportFor(seed: {
  bytes: Uint8Array
  revision: { position: number; contentDigest: string }
}): { transport: TheoremDocumentsTransport; recorded: Recorded } {
  const recorded: Recorded = { get: [], snapshot: [], transact: [] }
  const transport: TheoremDocumentsTransport = {
    get: async (request) => {
      recorded.get.push(request)
      return {
        summary: {
          documentId: DOCUMENT,
          title: 'A note',
          documentKind: 'authored',
          schema: DOCUMENT_SCHEMA,
          revision: seed.revision,
          readOnly: false,
          retired: false,
        },
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(seed.bytes),
          size: seed.bytes.length,
          digest: seed.revision.contentDigest,
        },
        markdownProjection: 'Body',
      } as never
    },
    snapshot: async (request) => {
      recorded.snapshot.push(request)
      return {
        summary: {
          documentId: DOCUMENT,
          title: 'A note',
          documentKind: 'authored',
          schema: DOCUMENT_SCHEMA,
          revision: seed.revision,
          readOnly: false,
          retired: false,
        },
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(seed.bytes),
          size: seed.bytes.length,
          digest: seed.revision.contentDigest,
        },
        markdownProjection: 'Body',
      } as never
    },
    transact: async (request) => {
      recorded.transact.push(request as unknown as Record<string, unknown>)
      return {
        document: { revision: { position: 8, contentDigest: 'next' } },
      } as never
    },
  }
  return { transport, recorded }
}

function depsFor(seed: {
  bytes: Uint8Array
  revision: { position: number; contentDigest: string }
}): { deps: EngineDocumentDeps; recorded: Recorded; statuses: string[] } {
  const { transport, recorded } = transportFor(seed)
  const statuses: string[] = []
  const deps: EngineDocumentDeps = {
    transport,
    registration: async () => REGISTRATION,
    csrfToken: async () => 'csrf-token',
    status: (_documentId, status) => statuses.push(status),
  }
  return { deps, recorded, statuses }
}

afterEach(async () => {
  await closeEngineDocuments()
})

describe('a note opened over Documents v2', () => {
  test('bootstraps the snapshot against the head it read', async () => {
    const seed = await seedDocument()
    const { deps, recorded } = depsFor(seed)
    const document = await openEngineDocument(DOCUMENT, deps)
    expect(recorded.get).toHaveLength(1)
    expect(recorded.snapshot).toEqual([
      {
        documentId: DOCUMENT,
        schema: DOCUMENT_SCHEMA,
        expectedPosition: 7,
        expectedDigest: seed.revision.contentDigest,
      },
    ])
    expect(document.session.editor.blockIds()).toHaveLength(1)
    expect(
      document.session.editor.blockText(document.session.editor.blockIds()[0]!),
    ).toBe('Body')
  })

  test('opening twice in one pane session reuses the same document', async () => {
    const seed = await seedDocument()
    const { deps, recorded } = depsFor(seed)
    const first = await openEngineDocument(DOCUMENT, deps)
    const second = await openEngineDocument(DOCUMENT, deps)
    expect(second).toBe(first)
    expect(recorded.snapshot).toHaveLength(1)
    const release = first.retain()
    release()
    // The last release closes it: the next ask opens again.
    const third = await openEngineDocument(DOCUMENT, deps)
    expect(third).not.toBe(first)
    expect(recorded.snapshot).toHaveLength(2)
  })
})

describe('a save is the bytes this peer authored', () => {
  test('commits incremental update bytes against the head, not a snapshot', async () => {
    const seed = await seedDocument()
    const { deps, recorded, statuses } = depsFor(seed)
    const document = await openEngineDocument(DOCUMENT, deps)
    document.retain()
    const block = document.session.editor.blockIds()[0]!
    document.session.editor.insertText(
      { block, at: { index: 4, space: 'utf16' }, text: ' text' },
      { group: 'typing' },
    )
    document.schedule()
    await document.flush()

    expect(recorded.transact).toHaveLength(1)
    const request = recorded.transact[0]!
    expect(request.expectedRevision).toEqual({
      contentDigest: seed.revision.contentDigest,
      position: 7,
    })
    expect(request['If-Match']).toBe('7')
    expect(request['X-CSRF-Token']).toBe('csrf-token')
    expect(typeof request.idempotencyKey).toBe('string')

    const updates = (request.updatesBase64 as string[]).map((bytes) =>
      fromBase64(bytes),
    )
    expect(updates.length).toBeGreaterThan(0)
    // The bytes are this peer's edits, applied on top of the head: importing
    // them into the head reproduces the edited document exactly.
    const head = LoroDoc.fromSnapshot(seed.bytes)
    for (const update of updates) head.import(update)
    expect(
      head.getText(`text:${head.getTree('blocks').nodes()[0]!.id}`).toString(),
    ).toBe('Body text')
    // And they are not the document: a whole snapshot would carry the block's
    // attributes and history too, and this peer authored neither.
    const snapshot = LoroDoc.fromSnapshot(seed.bytes).export({
      mode: 'snapshot',
    })
    expect(updates.some((update) => update.length === snapshot.length)).toBe(
      false,
    )

    expect(statuses).toEqual(['pending', 'saving', 'saved'])
    expect(document.dirty).toBe(false)
  })

  test('a save with nothing authored sends nothing', async () => {
    const seed = await seedDocument()
    const { deps, recorded } = depsFor(seed)
    const document = await openEngineDocument(DOCUMENT, deps)
    document.retain()
    await document.flush()
    expect(recorded.transact).toHaveLength(0)
  })

  test('a refused commit keeps the bytes and reports the note unsaved', async () => {
    const seed = await seedDocument()
    const { transport, recorded } = transportFor(seed)
    const statuses: string[] = []
    const refused: TheoremDocumentsTransport = {
      ...transport,
      transact: async (request) => {
        recorded.transact.push(request as unknown as Record<string, unknown>)
        throw new TheoremError({ message: 'conflict', statusCode: 409 })
      },
    }
    const document = await openEngineDocument(DOCUMENT, {
      transport: refused,
      registration: async () => REGISTRATION,
      csrfToken: async () => 'csrf-token',
      status: (_documentId, status) => statuses.push(status),
    })
    document.retain()
    const block = document.session.editor.blockIds()[0]!
    document.session.editor.insertText(
      { block, at: { index: 0, space: 'utf16' }, text: 'X' },
      { group: 'typing' },
    )
    await document.flush()
    expect(recorded.transact).toHaveLength(1)
    expect(statuses).toEqual(['saving', 'conflict'])
    // The work is still here to retry with.
    expect(document.dirty).toBe(true)
  })
})
