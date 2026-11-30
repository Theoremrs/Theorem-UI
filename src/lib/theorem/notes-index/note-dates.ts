// SOURCING: the SDK's documents().get (the route whose summary carries `createdAt` and `updatedAt`, in milliseconds, as the server's camelCase DocumentSummary sends them: notes-port contracts, NP-BLOCK-09) and @tanstack/react-query
import { useQuery } from '@tanstack/react-query'
import { theorem } from '../client'

export type NoteDates = { createdAt?: Date; updatedAt?: Date }

type Summary = { createdAt?: string | number; updatedAt?: string | number }

/** A timestamp as the server sends it: an ISO string, or milliseconds since the epoch. */
const toDate = (value: string | number | undefined) => {
  if (value === undefined) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

export async function fetchNoteDates(documentId: string): Promise<NoteDates> {
  // The SDK's DocumentSummary lacks createdAt and updatedAt; the server sends them.
  const { summary } = (await theorem().documents.get({
    documentId,
    schema: 'theorem-document/2',
  })) as unknown as { summary: Summary }
  return {
    createdAt: toDate(summary.createdAt),
    updatedAt: toDate(summary.updatedAt),
  }
}

/** When a note was created and last edited, as its summary says; re-read when its revision changes. */
export function useNoteDates(
  documentId: string,
  revision?: string | number | bigint,
) {
  return useQuery({
    queryKey: ['theorem', 'note-dates', documentId, String(revision ?? '')],
    queryFn: () => fetchNoteDates(documentId),
    staleTime: 30_000,
  })
}
