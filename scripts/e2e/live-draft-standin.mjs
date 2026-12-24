// SOURCING: Bun.serve for a stand-in authority; the repo's own App page codec
// (lib/theorem/note-canonical), so a saved App reads back as a real one does.
//
// A STAND-IN for the server, for live-draft.mjs only. It is not Theorem and
// shows nothing about how Theorem behaves: it answers the public chat and
// document routes the browser calls, keeps everything in memory, runs no model,
// and streams exactly the run events the driver hands it, so every frame of a
// run is deterministic. Run with bun.
import * as A from '@automerge/automerge'
import { appStateCodec } from '../../src/lib/blocks/state-codec'
import { fromBase64, toBase64 } from '../../src/lib/sync/base64'
import {
  appMarkdown,
  contentDigest,
  encodeAppPage,
  reviseAppSource,
} from '../../src/lib/theorem/note-canonical'

const port = Number(process.env.E2E_STANDIN_PORT ?? 8399)
const threads = new Map()
const runs = new Map()
const documents = new Map()
const unknown = []
let count = 0
const next = (prefix) => `${prefix}-${++count}`

function threadOf(threadId) {
  let thread = threads.get(threadId)
  if (!thread) {
    thread = { threadId, revision: 1, messages: [], activeRunId: null }
    threads.set(threadId, thread)
  }
  return thread
}

function record(thread) {
  const run = thread.activeRunId && runs.get(thread.activeRunId)
  return {
    schema: 'theorem.chat.thread.v1',
    threadId: thread.threadId,
    tenantId: 'e2e',
    projectId: 'project-e2e',
    title: `Thread ${thread.threadId}`,
    status: 'regular',
    selectedBranchId: 'branch-main',
    activeRunId: thread.activeRunId,
    activeRunCursor: run ? run.events.length : null,
    pendingTurn: null,
    ...(thread.lastRun && { lastRun: thread.lastRun }),
    revision: thread.revision,
    createdAtMs: 1,
    updatedAtMs: Date.now(),
  }
}

const branch = (threadId) => ({
  schema: 'theorem.chat.branch.v1',
  branchId: 'branch-main',
  threadId,
  tenantId: 'e2e',
  createdAtMs: 1,
})

const project = {
  schema: 'theorem.chat.project.v1',
  projectId: 'project-e2e',
  tenantId: 'e2e',
  title: 'Live drafts',
  instructions: '',
  status: 'regular',
  revision: 1,
  createdAtMs: 1,
  updatedAtMs: 1,
}

function message(thread, role, parts, runId) {
  return {
    schema: 'theorem.chat.message.v1',
    messageId: next('message'),
    tenantId: 'e2e',
    threadId: thread.threadId,
    originBranchId: 'branch-main',
    role,
    ...(runId && { runId }),
    parts,
    createdAtMs: Date.now(),
  }
}

async function snapshot(documentId) {
  const held = documents.get(documentId)
  const { canonical } = held
  const digest = await contentDigest(canonical)
  return {
    schema: 'theorem-document/2',
    summary: {
      schema: 'theorem-document/2',
      documentId,
      documentKind: 'theorem.app',
      title: held.title,
      revision: { position: held.position, contentDigest: digest },
      readOnly: false,
      retired: false,
      createdPosition: 1,
      updatedPosition: held.position,
      actors: [],
      collectionIds: [],
      origin: {
        kind: 'user_authored',
        actorId: 'e2e',
        originSurface: 'conversation',
      },
      projectionDigest: digest,
    },
    canonical: {
      placement: 'inline',
      bytesBase64: toBase64(canonical),
      size: canonical.length,
      digest,
    },
    markdownProjection: appMarkdown('html-app', held.html),
  }
}

function emit(run, sourceEventType, payload) {
  const event = {
    schema: 'theorem-chat/1',
    runId: run.runId,
    seq: run.events.length + 1,
    kind: sourceEventType,
    sourceEventType,
    payload,
    stateHashAfter: `state-${run.events.length + 1}`,
    idempotencyKey: `${run.runId}-${run.events.length + 1}`,
  }
  run.events.push(event)
  for (const send of run.listeners) send(event)
}

const ENDINGS = {
  'RUN.CLOSED': 'completed',
  'RUN.CANCELLED': 'stopped',
  'RUN.FAILED': 'failed',
}

