import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { noteKey } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { NoteEditor } from './note-editor'
import { NotePanel } from './note-panel'
import { useComposer } from '@/components/canvas/composer-state'
import { useContextMenu } from '@/components/context-actions/context-actions'
import { ContextActionsMenu } from '@/components/context-actions/context-menu'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { useDocumentAsks } from '@/lib/documents/ask-store'

afterEach(() => {
  cleanup()
  useComposer.getState().close()
  useContextMenu.getState().close()
})

test('context-menu capture sees editor changes before the delayed Markdown listener', async () => {
  const note: Note = {
    documentId: 'note-immediate-context',
    title: 'Note',
    markdown: 'Saved.',
    savedMarkdown: 'Saved.',
    revision: { position: 17, contentDigest: 'digest' },
    canonical: undefined,
    documentKind: 'authored',
    editable: true,
    origin: {
      kind: 'user_authored',
      actorId: 'person:test',
      originSurface: 'test',
    },
    retired: false,
  }
  const { container, queryClient } = await render(<NoteEditor note={note} />)
  queryClient.setQueryData(noteKey(note.documentId), note)
  await waitFor(() => container.querySelector('.ProseMirror'))
  const editor = container.querySelector('.ProseMirror')!
  await act(async () => {
    editor.querySelector('p')!.textContent = 'Unsaved Saved.'
    editor.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: 'Unsaved ',
      }),
    )
    await Bun.sleep(10)
    expect(
      queryClient.getQueryData<Note>(noteKey(note.documentId))?.markdown,
    ).toBe('Saved.')
    editor.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  })
  expect(
    queryClient.getQueryData<Note>(noteKey(note.documentId))?.markdown,
  ).toContain('Unsaved Saved.')
  expect(
    queryClient.getQueryData<Note>(noteKey(note.documentId))?.savedMarkdown,
  ).toBe('Saved.')
})

test('NotePanel captures the synchronously flushed source rather than its prior render', async () => {
  const note: Note = {
    documentId: 'note-panel-context',
    title: 'Note',
    markdown: 'Saved.',
    savedMarkdown: 'Saved.',
    revision: { position: 17, contentDigest: 'digest' },
    canonical: undefined,
    documentKind: 'authored',
    editable: true,
    origin: {
      kind: 'user_authored',
      actorId: 'person:test',
      originSurface: 'test',
    },
    retired: false,
  }
  const { container, queryClient, root } = await render(<></>)
  queryClient.setQueryData(noteKey(note.documentId), note)
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <NotePanel documentId={note.documentId} />
      </QueryClientProvider>,
    ),
  )
  await waitFor(() => container.querySelector('.ProseMirror'))
  const editor = container.querySelector('.ProseMirror')!
  await act(async () => {
    editor.querySelector('p')!.textContent = 'Unsaved Saved.'
    editor.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: 'Unsaved ',
      }),
    )
    await Bun.sleep(10)
    const range = document.createRange()
    range.selectNodeContents(editor.querySelector('p')!)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    editor.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
  })
  // The right-click opens the one context menu (W06), holding the source as
  // flushed: the edit on the note's own bytes, which end without a line break.
  expect(useContextMenu.getState().request?.target.sources[0]).toMatchObject({
    markdown: 'Unsaved Saved.',
    savedMarkdown: 'Saved.',
    revision: { position: 17 },
  })
})

test('Add a note from the right-click menu opens the note form with the caret in it, and Enter keeps the note in the page', async () => {
  const note: Note = {
    documentId: 'note-person-margin',
    title: 'Leverage',
    markdown: 'Meadows ranks places to intervene.',
    savedMarkdown: 'Meadows ranks places to intervene.',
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
  }
  const { container, queryClient, root } = await render(<></>)
  queryClient.setQueryData(noteKey(note.documentId), note)
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <>
          <NotePanel
            documentId={note.documentId}
            chrome="page"
            toolsKey="note:note-person-margin"
          />
          <ContextActionsMenu />
        </>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  )
  const editor = await waitFor(() => container.querySelector('.ProseMirror'))
  const paragraph = await waitFor(() => editor.querySelector('p'))
  await act(async () => {
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    await Bun.sleep(10)
    paragraph.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
    )
  })
  const add = await waitFor(() =>
    document.querySelector<HTMLElement>('[data-action="edit.note"]'),
  )
  act(() => add.click())
  const field = await waitFor(() =>
    document.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Note on this passage"]',
    ),
  )
  // The menu closing hands focus to the form, not back to the page.
  await waitFor(() => !useContextMenu.getState().request)
  await Bun.sleep(20)
  expect(document.activeElement).toBe(field)
  expect(paragraph.textContent).toBe('Meadows ranks places to intervene.')

  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!
    set.call(field, 'Check this against the benchmarks.')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await Bun.sleep(10)
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })
  const kept = await waitFor(() =>
    useDocumentAsks
      .getState()
      .asks['notes:note-person-margin']?.find((ask) => ask.author === 'person'),
  )
  expect(kept).toMatchObject({
    reply: 'Check this against the benchmarks.',
    status: 'done',
    passage: { exact: 'Meadows ranks places to intervene.' },
  })
  await waitFor(() => container.textContent.includes('Your note'))
})
