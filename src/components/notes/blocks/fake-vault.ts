// SOURCING: stories/fake-theorem (the fetch the real SDK client runs against), loro-crdt (the documents the fake keeps, as the Rust session keeps them), lib/theorem/note-canonical and note-blocks (the same canonical form the client writes). Test support: a Documents v2 server in memory that keeps the contract's rules (If-Match, one transaction for several documents, block and section reads).
import { LoroDoc } from 'loro-crdt/base64'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { encodeNote, noteMarkdown } from '@/lib/theorem/note-canonical'
import { encodeBlocks, isBlockDoc, readBlocks } from '@/lib/theorem/note-blocks'

const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
const fromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

type Stored = { bytes: Uint8Array; position: number }

type Write = {
  kind: 'revise' | 'transact' | 'transaction' | 'create'
  /** The documents a transaction wrote, by id; `create` for a new one. */
  documents: string[]
  ifMatch?: string | null
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

export function fakeVault(
  seed: Record<string, string>,
  options: { blocks?: string[] } = {},
) {
  const notes = new Map<string, Stored>()
  const log: Write[] = []
  let made = 0
  for (const [id, markdown] of Object.entries(seed))
    notes.set(id, {
      bytes: options.blocks?.includes(id)
        ? encodeBlocks(markdown)
        : encodeNote(markdown),
      position: 1,
    })

  const markdownOf = (id: string) => noteMarkdown(notes.get(id)!.bytes) ?? ''
  const summary = (id: string) => {
    const note = notes.get(id)!
    const markdown = markdownOf(id)
    return {
      documentId: id,
      title: markdown
        .split('\n')[0]!
        .replace(/^#+\s*/, '')
        .slice(0, 120),
      documentKind: 'authored',
      readOnly: false,
      origin: { kind: 'user_authored', actorId: 'p', originSurface: 'test' },
      revision: {
        position: note.position,
        contentDigest: `sha256:${note.position}`,
      },
      schema: 'theorem-document/2',
    }
  }
  const snapshot = (id: string) => {
    const note = notes.get(id)!
    const doc = LoroDoc.fromSnapshot(note.bytes)
    return {
      summary: summary(id),
      canonical: {
        placement: 'inline',
        bytesBase64: toBase64(note.bytes),
        size: note.bytes.length,
        digest: 'sha256:x',
      },
      markdownProjection: markdownOf(id),
      blocks: isBlockDoc(doc)
        ? readBlocks(doc).map((block) => ({
            blockId: block.id,
            blockKind: block.kind,
            text: block.md,
            attributes: {},
          }))
        : [],
    }
  }
  const stale = (id: string, expected: unknown) =>
    (expected as { position?: number } | undefined)?.position !==
    notes.get(id)?.position
  const apply = (id: string, updates: string[]) => {
    const note = notes.get(id)!
    const doc = LoroDoc.fromSnapshot(note.bytes)
    for (const update of updates) doc.import(fromBase64(update))
    doc.commit()
    note.bytes = doc.export({ mode: 'snapshot' })
    note.position += 1
  }
  const sections = (id: string, heading: string) => {
    const blocks = readBlocks(LoroDoc.fromSnapshot(notes.get(id)!.bytes))
    const start = blocks.findIndex(
      (b) => b.kind === 'heading' && b.md.replace(/^#+\s*/, '') === heading,
    )
    if (start < 0) return []
    const level = /^#+/.exec(blocks[start]!.md)![0].length
    const end = blocks.findIndex(
      (b, i) =>
        i > start &&
        b.kind === 'heading' &&
        /^#+/.exec(b.md)![0].length <= level,
    )
    return blocks.slice(start, end < 0 ? undefined : end)
  }
  const read = (block: ReturnType<typeof readBlocks>[number]) => ({
    block_id: block.id,
    kind: block.kind,
    markdown: block.ref ? `${block.md} ^${block.id}` : block.md,
    heading_path: '',
  })

  const routes: FakeRoutes = {
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents/:id': ({ id }) =>
      notes.has(id!) ? snapshot(id!) : json(404, { title: 'No such note' }),
    'PUT /api/documents/v2/documents/:id': async ({ id }, request) => {
      const body = (await request.json()) as {
        expectedRevision: unknown
        body: { canonical: { bytesBase64: string } }
      }
      log.push({
        kind: 'revise',
        documents: [id!],
        ifMatch: request.headers.get('If-Match'),
      })
      if (stale(id!, body.expectedRevision))
        return json(409, { title: 'Revision conflict' })
      const note = notes.get(id!)!
      note.bytes = fromBase64(body.body.canonical.bytesBase64)
      note.position += 1
      return { document: summary(id!) }
    },
    'POST /api/documents/v2/documents/:id/transactions': async (
      { id },
      request,
    ) => {
      const body = (await request.json()) as {
        expectedRevision: unknown
        updatesBase64: string[]
      }
      log.push({
        kind: 'transact',
        documents: [id!],
        ifMatch: request.headers.get('If-Match'),
      })
      if (stale(id!, body.expectedRevision))
        return json(409, { title: 'Revision conflict' })
      const previous = notes.get(id!)!.position
      apply(id!, body.updatesBase64)
      return {
        document: summary(id!),
        previousRevision: { position: previous },
      }
    },
    'POST /api/documents/v2/transactions': async (_p, request) => {
      const body = (await request.json()) as {
        documents: Array<{
          create?: { canonical: { bytesBase64: string } }
          documentId?: string
          expectedRevision?: unknown
          updatesBase64?: string[]
        }>
      }
      const touched = body.documents.map((d) => d.documentId ?? 'create')
      log.push({ kind: 'transaction', documents: touched })
      // All or none: one stale document refuses the whole transaction.
      if (
        body.documents.some(
          (d) => d.documentId && stale(d.documentId, d.expectedRevision),
        )
      )
        return json(409, { title: 'Revision conflict' })
      const written: string[] = []
      for (const entry of body.documents) {
        if (entry.create) {
          const id = `made-${++made}`
          notes.set(id, {
            bytes: fromBase64(entry.create.canonical.bytesBase64),
            position: 1,
          })
          written.push(id)
        } else if (entry.documentId) {
          apply(entry.documentId, entry.updatesBase64 ?? [])
          written.push(entry.documentId)
        }
      }
      return { documents: written.map(summary) }
    },
    'POST /api/documents/v2/documents': async (_p, request) => {
      const body = (await request.json()) as {
        body: { canonical: { bytesBase64: string } }
      }
      const id = `made-${++made}`
      notes.set(id, {
        bytes: fromBase64(body.body.canonical.bytesBase64),
        position: 1,
      })
      log.push({ kind: 'create', documents: [id] })
      return { document: summary(id) }
    },
    'GET /api/documents/v2/documents/:id/blocks/:block': ({ id, block }) => {
      const found = readBlocks(
        LoroDoc.fromSnapshot(notes.get(id!)!.bytes),
      ).find((b) => b.id === block)
      return found
        ? { ...read(found), revision: { position: notes.get(id!)!.position } }
        : json(404, { title: 'No such block' })
    },
    'GET /api/documents/v2/documents/:id/sections': ({ id }, request) => {
      const heading = new URL(request.url).searchParams.get('heading') ?? ''
      return {
        blocks: sections(id!, heading).map(read),
        revision: { position: notes.get(id!)!.position },
      }
    },
  }

  return {
    log,
    notes,
    markdown: markdownOf,
    /** What another tab's save would do to a note: the server's text changes under the client. */
    install: (extra: FakeRoutes = {}) =>
      installFakeTheorem({ ...routes, ...extra }),
  }
}
