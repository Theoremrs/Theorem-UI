// SOURCING: none — React's useSyncExternalStore over the workspace's folder-trust owner.
import { useCallback, useSyncExternalStore } from 'react'
import type { FolderTrust } from '@/lib/workbench/trust/folder-trust'

/** Moves on every saved trust answer; 0 without a folder-trust owner. */
export function useFolderTrustRevision(trust: FolderTrust | undefined): number {
  const subscribe = useCallback(
    (listener: () => void) => trust?.subscribe(listener) ?? (() => {}),
    [trust],
  )
  const revision = () => trust?.snapshot().revision ?? 0
  return useSyncExternalStore(subscribe, revision, revision)
}
