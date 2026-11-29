// SOURCING: bun:test with the workspace render harness (test/workspace), as
// note-toolbox.test.tsx renders NoteEditor beside a pane-keyed tool; the
// block registry, the tools group's Insert tab and the theorem-embed fence
// (blocks/registry, notes-shelf's InsertTab, lib/theorem/embeds). Design amendment 1.2 §3 (W03): a block
// nobody foresaw, installed while a page is open, reaches the shelf, the slash
// menu and insertion by id, and draws what an agent wrote.
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import type { SVGProps } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { embedFence } from '@/lib/theorem/embeds'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { NoteEditor } from '../note-editor'
import { InsertTab } from '../notes-shelf'
import { useNoteTools } from '../note-tools'
import { insertBlock, registerBlock } from './registry'
import type { BlockContribution } from './registry'

const uninstalls: Array<() => void> = []
afterEach(() => {
  for (const uninstall of uninstalls.splice(0)) act(() => uninstall())
  cleanup()
})

const page = (documentId: string, markdown: string): Note => ({
  documentId,
  title: 'Page',
  markdown,
  savedMarkdown: markdown,
  revision: { position: 3, contentDigest: 'digest' },
  canonical: undefined,
  documentKind: 'authored',
  editable: true,
  origin: {
    kind: 'user_authored',
    actorId: 'person:test',
    originSurface: 'test',
  },
  retired: false,
})

const Mark = (props: SVGProps<SVGSVGElement>) => <svg {...props} />

/** A block no default knows: an extension's timeline, stored as an embed fence. */
const timeline: BlockContribution = {
  id: 'test.timeline',
  label: 'Timeline',
  icon: Mark,
  group: 'extensions',
  kinds: ['page'],
  version: 1,
  keywords: ['schedule'],
  embed: {
    kind: 'test.timeline',
    render: ({ embed }) => <div data-timeline={embed.id}>{embed.title}</div>,
  },
  insert: (tools) =>
    tools.insertMarkdown(
      embedFence({ kind: 'test.timeline', id: 'tl-1', title: 'Launch', v: 1 }),
    ),
}

const install = (block: BlockContribution) =>
  act(() => {
    uninstalls.push(registerBlock(block))
  })

async function openPage(note: Note) {
  const key = `note:${note.documentId}`
  const pane = await render(<NoteEditor note={note} toolsKey={key} />)
  pane.queryClient.setQueryData(noteKey(note.documentId), note)
  await waitFor(() => pane.container.querySelector('.ProseMirror'))
  return { key, pane }
}

test('a block installed while the page is open is on the shelf and inserts by id', async () => {
  const note = page('registry-shelf', 'Saved.')
  const { key, pane } = await openPage(note)
  const shelf = await render(<InsertTab paneId={key} />)
  shelf.queryClient.setQueryData(noteKey(note.documentId), note)
  await waitFor(() =>
    shelf.container.querySelector('[data-block="theorem.text"]:not(:disabled)'),
  )
  expect(
    shelf.container.querySelector('[data-block="test.timeline"]'),
  ).toBeNull()

  install(timeline)
  const row = await waitFor(() =>
    shelf.container.querySelector('[data-block="test.timeline"]'),
  )
  expect(row.closest('section')?.getAttribute('aria-label')).toBe(
    'Installed extensions',
  )
  expect(row.getAttribute('draggable')).toBe('true')

  // By pane and id, with no tools in hand: what the agent's client and a
  // script call. An id nobody installed writes nothing.
  expect(insertBlock(key, 'test.nobody')).toBe(false)
  let inserted = false
  await act(async () => {
    inserted = insertBlock(key, 'test.timeline')
  })
  expect(inserted).toBe(true)
  const drawn = await waitFor(() =>
    pane.container.querySelector('[data-timeline="tl-1"]'),
  )
  expect(drawn.textContent).toBe('Launch')

  // Uninstalled, it leaves the shelf; the block already written keeps its fence.
  act(() => uninstalls.pop()?.())
  await waitFor(
    () => !shelf.container.querySelector('[data-block="test.timeline"]'),
  )
  await waitFor(() => pane.container.querySelector('[data-missing-renderer]'))
})

test('the slash menu offers a block installed after the editor was made', async () => {
  const note = page('registry-slash', 'Saved.')
  const { key } = await openPage(note)
  install(timeline)
  // The menu `/` opens, opened the way the toolbox opens it.
  await act(async () => {
    useNoteTools.getState().tools[key]?.openBlocks()
  })
  const menu = await waitFor(() =>
    [...document.querySelectorAll('.milkdown-slash-menu')].find((m) =>
      m.textContent.includes('Timeline'),
    ),
  )
  expect(menu.textContent).toContain('Text')
})

test('a fence an agent wrote draws through the installed block, and an unknown one keeps its reference', async () => {
  install(timeline)
  const note = page(
    'registry-agent',
    [
      'Written by the agent.',
      '',
      embedFence({ kind: 'test.timeline', id: 'tl-2', title: 'Review', v: 1 }),
      embedFence({ kind: 'test.unbuilt', id: 'x-1', title: 'Unbuilt' }),
    ].join('\n'),
  )
  const { pane } = await openPage(note)
  const drawn = await waitFor(() =>
    pane.container.querySelector('[data-timeline="tl-2"]'),
  )
  expect(drawn.textContent).toBe('Review')
  const card = await waitFor(() =>
    pane.container.querySelector('[data-missing-renderer]'),
  )
  expect(card.textContent).toContain('Unbuilt')
})
