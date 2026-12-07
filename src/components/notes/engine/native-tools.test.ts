// SOURCING: the real SDK client through `lib/theorem/client` and the story
// fetch that answers this origin's `/api/` (`stories/fake-theorem`), so the
// request the adapter makes is the one the generated method makes.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { nativeProjectionHost } from './native-tools'

/** The SDK builds an absolute URL from the page's origin. */
const page = window as unknown as {
  happyDOM: { setURL: (url: string) => void }
}

let before = ''
beforeAll(() => {
  before = window.location.href
  page.happyDOM.setURL('http://localhost:3000/')
})
afterAll(() => page.happyDOM.setURL(before))

let restore: (() => void) | undefined

afterEach(() => {
  restore?.()
  restore = undefined
})

describe('the projection host is the generated native route', () => {
  test('it asks for the block at the exact revision and the chain it belongs to', async () => {
    let asked: URL | undefined
    restore = installFakeTheorem({
      'GET /api/documents/v2/documents/:documentId/blocks/:blockId/projection':
        (params, request) => {
          asked = new URL(request.url)
          return {
            schema: 'theorem-document-projection/1',
            documentId: params.documentId,
            blockId: params.blockId,
            state: 'resolved',
            reference: { type: 'document', id: 'source-note' },
            pinned: false,
            revision: '9007199254740993',
            blocks: [],
            markdown: 'The source.\n',
          }
        },
    })
    const host = nativeProjectionHost({
      documentId: 'doc:host',
      revision: () => '9007199254740993',
    })
    const answer = await host.read({
      documentId: 'doc:host',
      blockId: 'block:1',
      revision: '9007199254740993',
      open: ['doc:a@1', 'doc:b@2'],
    })
    expect(answer.state).toBe('resolved')
    expect(decodeURIComponent(asked?.pathname ?? '')).toBe(
      '/api/documents/v2/documents/doc:host/blocks/block:1/projection',
    )
    expect(asked?.searchParams.get('schema')).toBe('theorem-document/2')
    // Exact decimal text, not a number the client would have rounded.
    expect(asked?.searchParams.get('revision')).toBe('9007199254740993')
    expect(asked?.searchParams.get('open')).toBe('doc:a@1,doc:b@2')
  })

  test('a note with no accepted revision names none, so the route reads the head', async () => {
    let asked: URL | undefined
    restore = installFakeTheorem({
      'GET /api/documents/v2/documents/:documentId/blocks/:blockId/projection':
        (params, request) => {
          asked = new URL(request.url)
          return {
            schema: 'theorem-document-projection/1',
            documentId: params.documentId,
            blockId: params.blockId,
            state: 'missing',
            reference: { type: 'document', id: 'gone' },
            pinned: false,
            blocks: [],
            markdown: '',
            reason: 'gone is not a document in this tenant',
          }
        },
    })
    const host = nativeProjectionHost({
      documentId: 'doc:host',
      revision: () => undefined,
    })
    const answer = await host.read({
      documentId: 'doc:host',
      blockId: 'block:1',
    })
    expect(answer.state).toBe('missing')
    expect(asked?.searchParams.has('revision')).toBe(false)
    expect(asked?.searchParams.has('open')).toBe(false)
  })
})
