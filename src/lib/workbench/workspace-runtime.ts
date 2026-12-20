// SOURCING: shared account- and workspace-scoped client runtime extracted from
// components/workbench/workbench.tsx and components/ide/terminal-ide-surface.tsx.
// Ensures independently mounted panels (Editor, Review, Files, Terminal,
// Diagnostics) and the optional standalone Workbench acquire the EXACT SAME
// client-side Environment, Documents, Files, Scm, Delegations, Language, Run,
// Search, and TerminalHost instances, preserving session continuity across
// panel moves, splits, and closes.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react'
import type { Theorem } from '@theoremharness/sdk'
import { bootstrap, theorem } from '@/lib/theorem/client'
import { accountKey, createAccountWatch } from './account'
import type { AccountWatch } from './account'
import { createDelegations } from './delegations/delegations'
import type { Delegations } from './delegations/delegations'
import { createDocuments } from './documents/documents'
import type { Documents } from './documents/documents'
import { createDraftStore } from './documents/local'
import type { DraftStore } from './documents/local'
import {
  connectEnvironment,
  connectTerminalHost,
  hourOf,
  resetSharedEnvironmentPools,
  retireForeignEnvironmentScopes,
} from './environment/connect'
import type { Environment } from './environment/environment'
import { resolveAuthorityEpoch } from './environment/readiness'
import { statusOf } from './environment/result'
import { reason } from './environment/workspace-recovery'
import { createFiles } from './files/files'
import type { Files } from './files/files'
import { createLanguage } from './language/language'
import type { Language } from './language/language'
import {
  checkpointDirectory,
  createCheckpoints,
  createLayout,
  createLocalStore,
} from './layout'
import type { Checkpoints, Layout, LocalStore } from './layout'
import type { LayoutStatus } from './layout/status'
import { createRunner } from './run/run'
import type { Runner } from './run/run'
import { createScm } from './scm/scm'
import type { Scm } from './scm/scm'
import { createSearch } from './search/search'
import type { Search } from './search/search'
import { TerminalSession } from './terminal'
import type { TerminalHost } from './terminal'
import type { TerminalBackend } from './wire'

/** Grace window before an unreferenced runtime disposes, so moving a panel across regions keeps every service and PTY alive. */
const DISPOSE_GRACE_MS = 5_000

/**
 * One account's changing epoch may reopen a workspace by itself this many times. The allowance comes
 * back once its host counts as recovered, or when a person asks again, and an owner that never asked
 * its host costs nothing. Each reopening is a new owner with its own retries, so a server whose epoch
 * never settles costs a fixed number of opens and then waits for a person. However often the allowance
 * comes back, the reopenings and their retries are all tries of that person's one hour (`hourOf`).
 */
export const MAX_AUTOMATIC_REKEYS = 3

/** Why a runtime ended while something still held it. */
export interface RuntimeRetirement {
  /** `authority_changed` is the same account under a new epoch; the other two end that account's use here. */
  readonly code: 'authority_changed' | 'account_changed' | 'signed_out'
  /** Who is signed in now, when the session said. */
  readonly account: string | undefined
  readonly reason: string
  /** Whether a holder that still shows the workspace takes it again by itself. Never for another account. */
  readonly reopen: boolean
}

const RETIRED_BECAUSE: Record<RuntimeRetirement['code'], string> = {
  authority_changed: 'Your workspace access was updated while this was open.',
  account_changed: 'A different account is signed in now.',
  signed_out: 'You are signed out.',
}

/** Why a person has no working workspace, and nothing asks for it again until they do. */
export interface WorkspaceAccessError {
  readonly code:
    | RuntimeRetirement['code']
    | 'forbidden'
    /** This Theorem has no workspace host, or none this page can use. */
    | 'absent'
    | 'starting'
    | 'unreachable'
    /** It was open here and its connection did not come back. */
    | 'disconnected'
    /** Only the terminal's own connection did not: everything else still follows the host. */
    | 'terminal_disconnected'
    /** A person asked again, and that is under way. */
    | 'reconnecting'
  readonly reason: string
}

const RECONNECTING: WorkspaceAccessError = {
  code: 'reconnecting',
  reason: 'Reconnecting to the workspace',
}

/**
 * What a person is told once the automatic attempts at a workspace have ended, and while it is asked
 * for again because they said so; nothing while the page tries by itself.
 */
