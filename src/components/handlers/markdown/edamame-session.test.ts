// SOURCING: connectEdamame over a fake runtime whose terminal host answers as
// the real one does (an open names a session, a list says which are held, an
// exit is an event), with the panel continuity the runtime keeps.
//
// What these hold: one edamame per file, found again by a remount, a second
// view or another heading; a session is never ended by a view going away, and
// is forgotten when its terminal says it exited.
import { afterEach, describe, expect, test } from 'bun:test'
import { act, createElement } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render } from '../../../../test/workspace'
import {
  connectEdamame,
  sessionKey,
  useEdamameSession,
} from './edamame-session'
import type {
  EdamameLaunch,
  EdamameState,
  SessionRuntime,
} from './edamame-session'
import { launchArgv } from './edamame'

type Listener = (event: unknown) => void

function fakeRuntime() {
  const continuity = new Map<
    string,
    { terminalSessionId?: string; terminalBackend?: 'native' | 'herdr' }
  >()
  const listeners = new Set<Listener>()
  const held = new Set<string>()
  const calls = {
    open: [] as Array<Record<string, unknown>>,
    kill: 0,
    close: 0,
  }
  let opened = 0
  let failure: Error | undefined
  const host = {
    canList: async () => true,
    list: async () => ({ sessions: [...held].map((session) => ({ session })) }),
    open: async (body: Record<string, unknown>) => {
      calls.open.push(body)
      await Promise.resolve()
      if (failure) throw failure
      opened += 1
      const session = `pty-${opened}`
      held.add(session)
      return { session, backend: 'native' }
    },
    kill: async () => {
      calls.kill += 1
    },
    close: async () => {
      calls.close += 1
    },
    onEvent: (listener: Listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  const runtime = {
    workspaceId: 'ws-1',
    terminalHost: host,
    getPanelContinuity: (key: string) => continuity.get(key),
    setPanelContinuity: (key: string, patch: object) =>
      continuity.set(key, { ...continuity.get(key), ...patch }),
    clearPanelContinuity: (key: string) => continuity.delete(key),
  } as unknown as SessionRuntime
  return {
    runtime,
    calls,
    continuity,
    exit: (session: string, code: number | null) => {
      held.delete(session)
      for (const listener of listeners)
        listener({
          kind: 'terminal.exited',
          data: { session, exit_code: code, reason: 'exited' },
        })
    },
    fail: (error: Error) => {
      failure = error
    },
  }
}

const LAUNCH: EdamameLaunch = {
  path: '/Users/me/Notes/Plan.md',
  sha256: 'a'.repeat(64),
  name: 'edamame Plan.md',
}

/** Connect, and collect what is heard until `done` says so. */
function watch(
  rig: ReturnType<typeof fakeRuntime>,
  launch = LAUNCH,
): { states: EdamameState[]; stop: () => void; last: () => EdamameState } {
  const states: EdamameState[] = []
  const stop = connectEdamame(rig.runtime, launch, (state) =>
    states.push(state),
  )
  return { states, stop, last: () => states.at(-1)! }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

describe('one edamame per file', () => {
  test('opening starts the launch for that file, and the session is kept', async () => {
    const rig = fakeRuntime()
    const view = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(1)
    expect(rig.calls.open[0]).toMatchObject({
      argv: launchArgv(LAUNCH),
      name: 'edamame Plan.md',
      cols: 100,
      rows: 32,
    })
    expect(view.states.map((state) => state.status)).toEqual([
      'opening',
      'running',
    ])
    expect(view.last()).toEqual({
      status: 'running',
      session: 'pty-1',
      backend: 'native',
    })
    expect(rig.continuity.get(sessionKey(rig.runtime, LAUNCH.path))).toEqual({
      terminalSessionId: 'pty-1',
      terminalBackend: 'native',
    })
  })

  test('a view going away ends nothing, and a remount finds the session', async () => {
    const rig = fakeRuntime()
    watch(rig).stop()
    await settle()
    const again = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(1)
    expect(rig.calls.kill + rig.calls.close).toBe(0)
    expect(again.last()).toEqual({
      status: 'running',
      session: 'pty-1',
      backend: 'native',
    })
  })

  test('two views at once share the one open', async () => {
    const rig = fakeRuntime()
    const first = watch(rig)
    const second = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(1)
    expect(first.last()).toEqual(second.last())
  })

  test('another heading of the same file reaches the session that is there', async () => {
    const rig = fakeRuntime()
    watch(rig)
    await settle()
    const view = watch(rig, { ...LAUNCH, anchor: 'details' })
    await settle()
    expect(rig.calls.open).toHaveLength(1)
    expect(view.last()).toMatchObject({ status: 'running', session: 'pty-1' })
  })

  test('another file has its own session', async () => {
    const rig = fakeRuntime()
    watch(rig)
    watch(rig, { ...LAUNCH, path: '/Users/me/Notes/Other.md' })
    await settle()
    expect(rig.calls.open).toHaveLength(2)
  })

  test('a record of a session the host no longer holds is replaced', async () => {
    const rig = fakeRuntime()
    rig.runtime.setPanelContinuity(sessionKey(rig.runtime, LAUNCH.path), {
      terminalSessionId: 'pty-gone',
    })
    const view = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(1)
    expect(view.last()).toMatchObject({ status: 'running', session: 'pty-1' })
  })
})

describe('when edamame ends', () => {
  test('an exit is said, by its code, and the session is forgotten', async () => {
    const rig = fakeRuntime()
    const view = watch(rig)
    await settle()
    rig.exit('pty-1', 72)
    expect(view.last()).toEqual({
      status: 'ended',
      ending: { kind: 'not-installed' },
    })
    expect(rig.continuity.size).toBe(0)
    const again = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(2)
    expect(again.last()).toMatchObject({ status: 'running', session: 'pty-2' })
  })

  test('an exit before the open is answered is still heard', async () => {
    const rig = fakeRuntime()
    const open = rig.runtime.terminalHost.open.bind(rig.runtime.terminalHost)
    rig.runtime.terminalHost.open = async (body, key) => {
      const reply = await open(body, key)
      rig.exit(reply.session, 71)
      return reply
    }
    const view = watch(rig)
    await settle()
    expect(view.last()).toEqual({
      status: 'ended',
      ending: { kind: 'not-here' },
    })
  })

  test('a quit by the person is a close, and says so', async () => {
    const rig = fakeRuntime()
    const view = watch(rig)
    await settle()
    rig.exit('pty-1', 0)
    expect(view.last()).toEqual({
      status: 'ended',
      ending: { kind: 'exited', code: 0 },
    })
  })

  test('a host that refuses the open is a failure with its words', async () => {
    const rig = fakeRuntime()
    rig.fail(new Error('Terminal operation outcome uncertain'))
    const view = watch(rig)
    await settle()
    expect(view.last()).toEqual({
      status: 'failed',
      reason: 'Terminal operation outcome uncertain',
    })
  })
})

describe('which session is believed, and who is told', () => {
  const record = (rig: ReturnType<typeof fakeRuntime>) =>
    rig.runtime.setPanelContinuity(sessionKey(rig.runtime, LAUNCH.path), {
      terminalSessionId: 'pty-recorded',
      terminalBackend: 'herdr',
    })

  test('a host that cannot say what it holds is believed: the recorded session is used, nothing is opened', async () => {
    const rig = fakeRuntime()
    rig.runtime.terminalHost.canList = async () => false
    record(rig)
    const view = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(0)
    expect(view.last()).toEqual({
      status: 'running',
      session: 'pty-recorded',
      backend: 'herdr',
    })
  })

  test('a host whose list fails is believed the same way', async () => {
    const rig = fakeRuntime()
    rig.runtime.terminalHost.list = async () => {
      throw new Error('list is down')
    }
    record(rig)
    const view = watch(rig)
    await settle()
    expect(rig.calls.open).toHaveLength(0)
    expect(view.last()).toMatchObject({
      status: 'running',
      session: 'pty-recorded',
    })
  })

  test("another file's exit does not end this view, and leaves its record", async () => {
    const rig = fakeRuntime()
    const other = { ...LAUNCH, path: '/Users/me/Notes/Other.md' }
    const mine = watch(rig)
    watch(rig, other)
    await settle()
    rig.exit('pty-2', 1)
    expect(mine.last()).toMatchObject({ status: 'running', session: 'pty-1' })
    expect(rig.continuity.has(sessionKey(rig.runtime, LAUNCH.path))).toBe(true)
    expect(rig.continuity.has(sessionKey(rig.runtime, other.path))).toBe(false)
  })

  test("an exit that arrives before the open is answered, for another session, is not this view's", async () => {
    const rig = fakeRuntime()
    const open = rig.runtime.terminalHost.open.bind(rig.runtime.terminalHost)
    rig.runtime.terminalHost.open = async (body, key) => {
      rig.exit('pty-elsewhere', 1)
      return open(body, key)
    }
    const view = watch(rig)
    await settle()
    expect(view.states.map((state) => state.status)).toEqual([
      'opening',
      'running',
    ])
  })

  test('a view that stopped hears nothing, whether the open succeeds or fails', async () => {
    const rig = fakeRuntime()
    const view = watch(rig)
    view.stop()
    await settle()
    expect(view.states.map((state) => state.status)).toEqual(['opening'])
    const failing = fakeRuntime()
    failing.fail(new Error('refused'))
    const other = watch(failing, { ...LAUNCH, path: '/Users/me/Notes/B.md' })
    other.stop()
    await settle()
    expect(other.states.map((state) => state.status)).toEqual(['opening'])
  })
})

describe('the state a mounted view reads', () => {
  afterEach(cleanup)

  function Probe({
    rig,
    attempt,
    read,
  }: {
    rig: ReturnType<typeof fakeRuntime>
    attempt: number
    read: (state: EdamameState) => void
  }) {
    read(useEdamameSession(rig.runtime, LAUNCH, attempt))
    return null
  }

  test('it is opening until the session answers, then running, and opening again for a new attempt', async () => {
    const rig = fakeRuntime()
    const seen: string[] = []
    const view = await render(
      createElement(Probe, {
        rig,
        attempt: 0,
        read: (state) => seen.push(state.status),
      }),
    )
    await settle()
    expect(seen[0]).toBe('opening')
    expect(seen.at(-1)).toBe('running')
    const before = seen.length
    await act(async () => {
      view.root.render(
        createElement(
          QueryClientProvider,
          { client: view.queryClient },
          createElement(Probe, {
            rig,
            attempt: 1,
            read: (state) => seen.push(state.status),
          }),
        ),
      )
      await Bun.sleep(0)
    })
    // The first read for attempt 1 is not the running state of attempt 0.
    expect(seen[before]).toBe('opening')
    await act(async () => {
      await settle()
    })
    expect(seen.at(-1)).toBe('running')
  })
})
