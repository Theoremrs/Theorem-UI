import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, createPage } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NotePageEditor } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'
import { pageEditorIn } from './page-editors'
import { FindBar, findMatchesInPage, useFindBar } from './page-find-bar'
import { usePageFolds } from './page-folding'

const DOCUMENT = 'note-page-find-fold'
const PANE = 'pane-find-fold'

function depsFor(server: PagesServer): PageDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) =>
        createLocalStore({
          directory: account,
          account,
          open: async () => database,
        }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson as unknown as RegistrationLike,
    csrfToken: async () => server.csrf,
  }
}

function makeStructuredPage() {
  return A.change(createPage('seed'), (doc) => {
    createBlock(
      doc,
      'h1',
      { kind: 'heading', text: 'Overview', attrs: { level: 2 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'p1',
      { kind: 'paragraph', text: 'Alpha beta alpha' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'h2',
      { kind: 'heading', text: 'Details', attrs: { level: 2 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'p2',
      { kind: 'paragraph', text: 'Gamma alpha delta' },
      null,
      { at: 'last' },
    )
  })
}

function noteOf(server: PagesServer): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' } as Note['revision'],
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

afterEach(async () => {
  useFindBar.getState().hide()
  usePageFolds.setState({ folds: {} })
  cleanup()
  await closePageDocuments()
})

describe('Heading folding and in-note Find & Replace', () => {
  test('heading disclosure chevron hides its section with hidden="until-found", leaves sibling sections visible, and syncs on beforematch', async () => {
    const server = pagesServer({
      documentId: DOCUMENT,
      page: makeStructuredPage(),
    })
    const { container } = await render(
      <div data-note-pane={PANE}>
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
      </div>,
    )

    const foldBtn = await waitFor(() =>
      container.querySelector<HTMLButtonElement>(
        'button.note-fold-chevron[data-note-fold="h1"]',
      ),
    )
    expect(foldBtn.getAttribute('aria-expanded')).toBe('true')

    await act(async () => {
      foldBtn.click()
    })

    const p1Block = container.querySelector<HTMLElement>(
      '.ce-block[data-id="p1"]',
    )!
    const p2Block = container.querySelector<HTMLElement>(
      '.ce-block[data-id="p2"]',
    )!
    expect(foldBtn.getAttribute('aria-expanded')).toBe('false')
    expect(p1Block.getAttribute('hidden')).toBe('until-found')
    expect(p2Block.hasAttribute('hidden')).toBe(false)

    // Native browser find-in-page firing `beforematch` auto-unfolds and syncs aria-expanded.
    await act(async () => {
      p1Block.dispatchEvent(new Event('beforematch', { bubbles: true }))
    })

    await waitFor(() => foldBtn.getAttribute('aria-expanded') === 'true')
    expect(p1Block.hasAttribute('hidden')).toBe(false)
  })

  test('Find & Replace counts matches, unfolds folded sections on Next, replaces all in one undo step, and supports regex/case', async () => {
    const page = makeStructuredPage()
    expect(
      findMatchesInPage(page, 'alpha', {
        caseSensitive: false,
        regexp: false,
      }).length,
    ).toBe(3)
    expect(
      findMatchesInPage(page, 'Alpha', {
        caseSensitive: true,
        regexp: false,
      }).length,
    ).toBe(1)
    expect(
      findMatchesInPage(page, 'a[a-z]{4}', {
        caseSensitive: true,
        regexp: true,
      }).length,
    ).toBe(2)

    const server = pagesServer({ documentId: DOCUMENT, page })
    const { container } = await render(
      <div data-note-pane={PANE}>
        <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />
        <FindBar paneId={PANE} />
      </div>,
    )

    const foldH2 = await waitFor(() =>
      container.querySelector<HTMLButtonElement>(
        'button.note-fold-chevron[data-note-fold="h2"]',
      ),
    )
    await act(async () => {
      foldH2.click()
    })
    expect(
      container
        .querySelector<HTMLElement>('.ce-block[data-id="p2"]')
        ?.getAttribute('hidden'),
    ).toBe('until-found')

    await act(async () => {
      useFindBar.getState().show(PANE, true)
    })

    const findInput = await waitFor(() =>
      container.querySelector<HTMLInputElement>('input[aria-label="Find"]'),
    )
    const replaceInput = await waitFor(() =>
      container.querySelector<HTMLInputElement>(
        'input[aria-label="Replace with"]',
      ),
    )

    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(findInput, 'alpha')
      findInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await waitFor(() =>
      container.querySelector('[aria-live="polite"]')?.textContent?.includes('1/3'),
    )

    // Navigating Next twice reaches match 3/3 inside folded section h2 -> p2, unfolding h2 automatically!
    const nextBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next match"]',
    )!
    await act(async () => {
      nextBtn.click()
    })
    await act(async () => {
      nextBtn.click()
    })
    await waitFor(() => foldH2.getAttribute('aria-expanded') === 'true')
    expect(
      container
        .querySelector<HTMLElement>('.ce-block[data-id="p2"]')
        ?.hasAttribute('hidden'),
    ).toBe(false)

    // Replace all updates every block in one atomic undo batch.
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(replaceInput, 'omega')
      replaceInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const replaceAllBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((b) => b.textContent === 'Replace all')!
    await act(async () => {
      replaceAllBtn.click()
    })

    await waitFor(() => server.textOf('p1') === 'omega beta omega', {
      timeout: 5000,
    })
    expect(server.textOf('p2')).toBe('Gamma omega delta')

    // One undo reverts Replace all across BOTH blocks!
    const editor = pageEditorIn(PANE)!
    await act(async () => {
      await editor.controller.execute({ action: 'history:undo', target: null })
    })
    await waitFor(() => server.textOf('p1') === 'Alpha beta alpha', {
      timeout: 5000,
    })
    expect(server.textOf('p2')).toBe('Gamma alpha delta')
  })
})
