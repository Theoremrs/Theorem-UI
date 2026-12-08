// SOURCING: bun:test + happy-dom tests for the /code Debug panel (spec section 8, gate A
// launch/debug journey). The panel runs over the real createDebugController with only its
// transport (`invoke`) replaced by a fake host that answers in theorem-ide-host's shapes:
// `debug.request` -> { body, events } with the adapter's whole DAP event list.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, settle, waitFor } from '../../../test/workspace'
// The app loads the page modules through builtins first (builtins and code-modules import each other);
// importing it first here keeps that order, as composability-acceptance.test.tsx does.
import '@/components/pages/builtins'
import { useFollow } from '@/components/ide/follow'
import { createDebugController } from '@/lib/workbench/debug/debug'
import {
  DebugPanel,
  openFrameInEditor,
  sessionFromEvents,
} from './debug-module'

afterEach(() => cleanup())

const ROOT = '/sandbox/ws'

interface Call {
  path: string
  body: Record<string, unknown>
}

/** A host with one lldb-like session: `main` stopped at a breakpoint on line 4, `i` counting per step. */
function fakeHost(
  options: {
    refuse?: Record<string, { status: number; code: string; message: string }>
  } = {},
) {
  const calls: Call[] = []
  const events: Array<Record<string, unknown>> = []
  let attached = false
  let line = 4
  let i = 0
  const reply = (body: Record<string, unknown>) => ({
    accepted: true,
    body,
    events: [...events],
  })
  const invoke = async <T,>(
    path: string,
    body: Record<string, unknown>,
  ): Promise<T> => {
    calls.push({ path, body })
    const command = typeof body.command === 'string' ? body.command : undefined
    const refusal = command ? options.refuse?.[command] : undefined
    if (refusal) {
      throw Object.assign(new Error(refusal.message), {
        statusCode: refusal.status,
        body: { code: refusal.code, message: refusal.message },
      })
    }
    if (path.endsWith('/debug-adapter')) {
      attached = true
      return { adapter: true } as T
    }
    if (path.endsWith('/debug.start')) {
      events.push(
        { event: 'initialized' },
        { event: 'process', body: { name: 'loop' } },
        { event: 'stopped', body: { reason: 'breakpoint', threadId: 7 } },
      )
      return { session: 's1', state: 'starting', events: [...events] } as T
    }
    switch (command) {
      case 'threads':
        return reply({ threads: [{ id: 7, name: 'main thread' }] }) as T
      case 'stackTrace':
        return reply({
          stackFrames: [
            {
              id: 100,
              name: 'main',
              line,
              column: 5,
              source: { name: 'main.c', path: `${ROOT}/dbg/main.c` },
            },
            {
              id: 101,
              name: 'start',
              line: 0,
              column: 0,
              source: { name: 'dyld', path: '/usr/lib/dyld' },
            },
          ],
        }) as T
      case 'scopes':
        return reply({
          scopes: [{ name: 'Locals', variablesReference: 1000 }],
        }) as T
      case 'variables':
        return reply({
          variables: [{ name: 'i', value: String(i), variablesReference: 0 }],
        }) as T
      case 'next':
        line += 1
        i += 1
        events.push({ event: 'stopped', body: { reason: 'step', threadId: 7 } })
        return reply({}) as T
      default:
        return reply({}) as T
    }
  }
  return { calls, invoke, isAttached: () => attached }
}

function setValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

async function renderPanel(
  host: ReturnType<typeof fakeHost>,
  initialForm = {},
  session?: string,
) {
  const opened: Array<{ path: string; line: number }> = []
  const sessions: Array<string | undefined> = []
  const controller = createDebugController({
    workspaceId: 'ws-dbg',
    csrfToken: () => 'csrf',
    offers: async () => true,
    invoke: host.invoke,
    session,
  })
  const view = await render(
    <DebugPanel
      controller={controller}
      workspaceRoot={async () => ROOT}
      initialForm={initialForm}
      onSessionChange={(next) => sessions.push(next)}
      onOpenFrame={(location) => opened.push(location)}
    />,
  )
  const root = view.container.querySelector<HTMLElement>('[data-debug-state]')!
  const press = async (action: string) => {
    const button = view.container.querySelector<HTMLButtonElement>(
      `[data-debug-action="${action}"]`,
    )!
    await act(async () => button.click())
    await settle(8)
  }
  const field = <T extends HTMLInputElement | HTMLTextAreaElement>(
    name: string,
  ) => view.container.querySelector<T>(`[data-debug-field="${name}"]`)!
  return { ...view, root, press, field, opened, sessions, controller }
}

const debugCalls = (calls: Call[]) =>
  calls.filter((c) => c.path.includes('/debug'))