export function accessTo({
  stopped,
  reconnecting,
}: Pick<Environment, 'stopped' | 'reconnecting'>):
  | WorkspaceAccessError
  | undefined {
  if (!stopped) return reconnecting && RECONNECTING
  const { cause, opened } = stopped
  const told = (code: WorkspaceAccessError['code']) => ({
    code,
    reason: stopped.reason,
  })
  switch (cause) {
    case 'signed_out':
    case 'forbidden':
    case 'starting':
    case 'authority_changed':
    case 'account_changed':
    case 'terminal_disconnected':
      return told(cause)
    case 'unconfigured':
    case 'unsupported':
    case 'not_found':
      return told('absent')
    default:
      return told(opened ? 'disconnected' : 'unreachable')
  }
}

/** What a person is told when the session itself could not be read. */
export function accessAfter(error: unknown): WorkspaceAccessError {
  const status = statusOf(error)
  if (status === 401) return { code: 'signed_out', reason: reason(error) }
  if (status === 403) return { code: 'forbidden', reason: reason(error) }
  return { code: 'unreachable', reason: reason(error) }
}

/**
 * Per-instance panel continuity state preserved across React unmount/remount
 * when a user moves a module between regions, splits, or tabs.
 */
/** What a Review module is showing: its diff source and, for an agent run, which run. */
export interface ReviewContinuity {
  source: 'working' | 'staged' | 'branch' | 'run'
  runTarget?: { runId: string; delegationId?: string; label?: string }
  /** The conversation run that started while this Review was mounted for this runtime. */
  implicitRunId?: string
  /** The branch compared against, once chosen, and a commit message not yet used. */
  baseBranch?: string
  commitMessage?: string
}

export interface PanelContinuityRecord {
  /** Serialized Rust panel state (`Panel::serialize()` JSON). */
  stateJson?: string
  /** Review's chosen source and run (Code Review module). */
  review?: ReviewContinuity
  /** Selected/open workspace file path (Files / Editor). */
  filePath?: string
  /** Active PTY session id (Terminal). */
  terminalSessionId?: string
  terminalBackend?: TerminalBackend
  updatedAt: number
}

export interface WorkspaceRuntime {
  readonly key: string
  readonly account: string
  readonly authorityEpoch: string
  readonly projectId: string
  readonly workspaceId: string
  readonly identity: Theorem.Bootstrap
  readonly environment: ReturnType<typeof connectEnvironment>
  readonly store: LocalStore
  readonly checkpoints: Checkpoints
  readonly layout: Layout
  readonly files: Files
  readonly drafts: DraftStore
  readonly documents: Documents
  readonly scm: Scm
  readonly language: Language
  readonly runner: Runner
  readonly search: Search
  readonly delegations: Delegations
  readonly terminalHost: TerminalHost
  readonly watch: AccountWatch
  readonly createTerminalSession: () => TerminalSession
  readonly getPanelContinuity: (
    instanceKey: string,
  ) => PanelContinuityRecord | undefined
  readonly setPanelContinuity: (
    instanceKey: string,
    patch: Partial<Omit<PanelContinuityRecord, 'updatedAt'>>,
  ) => void
  readonly clearPanelContinuity: (instanceKey: string) => void
  readonly onLayoutStatus: (
    listener: (status: LayoutStatus) => void,
  ) => () => void
  readonly onAccountRetired: (
    listener: (retirement: RuntimeRetirement) => void,
  ) => () => void
  readonly retired: boolean
  /** Why it ended, once `retired` by a change of session. */
  readonly retirement?: RuntimeRetirement
  readonly release: () => void
}

interface RuntimeEntry {
  readonly key: string
  readonly account: string
  readonly authorityEpoch: string
  readonly runtime: Omit<WorkspaceRuntime, 'release' | 'retirement'>
  refCount: number
  retired: boolean
  retirement?: RuntimeRetirement
  disposeTimer: ReturnType<typeof setTimeout> | undefined
  retire: (
    change: Pick<RuntimeRetirement, 'code' | 'account'>,
  ) => void
  disposeNow: () => void
}

const workKey = (account: string, projectId: string) =>
  `${account}\0${projectId}`
/** Automatic reopenings spent, by account and project. */
const rekeysSpent = new Map<string, number>()
/** What each panel keeps, by account and project: a new authority epoch finds it again, another account never does. */
const panelWork = new Map<string, Map<string, PanelContinuityRecord>>()

