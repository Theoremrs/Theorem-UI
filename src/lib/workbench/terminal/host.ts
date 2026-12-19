// SOURCING: @theoremharness/sdk — `client.ide.terminal.*` (attach, input, inputBytes, kill, list, admit and the free-bodied open, resize, paste, close) and `WorkspaceLive`. The 0.6.0-alpha.8 client types the write claim, epochs, modes, `bytes_base64`, the list with its adoption state and the terminal live events, so this file only turns each host operation into one call and reads its answer. The SDK's `TerminalChannel` is not used: it answers a bare boolean, swallows refusals into a listener and mints its own input ids, while this workbench needs the panel's `input_id`, the claim it names and the four outcomes. `open`'s, `paste`'s and `kill`'s answers are untyped in the generated client (`NativeResult`), so those are read here.
import type {
  TerminalListReply,
  TerminalOpenRequest,
  TheoremClient,
  WorkspaceLive,
} from '@theoremharness/sdk'
import { theoremJson } from '@/lib/theorem/passthrough'
import { accepted, failure, refused } from '../environment/result'
import type { Completion } from '../environment/result'
import { herdrIdentity } from './protocol'
import type { HerdrIdentity } from './protocol'
import { parseProgramReport } from './program-report'
import type { ProgramReport } from './program-report'
import { isTerminalEvent, readConnectivity } from './wire'
import type {
  Connectivity,
  AttachReply,
  InputKind,
  InputReply,
  OpenReply,
  TerminalLiveEvent,
  WriteClaim,
} from './wire'
import type { TerminalStreamTransport } from './stream'

type SdkTerminal = TheoremClient['ide']['terminal']

/** What this module needs from the SDK's client and live stream; stubbed in tests. */
export interface TerminalDeps {
  client: {
    ide: {
      terminal: Pick<
        SdkTerminal,
        | 'open'
        | 'attach'
        | 'input'
        | 'inputBytes'
        | 'resize'
        | 'paste'
        | 'close'
        | 'kill'
        | 'list'
        | 'admit'
      >
    }
  }
  live: Pick<WorkspaceLive, 'onAny' | 'onResync' | 'onState'>
  workspaceId: string
  csrfToken: () => string | Promise<string>
  /**
   * Whether the host advertises an operation (the environment owner's `has`, once the workspace is
   * open). `terminal.kill`, `terminal.input.bytes`, `terminal.list` and `terminal.admit` are sent only
   * to a host that lists them; absent, none of the four is offered.
   */
  offers?: (operation: string) => Promise<boolean>
  /**
   * What the host's capabilities say about one backend (the environment's `backend`, once the
   * workspace is open). Without it nothing identifies a Herdr core, so Herdr terminals are not opened.
   */
  backend?: (name: string) => Promise<unknown>
  /** Optional persistent pipelined WebSocket channel for interactive input/resize/paste. */
  stream?: TerminalStreamTransport
}

/** The host's listing, each row with the program's report read defensively (`unavailable` when the row carries none). */
export type ListedTerminals = Omit<
  TerminalListReply,
  'sessions' | 'unadmitted'
> & {
  sessions: (TerminalListReply['sessions'][number] & {
    /** The current controller kind as reported by the host. */
    agent_input?: string
    /** `active` or `expired`: what became of the access the host gave the program. Absent when it gave none. */
    access?: string
    programReport?: ProgramReport
    /** What the row says about reaching the terminal's core; absent when it says nothing (an older host). */
    connectivity?: Connectivity
  })[]
  /**
   * The person's own Herdr terminals that no workspace has taken in, each under the id `admit` takes
   * and the session keeps. Absent when the host cannot say (an older host, no core, or a core that is
   * away); empty when there are none.
   */
  unadmitted?: (NonNullable<TerminalListReply['unadmitted']>[number] & {
    programReport?: ProgramReport
  })[]
}

export interface AttachRequest {
  session: string
  from_offset: number
  /** The view's own attachment name. Every view may type, paste and resize, so no role is asked for. */
  attachment?: string
}

/** Exactly one wire form of the input: UTF-8 text, or the standard base64 of the exact bytes. */
export type InputBody = { bytes: string } | { bytes_base64: string }

/** Structured reveal payload published by `workbench.reveal` (`IDE-055`). */
export interface WorkbenchRevealEvent {
  workspace_id?: string
  resource_id: string
  resource_kind?: string
  location?: { line?: number; column?: number; unit?: string } | null
  request_id?: string
}

