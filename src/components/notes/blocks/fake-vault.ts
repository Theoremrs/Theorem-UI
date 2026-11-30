// SOURCING: stories/fake-theorem (the fetch the real SDK client runs against), node:crypto (the sha256 Files reports as a content hash), lib/theorem/note-canonical (encodeNote for a snapshot, mergeText as theorem-files merge_text) and note-blocks (splitBlocks, the blocks Theorem reads out of Markdown). Test support: a Theorem in memory that keeps the Files rules for a note body (PUT /content under If-Match, a merge onto the head when the base is an earlier text, 412 for a base it never held) and the contract's block and section reads and several-document transaction.
import { createHash } from 'node:crypto'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { encodeNote, mergeText } from '@/lib/theorem/note-canonical'
import { splitBlocks } from '@/lib/theorem/note-blocks'
import { refreshEntries } from '@/lib/theorem/notes-index/resolve'

const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))

const hashOf = (markdown: string) =>
  createHash('sha256').update(markdown).digest('hex')

type Stored = {
  markdown: string
  position: number
  path: string
  /** Every text the note has held, by hash: a base the server can merge from. */
  held: Map<string, string>
  /** An origin other than a person's own, as Theorem records it. */
  origin?: { kind: string }
}

type Write = {
  kind: 'write' | 'transaction' | 'create'
  /** The documents a write touched, by id; `create` for a new one. */
  documents: string[]
  ifMatch?: string | null
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/** What Files answers when a write's base is not one the note ever held. */
const refused = () => json(412, { title: 'Precondition failed' })

export function fakeVault(seed: Record<string, string>) {
  const notes = new Map<string, Stored>()
  const log: Write[] = []
  let made = 0
  const hold = (note: Stored, markdown: string) => {
    note.markdown = markdown
    note.position += 1
    note.held.set(hashOf(markdown), markdown)
  }
  const add = (id: string, markdown: string) => {
    const note: Stored = {
      markdown: '',
      position: 0,
      path: `Notes/${id}.md`,
      held: new Map(),
    }
    hold(note, markdown)
    notes.set(id, note)
  }
  for (const [id, markdown] of Object.entries(seed)) add(id, markdown)

  const idAt = (path: string) =>
    [...notes].find(([, note]) => note.path === path)?.[0]
  const markdownOf = (id: string) => notes.get(id)!.markdown
  const summary = (id: string) => {
    const note = notes.get(id)!
    return {
      documentId: id,
      title: note.markdown
        .split('\n')[0]!
        .replace(/^#+\s*/, '')
        .slice(0, 120),
      documentKind: 'authored',
      readOnly: false,
      origin: note.origin ?? {
        kind: 'user_authored',
        actorId: 'p',
        originSurface: 'test',
      },
      revision: {
        position: note.position,
        contentDigest: `sha256:${note.position}`,
      },
      schema: 'theorem-document/2',
    }
  }
  const entry = (id: string) => ({
    entryId: `doc:${id}`,
    path: notes.get(id)!.path,
    kind: 'file',
    size: markdownOf(id).length,
    mtimeMs: 0,
    backing: 'document',
    readOnly: false,
    placed: true,
    contentHash: hashOf(markdownOf(id)),
    document: {
      documentId: id,
      documentKind: 'authored',
      origin: summary(id).origin,
      revision: summary(id).revision,
      collectionIds: [],
    },
  })
  /** The blocks Theorem reads out of a note: a `^id` is the id, else the position names it. */
  const blocksOf = (id: string) =>
    splitBlocks(markdownOf(id)).map((piece, i) => ({
      blockId: piece.id ?? `node-${i}`,
      blockKind: piece.kind,
      text: piece.id ? `${piece.md} ^${piece.id}` : piece.md,
      attributes: {},
    }))
  const snapshot = (id: string) => {
    const bytes = encodeNote(markdownOf(id))
    return {
      summary: summary(id),
      canonical: {
        placement: 'inline',
        bytesBase64: toBase64(bytes),
        size: bytes.length,
        digest: 'sha256:x',
      },
      markdownProjection: markdownOf(id),
      blocks: blocksOf(id),
    }
  }
  /** The text a write of `data` made from `base` leaves, or undefined when the base is unknown. */
  const merge = (note: Stored, base: string | null, data: string) => {
    if (base === null || base === hashOf(note.markdown))
      return { markdown: data, merged: false }
    const earlier = note.held.get(base)
    const markdown =
      earlier === undefined
        ? undefined
        : mergeText(earlier, note.markdown, data)
    return markdown === undefined ? undefined : { markdown, merged: true }
  }
  const sections = (id: string, heading: string) => {
    const blocks = blocksOf(id)
    const start = blocks.findIndex(
      (b) =>
        b.blockKind === 'heading' && b.text.replace(/^#+\s*/, '') === heading,
    )
    if (start < 0) return []
    const level = /^#+/.exec(blocks[start]!.text)![0].length
    const end = blocks.findIndex(
      (b, i) =>
        i > start &&
        b.blockKind === 'heading' &&
        /^#+/.exec(b.text)![0].length <= level,
    )
    return blocks.slice(start, end < 0 ? undefined : end)
  }
  const read = (block: ReturnType<typeof blocksOf>[number]) => ({
    block_id: block.blockId,
    kind: block.blockKind,
    markdown: block.text,
    heading_path: '',
  })

  /** Runs as a Files write arrives, before the server looks at it: what happens while a save is in flight. */
  const hooks: { beforeWrite?: () => void | Promise<void> } = {}

  const routes: FakeRoutes = {
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents/:id': ({ id }) =>
      notes.has(id!) ? snapshot(id!) : json(404, { title: 'No such note' }),
    'GET /api/files/v1/entries': () => ({
      schema: 'theorem-files/1',
      entries: [...notes.keys()].map(entry),
    }),
    'GET /api/files/v1/content': (_p, request) => {
      const id = idAt(new URL(request.url).searchParams.get('path') ?? '')
      return id
        ? {
            schema: 'theorem-files/1',
            entry: entry(id),
            encoding: 'utf8',
            data: markdownOf(id),
            contentHash: hashOf(markdownOf(id)),
          }
        : json(404, { title: 'No such file' })
    },
    'PUT /api/files/v1/content': async (_p, request) => {
      const body = (await request.json()) as { path: string; data: string }
      const ifMatch = request.headers.get('If-Match')
      await hooks.beforeWrite?.()
      log.push({
        kind: 'write',
        documents: [idAt(body.path) ?? body.path],
        ifMatch,
      })
      const id = idAt(body.path)
      if (!id) return json(404, { title: 'No such file' })
      const note = notes.get(id)!
      const result = merge(note, ifMatch, body.data)
      if (!result) return refused()
      hold(note, result.markdown)
      return {
        schema: 'theorem-files/1',
        entry: entry(id),
        contentHash: hashOf(result.markdown),
        merged: result.merged,
      }
    },
    'POST /api/documents/v2/transactions': async (_p, request) => {
      const body = (await request.json()) as {
        documents: Array<{
          create?: { markdown: string }
          documentId?: string
          baseHash?: string
          markdown?: string
        }>
      }
      log.push({
        kind: 'transaction',
        documents: body.documents.map((d) => d.documentId ?? 'create'),
      })
      // All or none: one base the server cannot merge from refuses the whole request.
      const results = body.documents.map((d) =>
        d.documentId
          ? merge(notes.get(d.documentId)!, d.baseHash ?? null, d.markdown!)
          : { markdown: d.create!.markdown, merged: false },
      )
      if (results.some((result) => !result)) return refused()
      const written = body.documents.map((d, i) => {
        if (d.documentId) {
          hold(notes.get(d.documentId)!, results[i]!.markdown)
          return d.documentId
        }
        const id = `made-${++made}`
        add(id, results[i]!.markdown)
        return id
      })
      return { documents: written.map(summary) }
    },
    'POST /api/documents/v2/documents': async (_p, request) => {
      const body = (await request.json()) as {
        body: { markdownProjection: string }
      }
      const id = `made-${++made}`
      add(id, body.body.markdownProjection)
      log.push({ kind: 'create', documents: [id] })
      return { document: summary(id) }
    },
    'GET /api/documents/v2/documents/:id/blocks/:block': ({ id, block }) => {
      const found = blocksOf(id!).find((b) => b.blockId === block)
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
    hooks,
    /** The server loses the texts it could merge from: only the head is a known base. */
    forget: (id: string) => {
      const note = notes.get(id)!
      note.held = new Map([[hashOf(note.markdown), note.markdown]])
    },
    markdown: markdownOf,
    /** What another tab's write does: the server's text changes under the client. */
    write: (id: string, markdown: string) => hold(notes.get(id)!, markdown),
    /** Marks a note as written by an agent, which Files will not write. */
    encodeByAgent: (id: string) => {
      notes.get(id)!.origin = { kind: 'agent_encoded' }
    },
    install: (extra: FakeRoutes = {}) => {
      refreshEntries()
      return installFakeTheorem({ ...routes, ...extra })
    },
  }
}
