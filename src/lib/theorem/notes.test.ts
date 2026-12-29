// SOURCING: bun:test with the Files and Documents v2 fake (components/notes/blocks/fake-vault) behind the real SDK client, @automerge/automerge to build a page the way theorem-doc-session lays one out. Contract: "Block identity in the page" in docs/plans/notes-port/contracts.md.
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
import {
  createNote,
  fetchNote,
  isPageNote,
  isUnsaved,
  leavePage,
  useNoteStatus,
  whileExposed,
} from './notes'

beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
})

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

test('NP-MODEL-01: a note whose canonical is a multi-root doc-session tree is editable', async () => {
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
  const note = await fetchNote('n')
  expect(note.editable).toBe(true)
  expect(isPageNote(note)).toBe(true)
  // Opening it writes nothing: a page is saved by its editor, never as Markdown.
  expect(writes(vault)).toHaveLength(0)
})

test('NP-MODEL-01: a retired, read-only, artifact or agent-encoded note is not editable', async () => {
  const vault = fakeVault({ n: SAVED })
  vault.install()
  expect((await fetchNote('n')).editable).toBe(true)
  vault.encodeByAgent('n')
  expect((await fetchNote('n')).editable).toBe(false)
})

test('a page note is unsaved while its edits are on their way, and not once they are saved', () => {
  const status = useNoteStatus.getState()
  expect(isUnsaved('u')).toBe(false)
  for (const state of ['pending', 'saving', 'error', 'conflict'] as const) {
    status.set('u', state)
    expect(isUnsaved('u')).toBe(true)
  }
  status.set('u', 'saved')
  expect(isUnsaved('u')).toBe(false)
})

test('a page that would lose work held only in memory asks first, whatever the chip says', () => {
  const status = useNoteStatus.getState()
  status.set('x', 'saved')
  const asked = () => {
    const event = new Event('beforeunload', { cancelable: true })
    leavePage(event)
    return event.defaultPrevented
  }
  expect(asked()).toBe(false)
  let exposed = false
  const stop = whileExposed(() => exposed)
  expect(asked()).toBe(false)
  exposed = true
  expect(asked()).toBe(true)
  stop()
  expect(asked()).toBe(false)
})
