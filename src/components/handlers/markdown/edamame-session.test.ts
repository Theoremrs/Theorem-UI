// SOURCING: connectEdamame over a fake runtime whose terminal host answers as
// the real one does (an open names a session, a list says which are held, an
// exit is an event), with the panel continuity the runtime keeps.
//
// What these hold: one edamame per file, found again by a remount, a second
// view or another heading; a session is never ended by a view going away, and
// is forgotten when its terminal says it exited.
import { describe, expect, test } from 'bun:test'
import { connectEdamame, sessionKey } from './edamame-session'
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
  const calls = { open: [] as Array<Record<string, unknown>>, kill: 0, close: 0 }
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
  const stop = connectEdamame(rig.runtime, launch, (state) => states.push(state))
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
    expect(view.last()).toEqual({ status: 'ended', ending: { kind: 'not-here' } })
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
