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
  resetSharedEnvironmentPools,
  retireForeignEnvironmentScopes,
} from './environment/connect'
import { resolveAuthorityEpoch } from './environment/readiness'
import type { SessionBootstrapLike } from './environment/readiness'
import { statusOf } from './environment/result'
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
 * back once the workspace has stayed open for `REKEY_STEADY_MS`, or when a person asks again. Each
 * reopening is a new owner with its own open budget, so a server whose epoch never settles costs a
 * fixed number of opens and then waits for a person.
 */
export const MAX_AUTOMATIC_REKEYS = 3
export const REKEY_STEADY_MS = 30_000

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

export interface WorkspaceAccessError {
  readonly code: RuntimeRetirement['code'] | 'forbidden' | 'unreachable'
  readonly reason: string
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

/** Automatic reopenings spent, by account and project. */
const rekeysSpent = new Map<string, number>()
const rekeyBudgetKey = (account: string, projectId: string) =>
  `${account}\0${projectId}`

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
): RuntimeEntry {
  const directory = checkpointDirectory(account)
  const environment = connectEnvironment(projectId, {
    identity: identity as unknown as SessionBootstrapLike,
  })
  const workspaceId = environment.workspaceId
  const store = createLocalStore({ directory, account })
  const checkpoints = createCheckpoints({ directory, account, store })
  const layoutStatusListeners = new Set<(status: LayoutStatus) => void>()
  const retiredListeners = new Set<(retirement: RuntimeRetirement) => void>()
  const budgetKey = rekeyBudgetKey(account, projectId)
  let openSince =
    environment.availability.status === 'available' ? Date.now() : undefined
  const continuity = new Map<string, PanelContinuityRecord>()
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
      } else if (entry.refCount > 0) {
        const steady =
          openSince !== undefined && Date.now() - openSince >= REKEY_STEADY_MS
        const spent = steady ? 0 : (rekeysSpent.get(budgetKey) ?? 0)
        reopen = spent < MAX_AUTOMATIC_REKEYS
        if (reopen) rekeysSpent.set(budgetKey, spent + 1)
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
      continuity.clear()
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
    if (availability.status === 'available') {
      openSince ??= Date.now()
      return
    }
    openSince = undefined
    if (availability.cause === 'authority_changed') {
      entry.retire({ code: 'authority_changed', account })
    } else if (availability.cause === 'account_changed') {
      entry.retire({ code: 'account_changed', account: undefined })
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

  if (options?.asked) rekeysSpent.delete(rekeyBudgetKey(account, projectId))

  // Immediately retire any active or grace-period entries belonging to a previous principal or epoch (`B04`).
  retireEntriesNotMatching(account, authorityEpoch)

  let entry = activeEntries.get(key)
  if (!entry) {
    entry = createRuntimeEntry(key, account, authorityEpoch, projectId, identity)
    activeEntries.set(key, entry)
  }
  return leaseOf(entry)
}

/** Optional React context allowing stories or tests to supply a pre-built runtime directly. */
export const WorkspaceRuntimeContext = createContext<
  WorkspaceRuntime | undefined
>(undefined)

export interface UseWorkspaceRuntimeResult {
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
 * account's intent, so the new one is asked first.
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
  const [turn, setTurn] = useState<{ asked: boolean }>({ asked: false })

  useEffect(() => {
    if (provided || !projectId) return
    let active = true
    let lease: WorkspaceRuntime | undefined
    let stopRetired: (() => void) | undefined
    queueMicrotask(() => {
      if (active) {
        setState({
          projectId,
          runtime: undefined,
          access: undefined,
          loading: true,
        })
      }
    })

    const stop = (access: WorkspaceAccessError) =>
      setState({ projectId, runtime: undefined, access, loading: false })

    // Taken again by itself, it uses the session that already named the new epoch. Asking the server
    // for another one each time would let a changing epoch feed itself.
    void acquireWorkspaceRuntime(projectId, {
      forceBootstrap: turn.asked,
      asked: turn.asked,
    }).then(
      (acquired) => {
        if (!active) {
          acquired.release()
          return
        }
        lease = acquired
        stopRetired = acquired.onAccountRetired((retirement) => {
          if (!active) return
          if (retirement.reopen) setTurn({ asked: false })
          else stop(retirement)
        })
        setState({
          projectId,
          runtime: acquired,
          access: undefined,
          loading: false,
        })
      },
      (error: unknown) => {
        if (!active) return
        const status = statusOf(error)
        if (status === 401 || status === 403) {
          stop({
            code: status === 401 ? 'signed_out' : 'forbidden',
            reason: error instanceof Error ? error.message : String(error),
          })
          return
        }
        console.warn('Workspace runtime failed to open:', error)
        stop({ code: 'unreachable', reason: 'The workspace did not answer.' })
      },
    )

    return () => {
      active = false
      stopRetired?.()
      lease?.release()
    }
  }, [projectId, provided, turn])

  const retry = useCallback(() => setTurn({ asked: true }), [])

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
  return {
    runtime: state.runtime,
    access: state.access,
    loading: state.loading,
    retry,
  }
}
