// A page of the app (the Notes editor, its shortcuts and its slices) opened over an in-memory server, to be
// typed into at full speed by scripts/e2e/page-typing.mjs. `?scene=` picks what is seeded:
//   plain   one empty paragraph          toggle  a toggle holding one empty paragraph
//   card    a heading's section slice    bare    Editor.js alone, with nothing of the binding
//   big     `?blocks=N` paragraphs (2,000 by default), to time the page's opening
import * as A from '@automerge/automerge'
import EditorJS from '@editorjs/editorjs'
import { blockView, createBlock, createPage, marksOf, outline } from '@theorem/automerge-editorjs'
import type { PageDocument } from '@theorem/automerge-editorjs'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles.css'
import type { EngineDocumentDeps } from '@/components/notes/engine/document'
import { NotePageEditor } from '@/components/notes/page/note-page-editor'
import type { PageSlice } from '@/components/notes/page/page-headings'
import { pagesServer } from '@/lib/sync/automerge/test-pages'
import type { PagesServer } from '@/lib/sync/automerge/test-pages'
import type { Note } from '@/lib/theorem/notes'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import registrationJson from '../../../src/lib/pages/registry/blocks-registration.json'

const scene = new URLSearchParams(window.location.search).get('scene') ?? 'plain'

function seed(): PageDocument {
  return A.change(createPage('server'), (doc) => {
    if (scene === 'card') {
      createBlock(doc, 'card', { kind: 'heading', text: 'Card', attrs: { level: 1 } }, null, { at: 'last' })
      createBlock(doc, 'body', { kind: 'paragraph', text: '' }, null, { at: 'last' })
    } else if (scene === 'big') {
      // Every block is placed against the empty page, so none reads the others: the same ids in order, fast to make.
      const empty = createPage('empty')
      const count = Number(new URLSearchParams(window.location.search).get('blocks') ?? 2000)
      for (let at = 0; at < count; at += 1) {
        const id = `b${String(at).padStart(6, '0')}`
        createBlock(doc, id, { kind: 'paragraph', text: `Paragraph number ${at}, with a little text in it.` }, null, { at: 'last' }, empty)
      }
    } else if (scene === 'toggle') {
      createBlock(doc, 'tg', { kind: 'toggle', text: 'Toggle' }, null, { at: 'last' })
      createBlock(doc, 'tg-body', { kind: 'paragraph', text: '' }, 'tg', { at: 'last' })
    } else {
      createBlock(doc, 'p0', { kind: 'paragraph', text: '' }, null, { at: 'last' })
    }
  })
}

const server: PagesServer = pagesServer({ documentId: 'doc-typing', page: seed() })

function deps(): EngineDocumentDeps {
  const database = memoryDatabase(new Map())
  return {
    sync: {
      routes: server,
      store: (account) => createLocalStore({ directory: account, account, open: async () => database }),
      scope: async () => ({ account: 't1:p1', tenant: 't1' }),
    },
    registration: async () => registrationJson,
    csrfToken: async () => server.csrf,
  }
}

const note: Note = {
  documentId: 'doc-typing',
  title: 'Typing',
  markdown: '',
  revision: { position: 1n, contentDigest: 'sha256:x' },
  canonical: A.save(server.doc),
  documentKind: 'authored',
  editable: true,
  origin: { kind: 'user_authored' } as Note['origin'],
  retired: false,
}

declare global {
  interface Window {
    __typing: {
      blocks: () => Array<{ id: string; kind: string; text: string; depth: number; checked?: boolean[]; marks?: Array<{ name: string; start: number; end: number }>; fields?: Record<string, unknown> }>
      /** Each key and input event, as the page at large saw it last: whether anything took it. */
      log: string[]
    }
  }
}

/** What the page holds, in reading order. For the bare editor: what Editor.js holds, as plain text. */
window.__typing = {
  log: [],
  blocks: () => {
    if (scene === 'bare') return window.__bare ?? []
    return outline(server.doc).ordered.map(([id, depth]) => {
      const view = blockView(server.doc, id)
      const checked = Array.isArray(view.attrs.checked) ? (view.attrs.checked as boolean[]) : undefined
      const marks = marksOf(server.doc, id).map(({ name, start, end }) => ({ name, start, end }))
      return { id, kind: view.kind, text: view.text, depth, ...(checked === undefined ? {} : { checked }), ...(marks.length === 0 ? {} : { marks }), ...(['table', 'image', 'attachment'].includes(view.kind) ? { fields: view.attrs } : {}) }
    })
  },
}

const note1 = (text: string) => window.__typing.log.push(text)
document.addEventListener('keydown', (event) => note1(`keydown ${event.key}${event.defaultPrevented ? ' (taken)' : ''}`))
document.addEventListener('beforeinput', (event) => note1(`beforeinput ${event.inputType}${event.defaultPrevented ? ' (taken)' : ''}`))

declare global {
  interface Window {
    __bare?: Array<{ id: string; kind: string; text: string; depth: number }>
  }
}

function Bare() {
  const [holder] = useState(() => {
    const element = document.createElement('div')
    queueMicrotask(async () => {
      const editor = new EditorJS({ holder: element, autofocus: false })
      await editor.isReady
      const read = async () => {
        const saved = await editor.save()
        window.__bare = saved.blocks.map((block) => ({
          id: block.id ?? '',
          kind: block.type,
          // Editor.js stores markup: a line break is a <br>, a split is another block.
          text: String((block.data as { text?: string }).text ?? '').replace(/<br\s*\/?>/g, '\n').replace(/&nbsp;/g, ' '),
          depth: 0,
        }))
      }
      await read()
      setInterval(read, 100)
    })
    return element
  })
  return <div ref={(node) => node?.append(holder)} data-bare="" />
}

function App() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  const [engineDeps] = useState(deps)
  const slice: PageSlice | undefined = scene === 'card' ? { heading: 'Card' } : undefined
  return (
    <QueryClientProvider client={queryClient}>
      <div className="mx-auto w-full max-w-2xl p-6" data-scene={scene}>
        {scene === 'bare' ? (
          <Bare />
        ) : (
          <NotePageEditor note={note} deps={engineDeps} {...(slice === undefined ? {} : { slice })} />
        )}
      </div>
    </QueryClientProvider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
