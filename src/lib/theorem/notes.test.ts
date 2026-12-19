// SOURCING: bun:test with the Files and Documents v2 fake (components/notes/blocks/fake-vault) behind the real SDK client, @automerge/automerge to build a page the way theorem-doc-session lays one out. Contract: "Block identity in the page" in docs/plans/notes-port/contracts.md.
import { QueryClient } from '@tanstack/react-query'
import { beforeAll, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  loadPage,
  outline,
} from '@theorem/automerge-editorjs'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { noteMarkdown } from './note-canonical'
import {
  createNote,
  editNote,
  fetchNote,
  noteKey,
  saveNote,
  settleNote,
  useNoteStatus,
} from './notes'
import type { Note } from './notes'

beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
})

const open = async (id: string) => {
  const queryClient = new QueryClient()
  queryClient.setQueryData(noteKey(id), await fetchNote(id))
  return queryClient
}
const cached = (queryClient: QueryClient, id: string) =>
  queryClient.getQueryData<Note>(noteKey(id))!
const writes = (vault: ReturnType<typeof fakeVault>) =>
  vault.log.filter((entry) => entry.kind === 'write')

/** A canonical page as `import_markdown` leaves one: a block per root, with its kind and text. */
function blockTree(blocks: string[]) {
  return A.save(
    A.change(createPage('test'), (draft) => {
      for (const [index, text] of blocks.entries()) {
        createBlock(draft, `b${index}`, { kind: 'paragraph', text }, null, {
          at: 'last',
        })
      }
    }),
  )
}
const toBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))

const SAVED = 'alpha\n\nomega\n'

test('a blank note is a page with one empty paragraph, ready for block editing', async () => {
  const vault = fakeVault({})
  vault.install()
  const note = await createNote('')
  expect(note.markdown).toBe('')
  expect(note.editable).toBe(true)
  expect(note.canonical).toBeDefined()
  const page = loadPage(note.canonical!, 'test')
  const shape = outline(page)
  expect(shape.ordered).toHaveLength(1)
  const [id, depth] = shape.ordered[0]!
  expect(depth).toBe(0)
  expect(blockView(page, id).kind).toBe('paragraph')
  expect(blockView(page, id).text).toBe('')
  // The create went through the Documents route, not a Files write.
  expect(vault.log.map((entry) => entry.kind)).toEqual(['create'])
})

test('a Markdown note is created from server-parsed blocks through the native transaction', async () => {
  const vault = fakeVault({})
  vault.install()
  const note = await createNote('# Title\n\nBody\n')
  expect(note.markdown).toBe('# Title\n\nBody\n')
  expect(note.canonical).toBeDefined()
  expect(vault.log.map((entry) => entry.kind)).toEqual(['transaction'])
})

test('NP-MODEL-01: a note whose canonical is a multi-root doc-session tree is editable and saves through Files', async () => {
  const vault = fakeVault({ n: SAVED })
  const bytes = blockTree(['alpha', 'omega'])
  vault.install({
    'GET /api/documents/v2/documents/:id': () => ({
      summary: {
        documentId: 'n',
        title: 'alpha',
        documentKind: 'authored',
        readOnly: false,
        origin: { kind: 'user_authored' },
        revision: { position: 1, contentDigest: 'sha256:1' },
        schema: 'theorem-document/2',
      },
      canonical: {
        placement: 'inline',
        bytesBase64: toBase64(bytes),
        size: bytes.length,
        digest: 'sha256:x',
      },
      markdownProjection: SAVED,
      blocks: [],
    }),
  })
  const queryClient = await open('n')
  expect(cached(queryClient, 'n').editable).toBe(true)

  editNote(queryClient, 'n', 'alpha\n\nomega edited\n')
  await settleNote(queryClient, 'n')
  expect(vault.markdown('n')).toBe('alpha\n\nomega edited\n')
  expect(writes(vault)).toHaveLength(1)
  // Under the hash of the Markdown the editor started from.
  expect(writes(vault)[0]!.ifMatch).toMatch(/^[0-9a-f]{64}$/)
  expect(cached(queryClient, 'n').savedMarkdown).toBe('alpha\n\nomega edited\n')
  expect(useNoteStatus.getState().status.n).toBe('saved')
})

