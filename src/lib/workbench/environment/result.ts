// SOURCING: none — the completion shape the workbench's effect dispatcher expects (ARCHITECTURE.md
// section 3), kept local until the generated wire types land; error reading reuses `reason` from
// ./workspace-recovery and reads the SDK's TheoremError by its fields, so no SDK value is imported.

import {
  codeOf,
  isPermanentOpenFailure,
  reason as readableReason,
  statusOf,
} from './workspace-recovery'

export { codeOf, isPermanentOpenFailure, statusOf }

/** Which workspace and which request a result answers. A result for a workspace that is no longer current is the caller's to drop. */
export interface Answers {
  workspaceId: string
  requestId: string
}

export type Outcome<T> =
  | { outcome: 'accepted'; value: T }
  | { outcome: 'refused'; code: string; reason: string }
  | { outcome: 'uncertain'; reason: string }
  | { outcome: 'failed'; reason: string }

export type Completion<T> = Answers & Outcome<T>

/** Why the environment cannot serve requests right now. */
export type UnavailableCause =
  | 'opening'
  /** The host did not answer, and the session says it is still starting. */
  | 'starting'
  | 'signed_out'
  | 'forbidden'
  /** The same account holds new workspace authority: this owner stopped, and a new one may open. Nothing was refused. */
  | 'authority_changed'
  /** Another account is signed in: this owner stopped for good. */
  | 'account_changed'
  /** Its holder let the environment go before the workspace opened. */
  | 'closed'
  | 'not_found'
  | 'unsupported'
  | 'unconfigured'
  | 'host_unreachable'
  | 'host_error'
  | 'missing_capability'

/** The codes an owner stops itself under when the session no longer names the authority it was made for. */
export const AUTHORITY_CHANGED = 'environment_authority_changed'
export const ACCOUNT_CHANGED = 'environment_account_changed'

/** The server refused the session's request token, which says nothing about what the account may do. */
export const refusesToken = (error: unknown): boolean =>
  ['csrf_token_refused', 'csrf_token_required'].includes(codeOf(error) ?? '')

export type Availability =
  | { status: 'available' }
  | { status: 'unavailable'; cause: UnavailableCause; reason: string }

export const accepted = <T>(answers: Answers, value: T): Completion<T> => ({
  ...answers,
  outcome: 'accepted',
  value,
})

export const refused = (
  answers: Answers,
  code: string,
  reason: string,
): Completion<never> => ({ ...answers, outcome: 'refused', code, reason })

/**
 * Turns a thrown request error into an outcome. A 4xx is the host's decision
 * and nothing was applied: refused. With no status (the connection dropped, the
 * request timed out, it was aborted) or a 5xx or 408, a read failed, but a
 * write may have been applied: uncertain, and never retried here.
 */
export function failure(
  answers: Answers,
  error: unknown,
  write: boolean,
): Completion<never> {
  const status = statusOf(error)
  const why = readableReason(error)
  if (status === 401) return refused(answers, 'signed_out', why)
  // The host's own code is in the reason; the code is the one panels clear on.
  if (status === 403) return refused(answers, 'forbidden', why)
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) {
    return refused(
      answers,
      codeOf(error) ?? (status === 404 ? 'not_found' : `http_${status}`),
      why,
    )
  }
  return write
    ? { ...answers, outcome: 'uncertain', reason: why }
    : { ...answers, outcome: 'failed', reason: why }
}

/** What a failed attempt to reach the workspace host means for availability. */
export function availabilityOf(error: unknown): Availability {
  const status = statusOf(error)
  const code = codeOf(error)
  const reason = readableReason(error)
  const unavailable = (cause: UnavailableCause): Availability => ({
    status: 'unavailable',
    cause,
    reason,
  })
  if (status === 401) return unavailable('signed_out')
  if (code === AUTHORITY_CHANGED) return unavailable('authority_changed')
  if (code === ACCOUNT_CHANGED) return unavailable('account_changed')
  if (
    status === 403 ||
    code === 'environment_execution_not_granted' ||
    code === 'environment_supervisor_only'
  ) {
    return unavailable('forbidden')
  }
  if (status === 404 || status === 501 || code === 'environment_unsupported') {
    return unavailable('unsupported')
  }
  if (
    code === 'theorem_unconfigured' ||
    code === 'environment_unconfigured' ||
    code === 'environment_exempt' ||
    code === 'environment_not_configured'
  ) {
    return unavailable('unconfigured')
  }
  if (
    status === undefined ||
    status === 408 ||
    (status >= 502 && status <= 504)
  ) {
    return unavailable('host_unreachable')
  }
  return unavailable('host_error')
}
