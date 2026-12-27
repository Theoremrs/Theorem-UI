// SOURCING: bun:test over the real TheoremRuntimeProvider, SDK client, send
// recovery and run-input queue, as runtime.test.ts drives them, with a small
// in-memory Theorem behind fetch. The order of actions is random, from a fixed
// seed.
//
// The one property: a word typed in Incognito never leaves the page in a write
// that is not itself private.
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test'
import { useAui, useAuiState } from '@assistant-ui/react'
import type { AssistantClient } from '@assistant-ui/store'
import { act, createElement, useEffect, useState } from 'react'
import { cleanup, render } from '../../../test/workspace'
import { ThreadHeaderMemoryControls } from '@/components/chat/memory-controls'
import { toastManager } from '@/components/coss/toast'
import { endIncognito, isPrivateThread, useIncognitoMode } from './memory-session'
import { TheoremRuntimeProvider, createHistoryAdapter, retrySavedSend } from './runtime'
import { submitRunInput, useRunInputs, retryRunInput } from './run-input-store'

/*
 * An ordinary `bun test` runs 80 sequences from the fixed seed, a few seconds'
 * worth; that seed already fails at 1539923aa, the commit before the gate, in
 * its 51st sequence. `bun run test:incognito` runs 1,000.
 */
const SEQUENCES = Number(process.env.INCOGNITO_SEQUENCES ?? 80)
const SEED = Number(process.env.INCOGNITO_SEED ?? 0x5eed)
const PRIVATE = 'zzpriv'

// --- a deterministic die -----------------------------------------------------
function die(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    below: (n: number) => Math.floor(next() * n),
    chance: (p: number) => next() < p,
    pick: <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)]!,
  }
}

// --- a small Theorem ---------------------------------------------------------
type Stored = { messageId: string; role: 'user' | 'assistant'; text: string; runId?: string }
type Run = { private: boolean; text: string; finish: () => void; done: boolean; inputs: Array<Record<string, unknown>>; thread: string; stream?: () => Response }

const server = {
  threads: new Map<string, { title: string; revision: number; messages: Stored[] }>(),
  runs: new Map<string, Run>(),
  held: [] as Array<() => void>,
  next: 0,
  /** How the next send is answered. */
  mood: undefined as undefined | 'hold' | 'fail' | 'lose' | 'open' | 'refuse',
  failDelete: false,
}

const violations: string[] = []
let trace: string[] = []
/** The kinds of message the runs sent, so a run that does nothing cannot pass. */
const sent = new Set<string>()
let privateTurns = 0

const sse = (events: unknown[]) =>
  events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')

function eventsOf(run: Run) {
  return [
    { seq: 1, sourceEventType: 'CHAT.MESSAGE.PART', payload: { part: { partId: 'p1', type: 'text', text: `Re: ${run.text}` } } },
    ...run.inputs.map((input, i) => ({ seq: 2 + i, sourceEventType: 'CHAT.MESSAGE.PART', payload: { part: input } })),
    { seq: 2 + run.inputs.length, sourceEventType: 'RUN.CLOSED', payload: {} },
  ]
}

const snapshot = (id: string) => {
  const thread = server.threads.get(id)!
  const live = [...server.runs.entries()].find(([, run]) => run.thread === id && !run.done && !run.private)
  return {
    thread: {
      threadId: id, projectId: 'project', title: thread.title, revision: thread.revision,
      status: 'regular', selectedBranchId: 'branch-1',
      lastMessageAtMs: thread.messages.length ? 1000 : undefined,
    },
    messages: thread.messages.map((message) => ({
      messageId: message.messageId, role: message.role, createdAtMs: 1000,
      ...(message.runId ? { runId: message.runId } : {}),
      parts: [{ partId: `${message.messageId}-t`, type: 'text', payload: { text: message.text } }],
    })),
    ...(live ? { liveRun: { runId: live[0] } } : {}),
  }
}