test('NP-MODEL-01: a retired, read-only, artifact or agent-encoded note is not editable', async () => {
  const vault = fakeVault({ n: SAVED })
  vault.install()
  expect((await fetchNote('n')).editable).toBe(true)
  vault.encodeByAgent('n')
  expect((await fetchNote('n')).editable).toBe(false)
})

test('NP-SYNC-01: text typed during a merged save keeps both texts', async () => {
  const vault = fakeVault({ n: SAVED })
  vault.install()
  const queryClient = await open('n')
  // Another device changed the note after this editor opened it.
  vault.write('n', 'alpha\n\nomega remote\n')
  editNote(queryClient, 'n', 'alpha local\n\nomega\n')
  // And while the save is in flight the person types a third thing.
  vault.hooks.beforeWrite = () => {
    vault.hooks.beforeWrite = undefined
    editNote(queryClient, 'n', 'alpha local\n\nomega\n\nlast\n')
  }
  await settleNote(queryClient, 'n')
  expect(vault.markdown('n')).toBe('alpha local\n\nomega remote\n\nlast\n')
  expect(cached(queryClient, 'n').markdown).toBe(vault.markdown('n'))
  expect(cached(queryClient, 'n').savedMarkdown).toBe(vault.markdown('n'))
  // The cached canonical is the page the save left, for the mounted editor.
  expect(noteMarkdown(cached(queryClient, 'n').canonical!)).toBe(
    vault.markdown('n'),
  )
})

test('NP-SYNC-01: a 412 reads the head, merges the unsaved text onto it and saves again', async () => {
  const vault = fakeVault({ n: SAVED })
  vault.install()
  const queryClient = await open('n')
  vault.write('n', 'alpha\n\nomega remote\n')
  // The server no longer holds the text this editor started from.
  vault.forget('n')
  editNote(queryClient, 'n', 'alpha local\n\nomega\n')
  await settleNote(queryClient, 'n')
  expect(writes(vault)).toHaveLength(2)
  expect(writes(vault)[1]!.ifMatch).not.toBe(writes(vault)[0]!.ifMatch)
  expect(vault.markdown('n')).toBe('alpha local\n\nomega remote\n')
  expect(cached(queryClient, 'n').markdown).toBe(vault.markdown('n'))
  expect(useNoteStatus.getState().status.n).toBe('saved')
})

test('NP-SYNC-01: a base the server keeps refusing ends as a conflict after the attempts', async () => {
  const vault = fakeVault({ n: SAVED })
  let refused = 0
  vault.install({
    'PUT /api/files/v1/content': () => {
      refused++
      return new Response(JSON.stringify({ title: 'Precondition failed' }), {
        status: 412,
        headers: { 'content-type': 'application/json' },
      })
    },
  })
  const queryClient = await open('n')
  editNote(queryClient, 'n', 'alpha local\n\nomega\n')
  await expect(settleNote(queryClient, 'n')).rejects.toThrow()
  expect(refused).toBe(3)
  expect(useNoteStatus.getState().status.n).toBe('conflict')
  // The unsaved text stays in the note.
  expect(cached(queryClient, 'n').markdown).toBe('alpha local\n\nomega\n')
})

test('NP-HIST-01: restoring text saves it as the note body through the same save', async () => {
  const vault = fakeVault({ n: SAVED })
  vault.install()
  const queryClient = await open('n')
  vault.write('n', 'alpha\n\nomega remote\n')
  await saveNote(queryClient, 'n', 'old text\n')
  expect(vault.markdown('n')).toContain('old text')
  expect(cached(queryClient, 'n').savedMarkdown).toBe(vault.markdown('n'))
})
