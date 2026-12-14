// SOURCING: the Documents v2 native routes through the SDK's wire types --
// `get`/`snapshot` for the bootstrap, `transact` for the commit -- plus
// `theorem-surface-contracts::DocumentSessionTransaction` and the server's
// `transact_document` (rustyred-thg-server/src/theorem_documents.rs:1632-1705),
// which takes the revision from `If-Match` and refuses unless the body agrees.
//
// The properties under test are the ones a whole-snapshot write path cannot have:
// the payload is this peer's incremental bytes, the revision precondition is
// carried verbatim, and a position this runtime cannot hold exactly is refused
// rather than rounded.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import type { Theorem } from '@theoremharness/sdk'
import { contentDigest, fromBase64, toBase64 } from '../src/bytes.ts'
import { capturedRegistration, DOCUMENT_SCHEMA } from '../src/index.ts'
import { DocumentEngineRefusal } from '../src/revision.ts'
import {
  INBOUND_ORIGIN_PREFIX,
  TheoremDocumentSession,
} from '../src/session.ts'
import type { TheoremDocumentsTransport } from '../src/session.ts'

const registration = capturedRegistration()
const DOCUMENT_ID = 'doc_1'

/** A canonical document with `count` paragraph blocks, and its snapshot bytes. */
async function canonicalDocument(
  count: number,
): Promise<{ bytes: Uint8Array; digest: string; ids: string[] }> {
  const { TheoremSchemaAdapter } = await import('../src/schema.ts')
  const doc = new LoroDoc()
  doc.setPeerId(1)
  const schema = new TheoremSchemaAdapter({ registration })
  const tree = schema.tree(doc)
  const ids: string[] = []
  for (let index = 0; index < count; index += 1) {
    const node = tree.createNode()
    schema.initializeBlock(doc, node, { id: 'ignored', kind: 'paragraph' })
    schema.text(doc, node.id).insert(0, `block ${index}`)
    ids.push(node.id)
  }
  doc.commit()
  const bytes = doc.export({ mode: 'snapshot' })
  return { bytes, digest: await contentDigest(bytes), ids }
}

/** One revision, as the wire states it. */
function revision(position: number | bigint, digest: string) {
  return { position, contentDigest: digest }
}

/** A summary with the fields a document read reports. */
function summary(
  position: number | bigint,
  digest: string,
): Theorem.DocumentSummary {
  return {
    documentId: DOCUMENT_ID,
    schema: DOCUMENT_SCHEMA,
    title: 'A note',
    documentKind: 'theorem.note',
    origin: { kind: 'user_authored', actorId: 'actor', originSurface: 'notes' },
    actors: [],
    collectionIds: [],
    createdPosition: 0,
    updatedPosition: position,
    projectionDigest: 'sha256:projection',
    readOnly: false,
    legacyReadOnly: false,
    retired: false,
    revision: revision(position, digest),
  }
}

/** The snapshot a route answers with for the bytes it holds. */
function snapshotOf(
  bytes: Uint8Array,
  digest: string,
  position: number | bigint,
): Theorem.DocumentSnapshot {
  return {
    schema: DOCUMENT_SCHEMA,
    summary: summary(position, digest),
    canonical: {
      placement: 'inline',
      bytesBase64: toBase64(bytes),
      size: bytes.length,
      digest,
    },
    markdownProjection: '',
  }
}

/** A receipt for a commit that landed at `position`. */
function receiptOf(
  position: number | bigint,
  digest: string,
  idempotencyKey: string,
): Theorem.DocumentCommitReceipt {
  return {
    schema: DOCUMENT_SCHEMA,
    idempotencyKey,
    document: summary(position, digest),
    memoryProjection: {
      memoryDocId: 'mem_1',
      derivationRef: 'ref',
      contentAddress: 'addr',
      projectionDigest: 'sha256:projection',
    },
  }
}

interface Recorder {
  readonly transport: TheoremDocumentsTransport
  readonly snapshots: Theorem.documents.SnapshotDocumentsRequest[]
  readonly transactions: Theorem.documents.DocumentSessionTransaction[]
}

