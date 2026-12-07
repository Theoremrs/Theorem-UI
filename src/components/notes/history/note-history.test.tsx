import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render } from '../../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { encodeNote } from '@/lib/theorem/note-canonical'
import { refreshEntries } from '@/lib/theorem/notes-index/resolve'
import { NoteHistory } from './note-history'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(cleanup)

const TEXTS = ['one', 'two', 'three', 'four', 'five']
const snapshot = (markdown: string, position: number) => ({
  summary: {
    documentId: 'doc:1',
    title: markdown,
    documentKind: 'authored',
    readOnly: false,
    origin: { kind: 'user_authored' },
    revision: { position, contentDigest: `sha256:${position}` },
    schema: 'theorem-document/2',
  },
  canonical: {
    placement: 'inline',
    bytesBase64: btoa(
      Array.from(encodeNote(markdown), (b) => String.fromCharCode(b)).join(''),
    ),
    size: 1,
    digest: 'sha256:x',
  },
  markdownProjection: markdown,
})
const settle = () => act(async () => new Promise((r) => setTimeout(r, 50)))

test('restoring revision 2 of five saves revision 2 content as the note body through Files', async () => {
  const writes: Array<{ ifMatch: string | null; path: string; data: string }> =
    []
  refreshEntries()
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents/:id/revisions': () => ({
      revisions: TEXTS.map((_, i) => ({
        revision: i + 1,
        at: Date.UTC(2026, 10, 20 + i, 10),
        author:
          i === 3
            ? { kind: 'agent', id: 'front' }
            : { kind: 'person', id: 'p1' },
      })),
    }),
    'GET /api/documents/v2/documents/:id/revisions/:n': (p) => ({
      revision: Number(p.n),
      markdown: TEXTS[Number(p.n) - 1],
    }),
    'GET /api/documents/v2/documents/:id': () => snapshot('five', 5),
    'GET /api/files/v1/entries': () => ({
      schema: 'theorem-files/1',
      entries: [
        {
          entryId: 'doc:doc:1',
          path: 'Notes/five.md',
          kind: 'file',
          document: { documentId: 'doc:1' },
        },
      ],
    }),
    'PUT /api/files/v1/content': async (_p, request) => {
      const body = (await request.json()) as { path: string; data: string }
      writes.push({
        ifMatch: request.headers.get('If-Match'),
        path: body.path,
        data: body.data,
      })
      return {
        schema: 'theorem-files/1',
        entry: {
          entryId: 'doc:doc:1',
          path: body.path,
          kind: 'file',
          document: { documentId: 'doc:1', revision: { position: 6 } },
        },
        contentHash: 'h',
        merged: false,
      }
    },
  })
  try {
    await render(
      <QueryClientProvider client={new QueryClient()}>
        <NoteHistory documentId="doc:1" />
      </QueryClientProvider>,
    )
    await settle()
    const rows = document.querySelectorAll('[aria-label="Revisions"] button')
    expect(rows).toHaveLength(5)
    expect(rows[0]?.textContent).toContain('Revision 5')
    expect(rows[1]?.textContent).toContain('Agent front')
    await act(async () => (rows[3] as HTMLElement).click())
    await settle()
    const restoreButton = [...document.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Restore revision 2'),
    )!
    await act(async () => restoreButton.click())
    await settle()
    expect(writes).toHaveLength(1)
    // Under the hash of the text the note was at, to the note's own path.
    expect(writes[0]?.ifMatch).toMatch(/^[0-9a-f]{64}$/)
    expect(writes[0]?.path).toBe('Notes/five.md')
    expect(writes[0]?.data).toBe('two')
  } finally {
    restore()
  }
})
