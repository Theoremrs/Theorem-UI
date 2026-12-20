// SOURCING: none — bun:test support for the media lane's tests: a QueryClient around a view, and the Files routes a media object reads (properties, backlinks, entries).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { primeNote } from '@/lib/theorem/notes'
import { refreshEntries } from '@/lib/theorem/notes-index/resolve'
import type { Note } from '@/lib/theorem/notes'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { render } from '../../../../test/blocks/render'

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
    savedMarkdown: markdown,
    revision: { position: 1 },
    canonical: undefined,
    documentKind: 'note',
    editable: true,
    origin: 'person',
    retired: false,
  } as unknown as Note)
}