/** A transport that answers the bootstrap and records every commit. */
function recordingTransport(options: {
  readonly bytes: Uint8Array
  readonly digest: string
  readonly position: number | bigint
  readonly headPosition?: number | bigint
  readonly nextPosition?: number | bigint
}): Recorder {
  const snapshots: Theorem.documents.SnapshotDocumentsRequest[] = []
  const transactions: Theorem.documents.DocumentSessionTransaction[] = []
  return {
    snapshots,
    transactions,
    transport: {
      get: async () =>
        snapshotOf(
          options.bytes,
          options.digest,
          options.headPosition ?? options.position,
        ),
      snapshot: async (request) => {
        snapshots.push(request)
        return snapshotOf(options.bytes, options.digest, options.position)
      },
      transact: async (request) => {
        transactions.push(request)
        return receiptOf(
          options.nextPosition ?? options.position,
          options.digest,
          request.idempotencyKey,
        )
      },
    },
  }
}

async function opened(recorder: Recorder): Promise<TheoremDocumentSession> {
  return TheoremDocumentSession.open({
    transport: recorder.transport,
    registration,
    documentId: DOCUMENT_ID,
    csrfToken: () => 'csrf-token',
    peer: 'peer-1',
  })
}

describe('opening a document', () => {
  test('bootstraps the snapshot against the head it just read, and binds it', async () => {
    const { bytes, digest, ids } = await canonicalDocument(2)
    const recorder = recordingTransport({ bytes, digest, position: 7 })
    const session = await opened(recorder)
    expect(recorder.snapshots).toEqual([
      {
        documentId: DOCUMENT_ID,
        schema: DOCUMENT_SCHEMA,
        expectedPosition: 7,
        expectedDigest: digest,
      },
    ])
    expect(session.editor.blockIds()).toEqual(ids)
    expect(session.revision.position).toBe(7)
    session.dispose()
  })

  test('refuses digest-valid bytes from a different revision than requested', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const recorder = recordingTransport({
      bytes,
      digest,
      position: 4,
      headPosition: 3,
    })
    await expect(opened(recorder)).rejects.toHaveProperty(
      'code',
      'snapshot-revision-mismatch',
    )
  })

  test('refuses a snapshot whose bytes are not the revision it names', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 3 })
    // The revision is exactly what was asked for, but the bytes don't match it.
    const tampered: TheoremDocumentsTransport = {
      ...recorder.transport,
      snapshot: async () => snapshotOf(Uint8Array.of(42), digest, 3),
    }
    await expect(
      TheoremDocumentSession.open({
        transport: tampered,
        registration,
        documentId: DOCUMENT_ID,
        csrfToken: () => 'csrf-token',
      }),
    ).rejects.toHaveProperty('code', 'snapshot-digest-mismatch')
  })

  test('refuses a snapshot that is an artifact reference, not bytes', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 3 })
    const artifact: TheoremDocumentsTransport = {
      ...recorder.transport,
      snapshot: async () => ({
        schema: DOCUMENT_SCHEMA,
        summary: summary(3, digest),
        canonical: {
          placement: 'artifact',
          contentRef: 'art_1',
          size: bytes.length,
          digest,
        },
        markdownProjection: '',
      }),
    }
    await expect(
      TheoremDocumentSession.open({
        transport: artifact,
        registration,
        documentId: DOCUMENT_ID,
        csrfToken: () => 'csrf-token',
      }),
    ).rejects.toThrow(/artifact reference/)
  })

  test('echoes a large bigint head unchanged when opening and committing', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const position = 9007199254740993n
    const recorder = recordingTransport({ bytes, digest, position })
    const session = await opened(recorder)
    expect(recorder.snapshots[0]?.expectedPosition).toBe(position)
    session.editor.addBlock({ parent: null, kind: 'paragraph', text: 'new' })
    await session.commit('commit-large-position')
    const sent = recorder.transactions[0]!
    expect(sent.expectedRevision.position).toBe(position)
    expect(sent['If-Match']).toBe(position.toString())
    session.dispose()
  })

  test('refuses an already-rounded numeric revision', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const unsafe = Number.MAX_SAFE_INTEGER + 1
    const recorder = recordingTransport({
      bytes,
      digest,
      position: unsafe,
      headPosition: unsafe,
    })
    await expect(
      TheoremDocumentSession.open({
        transport: recorder.transport,
        registration,
        documentId: DOCUMENT_ID,
        csrfToken: () => 'csrf-token',
      }),
    ).rejects.toThrow(/not an exact unsigned 64-bit integer/)
    // Nothing was sent: the refusal happens before the snapshot request.
    expect(recorder.snapshots).toHaveLength(0)
  })

  test('accepts the largest position a JS number holds exactly', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const position = Number.MAX_SAFE_INTEGER
    const recorder = recordingTransport({ bytes, digest, position })
    const session = await opened(recorder)
    expect(recorder.snapshots[0]?.expectedPosition).toBe(position)
    session.dispose()
  })
})