const activeEntries = new Map<string, RuntimeEntry>()

export interface WorkspaceRuntimeFactory {
  acquire: (
    projectId: string,
    options?: AcquireRuntimeOptions,
  ) => Promise<WorkspaceRuntime>
}

export interface AcquireRuntimeOptions {
  /** Read the session again instead of the one this page already has. */
  forceBootstrap?: boolean
  /** A person asked for this: the workspace may reopen by itself again after it. */
  asked?: boolean
  /** The page takes the workspace again by itself: that is one of the person's automatic tries. */
  byItself?: boolean
}

let customFactory: WorkspaceRuntimeFactory | undefined

/** Test seam: replace the runtime acquisition factory (or pass `undefined` to restore production). */
export function setWorkspaceRuntimeFactory(
  factory: WorkspaceRuntimeFactory | undefined,
): void {
  customFactory = factory
}

/** Disposes and clears every cached workspace runtime (used between test runs). */
export function resetWorkspaceRuntimes(): void {
  rekeysSpent.clear()
  panelWork.clear()
  for (const entry of [...activeEntries.values()]) {
    if (entry.disposeTimer !== undefined) clearTimeout(entry.disposeTimer)
    entry.disposeNow()
  }
  activeEntries.clear()
  resetSharedEnvironmentPools()
}

/** Whoever still holds one of these hears about it: a panel is never left on a runtime that has ended. */
function retireEntriesNotMatching(account: string, authorityEpoch: string): void {
  for (const entry of [...activeEntries.values()]) {
    if (entry.account !== account) {
      entry.retire({ code: 'account_changed', account })
    } else if (entry.authorityEpoch !== authorityEpoch) {
      entry.retire({ code: 'authority_changed', account })
    }
  }
  retireForeignEnvironmentScopes(account, authorityEpoch)
}

function leaseOf(entry: RuntimeEntry): WorkspaceRuntime {
  if (entry.disposeTimer !== undefined) {
    clearTimeout(entry.disposeTimer)
    entry.disposeTimer = undefined
  }
  entry.refCount += 1
  let released = false
  return {
    ...entry.runtime,
    get retired() {
      return entry.retired
    },
    get retirement() {
      return entry.retirement
    },
    release() {
      if (released) return
      released = true
      entry.refCount = Math.max(0, entry.refCount - 1)
      if (entry.refCount > 0 || entry.retired) return
      entry.disposeTimer = setTimeout(() => {
        entry.disposeTimer = undefined
        if (entry.refCount === 0 && activeEntries.get(entry.key) === entry) {
          activeEntries.delete(entry.key)
          entry.disposeNow()
          panelWork.delete(workKey(entry.account, entry.runtime.projectId))
        }
      }, DISPOSE_GRACE_MS)
    },
  }
}

