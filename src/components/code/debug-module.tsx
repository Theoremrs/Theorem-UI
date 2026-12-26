// SOURCING: none — a /code panel over the existing DAP owner: createDebugController
// (src/lib/workbench/debug/debug.ts) carries every request to theorem-ide-host's
// `debug-adapter`, `debug.start` and `debug.request`; the host owns the session and
// its DAP event list. Workspace root comes from the host's `workspace.describe`
// through the shared WorkspaceRuntime's environment client, CSRF from the session
// bootstrap as the terminal host does, frame reveal from the Diagnostics route
// (emit 'opened' + useFollow.requestReveal). Controls are the app's Button, Input
// and Textarea; no DAP client library applies because the host speaks DAP.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFollow } from '@/components/ide/follow'
import {
  Empty,
  WorkspaceUnavailable,
  fileItem,
  isSafeWorkspacePath,
  useCodeWorkspace,
} from '@/components/pages/code-modules'
import { useHasEventRoute } from '@/components/pages/page-runtime'
import { useReportPanelTab } from '@/components/pages/panel-chrome'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ModuleViewProps } from '@/lib/modules/registry'
import { bootstrap } from '@/lib/theorem/client'
import { FolderTrustNotice } from '@/components/workbench/folder-trust-notice'
import { createDebugController } from '@/lib/workbench/debug/debug'
import type {
  DebugController,
  DebugStackFrame,
  DebugVariable,
} from '@/lib/workbench/debug/debug'
import type { Completion } from '@/lib/workbench/environment/result'
import { cn } from '@/lib/utils'

/** What the panel is configured to launch. Kept per panel instance in the runtime's panel continuity. */
export interface DebugForm {
  /** The debug adapter profile id the store's host binding configures, e.g. `lldb-dap`. */
  adapter: string
  program: string
  stopOnEntry: boolean
  /** `path:line` entries, one per line or comma separated. */
  breakpoints: string
}

export type DebugState =
  | 'idle'
  | 'unavailable'
  | 'starting'
  | 'running'
  | 'stopped'
  | 'exited'
  | 'terminated'

/** The session as the host's DAP event list describes it. */
export interface DebugSession {
  state: DebugState
  /** The latest `stopped` event's reason, kept after the program continues. */
  stoppedReason?: string
  threadId?: number
  exitCode?: number
}

export interface DebugNotice {
  code: string
  reason: string
}

interface DebugThread {
  id: number
  name: string
}

