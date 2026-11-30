// SOURCING: bun:test over happy-dom with the workspace render harness (test/workspace) and the Documents v2 fake (blocks/fake-vault) behind the real SDK client; the note editor runs as a pane does, inside its `data-note-pane` wrapper, so the editor views registry finds it. NP-MODEL-03
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { act } from 'react'
import { fetchNote } from '@/lib/theorem/notes'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { fakeVault } from '../blocks/fake-vault'
import { theoremLinkApi } from '../editor/link-api'
import { NoteEditor } from '../note-editor'
import { useAnchors, useAnchorScroll } from './anchors'

const original = { ...theoremLinkApi }
let pageFetch: typeof window.fetch
beforeAll(() => {
  pageFetch = window.fetch
  ;(
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM.setURL('http://localhost:3000/')
  Object.assign(theoremLinkApi, {
    resolve: async () => ({ candidates: [] }),
    vaultPathOf: async () => undefined,
    documentIdOf: async () => undefined,
    backlinks: async () => [],
    outline: async () => [],
    open: () => undefined,
  })
})
afterAll(() => Object.assign(theoremLinkApi, original))
afterEach(async () => {
  await cleanup()
  window.fetch = pageFetch
  useAnchors.setState({ pending: {} })
})

const NOTE = [
  '# Plan',
  '',
  'Opening line.',
  '',
  '## Setup',
  '',
  'Install the tools.',
  '',
  'The step that matters. ^k3x9',
  '',
  'Closing line.',
  '',
].join('\n')

/** A note pane as the workspace draws one, with no margins, as an object's page body has: the editor, and the anchor scroll that follows the route. */
function Pane({ note }: { note: Awaited<ReturnType<typeof fetchNote>> }) {
  useAnchorScroll(note.documentId, 'pane-1')
  return (
    <div data-note-pane="pane-1">
      <NoteEditor note={note} />
    </div>
  )
}

/** The text block holding the editor's cursor. */
const cursorBlock = (editor: Element) =>
  window.getSelection()?.anchorNode && editor.contains(document.activeElement)
    ? (window.getSelection()!.anchorNode!.parentElement?.closest('p, h2') ??
      undefined)
    : undefined

test('NP-MODEL-03: a note opened at #^block scrolls to that block and puts the cursor in it', async () => {
  fakeVault({ a: NOTE }, { blocks: ['a'] }).install()
  const note = await fetchNote('a')
  // The route's `#^k3x9`, as notes-workspace hands it on before the note shows.
  useAnchors.getState().request('a', '^k3x9')
  const pane = await render(<Pane note={note} />)
  const editor = await waitFor(() =>
    pane.container.querySelector('.ProseMirror'),
  )
  await waitFor(() => !useAnchors.getState().pending.a)
  await act(async () => undefined)
  expect(cursorBlock(editor)?.textContent).toContain('The step that matters.')
})

test('NP-MODEL-03: a note opened at #heading puts the cursor in that heading', async () => {
  fakeVault({ a: NOTE }, { blocks: ['a'] }).install()
  const note = await fetchNote('a')
  useAnchors.getState().request('a', 'Setup')
  const pane = await render(<Pane note={note} />)
  const editor = await waitFor(() =>
    pane.container.querySelector('.ProseMirror'),
  )
  await waitFor(() => !useAnchors.getState().pending.a)
  await act(async () => undefined)
  // The heading carries its fold toggle beside the text.
  expect(cursorBlock(editor)?.tagName).toBe('H2')
  expect(cursorBlock(editor)?.textContent).toContain('Setup')
})
