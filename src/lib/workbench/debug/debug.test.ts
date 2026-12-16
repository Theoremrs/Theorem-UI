import { describe, expect, test } from 'bun:test'
import { createDebugController } from './debug'

describe('createDebugController (IDE-060, G07)', () => {
  test('refuses debug.start and debug.request when host does not offer debug', async () => {
    const dbg = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => false,
    })
    const started = await dbg.start({ type: 'lldb', request: 'launch' })
    expect(started.outcome).toBe('refused')
    const threads = await dbg.threads()
    expect(threads.outcome).toBe('refused')
  })

  test('routes attachAdapter, breakpoints, stackTrace, variables, step, and terminate to theorem-ide-host', async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = []
    const dbg = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => true,
      invoke: async (path, body) => {
        calls.push({ path, body })
        if (path.endsWith('/debug-adapter')) return { adapter: true } as never
        if (body.command === 'stackTrace') {
          return {
            stackFrames: [{ id: 1, name: 'main', line: 12, column: 1 }],
          } as never
        }
        if (body.command === 'variables') {
          return {
            variables: [{ name: 'x', value: '42', variablesReference: 0 }],
          } as never
        }
        return { success: true } as never
      },
    })

    const attached = await dbg.attachAdapter('lldb-dap')
    expect(attached.outcome).toBe('accepted')
    // The page names a profile the store configures; it never sends what the host executes.
    expect(calls[0]?.body).toEqual({ adapter: 'lldb-dap' })
    await dbg.setBreakpoints('/ws/src/main.rs', [{ line: 12 }])
    const trace = await dbg.stackTrace(1)
    expect(trace.outcome).toBe('accepted')
    if (trace.outcome === 'accepted') {
      expect(trace.value.stackFrames[0]?.name).toBe('main')
    }
    const vars = await dbg.variables(100)
    expect(vars.outcome).toBe('accepted')
    if (vars.outcome === 'accepted') {
      expect(vars.value.variables[0]?.value).toBe('42')
    }
    await dbg.stepOver(1)
    await dbg.continueThread(1)
    await dbg.terminate()

    expect(calls.map((c) => c.path)).toEqual([
      '/api/environment/v1/workspaces/ws-dbg/debug-adapter',
      '/api/environment/v1/workspaces/ws-dbg/operations/debug.request',
      '/api/environment/v1/workspaces/ws-dbg/operations/debug.request',
      '/api/environment/v1/workspaces/ws-dbg/operations/debug.request',
      '/api/environment/v1/workspaces/ws-dbg/operations/debug.request',
      '/api/environment/v1/workspaces/ws-dbg/operations/debug.request',
      '/api/environment/v1/workspaces/ws-dbg/operations/debug.request',
    ])
  })

  test('debug.request carries the session the host answered debug.start with (theorem-ide-runtime debug::request requires it)', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const dbg = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => true,
      invoke: async (path, body) => {
        bodies.push(body)
        if (path.endsWith('/debug.start')) {
          return { session: 'debug:/usr/bin/lldb-dap', state: 'starting', events: [] } as never
        }
        return { accepted: true, body: {}, events: [] } as never
      },
    })
    expect(dbg.session()).toBeUndefined()
    await dbg.start({ adapter: '/usr/bin/lldb-dap', request: 'launch', program: '/ws/app' })
    expect(dbg.session()).toBe('debug:/usr/bin/lldb-dap')
    await dbg.threads()
    expect(bodies.at(-1)).toEqual({ command: 'threads', arguments: {}, session: 'debug:/usr/bin/lldb-dap' })
    await dbg.terminate()
    expect(dbg.session()).toBeUndefined()

    // A controller given the session a panel kept (a remounted panel) carries it without a start.
    const kept = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => true,
      session: 'debug:/usr/bin/lldb-dap',
      invoke: async (_path, body) => {
        bodies.push(body)
        return { accepted: true, body: {}, events: [] } as never
      },
    })
    await kept.stackTrace(7)
    expect(bodies.at(-1)).toEqual({ command: 'stackTrace', arguments: { threadId: 7 }, session: 'debug:/usr/bin/lldb-dap' })
  })

  test('debug.start waits for the breakpoint as long as a cold launch takes, not the host default', async () => {
    // The host waits `timeout_ms` (default 10 s) for the first stop; a cold lldb-dap launch of a
    // freshly built program missed it live (ide-068 debug journey, "timed out waiting for breakpoint").
    const bodies: Array<Record<string, unknown>> = []
    const dbg = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => true,
      invoke: async (path, body) => {
        if (path.endsWith('/debug.start')) bodies.push(body)
        return { session: 'debug:lldb-dap', events: [] } as never
      },
    })
    const configuration = { adapter: 'lldb-dap', request: 'launch', program: '/ws/app' }
    await dbg.start(configuration)
    expect(bodies).toEqual([{ configuration, timeout_ms: 60_000 }])
  })
})
