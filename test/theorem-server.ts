// SOURCING: none — a test double at the transport. The product's own client, router, query cache and
// workspace owners run unchanged on top of it; only `window.fetch`, `WebSocket` and `EventSource` are
// replaced, so every count a test makes is of what would really have left the page.
import { INTERFACE_RECORDS } from '#/lib/artifacts/capabilities/records'
import { sha256Hex } from '#/lib/blocks/last-run'

export interface SentRequest {
  readonly method: string
  readonly path: string
  /** The CSRF token it carried, which names the session it was sent under. */
  readonly csrf: string | null
  readonly text: string
  /** The clock the app reads, when it left. */
  readonly at: number
}

export interface FakeSession {
  tenantId: string
  principalId: string
  csrfToken: string
  /** Left out by a server from before RW02. */
  authorityEpoch?: string
  environment?: Record<string, unknown>
}

export interface LiveStream {
  readonly workspace: string
  /** Whether the page has let go of it. */
  readonly aborted: boolean
  /** Sends one event, whether or not the page still listens: a real host does not know. */
  readonly send: (kind: string, data: unknown) => void
  /** The host goes away with the stream open. */
  readonly end: () => void
}

export interface TerminalSocket {
  readonly url: string
  closed: boolean
  /** The host goes away with the socket open. */
  readonly drop: () => void
}

type Answer = Response | Promise<Response>

const WORKSPACES = '/api/environment/v1/workspaces'

/** The host's own refusals, in the shape the server proxies them. */
export const hostUnavailable = (headers: Record<string, string> = {}) =>
  Response.json(
    {
      title: 'Workspace host unavailable',
      status: 503,
      code: 'environment_host_unavailable',
      detail: 'The workspace host is not answering.',
    },
    { status: 503, headers },
  )
export const notGranted = () =>
  Response.json(
    {
      title: 'Not granted',
      status: 403,
      code: 'environment_execution_not_granted',
      detail: 'This account has no workspace grant.',
    },
    { status: 403 },
  )

export const readySession = (
  principal: string,
  epoch: string | undefined,
  environment: Record<string, unknown> = {},
): FakeSession => ({
  tenantId: 'acme',
  principalId: principal,
  csrfToken: `csrf:${principal}:${epoch ?? 'legacy'}`,
  ...(epoch
    ? {
        authorityEpoch: epoch,
        environment: {
          status: 'ready',
          exempt: false,
          workspaceHostConfigured: true,
          canOpenWorkspace: true,
          authorityEpoch: epoch,
          ...environment,
        },
      }
    : {}),
})

/** What a chat-only server says: no workspace host is configured at all. */
export const chatOnlySession = (principal: string): FakeSession =>
  readySession(principal, `epoch:${principal}`, {
    status: 'unconfigured',
    exempt: true,
    workspaceHostConfigured: false,
    canOpenWorkspace: false,
    sharedCodeModeAvailable: true,
  })

