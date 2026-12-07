// SOURCING: none — the one request wrapper the files, documents and scm owners shared three copies of; it only sequences ./environment's settled, availabilityFor and headers with ./result's outcome mapping.

import type { Environment, OperationHeaders } from './environment'
import { accepted, failure, refused } from './result'
import type { Answers, Completion } from './result'

export interface RunOptions {
  /** Makes an operation the host does not list unavailable (the ones the SDK's typed layer never covered). */
  advertised?: boolean
  /** Sent as the host's idempotency key instead of the request id (a document edit's operation id). */
  idempotencyKey?: string
  /**
   * What this invocation asks, as text (the operation's arguments). With `idempotencyKey`, the key is bound to
   * the first fingerprint it was dispatched with: a reuse with another one is refused here and sends nothing.
   */
  fingerprint?: string
}

/** The keys a `run` remembers, oldest dropped first. A key older than this is no longer guarded here. */
export const KEY_LEDGER_SIZE = 512

/**
 * One request: wait for the first open attempt, refuse without sending when the environment or the
 * operation is unavailable, then map what the host answers. A write is sent once; a lost answer is
 * `uncertain`, never retried here.
 */
export function createRun(
  env: Pick<
    Environment,
    'workspaceId' | 'settled' | 'availabilityFor' | 'headers'
  >,
) {
  const keys = new Map<string, string>()
  return async function run<T>(
    requestId: string,
    operation: string,
    write: boolean,
    call: (headers: OperationHeaders) => PromiseLike<T> | T,
    options: RunOptions = {},
  ): Promise<Completion<T>> {
    const answers: Answers = { workspaceId: env.workspaceId, requestId }
    await env.settled()
    const availability = env.availabilityFor(operation, options.advertised)
    if (availability.status === 'unavailable') {
      return refused(
        answers,
        availability.cause === 'missing_capability'
          ? 'missing_capability'
          : 'environment_unavailable',
        availability.reason,
      )
    }
    const { idempotencyKey, fingerprint } = options
    if (idempotencyKey !== undefined && fingerprint !== undefined) {
      const bound = `${operation}\0${fingerprint}`
      const first = keys.get(idempotencyKey)
      if (first !== undefined && first !== bound) {
        // The original is untouched: its entry stays as it was, and nothing is sent.
        return refused(
          answers,
          'idempotency_key_reused',
          `The key ${JSON.stringify(idempotencyKey)} was already used for a different request; this one was not sent and the original is unchanged`,
        )
      }
      if (first === undefined) {
        keys.set(idempotencyKey, bound)
        const oldest = keys.keys().next().value
        if (keys.size > KEY_LEDGER_SIZE && oldest !== undefined)
          keys.delete(oldest)
      }
    }
    try {
      return accepted(
        answers,
        await call(env.headers(options.idempotencyKey ?? requestId)),
      )
    } catch (error) {
      return failure(answers, error, write)
    }
  }
}