describe('Debug panel (theorem.code.debug)', () => {
  test('Start with an empty adapter profile is refused on screen and reaches no host', async () => {
    const host = fakeHost()
    // Nothing may be sent once Start is refused.
    const panel = await renderPanel(host, { program: 'dbg/loop' })
    const before = host.calls.length
    await panel.press('start')
    const notice = panel.container.querySelector('[role="alert"]')
    expect(notice?.getAttribute('data-debug-notice')).toBe('adapter_required')
    expect(notice?.textContent).toContain('Set the debug adapter profile')
    expect(host.calls.length).toBe(before)
    expect(host.isAttached()).toBe(false)
  })

  test('Start attaches, launches at the breakpoint and shows the stopped frame and its variables', async () => {
    const host = fakeHost()
    const panel = await renderPanel(host)
    await act(async () => {
      setValue(panel.field('adapter'), 'lldb-dap')
      setValue(panel.field('program'), 'dbg/loop')
      setValue(panel.field<HTMLTextAreaElement>('breakpoints'), 'dbg/main.c:4')
    })
    await panel.press('start')
    await waitFor(
      () => panel.root.getAttribute('data-debug-state') === 'stopped',
    )
    expect(panel.root.getAttribute('data-debug-stopped-reason')).toBe(
      'breakpoint',
    )
    expect(panel.root.getAttribute('data-debug-cwd')).toBe(ROOT)

    const attach = host.calls.find((c) => c.path.endsWith('/debug-adapter'))
    // The panel names the store's profile; the store, not the page, supplies the executable.
    expect(attach?.body).toEqual({ adapter: 'lldb-dap' })
    const start = host.calls.find((c) => c.path.endsWith('/debug.start'))
    expect(start?.body.configuration).toEqual({
      adapter: 'lldb-dap',
      request: 'launch',
      program: `${ROOT}/dbg/loop`,
      args: [],
      stopOnEntry: false,
      cwd: ROOT,
      source: { path: `${ROOT}/dbg/main.c` },
      breakpoints: [{ line: 4 }],
    })
    // The host's session id is handed out to be kept with the panel.
    expect(panel.sessions).toEqual(['s1'])
    expect(panel.controller.session()).toBe('s1')

    const frame = await waitFor(() =>
      panel.container.querySelector('[data-debug-frame="main"]'),
    )
    expect(frame.getAttribute('data-debug-line')).toBe('4')
    const variable = await waitFor(() =>
      panel.container.querySelector('[data-debug-variable="i"]'),
    )
    expect(variable.getAttribute('data-debug-value')).toBe('0')
    expect(panel.container.querySelector('[role="alert"]')).toBeNull()

    // A frame inside the workspace opens its file at the line; one outside it does not.
    await act(async () => (frame as HTMLButtonElement).click())
    await act(async () =>
      panel.container
        .querySelector<HTMLButtonElement>('[data-debug-frame="start"]')!
        .click(),
    )
    await settle(4)
    expect(panel.opened).toEqual([{ path: 'dbg/main.c', line: 4 }])
  })

  test('Step over sends `next` for the stopped thread and re-reads the stack and variables', async () => {
    const host = fakeHost()
    const panel = await renderPanel(host, {
      adapter: 'lldb-dap',
      program: 'dbg/loop',
      breakpoints: 'dbg/main.c:4',
    })
    await panel.press('start')
    await waitFor(() =>
      panel.container.querySelector('[data-debug-variable="i"]'),
    )
    const before = host.calls.length
    await panel.press('next')
    const sent = host.calls.slice(before).map((c) => c.body.command)
    expect(sent[0]).toBe('next')
    expect(host.calls[before]!.body.arguments).toEqual({ threadId: 7 })
    expect(sent).toContain('threads')
    expect(sent).toContain('stackTrace')
    expect(sent).toContain('variables')
    await waitFor(
      () => panel.root.getAttribute('data-debug-stopped-reason') === 'step',
    )
    expect(
      panel.container
        .querySelector('[data-debug-frame="main"]')
        ?.getAttribute('data-debug-line'),
    ).toBe('5')
    expect(
      panel.container
        .querySelector('[data-debug-variable="i"]')
        ?.getAttribute('data-debug-value'),
    ).toBe('1')
  })

  test('A refused debug.request is shown, not dropped', async () => {
    const host = fakeHost({
      refuse: {
        next: {
          status: 409,
          code: 'debug_not_stopped',
          message: 'The thread is not stopped.',
        },
      },
    })
    const panel = await renderPanel(host, {
      adapter: 'lldb-dap',
      program: 'dbg/loop',
      breakpoints: 'dbg/main.c:4',
    })
    await panel.press('start')
    await waitFor(
      () => panel.root.getAttribute('data-debug-state') === 'stopped',
    )
    await panel.press('next')
    const notice = await waitFor(() =>
      panel.container.querySelector('[role="alert"]'),
    )
    expect(notice.getAttribute('data-debug-notice')).toBe('debug_not_stopped')
    expect(notice.textContent).toContain('The thread is not stopped.')
  })

  test('A refused adapter attach is shown and nothing is launched', async () => {
    const host = fakeHost()
    const controller = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => true,
      invoke: async (path, body) => {
        if (path.endsWith('/debug-adapter')) {
          throw Object.assign(
            new Error(
              'No debug adapter profile with this id is configured for the tenant execution host',
            ),
            {
              statusCode: 403,
              body: {
                code: 'environment_debug_adapter_not_configured',
                message:
                  'No debug adapter profile with this id is configured for the tenant execution host',
              },
            },
          )
        }
        return host.invoke(path, body)
      },
    })
    const view = await render(
      <DebugPanel
        controller={controller}
        workspaceRoot={async () => ROOT}
        initialForm={{ adapter: 'lldb-dap', program: 'dbg/loop' }}
        onOpenFrame={() => {}}
      />,
    )
    await act(async () =>
      view.container
        .querySelector<HTMLButtonElement>('[data-debug-action="start"]')!
        .click(),
    )
    const notice = await waitFor(() =>
      view.container.querySelector('[role="alert"]'),
    )
    expect(notice.getAttribute('data-debug-notice')).toBe('forbidden')
    expect(notice.textContent).toContain('No debug adapter profile')
    expect(host.calls.some((c) => c.path.endsWith('/debug.start'))).toBe(false)
  })

  test('A remounted panel re-reads the session the host holds instead of assuming none', async () => {
    const host = fakeHost()
    const first = await renderPanel(host, {
      adapter: 'lldb-dap',
      program: 'dbg/loop',
      breakpoints: 'dbg/main.c:4',
    })
    await first.press('start')
    await waitFor(() =>
      first.container.querySelector('[data-debug-variable="i"]'),
    )
    cleanup()
    const before = host.calls.length
    // A new panel instance (the module moved to another region) starts from the
    // session id the first one kept: no Start, only reads, each naming that session.
    expect(first.sessions).toEqual(['s1'])
    const second = await renderPanel(host, {}, first.sessions[0])
    await waitFor(
      () => second.root.getAttribute('data-debug-state') === 'stopped',
    )
    expect(second.root.getAttribute('data-debug-stopped-reason')).toBe(
      'breakpoint',
    )
    expect(
      second.container
        .querySelector('[data-debug-frame="main"]')
        ?.getAttribute('data-debug-line'),
    ).toBe('4')
    await waitFor(() =>
      second.container.querySelector('[data-debug-variable="i"]'),
    )
    const after = debugCalls(host.calls.slice(before))
    expect(after.every((c) => c.path.endsWith('/debug.request'))).toBe(true)
    expect(after.map((c) => c.body.command)).toEqual([
      'threads',
      'stackTrace',
      'scopes',
      'variables',
    ])
    expect(after.every((c) => c.body.session === 's1')).toBe(true)
  })

  test('A panel with no kept session reads nothing from the host and stays idle', async () => {
    const host = fakeHost()
    const panel = await renderPanel(host)
    await settle(4)
    expect(debugCalls(host.calls)).toEqual([])
    expect(panel.root.getAttribute('data-debug-state')).toBe('idle')
    expect(panel.container.querySelector('[role="alert"]')).toBeNull()
  })

  test('With no adapter on the host, the panel says so without an error', async () => {
    const controller = createDebugController({
      workspaceId: 'ws-dbg',
      csrfToken: () => 'csrf',
      offers: async () => false,
      invoke: async () => {
        throw new Error('no host call is expected')
      },
      session: 'debug:lldb-dap',
    })
    const view = await render(
      <DebugPanel
        controller={controller}
        workspaceRoot={async () => undefined}
        onOpenFrame={() => {}}
      />,
    )
    const root = view.container.querySelector('[data-debug-state]')!
    await waitFor(() => root.getAttribute('data-debug-state') === 'unavailable')
    expect(view.container.querySelector('[role="alert"]')).toBeNull()
    expect(root.getAttribute('data-debug-cwd')).toBe('')
  })
})