/** A write that holds a private word and is not itself private. */
function judge(method: string, path: string, body: string) {
  if (path.includes(PRIVATE)) violations.push(`address ${method} ${path}`)
  if (method === 'GET' || !body.includes(PRIVATE)) return
  // Words for a running reply are private when the run taking them is.
  const input = /\/agent\/stream\/([^/]+)\/commands$/.exec(path)
  if (input ? server.runs.get(input[1]!)?.private : (JSON.parse(body) as { incognito?: boolean }).incognito === true) return
  violations.push(`${method} ${path} ${body.slice(0, 160)}`)
}

function send(threadId: string, body: { text?: string; incognito?: boolean }, replaces?: string) {
  const thread = server.threads.get(threadId)!
  const runId = `run-${++server.next}`
  const messageId = `message-${server.next}`
  const text = body.text ?? thread.messages.find((m) => m.messageId === replaces)?.text ?? ''
  const run: Run = { private: body.incognito === true, text, finish: () => {}, done: false, inputs: [], thread: threadId }
  server.runs.set(runId, run)
  if (!run.private) {
    if (replaces) {
      const at = thread.messages.findIndex((m) => m.messageId === replaces)
      if (at >= 0) thread.messages.splice(at)
    }
    thread.messages.push({ messageId, role: 'user', text })
    thread.revision += 1
  }
  return { record: { messageId }, run: { runId } }
}

function close(runId: string) {
  const run = server.runs.get(runId)!
  if (run.done) return
  run.done = true
  if (!run.private) {
    const thread = server.threads.get(run.thread)!
    thread.messages.push({ messageId: `reply-${runId}`, role: 'assistant', text: `Re: ${run.text}`, runId })
    thread.revision += 1
  }
  run.finish()
}

async function theorem(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init)
  const { pathname: path, search } = new URL(request.url)
  const method = request.method
  const body = method === 'GET' ? '' : await request.text()
  judge(method, path, body)
  if (search.includes(PRIVATE)) violations.push(`address ${method} ${path}${search}`)
  if (method === 'POST' && body.includes(PRIVATE) && body.includes('"incognito":true')) privateTurns += 1
  const json = () => (body ? (JSON.parse(body) as Record<string, any>) : {})
  if (path.endsWith('/bootstrap')) return Response.json({ csrfToken: 'csrf', tenantId: 't', principalId: 'p' })
  if (path.includes('/incognito/')) {
    if (server.failDelete) {
      server.failDelete = false
      return Response.json({ title: 'no' }, { status: 503 })
    }
    return Response.json({ purged: true })
  }
  let match = /\/runs\/([^/]+)\/(events|cancel|stop)$/.exec(path) ?? /\/agent\/stream\/([^/]+)\/(commands)$/.exec(path)
  if (match) {
    const run = server.runs.get(match[1]!)
    if (!run) return Response.json({ title: 'gone' }, { status: 404 })
    if (match[2] === 'events') {
      const headers = { 'content-type': 'text/event-stream' }
      if (run.done) return new Response(sse(eventsOf(run)), { headers })
      const encoder = new TextEncoder()
      return new Response(new ReadableStream({
        start(controller) {
          const earlier = run.finish
          controller.enqueue(encoder.encode(sse(eventsOf(run).slice(0, 1))))
          run.finish = () => {
            earlier()
            try {
              controller.enqueue(encoder.encode(sse(eventsOf(run).slice(1))))
              controller.close()
            } catch {}
          }
          request.signal.addEventListener('abort', () => { try { controller.close() } catch {} })
        },
      }), { headers })
    }
    if (match[2] === 'commands' && json().command === 'input') {
      const inputId = `input-${++server.next}`
      const status = server.next % 3 === 0 ? 'delivered' : 'not_delivered'
      const part = { type: 'user_input', inputId, text: json().text, status }
      run.inputs.push(part)
      return Response.json({ payload: { part: { ...part, status: 'queued' } }, idempotencyKey: `chat-command:${request.headers.get('Idempotency-Key')}` })
    }
    close(match[1]!)
    return Response.json({ runId: match[1], cancelled: true })
  }
  match = /\/runs\/([^/]+)$/.exec(path)
  if (match) {
    const run = server.runs.get(match[1]!)
    return run
      ? Response.json({ runId: match[1], events: run.done ? eventsOf(run) : [], outcome: run.done ? 'completed' : undefined })
      : Response.json({ title: 'gone' }, { status: 404 })
  }
  match = /\/threads\/([^/]+)\/messages$/.exec(path) ?? /\/messages\/([^/]+)\/(?:retry|edit)$/.exec(path)
  if (match && method === 'POST') {
    const retried = /\/messages\/[^/]+\/(retry|edit)$/.test(path)
    const threadId = retried
      ? [...server.threads].find(([, t]) => t.messages.some((m) => m.messageId === decodeURIComponent(match![1]!)))?.[0]
      : decodeURIComponent(match[1]!)
    if (!threadId || !server.threads.has(threadId)) return Response.json({ title: 'gone' }, { status: 404 })
    const mood = server.mood
    server.mood = undefined
    if (mood === 'fail') return Response.json({ title: 'no', code: 'invalid_chat_request' }, { status: 422 })
    if (mood === 'refuse') return Response.json({ title: 'off', code: 'generative_models_disabled' }, { status: 409 })
    if (mood === 'hold') await new Promise<void>((release) => server.held.push(release))
    const answer = send(threadId, json(), retried ? decodeURIComponent(match[1]!) : undefined)
    if (mood !== 'open') close(answer.run.runId)
    if (mood === 'lose') throw new TypeError('Network disconnected')
    return Response.json(answer, { status: 201 })
  }
  if (path.endsWith('/projects')) return Response.json({ items: [] })
  if (path.endsWith('/threads') && method === 'POST') {
    const id = `thread-${++server.next}`
    server.threads.set(id, { title: 'New chat', revision: 1, messages: [] })
    return Response.json({ record: { threadId: id } }, { status: 201 })
  }
  if (path.endsWith('/threads')) return Response.json({ items: [...server.threads.keys()].map((id) => snapshot(id).thread) })
  match = /\/threads\/([^/]+)$/.exec(path)
  if (match) {
    const id = decodeURIComponent(match[1]!)
    const thread = server.threads.get(id)
    if (!thread) return Response.json({ title: 'gone' }, { status: 404 })
    if (method === 'PATCH') {
      const patch = json()
      if (typeof patch.title === 'string') thread.title = patch.title
      thread.revision += 1
      return Response.json({ record: snapshot(id).thread })
    }
    return Response.json(snapshot(id))
  }
  return Response.json({ title: 'not here' }, { status: 404 })
}

