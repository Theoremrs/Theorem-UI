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

    const attached = await dbg.attachAdapter('/Library/Developer/CommandLineTools/usr/bin/lldb-dap', [])
    expect(attached.outcome).toBe('accepted')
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
})
