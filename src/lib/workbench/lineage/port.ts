// SOURCING: the Theorem passthrough (theoremJson), because the vendored SDK has no client for the host's `changes.*` operations yet; capabilities and outcomes are ../environment's. The owner reads the commits, the recorded edits and the receipts, and works out what depends on what: nothing here orders, merges or keeps a history.

import { theoremJson } from '@/lib/theorem/passthrough'
import type { Environment } from '../environment/environment'
import { codeOf } from '../environment/result'
import type { Completion } from '../environment/result'
import { createRun } from '../environment/run'
import { reply } from '../port'
import type { Of, OwnerPort } from '../port'
import type {
  Lineage,
  LineageApplied,
  LineagePreview,
  LineageShown,
  LineageWorked,
} from '../wire'

type Source = Pick<
  Environment,
  'workspaceId' | 'settled' | 'availabilityFor' | 'headers' | 'reopen'
>

export interface LineageOptions {
  /** One host operation; the passthrough unless a test gives its own. */
  call?: (
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ) => Promise<unknown>
}

/** What the host answers to what is new: the history beside what it was read since. */
interface Since {
  history: Lineage
  cursor: string
  sinceMs: number | null
}

/** The two that leave something behind. Their answers can be lost, and then it is not known whether they did. */
const WRITES = new Set(['changes.apply', 'changes.seen'])

/** How things in the workspace came to be what they are, as its host reads it from what is recorded. */
export function createLineagePort(
  env: Source,
  options: LineageOptions = {},
): OwnerPort<Of<'lineage'>> {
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
      WRITES.has(operation),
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

  const shown = (value: LineageShown) => ({
    value: { type: 'lineageShown', ...value } as const,
  })

  return {
    async perform(effect, requestId) {
      switch (effect.kind) {
        case 'lineageOpen':
          return reply(
            await ask<Lineage>(requestId, 'changes.of', {
              target: effect.payload,
            }),
            (value) => ({ value: { type: 'lineage', ...value } as const }),
          )
        case 'lineageShow':
          return reply(
            await ask<LineageShown>(requestId, 'changes.show', effect.payload),
            shown,
          )
        case 'lineageCompare':
          return reply(
            await ask<LineageShown>(
              requestId,
              'changes.compare',
              effect.payload,
            ),
            shown,
          )
        case 'lineageWithout':
          return reply(
            await ask<LineagePreview>(
              requestId,
              'changes.without',
              effect.payload,
            ),
            (value) => ({
              value: { type: 'lineagePreview', ...value } as const,
            }),
          )
        case 'lineageRecompute':
          return reply(
            await ask<LineageWorked>(
              requestId,
              'changes.recompute',
              effect.payload,
            ),
            (value) => ({
              value: { type: 'lineageWorked', ...value } as const,
            }),
          )
        case 'lineageApply':
          return reply(
            await ask<LineageApplied>(
              requestId,
              'changes.apply',
              effect.payload,
            ),
            // The receipt holds both texts too. The open document hears of them by itself.
            ({ change, request, path, again }) => ({
              value: {
                type: 'lineageApplied',
                change,
                request,
                path,
                again,
              } as const,
            }),
          )
        case 'lineageSince':
          return reply(
            await ask<Since>(requestId, 'changes.since', {}),
            ({ history, cursor, sinceMs }) => ({
              value: {
                type: 'lineage',
                ...history,
                cursor,
                ...(sinceMs === null ? {} : { sinceMs }),
              } as const,
            }),
          )
        case 'lineageSeen':
          return reply(
            await ask<unknown>(requestId, 'changes.seen', effect.payload),
          )
      }
    },
  }
}
