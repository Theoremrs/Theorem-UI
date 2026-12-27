// SOURCING: none — native DAP debug controller over theorem-ide-host's `debug-adapter`, `debug.start`, and `debug.request` endpoints (IDE-060, G07, IDE-034).
import { theoremJson } from '@/lib/theorem/passthrough'
import { accepted, failure, refused } from '../environment/result'
import type { Completion } from '../environment/result'

export interface DebugBreakpoint {
  line: number
  condition?: string
}

export interface DebugStackFrame {
  id: number
  name: string
  source?: { name?: string; path?: string }
  line: number
  column: number
}

export interface DebugVariable {
  name: string
  value: string
  type?: string
  variablesReference: number
}

export interface DebugControllerDeps {
  workspaceId: string
  csrfToken: () => string | Promise<string>
  offers?: (operation: string) => Promise<boolean>
  invoke?: <T>(
    path: string,
    body: Record<string, unknown>,
    requestId: string,
  ) => Promise<T>
  /**
   * The host's session for this workspace's adapter (`debug:<adapter>`), when one was started
   * before this controller existed: a remounted panel passes the one it kept.
   */
  session?: string
  /**
   * Told of a failed request, so a refusal that names a folder can raise its question.
   * Use only with transports that bypass `Environment`'s fetch wrapper (such as the default
   * `theoremJson`); combining `environment.request` with `folderTrust.noteRefusal` would report
   * the same refusal twice.
   */
  onRefusal?: (error: unknown) => void
}

export interface DebugController {
  /**
   * Attach the debug adapter profile `adapter` (for example `lldb-dap`). The store's host
   * binding maps the id to the executable and argument vector; the page never names either.
   */
  attachAdapter: (
    adapter: string,
    requestId?: string,
  ) => Promise<Completion<{ adapter: boolean }>>
  start: (
    configuration: Record<string, unknown>,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  request: (
    command: string,
    args?: Record<string, unknown>,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  setBreakpoints: (
    sourcePath: string,
    breakpoints: readonly DebugBreakpoint[],
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  threads: (requestId?: string) => Promise<Completion<Record<string, unknown>>>
  stackTrace: (
    threadId: number,
    requestId?: string,
  ) => Promise<Completion<{ stackFrames: DebugStackFrame[] }>>
  scopes: (
    frameId: number,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  variables: (
    variablesReference: number,
    requestId?: string,
  ) => Promise<Completion<{ variables: DebugVariable[] }>>
  stepOver: (
    threadId: number,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  stepIn: (
    threadId: number,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  stepOut: (
    threadId: number,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  continueThread: (
    threadId: number,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  pauseThread: (
    threadId: number,
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  terminate: (
    requestId?: string,
  ) => Promise<Completion<Record<string, unknown>>>
  /** The session `debug.start` was answered with, or was given; every `debug.request` carries it. */
  session: () => string | undefined
}

export function createDebugController(
  deps: DebugControllerDeps,
): DebugController {
  const offers = deps.offers ?? (async () => true)
  const invoke =
    deps.invoke ??
    (async <T>(
      path: string,
      body: Record<string, unknown>,
      requestId: string,
    ) =>
      theoremJson<T>(path, {
        method: 'POST',
        body,
        headers: {
          'X-CSRF-Token': await deps.csrfToken(),
          'Idempotency-Key': requestId,
        },
      }))

  const base = `/api/environment/v1/workspaces/${encodeURIComponent(deps.workspaceId)}`
  // The host's `debug.request` refuses a request with no session (theorem-ide-runtime debug::request).
  let session = deps.session

  const sendRequest = async <T extends Record<string, unknown>>(
    command: string,
    args: Record<string, unknown> = {},
    requestId: string = crypto.randomUUID(),
  ): Promise<Completion<T>> => {
    const answers = { workspaceId: deps.workspaceId, requestId }
    if (!(await offers('debug.request'))) {
      return refused(
        answers,
        'debug_unavailable',
        'No debug adapter is active on this workspace host.',
      )
    }
    try {
      const result = await invoke<T>(
        `${base}/operations/debug.request`,
        { command, arguments: args, ...(session ? { session } : {}) },
        requestId,
      )
      return accepted(answers, result)
    } catch (error) {
      deps.onRefusal?.(error)
      return failure(answers, error, true)
    }
  }

  return {
    async attachAdapter(adapter, requestId = crypto.randomUUID()) {
      const answers = { workspaceId: deps.workspaceId, requestId }
      try {
        const result = await invoke<{ adapter: boolean }>(
          `${base}/debug-adapter`,
          { adapter },
          requestId,
        )
        return accepted(answers, result)
      } catch (error) {
        deps.onRefusal?.(error)
        return failure(answers, error, true)
      }
    },
    async start(configuration, requestId = crypto.randomUUID()) {
      const answers = { workspaceId: deps.workspaceId, requestId }
      if (!(await offers('debug.start'))) {
        return refused(
          answers,
          'debug_unavailable',
          'No debug adapter is active on this workspace host.',
        )
      }
      try {
        const result = await invoke<Record<string, unknown>>(
          `${base}/operations/debug.start`,
          { configuration },
          requestId,
        )
        if (typeof result.session === 'string' && result.session)
          session = result.session
        return accepted(answers, result)
      } catch (error) {
        deps.onRefusal?.(error)
        return failure(answers, error, true)
      }
    },
    request: (command, args, requestId) =>
      sendRequest(command, args, requestId),
    setBreakpoints: (sourcePath, breakpoints, requestId) =>
      sendRequest(
        'setBreakpoints',
        {
          source: { path: sourcePath },
          breakpoints: breakpoints.map((b) => ({
            line: b.line,
            ...(b.condition ? { condition: b.condition } : {}),
          })),
        },
        requestId,
      ),
    threads: (requestId) => sendRequest('threads', {}, requestId),
    stackTrace: (threadId, requestId) =>
      sendRequest<{ stackFrames: DebugStackFrame[] }>(
        'stackTrace',
        { threadId },
        requestId,
      ),
    scopes: (frameId, requestId) =>
      sendRequest('scopes', { frameId }, requestId),
    variables: (variablesReference, requestId) =>
      sendRequest<{ variables: DebugVariable[] }>(
        'variables',
        { variablesReference },
        requestId,
      ),
    stepOver: (threadId, requestId) =>
      sendRequest('next', { threadId }, requestId),
    stepIn: (threadId, requestId) =>
      sendRequest('stepIn', { threadId }, requestId),
    stepOut: (threadId, requestId) =>
      sendRequest('stepOut', { threadId }, requestId),
    continueThread: (threadId, requestId) =>
      sendRequest('continue', { threadId }, requestId),
    pauseThread: (threadId, requestId) =>
      sendRequest('pause', { threadId }, requestId),
    async terminate(requestId) {
      const ended = await sendRequest(
        'disconnect',
        { terminateDebuggee: true },
        requestId,
      )
      if (ended.outcome === 'accepted') session = undefined
      return ended
    },
    session: () => session,
  }
}