export function theoremServer(first: FakeSession | 'signed_out') {
  const tenantId = 'acme'
  const requests: SentRequest[] = []
  const sockets: TerminalSocket[] = []
  const eventSources: string[] = []
  const lives: LiveStream[] = []
  const threads = new Map<string, unknown[]>()
  const runs = new Map<string, string>()
  const passages = new Map<string, unknown>()
  const project = {
    schema: 'theorem.chat.project.v1',
    projectId: 'project-chat',
    tenantId,
    title: 'Chats',
    instructions: '',
    status: 'regular',
    revision: 1,
    createdAtMs: 1,
    updatedAtMs: 1,
  }
  const threadRecord = (threadId: string) => ({
    schema: 'theorem.chat.thread.v1',
    threadId,
    tenantId,
    projectId: project.projectId,
    title: 'Kept thread',
    status: 'regular',
    selectedBranchId: 'branch-main',
    revision: 1,
    createdAtMs: 1,
    updatedAtMs: 1,
  })
  const branch = (threadId: string) => ({
    schema: 'theorem.chat.branch.v1',
    branchId: 'branch-main',
    tenantId,
    threadId,
    createdAtMs: 1,
  })
  const message = (
    threadId: string,
    messageId: string,
    role: 'user' | 'assistant',
    parts: unknown[],
  ) => ({
    schema: 'theorem.chat.message.v1',
    messageId,
    tenantId,
    threadId,
    originBranchId: 'branch-main',
    role,
    createdAtMs: 1,
    parts,
  })

  const server = {
    requests,
    sockets,
    eventSources,
    lives,
    /** What the next read of the session answers. */
    session: first,
    /** Answers the open; a ready host by default. */
    open: ((workspace: string) =>
      Response.json({
        workspace_id: workspace,
        active: true,
        durable: true,
      })) as (workspace: string) => Answer,
    /** Whether the server has the terminal's socket route. One without it refuses the connection. */
    terminalRoute: true,
    /** The operations the open workspace offers. */
    operations: [] as Record<string, unknown>[],
    /** Answers before anything else does; undefined leaves the request to the server. */
    intercept: undefined as
      | ((
          request: SentRequest,
          signal: AbortSignal | undefined,
        ) => Answer | undefined)
      | undefined,
    project,
    /** A thread whose saved answer cites one retained passage, which only the server can open. */
    keepThread(threadId: string, said: string, excerpt: string) {
      const source = {
        handle: `source:${threadId}`,
        version: 'blake3:v1',
        extractionVersion: 'rustyweb-extract/1',
        textBasis: 'captured_utf8',
        textBytes: 4096,
        coverage: { status: 'complete' },
      }
      const span = {
        startByte: 0,
        endByte: new TextEncoder().encode(excerpt).byteLength,
      }
      passages.set(`${threadId}-citation`, { source, span, excerpt })
      threads.set(threadId, [
        message(threadId, `${threadId}-answer`, 'assistant', [
          {
            partId: `${threadId}-text`,
            type: 'text',
            payload: { text: said },
          },
          {
            partId: `${threadId}-citation`,
            type: 'citation',
            payload: {
              sourceId: `chatsource:retained:${source.handle}`,
              sourceKind: 'web_read',
              label: 'A kept page',
              provenance: { excerpt: 'As cited.', source, span },
            },
          },
        ]),
      ])
    },
    /** Everything sent to one path, or to any path below a prefix ending in `*`. */
    sent: (path: string, method?: string) =>
      requests.filter(
        (request) =>
          (path.endsWith('*')
            ? request.path.startsWith(path.slice(0, -1))
            : request.path === path) &&
          (method === undefined || request.method === method),
      ),
    opens: () => server.sent(WORKSPACES, 'POST'),
    /** Anything at all that went to the workspace host. */
    workspaceCalls: () => server.sent(`${WORKSPACES}*`),
    install,
  }

  async function answer(
    request: SentRequest,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const intercepted = server.intercept?.(request, signal)
    if (intercepted) return intercepted
    const { method, path } = request
    const now = server.session
    if (path === '/api/chat/v1/bootstrap') {
      if (now === 'signed_out') {
        return Response.json({ title: 'Signed out' }, { status: 401 })
      }
      return Response.json({
        schema: 'theorem.chat.bootstrap.v1',
        ...now,
        projects: { items: [project] },
        uploadLimits: {
          maxCount: 8,
          maxFileBytes: 1_048_576,
          maxTotalBytes: 4_194_304,
        },
      })
    }
    if (path === WORKSPACES && method === 'POST') {
      const body = JSON.parse(request.text) as { workspace_id: string }
      return server.open(body.workspace_id)
    }
    if (path.startsWith(`${WORKSPACES}/`)) {
      const [workspace = '', rest = ''] = path
        .slice(WORKSPACES.length + 1)
        .split(/\/(.*)/)
      if (rest === 'capabilities') {
        return Response.json({
          schema: 'theorem-workspace-capabilities/1',
          workspace_id: workspace,
          version: '1.0.0',
          epoch: 'host-1',
          cursor: 'host-1:0',
          granted_by: 'host',
          operations: server.operations,
        })
      }
      if (rest === 'live') return liveResponse(workspace, signal)
      if (rest === 'terminals') {
        return Response.json({ sessions: [], adoption: { state: 'settled' } })
      }
      return Response.json({ code: 'not_found' }, { status: 404 })
    }
    if (path === '/api/environment/v1/tools')
      return Response.json({ tools: [] })
    if (path === '/api/connections/v1/tools')
      return Response.json({ groups: [] })
    if (path === '/api/chat/v1/organization') {
      return Response.json({
        projects: [
          {
            projectId: project.projectId,
            title: project.title,
            isInbox: true,
            createdBy: 'librarian',
            threadCount: threads.size,
            outputCount: 0,
            brief: false,
          },
        ],
        threads: [...threads.keys()].map((threadId) => ({
          threadId,
          title: 'Kept thread',
          homeProjectId: project.projectId,
          revision: 1,
          createdAtMs: 1,
          lastMessageAtMs: 1,
          memberships: [
            {
              projectId: project.projectId,
              by: 'librarian',
              pinned: false,
              why: 'Kept',
              atMs: 1,
            },
          ],
          attention: { reasons: [], running: false },
        })),
        librarian: { state: 'idle', recent: [] },
        complete: true,
        served: true,
      })
    }
    if (path === '/api/chat/v1/projects')
      return Response.json({ items: [project] })
    if (/^\/api\/chat\/v1\/projects\/[^/]+\/threads$/.test(path)) {
      if (method === 'GET') return Response.json({ items: [] })
      const threadId = `thread-${threads.size + 1}`
      threads.set(threadId, [])
      return Response.json({ record: threadRecord(threadId) }, { status: 201 })
    }
    if (/^\/api\/chat\/v1\/projects\/[^/]+\/context$/.test(path)) {
      return Response.json({ items: [], library: [] })
    }
    if (/^\/api\/chat\/v1\/projects\/[^/]+\/outputs$/.test(path)) {
      return Response.json({ items: [], total: 0 })
    }
    const thread = /^\/api\/chat\/v1\/threads\/([^/]+)$/.exec(path)?.[1]
    if (thread) {
      if (!threads.has(thread)) threads.set(thread, [])
      if (method === 'PATCH')
        return Response.json({ record: threadRecord(thread) })
      return Response.json({
        thread: threadRecord(thread),
        project,
        branches: [branch(thread)],
        selectedBranch: branch(thread),
        messages: threads.get(thread),
      })
    }
    const passage =
      /^\/api\/chat\/v1\/threads\/[^/]+\/messages\/[^/]+\/citations\/([^/]+)$/.exec(
        path,
      )?.[1]
    if (passage && passages.has(passage))
      return Response.json(passages.get(passage))
    const sendTo = /^\/api\/chat\/v1\/threads\/([^/]+)\/messages$/.exec(
      path,
    )?.[1]
    if (sendTo && method === 'POST') {
      const kept = threads.get(sendTo) ?? []
      threads.set(sendTo, kept)
      const { text } = JSON.parse(request.text) as { text: string }
      const turn = runs.size + 1
      const runId = `run-${turn}`
      runs.set(runId, sendTo)
      kept.push(
        message(sendTo, `sent-${turn}`, 'user', [
          { partId: `sent-${turn}-text`, type: 'text', payload: { text } },
        ]),
        message(sendTo, `answer-${turn}`, 'assistant', [
          {
            partId: `answer-${turn}-text`,
            type: 'text',
            payload: { text: 'The answer arrived.' },
          },
        ]),
      )
      return Response.json(
        { record: { messageId: `sent-${turn}` }, run: { runId } },
        { status: 201 },
      )
    }
    const run = /^\/api\/chat\/v1\/runs\/([^/]+)\/events$/.exec(path)?.[1]
    if (run) {
      const event = (seq: number, sourceEventType: string, payload: unknown) =>
        `event: run.event\nid: ${seq}\ndata: ${JSON.stringify({
          schema: 'theorem-chat/1',
          runId: run,
          seq,
          kind: 'run',
          sourceEventType,
          payload,
        })}\n\n`
      return new Response(
        event(1, 'CHAT.MESSAGE.PART', {
          part: {
            partId: `${run}-part`,
            type: 'text',
            text: 'The answer arrived.',
          },
        }) + event(2, 'RUN.CLOSED', {}),
        { headers: { 'content-type': 'text/event-stream' } },
      )
    }
    if (path === '/api/chat/v1/project-runs') {
      return Response.json({ runs: [], nextCursor: null, complete: true })
    }
    if (path === '/api/chat/v1/models') {
      return Response.json({
        defaultRef: 'fixture/scripted',
        models: [
          {
            ref: 'fixture/scripted',
            name: 'Scripted model',
            source: 'catalog',
            context_length: 128_000,
            architecture: { input_modalities: ['text'] },
            supported_parameters: ['tools'],
          },
        ],
      })
    }
    if (path === '/api/chat/v1/preferences') {
      return Response.json({
        starredModels: [],
        defaultModel: 'fixture/scripted',
        revision: 1,
      })
    }
    if (path === '/api/chat/v1/skills') return Response.json({ skills: [] })
    if (path === '/api/chat/v1/skill-installations') {
      return Response.json({ installations: [] })
    }
    if (path === '/api/chat/v1/librarian/history')
      return Response.json({ items: [] })
    if (path === '/api/chat/v1/agents') return Response.json({ agents: [] })
    if (path.startsWith('/api/chat/v1/response-styles')) {
      return Response.json({
        styles: [],
        frameworks: [],
        selection: { account: null, projects: {}, conversations: {} },
        suggestions: { enabled: false, choice: null, models: [] },
        updatesAvailable: [],
      })
    }
    if (path === '/api/chat/v1/dictation/status') {
      return Response.json({ available: false })
    }
    if (path.startsWith('/api/artifacts/v1/libraries/')) {
      return method === 'PUT'
        ? Response.json(JSON.parse(request.text))
        : Response.json({ code: 'not_found' }, { status: 404 })
    }
    if (path === '/api/artifacts/v1/capabilities') {
      return Response.json({
        digest: await sha256Hex(JSON.stringify(INTERFACE_RECORDS)),
        ids: INTERFACE_RECORDS.map((record) => record.id),
      })
    }
    if (path === '/api/documents/v2/documents')
      return Response.json({ documents: [] })
    if (path === '/api/documents/v2/collections') {
      return Response.json({ collections: [] })
    }
    return Response.json({ code: 'not_found' }, { status: 404 })
  }

  function liveResponse(workspace: string, signal: AbortSignal | undefined) {
    const encoder = new TextEncoder()
    let seq = 0
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const frame = (kind: string, data: unknown) => {
      const cursor = `host-1:${seq++}`
      return encoder.encode(
        `event: ${kind}\nid: ${cursor}\ndata: ${JSON.stringify({ cursor, kind, data })}\n\n`,
      )
    }
    const body = new ReadableStream<Uint8Array>({
      start: (opened) => {
        controller = opened
        controller.enqueue(frame('hello', { cursor: 'host-1:0' }))
      },
    })
    lives.push({
      workspace,
      get aborted() {
        return signal?.aborted ?? false
      },
      send: (kind, data) => controller.enqueue(frame(kind, data)),
      end: () => controller.close(),
    })
    return new Response(body, {
      headers: { 'content-type': 'text/event-stream' },
    })
  }

  /** Replaces the page's network until the returned function puts it back. */
  function install() {
    const previous = {
      fetch: globalThis.fetch,
      WebSocket: globalThis.WebSocket,
      EventSource: globalThis.EventSource,
    }
    const fetchHere = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : undefined
      const url = new URL(request?.url ?? String(input), window.location.origin)
      const headers = new Headers(init?.headers ?? request?.headers)
      const sent: SentRequest = {
        method: init?.method ?? request?.method ?? 'GET',
        path: url.pathname,
        csrf: headers.get('X-CSRF-Token'),
        text: init?.body
          ? await new Response(init.body).text()
          : request
            ? await request.clone().text()
            : '',
        at: Date.now(),
      }
      const signal = init?.signal ?? request?.signal
      if (signal?.aborted) throw signal.reason
      requests.push(sent)
      const abandoned = new Promise<never>((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        }),
      )
      return Promise.race([answer(sent, signal ?? undefined), abandoned])
    }) as typeof fetch
    class CountedSocket extends EventTarget {
      static readonly OPEN = 1
      readyState = 0
      constructor(url: string | URL) {
        super()
        const record: TerminalSocket = {
          url: String(url),
          closed: false,
          drop: () => {
            record.closed = true
            this.readyState = 3
            this.dispatchEvent(new Event('close'))
          },
        }
        sockets.push(record)
        // A host that serves the channel says so once it is connected.
        queueMicrotask(() => {
          if (record.closed) return
          if (!server.terminalRoute) {
            record.drop()
            return
          }
          this.readyState = 1
          this.dispatchEvent(
            new MessageEvent('message', { data: '{"type":"ready"}' }),
          )
        })
        this.close = () => {
          record.closed = true
          this.readyState = 3
        }
      }
      send() {}
      close: () => void
    }
    class CountedEventSource extends EventTarget {
      constructor(url: string | URL) {
        super()
        eventSources.push(String(url))
      }
      close() {}
    }
    const put = (values: Record<string, unknown>) => {
      for (const target of [globalThis, window]) Object.assign(target, values)
    }
    put({
      fetch: fetchHere,
      WebSocket: CountedSocket,
      EventSource: CountedEventSource,
    })
    return () => put(previous)
  }

  return server
}

export type TheoremServer = ReturnType<typeof theoremServer>

/** A request that never answers and ends only when the page gives up on it. */
export const never = () => new Promise<Response>(() => {})
