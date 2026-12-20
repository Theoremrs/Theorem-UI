// SOURCING: the Theorem passthrough (theoremJson), because the vendored SDK has no client for the host's `work.*` operations yet; capabilities and outcomes are ../environment's. The owner asks the plans, reads the files that list linked work and looks into the builds they name: nothing here joins, judges or writes a relation.

import { theoremJson } from '@/lib/theorem/passthrough'
import type { Environment } from '../environment/environment'
import { codeOf } from '../environment/result'
import type { Completion } from '../environment/result'
import { createRun } from '../environment/run'
import { reply } from '../port'
import type { Of, OwnerPort } from '../port'
import type {
  Work,
  WorkAll,
  WorkProposed,
  WorkShown,
  WorkWritten,
} from '../wire'

type Source = Pick<
  Environment,
  'workspaceId' | 'settled' | 'availabilityFor' | 'headers' | 'reopen'
>

export interface WorkOptions {
  /** One host operation; the passthrough unless a test gives its own. */
  call?: (
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ) => Promise<unknown>
}

/** What was asked for, what serves it, and what was built, runs and is called, as the workspace's host reads it. */
export function createWorkPort(
  env: Source,
  options: WorkOptions = {},
): OwnerPort<Of<'work'>> {
  const call =
    options.call ??
    ((path, body, headers) =>
      theoremJson<unknown>(path, { method: 'POST', body, headers }))
  const send = createRun(env)

  function ask<T>(
    requestId: string,
    operation: string,
    body: unknown,
  ): Promise<Completion<T>> {
    const path = `/api/environment/v1/workspaces/${encodeURIComponent(env.workspaceId)}/operations/${operation}`
    const once = () => {
      const { workspaceId, ...headers } = env.headers(requestId)
      void workspaceId
      return call(path, body, headers) as Promise<T>
    }
    return send(
      requestId,
      operation,
      // The one that leaves something behind: when its answer is lost it is not known whether it did.
      operation === 'work.write',
      async () => {
        try {
          return await once()
        } catch (error) {
          // The host knows the workspace once it was opened there. Nothing was done yet.
          if (codeOf(error) !== 'workspace_not_open') throw error
          await env.reopen()
          return once()
        }
      },
      { advertised: true },
    )
  }

  return {
    async perform(effect, requestId) {
      switch (effect.kind) {
        case 'workList':
          return reply(
            await ask<WorkAll>(requestId, 'work.list', {}),
            (value) => ({ value: { type: 'workAll', ...value } as const }),
          )
        case 'workOpen':
          return reply(
            await ask<Work>(requestId, 'work.open', {
              target: effect.payload,
            }),
            (value) => ({ value: { type: 'work', ...value } as const }),
          )
        case 'workShow':
          return reply(
            await ask<WorkShown>(requestId, 'work.show', effect.payload),
            (value) => ({ value: { type: 'workShown', ...value } as const }),
          )
        case 'workRelate':
          return reply(
            await ask<WorkProposed>(requestId, 'work.relate', effect.payload),
            (value) => ({
              value: { type: 'workProposed', ...value } as const,
            }),
          )
        case 'workWrite':
          return reply(
            await ask<WorkWritten>(requestId, 'work.write', effect.payload),
            // The open document hears of its new text by itself.
            ({ path, again }) => ({
              value: { type: 'workWritten', path, again } as const,
            }),
          )
      }
    },
  }
}
