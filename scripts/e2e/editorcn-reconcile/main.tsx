import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  marksOf,
  outline,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles.css'
import { MarkdownPanel } from '@/components/handlers/markdown/markdown-handler'
import { closeEngineDocuments } from '@/components/notes/engine/document'
import type { EngineDocumentDeps } from '@/components/notes/engine/document'
import { NotePageEditor } from '@/components/notes/page/note-page-editor'
import type { PageSlice } from '@/components/notes/page/page-headings'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import { settleNote } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import type { WorkspaceClient, WorkspaceEntry } from '@/lib/workspace/types'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'

const CAPABILITIES = pageCapabilities(registrationJson)

function seedMarkDoc(): PageDocument {
  return A.change(createPage('server'), (doc) => {
    createBlock(
      doc,
      'p-mark',
      { kind: 'paragraph', text: 'Hello world again' },
      null,
      { at: 'last' },
    )
  })
}

function seedSliceDoc(): PageDocument {
  return A.change(createPage('server'), (doc) => {
    createBlock(
      doc,
      'h-intro',
      { kind: 'heading', text: 'Guide', attrs: { level: 1 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'h-setup-1',
      { kind: 'heading', text: 'Setup', attrs: { level: 2 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'p-setup-1',
      { kind: 'paragraph', text: 'Setup steps are short.' },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'h-use',
      { kind: 'heading', text: 'Use', attrs: { level: 2 } },
      null,
      { at: 'last' },
    )
    createBlock(
      doc,
      'p-use',
      { kind: 'paragraph', text: 'Run the thing.' },
      null,
      { at: 'last' },
    )
  })
}

function makeDeps(server: PagesServer): EngineDocumentDeps {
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
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}

function noteOf(id: string, server: PagesServer): Note {
  return {
    documentId: id,
    title: 'Note',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1n, contentDigest: 'sha256:x' },
    canonical: A.save(server.doc),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

const PLAN_MD = `---
title: Architecture Plan
owner: Travis
---
# Architecture Plan

Real Markdown source files open in edamame in the terminal IDE.
`

const fakeEntry: WorkspaceEntry = {
  id: 'vf_plan',
  path: 'docs/Plan.md',
  kind: 'file',
  size: PLAN_MD.length,
  mtimeMs: Date.now(),
}

const fakeClient: WorkspaceClient = {
  workspace: {
    id: 'ws-browser',
    name: 'Workspace',
    path: '/workspace',
    trusted: true,
    policy: 'LocalOnly',
  },
  tree: async () => [fakeEntry],
  read: async () => ({ text: PLAN_MD, hash: 'h1', mtimeMs: fakeEntry.mtimeMs }),
  readText: async () => ({
    text: PLAN_MD,
    hash: 'h1',
    mtimeMs: fakeEntry.mtimeMs,
  }),
  readBytes: async () => ({
    bytes: new TextEncoder().encode(PLAN_MD),
    hash: 'h1',
    mtimeMs: fakeEntry.mtimeMs,
  }),
  write: async () => ({ hash: 'h2', mtimeMs: Date.now() }),
  writeBytes: async () => ({ hash: 'h2', mtimeMs: Date.now() }),
  createDirectory: async () => fakeEntry,
  rename: async () => fakeEntry,
  delete: async () => {},
  resolve: async () => 'docs/Plan.md',
  properties: async () => ({ title: 'Architecture Plan', owner: 'Travis' }),
  links: async () => ({ outgoing: [], backlinks: [], related: [] }),
  tags: async () => [],
  search: async () => [],
  subscribe: () => () => {},
} as unknown as WorkspaceClient

const markServer = pagesServer({ documentId: 'doc-mark', page: seedMarkDoc() })
let sliceServer = pagesServer({
  documentId: 'doc-slice',
  page: seedSliceDoc(),
})

declare global {
  interface Window {
    __reconcileHarness: {
      markInspection: () => unknown
      sliceInspection: () => unknown
      appendDuplicateSetupOnServer: () => void
      coldReloadNotes: (withDuplicateSetup?: boolean) => Promise<void>
    }
  }
}

function App() {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  )
  const [view, setView] = useState<'notes' | 'slice' | 'recovery'>(() => {
    const mode = new URLSearchParams(window.location.search).get('view')
    return mode === 'slice' || mode === 'recovery' ? mode : 'notes'
  })
  const [mountGen, setMountGen] = useState(0)
  const [markDeps, setMarkDeps] = useState(() => makeDeps(markServer))
  const [sliceDeps, setSliceDeps] = useState(() => makeDeps(sliceServer))
  const [boundSlice, setBoundSlice] = useState<PageSlice>({ heading: 'Setup' })

  useLayoutEffect(() => {
    window.__reconcileHarness = {
      markInspection: () => ({
        text: blockView(markServer.doc, 'p-mark').text,
        marks: marksOf(markServer.doc, 'p-mark'),
      }),
      sliceInspection: () => ({
        boundSlice,
        ordered: outline(sliceServer.doc).ordered.map(([id]) => ({
          id,
          kind: blockView(sliceServer.doc, id).kind,
          text: blockView(sliceServer.doc, id).text,
        })),
      }),
      appendDuplicateSetupOnServer: () => {
        const nextDoc = A.change(
          A.clone(sliceServer.doc, { actor: '0a0b0c0d' }),
          (doc) => {
            createBlock(
              doc,
              'h-setup-dup',
              { kind: 'heading', text: 'Setup', attrs: { level: 2 } },
              null,
              { at: 'last' },
            )
            createBlock(
              doc,
              'p-setup-dup',
              { kind: 'paragraph', text: 'Wrong duplicate section.' },
              null,
              { at: 'last' },
            )
          },
        )
        sliceServer = pagesServer({ documentId: 'doc-slice', page: nextDoc })
      },
      coldReloadNotes: async (withDuplicateSetup?: boolean) => {
        await settleNote(queryClient, view === 'slice' ? 'doc-slice' : 'doc-mark')
        await closeEngineDocuments()
        if (withDuplicateSetup) {
          window.__reconcileHarness.appendDuplicateSetupOnServer()
        }
        setMarkDeps(makeDeps(markServer))
        setSliceDeps(makeDeps(sliceServer))
        setMountGen((g) => g + 1)
      },
    }
  })

  void CAPABILITIES

  return (
    <QueryClientProvider client={queryClient}>
      <div className="flex min-h-screen flex-col bg-sheet text-ink">
        <header className="flex h-11 items-center gap-2 border-b border-separator px-4">
          <h1 className="me-auto text-sm font-semibold">
            Theorem Editor Workspace
          </h1>
          <nav aria-label="Harness views" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-switch-view="notes"
              className="rounded-md border border-separator px-3 py-1 text-xs"
              onClick={() => setView('notes')}
            >
              Notes EditorCN
            </button>
            <button
              type="button"
              data-switch-view="slice"
              className="rounded-md border border-separator px-3 py-1 text-xs"
              onClick={() => setView('slice')}
            >
              Live Slice
            </button>
            <button
              type="button"
              data-switch-view="recovery"
              className="rounded-md border border-separator px-3 py-1 text-xs"
              onClick={() => setView('recovery')}
            >
              Markdown Recovery
            </button>
          </nav>
        </header>
        <main className="flex min-h-0 flex-1 flex-col">
          {view === 'notes' && (
            <div className="mx-auto w-full max-w-3xl p-6" data-harness-notes="">
              <NotePageEditor
                key={`mark-${mountGen}`}
                note={noteOf('doc-mark', markServer)}
                deps={markDeps}
              />
            </div>
          )}
          {view === 'slice' && (
            <div className="mx-auto w-full max-w-2xl p-6" data-harness-slice="">
              <div
                data-testid="bound-slice"
                className="mb-3 font-mono text-xs text-ink-muted"
              >
                {JSON.stringify(boundSlice)}
              </div>
              <NotePageEditor
                key={`slice-${mountGen}`}
                note={noteOf('doc-slice', sliceServer)}
                deps={sliceDeps}
                slice={boundSlice}
                onBindSlice={setBoundSlice}
              />
            </div>
          )}
          {view === 'recovery' && (
            <div className="flex min-h-0 flex-1 flex-col" data-harness-recovery="">
              <MarkdownPanel
                client={fakeClient}
                path="docs/Plan.md"
                entry={fakeEntry}
              />
            </div>
          )}
        </main>
      </div>
    </QueryClientProvider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
