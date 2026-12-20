// SOURCING: the Theorem passthrough (theoremJson), because the vendored SDK has no client for the host's `tables.*` operations yet; the live stream, capabilities and outcomes are ../environment's. The owner filters, orders and computes: nothing here reads a file or keeps its rows.

import { theoremJson } from '@/lib/theorem/passthrough'
import type { Environment, LiveLease } from '../environment/environment'
import { codeOf } from '../environment/result'
import type { Completion } from '../environment/result'
import { createRun } from '../environment/run'
import { reply } from '../port'
import type { Of, OwnerPort } from '../port'
import type {
  HostMessage,
  ResourceRef,
  TableDerived,
  TableInfo,
  TableList,
  TablePage,
  TableRef,
  TableViewAnswer,
  TableViews,
} from '../wire'

/** Between two looks at the files of the shown tables, whose changes the live stream tells of only in folders that were listed. */
const CHECK_MS = 10_000
/** The same while the live stream is not there to tell. */
const LOOK_MS = 3_000

type Source = Pick<
  Environment,
  | 'workspaceId'
  | 'settled'
  | 'availabilityFor'
  | 'headers'
  | 'reopen'
  | 'subscribe'
  | 'acquireLive'
>

export interface TablesOptions {
  /** One host operation; the passthrough unless a test gives its own. */
  call?: (
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ) => Promise<unknown>
  checkMs?: number
  lookMs?: number
}

/** A table that a pane shows. */
interface Shown {
  resource: ResourceRef
  ask: TableRef
  /** The revision its pane knows, or why it has none. Absent until the first answer. */
  known?: string
  looking: boolean
}

const READS = new Set([
  'tables.open',
  'tables.page',
  'tables.list',
  'tables.import.preview',
  'tables.view.list',
  'tables.view.open',
])

/** What an answer says a table is at. Nothing, when it does not say. */
function stateOf(answer: Completion<TableInfo>): string | undefined {
  switch (answer.outcome) {
    case 'accepted':
      return answer.value.revision
    case 'refused':
      return `refused: ${answer.code}`
    default:
      return undefined
  }
}

/**
 * The workspace's tables, which its host reads: CSV and TSV files, and results brought back from
 * another program. A pane that shows a table is told when its file changed until it leaves.
 */
