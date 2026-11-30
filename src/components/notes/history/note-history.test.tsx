import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { cleanup, render } from '../../../../test/blocks/render'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { encodeNote, noteMarkdown } from '@/lib/theorem/note-canonical'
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

test('restoring revision 2 of five writes a new revision with revision 2 content', async () => {
  const writes: Array<{
    ifMatch: string | null
    markdown: string
    canonical: string | undefined
  }> = []
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/documents/:id/revisions': () => ({
      revisions: TEXTS.map((_, i) => ({
        revision: i + 1,
        at: `2026-11-2${i}T10:00:00Z`,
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
    'PUT /api/documents/v2/documents/:id': async (_p, request) => {
      const body = (await request.json()) as {
        body: {
          markdownProjection: string
          canonical: { bytesBase64: string }
        }
      }
      writes.push({
        ifMatch: request.headers.get('If-Match'),
        markdown: body.body.markdownProjection,
        canonical: body.body.canonical.bytesBase64,
      })
      return { document: snapshot('two', 6).summary }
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
    expect(writes[0]?.ifMatch).toBe('5')
    expect(writes[0]?.markdown).toBe('two')
    const bytes = Uint8Array.from(atob(writes[0]?.canonical ?? ''), (c) =>
      c.charCodeAt(0),
    )
    expect(noteMarkdown(bytes)).toBe('two')
  } finally {
    restore()
  }
})
