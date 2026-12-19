// SOURCING: shared account- and workspace-scoped client runtime extracted from
// components/workbench/workbench.tsx and components/ide/terminal-ide-surface.tsx.
// Ensures independently mounted panels (Editor, Review, Files, Terminal,
// Diagnostics) and the optional standalone Workbench acquire the EXACT SAME
// client-side Environment, Documents, Files, Scm, Delegations, Language, Run,
// Search, and TerminalHost instances, preserving session continuity across
// panel moves, splits, and closes.
import { createContext, useContext, useEffect, useState } from 'react'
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

export interface WorkspaceAccessError {
  readonly code: 'signed_out' | 'forbidden'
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
  readonly onAccountRetired: (listener: () => void) => () => void
  readonly retired: boolean
  readonly release: () => void
}

interface RuntimeEntry {
  readonly key: string
  readonly account: string
  readonly authorityEpoch: string
  readonly runtime: Omit<WorkspaceRuntime, 'release'>
  refCount: number
  retired: boolean
  disposeTimer: ReturnType<typeof setTimeout> | undefined
  disposeNow: () => void
}

const activeEntries = new Map<string, RuntimeEntry>()
const inFlightBuilds = new Map<string, Promise<RuntimeEntry>>()

export interface WorkspaceRuntimeFactory {
  acquire: (
    projectId: string,
    options?: { forceBootstrap?: boolean },
  ) => Promise<WorkspaceRuntime>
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
  inFlightBuilds.clear()
  for (const entry of [...activeEntries.values()]) {
    if (entry.disposeTimer !== undefined) clearTimeout(entry.disposeTimer)
    entry.disposeNow()
  }
  activeEntries.clear()
  resetSharedEnvironmentPools()
}

function retireEntriesNotMatching(account: string, authorityEpoch: string): void {
  for (const [entryKey, entry] of [...activeEntries.entries()]) {
    if (entry.account !== account || entry.authorityEpoch !== authorityEpoch) {
      if (entry.disposeTimer !== undefined) {
        clearTimeout(entry.disposeTimer)
        entry.disposeTimer = undefined
      }
      activeEntries.delete(entryKey)
      entry.disposeNow()
    }
  }
  retireForeignEnvironmentScopes?.(account, authorityEpoch)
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
  const retiredListeners = new Set<() => void>()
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
        retiredListeners.add(listener)
        return () => {
          retiredListeners.delete(listener)
        }
      },
      retired: false,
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

  // On account switch/revocation, retire this account's local store and runtime immediately.
  watch.onChange(() => {
    if (entry.retired) return
    entry.retired = true
    if (activeEntries.get(key) === entry) {
      activeEntries.delete(key)
    }
    void store.retire('account_changed')
    documents.dispose()
    for (const listener of [...retiredListeners]) listener()
    entry.disposeNow()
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
  options?: { forceBootstrap?: boolean },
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

  const existing = activeEntries.get(key)
  if (existing && !existing.retired) {
    return leaseOf(existing)
  }

  let pending = inFlightBuilds.get(key)
  if (!pending) {
    pending = Promise.resolve()
      .then(() => {
        const created = createRuntimeEntry(
          key,
          account,
          authorityEpoch,
          projectId,
          identity,
        )
        activeEntries.set(key, created)
        return created
      })
      .finally(() => {
        inFlightBuilds.delete(key)
      })
    inFlightBuilds.set(key, pending)
  }
  const resolved = await pending
  return leaseOf(resolved)
}

/** Optional React context allowing stories or tests to supply a pre-built runtime directly. */
export const WorkspaceRuntimeContext = createContext<
  WorkspaceRuntime | undefined
>(undefined)

export interface UseWorkspaceRuntimeResult {
  readonly runtime: WorkspaceRuntime | undefined
  readonly access: WorkspaceAccessError | undefined
  readonly loading: boolean
}

/**
 * Acquires the shared account- and workspace-scoped runtime for `projectId`,
 * releasing the caller's lease on unmount (with grace-period retention across moves).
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
  const [epoch, setEpoch] = useState(0)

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

    void acquireWorkspaceRuntime(projectId, {
      forceBootstrap: epoch > 0,
    }).then(
      (acquired) => {
        if (!active) {
          acquired.release()
          return
        }
        lease = acquired
        stopRetired = acquired.onAccountRetired(() => {
          if (active) setEpoch((n) => n + 1)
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
          setState({
            projectId,
            runtime: undefined,
            access: {
              code: status === 401 ? 'signed_out' : 'forbidden',
              reason: error instanceof Error ? error.message : String(error),
            },
            loading: false,
          })
          return
        }
        console.warn('Workspace runtime failed to open:', error)
        setState({
          projectId,
          runtime: undefined,
          access: undefined,
          loading: false,
        })
      },
    )

    return () => {
      active = false
      stopRetired?.()
      lease?.release()
    }
  }, [projectId, provided, epoch])

  if (provided && (!projectId || provided.projectId === projectId)) {
    return { runtime: provided, access: undefined, loading: false }
  }
  if (!projectId || state.projectId !== projectId) {
    return { runtime: undefined, access: undefined, loading: Boolean(projectId) }
  }
  return {
    runtime: state.runtime,
    access: state.access,
    loading: state.loading,
  }
}