function createRuntimeEntry(
  key: string,
  account: string,
  authorityEpoch: string,
  projectId: string,
  identity: Theorem.Bootstrap,
  byItself?: boolean,
): RuntimeEntry {
  const directory = checkpointDirectory(account)
  const environment = connectEnvironment(projectId, { identity, byItself })
  const workspaceId = environment.workspaceId
  const store = createLocalStore({ directory, account })
  const checkpoints = createCheckpoints({ directory, account, store })
  const layoutStatusListeners = new Set<(status: LayoutStatus) => void>()
  const retiredListeners = new Set<(retirement: RuntimeRetirement) => void>()
  const ownWork = workKey(account, projectId)
  const continuity =
    panelWork.get(ownWork) ?? new Map<string, PanelContinuityRecord>()
  panelWork.set(ownWork, continuity)
  let lastLayoutStatus: LayoutStatus = { kind: 'pending', operation: 'restore' }
  let disposed = false

  const layout = createLayout({
    environment,
    checkpoints,
    // The same account store the device copy and the drafts are in: a save's frozen bytes outlive
    // this page, so a layout edit made just before a reload is still sent after it.
    store,
    scope: { account, tenant: identity.tenantId },
    onStatus: (status) => {
      lastLayoutStatus = status
      if (disposed) return
      for (const listener of [...layoutStatusListeners]) listener(status)
    },
  })
  const { host: terminalHost, stop: stopTerminal } =
    connectTerminalHost(environment)
  const files = createFiles(environment)
  const language = createLanguage(environment)
  const runner = createRunner(environment)
  const search = createSearch(environment)
  const drafts = createDraftStore({ store, workspaceId })
  const documents = createDocuments(environment, { drafts })
  const scm = createScm(environment)
  const watch = createAccountWatch({
    identify: () => bootstrap(true),
    initial: identity,
  })
  const delegations = createDelegations({
    workspaceId,
    client: theorem(),
    onAccountChange: (listener) => watch.onChange(() => listener()),
  })

  const refreshAccount = () => void watch.refresh()
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', refreshAccount)
  }

  const entry: RuntimeEntry = {
    key,
    account,
    authorityEpoch,
    refCount: 0,
    retired: false,
    disposeTimer: undefined,
    runtime: {
      key,
      account,
      authorityEpoch,
      projectId,
      workspaceId,
      identity,
      environment,
      store,
      checkpoints,
      layout,
      files,
      drafts,
      documents,
      scm,
      language,
      runner,
      search,
      delegations,
      terminalHost,
      watch,
      createTerminalSession: () => new TerminalSession(terminalHost),
      getPanelContinuity: (instanceKey) => continuity.get(instanceKey),
      setPanelContinuity: (instanceKey, patch) => {
        const previous = continuity.get(instanceKey)
        continuity.set(instanceKey, {
          ...previous,
          ...patch,
          updatedAt: Date.now(),
        })
      },
      clearPanelContinuity: (instanceKey) => {
        continuity.delete(instanceKey)
      },
      onLayoutStatus: (listener) => {
        layoutStatusListeners.add(listener)
        listener(lastLayoutStatus)
        return () => {
          layoutStatusListeners.delete(listener)
        }
      },
      onAccountRetired: (listener) => {
        // A holder that was still on its way when the runtime ended is told as well.
        const { retirement } = entry
        if (retirement) queueMicrotask(() => listener(retirement))
        retiredListeners.add(listener)
        return () => {
          retiredListeners.delete(listener)
        }
      },
      retired: false,
    },
    /**
     * The session moved away from this runtime's account or epoch. Its owners stop at once, so nothing
     * of theirs is sent or delivered after this; holders are told whether to take the workspace again.
     */
    retire({ code, account: next }) {
      if (entry.retired) return
      entry.retired = true
      if (entry.disposeTimer !== undefined) {
        clearTimeout(entry.disposeTimer)
        entry.disposeTimer = undefined
      }
      if (activeEntries.get(key) === entry) activeEntries.delete(key)
      let reopen = false
      if (code !== 'authority_changed') {
        // What this device keeps for the account is shut with it; the same account goes on using its own.
        void store.retire('account_changed')
        panelWork.delete(ownWork)
      } else if (entry.refCount > 0) {
        // A new epoch is a reason to ask again at any time, even while the host's `Retry-After` runs:
        // that wait was the answer to an authority this person no longer holds, and the new one may be
        // what lets them in. It is no way around the wait either. It works `MAX_AUTOMATIC_REKEYS` times
        // at most and within the hour, and the new owner spreads its first try, so the pages that learn
        // of one epoch together do not all arrive at a host that has just said it is busy.
        const spent = environment.recovered ? 0 : (rekeysSpent.get(ownWork) ?? 0)
        reopen =
          spent < MAX_AUTOMATIC_REKEYS &&
          !hourOf(environment.scope.account).spent
        if (reopen)
          rekeysSpent.set(ownWork, spent + (environment.asked ? 1 : 0))
      } else {
        panelWork.delete(ownWork)
      }
      const retirement: RuntimeRetirement = {
        code,
        account: next,
        reason: RETIRED_BECAUSE[code],
        reopen,
      }
      entry.retirement = retirement
      const told = [...retiredListeners]
      entry.disposeNow()
      for (const listener of told) {
        try {
          listener(retirement)
        } catch (error) {
          console.warn('A workspace holder could not let go', error)
        }
      }
    },
    disposeNow() {
      if (disposed) return
      disposed = true
      entry.retired = true
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', refreshAccount)
      }
      watch.dispose()
      language.dispose()
      delegations.dispose()
      runner.dispose()
      search.dispose()
      documents.dispose()
      stopTerminal()
      void checkpoints.dispose()
      environment.dispose()
      layoutStatusListeners.clear()
      retiredListeners.clear()
    },
  }

  watch.onChange(({ account: next }) =>
    entry.retire({
      code:
        next === undefined
          ? 'signed_out'
          : next === account
            ? 'authority_changed'
            : 'account_changed',
      account: next,
    }),
  )
  environment.subscribe((event) => {
    if (event.type !== 'availability') return
    const { availability } = event
    if (availability.status === 'available') return
    if (availability.cause === 'authority_changed') {
      entry.retire({ code: 'authority_changed', account })
    } else if (availability.cause === 'account_changed') {
      entry.retire({ code: 'account_changed', account: undefined })
    } else if (availability.cause === 'signed_out') {
      // Read by the environment, not by the watch: it ends the same way, so the next sign-in is noticed.
      entry.retire({ code: 'signed_out', account: undefined })
    }
  })

  return entry
}