// --- the page ------------------------------------------------------------------
const page = (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM
let restore: Array<() => void> = []
beforeAll(() => {
  page.setURL('http://localhost:3000/')
  const quiet = () => {}
  const spies = [
    spyOn(globalThis, 'fetch').mockImplementation(theorem as typeof fetch),
    spyOn(toastManager, 'add').mockImplementation(() => ''),
    spyOn(console, 'error').mockImplementation(quiet),
    spyOn(console, 'warn').mockImplementation(quiet),
  ]
  restore = spies.map((spy) => () => spy.mockRestore())
})
afterAll(() => {
  for (const undo of restore) undo()
  page.setURL('about:blank')
})

type Handle = {
  aui: AssistantClient
  open: (id: string | undefined) => void
}

async function mount(initial: string | undefined, onThread: (id: string | undefined) => void) {
  const handle = {} as Handle
  function Probe() {
    const aui = useAui()
    const key = useAuiState((s) => s.threadListItem.remoteId ?? s.threadListItem.id)
    useEffect(() => { handle.aui = aui }, [aui])
    return createElement(ThreadHeaderMemoryControls, { threadKey: key })
  }
  function Chat() {
    const [open, setOpen] = useState(initial)
    handle.open = setOpen
    return createElement(TheoremRuntimeProvider, {
      projectId: 'project',
      threadId: open,
      onThreadIdChange: (id) => { setOpen(id); onThread(id) },
      children: createElement(Probe),
    })
  }
  await render(createElement(Chat))
  return handle
}

const tick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

async function sequence(number: number, seed: number) {
  const random = die(seed)
  trace = []
  server.threads.clear()
  server.runs.clear()
  server.held = []
  server.mood = undefined
  server.failDelete = false
  window.sessionStorage.clear()
  useIncognitoMode.setState({ byThread: {}, live: {}, conflicts: {}, movedTo: {} })
  useRunInputs.setState({}, true)

  // A thread with one ordinary exchange, so there is somewhere to go back to.
  server.threads.set('thread-old', { title: 'Old', revision: 2, messages: [
    { messageId: 'old-1', role: 'user', text: 'norm-old' },
    { messageId: 'old-2', role: 'assistant', text: 'Re: norm-old' },
  ] })

  const history: Array<string | undefined> = [undefined]
  let at = 0
  const arrived = (id: string | undefined) => {
    if (history[at] === id) return
    if (history[at] === undefined) history[at] = id
    else history.splice(++at, history.length, id)
  }
  let handle = await mount(undefined, arrived)
  await tick()

  let words = 0
  const item = () => handle.aui.threadListItem().getState()
  const thread = () => handle.aui.thread()
  const state = () => thread().getState()
  const isPrivate = () => isPrivateThread(item().remoteId) || isPrivateThread(item().id)
  const word = () => `${isPrivate() ? PRIVATE : 'norm'}-${number}-${++words}`
  const go = async (to: number) => {
    at = to
    await act(async () => handle.open(history[at]))
  }

  const ops: Record<string, () => unknown> = {
    send: async () => {
      // What was sent, so a run that does nothing cannot pass.
      sent.add(isPrivate() ? 'private' : 'normal')
      const text = word()
      trace.push(`send ${text}`)
      if (state().isRunning) submitRunInput(item().id, text)
      else {
        await act(async () => {
          thread().composer().setText(text)
          thread().composer().send()
        })
      }
    },
    queue: () => { if (state().isRunning) submitRunInput(item().id, word()) },
    draft: async () => { await act(async () => thread().composer().setText(word())) },
    sendDraft: async () => {
      if (!state().isRunning && thread().composer().getState().text.trim())
        await act(async () => thread().composer().send())
    },
    private: async () => { await act(async () => useIncognitoMode.getState().set(item().remoteId ?? item().id, true)) },
    end: async () => {
      server.failDelete = random.chance(0.15)
      await act(async () => { await endIncognito(item().remoteId ?? item().id).catch(() => undefined) })
    },
    back: async () => { if (at > 0) await go(at - 1) },
    forward: async () => { if (at < history.length - 1) await go(at + 1) },
    newChat: async () => {
      if (history[at] === undefined) return
      history.splice(++at, history.length, undefined)
      await act(async () => handle.open(undefined))
    },
    switch: async () => {
      const ids = [...server.threads.keys()]
      history.splice(++at, history.length, random.pick(ids))
      await act(async () => handle.open(history[at]))
    },
    reload: async () => {
      await act(async () => { window.dispatchEvent(new Event('pagehide')) })
      await cleanup()
      useIncognitoMode.setState({ byThread: {}, live: {}, conflicts: {}, movedTo: {} })
      handle = await mount(history[at], arrived)
    },
    regenerate: async () => {
      if (state().isRunning) return
      const replies = state().messages.map((m, i) => [m, i] as const).filter(([m]) => m.role === 'assistant')
      if (!replies.length) return
      const [, index] = random.pick(replies)
      await act(async () => thread().message({ index }).reload())
    },
    retry: async () => {
      const id = item().remoteId
      // Not awaited: its reply may be one being held back.
      if (id) await act(async () => { void retrySavedSend(id).catch(() => undefined) })
      for (const rows of Object.values(useRunInputs.getState()))
        for (const row of rows ?? []) if (row.state === 'failed') retryRunInput(item().id, row.id)
    },
    edit: async () => {
      if (state().isRunning) return
      const asked = state().messages.map((m, i) => [m, i] as const).filter(([m]) => m.role === 'user')
      if (!asked.length) return
      const [message, index] = random.pick(asked)
      await act(async () => {
        const composer = thread().message({ index }).composer()
        composer.beginEdit()
        // Half the edits keep the words and add to them.
        const old = message.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ')
        composer.setText(random.chance(0.5) ? `${old} ${word()}` : word())
        composer.send()
      })
    },
    editOpen: async () => {
      if (state().isRunning) return
      const asked = state().messages.map((m, i) => [m, i] as const).filter(([m]) => m.role === 'user')
      if (!asked.length) return
      const [, index] = random.pick(asked)
      await act(async () => {
        const composer = thread().message({ index }).composer()
        composer.beginEdit()
        composer.setText(word())
      })
    },
    editSend: async () => {
      if (state().isRunning) return
      const index = state().messages.findIndex((_, i) => thread().message({ index: i }).composer().getState().isEditing)
      if (index >= 0) await act(async () => thread().message({ index }).composer().send())
    },
    // The same conversation read back: its messages take the server's ids.
    newIds: async () => {
      const id = item().remoteId
      if (!id || state().isRunning) return
      const stored = await createHistoryAdapter(() => id).load()
      await act(async () => thread().import(stored))
    },
    branch: async () => {
      const index = state().messages.findIndex((m) => m.branchCount > 1)
      if (index >= 0 && !state().isRunning)
        await act(async () => thread().message({ index }).switchToBranch({ position: 'previous' }))
    },
    hold: () => { server.mood = 'hold' },
    open: () => { server.mood = 'open' },
    lose: () => { server.mood = 'lose' },
    fail: () => { server.mood = random.pick(['fail', 'refuse'] as const) },
    release: async () => { await act(async () => server.held.shift()?.()) },
    finish: async () => {
      const running = [...server.runs].find(([, run]) => !run.done)
      if (running) await act(async () => close(running[0]))
    },
    wait: tick,
  }
  // Weighted towards the paths that have leaked: private turns, leaving, and pressing things again.
  const weighted = [
    'send', 'send', 'send', 'send', 'queue', 'draft', 'sendDraft', 'private', 'private', 'private',
    'end', 'end', 'back', 'back', 'forward', 'forward', 'newChat', 'switch', 'reload',
    'regenerate', 'regenerate', 'retry', 'edit', 'edit', 'editOpen', 'editSend', 'branch', 'branch',
    'newIds', 'hold', 'open', 'open', 'lose', 'fail',
    'release', 'finish', 'finish', 'wait', 'wait',
  ]

  const run = async (name: string) => {
    trace.push(name)
    try {
      await ops[name]!()
    } catch (error) {
      // The library refuses some orders (editing a message that has just left).
      // A mistake in this file is not one of them.
      if (error instanceof TypeError || error instanceof ReferenceError) throw error
    }
    await tick()
    for (const storage of [window.sessionStorage, window.localStorage])
      for (const [key, value] of Object.entries(storage))
        if (`${key} ${String(value)}`.includes(PRIVATE)) violations.push(`storage ${key}`)
    if (`${window.location.href} ${document.title}`.includes(PRIVATE))
      violations.push('the page address or title')
  }

  const length = 6 + random.below(12)
  for (let step = 0; step < length && !violations.length; step++) await run(random.pick(weighted))
  // Whatever is still waiting comes back now, and everything is pressed once more.
  for (const name of ['end', 'release', 'finish', 'wait', 'back', 'forward', 'regenerate', 'branch', 'retry', 'editSend', 'sendDraft', 'finish', 'release', 'wait']) {
    if (violations.length) break
    await run(name)
  }
  await cleanup()
}

test(`${SEQUENCES} random orders of actions never write a private word as an ordinary one`, async () => {
  for (let number = 0; number < SEQUENCES; number++) {
    const seed = SEED + number
    await sequence(number, seed)
    if (violations.length) {
      console.log(`sequence ${number} (INCOGNITO_SEED=${seed} INCOGNITO_SEQUENCES=1)\n  ${trace.join('\n  ')}\n  ${violations.join('\n  ')}`)
      break
    }
  }
  expect(violations).toEqual([])
  // Private words did reach the server, as private turns.
  if (SEQUENCES >= 80) {
    expect([...sent].sort()).toEqual(['normal', 'private'])
    expect(privateTurns).toBeGreaterThan(SEQUENCES / 10)
  }
}, 900_000)
