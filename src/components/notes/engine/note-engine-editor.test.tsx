// SOURCING: the mounted Notes slice -- `NoteEngineEditor` over a fake Documents
// v2 authority, with real Editor.js, the real Automerge page binding and the
// real page codec. What these cases hold: the editor draws the note's blocks
// under their own ids, a person's keys become canonical page changes, marks
// survive an edit, the save is this peer's own update bytes through the sync
// core's `transact`, and a pane's caret survives leaving the note and coming
// back.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { TheoremError } from '@theoremharness/sdk'
import {
  blockView,
  createPage,
  marksOf,
  PageSession,
} from '@theorem/automerge-editorjs'
import type { PageRoot } from '@theorem/automerge-editorjs'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../../test/workspace'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { encodeNote } from '@/lib/theorem/note-canonical'
import { useNoteLifecycle } from '@/lib/theorem/note-library'
import {
  leavePage,
  noteKey,
  noteLibraryKey,
  settleNote,
  useNoteStatus,
} from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { fromBase64 } from '@/lib/sync/base64'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { memoryDatabase } from '@/lib/workbench/layout/test-storage'
import {
  closeEngineDocuments,
  openEngineDocument,
  settleClosedEngineNote,
} from './document'
import type { EngineDocumentDeps } from './document'
import {
  NotePageEditor as NoteEngineEditor,
  paneOnScreen,
} from '../page/note-page-editor'
import { pagesServer, SCHEMA } from './test-pages'

const DOCUMENT = 'note-engine-1'
const HEADING = 'heading'
const BODY = 'body'

/** A page with a heading and a paragraph, as the authority holds it. */
interface Seed {
  readonly server: ReturnType<typeof pagesServer>
  bytes: Uint8Array
  revision: { position: number | bigint; contentDigest: string }
  blocks: string[]
}

