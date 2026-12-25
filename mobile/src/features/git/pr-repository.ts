// SOURCING: lib/local-db kv (device-local preference; not a credential); React state.
//
// Which GitHub repository the person said a workspace's pull requests live in. A workspace has
// no repository identity at the owner, so this is the person's explicit choice, remembered per
// account and workspace on this phone, and cleared at sign-out (local-db clearAccountData).
import { useCallback, useEffect, useState } from 'react'
import { kv } from '@/lib/local-db'
import { type PrRepository, parseRepository, repositoryLabel } from './pr-wire'
import { type AccountScope, accountKey } from './scm-intents'

export const PR_REPOSITORY_PREFIX = 'git.pr-repository:'

const keyFor = (account: AccountScope, workspaceId: string) => `${PR_REPOSITORY_PREFIX}${accountKey(account)}:${workspaceId}`

export function rememberedRepository(account: AccountScope, workspaceId: string): PrRepository | undefined {
  const stored = kv.get(keyFor(account, workspaceId))
  return stored ? parseRepository(stored) : undefined
}

export function rememberRepository(account: AccountScope, workspaceId: string, repository: PrRepository | undefined): void {
  if (repository) kv.set(keyFor(account, workspaceId), repositoryLabel(repository))
  else kv.delete(keyFor(account, workspaceId))
}

/** The remembered repository for one workspace, and a setter that remembers the choice. */
export function usePrRepository(account: AccountScope | undefined, workspaceId: string | undefined) {
  const [repository, setRepository] = useState<PrRepository | undefined>()
  const reload = useCallback(() => {
    setRepository(account && workspaceId ? rememberedRepository(account, workspaceId) : undefined)
  }, [account, workspaceId])
  useEffect(reload, [reload])
  const choose = (next: PrRepository | undefined) => {
    if (!account || !workspaceId) return
    rememberRepository(account, workspaceId, next)
    setRepository(next)
  }
  /** `reload` re-reads the choice, for a screen returning from one that may have changed it. */
  return [repository, choose, reload] as const
}