function end(run, type) {
  if (run.ended) return
  run.ended = true
  run.status = type === 'RUN.CANCELLED' ? 'cancelled' : ENDINGS[type]
  const thread = threadOf(run.threadId)
  // The saved reply holds each part as it last stood.
  const parts = new Map()
  for (const event of run.events) {
    const part = event.payload.part
    if (part) parts.set(part.partId, part)
  }
  thread.messages.push(
    message(
      thread,
      'assistant',
      [...parts.values()].map((part) => ({
        partId: part.partId,
        type: part.type,
        payload: part,
      })),
      run.runId,
    ),
  )
  thread.activeRunId = null
  thread.lastRun = {
    runId: run.runId,
    outcome: ENDINGS[type],
    endedAtMs: Date.now(),
  }
  thread.revision++
  emit(run, type, {})
  for (const close of run.closers) close()
}

function events(run, after) {
  let send
  let close
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder()
      send = (event) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      close = () => {
        run.listeners.delete(send)
        run.closers.delete(close)
        controller.close()
      }
      for (const event of run.events) if (event.seq > after) send(event)
      if (run.ended) return controller.close()
      run.listeners.add(send)
      run.closers.add(close)
    },
    cancel() {
      run.listeners.delete(send)
      run.closers.delete(close)
    },
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
    },
  })
}

const receipt = (id) => ({
  receiptId: next('receipt'),
  schema: 'theorem.chat.mutation_receipt.v1',
  operation: 'thread.update',
  requestHash: 'e2e',
  idempotencyKeyHash: 'e2e',
  resourceId: id,
  revision: 1,
  createdAtMs: Date.now(),
  reused: false,
})

// The driver's own controls, never part of the product's surface.
async function control(path, body) {
  if (path === 'emit') {
    const run = runs.get(threadOf(body.threadId).activeRunId)
    if (!run) return { ok: false, reason: 'no active run' }
    emit(run, 'CHAT.MESSAGE.PART', { part: body.part })
    return { ok: true, at: Date.now() }
  }
  if (path === 'end') {
    const run = runs.get(threadOf(body.threadId).activeRunId)
    if (!run) return { ok: false, reason: 'no active run' }
    end(run, body.type ?? 'RUN.CLOSED')
    return { ok: true }
  }
  if (path === 'document') {
    const before = documents.get(body.documentId)
    const position = (before?.position ?? 0) + 1
    // A new source keeps what the page holds beside it, its App's state.
    documents.set(body.documentId, {
      title: body.title,
      html: body.html,
      position,
      canonical: before
        ? reviseAppSource(before.canonical, body.html)
        : encodeAppPage(body.html, 'html-app'),
    })
    return { ok: true, position }
  }
  // What a document's App state holds as saved.
  if (path === 'saved') {
    const held = documents.get(body.documentId)
    return {
      saved: held ? appStateCodec.readAll(A.load(held.canonical)) : null,
    }
  }
  if (path === 'state') {
    return {
      unknown: [...new Set(unknown)],
      threads: [...threads.values()].map((thread) => ({
        threadId: thread.threadId,
        activeRunId: thread.activeRunId,
      })),
      cancelled: [...runs.values()]
        .filter((run) => run.cancelled)
        .map((run) => run.threadId),
    }
  }
  return { ok: false }
}