export function createTablesPort(
  env: Source,
  options: TablesOptions = {},
): OwnerPort<Of<'table'>> {
  const call =
    options.call ??
    ((path, body, headers) =>
      theoremJson<unknown>(path, { method: 'POST', body, headers }))
  const send = createRun(env)
  const shown = new Map<string, Shown>()
  let listener: ((message: HostMessage) => void) | undefined
  let lease: LiveLease | undefined
  let look: ReturnType<typeof setTimeout> | undefined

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
      !READS.has(operation),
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

  const changed = (resource: ResourceRef) =>
    listener?.({ type: 'tableChanged', resource })

  /** Whether the file is still the one its pane knows. The pane asks for the rest itself. */
  async function check(row: Shown) {
    if (row.looking || row.known === undefined) return
    row.looking = true
    const answer = await ask<TableInfo>(
      crypto.randomUUID(),
      'tables.open',
      row.ask,
    )
    row.looking = false
    const state = stateOf(answer)
    if (
      shown.get(JSON.stringify(row.resource)) === row &&
      state !== undefined &&
      state !== row.known
    ) {
      row.known = state
      changed(row.resource)
    }
    keepUp()
  }

  function checkAll() {
    for (const row of [...shown.values()]) void check(row)
    keepUp()
  }

  /** Everything that runs by itself runs only while a pane shows a table. */
  function keepUp() {
    if (shown.size > 0 && !lease) {
      lease = env.acquireLive()
      lease.on('file.changed', ({ data }) => {
        for (const row of [...shown.values()])
          // The folder itself: some changes were not told one by one.
          if (data.path === '.' || data.path === row.ask.table) void check(row)
      })
      lease.onReconnected(checkAll)
    } else if (shown.size === 0 && lease) {
      lease.release()
      lease = undefined
    }
    clearTimeout(look)
    look =
      shown.size > 0
        ? setTimeout(
            checkAll,
            lease?.state === 'open'
              ? (options.checkMs ?? CHECK_MS)
              : (options.lookMs ?? LOOK_MS),
          )
        : undefined
  }

  const list = (value: TableList) => ({
    value: { type: 'tableList', ...value } as const,
  })
  // The owner says only what applies: a view that is used was neither migrated nor kept.
  const view = (
    value: Pick<TableViewAnswer, 'view'> & Partial<TableViewAnswer>,
  ) => ({
    value: {
      type: 'tableView',
      migrated: false,
      kept: false,
      ...value,
    } as const,
  })

  return {
    async perform(effect, requestId) {
      const key = JSON.stringify(effect.resource)
      switch (effect.kind) {
        case 'tableOpen': {
          const row: Shown = {
            resource: effect.resource,
            ask: effect.payload,
            looking: false,
          }
          // It is there before the answer, so that leaving meanwhile is heard.
          shown.set(key, row)
          const answer = await ask<TableInfo>(
            requestId,
            'tables.open',
            effect.payload,
          )
          // One that could not be read is watched too: its file may come, or the host come back.
          if (shown.get(key) === row) row.known = stateOf(answer) ?? ''
          keepUp()
          return reply(answer, (value) => ({
            value: { type: 'table', ...value } as const,
          }))
        }
        case 'tableLeave':
          shown.delete(key)
          keepUp()
          return { outcome: 'accepted' }
        case 'tablePage':
          return reply(
            await ask<TablePage>(requestId, 'tables.page', effect.payload),
            (value) => ({ value: { type: 'tablePage', ...value } as const }),
          )
        case 'tableList':
          return reply(await ask<TableList>(requestId, 'tables.list', {}), list)
        case 'tableForget': {
          const answer = await ask<TableList>(requestId, 'tables.forget', {
            table: effect.payload.table,
          })
          if (answer.outcome === 'accepted') checkAll()
          return reply(answer, list)
        }
        case 'tableImportPreview':
          return reply(
            await ask<{ preview: TableDerived }>(
              requestId,
              'tables.import.preview',
              effect.payload,
            ),
            ({ preview }) => ({
              value: { type: 'tableDerived', ...preview } as const,
            }),
          )
        case 'tableImport': {
          const answer = await ask<{ table: TableDerived }>(
            requestId,
            'tables.import',
            effect.payload,
          )
          // The pane that lists what was brought back, if there is one.
          if (answer.outcome === 'accepted')
            changed({ type: 'table', workspace: env.workspaceId, table: '' })
          return reply(answer, ({ table }) => ({
            value: { type: 'tableDerived', ...table } as const,
          }))
        }
        case 'tableViewList':
          return reply(
            await ask<TableViews>(
              requestId,
              'tables.view.list',
              effect.payload,
            ),
            (value) => ({ value: { type: 'tableViews', ...value } as const }),
          )
        case 'tableViewOpen':
          return reply(
            await ask<TableViewAnswer>(
              requestId,
              'tables.view.open',
              effect.payload,
            ),
            view,
          )
        case 'tableViewSave':
          return reply(
            await ask<TableViewAnswer>(
              requestId,
              'tables.view.save',
              effect.payload,
            ),
            (value) => view({ ...value, kept: true }),
          )
        case 'tableViewLoad':
          return reply(
            await ask<TableViewAnswer>(
              requestId,
              'tables.view.load',
              effect.payload,
            ),
            view,
          )
        case 'tableViewExport':
          return reply(
            await ask<unknown>(requestId, 'tables.view.export', effect.payload),
          )
        case 'tableViewForget':
          return reply(
            await ask<unknown>(requestId, 'tables.view.forget', effect.payload),
          )
      }
    },
    subscribe(next) {
      listener = next
      const off = env.subscribe((event) => {
        // The stream came or went, or the host had lost the workspace.
        if (event.type === 'live' || event.type === 'reopened') checkAll()
      })
      return () => {
        off()
        listener = undefined
        shown.clear()
        keepUp()
      }
    },
  }
}
