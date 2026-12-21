// SOURCING: bun:test over happy-dom, the workspace render harness, the test pages server (a host note's page
// and sync) and the Files and Documents v2 fake (the transcluded note), all behind the real clients.
//
// A transclusion of a section the note names twice, or no longer names, can be mended in place: the person
// picks the section it shows, without leaving the page that holds it.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createBlock, createPage } from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../../packages/document-engine/fixtures/blocks-registration.json'
import { closeEngineDocuments } from '../engine/document'
import type { EngineDocumentDeps } from '../engine/document'
import { NotePageEditor } from './note-page-editor'

const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

const HOST = 'host-note'

function depsFor(server: PagesServer): EngineDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) => createLocalStore({ directory: account, account, open: async () => database }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson as unknown as RegistrationLike,
    csrfToken: async () => server.csrf,
  }
}

const hostNote = (server: PagesServer): Note => ({
  documentId: HOST,
  title: 'Host',
  markdown: 'Host',
  savedMarkdown: 'Host',
  revision: { position: 1n, contentDigest: 'sha256:x' } as Note['revision'],
  canonical: A.save(server.doc),
  documentKind: 'authored',
  editable: true,
  origin: { kind: 'user_authored' } as Note['origin'],
  retired: false,
})

const host = (heading: string) =>
  pagesServer({
    documentId: HOST,
    page: A.change(createPage('seed'), (doc) => {
      createBlock(
        doc,
        'tx',
        { kind: 'transclusion', attrs: { source: JSON.stringify({ type: 'document', id: 'g', heading }), body: '' } },
        null,
        { at: 'last' },
      )
    }),
  })

const GUIDE = '# Guide\n\n## Setup\n\nFirst setup section.\n\n## Setup\n\nSecond setup section.\n\n## Use\n\nRun it.\n'

test('a transclusion of a heading named twice offers the sections in place, and shows the one picked', async () => {
  const restore = fakeVault({ g: GUIDE }, { pages: true }).install()
  try {
    const server = host('Setup')
    const { container } = await render(<NotePageEditor note={hostNote(server)} deps={depsFor(server)} />)
    await waitFor(() => container.querySelector('[data-slice-ambiguous]'))
    const second = [...container.querySelectorAll<HTMLElement>('[data-bind-heading-id]')].find((button) =>
      button.textContent.startsWith('Section 2'),
    )!
    await act(async () => {
      second.click()
    })
    await waitFor(() => container.textContent.includes('Second setup section.'))
    expect(container.textContent).not.toContain('First setup section.')
    expect(container.querySelector('[data-slice-ambiguous]')).toBeNull()
  } finally {
    restore()
  }
}, 30000)

test('a transclusion of a heading that is not in the note offers its headings in place', async () => {
  const restore = fakeVault({ g: GUIDE }, { pages: true }).install()
  try {
    const server = host('Gone')
    const { container } = await render(<NotePageEditor note={hostNote(server)} deps={depsFor(server)} />)
    await waitFor(() => container.querySelector('[data-slice-missing]'))
    const use = [...container.querySelectorAll<HTMLElement>('[data-bind-heading-id]')].find((button) =>
      button.textContent.includes('Use'),
    )!
    await act(async () => {
      use.click()
    })
    await waitFor(() => container.textContent.includes('Run it.'))
    expect(container.querySelector('[data-slice-missing]')).toBeNull()
  } finally {
    restore()
  }
}, 30000)