async function answer(request) {
  const url = new URL(request.url)
  const { pathname } = url
  const method = request.method
  const match = (pattern) => pattern.exec(pathname)
  if (pathname.startsWith('/__e2e/'))
    return control(
      pathname.slice('/__e2e/'.length),
      method === 'POST' ? await request.json() : {},
    )
  if (pathname === '/api/chat/v1/bootstrap')
    return {
      schema: 'theorem.chat.bootstrap.v1',
      tenantId: 'e2e',
      csrfToken: 'e2e',
      principalId: 'e2e',
      projects: { items: [project] },
      uploadLimits: { maxCount: 10, maxTotalBytes: 1024 * 1024 },
    }
  if (pathname === '/api/chat/v1/models')
    return {
      defaultRef: 'fixture/scripted',
      models: [
        {
          ref: 'fixture/scripted',
          name: 'Scripted',
          source: 'catalog',
          context_length: 128000,
          architecture: { input_modalities: ['text'] },
          supported_parameters: ['tools'],
          pricing: { prompt: '0', completion: '0' },
        },
      ],
    }
  if (pathname === '/api/chat/v1/projects') return { items: [project] }
  if (match(/^\/api\/chat\/v1\/projects\/[^/]+\/threads$/))
    return { items: [...threads.values()].map(record) }
  let found = match(/^\/api\/chat\/v1\/threads\/([^/]+)$/)
  if (found) {
    const thread = threadOf(found[1])
    if (method === 'PATCH')
      return { record: record(thread), receipt: receipt(thread.threadId) }
    const run = thread.activeRunId && runs.get(thread.activeRunId)
    return {
      thread: record(thread),
      project,
      branches: [branch(thread.threadId)],
      selectedBranch: branch(thread.threadId),
      messages: thread.messages,
      ...(run && {
        liveRun: { runId: run.runId, cursor: run.events.length },
      }),
    }
  }
  found = match(/^\/api\/chat\/v1\/threads\/([^/]+)\/messages$/)
  if (found && method === 'POST') {
    const thread = threadOf(found[1])
    const { text } = await request.json()
    const runId = next('run')
    const asked = message(thread, 'user', [
      { partId: next('part'), type: 'text', payload: { type: 'text', text } },
    ])
    thread.messages.push(asked)
    thread.activeRunId = runId
    thread.revision++
    runs.set(runId, {
      runId,
      threadId: thread.threadId,
      events: [],
      listeners: new Set(),
      closers: new Set(),
    })
    return Response.json(
      {
        record: asked,
        run: { runId, cursor: 0 },
        receipt: receipt(thread.threadId),
      },
      { status: 201 },
    )
  }
  found = match(/^\/api\/chat\/v1\/runs\/([^/]+)$/)
  if (found && method === 'GET' && runs.has(found[1])) {
    const run = runs.get(found[1])
    const after = Number(url.searchParams.get('after_seq') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 200)
    const slice = run.events.filter((event) => event.seq > after)
    const page = slice.slice(0, limit)
    return {
      schema: 'theorem.chat.run-snapshot/v1',
      runId: run.runId,
      threadId: run.threadId,
      status: run.ended ? run.status : 'running',
      terminal: Boolean(run.ended),
      actor: 'agent',
      events: page,
      nextAfterSeq: page.at(-1)?.seq ?? after,
      hasMore: slice.length > page.length,
      undeliveredMessages: [],
    }
  }
  found = match(/^\/api\/chat\/v1\/runs\/([^/]+)\/events$/)
  if (found && runs.has(found[1]))
    return events(
      runs.get(found[1]),
      Number(url.searchParams.get('after_seq') ?? 0),
    )
  found = match(/^\/api\/chat\/v1\/runs\/([^/]+)\/cancel$/)
  if (found && runs.has(found[1])) {
    const run = runs.get(found[1])
    run.cancelled = true
    end(run, 'RUN.CANCELLED')
    return {
      record: { runId: run.runId, cursor: run.events.length },
      receipt: receipt(run.runId),
    }
  }
  found = match(/^\/api\/documents\/v2\/documents\/([^/]+)$/)
  if (found && documents.has(decodeURIComponent(found[1]))) {
    const documentId = decodeURIComponent(found[1])
    if (method !== 'PUT') return snapshot(documentId)
    // A save, as of an App's state: the next revision, on the one it read.
    const { body } = await request.json()
    const held = documents.get(documentId)
    if (request.headers.get('if-match') !== String(held.position))
      return Response.json({ title: 'Not the newest' }, { status: 412 })
    documents.set(documentId, {
      ...held,
      position: held.position + 1,
      canonical: fromBase64(body.canonical.bytesBase64),
    })
    return { document: (await snapshot(documentId)).summary }
  }
  unknown.push(`${method} ${pathname}`)
  return Response.json({ title: 'Not in this stand-in' }, { status: 404 })
}

Bun.serve({
  port,
  hostname: '127.0.0.1',
  // A run's stream stays open as long as the driver takes.
  idleTimeout: 0,
  async fetch(request) {
    const result = await answer(request)
    return result instanceof Response ? result : Response.json(result)
  },
})
console.log(`stand-in listening on ${port}`)