/**
 * Acquires a shared, account- and workspace-scoped runtime for `projectId`.
 * Every panel mounted for the same signed-in account and project receives the
 * exact same `Environment`, `Documents`, `Files`, `Scm`, `Delegations`,
 * `Language`, `Runner`, `Search`, and `TerminalHost` instances.
 */
export async function acquireWorkspaceRuntime(
  projectId: string,
  options?: AcquireRuntimeOptions,
): Promise<WorkspaceRuntime> {
  if (customFactory) {
    return customFactory.acquire(projectId, options)
  }
  const identity = await bootstrap(options?.forceBootstrap ?? false)
  const account = accountKey(identity)
  const authorityEpoch = resolveAuthorityEpoch(identity)
  const hasExplicitEpoch = authorityEpoch !== 'legacy'
  const key = hasExplicitEpoch
    ? `${account}\0${projectId}\0${authorityEpoch}`
    : `${account}\0${projectId}`

  // Immediately retire any active or grace-period entries belonging to a previous principal or epoch (`B04`).
  retireEntriesNotMatching(account, authorityEpoch)

  let entry = activeEntries.get(key)
  if (!entry) {
    entry = createRuntimeEntry(
      key,
      account,
      authorityEpoch,
      projectId,
      identity,
      options?.byItself,
    )
    activeEntries.set(key, entry)
  }
  const lease = leaseOf(entry)
  if (options?.asked) retryWorkspace(lease)
  return lease
}

/** A person asked for the workspace again: whatever was counted against asking by itself is forgiven. */
export function retryWorkspace({
  account,
  projectId,
  environment,
}: Pick<WorkspaceRuntime, 'account' | 'projectId' | 'environment'>): void {
  rekeysSpent.delete(workKey(account, projectId))
  environment.retry()
}

const awaitingSignIn = new Set<(account: string) => void>()
let stopAwaiting: (() => void) | undefined

/**
 * Calls back when a person has signed in, once a sign-out has ended the runtime whose watch would have
 * noticed: the session is read when the page gets focus and when another tab says it moved. Every panel
 * that waits shares one reading of it.
 */
function onSignIn(listener: (account: string) => void): () => void {
  awaitingSignIn.add(listener)
  if (!stopAwaiting) {
    const watch = createAccountWatch({ identify: () => bootstrap(true) })
    const refresh = () => void watch.refresh()
    window.addEventListener('focus', refresh)
    watch.onChange(({ account }) => {
      if (account) for (const told of [...awaitingSignIn]) told(account)
    })
    stopAwaiting = () => {
      window.removeEventListener('focus', refresh)
      watch.dispose()
    }
  }
  return () => {
    awaitingSignIn.delete(listener)
    if (awaitingSignIn.size) return
    stopAwaiting?.()
    stopAwaiting = undefined
  }
}

/** Optional React context allowing stories or tests to supply a pre-built runtime directly. */
export const WorkspaceRuntimeContext = createContext<
  WorkspaceRuntime | undefined
>(undefined)

export interface UseWorkspaceRuntimeResult {
  /**
   * The workspace to show. With `access` as well, it was open and its host is gone: what the panel
   * holds stays, under the message.
   */
  readonly runtime: WorkspaceRuntime | undefined
  readonly access: WorkspaceAccessError | undefined
  readonly loading: boolean
  /** A person asked to try again: the session is read anew and the workspace taken once more. */
  readonly retry: () => void
}

