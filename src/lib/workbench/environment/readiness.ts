// SOURCING: RustyWeb 3.0 RW02 additive environment readiness contract from
// `/api/chat/v1/bootstrap`, `/api/environment/v1/bootstrap`, and `/api/environment/v1/readiness`.
// Distinguishes chat-only (`unconfigured` / `exempt`), `denied`, `temporarily_unavailable`,
// `starting`, and `ready` states plus `(account, workspaceId, authorityEpoch)` scope isolation.

import type { Availability } from './result'

export type EnvironmentReadinessStatus =
  | 'unconfigured'
  | 'exempt'
  | 'denied'
  | 'temporarily_unavailable'
  | 'starting'
  | 'ready'

export interface EnvironmentReadinessSummary {
  readonly status: EnvironmentReadinessStatus
  readonly exempt?: boolean
  readonly workspaceHostConfigured?: boolean
  readonly canOpenWorkspace?: boolean
  readonly sharedCodeModeAvailable?: boolean
  readonly authorityEpoch?: string
  readonly reason?: string
}

export interface SessionBootstrapLike {
  readonly csrfToken: string
  readonly tenantId?: string
  readonly principalId?: string | null
  readonly productPrincipalKey?: string
  readonly authorityEpoch?: string
  readonly environment?: EnvironmentReadinessSummary
}

export interface WorkspaceAuthorityScope {
  readonly account: string
  readonly workspaceId: string
  readonly authorityEpoch: string
}

const VALID_STATUSES: ReadonlySet<string> = new Set([
  'unconfigured',
  'exempt',
  'denied',
  'temporarily_unavailable',
  'starting',
  'ready',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Extracts the additive RW02 `environment` readiness summary when present on a bootstrap
 * or readiness payload. Returns `undefined` on legacy servers that predate the field.
 */
export function readEnvironmentReadiness(
  payload: unknown,
): EnvironmentReadinessSummary | undefined {
  if (!isRecord(payload)) return undefined
  const candidate = isRecord(payload.environment)
    ? payload.environment
    : VALID_STATUSES.has(String(payload.status ?? ''))
      ? payload
      : undefined
  if (!candidate) return undefined
  const status = candidate.status
  if (typeof status !== 'string' || !VALID_STATUSES.has(status)) {
    return undefined
  }
  return {
    status: status as EnvironmentReadinessStatus,
    ...(typeof candidate.exempt === 'boolean'
      ? { exempt: candidate.exempt }
      : {}),
    ...(typeof candidate.workspaceHostConfigured === 'boolean'
      ? { workspaceHostConfigured: candidate.workspaceHostConfigured }
      : {}),
    ...(typeof candidate.canOpenWorkspace === 'boolean'
      ? { canOpenWorkspace: candidate.canOpenWorkspace }
      : {}),
    ...(typeof candidate.sharedCodeModeAvailable === 'boolean'
      ? { sharedCodeModeAvailable: candidate.sharedCodeModeAvailable }
      : {}),
    ...(typeof candidate.authorityEpoch === 'string' && candidate.authorityEpoch
      ? { authorityEpoch: candidate.authorityEpoch }
      : {}),
    ...(typeof candidate.reason === 'string' && candidate.reason.trim()
      ? { reason: candidate.reason.trim() }
      : {}),
  }
}

/** Resolves the principal-binding authority epoch from a bootstrap/readiness payload. */
export function resolveAuthorityEpoch(payload: unknown): string {
  if (!isRecord(payload)) return 'legacy'
  if (typeof payload.authorityEpoch === 'string' && payload.authorityEpoch) {
    return payload.authorityEpoch
  }
  const env = readEnvironmentReadiness(payload)
  if (env?.authorityEpoch) return env.authorityEpoch
  return 'legacy'
}

/** Resolves the `tenant:principal` account key from a bootstrap payload. */
export function resolveAccountScope(payload: unknown): string {
  if (!isRecord(payload)) return 'default'
  const tenant =
    typeof payload.tenantId === 'string' && payload.tenantId
      ? payload.tenantId
      : undefined
  const principal =
    typeof payload.principalId === 'string' && payload.principalId
      ? payload.principalId
      : typeof payload.productPrincipalKey === 'string' &&
          payload.productPrincipalKey
        ? payload.productPrincipalKey
        : undefined
  if (tenant && principal) return `${tenant}:${principal}`
  if (tenant) return `${tenant}:anonymous`
  if (principal) return `default:${principal}`
  return 'default'
}

/** Canonical isolation key for shared open owners and `/live` SSE multiplexers (`B04`). */
export function workspaceScopeKey(scope: WorkspaceAuthorityScope): string {
  return `${scope.account}\0${scope.workspaceId}\0${scope.authorityEpoch}`
}

/**
 * If bootstrap readiness already proves permanent absence (`unconfigured` / `exempt`) or
 * refusal (`denied`), returns the terminal `Availability` so zero workspace open calls
 * or streams are attempted (`B01`, `B02`). Returns `undefined` when opening is permitted
 * or when talking to a legacy server without a readiness summary.
 */
export function availabilityFromReadiness(
  readiness: EnvironmentReadinessSummary | undefined,
): Availability | undefined {
  if (!readiness) return undefined
  if (
    readiness.status === 'unconfigured' ||
    readiness.status === 'exempt' ||
    readiness.exempt === true
  ) {
    return {
      status: 'unavailable',
      cause: 'unconfigured',
      reason:
        readiness.reason ||
        'No workspace host is configured for this project.',
    }
  }
  if (
    readiness.status === 'denied' ||
    readiness.canOpenWorkspace === false
  ) {
    return {
      status: 'unavailable',
      cause: 'forbidden',
      reason:
        readiness.reason ||
        'Workspace execution is not granted to this account.',
    }
  }
  return undefined
}