describe('committing', () => {
  test('sends this peer’s incremental bytes, not a snapshot', async () => {
    const { bytes, digest, ids } = await canonicalDocument(64)
    const recorder = recordingTransport({
      bytes,
      digest,
      position: 11,
      nextPosition: 12,
    })
    const session = await opened(recorder)
    session.editor.insertText({
      block: ids[0]!,
      at: { index: 0, space: 'scalar' },
      text: 'edited ',
    })
    await session.commit('commit-1')

    expect(recorder.transactions).toHaveLength(1)
    const sent = recorder.transactions[0]!
    expect(sent.updatesBase64).toHaveLength(1)
    const payload = fromBase64(sent.updatesBase64[0]!)
    // An incremental update is bounded by what was edited; a whole-document
    // snapshot of 64 blocks is far larger. This is the TR-B02/P01 property: no
    // whole-document write on an ordinary edit path.
    expect(payload.length).toBeLessThan(bytes.length / 4)

    // The bytes are the edit: applied to the base document they produce it.
    const base = LoroDoc.fromSnapshot(bytes)
    base.import(payload)
    const { canonicalOutline } = await import('../src/index.ts')
    expect(canonicalOutline(base)[0]?.text).toBe('edited block 0')

    // And the base document's own blocks are not in the payload.
    expect(payload.length).toBeLessThan(2_000)
    session.dispose()
  })

  test('carries the revision precondition verbatim, with the position as its header', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const position = 9007199254740991
    const recorder = recordingTransport({ bytes, digest, position })
    const session = await opened(recorder)
    session.editor.addBlock({ parent: null, kind: 'paragraph', text: 'new' })
    await session.commit('commit-2')
    const sent = recorder.transactions[0]!
    expect(sent.expectedRevision).toEqual({ contentDigest: digest, position })
    expect(sent['If-Match']).toBe('9007199254740991')
    expect(sent['Idempotency-Key']).toBe('commit-2')
    expect(sent.idempotencyKey).toBe('commit-2')
    expect(sent['X-CSRF-Token']).toBe('csrf-token')
    expect(sent.documentId).toBe(DOCUMENT_ID)
    expect(sent.documentIdPath).toBe(DOCUMENT_ID)
    expect(sent.schema).toBe(DOCUMENT_SCHEMA)
    session.dispose()
  })

  test('keeps what is typed while a commit is in flight for the next one', async () => {
    const { bytes, digest, ids } = await canonicalDocument(2)
    const recorder = recordingTransport({
      bytes,
      digest,
      position: 5,
      nextPosition: 6,
    })
    // Hold the first commit open, so a keystroke can land while the authority is
    // still reading: a person types through a save, they do not wait for it.
    let release: (() => void) | undefined
    let attempt = 0
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const transport: TheoremDocumentsTransport = {
      ...recorder.transport,
      transact: async (request) => {
        attempt += 1
        recorder.transactions.push(request)
        if (attempt === 1) await gate
        return receiptOf(6 + attempt - 1, digest, request.idempotencyKey)
      },
    }
    const session = await TheoremDocumentSession.open({
      transport,
      registration,
      documentId: DOCUMENT_ID,
      csrfToken: () => 'csrf-token',
      peer: 'peer-1',
    })
    session.editor.insertText({
      block: ids[0]!,
      at: { index: 0, space: 'scalar' },
      text: 'first ',
    })
    const inFlight = session.commit('commit-1')
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Typed while the first commit is being read.
    session.editor.insertText({
      block: ids[0]!,
      at: { index: 0, space: 'scalar' },
      text: 'second ',
    })
    release?.()
    await inFlight

    // The work authored during the request is the next commit's, not lost.
    expect(session.pending()).toBe(1)
    await session.commit('commit-2')
    expect(recorder.transactions).toHaveLength(2)

    const base = LoroDoc.fromSnapshot(bytes)
    for (const sent of recorder.transactions)
      for (const update of sent.updatesBase64) base.import(fromBase64(update))
    const { canonicalOutline } = await import('../src/index.ts')
    expect(canonicalOutline(base)[0]?.text).toBe('second first block 0')
    session.dispose()
  })

  test('refuses a commit with nothing authored, and sends nothing', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 4 })
    const session = await opened(recorder)
    await expect(session.commit('empty')).rejects.toThrow(/authored nothing/)
    expect(recorder.transactions).toHaveLength(0)
    session.dispose()
  })

  test('advances the revision it is based on, and only sends what came after', async () => {
    const { bytes, digest, ids } = await canonicalDocument(8)
    const recorder = recordingTransport({
      bytes,
      digest,
      position: 20,
      nextPosition: 21,
    })
    const session = await opened(recorder)
    session.editor.insertText({
      block: ids[0]!,
      at: { index: 0, space: 'scalar' },
      text: 'a ',
    })
    await session.commit('one')
    expect(session.revision.position).toBe(21)

    // Nothing new: the acknowledged vector moved with the commit, so the next
    // commit has nothing to send rather than resending the first edit.
    await expect(session.commit('two')).rejects.toThrow(/authored nothing/)

    session.editor.insertText({
      block: ids[1]!,
      at: { index: 0, space: 'scalar' },
      text: 'b ',
    })
    await session.commit('three')
    expect(recorder.transactions).toHaveLength(2)
    expect(recorder.transactions[1]?.expectedRevision.position).toBe(21)
    session.dispose()
  })

  test('keeps the bytes when the authority refuses, so a retry sends the work', async () => {
    const { bytes, digest, ids } = await canonicalDocument(2)
    const recorder = recordingTransport({ bytes, digest, position: 5 })
    const session = await opened(recorder)
    session.editor.insertText({
      block: ids[0]!,
      at: { index: 0, space: 'scalar' },
      text: 'x ',
    })
    expect(session.pending()).toBe(1)
    const refusing: TheoremDocumentsTransport = {
      ...recorder.transport,
      transact: async () => {
        throw new Error('revision conflict')
      },
    }
    const retried = await TheoremDocumentSession.open({
      transport: refusing,
      registration,
      documentId: DOCUMENT_ID,
      csrfToken: () => 'csrf-token',
    })
    retried.editor.insertText({
      block: retried.editor.blockIds()[0]!,
      at: { index: 0, space: 'scalar' },
      text: 'y ',
    })
    await expect(retried.commit('conflict')).rejects.toThrow(
      /revision conflict/,
    )
    expect(retried.pending()).toBe(1)
    retried.dispose()
    session.dispose()
  })
})

