// SOURCING: React state over host.ts (GitHost reads), scm-intents.ts (unresolved intents) and the
// checkout scheduler. Everything shown comes from the owner; a read that fails says so.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { describeError } from '@/lib/theorem'
import { type GitHost, type HostAvailability, type ScmBranchInput, currentAccount, gitHost, scmIntents } from './host'
import { type GitStatusView, type GitTarget, type ScmChangedFileInput, type ScmStatusInput, projectStatus, targetKey } from './model'
import { gitScheduler } from './scheduler'
import type { AccountScope, ScmIntent } from './scm-intents'

export type GitSnapshot = {
  status: ScmStatusInput
  view: GitStatusView
  branches: ScmBranchInput[]
  defaultBranch: string | null
  files: ScmChangedFileInput[]
  /** The branch the file list was read on (upstream: files from another branch are stale). */
  filesReadOnBranch: string | null
}

export type GitLoad =
  | { kind: 'loading' }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'failed'; reason: string; previous?: GitSnapshot }
  | { kind: 'ready'; snapshot: GitSnapshot }

/** The person's chosen checkout: always an explicit workspace from the owner's list. */
export function targetFor(account: AccountScope, workspaceId: string, threadId?: string): GitTarget {
  return {
    ...account,
    environmentId: 'environment',
    workspaceId,
    repository: '',
    label: workspaceId,
    ...(threadId ? { threadId } : {}),
    role: 'primary',
  }
}

export function useAccount() {
  const [account, setAccount] = useState<AccountScope | { error: string }>()
  useEffect(() => {
    currentAccount().then(setAccount, (error: unknown) => setAccount({ error: describeError(error) }))
  }, [])
  return account
}

async function readSnapshot(host: GitHost): Promise<GitSnapshot> {
  const [status, branchList, changes] = await Promise.all([host.status(), host.branchList(), host.changes()])
  return {
    status,
    view: projectStatus(status, branchList.default_branch),
    branches: branchList.branches,
    defaultBranch: branchList.default_branch,
    files: changes.files,
    filesReadOnBranch: status.branch,
  }
}

export function useGit(target: GitTarget | undefined) {
  const [availability, setAvailability] = useState<HostAvailability>()
  const [load, setLoad] = useState<GitLoad>({ kind: 'loading' })
  const [generation, setGeneration] = useState(0)
  const key = target ? targetKey(target) : ''

  useEffect(() => {
    if (!target) return
    let live = true
    gitHost(target).then(
      (next) => live && setAvailability(next),
      (error: unknown) => live && setAvailability({ kind: 'unavailable', reason: describeError(error) }),
    )
    return () => {
      live = false
    }
    // The key is the target's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    if (!availability) return
    if (availability.kind === 'unavailable') {
      setLoad({ kind: 'unavailable', reason: availability.reason })
      return
    }
    let live = true
    setLoad((previous) => (previous.kind === 'ready' ? previous : { kind: 'loading' }))
    readSnapshot(availability.host).then(
      (snapshot) => live && setLoad({ kind: 'ready', snapshot }),
      (error: unknown) =>
        live &&
        setLoad((previous) => ({
          kind: 'failed',
          reason: describeError(error),
          ...(previous.kind === 'ready' ? { previous: previous.snapshot } : {}),
        })),
    )
    return () => {
      live = false
    }
  }, [availability, generation])

  const reload = useCallback(() => setGeneration((value) => value + 1), [])
  const running = useSyncExternalStore(gitScheduler.subscribe, () => (key ? gitScheduler.running(key) : null))
  const host = availability?.kind === 'ready' ? availability.host : undefined
  return { load, host, reload, running, key }
}

/** Intents for this checkout that the host has not confirmed or refused. */
export function useUnresolvedIntents(account: AccountScope | undefined, target: GitTarget | undefined, refresh: number) {
  return useMemo<ScmIntent[]>(
    () => (account && target ? scmIntents().unresolved(account, target) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [account, target && targetKey(target), refresh],
  )
}

/** The label of the task the scheduler is running for `key`, or null; re-renders as it changes. */
export function useRunning(key: string): string | null {
  return useSyncExternalStore(gitScheduler.subscribe, () => gitScheduler.running(key))
}
