import { describe, expect, test } from 'bun:test'
import { terminalHost } from './host'
import type { TerminalDeps, WorkbenchRevealEvent } from './host'

function makeDeps(offersSet: Set<string>): {
  deps: TerminalDeps
  emit: (event: { kind: string; payload?: unknown }) => void
} {
  let listener: ((event: { kind: string; payload?: unknown }) => void) | null =
    null
  const noop = async () => ({})
  const deps: TerminalDeps = {
    client: {
      ide: {
        terminal: {
          open: noop as never,
          attach: noop as never,
          input: noop as never,
          inputBytes: noop as never,
          resize: noop as never,
          paste: noop as never,
          close: noop as never,
          kill: noop as never,
          list: noop as never,
          admit: noop as never,
        },
      },
    },
    live: {
      onAny: (fn) => {
        listener = fn as never
        return () => {
          listener = null
        }
      },
      onResync: () => () => {},
      onState: () => () => {},
    },
    workspaceId: 'ws-test',
    csrfToken: () => 'csrf-1',
    offers: async (op) => offersSet.has(op),
  }
  return {
    deps,
    emit: (ev) => listener?.(ev),
  }
}

describe('terminalHost rebindContext and workbench.reveal (IDE-055, IDE-065)', () => {
  test('refuses rebindContext when host does not advertise terminal.rebind_context', async () => {
    const { deps } = makeDeps(new Set())
    const host = terminalHost(deps)
    expect(await host.canRebindContext?.()).toBe(false)
    const res = await host.rebindContext?.('term-1', 'req-1')
    expect(res?.outcome).toBe('refused')
    if (res?.outcome === 'refused') {
      expect(res.code).toBe('terminal_rebind_unavailable')
    }
  })

  test('refuses requestReveal when host does not advertise workbench.reveal', async () => {
    const { deps } = makeDeps(new Set())
    const host = terminalHost(deps)
    const res = await host.requestReveal?.(
      { resource_id: 'src/lib.rs', location: { line: 4, column: 2 } },
      'req-2',
    )
    expect(res?.outcome).toBe('refused')
    if (res?.outcome === 'refused') {
      expect(res.code).toBe('workbench_reveal_unavailable')
    }
  })

  test('onReveal forwards structured workbench.reveal SSE events and ignores others', () => {
    const { deps, emit } = makeDeps(new Set(['workbench.reveal']))
    const host = terminalHost(deps)
    const received: WorkbenchRevealEvent[] = []
    const unsub = host.onReveal?.((ev) => received.push(ev))
    emit({ kind: 'terminal.output', payload: { data: 'ignored' } })
    emit({
      kind: 'workbench.reveal',
      payload: {
        workspace_id: 'ws-test',
        resource_id: 'notes/spec.md',
        resource_kind: 'file',
        location: { line: 12, column: 3, unit: 'utf16' },
        request_id: 'rev-1',
      },
    })
    unsub?.()
    emit({
      kind: 'workbench.reveal',
      payload: { resource_id: 'after-unsub.md' },
    })
    expect(received).toEqual([
      {
        workspace_id: 'ws-test',
        resource_id: 'notes/spec.md',
        resource_kind: 'file',
        location: { line: 12, column: 3, unit: 'utf16' },
        request_id: 'rev-1',
      },
    ])
  })
})
