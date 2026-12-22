// SOURCING: none — bun:test support for the media lane's tests: a QueryClient around a view, and the Files routes a media object reads (properties, backlinks, entries).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import * as A from '@automerge/automerge'
import {
  PageSession,
  createPage,
  pageCapabilities,
} from '@theorem/automerge-editorjs'
import type { RegistrationLike } from '@theorem/automerge-editorjs'
import { capturedRegistration } from '@/lib/pages/registry/captured'
import { noteKey, primeNote } from '@/lib/theorem/notes'
import { refreshEntries } from '@/lib/theorem/notes-index/resolve'
import type { Note } from '@/lib/theorem/notes'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { render } from '../../../../test/blocks/render'
import type { Highlight } from './highlights'
import { appendHighlightBlock, pageHighlights } from './page-highlights'
import type { PageRoot } from '@theorem/automerge-editorjs'

export const SCHEMA = 'theorem-files/1'

export const queries = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

export const renderWith = (client: QueryClient, node: ReactNode) =>
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)

/** The Files routes a media object's page reads. */
export function filesRoutes({
  properties,
  backlinks = [],
  entries = [],
}: {
  properties: Record<string, unknown>
  backlinks?: string[]
  entries?: Array<{ path: string; documentId: string }>
}): FakeRoutes {
  // The vault path index is cached for the module; these entries replace an earlier test's.
  refreshEntries()
  return {
    'GET /api/chat/v1/bootstrap': () => ({
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: 't',
      csrfToken: 'csrf',
      principalId: 'p',
      projects: { items: [] },
    }),
    'GET /api/files/v1/properties': (_, request) => ({
      schema: SCHEMA,
      path: new URL(request.url).searchParams.get('path'),
      properties: properties,
    }),
    'GET /api/files/v1/backlinks': () => ({
      schema: SCHEMA,
      links: backlinks.map((from) => ({
        from,
        target: 'x',
        kind: 'embed',
        line: 1,
      })),
    }),
    'GET /api/files/v1/entries': () => ({
      schema: SCHEMA,
      entries: entries.map(({ path, documentId }) => ({
        entryId: `doc:${documentId}`,
        path,
        kind: 'document',
        backing: 'document',
        mtimeMs: 0,
        size: 0,
        placed: true,
        readOnly: false,
        document: { documentId },
      })),
    }),
  }
}

/** A note in the cache, as an editor of the body would hold it. */
export function seedNote(
  client: QueryClient,
  documentId: string,
  markdown: string,
) {
  primeNote(client, {
    documentId,
    title: 'Body',
    markdown,
    revision: { position: 1 },
    canonical: undefined,
    documentKind: 'note',
    editable: true,
    origin: 'person',
    retired: false,
  } as unknown as Note)
}

/** A page body in the cache, as an editor of the body would hold it, with the highlight blocks given. */
export function seedPageNote(
  client: QueryClient,
  documentId: string,
  highlights: readonly Highlight[] = [],
) {
  const session = new PageSession(createPage('media-test'))
  const capabilities = pageCapabilities(
    capturedRegistration() as unknown as RegistrationLike,
  )
  session.createBlock('p0', { kind: 'paragraph', text: 'Notes' }, null, {
    at: 'last',
  })
  for (const highlight of highlights)
    appendHighlightBlock(session, capabilities, highlight)
  primeNote(client, {
    documentId,
    title: 'Body',
    markdown: '',
    revision: { position: 1 },
    canonical: A.save(session.doc),
    documentKind: 'authored',
    editable: true,
    origin: 'person',
    retired: false,
  } as unknown as Note)
}

/** The highlight blocks of a body held in the cache as a page, in order. */
export function highlightsOf(client: QueryClient, documentId: string) {
  const canonical = client.getQueryData<Note>(noteKey(documentId))?.canonical
  return canonical ? pageHighlights(A.load<PageRoot>(canonical)) : []
}