describe('inbound work', () => {
  test('applied under the inbound origin is never undone', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 2 })
    const session = await opened(recorder)
    const id = session.editor.blockIds()[0]!

    session.editor.insertText({
      block: id,
      at: { index: 0, space: 'scalar' },
      text: 'mine ',
    })
    // Work that arrived through Theorem's inbound path and was applied locally:
    // it is this peer's transaction, but it is not this peer's gesture, so a
    // local undo must leave it alone (the canonical engine excludes the same
    // prefix, lib.rs:187).
    session.editor.transact(
      [
        {
          type: 'text-insert',
          block: id,
          at: { index: 0, space: 'scalar' },
          text: 'theirs ',
        },
      ],
      { origin: 'theorem.inbound.agent' },
    )
    expect(session.editor.blockText(id)).toBe('theirs mine block 0')

    session.editor.undo()
    // The local edit went; the inbound one stayed. Without the excluded prefix
    // the undo would have taken the most recent transaction, which is theirs.
    expect(session.editor.blockText(id)).toBe('theirs block 0')
    session.dispose()
  })

  test('imported from another peer survives a local undo', async () => {
    const { bytes, digest } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 2 })
    const session = await opened(recorder)

    const peerDoc = LoroDoc.fromSnapshot(bytes)
    peerDoc.setPeerId(2)
    const peerText = peerDoc.getText(
      `text:${peerDoc.getTree('blocks').roots()[0]!.id}`,
    )
    peerText.insert(0, 'theirs ')
    peerDoc.commit()
    session.receive(peerDoc.export({ mode: 'update' }))

    const id = session.editor.blockIds()[0]!
    session.editor.insertText({
      block: id,
      at: { index: 0, space: 'scalar' },
      text: 'mine ',
    })
    expect(session.editor.blockText(id)).toBe('mine theirs block 0')
    session.editor.undo()
    expect(session.editor.blockText(id)).toBe('theirs block 0')
    session.dispose()
  })

  test('the inbound origin is the one the canonical engine excludes', () => {
    expect(INBOUND_ORIGIN_PREFIX).toBe('theorem.inbound.')
  })
})