/** What the session talks to: one method per host operation, bodies as the contract defines them. */
export interface TerminalHost {
  /** Optional persistent pipelined WebSocket channel; HTTP/SSE remains the fallback. */
  stream?: TerminalStreamTransport
  agentOperation?: (
    operation: 'terminal.control' | 'terminal.input',
    body: Record<string, unknown>,
    requestId: string,
  ) => Promise<Completion<{ control_id?: string; accepted?: boolean }>>
  /** Parent-authenticated in-place execution-context rebind for a living terminal (`IDE-065`). */
  rebindContext?: (
    session: string,
    requestId?: string,
  ) => Promise<
    Completion<{
      rebound: boolean
      session: string
      epoch: string
      expires_at_ms: number
      actor?: string | null
    }>
  >
  canRebindContext?: () => Promise<boolean>
  /** Structured reveal request routed through the workspace host (`IDE-055`). */
  requestReveal?: (
    reveal: WorkbenchRevealEvent,
    requestId?: string,
  ) => Promise<Completion<{ revealed: boolean; resource_id: string }>>
  onReveal?: (listener: (event: WorkbenchRevealEvent) => void) => () => void
  /** `body` carries the launch's `operation_id`; the host returns the first reply for a repeat of it. */
  open: (
    body: TerminalOpenRequest & { operation_id?: string },
    key: string,
  ) => Promise<OpenReply>
  attach: (request: AttachRequest) => Promise<AttachReply>
  input: (
    request: {
      session: string
      input_id: string
      kind: InputKind
    } & InputBody &
      WriteClaim,
  ) => Promise<InputReply>
  resize: (
    request: { session: string; cols: number; rows: number } & WriteClaim,
  ) => Promise<unknown>
  paste: (
    request: { session: string; text: string } & WriteClaim,
  ) => Promise<unknown>
  close: (request: { session: string; attachment?: string }) => Promise<unknown>
  kill: (
    session: string,
  ) => Promise<{ process_killed?: boolean; session_live?: boolean }>
  /** The host's workspace terminals and whether that inventory is complete. */
  list: () => Promise<ListedTerminals>
  /**
   * Takes one of the host's `unadmitted` terminals into this workspace. Its id does not change: the
   * host announces it with `terminal.opened` and lists it as a session from then on.
   */
  admit: (session: string) => Promise<unknown>
  canAdmit: () => Promise<boolean>
  canKill: () => Promise<boolean>
  /** Whether bytes may be sent as `bytes_base64`; a host that does not list `terminal.input.bytes` reads text only. */
  canInputBytes: () => Promise<boolean>
  canList: () => Promise<boolean>
  /** Whether the host reports the Herdr core this client is pinned to, and if not what it offered. */
  herdr: () => Promise<HerdrIdentity>
  onEvent: (listener: (event: TerminalLiveEvent) => void) => () => void
  onResync: (
    listener: (resync: { epoch: string }) => void | Promise<void>,
  ) => () => void
  onState: (listener: (state: string) => void) => () => void
}

