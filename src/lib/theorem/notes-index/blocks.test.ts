// SOURCING: bun:test with the Files and Documents v2 fake (components/notes/blocks/fake-vault) behind the real SDK client.
import { QueryClient } from '@tanstack/react-query'
import { beforeAll, expect, test } from 'bun:test'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { fetchNote, noteKey } from '@/lib/theorem/notes'
import {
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
const writes = (vault: ReturnType<typeof fakeVault>) =>
  vault.log.filter((entry) => entry.kind === 'write')

const B = '# B\n\n## Setup\n\nInstall the thing.\n\n## Use\n\nRun the thing.\n'

test('NP-BLOCK-01: referencing a block appends its ^id to the end of its last line, once', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  const id = await referenceBlock(queryClient, 'b', {
    text: 'Install the thing.',
  })
  expect(id).toMatch(/^[a-z0-9]{6}$/)
  expect(vault.markdown('b')).toBe(
    B.replace('Install the thing.', `Install the thing. ^${id}`),
  )
  expect(vault.markdown('b').match(/ \^[a-z0-9]+/g)).toHaveLength(1)
  // The open note shows it, and the write was an ordinary Files save of the note.
  expect(
    queryClient.getQueryData<Awaited<ReturnType<typeof fetchNote>>>(
      noteKey('b'),
    )!.markdown,
  ).toContain(`^${id}`)
  expect(writes(vault)).toHaveLength(1)
  // Asking again for the same block gives the same id and writes nothing.
  expect(
    await referenceBlock(queryClient, 'b', { text: 'Install the thing.' }),
  ).toBe(id)
  expect(writes(vault)).toHaveLength(1)
})

test('NP-BLOCK-01: a block that already ends with an id gives that id', async () => {
  const vault = fakeVault({ b: '# B\n\nKept. ^keep01\n' })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  expect(await referenceBlock(queryClient, 'b', { text: 'Kept.' })).toBe(
    'keep01',
  )
  expect(writes(vault)).toHaveLength(0)
})

test('NP-BLOCK-01: a code block or embed is given its id on its own line, as Obsidian writes it', async () => {
  const C = '# C\n\n```ts\nconst x = 1\n```\n\nAfter.\n'
  const vault = fakeVault({ c: C })
  vault.install()
  const queryClient = await loaded(vault, 'c')
  const id = await referenceBlock(queryClient, 'c', { text: 'const x = 1' })
  expect(vault.markdown('c')).toBe(
    C.replace('```\n\nAfter.', `\`\`\`\n\n^${id}\n\nAfter.`),
  )
  // Read back, the id names the code block and the next block is untouched.
  expect(await referenceBlock(queryClient, 'c', { text: 'const x = 1' })).toBe(
    id,
  )
  expect(writes(vault)).toHaveLength(1)
})

test('NP-BLOCK-02: a slice is read from its source and an edit writes the whole note with only that slice changed', async () => {
  const vault = fakeVault({ a: '# A\n\nSee below.\n', b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  const slice = await readSlice('b', { heading: 'Setup' })
  expect(slice.map((block) => block.markdown).join('\n')).toContain(
    'Install the thing.',
  )
  const scope = slice.map((block) => ({
    id: block.blockId,
    text: block.markdown,
  }))

  await editSlice(
    queryClient,
    'b',
    scope,
    '## Setup\n\nInstall it carefully.\n',
    0,
  )
  expect(vault.markdown('b')).toBe(
    B.replace('Install the thing.', 'Install it carefully.'),
  )
  const wrote = writes(vault)
  expect(wrote).toHaveLength(1)
  expect(wrote[0]!.documents).toEqual(['b'])
  // Under the hash of the Markdown the note was opened with.
  expect(wrote[0]!.ifMatch).toMatch(/^[0-9a-f]{64}$/)
  expect(wrote.filter((entry) => entry.documents[0] === 'a')).toHaveLength(0)
  const reloaded = await fetchNote('b')
  expect(reloaded.markdown).toContain('Install it carefully.')
  expect(reloaded.markdown).toContain('Run the thing.')
})

test('NP-BLOCK-02: an embed edit keeps what was typed elsewhere in the note meanwhile', async () => {
  const vault = fakeVault({ b: B })
  vault.install()
  const queryClient = await loaded(vault, 'b')
  const slice = await readSlice('b', { block: 'node-2' })
  // Another tab changed the title after this client read the note.
  vault.write('b', B.replace('# B', '# B renamed'))
  await editSlice(
    queryClient,
    'b',
    slice.map((block) => ({ id: block.blockId, text: block.markdown })),
    'Install it carefully.\n',
    0,
  )
  expect(vault.markdown('b')).toBe(
    B.replace('# B', '# B renamed').replace(
      'Install the thing.',
      'Install it carefully.',
    ),
  )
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
