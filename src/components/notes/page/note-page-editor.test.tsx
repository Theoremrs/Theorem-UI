import { afterEach, describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { pageCapabilities } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { pagesServer, seedPage } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { isPageNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { NOTE_VARIANTS, NotePageEditor, noteVariants } from './note-page-editor'
import { closeEngineDocuments as closePageDocuments } from '../engine/document'
import type { EngineDocumentDeps as PageDocumentDeps } from '../engine/document'

const DOCUMENT = 'note-page-ui'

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

function noteOf(server: PagesServer, editable = true): Note {
  return {
    documentId: DOCUMENT,
    title: 'Note',
    markdown: 'Body',
    savedMarkdown: 'Body',
    revision: { position: 1n, contentDigest: 'sha256:x' } as Note['revision'],
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

const contentOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.ce-block [contenteditable]')

afterEach(async () => {
  cleanup()
  await closePageDocuments()
})

describe('the Notes page editor', () => {
  test('a note made of page bytes is a page note; Markdown-era bytes are not', () => {
    expect(isPageNote({ canonical: A.save(seedPage()) })).toBe(true)
    expect(isPageNote({ canonical: new TextEncoder().encode('loro') })).toBe(
      false,
    )
    expect(isPageNote({ canonical: undefined })).toBe(false)
  })

  test('draws the page with the Editorcn controls, and typing reaches the server', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const { container } = await render(
      <NotePageEditor note={noteOf(server)} deps={depsFor(server)} />,
    )
    const content = await waitFor(() => contentOf(container))
    expect(content.textContent).toBe('Body')
    expect(content.getAttribute('contenteditable')).toBe('true')
    expect(container.querySelector('.ec-root')).not.toBeNull()

    await act(async () => {
      content.textContent = 'Body, typed'
      content.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await waitFor(() => server.textOf('p1') === 'Body, typed', {
      timeout: 5000,
    })
  })

  test('a note the person may not edit is drawn read-only', async () => {
    const server = pagesServer({ documentId: DOCUMENT })
    const { container } = await render(
      <NotePageEditor note={noteOf(server, false)} deps={depsFor(server)} />,
    )
    await waitFor(() => container.querySelector('.ce-block'))
    expect(
      contentOf(container)?.getAttribute('contenteditable') ?? 'false',
    ).toBe('false')
  })
})

describe('what a note offers', () => {
  const NEW = ['callout', 'toggle', 'math', 'mermaid', 'attachment', 'bookmark']
  const registration = registrationJson as unknown as RegistrationLike

  test('every kind this server declares', () => {
    expect(noteVariants(pageCapabilities(registration))).toEqual([...NOTE_VARIANTS])
  })

  test('a server without the newer kinds offers none of them, and keeps a diagram as a code block', () => {
    const older = { ...registration, blocks: registration.blocks.filter((block) => !NEW.includes(block.kind)) }
    const offered = noteVariants(pageCapabilities(older))
    expect(offered.filter((variant) => NEW.includes(variant.kind))).toEqual([])
    expect(offered.find((variant) => variant.id === 'diagram')).toMatchObject({
      kind: 'code',
      tool: 'pageCode',
      data: { language: 'mermaid' },
    })
    expect(offered.some((variant) => variant.id === 'image')).toBe(true)
  })
})