/**
 * Acquires the shared account- and workspace-scoped runtime for `projectId`,
 * releasing the caller's lease on unmount (with grace-period retention across moves).
 * When the same account's authority epoch changes, the runtime is taken again under the new one, within
 * `MAX_AUTOMATIC_REKEYS`. When another account signs in it is not: opening the workspace was the old
 * account's intent, so the new one is asked first. After a sign-out the same holds for whoever signs in.
 */
export function useWorkspaceRuntime(
  projectId: string | undefined,
): UseWorkspaceRuntimeResult {
  const provided = useContext(WorkspaceRuntimeContext)
  const [state, setState] = useState<{
    projectId: string | undefined
    runtime: WorkspaceRuntime | undefined
    access: WorkspaceAccessError | undefined
    loading: boolean
  }>({
    projectId,
    runtime: undefined,
    access: undefined,
    loading: Boolean(projectId) && !provided,
  })
  /** Why the workspace is taken again, when it is; the first time for a project is the person's doing. */
  const [turn, setTurn] = useState<
    { projectId: string | undefined } & Pick<
      AcquireRuntimeOptions,
      'asked' | 'byItself'
    >
  >()

  useEffect(() => {
    if (provided || !projectId) return
    let active = true
    let lease: WorkspaceRuntime | undefined
    const { asked = false, byItself = false } =
      turn?.projectId === projectId ? turn : {}
    const stops: (() => void)[] = []
    queueMicrotask(() => {
      if (active) {
        setState({
          projectId,
          runtime: undefined,
          access: asked ? RECONNECTING : undefined,
          loading: true,
        })
      }
    })

    const stop = (access: WorkspaceAccessError, before?: string) => {
      setState({ projectId, runtime: undefined, access, loading: false })
      if (access.code !== 'signed_out') return
      stops.push(
        onSignIn((account) => {
          if (before === undefined || account === before)
            // Signing in asked for the session, not for this workspace: a session that comes and goes
            // is bounded by the same hour as an epoch that does.
            setTurn({ projectId, byItself: true })
          else
            stop({
              code: 'account_changed',
              reason: RETIRED_BECAUSE.account_changed,
            })
        }),
      )
    }

    // Taken again by itself, it uses the session that already named the new epoch. Asking the server
    // for another one each time would let a changing epoch feed itself.
    void acquireWorkspaceRuntime(projectId, {
      forceBootstrap: asked,
      asked,
      byItself,
    }).then(
      (acquired) => {
        if (!active) {
          acquired.release()
          return
        }
        lease = acquired
        const show = () => {
          if (!active || acquired.retired) return
          setState({
            projectId,
            runtime: acquired,
            access: accessTo(acquired.environment),
            loading: false,
          })
        }
        stops.push(
          acquired.onAccountRetired((retirement) => {
            if (!active) return
            if (retirement.reopen) setTurn({ projectId, byItself: true })
            else stop(retirement, acquired.account)
          }),
          acquired.environment.subscribe((event) => {
            if (event.type === 'host') show()
          }),
        )
        show()
      },
      (error: unknown) => {
        if (!active) return
        const access = accessAfter(error)
        if (access.code === 'unreachable')
          console.warn('Workspace runtime failed to open:', access.reason)
        stop(access)
      },
    )

    return () => {
      active = false
      stops.forEach((off) => off())
      lease?.release()
    }
  }, [projectId, provided, turn])

  const { runtime: held } = state
  const retry = useCallback(() => {
    if (held && !held.retired) retryWorkspace(held)
    else setTurn({ projectId, asked: true })
  }, [held, projectId])

  if (provided && (!projectId || provided.projectId === projectId)) {
    return { runtime: provided, access: undefined, loading: false, retry }
  }
  if (!projectId || state.projectId !== projectId) {
    return {
      runtime: undefined,
      access: undefined,
      loading: Boolean(projectId),
      retry,
    }
  }
  const { access, loading } = state
  return {
    runtime: access && !keepsWork(access, held) ? undefined : held,
    access,
    loading,
    retry,
  }
}

/** Whether a panel goes on showing what it holds of a workspace it has lost. Never once it was refused. */
function keepsWork(
  { code }: WorkspaceAccessError,
  held: WorkspaceRuntime | undefined,
): boolean {
  const { stopped, reconnecting } = held?.environment ?? {}
  return (
    (stopped ?? reconnecting)?.opened === true &&
    code !== 'signed_out' &&
    code !== 'forbidden'
  )
}
