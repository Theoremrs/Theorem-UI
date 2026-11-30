// SOURCING: bun:test with the Documents v2 fake (components/notes/blocks/fake-vault) behind the real SDK client, and loro-crdt to read what was written.
import { QueryClient } from '@tanstack/react-query'
import { beforeAll, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { isBlockDoc, readBlocks } from '@/lib/theorem/note-blocks'
import { fetchNote, noteKey } from '@/lib/theorem/notes'
import {
  convertOnOpen,
  editSlice,
  moveBlocks,
  pageFromBlocks,
  referenceBlock,
  readSlice,
} from './blocks'

beforeAll(() => {
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
})

const loaded = async (_vault: ReturnType<typeof fakeVault>, id: string) => {
  const queryClient = new QueryClient()
  queryClient.setQueryData(noteKey(id), await fetchNote(id))
  return queryClient
}
const blocksOf = (vault: ReturnType<typeof fakeVault>, id: string) =>
  readBlocks(LoroDoc.fromSnapshot(vault.notes.get(id)!.bytes))

const B = '# B\n\n## Setup\n\nInstall the thing.\n\n## Use\n\nRun the thing.\n'

test('NP-MODEL-01 UI: a legacy note becomes a block note on open, and its blocks keep their ids through edits', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  const before = vault.markdown('b')
  expect(isBlockDoc(LoroDoc.fromSnapshot(vault.notes.get('b')!.bytes))).toBe(
    false,
  )

  await convertOnOpen(queryClient, await fetchNote('b'))
  expect(isBlockDoc(LoroDoc.fromSnapshot(vault.notes.get('b')!.bytes))).toBe(
    true,
  )
  expect(vault.markdown('b')).toBe(before)
  const ids = blocksOf(vault, 'b').map((block) => block.id)
  expect(new Set(ids).size).toBe(ids.length)

  // An edit to one block leaves every other block's id alone.
  const note = await fetchNote('b')
  const edited = note.markdown.replace(
    'Install the thing.',
    'Install the thing twice.',
  )
  await editSlice(
    queryClient,
    'b',
    blocksOf(vault, 'b').map((b) => ({ id: b.id, text: b.md })),
    edited,
    0,
  )
  const after = blocksOf(vault, 'b')
  expect(after.map((block) => block.id)).toEqual(ids)
  expect(vault.markdown('b')).toContain('Install the thing twice.')
})

test('NP-BLOCK-01: referencing a block marks only that block with its id', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  const id = await referenceBlock(queryClient, 'b', {
    text: 'Install the thing.',
  })
  expect(id).toMatch(/^[a-z0-9]{4,}$/)
  const marked = blocksOf(vault, 'b').filter((block) => block.ref)
  expect(marked.map((block) => block.id)).toEqual([id])
  expect(vault.markdown('b')).toContain(`Install the thing. ^${id}`)
  expect(vault.markdown('b').match(/ \^[a-z0-9]+/g)).toHaveLength(1)
  // Asking again for the same block gives the same id.
  expect(
    await referenceBlock(queryClient, 'b', { text: 'Install the thing.' }),
  ).toBe(id)
})

test('NP-BLOCK-02: a slice is read from its source and an edit lands in the source under its own revision', async () => {
  const vault = fakeVault({ a: '# A\n\nSee below.\n', b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  await convertOnOpen(queryClient, await fetchNote('b'))
  const slice = await readSlice('b', { heading: 'Setup' })
  expect(slice.map((block) => block.markdown).join('\n')).toContain(
    'Install the thing.',
  )
  const scope = slice.map((block) => ({
    id: block.blockId,
    text: block.markdown,
  }))
  const revision = vault.notes.get('b')!.position

  await editSlice(
    queryClient,
    'b',
    scope,
    '## Setup\n\nInstall it carefully.\n',
    0,
  )
  const wrote = vault.log.filter((entry) => entry.kind === 'transact')
  expect(wrote.at(-1)!.documents).toEqual(['b'])
  expect(wrote.at(-1)!.ifMatch).toContain(String(revision))
  expect(
    vault.log.filter(
      (entry) => entry.kind === 'revise' && entry.documents[0] === 'a',
    ),
  ).toHaveLength(0)
  // After a reload B shows the edit, and the part outside the slice is untouched.
  const reloaded = await fetchNote('b')
  expect(reloaded.markdown).toContain('Install it carefully.')
  expect(reloaded.markdown).toContain('Run the thing.')
})

test('NP-BLOCK-05: moving blocks writes the new page and the source in one transaction', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  const moved = '## Setup\n\nInstall the thing.\n'
  const result = await moveBlocks(queryClient, {
    source: 'b',
    moved,
    rest: (title) => B.replace(moved, `[[${title}]]\n`),
  })
  const transactions = vault.log.filter((entry) => entry.kind === 'transaction')
  expect(transactions).toHaveLength(1)
  expect(transactions[0]!.documents).toEqual(['create', 'b'])
  expect(vault.log.filter((entry) => entry.kind === 'create')).toHaveLength(0)
  expect(result.title).toBe('Setup')
  expect(vault.markdown('b')).toContain(`[[${result.title}]]`)
  expect(vault.markdown('b')).not.toContain('Install the thing.')
  expect(vault.markdown(result.documentId!)).toContain('Install the thing.')
  expect(vault.markdown(result.documentId!).startsWith('#')).toBe(true)
})

test('NP-BLOCK-05: moving into another note appends there and changes both notes together', async () => {
  const vault = fakeVault({ b: B, c: '# C\n\nHere.\n' })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  await moveBlocks(queryClient, {
    source: 'b',
    moved: '## Use\n\nRun the thing.\n',
    into: 'c',
    rest: () => '# B\n\n## Setup\n\nInstall the thing.\n\n[[C]]\n',
  })
  expect(vault.markdown('c')).toContain('Run the thing.')
  expect(vault.markdown('b')).toContain('[[C]]')
  expect(
    vault.log.filter((entry) => entry.kind === 'transaction')[0]!.documents,
  ).toEqual(['c', 'b'])
})

test('NP-BLOCK-05: the first line of the moved blocks becomes the page title', () => {
  expect(
    pageFromBlocks('Plain first line\n\nSecond.\n').markdown.startsWith(
      '# Plain first line',
    ),
  ).toBe(true)
  expect(
    pageFromBlocks('## Already a heading\n\nBody.\n').markdown.startsWith(
      '## Already a heading',
    ),
  ).toBe(true)
})
