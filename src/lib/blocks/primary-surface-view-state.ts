// SOURCING: restorePlan & viewStateViolation from primary-surface-host.ts;
// presentation view state is strictly separated from native project data and
// scoped by (tenantId, principalId, projectId, packageId) so version upgrades
// migrate prior view state while tenant/principal/project switches never leak.
import {
  restorePlan,
  viewStateViolation,
} from './primary-surface-host'
import type {
  SavedViewState,
  ViewStateContract,
  ViewStateProblem,
} from './primary-surface-host'

const STORAGE_PREFIX = 'theorem-ui:primary-surface-view-state:'

/** Storage surface for presentation view state; defaults to a throwing-safe localStorage wrapper. */
export interface SurfaceViewStateStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

/** Scope identifying one surface package's presentation view state inside one project for one principal. */
export interface ViewStateScope {
  readonly tenantId: string
  readonly principalId: string
  readonly projectId: string
  readonly packageId: string
}

/** Why saved presentation view state had to be reset. */
export type ViewStateRecoveryReason =
  | ViewStateProblem
  | { kind: 'corrupt_storage'; detail: string }
  | { kind: 'migration_failed'; from: number; entrypoint: string; detail: string }

/**
 * Admitted view-state handlers for a surface package. Migrations and recovery
 * receive ONLY saved view state / problem details — never native project data.
 */
export interface SurfaceViewStateHandlers {
  /** Valid initial state when nothing is saved yet. Defaults to `{}` when allowed by schema. */
  initial?: () => unknown
  /** Declared migration entrypoints keyed by `ViewStateMigration.entrypoint`. */
  migrations?: Readonly<Record<string, (saved: unknown) => unknown>>
  /** Declared recovery entrypoints keyed by `ViewStateContract.recovery`. */
  recovery?: Readonly<Record<string, (reason: ViewStateRecoveryReason) => unknown>>
}

/** Result of restoring a surface package's view state against its declared contract. */
export type SurfaceViewStateOutcome =
  | { kind: 'fresh'; version: number; state: unknown }
  | { kind: 'current'; version: number; state: unknown }
  | {
      kind: 'migrated'
      from: number
      to: number
      entrypoint: string
      state: unknown
    }
  | {
      kind: 'recovered'
      version: number
      entrypoint: string
      reason: ViewStateRecoveryReason
      detail: string
      state: unknown
    }

/** Collision-free storage key scoped to (tenantId, principalId, projectId, packageId). */
export function viewStateStorageKey(scope: ViewStateScope): string {
  return (
    STORAGE_PREFIX +
    [
      encodeURIComponent(scope.tenantId),
      encodeURIComponent(scope.principalId),
      encodeURIComponent(scope.projectId),
      encodeURIComponent(scope.packageId),
    ].join(':')
  )
}

/** Storage wrapper that tolerates private-browsing / quota / unavailable storage errors. */
export const safeViewStateStorage: SurfaceViewStateStorage = {
  getItem(key) {
    try {
      return typeof window === 'undefined' ? null : window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key, value) {
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(key, value)
    } catch {
      // Presentation state stays in memory for this visit only.
    }
  },
  removeItem(key) {
    try {
      if (typeof window !== 'undefined') window.localStorage.removeItem(key)
    } catch {
      // Nothing stored to remove.
    }
  },
}

function defaultStateFor(
  contract: ViewStateContract,
  handlers?: SurfaceViewStateHandlers,
): unknown {
  if (handlers?.initial) {
    try {
      const candidate = handlers.initial()
      if (viewStateViolation(contract, candidate) === undefined) return candidate
    } catch {
      // Fall through to empty object check.
    }
  }
  return viewStateViolation(contract, {}) === undefined ? {} : undefined
}

function describeRecoveryReason(reason: ViewStateRecoveryReason): string {
  switch (reason.kind) {
    case 'corrupt_storage':
      return `saved view state was unreadable (${reason.detail})`
    case 'unknown_version':
      return `saved view state version ${reason.saved} is not supported`
    case 'schema_violation':
      return `saved view state did not match the schema (${reason.detail})`
    case 'migration_failed':
      return `view state migration from v${reason.from} via ${reason.entrypoint} failed (${reason.detail})`
  }
}

function parseEnvelope(
  raw: string,
): { ok: true; saved: SavedViewState } | { ok: false; detail: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    }
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    return { ok: false, detail: 'stored view state is not a JSON object' }
  }
  const envelope = parsed as Record<string, unknown>
  if (
    typeof envelope.version !== 'number' ||
    !Number.isInteger(envelope.version) ||
    envelope.version < 0 ||
    !Object.hasOwn(envelope, 'state')
  ) {
    return {
      ok: false,
      detail: 'stored view state is missing an integer version or state field',
    }
  }
  return {
    ok: true,
    saved: { version: envelope.version, state: envelope.state },
  }
}