interface DebugScope {
  name: string
  variablesReference: number
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

/** The host answers `debug.request` with `{ body, events }`; an older shape put the body at the top. */
const bodyOf = (value: unknown): Record<string, unknown> => {
  const outer = record(value)
  return outer.body && typeof outer.body === 'object'
    ? record(outer.body)
    : outer
}

/**
 * Folds the host's DAP event list (`events`, every event the adapter sent, in order) into the
 * session state. Undefined when the answer carries no events.
 */
export function sessionFromEvents(events: unknown): DebugSession | undefined {
  if (!Array.isArray(events) || events.length === 0) return undefined
  let session: DebugSession = { state: 'starting' }
  for (const raw of events) {
    const event = record(raw)
    const body = record(event.body)
    switch (event.event) {
      case 'process':
      case 'initialized':
        if (session.state === 'starting')
          session = { ...session, state: 'running' }
        break
      case 'stopped':
        session = {
          ...session,
          state: 'stopped',
          stoppedReason:
            typeof body.reason === 'string' ? body.reason : 'unknown',
          threadId:
            typeof body.threadId === 'number'
              ? body.threadId
              : session.threadId,
        }
        break
      case 'continued':
        session = { ...session, state: 'running' }
        break
      case 'exited':
        session = {
          ...session,
          state: 'exited',
          exitCode:
            typeof body.exitCode === 'number'
              ? body.exitCode
              : session.exitCode,
        }
        break
      case 'terminated':
        session = { ...session, state: 'terminated' }
        break
    }
  }
  return session
}

/** `src/main.c:12, lib/a.c:3` -> grouped lines per path; an entry that is not `path:line` is named. */
export function parseBreakpoints(
  text: string,
):
  | { ok: true; files: Array<{ path: string; lines: number[] }> }
  | { ok: false; entry: string } {
  const files = new Map<string, number[]>()
  for (const entry of text
    .split(/[\n,]/)
    .map((part) => part.trim())
    .filter(Boolean)) {
    const match = /^(.+):(\d+)$/.exec(entry)
    const path = match?.[1]?.trim()
    const line = Number(match?.[2] ?? 0)
    if (!path || line < 1) return { ok: false, entry }
    files.set(path, [...(files.get(path) ?? []), line])
  }
  return {
    ok: true,
    files: [...files].map(([path, lines]) => ({ path, lines })),
  }
}

/** A path the host's root holds, made workspace relative; undefined outside the root. */
export function workspacePathOf(
  path: string,
  root: string | undefined,
): string | undefined {
  if (!path.startsWith('/')) return isSafeWorkspacePath(path) ? path : undefined
  if (!root) return undefined
  const base = root.endsWith('/') ? root : `${root}/`
  if (!path.startsWith(base)) return undefined
  const relative = path.slice(base.length)
  return isSafeWorkspacePath(relative) ? relative : undefined
}

const absoluteIn = (root: string | undefined, path: string) =>
  root && !path.startsWith('/') ? `${root.replace(/\/$/, '')}/${path}` : path

function noticeOf(completion: Completion<unknown>): DebugNotice | undefined {
  if (completion.outcome === 'accepted') return undefined
  if (completion.outcome === 'refused') {
    return { code: completion.code, reason: completion.reason }
  }
  return { code: completion.outcome, reason: completion.reason }
}

const STATE_LABEL: Record<DebugState, string> = {
  idle: 'No session started from this panel',
  unavailable: 'No debug session on this workspace host',
  starting: 'Starting',
  running: 'Running',
  stopped: 'Stopped',
  exited: 'Exited',
  terminated: 'Terminated',
}

const DEFAULT_FORM: DebugForm = {
  adapter: '',
  program: '',
  stopOnEntry: false,
  breakpoints: '',
}

export interface DebugPanelProps {
  controller: DebugController
  /** The host's primary workspace root, launched as `cwd`; undefined when the host does not say. */
  workspaceRoot: () => Promise<string | undefined>
  /** Resolves once the host lists `operation` as usable (it refreshes capabilities after an attach). */
  awaitOffer?: (operation: string) => Promise<void>
  initialForm?: Partial<DebugForm>
  onFormChange?: (form: DebugForm) => void
  /** The host's session id changed (started, or ended); the module keeps it for a remount. */
  onSessionChange?: (session: string | undefined) => void
  /** Opens a frame's workspace file at its line in the Editor. */
  onOpenFrame: (location: { path: string; line: number }) => void
}

/**
 * The Debug panel. Nothing about the session is held here beyond what is on screen and the
 * host's session id: on mount and after every command it re-reads threads, the stack and
 * variables from the host, and the state comes from the host's DAP event list, so a remounted
 * panel finds a running session.
 */
export function DebugPanel({
  controller,
  workspaceRoot,
  awaitOffer,
  initialForm,
  onFormChange,
  onSessionChange,
  onOpenFrame,
}: DebugPanelProps) {
  const [form, setForm] = useState<DebugForm>({
    ...DEFAULT_FORM,
    ...initialForm,
  })
  const [root, setRoot] = useState<string | undefined>()
  const [session, setSession] = useState<DebugSession>({ state: 'idle' })
  const [threads, setThreads] = useState<DebugThread[]>([])
  const [threadId, setThreadId] = useState<number | undefined>()
  const [frames, setFrames] = useState<DebugStackFrame[]>([])
  const [frameId, setFrameId] = useState<number | undefined>()
  const [scopes, setScopes] = useState<DebugScope[]>([])
  const [scopeIndex, setScopeIndex] = useState(0)
  const [variables, setVariables] = useState<DebugVariable[]>([])
  const [notice, setNotice] = useState<DebugNotice | undefined>()
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const updateForm = (patch: Partial<DebugForm>) => {
    setForm((previous) => {
      const next = { ...previous, ...patch }
      onFormChange?.(next)
      return next
    })
  }

  /** Reads one scope's variables; a refusal is shown, never dropped. */
  const loadVariables = useCallback(
    async (scope: DebugScope | undefined, current: number) => {
      if (!scope) {
        setVariables([])
        return
      }
      const answer = await controller.variables(scope.variablesReference)
      if (current !== generation.current || !mounted.current) return
      if (answer.outcome !== 'accepted') {
        setNotice(noticeOf(answer))
        setVariables([])
        return
      }
      const list = bodyOf(answer.value).variables
      setVariables(Array.isArray(list) ? (list as DebugVariable[]) : [])
    },
    [controller],
  )

  const loadFrame = useCallback(
    async (frame: DebugStackFrame | undefined, current: number) => {
      setFrameId(frame?.id)
      setScopeIndex(0)
      if (!frame) {
        setScopes([])
        setVariables([])
        return
      }
      const answer = await controller.scopes(frame.id)
      if (current !== generation.current || !mounted.current) return
      if (answer.outcome !== 'accepted') {
        setNotice(noticeOf(answer))
        setScopes([])
        setVariables([])
        return
      }
      const list = bodyOf(answer.value).scopes
      const read = Array.isArray(list) ? (list as DebugScope[]) : []
      setScopes(read)
      await loadVariables(read[0], current)
    },
    [controller, loadVariables],
  )

  const loadThread = useCallback(
    async (id: number | undefined, current: number) => {
      setThreadId(id)
      if (id === undefined) {
        setFrames([])
        await loadFrame(undefined, current)
        return
      }
      const answer = await controller.stackTrace(id)
      if (current !== generation.current || !mounted.current) return
      if (answer.outcome !== 'accepted') {
        setNotice(noticeOf(answer))
        setFrames([])
        await loadFrame(undefined, current)
        return
      }
      const list = bodyOf(answer.value).stackFrames
      const read = Array.isArray(list) ? (list as DebugStackFrame[]) : []
      setFrames(read)
      await loadFrame(read[0], current)
    },
    [controller, loadFrame],
  )

  /**
   * Re-reads the host's session: its threads and event list, then the stack of the stopped
   * (or `prefer`red) thread and the top frame's variables.
   */
  const refresh = useCallback(
    async (prefer?: number) => {
      const current = ++generation.current
      const answer = await controller.threads()
      if (current !== generation.current || !mounted.current) return
      if (answer.outcome !== 'accepted') {
        if (
          answer.outcome === 'refused' &&
          answer.code === 'debug_unavailable'
        ) {
          setSession({ state: 'unavailable' })
        } else {
          setNotice(noticeOf(answer))
        }
        setThreads([])
        await loadThread(undefined, current)
        return
      }
      const read = sessionFromEvents(record(answer.value).events)
      const next = read ?? { state: 'running' as const }
      setSession(next)
      const list = bodyOf(answer.value).threads
      const readThreads = Array.isArray(list) ? (list as DebugThread[]) : []
      setThreads(readThreads)
      if (next.state !== 'stopped') {
        await loadThread(undefined, current)
        return
      }
      const chosen =
        [prefer, next.threadId].find(
          (id) =>
            id !== undefined && readThreads.some((thread) => thread.id === id),
        ) ?? readThreads[0]?.id
      await loadThread(chosen, current)
    },
    [controller, loadThread],
  )

  useEffect(() => {
    let active = true
    void workspaceRoot().then((value) => {
      if (active) setRoot(value)
    })
    // The first read starts after this render: the host owns the session, the panel shows it.
    queueMicrotask(() => {
      // Without a session id from a start there is nothing the host can be asked about.
      if (active && controller.session()) void refresh()
    })
    return () => {
      active = false
    }
  }, [controller, refresh, workspaceRoot])

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setNotice(undefined)
    try {
      await work()
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  const start = () =>
    run(async () => {
      const adapter = form.adapter.trim()
      if (!adapter) {
        setNotice({
          code: 'adapter_required',
          reason:
            'Set the debug adapter profile (for example lldb-dap) before starting.',
        })
        return
      }
      const program = form.program.trim()
      if (!program) {
        setNotice({
          code: 'program_required',
          reason: 'Set the program to debug before starting.',
        })
        return
      }
      const parsed = parseBreakpoints(form.breakpoints)
      if (!parsed.ok) {
        setNotice({
          code: 'breakpoint_invalid',
          reason: `"${parsed.entry}" is not a breakpoint; write path:line.`,
        })
        return
      }
      const cwd = root ?? (await workspaceRoot())
      if (cwd !== root) setRoot(cwd)
      const attached = await controller.attachAdapter(adapter)
      if (attached.outcome !== 'accepted') {
        setNotice(noticeOf(attached))
        return
      }
      await awaitOffer?.('debug.start')
      const [first, ...rest] = parsed.files
      setSession({ state: 'starting' })
      const started = await controller.start({
        // The host names its session after the adapter (debug:<adapter>) and refuses a start without one.
        adapter,
        request: 'launch',
        program: absoluteIn(cwd, program),
        args: [],
        stopOnEntry: form.stopOnEntry,
        ...(cwd ? { cwd } : {}),
        ...(first
          ? {
              source: { path: absoluteIn(cwd, first.path) },
              breakpoints: first.lines.map((line) => ({ line })),
            }
          : {}),
      })
      if (started.outcome !== 'accepted') {
        setNotice(noticeOf(started))
        setSession({ state: 'idle' })
        return
      }
      onSessionChange?.(controller.session())
      for (const file of rest) {
        const set = await controller.setBreakpoints(
          absoluteIn(cwd, file.path),
          file.lines.map((line) => ({ line })),
        )
        if (set.outcome !== 'accepted') setNotice(noticeOf(set))
      }
      await refresh()
    })

  const activeThread = threadId ?? session.threadId ?? threads[0]?.id

  const command = (
    send: (id: number) => Promise<Completion<Record<string, unknown>>>,
  ) =>
    run(async () => {
      if (activeThread === undefined) {
        setNotice({
          code: 'no_thread',
          reason: 'The host reports no thread to run this on.',
        })
        return
      }
      const answer = await send(activeThread)
      if (answer.outcome !== 'accepted') {
        setNotice(noticeOf(answer))
        return
      }
      await refresh(activeThread)
    })

  const stop = () =>
    run(async () => {
      const answer = await controller.terminate()
      if (answer.outcome !== 'accepted') {
        setNotice(noticeOf(answer))
        return
      }
      generation.current += 1
      onSessionChange?.(undefined)
      const read = sessionFromEvents(record(answer.value).events)
      setSession(
        read && (read.state === 'exited' || read.state === 'terminated')
          ? read
          : { ...read, state: 'terminated' },
      )
      setThreads([])
      setFrames([])
      setScopes([])
      setVariables([])
    })

  const selectFrame = (frame: DebugStackFrame) => {
    const current = ++generation.current
    void loadFrame(frame, current)
    const path = frame.source?.path
    const location = path ? workspacePathOf(path, root) : undefined
    if (location) onOpenFrame({ path: location, line: frame.line })
  }

  const selectThread = (id: number) => {
    const current = ++generation.current
    void loadThread(id, current)
  }

  const selectScope = (index: number) => {
    const current = ++generation.current
    setScopeIndex(index)
    void loadVariables(scopes[index], current)
  }

  const stopped = session.state === 'stopped'
  const live =
    stopped || session.state === 'running' || session.state === 'starting'

  return (
    <div
      data-debug-state={session.state}
      data-debug-stopped-reason={session.stoppedReason ?? ''}
      data-debug-busy={busy ? 'true' : 'false'}
      data-debug-cwd={root ?? ''}
      className="flex h-full min-h-0 flex-col overflow-auto bg-sheet text-xs tracking-normal text-ink"
    >
      <form
        className="grid shrink-0 gap-1.5 border-b border-separator p-2"
        onSubmit={(event) => {
          event.preventDefault()
          void start()
        }}
      >
        <label className="grid gap-0.5">
          <span className="text-ink-muted">Debug adapter</span>
          <Input
            data-debug-field="adapter"
            value={form.adapter}
            placeholder="lldb-dap"
            onChange={(event) => updateForm({ adapter: event.target.value })}
            className="h-6 text-xs md:text-xs"
          />
        </label>
        <label className="grid gap-0.5">
          <span className="text-ink-muted">Program</span>
          <Input
            data-debug-field="program"
            value={form.program}
            placeholder="target/debug/app"
            onChange={(event) => updateForm({ program: event.target.value })}
            className="h-6 text-xs md:text-xs"
          />
        </label>
        <label className="grid gap-0.5">
          <span className="text-ink-muted">Breakpoints (path:line)</span>
          <Textarea
            data-debug-field="breakpoints"
            value={form.breakpoints}
            placeholder="src/main.c:12"
            rows={2}
            onChange={(event) =>
              updateForm({ breakpoints: event.target.value })
            }
            className="min-h-10 text-xs md:text-xs"
          />
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              data-debug-field="stopOnEntry"
              checked={form.stopOnEntry}
              onChange={(event) =>
                updateForm({ stopOnEntry: event.target.checked })
              }
            />
            <span>Stop on entry</span>
          </label>
          <span className="text-ink-muted">cwd: {root ?? 'host default'}</span>
          <Button
            type="submit"
            variant="outline"
            size="xs"
            data-debug-action="start"
            disabled={busy}
            className="ms-auto"
          >
            Start
          </Button>
        </div>
      </form>

      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-separator px-2 py-1">
        <span role="status" data-debug-status="" className="me-auto">
          {STATE_LABEL[session.state]}
          {session.stoppedReason
            ? stopped
              ? ` (${session.stoppedReason})`
              : `, last stop: ${session.stoppedReason}`
            : ''}
          {session.exitCode !== undefined
            ? `, exit code ${session.exitCode}`
            : ''}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="refresh"
          disabled={busy}
          onClick={() => void run(() => refresh(threadId))}
        >
          Refresh
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="continue"
          disabled={busy || !stopped}
          onClick={() => void command(controller.continueThread)}
        >
          Continue
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="pause"
          disabled={busy || session.state !== 'running'}
          onClick={() => void command(controller.pauseThread)}
        >
          Pause
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="next"
          disabled={busy || !stopped}
          onClick={() => void command(controller.stepOver)}
        >
          Step over
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="stepIn"
          disabled={busy || !stopped}
          onClick={() => void command(controller.stepIn)}
        >
          Step in
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="stepOut"
          disabled={busy || !stopped}
          onClick={() => void command(controller.stepOut)}
        >
          Step out
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-debug-action="stop"
          disabled={busy || !live}
          onClick={() => void stop()}
        >
          Stop
        </Button>
      </div>

      {notice && (
        <div
          role="alert"
          data-debug-notice={notice.code}
          className="flex shrink-0 items-start gap-2 border-b border-separator bg-error-container px-2 py-1 text-error-ink"
        >
          <span className="min-w-0 flex-1">
            {notice.reason}
            <span className="ms-1 opacity-70">({notice.code})</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(undefined)}
            className="shrink-0 underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {threads.length > 0 && (
        <section
          aria-label="Threads"
          className="shrink-0 border-b border-separator px-2 py-1"
        >
          <h3 className="pb-0.5 text-ink-muted">Threads</h3>
          <ul className="grid gap-0.5">
            {threads.map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  data-debug-thread={thread.id}
                  aria-current={thread.id === activeThread ? 'true' : undefined}
                  onClick={() => selectThread(thread.id)}
                  className={cn(
                    'w-full truncate rounded px-1 text-start',
                    thread.id === activeThread && 'bg-raised',
                  )}
                >
                  {thread.name || `Thread ${thread.id}`}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {frames.length > 0 && (
        <section
          aria-label="Call stack"
          className="shrink-0 border-b border-separator px-2 py-1"
        >
          <h3 className="pb-0.5 text-ink-muted">Call stack</h3>
          <ul className="grid gap-0.5">
            {frames.map((frame) => {
              const path = frame.source?.path ?? ''
              return (
                <li key={frame.id}>
                  <button
                    type="button"
                    data-debug-frame={frame.name}
                    data-debug-line={frame.line}
                    data-debug-source={path}
                    aria-current={frame.id === frameId ? 'true' : undefined}
                    onClick={() => selectFrame(frame)}
                    className={cn(
                      'flex w-full gap-2 rounded px-1 text-start',
                      frame.id === frameId && 'bg-raised',
                    )}
                  >
                    <span className="min-w-0 truncate">{frame.name}</span>
                    <span className="ms-auto shrink-0 text-ink-muted">
                      {(frame.source?.name ?? path.split('/').at(-1)) ||
                        'no source'}
                      :{frame.line}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {scopes.length > 0 && (
        <section aria-label="Variables" className="min-h-0 px-2 py-1">
          <div className="flex flex-wrap gap-1 pb-0.5">
            {scopes.map((scope, index) => (
              <button
                key={`${scope.name}-${scope.variablesReference}`}
                type="button"
                data-debug-scope={scope.name}
                aria-pressed={index === scopeIndex}
                onClick={() => selectScope(index)}
                className={cn(
                  'rounded px-1 text-ink-muted',
                  index === scopeIndex && 'bg-raised text-ink',
                )}
              >
                {scope.name}
              </button>
            ))}
          </div>
          <ul className="grid gap-0.5 font-mono">
            {variables.map((variable) => (
              <li
                key={variable.name}
                data-debug-variable={variable.name}
                data-debug-value={variable.value}
                className="flex gap-2"
              >
                <span className="shrink-0">{variable.name}</span>
                <span className="min-w-0 truncate text-ink-muted">
                  {variable.value}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** Opens a frame's file the way Diagnostics opens an entry: the route when one is connected, else a reveal. */
export function openFrameInEditor({
  workspaceId,
  projectId,
  path,
  line,
  emit,
  routed,
}: {
  workspaceId: string
  projectId: string | undefined
  path: string
  line: number
  emit: (name: string, payload: unknown) => void
  routed: boolean
}): void {
  if (!isSafeWorkspacePath(path)) return
  emit('opened', fileItem(workspaceId, path, line))
  if (routed) return
  void useFollow.getState().requestReveal({
    kind: 'file',
    workspaceId,
    projectId,
    path,
    startLine: line,
    endLine: line,
  })
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')

interface KeptDebugPanel {
  form?: Partial<DebugForm>
  session?: string
}

function keptOf(
  runtime: ReturnType<typeof useCodeWorkspace>['runtime'],
  instancePath: string,
): KeptDebugPanel {
  const saved = runtime?.getPanelContinuity(instancePath)?.stateJson
  if (!saved) return {}
  try {
    return JSON.parse(saved) as KeptDebugPanel
  } catch {
    return {}
  }
}

/** The `theorem.code.debug` module: the Debug panel over the shared workspace runtime. */
export function DebugModule(props: ModuleViewProps) {
  const workspace = useCodeWorkspace()
  return (
    <DebugModuleView
      key={workspace.runtime?.key ?? ''}
      {...props}
      workspace={workspace}
    />
  )
}

function DebugModuleView({
  path: instancePath,
  settings,
  emit,
  arranging,
  workspace,
}: ModuleViewProps & { workspace: ReturnType<typeof useCodeWorkspace> }) {
  const { projectId, workspaceId, runtime, access, loading } = workspace
  const hasOpenedRoute = useHasEventRoute('opened')
  useReportPanelTab({ label: 'Debug' })

  const environment = runtime?.environment
  /**
   * What this panel instance kept across a move (panel continuity, as Terminal keeps its PTY
   * session id): its form and the host's debug session id. The session itself is the host's.
   */
  const kept = useMemo(
    () => keptOf(runtime, instancePath),
    [runtime, instancePath],
  )
  const keep = useCallback(
    (patch: KeptDebugPanel) => {
      runtime?.setPanelContinuity(instancePath, {
        stateJson: JSON.stringify({
          ...keptOf(runtime, instancePath),
          ...patch,
        }),
      })
    },
    [runtime, instancePath],
  )

  const folderTrust = runtime?.folderTrust
  const controller = useMemo(
    () =>
      environment
        ? createDebugController({
            workspaceId: environment.workspaceId,
            csrfToken: async () => (await bootstrap()).csrfToken,
            offers: async (operation) => {
              await environment.settled()
              return environment.has(operation)
            },
            session: kept.session,
            onRefusal: (error) => folderTrust?.noteRefusal(error),
          })
        : undefined,
    [environment, kept, folderTrust],
  )

  const workspaceRoot = useCallback(async () => {
    if (!environment) return undefined
    await environment.settled()
    if (!environment.has('workspace.describe')) return undefined
    try {
      const described = (await environment.client.ide.workspace.describe({
        ...environment.headers(crypto.randomUUID()),
        body: {},
      })) as { roots?: Array<{ kind?: string; path?: string }> }
      return described.roots?.find((root) => root.kind === 'primary')?.path
    } catch {
      // The panel shows "cwd: host default" and launches without one.
      return undefined
    }
  }, [environment])

  const awaitOffer = useCallback(
    (operation: string) =>
      new Promise<void>((resolve) => {
        if (!environment || environment.has(operation)) {
          resolve()
          return
        }
        let finished = false
        const finish = () => {
          if (finished) return
          finished = true
          clearTimeout(timer)
          off()
          resolve()
        }
        const off = environment.subscribe((event) => {
          if (event.type === 'capabilities' && environment.has(operation))
            finish()
        })
        // The host refreshes its capabilities on attach; if the event is missed, start anyway
        // and let the controller's own check refuse visibly.
        const timer = setTimeout(finish, 5_000)
      }),
    [environment],
  )

  const initialForm = useMemo<Partial<DebugForm>>(
    () => ({
      adapter: text(settings.adapter).trim(),
      program: text(settings.program).trim(),
      stopOnEntry: settings.stopOnEntry === true,
      ...kept.form,
    }),
    // Read once per mount: the panel owns its form after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kept],
  )
  const onFormChange = useCallback((form: DebugForm) => keep({ form }), [keep])
  const onSessionChange = useCallback(
    (session: string | undefined) => keep({ session }),
    [keep],
  )

  const onOpenFrame = useCallback(
    ({ path, line }: { path: string; line: number }) => {
      if (!workspaceId) return
      openFrameInEditor({
        workspaceId,
        projectId,
        path,
        line,
        emit,
        routed: hasOpenedRoute(),
      })
    },
    [workspaceId, projectId, emit, hasOpenedRoute],
  )

  if (arranging) {
    return <Empty>Workspace debugging opens while the page is in use.</Empty>
  }
  if (!runtime || !workspaceId || !controller) {
    return <WorkspaceUnavailable access={access} loading={loading} />
  }

  return (
    <div
      data-code-module="debug"
      data-module-instance={instancePath}
      data-workspace-id={workspaceId}
      data-workspace-runtime={runtime.key}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sheet"
    >
      <FolderTrustNotice trust={runtime.folderTrust} surface="debug" />
      <DebugPanel
        controller={controller}
        workspaceRoot={workspaceRoot}
        awaitOffer={awaitOffer}
        initialForm={initialForm}
        onFormChange={onFormChange}
        onSessionChange={onSessionChange}
        onOpenFrame={onOpenFrame}
      />
    </div>
  )
}