async function digestOf(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>),
  )
  return `sha256:${Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

async function seed(bodyText = 'Body'): Promise<Seed> {
  const session = new PageSession(createPage('seed'))
  session.createBlock(
    HEADING,
    { kind: 'heading', text: 'Title', attrs: { level: 1 } },
    null,
    { at: 'last' },
  )
  session.createBlock(BODY, { kind: 'paragraph', text: bodyText }, null, {
    at: 'last',
  })
  const server = pagesServer({
    documentId: DOCUMENT,
    contentDigest: true,
    page: session.doc,
  })
  // One revision for the seed, as the authority would have moved it.
  server.position = 3n
  const bytes = A.save(session.doc)
  return {
    server,
    bytes,
    revision: { position: 3n, contentDigest: await digestOf(bytes) },
    blocks: [HEADING, BODY],
  }
}

interface Authority {
  readonly deps: EngineDocumentDeps
  readonly statuses: string[]
  readonly server: ReturnType<typeof pagesServer>
  /** What the page wrote to localStorage as it went (the last write). */
  readonly leaving: Map<string, string>
}

/** The note mounted over one authority and one device. */
function authorityFor(source: Seed): Authority {
  const statuses: string[] = []
  const database = memoryDatabase()
  const leaving = new Map<string, string>()
  return {
    server: source.server,
    statuses,
    leaving,
    deps: {
      sync: {
        routes: source.server,
        store: (account) =>
          createLocalStore({
            directory: account,
            account,
            open: async () => database,
          }),
        scope: async () => ({ account: 't1:p1', tenant: 't1' }),
        leaving: {
          get length() {
            return leaving.size
          },
          key: (index: number) => [...leaving.keys()][index] ?? null,
          getItem: (key: string) => leaving.get(key) ?? null,
          setItem: (key: string, value: string) => void leaving.set(key, value),
          removeItem: (key: string) => void leaving.delete(key),
        },
      },
      csrfToken: async () => source.server.csrf,
      status: (_documentId, status) => {
        statuses.push(status)
      },
    },
  }
}

/** Every transaction the authority was asked for, in order. */
const transacts = (authority: Authority) =>
  authority.server.calls.flatMap((call) =>
    call.method === 'transact' ? [call.request] : [],
  )

/** The native document routes `useNoteLifecycle` calls, over the authority. */
function lifecycleRoutes(
  authority: Authority,
  retires: Array<{ id: string; ifMatch: string | null }>,
) {
  // The wire carries a position as a decimal string; the SDK reads either.
  const wire = (value: unknown) =>
    new Response(
      JSON.stringify(value, (_key, held) =>
        typeof held === 'bigint' ? held.toString() : held,
      ),
      { headers: { 'content-type': 'application/json' } },
    )
  return installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      csrfToken: 'csrf',
      tenantId: 't1',
    }),
    'GET /api/documents/v2/documents/:id': async ({ id }) =>
      wire(await authority.server.get({ documentId: id!, schema: SCHEMA })),
    'POST /api/documents/v2/documents/:id/retirements': async (
      { id },
      request,
    ) => {
      retires.push({ id: id!, ifMatch: request.headers.get('If-Match') })
      const snapshot = await authority.server.get({
        documentId: id!,
        schema: SCHEMA,
      })
      return wire({
        schema: SCHEMA,
        idempotencyKey: 'retire-1',
        document: { ...snapshot.summary, retired: true },
        memoryProjection: {
          memoryDocId: 'memory-1',
          derivationRef: 'derivation-1',
          contentAddress: 'content-1',
          projectionDigest: snapshot.summary.projectionDigest,
        },
        previousRevision: snapshot.summary.revision,
      })
    },
  })
}

function noteFor(source: Seed): Note {
  return {
    documentId: DOCUMENT,
    title: 'Title',
    markdown: '# Title\n\nBody',
    revision: source.revision,
    canonical: source.bytes,
    documentKind: 'authored',
    editable: true,
    origin: {
      kind: 'user_authored',
      actorId: 'person:test',
      originSurface: 'test',
    },
    retired: false,
  }
}

/** The Editor.js holder for a page block id (`.ce-block[data-id]`). */
function blockHolder(container: HTMLElement, block: string): HTMLElement {
  const element = container.querySelector<HTMLElement>(
    `.ce-block[data-id="${block}"]`,
  )
  if (element === null) throw new Error(`no block ${block}`)
  return element
}

/** The editable element presenting `block`. */
function blockElement(container: HTMLElement, block: string): HTMLElement {
  const holder = blockHolder(container, block)
  return holder.querySelector<HTMLElement>('[contenteditable="true"]') ?? holder
}

/** Append text the way a browser's insertion does: a text node and an input. */
function type(element: HTMLElement, text: string): void {
  const doc = element.ownerDocument
  element.append(doc.createTextNode(text))
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Put a collapsed caret at `offset` inside `element`. */
function caretAt(element: HTMLElement, offset: number): void {
  const walker = element.ownerDocument.createTreeWalker(element, 4)
  const node = walker.nextNode() as Text | null
  const selection = element.ownerDocument.getSelection()
  if (selection === null) throw new Error('no selection')
  const range = element.ownerDocument.createRange()
  if (node === null) range.setStart(element, 0)
  else range.setStart(node, Math.min(offset, node.data.length))
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
  element.ownerDocument.dispatchEvent(new Event('selectionchange'))
}

afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
})

describe('the Notes editor on the Automerge page', () => {
  test('painted blocks stay inert until Editor.js binds the keyboard', async () => {
    const source = await seed()
    const { deps } = authorityFor(source)
    const pending: IdleRequestCallback[] = []
    const deferred = spyOn(window, 'requestIdleCallback').mockImplementation(
      (callback) => pending.push(callback),
    )
    let holder: HTMLElement | null
    try {
      const { container } = await render(
        <NoteEngineEditor note={noteFor(source)} deps={deps} />,
      )
      const block = await waitFor(() =>
        container.querySelector<HTMLElement>(
          '.ce-block [contenteditable="true"]',
        ),
      )
      holder = block.closest<HTMLElement>('.note-engine__holder')
      expect(holder?.inert).toBe(true)
    } finally {
      deferred.mockRestore()
      for (const callback of pending) window.requestIdleCallback(callback)
    }
    await waitFor(() => holder?.inert === false)
  })

  test('draws the note’s blocks under their own ids, in the notes layout', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )

    const root = container.querySelector('[data-note-engine]')
    expect(root?.classList.contains('theorem-note')).toBe(true)
    // The page's own block ids are the Editor.js block ids: a reopen keeps them.
    expect(blockHolder(container, HEADING).dataset.id).toBe(HEADING)
    expect(blockElement(container, HEADING).tagName).toBe('H1')
    expect(blockElement(container, HEADING).textContent).toBe('Title')
    expect(blockElement(container, BODY).textContent).toBe('Body')
  })

  test('a person’s keys become page changes, and the save is incremental bytes', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )

    const body = blockElement(container, BODY)
    caretAt(body, 4)
    await act(async () => {
      type(body, '!')
    })
    // Leaving the note commits what the editor holds.
    await act(async () => {
      root.unmount()
    })

    await waitFor(() => authority.server.applied.length === 1)
    expect(authority.statuses).toContain('saving')
    const request = transacts(authority)[0]!
    // The head the note opened at is the one the delivery names, verbatim.
    expect(request.expectedRevision).toMatchObject({ position: 3n })
    expect(String(request.expectedRevision.contentDigest)).toBe(
      seedValue.revision.contentDigest,
    )
    expect(request['If-Match']).toBe('3')
    // The bytes are the edit on top of the head: replayed on the head they
    // produce the text the person typed, under the same block id.
    const head = A.load<PageRoot>(seedValue.bytes)
    const after = request.updatesBase64.reduce(
      (doc, payload) => A.loadIncremental(doc, fromBase64(payload)),
      head,
    )
    const block = after.blocks[BODY]
    expect(typeof block?.richText === 'string' ? block.richText : '').toBe(
      'Body!',
    )
  })

  test('leaving the page writes the DOM it still holds before flushing', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )

    await act(async () => {
      type(blockElement(container, BODY), '!')
    })
    // No unmount: the page is going away, and Editor.js has not reported the
    // input yet. The handover must flush the binding first.
    await act(async () => {
      leavePage()
    })
    await waitFor(() => authority.server.applied.length === 1)
    expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
  })

  test('the note says saving from the first key, and saved only once the authority has it', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    authority.statuses.length = 0
    await act(async () => {
      type(blockElement(container, BODY), '!')
    })
    // Editor.js has not reported the input and the binding has not written it: the page is not saved.
    expect(authority.statuses.at(-1)).toBe('saving')
    await waitFor(() => authority.server.applied.length === 1)
    await waitFor(() => authority.statuses.at(-1) === 'saved')
    expect(authority.statuses.slice(0, -1)).not.toContain('saved')
  })

  test('half-composed text is not written while the person is still composing', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    const document = await openEngineDocument(DOCUMENT, authority.deps)
    const body = blockElement(container, BODY)
    await act(async () => {
      body.dispatchEvent(new Event('compositionstart', { bubbles: true }))
      type(body, '!')
    })
    // Longer than the note waits before it asks the editor to write: a pause over the candidate list.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1400))
    })
    expect(blockView(document.session.doc, BODY).text).toBe('Body')
    expect(authority.statuses.at(-1)).toBe('saving')
    await act(async () => {
      body.dispatchEvent(new Event('compositionend', { bubbles: true }))
    })
    await waitFor(() => blockView(document.session.doc, BODY).text === 'Body!')
    await waitFor(() => authority.statuses.at(-1) === 'saved')
  })

  test('leaving the page keeps what the device has not answered for, and lets it go once it has', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    let kept = 0
    await act(async () => {
      type(blockElement(container, BODY), '!')
      leavePage()
      // Before the device's worker could answer for it: the text is in the page and nowhere durable.
      kept = authority.leaving.size
    })
    expect(kept).toBe(1)
    await waitFor(() => authority.server.applied.length === 1)
    await waitFor(() => authority.leaving.size === 0)
  })

  test('settling before Trash waits for the last DOM edit at the authority', async () => {
    const source = await seed()
    const authority = authorityFor(source)
    const { container } = await render(
      <NoteEngineEditor note={noteFor(source)} deps={authority.deps} />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    type(blockElement(container, BODY), '!')
    await settleNote(DOCUMENT)
    expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
  })

  test('a closed pane’s held edit is settled from the durable outbox before Trash', async () => {
    const source = await seed()
    const authority = authorityFor(source)
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    authority.server.down = true
    type(blockElement(container, BODY), '!')
    // The last pane goes away: its handover is unregistered, its final flush is
    // attempted, and the edit stays in the account's durable outbox.
    await act(async () => {
      root.unmount()
    })

    // Trash acts on the server's revision. A closed note must not pass settlement
    // while the authority has never seen the held edit.
    await expect(
      settleClosedEngineNote(DOCUMENT, authority.deps),
    ).rejects.toThrow()
    expect(blockView(authority.server.doc, BODY).text).toBe('Body')

    // Retry once the authority answers: the closed note is opened without a pane,
    // its outbox is delivered, and the revision Trash would retire has the edit.
    authority.server.down = false
    await settleClosedEngineNote(DOCUMENT, authority.deps)
    expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
  })

  test('Move to Trash does not retire a closed note until its held edit lands', async () => {
    ;(
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM.setURL('http://localhost:3000/')
    const source = await seed()
    const authority = authorityFor(source)
    const editor = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () =>
        editor.container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    authority.server.down = true
    type(blockElement(editor.container, BODY), '!')
    await act(async () => {
      editor.root.unmount()
    })

    const retires: Array<{ id: string; ifMatch: string | null }> = []
    const restoreFetch = lifecycleRoutes(authority, retires)
    try {
      const outcomes: unknown[] = []
      function Trash() {
        const lifecycle = useNoteLifecycle((id) =>
          settleClosedEngineNote(id, authority.deps),
        )
        return (
          <button
            type="button"
            onClick={() =>
              lifecycle.mutate(
                { action: 'retire', documentId: DOCUMENT },
                {
                  onSuccess: () => outcomes.push(undefined),
                  onError: (error) => outcomes.push(error),
                },
              )
            }
          >
            Move to Trash
          </button>
        )
      }
      const trash = await render(<Trash />)
      const click = async () => {
        await act(async () => {
          trash.container.querySelector('button')!.click()
        })
      }

      // The authority is unreachable: the mutation stops at settlement, and no
      // retire request is made for the revision that lacks the held edit.
      await click()
      await waitFor(() => outcomes.length === 1)
      expect(outcomes[0]).toBeInstanceOf(Error)
      expect(retires).toHaveLength(0)

      // Retry: the closed note's outbox is delivered first, and the retire names
      // the revision that now includes the edit.
      authority.server.down = false
      await click()
      await waitFor(() => outcomes.length === 2)
      expect(outcomes[1]).toBeUndefined()
      expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
      expect(retires).toEqual([{ id: DOCUMENT, ifMatch: '4' }])
    } finally {
      restoreFetch()
    }
  })

  test('Trash after a relaunch checks the outbox with no editor and no cached note', async () => {
    ;(
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM.setURL('http://localhost:3000/')
    const source = await seed()
    const authority = authorityFor(source)
    const first = await openEngineDocument(DOCUMENT, authority.deps)
    const release = first.retain()
    authority.server.down = true
    first.session.insertText(BODY, 4, '!')
    await first.flush()
    await release()
    // A reload: the open document, its deps and any cached note are gone. The
    // account's durable outbox is all that is left of the edit.
    await closeEngineDocuments()

    const retires: Array<{ id: string; ifMatch: string | null }> = []
    const restoreFetch = lifecycleRoutes(authority, retires)
    try {
      const outcomes: unknown[] = []
      function Trash() {
        const lifecycle = useNoteLifecycle((id) =>
          settleClosedEngineNote(id, authority.deps),
        )
        return (
          <button
            type="button"
            onClick={() =>
              lifecycle.mutate(
                { action: 'retire', documentId: DOCUMENT },
                {
                  onSuccess: () => outcomes.push(undefined),
                  onError: (error) => outcomes.push(error),
                },
              )
            }
          >
            Move to Trash
          </button>
        )
      }
      const trash = await render(<Trash />)
      const click = async () => {
        await act(async () => {
          trash.container.querySelector('button')!.click()
        })
      }

      await click()
      await waitFor(() => outcomes.length === 1)
      expect(outcomes[0]).toBeInstanceOf(Error)
      expect(retires).toHaveLength(0)

      authority.server.down = false
      await click()
      await waitFor(() => outcomes.length === 2)
      expect(outcomes[1]).toBeUndefined()
      expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
      expect(retires).toEqual([{ id: DOCUMENT, ifMatch: '4' }])
    } finally {
      restoreFetch()
    }
  })

  test('a pending outbox is settled when the editor is still opening', async () => {
    const source = await seed()
    const authority = authorityFor(source)
    const first = await openEngineDocument(DOCUMENT, authority.deps)
    const release = first.retain()
    authority.server.down = true
    first.session.insertText(BODY, 4, '!')
    await first.flush()
    await release()
    authority.server.down = false

    // Hold the reopen at its first read: the editor is not mounted and has no
    // handover yet, but its document is already the one settlement must wait for.
    const snapshot = authority.server.snapshot.bind(authority.server)
    let snapshotStarted!: () => void
    const started = new Promise<void>((resolve) => {
      snapshotStarted = resolve
    })
    let releaseSnapshot!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseSnapshot = resolve
    })
    authority.server.snapshot = async (request) => {
      snapshotStarted()
      await gate
      return snapshot(request)
    }
    const opening = openEngineDocument(DOCUMENT, authority.deps)
    await started
    const settling = settleClosedEngineNote(DOCUMENT, authority.deps)
    releaseSnapshot()
    await Promise.all([opening, settling])
    expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
  })

  test('a failed editor open still leaves a pending outbox that blocks Trash', async () => {
    const source = await seed()
    const authority = authorityFor(source)
    const first = await openEngineDocument(DOCUMENT, authority.deps)
    const release = first.retain()
    authority.server.down = true
    first.session.insertText(BODY, 4, '!')
    await first.flush()
    await release()
    await waitFor(() => first.state().status !== 'idle')

    // The note cannot be opened at all now, so there is no handover. The edit is
    // only in the durable outbox, and settlement must not pretend otherwise.
    authority.server.down = false
    authority.server.refuseRead = {
      code: 'not_found',
      status: 404,
      title: 'gone',
    }
    const { container } = await render(
      <NoteEngineEditor note={noteFor(source)} deps={authority.deps} />,
    )
    await waitFor(() => container.querySelector('[role=alert]') !== null)
    await expect(
      settleClosedEngineNote(DOCUMENT, authority.deps),
    ).rejects.toThrow()
    expect(blockView(authority.server.doc, BODY).text).toBe('Body')

    // Once the read is possible again the same settlement delivers the outbox.
    authority.server.refuseRead = undefined
    await settleClosedEngineNote(DOCUMENT, authority.deps)
    expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
  })

  test('a held edit blocks Trash only for its own note until delivery', async () => {
    const source = await seed()
    const authority = authorityFor(source)
    const { container } = await render(
      <NoteEngineEditor note={noteFor(source)} deps={authority.deps} />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    authority.server.down = true
    type(blockElement(container, BODY), '!')
    await settleNote('another-note')
    expect(transacts(authority)).toHaveLength(0)
    await expect(settleNote(DOCUMENT)).rejects.toThrow()
    expect(blockView(authority.server.doc, BODY).text).toBe('Body')
    authority.server.down = false
    // The retry keeps its normal backoff. Settlement must not bypass it.
    await waitFor(() => authority.server.applied.length === 1, {
      timeout: 4000,
    })
    await settleNote(DOCUMENT)
    expect(blockView(authority.server.doc, BODY).text).toBe('Body!')
  })

  test('a committed note refreshes the note and the library that lists it', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const view = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => view.container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    const invalidated: unknown[] = []
    const spy = spyOn(view.queryClient, 'invalidateQueries').mockImplementation(
      (filters) => {
        invalidated.push(filters)
        return Promise.resolve()
      },
    )
    try {
      await act(async () => {
        type(blockElement(view.container, BODY), '!')
      })
      // The page goes away while the editor is still mounted: its handover
      // flushes the DOM, the commit lands, and the note and library queries
      // are refreshed.
      await act(async () => {
        leavePage()
      })
      await waitFor(() => authority.server.applied.length === 1)
      await waitFor(() =>
        invalidated.some(
          (filters) =>
            JSON.stringify(filters) ===
            JSON.stringify({ queryKey: noteLibraryKey }),
        ),
      )
      expect(invalidated).toContainEqual({ queryKey: noteKey(DOCUMENT) })
      expect(invalidated).toContainEqual({ queryKey: noteLibraryKey })
    } finally {
      spy.mockRestore()
    }
  })

  test('marks on a block survive an edit around them', async () => {
    const session = new PageSession(createPage('seed'))
    session.createBlock(BODY, { kind: 'paragraph', text: 'Body' }, null, {
      at: 'last',
    })
    session.setMark(BODY, 0, 4, 'bold', true, 'after')
    const server = pagesServer({
      documentId: DOCUMENT,
      contentDigest: true,
      page: session.doc,
    })
    server.position = 1n
    const source: Seed = {
      server,
      bytes: A.save(session.doc),
      revision: {
        position: 1n,
        contentDigest: await digestOf(A.save(session.doc)),
      },
      blocks: [BODY],
    }
    const authority = authorityFor(source)
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 1,
    )
    expect(blockElement(container, BODY).querySelector('b')?.textContent).toBe(
      'Body',
    )

    await act(async () => {
      type(blockElement(container, BODY), '!')
    })
    await act(async () => {
      root.unmount()
    })
    await waitFor(() => authority.server.applied.length === 1)

    const document = await openEngineDocument(DOCUMENT, authority.deps)
    expect(marksOf(document.session.doc, BODY)).toEqual([
      { name: 'bold', value: true, start: 0, end: 4 },
    ])
  })

  test('a pane’s caret comes back when the note is opened again', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    const first = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => first.container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    const body = blockElement(first.container, BODY)
    body.focus()
    caretAt(body, 2)
    await act(async () => {
      first.root.unmount()
    })

    const second = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () =>
        second.container.querySelectorAll('.ce-block[data-id]').length === 2,
    )
    blockElement(second.container, BODY)
    await waitFor(() => {
      const selection = document.getSelection()
      return (
        selection !== null &&
        selection.rangeCount === 1 &&
        selection.getRangeAt(0).startOffset === 2
      )
    })
    const selection = document.getSelection()
    expect(selection?.rangeCount).toBe(1)
    expect(selection?.getRangeAt(0).startOffset).toBe(2)
  })

  test('a pane is on screen only when the dock shows it', () => {
    // The dock mounts every open note and hides the ones behind: the pane that is
    // not shown keeps its place without taking the document's one caret.
    expect(paneOnScreen({ visibility: 'visible', display: 'block' }, 1)).toBe(
      true,
    )
    expect(paneOnScreen({ visibility: 'hidden', display: 'block' }, 1)).toBe(
      false,
    )
    expect(paneOnScreen({ visibility: 'visible', display: 'none' }, 1)).toBe(
      false,
    )
    expect(paneOnScreen({ visibility: 'visible', display: 'block' }, 0)).toBe(
      false,
    )
  })

  test('a new blank page note is editable at once and keeps its block id', async () => {
    // `createNote('')` writes exactly this: a page with one empty paragraph.
    const canonical = encodeNote('')
    const page = A.load<PageRoot>(canonical)
    const [blockId] = Object.keys(page.blocks)
    if (blockId === undefined) throw new Error('the blank note has no block')
    const server = pagesServer({
      documentId: DOCUMENT,
      contentDigest: true,
      page,
    })
    server.position = 1n
    const source: Seed = {
      server,
      bytes: canonical,
      revision: {
        position: 1n,
        contentDigest: await digestOf(canonical),
      },
      blocks: [blockId],
    }
    const authority = authorityFor(source)
    const { container, root } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    await waitFor(
      () => container.querySelectorAll('.ce-block[data-id]').length === 1,
    )
    const body = blockElement(container, blockId)

    await act(async () => {
      type(body, 'Hello')
    })
    await act(async () => {
      root.unmount()
    })
    await waitFor(() => authority.server.applied.length === 1)

    const document = await openEngineDocument(DOCUMENT, authority.deps)
    expect(blockView(document.session.doc, blockId).text).toBe('Hello')
    // The block the editor typed in is the block the page already had.
    expect(Object.keys(document.session.doc.blocks)).toEqual([blockId])
  })

  test('a block kind this build has no tool for is shown, read-only, with its text', async () => {
    const session = new PageSession(createPage('seed'))
    session.createBlock(
      'unknown',
      { kind: 'mystery', text: 'Kept verbatim' },
      null,
      { at: 'last' },
    )
    const server = pagesServer({
      documentId: DOCUMENT,
      contentDigest: true,
      page: session.doc,
    })
    server.position = 1n
    const source: Seed = {
      server,
      bytes: A.save(session.doc),
      revision: {
        position: 1n,
        contentDigest: await digestOf(A.save(session.doc)),
      },
      blocks: ['unknown'],
    }
    const authority = authorityFor(source)
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        paneKey="pane-1"
        deps={authority.deps}
      />,
    )
    const unknown = await waitFor(() => {
      const element = container.querySelector<HTMLElement>(
        '.page-unknown-block',
      )
      if (element === null) throw new Error('not drawn yet')
      return element
    })
    expect(unknown.textContent).toContain('mystery')
    expect(unknown.textContent).toContain('Kept verbatim')
    expect(unknown.contentEditable).toBe('false')
  })

  test('a failed snapshot never says saved or prints edge HTML; retry edits the same page', async () => {
    const source = await seed()
    const { server, deps } = authorityFor(source)
    const snapshot = server.snapshot
    server.snapshot = async () => {
      throw new TheoremError({
        statusCode: 503,
        body: '<!DOCTYPE html><title>Worker exceeded resource limits</title>',
      })
    }
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(source)}
        deps={{
          ...deps,
          status: (id, status) => useNoteStatus.getState().set(id, status),
        }}
        fallback={<article>Last read</article>}
      />,
    )
    const alert = await waitFor(() => container.querySelector('[role=alert]'))
    expect(alert.textContent).not.toContain('DOCTYPE')
    expect(alert.textContent).toContain('unavailable')
    expect(useNoteStatus.getState().status[DOCUMENT]).toBe('error')
    expect(container.querySelector('[contenteditable=true]')).toBeNull()

    server.snapshot = snapshot
    await act(async () => alert.querySelector('button')!.click())
    // Editor.js paints its blocks before its save handover is installed.
    await waitFor(() =>
      container.querySelector('[data-note-engine][aria-busy="false"]'),
    )
    expect(container.querySelector('[role=alert]')).toBeNull()
    type(blockElement(container, BODY), '!')
    await settleNote(DOCUMENT)
    expect(blockView(server.doc, BODY).text).toBe('Body!')
    expect(useNoteStatus.getState().status[DOCUMENT]).toBe('saved')
  })

  test('a server without the engine routes still shows the note, through the fallback', async () => {
    const seedValue = await seed()
    const authority = authorityFor(seedValue)
    // A Theorem deployed before the page routes answers the read with a 404, as
    // the SDK reports it.
    const deps: EngineDocumentDeps = {
      ...authority.deps,
      sync: {
        ...authority.deps.sync,
        scope: () =>
          Promise.reject(
            Object.assign(new Error('Not Found'), { status: 404 }),
          ),
      },
    }
    const { container } = await render(
      <NoteEngineEditor
        note={noteFor(seedValue)}
        paneKey="pane-1"
        deps={deps}
        fallback={<article data-testid="fallback"># Title Body</article>}
      />,
    )
    await waitFor(
      () => container.querySelector('[data-testid="fallback"]') !== null,
    )
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Not Found',
    )
    expect(container.querySelectorAll('.ce-block[data-id]').length).toBe(0)
  })
})