describe('opening the copy this device kept', () => {
  test('binds the bytes without reading the authority, and edits on it are local bytes', async () => {
    const { bytes, digest, ids } = await canonicalDocument(2)
    const recorder = recordingTransport({ bytes, digest, position: 4 })
    const session = TheoremDocumentSession.openFrom(
      {
        transport: recorder.transport,
        registration,
        documentId: DOCUMENT_ID,
        csrfToken: () => 'csrf-token',
      },
      { bytes, revision: revision(4, digest) },
    )

    // Nothing was read: the authority was not asked for a head or a snapshot.
    expect(recorder.snapshots).toHaveLength(0)
    expect(session.revision).toEqual(revision(4, digest))
    expect(session.editor.blockIds()).toEqual(ids)

    // The copy is a document like any other: an edit on it is this peer's own
    // bytes, committed against the revision those bytes were read at.
    session.editor.insertText(
      { block: ids[0]!, at: { index: 0, space: 'utf16' }, text: 'held ' },
      { group: 'typing' },
    )
    expect(await session.commit('idem-held')).toMatchObject({ updates: 1 })
    const [sent] = recorder.transactions
    expect(sent?.expectedRevision).toEqual({
      position: 4,
      contentDigest: digest,
    })
    expect(sent?.['If-Match']).toBe('4')
  })
})

describe('a session whose delivery is its host’s', () => {
  test('queues nothing, and does not pretend to commit', async () => {
    const { bytes, digest, ids } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 2 })
    const session = TheoremDocumentSession.openFrom(
      {
        transport: recorder.transport,
        registration,
        documentId: DOCUMENT_ID,
        csrfToken: () => 'csrf-token',
        delivery: 'host',
      },
      { bytes, revision: revision(2, digest) },
    )
    expect(session.ownsDelivery).toBe(false)

    session.editor.insertText(
      { block: ids[0]!, at: { index: 0, space: 'utf16' }, text: 'host ' },
      { group: 'typing' },
    )
    // The batch is the host's from the commit: nothing is queued here, and the
    // bytes are still the session's own (what the host exports).
    expect(session.pending()).toBe(0)
    expect(
      fromBase64(toBase64(session.editor.exportUpdate())).length,
    ).toBeGreaterThan(0)

    // Asking this session to deliver is refused by name rather than sending a
    // second copy of work another owner already holds.
    await expect(session.commit('idem-host')).rejects.toBeInstanceOf(
      DocumentEngineRefusal,
    )
    expect(recorder.transactions).toHaveLength(0)
  })

  test('a session that was not told still queues and commits, unchanged', async () => {
    const { bytes, digest, ids } = await canonicalDocument(1)
    const recorder = recordingTransport({ bytes, digest, position: 2 })
    const session = await opened(recorder)
    expect(session.ownsDelivery).toBe(true)
    session.editor.insertText(
      { block: ids[0]!, at: { index: 0, space: 'utf16' }, text: 'queued ' },
      { group: 'typing' },
    )
    expect(session.pending()).toBe(1)
    expect(await session.commit('idem-queued')).toMatchObject({ updates: 1 })
    expect(recorder.transactions).toHaveLength(1)
  })
})