function runRecovery(
  contract: ViewStateContract,
  key: string,
  reason: ViewStateRecoveryReason,
  handlers: SurfaceViewStateHandlers | undefined,
  storage: SurfaceViewStateStorage,
): SurfaceViewStateOutcome {
  const entrypoint = contract.recovery
  let recovered: unknown
  const handler = handlers?.recovery?.[entrypoint]
  if (handler) {
    try {
      recovered = handler(reason)
    } catch {
      recovered = undefined
    }
  }
  if (
    recovered === undefined ||
    viewStateViolation(contract, recovered) !== undefined
  ) {
    recovered = defaultStateFor(contract, handlers)
  }
  if (
    recovered !== undefined &&
    viewStateViolation(contract, recovered) === undefined
  ) {
    storage.setItem(
      key,
      JSON.stringify({ version: contract.version, state: recovered }),
    )
  } else {
    storage.removeItem(key)
  }
  return {
    kind: 'recovered',
    version: contract.version,
    entrypoint,
    reason,
    detail: describeRecoveryReason(reason),
    state: recovered,
  }
}

/**
 * Restores, migrates, or recovers presentation view state using ONLY the
 * saved view state and declared contract. Native project data is never read or
 * mutated here.
 */
export function restoreSurfaceViewState(
  contract: ViewStateContract,
  key: string,
  handlers?: SurfaceViewStateHandlers,
  storage: SurfaceViewStateStorage = safeViewStateStorage,
): SurfaceViewStateOutcome {
  const raw = storage.getItem(key)
  if (raw === null) {
    return {
      kind: 'fresh',
      version: contract.version,
      state: defaultStateFor(contract, handlers),
    }
  }
  const parsed = parseEnvelope(raw)
  if (!parsed.ok) {
    return runRecovery(
      contract,
      key,
      { kind: 'corrupt_storage', detail: parsed.detail },
      handlers,
      storage,
    )
  }
  const plan = restorePlan(contract, parsed.saved)
  switch (plan.kind) {
    case 'fresh':
      return {
        kind: 'fresh',
        version: contract.version,
        state: defaultStateFor(contract, handlers),
      }
    case 'current':
      return {
        kind: 'current',
        version: contract.version,
        state: parsed.saved.state,
      }
    case 'migrate': {
      const migrate = handlers?.migrations?.[plan.entrypoint]
      if (!migrate) {
        return runRecovery(
          contract,
          key,
          {
            kind: 'migration_failed',
            from: plan.from,
            entrypoint: plan.entrypoint,
            detail: `no migration handler registered for ${plan.entrypoint}`,
          },
          handlers,
          storage,
        )
      }
      let migrated: unknown
      try {
        migrated = migrate(parsed.saved.state)
      } catch (error) {
        return runRecovery(
          contract,
          key,
          {
            kind: 'migration_failed',
            from: plan.from,
            entrypoint: plan.entrypoint,
            detail: error instanceof Error ? error.message : String(error),
          },
          handlers,
          storage,
        )
      }
      const violation = viewStateViolation(contract, migrated)
      if (violation !== undefined) {
        return runRecovery(
          contract,
          key,
          {
            kind: 'migration_failed',
            from: plan.from,
            entrypoint: plan.entrypoint,
            detail: violation,
          },
          handlers,
          storage,
        )
      }
      storage.setItem(
        key,
        JSON.stringify({ version: contract.version, state: migrated }),
      )
      return {
        kind: 'migrated',
        from: plan.from,
        to: contract.version,
        entrypoint: plan.entrypoint,
        state: migrated,
      }
    }
    case 'recover':
      return runRecovery(contract, key, plan.reason, handlers, storage)
  }
}

/** Validates `state` against `contract` before saving it under `key`. Returns any schema violation. */
export function saveSurfaceViewState(
  contract: ViewStateContract,
  key: string,
  state: unknown,
  storage: SurfaceViewStateStorage = safeViewStateStorage,
): { ok: true } | { ok: false; violation: string } {
  const violation = viewStateViolation(contract, state)
  if (violation !== undefined) return { ok: false, violation }
  storage.setItem(
    key,
    JSON.stringify({ version: contract.version, state }),
  )
  return { ok: true }
}

/** Clears ONLY presentation view state for `key`; native project documents are untouched. */
export function clearSurfaceViewState(
  key: string,
  storage: SurfaceViewStateStorage = safeViewStateStorage,
): void {
  storage.removeItem(key)
}