export function terminalHost(deps: TerminalDeps): TerminalHost {
  const terminal = deps.client.ide.terminal
  const headers = async (key: string = crypto.randomUUID()) => ({
    workspaceId: deps.workspaceId,
    'X-CSRF-Token': await deps.csrfToken(),
    'Idempotency-Key': key,
  })
  const offers = (operation: string) =>
    deps.offers ? deps.offers(operation) : Promise.resolve(false)
  return {
    ...(deps.stream ? { stream: deps.stream } : {}),
    async agentOperation(operation, body, requestId) {
      const answers = { workspaceId: deps.workspaceId, requestId }
      if (!(await offers('terminal.control'))) {
        return refused(
          answers,
          'terminal_control_unavailable',
          'The host does not offer agent input claims.',
        )
      }
      try {
        const path = `/api/environment/v1/workspaces/${encodeURIComponent(deps.workspaceId)}/operations/${operation}`
        const result = await theoremJson<{
          control_id?: string
          accepted?: boolean
        }>(path, {
          method: 'POST',
          body,
          headers: {
            'X-CSRF-Token': await deps.csrfToken(),
            'Idempotency-Key': requestId,
          },
        })
        return accepted(answers, result)
      } catch (error) {
        return failure(answers, error, true)
      }
    },
    async rebindContext(session, requestId = crypto.randomUUID()) {
      const answers = { workspaceId: deps.workspaceId, requestId }
      if (!(await offers('terminal.rebind_context'))) {
        return refused(
          answers,
          'terminal_rebind_unavailable',
          'The host does not offer in-place execution-context rebind.',
        )
      }
      try {
        const path = `/api/environment/v1/workspaces/${encodeURIComponent(deps.workspaceId)}/operations/terminal.rebind_context`
        const result = await theoremJson<{
          rebound: boolean
          session: string
          epoch: string
          expires_at_ms: number
          actor?: string | null
        }>(path, {
          method: 'POST',
          body: { session },
          headers: {
            'X-CSRF-Token': await deps.csrfToken(),
            'Idempotency-Key': requestId,
          },
        })
        return accepted(answers, result)
      } catch (error) {
        return failure(answers, error, true)
      }
    },
    canRebindContext: () => offers('terminal.rebind_context'),
    async requestReveal(reveal, requestId = crypto.randomUUID()) {
      const answers = { workspaceId: deps.workspaceId, requestId }
      if (!(await offers('workbench.reveal'))) {
        return refused(
          answers,
          'workbench_reveal_unavailable',
          'The host does not offer structured workbench reveal.',
        )
      }
      try {
        const path = `/api/environment/v1/workspaces/${encodeURIComponent(deps.workspaceId)}/operations/workbench.reveal`
        const result = await theoremJson<{
          revealed: boolean
          resource_id: string
        }>(path, {
          method: 'POST',
          body: {
            resource_id: reveal.resource_id,
            resource_kind: reveal.resource_kind ?? 'file',
            location: reveal.location ?? null,
            request_id: reveal.request_id ?? requestId,
          },
          headers: {
            'X-CSRF-Token': await deps.csrfToken(),
            'Idempotency-Key': requestId,
          },
        })
        return accepted(answers, result)
      } catch (error) {
        return failure(answers, error, true)
      }
    },
    onReveal(listener) {
      return deps.live.onAny((event) => {
        if ((event as { kind: string }).kind === 'workbench.reveal') {
          const payload = (
            event as { payload?: Partial<WorkbenchRevealEvent> }
          ).payload
          if (payload && typeof payload.resource_id === 'string') {
            listener({
              workspace_id: payload.workspace_id,
              resource_id: payload.resource_id,
              resource_kind: payload.resource_kind,
              location: payload.location ?? null,
              request_id: payload.request_id,
            })
          }
        }
      })
    },
    // The generated `open`, `resize`, `paste`, `close`, `kill` and `list` take the body as a free
    // record; `input`, `inputBytes`, `attach` and `admit` are flat and typed.
    async open(body, key) {
      return (await terminal.open({
        ...(await headers(key)),
        body: { ...body },
      })) as OpenReply
    },
    attach: async (request) =>
      terminal.attach({ ...(await headers()), ...request }),
    async input(request) {
      if (deps.stream?.isOpen() && request.kind === 'human') {
        return await deps.stream.input(request)
      }
      const sent = { ...(await headers(request.input_id)), ...request }
      return await ('bytes_base64' in request
        ? terminal.inputBytes(sent)
        : terminal.input(sent))
    },
    resize: async (request) => {
      if (deps.stream?.isOpen()) {
        return await deps.stream.resize(request)
      }
      return terminal.resize({ ...(await headers()), body: { ...request } })
    },
    paste: async (request) => {
      if (deps.stream?.isOpen()) {
        return await deps.stream.paste(request)
      }
      return terminal.paste({ ...(await headers()), body: { ...request } })
    },
    close: async (request) =>
      terminal.close({ ...(await headers()), body: { ...request } }),
    async kill(session) {
      return (
        (await terminal.kill({ ...(await headers()), body: { session } })) ?? {}
      )
    },
    async list() {
      const listed = await terminal.list({ ...(await headers()), body: {} })
      return {
        ...listed,
        sessions: listed.sessions.map((row) => ({
          ...row,
          programReport: parseProgramReport(
            (row as { program_report?: unknown }).program_report,
          ),
          ...(readConnectivity(row)
            ? { connectivity: readConnectivity(row) }
            : {}),
        })),
        ...(listed.unadmitted
          ? {
              unadmitted: listed.unadmitted.map((row) => ({
                ...row,
                programReport: parseProgramReport(row.program_report),
              })),
            }
          : {}),
      }
    },
    admit: async (session) => terminal.admit({ ...(await headers()), session }),
    canAdmit: () => offers('terminal.admit'),
    canKill: () => offers('terminal.kill'),
    canInputBytes: () => offers('terminal.input.bytes'),
    canList: () => offers('terminal.list'),
    async herdr() {
      return herdrIdentity(await deps.backend?.('herdr'))
    },
    onEvent(listener) {
      return deps.live.onAny((event) => {
        if (isTerminalEvent(event)) listener(event)
      })
    },
    onResync: (listener) => deps.live.onResync(listener),
    onState: (listener) => deps.live.onState(listener),
  }
}
