// SOURCING: the shared reader (../publish/public-body). A signed-out page: the shared object and nothing of the app around it.
import { useCallback } from 'react'
import {
  getPublicShare,
  shareTargetOf,
} from '@/lib/theorem/notes-index/publish'
import { PublicBody, PublicStatus, usePublicPage } from '../publish/public-body'

/** The address of another object in the same share. */
export const shareAddress = (shareId: string, entryId: string) =>
  `/s/${encodeURIComponent(shareId)}/${encodeURIComponent(entryId)}`

export function PublicShare({
  shareId,
  entryId,
  onOpen,
}: {
  shareId: string
  entryId: string
  onOpen: (address: string) => void
}) {
  const loaded = usePublicPage(`${shareId}/${entryId}`, () =>
    getPublicShare(shareId, entryId),
  )
  const where = useCallback(
    (href: string) => shareAddress(shareId, shareTargetOf(href, shareId)),
    [shareId],
  )
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10">
      {loaded.state === 'ready' ? (
        <PublicBody page={loaded.page} where={where} onOpen={onOpen} />
      ) : (
        <PublicStatus state={loaded.state} />
      )}
    </main>
  )
}