describe('sessionFromEvents', () => {
  test('folds the DAP event list into the latest state and keeps the last stop reason', () => {
    expect(sessionFromEvents([])).toBeUndefined()
    expect(
      sessionFromEvents([
        { event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } },
        { event: 'continued', body: { threadId: 1 } },
        { event: 'exited', body: { exitCode: 0 } },
        { event: 'terminated' },
      ]),
    ).toEqual({
      state: 'terminated',
      stoppedReason: 'breakpoint',
      threadId: 1,
      exitCode: 0,
    })
  })
})

describe('openFrameInEditor', () => {
  test('emits opened and, with no route connected, asks the Editor to reveal the line', () => {
    const reveal = spyOn(
      useFollow.getState(),
      'requestReveal',
    ).mockResolvedValue(undefined)
    const emitted: Array<[string, unknown]> = []
    openFrameInEditor({
      workspaceId: 'ws-dbg',
      projectId: 'p1',
      path: 'dbg/main.c',
      line: 4,
      emit: (name, payload) => emitted.push([name, payload]),
      routed: false,
    })
    expect(emitted[0]?.[0]).toBe('opened')
    expect(reveal).toHaveBeenCalledWith({
      kind: 'file',
      workspaceId: 'ws-dbg',
      projectId: 'p1',
      path: 'dbg/main.c',
      startLine: 4,
      endLine: 4,
    })
    reveal.mockRestore()
  })
})
