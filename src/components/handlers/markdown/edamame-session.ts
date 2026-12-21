// SOURCING: the workspace runtime's terminal host (`open`, `list`, `onEvent`: the host's live `terminal.exited`)
// and its panel continuity (the one record that survives a panel unmounting), over ./edamame's launch and
// endings. The host's own rules: a terminal outlives the view that attached to it, and says when its
// program ended.
//
// One edamame per file on a runtime. A second view of the file, a remount, or another heading of the same
// file reaches the session that is there instead of starting another, and nothing here ends a session:
// edamame saves only on Ctrl-S, so closing a view must not lose its buffer. A session is forgotten when
// its terminal says it exited.
import { useEffect, useState } from 'react'
import type { WorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import { endingOf, launchArgv } from './edamame'
import type { Ending } from './edamame'

/** What the person is looking at while edamame runs, or does not. */
export type EdamameState =
  | { readonly status: 'opening' }
  | {
      readonly status: 'running'
      readonly session: string
      readonly backend: 'native' | 'herdr'
    }
  | { readonly status: 'ended'; readonly ending: Ending }
  | { readonly status: 'failed'; readonly reason: string }

/** The part of a runtime a session needs. */
export type SessionRuntime = Pick<
  WorkspaceRuntime,
  | 'workspaceId'
  | 'terminalHost'
  | 'getPanelContinuity'
  | 'setPanelContinuity'
  | 'clearPanelContinuity'
>

/** What starting edamame on a file takes. */
export interface EdamameLaunch {
  /** Absolute path on this machine. */
  readonly path: string
  readonly sha256: string
  readonly anchor?: string
  /** The terminal's name. */
  readonly name: string
}

/** The one record a file's session is kept under, for the terminal panel and for this module. */
export const sessionKey = (runtime: SessionRuntime, path: string): string =>
  `edamame:${runtime.workspaceId}:${path}`

const COLS = 100
const ROWS = 32

/** Opens that have been asked for and not answered, by key: a second asker joins the first. */
const opening = new Map<
  string,
  Promise<{ session: string; backend: 'native' | 'herdr' }>
>()

/** Whether the host still holds a session; when it cannot say, the record is believed. */
async function holds(
  host: SessionRuntime['terminalHost'],
  session: string,
): Promise<boolean> {
  try {
    if (!(await host.canList())) return true
    return (await host.list()).sessions.some((row) => row.session === session)
  } catch {
    return true
  }
}

async function open(
  runtime: SessionRuntime,
  key: string,
  launch: EdamameLaunch,
): Promise<{ session: string; backend: 'native' | 'herdr' }> {
  const held = runtime.getPanelContinuity(key)
  if (held?.terminalSessionId !== undefined) {
    if (await holds(runtime.terminalHost, held.terminalSessionId))
      return {
        session: held.terminalSessionId,
        backend: held.terminalBackend === 'herdr' ? 'herdr' : 'native',
      }
    runtime.clearPanelContinuity(key)
  }
  const operation = `${key}:${crypto.randomUUID()}`
  const reply = await runtime.terminalHost.open(
    {
      cols: COLS,
      rows: ROWS,
      argv: launchArgv(launch),
      name: launch.name,
      operation_id: operation,
    },
    operation,
  )
  if (!reply.session) throw new Error('The terminal did not return a session.')
  const backend = reply.backend === 'herdr' ? 'herdr' : 'native'
  runtime.setPanelContinuity(key, {
    terminalSessionId: reply.session,
    terminalBackend: backend,
  })
  return { session: reply.session, backend }
}

/**
 * The session for a file: the one that is there, else a new one. `onState` hears each step, and the
 * returned function stops hearing; it ends nothing.
 */
export function connectEdamame(
  runtime: SessionRuntime,
  launch: EdamameLaunch,
  onState: (state: EdamameState) => void,
): () => void {
  const key = sessionKey(runtime, launch.path)
  let stopped = false
  let current: string | undefined
  // A program that ends at once (not installed, not here) can end before the open is answered.
  const ended = new Map<string, number | null | undefined>()
  const end = (session: string, code: number | null | undefined) => {
    if (runtime.getPanelContinuity(key)?.terminalSessionId === session)
      runtime.clearPanelContinuity(key)
    if (!stopped && session === current)
      onState({ status: 'ended', ending: endingOf(code) })
  }
  const unlisten = runtime.terminalHost.onEvent((event) => {
    if (event.kind !== 'terminal.exited') return
    ended.set(event.data.session, event.data.exit_code)
    end(event.data.session, event.data.exit_code)
  })
  onState({ status: 'opening' })
  let asked = opening.get(key)
  if (asked === undefined) {
    asked = open(runtime, key, launch)
    opening.set(key, asked)
    const forget = () => {
      if (opening.get(key) === asked) opening.delete(key)
    }
    asked.then(forget, forget)
  }
  asked.then(
    ({ session, backend }) => {
      if (stopped) return
      current = session
      if (ended.has(session)) {
        end(session, ended.get(session))
        return
      }
      onState({ status: 'running', session, backend })
    },
    (error: unknown) => {
      if (stopped) return
      onState({
        status: 'failed',
        reason:
          error instanceof Error
            ? error.message
            : 'edamame could not be started in the terminal.',
      })
    },
  )
  return () => {
    stopped = true
    unlisten()
  }
}

/**
 * The state of a file's session while a view is mounted. `attempt` starts it again (Reopen, Retry); a
 * new `launch` for the same file and runtime does not.
 */
export function useEdamameSession(
  runtime: SessionRuntime,
  launch: EdamameLaunch,
  attempt: number,
): EdamameState {
  const key = sessionKey(runtime, launch.path)
  const [held, setHeld] = useState<{ key: string; state: EdamameState }>()
  useEffect(() => {
    return connectEdamame(runtime, launch, (state) =>
      setHeld({ key: `${key}:${String(attempt)}`, state }),
    )
    // The launch is read once per start: a file that changes under a running session is the host's check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime, key, attempt])
  return held?.key === `${key}:${String(attempt)}`
    ? held.state
    : { status: 'opening' }
}
