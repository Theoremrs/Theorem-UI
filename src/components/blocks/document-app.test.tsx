import { act } from 'react'
import type { ReactNode } from 'react'
import * as esbuild from 'esbuild-wasm'
import { call, rpcOver, serve } from '@/lib/blocks/sandbox/protocol'
import type {
  DossierState,
  FrameHandoffSnapshot,
  PageMethods,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import { BLOCK_SANDBOX } from '@/lib/blocks/executor'
import * as hosted from '@/lib/blocks/hosted-app'
import { afterEach, expect, spyOn, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import type { TheoremContextReference } from '@theoremharness/sdk'
import { AppDocument } from '@/lib/theorem/apps'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useReciprocalControl } from '@/lib/blocks/reciprocal-control'
import { trackRunningApp } from '@/lib/blocks/running-apps'
import type { FrameConnection } from '@/lib/blocks/executor'
import { useComposerReferences } from '@/components/chat/composer-references'
import { DOSSIER_METADATA } from '@/lib/theorem/app-dossier'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { subscribeProactiveRuns } from '@/lib/theorem/xanadu'
import { useXanaduInstrumentLinks } from '@/lib/theorem/xanadu-instruments'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { connectAppFrame } from '../../../test/blocks/app-frame'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { DocumentAppView } from './document-app'

const originalHosted = hosted.hostedAppDocument

afterEach(cleanup)

const revision = (container: HTMLElement) =>
  container.querySelector('[data-revision]')?.getAttribute('data-revision')

test('the App view identifies its current revision and sends a precise durable reference', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Updated</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const { container } = await render(
    <DocumentAppView app={app} pinnedPosition={1} />,
  )
  await waitFor(() => buttonNamed(container, 'Ask about this App'))
  expect(revision(container)).toBe('2')
  expect(container.textContent).toContain('Changed since this result')
  expect(container.textContent).not.toMatch(/revision \d/i)
  expect(container.querySelector('iframe')).toBeNull()
  await click(buttonNamed(container, 'Ask about this App')!)
  expect(useComposerReferences.getState().take()).toMatchObject([
    {
      location: {
        revision: '2',
        resource: {
          kind: 'graph-object',
          objectId: 'app-document',
          objectType: 'theorem.app',
        },
      },
    },
  ])
})

test('the App view exposes the actual failed save and retry recovers the same document', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const { container } = await render(<DocumentAppView app={app} />)
  await waitFor(() => buttonNamed(container, 'Edit source'))
  const snapshot = app.getSnapshot()!
  store.fail(true)
  await act(() =>
    app.saveSource('<p>Changed</p>', snapshot.revision).catch(() => {}),
  )
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(container.textContent).toContain('Document store unavailable')
  expect(container.textContent).not.toContain('Saved')
  store.fail(false)
  await act(() => app.saveSource('<p>Changed</p>', snapshot.revision))
  await waitFor(() => !container.querySelector('[role="alert"]'))
  expect(revision(container)).toBe('2')
})

test('replacing App source unmounts its old sandbox before granting new capabilities', async () => {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-document', store.api, store.change)
  const original = hosted.hostedAppDocument
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    async (html) => {
      if (html.includes('New source')) await gate
      return original(html, esbuild)
    },
  )
  try {
    const { container } = await render(<DocumentAppView app={app} />)
    await waitFor(() => buttonNamed(container, 'Run App'))
    await click(buttonNamed(container, 'Run App')!)
    const old = await waitFor(() => container.querySelector('iframe'), 10_000)
    expect(old.getAttribute('sandbox')).toBe(BLOCK_SANDBOX)
    await store.remote(
      `<meta name="theorem:uses" content='net("example.com")'><p>New source</p>`,
    )
    await act(() => app.load())
    expect(container.querySelector('iframe')).toBeNull()
    expect(old.isConnected).toBe(false)
    await act(async () => release())
    const next = await waitFor(() => container.querySelector('iframe'), 10_000)
    expect(next.src).not.toBe(old.src)
    await click(buttonNamed(container, 'Stop App')!)
    expect(container.querySelector('iframe')).toBeNull()
  } finally {
    release()
    compile.mockRestore()
  }
}, 20_000)

for (const failed of [false, true]) {
  test(`App Ask refuses ${failed ? 'failed' : 'in-flight'} state and drops dirty selection after save`, async () => {
    useComposerReferences.getState().take()
    const store = await appDocumentFixture()
    await store.remote(
      `<meta name="theorem:uses" content='state("rows")'><p>Stateful</p>`,
    )
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const revise = store.api.revise
    store.api.revise = async (request) => {
      await gate
      return revise(request)
    }
    store.fail(failed)
    const app = new AppDocument('app-document', store.api, store.change)
    const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
      (html) => originalHosted(html, esbuild),
    )
    let close = () => {}
    try {
      const { container } = await render(<DocumentAppView app={app} />)
      await waitFor(() => buttonNamed(container, 'Run App'))
      await click(buttonNamed(container, 'Run App')!)
      const connected = await connectAppFrame(container)
      close = connected.close
      const select = (text: string) =>
        act(() =>
          call<PageMethods, 'frame.selection'>(
            connected.rpc,
            'frame.selection',
            { text, rowId: 'row' },
          ),
        )
      await select('Saved row')
      expect(buttonNamed(container, 'Ask about selection')).toBeDefined()
      let saving!: Promise<unknown>
      await act(async () => {
        saving = call<PageMethods, 'state.set'>(connected.rpc, 'state.set', {
          name: 'rows',
          key: 'row',
          value: 'Unsaved row',
        }).catch(() => undefined)
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      expect(buttonNamed(container, 'Ask about selection')).toBeUndefined()
      await select('Unsaved row')
      if (failed) {
        await act(async () => {
          release()
          await saving
        })
        await waitFor(() => buttonNamed(container, 'Retry save'))
      }
      const ask = buttonNamed(container, /Ask about/)!
      expect(ask.disabled).toBe(true)
      expect(container.textContent).toContain(
        'Save the App changes before asking',
      )
      await click(ask)
      expect(useComposerReferences.getState().take()).toEqual([])
      if (failed) {
        store.fail(false)
        await click(buttonNamed(container, 'Retry save')!)
      } else {
        await act(async () => {
          release()
          await saving
        })
      }
      await waitFor(() => !buttonNamed(container, /Ask about/)!.disabled)
      expect(buttonNamed(container, 'Ask about selection')).toBeUndefined()
      await click(buttonNamed(container, 'Ask about this App')!)
      const [reference] = useComposerReferences.getState().take()
      expect(reference).toMatchObject({ location: { revision: '3' } })
      expect(reference?.excerpt).toBeUndefined()
      await select('Saved updated row')
      await click(buttonNamed(container, 'Ask about selection')!)
      expect(useComposerReferences.getState().take()[0]).toMatchObject({
        location: { revision: '3' },
        excerpt: JSON.stringify({
          selection: { text: 'Saved updated row', rowId: 'row' },
        }),
      })
    } finally {
      release()
      close()
      compile.mockRestore()
    }
  }, 20_000)
}

// The page's conversation, as an App's dossier reaches it in a test: one thread,
// whose turn the test runs and ends, recording what the App sent. assistant-ui's
// external-store runtime is what the transcript's App mounts against in the app.
const NO_TURN: ThreadMessageLike[] = []

function Conversation({
  threadId,
  running,
  sent,
  children,
}: {
  threadId: string
  running: boolean
  sent: Array<AppendMessage>
  children: ReactNode
}) {
  const runtime = useExternalStoreRuntime({
    messages: NO_TURN,
    isRunning: running,
    onNew: async (message: AppendMessage) => {
      sent.push(message)
    },
    convertMessage: (item: ThreadMessageLike) => item,
    adapters: { threadList: { threadId } },
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>
  )
}

type Frame = Awaited<ReturnType<typeof connectAppFrame>>

/** The App's own account of its questions, as its frame reads it. */
const watch = (frame: Frame) =>
  call<PageMethods, 'dossier.watch'>(frame.rpc, 'dossier.watch', {})

/** What the App is told of its questions, once it says `want`. */
async function untilWatched(
  frame: Frame,
  want: (state: DossierState) => boolean,
): Promise<DossierState> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const state = await watch(frame)
    if (want(state)) return state
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  }
  throw new Error("the App was never told what the test asked it to hold")
}

const letRun = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

/** What the dossier writes on the conversation, as the test reads it back. */
type Sent = {
  content: ReadonlyArray<{ type: string; text?: string }>
  metadata?: { custom?: Record<string, unknown> }
  runConfig?: { custom?: Record<string, unknown> }
}

const sentAs = (message: AppendMessage) => message as unknown as Sent

const askedText = (message: AppendMessage) =>
  sentAs(message)
    .content.flatMap((part) => (part.type === 'text' && part.text ? [part.text] : []))
    .join('\n\n')

const askedReferences = (message: AppendMessage) =>
  (sentAs(message).runConfig?.custom?.theoremContextReferences ??
    []) as TheoremContextReference[]

const heldOf = (state: DossierState) =>
  state.messages.filter((message) => message.queued)

/** The App, mounted inside a conversation whose turn the test drives. */
async function appInConversation(
  app: AppDocument,
  sent: Array<AppendMessage>,
  { threadId = 'thread-a', running = true } = {},
) {
  const view = await render(
    <Conversation threadId={threadId} running={running} sent={sent}>
      <DocumentAppView app={app} initiallyRunning />
    </Conversation>,
  )
  return { view, frame: await connectAppFrame(view.container) }
}

test('questions held while the turn runs survive the revision flip and go, in order, when it ends', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const asked = await appInConversation(app, sent)
    frames.push(asked.frame)
    const askedRevision = app.getSnapshot()!.revision.position
    for (const text of ['Why is the top row red?', 'Add a column for price']) {
      await call<PageMethods, 'dossier.ask'>(asked.frame.rpc, 'dossier.ask', {
        text,
        context: {},
      })
    }
    // Asking while the turn runs holds the questions: it does not stop the turn.
    expect(sent).toEqual([])

    // The agent adds a revision in a new message. The transcript's old card flips
    // to latest=false and its App view unmounts; the new message mounts a fresh
    // view of the same App in the same conversation.
    await store.remote('<p>Shortlist, revised</p>')
    await asked.view.unmount()
    const flip = await appInConversation(app, sent)
    frames.push(flip.frame)

    // What one mount was holding belongs to the App and its conversation, so the
    // next mount still has it: it shows them as held, in the order they were asked.
    const held = await untilWatched(flip.frame, (state) => heldOf(state).length === 2)
    expect(heldOf(held).map((message) => message.text)).toEqual([
      'Why is the top row red?',
      'Add a column for price',
    ])

    // The turn ends: they go, in order, each naming the revision it was asked
    // about rather than the one the new mount shows.
    await flip.view.rerender(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <DocumentAppView app={app} initiallyRunning />
      </Conversation>,
    )
    await waitFor(() => (sent.length === 2 ? sent : null))
    expect(sent.map(askedText)).toEqual([
      'Why is the top row red?',
      'Add a column for price',
    ])
    for (const message of sent)
      expect(sentAs(message).metadata?.custom?.[DOSSIER_METADATA]).toMatchObject({
        documentId: 'app-document',
      })
    expect(
      sent.map((message) => askedReferences(message)[0]?.location.revision),
    ).toEqual([String(askedRevision), String(askedRevision)])
    // Gone, so nothing is left held.
    const after = await untilWatched(flip.frame, (state) => heldOf(state).length === 0)
    expect(after.messages).toEqual([])
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('a question asked in one conversation is never sent to another: it waits for the one it was asked in', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const asked = await appInConversation(app, sent)
    frames.push(asked.frame)
    await call<PageMethods, 'dossier.ask'>(asked.frame.rpc, 'dossier.ask', {
      text: 'Why is the top row red?',
      context: {},
    })
    expect(sent).toEqual([])

    // The old view unmounts as the revision flip takes it, and the App is next
    // open in a different conversation, whose turn has ended.
    await asked.view.unmount()
    const elsewhere = await appInConversation(app, sent, { threadId: 'thread-b' })
    frames.push(elsewhere.frame)
    await letRun()
    // It is not this conversation's question: nothing goes here, and this App
    // view does not show it as one of its own.
    expect(sent).toEqual([])
    expect(heldOf(await watch(elsewhere.frame))).toEqual([])

    // The conversation it was asked in is open again: now it goes, there.
    await elsewhere.view.rerender(
      <Conversation threadId="thread-a" running={true} sent={sent}>
        <DocumentAppView app={app} initiallyRunning />
      </Conversation>,
    )
    const waiting = await untilWatched(elsewhere.frame, (state) => heldOf(state).length === 1)
    expect(heldOf(waiting).map((message) => message.text)).toEqual([
      'Why is the top row red?',
    ])
    await elsewhere.view.rerender(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <DocumentAppView app={app} initiallyRunning />
      </Conversation>,
    )
    const [one] = await waitFor(() => (sent.length === 1 ? sent : null))
    expect(askedText(one!)).toBe('Why is the top row red?')
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('two views of one App in one conversation send a held question once', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  // The transcript's card and the dock's panel are one App in one conversation,
  // under one runtime, so the turn ending commits both of them together.
  const sent: Array<AppendMessage> = []
  const bothViews = (
    running: boolean,
  ) => (
    <Conversation threadId="thread-a" running={running} sent={sent}>
      <div data-slot="card">
        <DocumentAppView app={app} initiallyRunning />
      </div>
      <div data-slot="panel">
        <DocumentAppView app={app} initiallyRunning />
      </div>
    </Conversation>
  )
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const view = await render(bothViews(true))
    const inCard = await connectAppFrame(
      view.container.querySelector('[data-slot="card"]') as HTMLElement,
    )
    const inPanel = await connectAppFrame(
      view.container.querySelector('[data-slot="panel"]') as HTMLElement,
    )
    frames.push(inCard, inPanel)
    // Asked from one of them, and held there.
    await call<PageMethods, 'dossier.ask'>(inCard.rpc, 'dossier.ask', {
      text: 'Why is the top row red?',
      context: {},
    })
    expect(sent).toEqual([])
    // The turn ends: both views drain in the same commit, and it goes once.
    await view.rerender(bothViews(false))
    await letRun()
    expect(sent).toHaveLength(1)
    expect(askedText(sent[0]!)).toBe('Why is the top row red?')
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('a question that cannot be sent stays, marked with why, through every remount of the App', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  // A subject that cannot fit the reference's limit: the question is asked of a
  // source whose commit is larger than a reference may hold.
  const context = {
    subject: {
      kind: 'source',
      source: { kind: 'commit', repository: 'r', commit: 'c'.repeat(9_000) },
    },
  }
  try {
    const asked = await appInConversation(app, sent)
    frames.push(asked.frame)
    await call<PageMethods, 'dossier.ask'>(asked.frame.rpc, 'dossier.ask', {
      text: 'What broke in this commit?',
      context,
    })
    expect(sent).toEqual([])

    // The revision flip: a fresh view, same conversation and App, now idle.
    await asked.view.unmount()
    const first = await appInConversation(app, sent, { running: false })
    frames.push(first.frame)
    const refusedState = await untilWatched(
      first.frame,
      (state) => state.messages.some((message) => message.undelivered !== undefined),
    )
    // Nothing vanished and nothing was sent: it is kept, with why it could not go.
    expect(sent).toEqual([])
    const [refused] = refusedState.messages
    expect(refusedState.messages).toHaveLength(1)
    expect(refused?.text).toBe('What broke in this commit?')
    expect(refused?.role).toBe('user')
    expect(refused?.status).toBe('incomplete')
    expect(refused?.undelivered).toContain('more than the 8192')
    expect(refused?.queued).toBeUndefined()

    // Another flip: still there, still marked, still not sent again.
    await first.view.unmount()
    const second = await appInConversation(app, sent, { running: false })
    frames.push(second.frame)
    await letRun()
    const keptState = await watch(second.frame)
    expect(sent).toEqual([])
    expect(keptState.messages).toHaveLength(1)
    const [kept] = keptState.messages
    expect(kept?.text).toBe('What broke in this commit?')
    expect(kept?.status).toBe('incomplete')
    expect(kept?.undelivered).toContain('more than the 8192')
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

const reportCases = {
  refreshRun: 'accepts a started run during token refresh',
  refreshFinding: 'preserves a finding during token refresh',
  refreshSelection: 'owns selections and reports made during token refresh',
  refreshOther: 'drops waiting reports when token refresh changes account',
  refreshRotate: 'keeps a finding and watch through credential rotation',
  refreshReturn: 'pins a finding after returning with a new credential',
  refreshOldSelect: 'uses a new report after the selection expires',
  refreshNewSelect: 'uses a new selection without expired observation evidence',
  refreshBoth: 'uses only a new selection after both sources expire',
  refreshCombined: 'keeps both sources through a credential rotation',
  refreshSignOut: 'retires the finding after signing out and back in',
  refreshPage: 'keeps findings but ends consent on return from history',
  refreshHeld: 'blocks standalone investigation when the user stays after an account change',
  replayPin: 'a lost pin acknowledgement cannot recreate a placement after undo',
  refreshBackground: 'retains selections and receipts silently when background verification fails',
  refreshRetry: 'keeps the finding and its key after temporary verification failure',
  refreshSwitch: 'blocks the finding if another account returns after temporary failure',
  refreshLeave: 'revokes reports on sign-out during token refresh',
  refreshRace: 'waits when token refresh overtakes dispatch',
  refreshConcurrent: 'shares token refresh for concurrent refusals',
  delivery: 'changes delivery without changing who reported the observation',
  accepted: 'accepts a started run after switching off',
  retry: 'rechecks consent on retry',
  selection: 'refuses stale selections and pins while navigation is held',
  evaluation: 'holds hypothesis evaluation to the receipt owner',
  dispatch: 'checks consent before first dispatch',
  changed: 'ignores a started run after switching accounts',
} as const

for (const [scenario, title] of Object.entries(reportCases)) {
  test('Auto-discuss ' + title, () => exerciseReport(scenario), 30_000)
}

async function exerciseReport(scenario: string) {
  const store = await appDocumentFixture()
  const app = new AppDocument('app-observe', store.api, store.change)
  const page = (
    window as unknown as { happyDOM: { setURL: (url: string) => void } }
  ).happyDOM
  const previous = window.location.href
  page.setURL('https://theorem.test/')
  const previousLinks = useXanaduInstrumentLinks.getState().links
  const threadId = useArtifactView.getState().threadId
  useArtifactView.setState({ threadId: 'thread-observe' })
  const posts: Array<Record<string, unknown>> = []
  const runs: string[] = []
  const unsubscribe = subscribeProactiveRuns((id) => runs.push(id))
  let person = 1
  let refreshCount = 0
  let unavailable = false
  let resume!: () => void
  const refreshGate = new Promise<void>((resolve) => {
    resume = resolve
  })
  const keys: Array<string | null> = []
  let signedOut = false
  const tokens: Array<string | null> = []
  let changeAccount = false
  let delayResponse = false
  let retry = false
  let finish!: () => void
  const response = new Promise<void>((resolve) => {
    finish = resolve
  })
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const snapshots: Array<{ label: string; excerpt: string; rowId?: string; state?: unknown }> = []
  const storeReport = async (_p: unknown, req: Request) => {
    const body = (await req.json()) as Record<string, unknown>
    tokens.push(req.headers.get('X-CSRF-Token'))
    posts.push(body)
    keys.push(req.headers.get('Idempotency-Key'))
    if (scenario === 'refreshConcurrent' && posts.length <= 2)
      return new Response(null, { status: 403 })
    if (delayResponse) await response
    if (retry) {
      retry = false
      return new Response(null, { status: 403 })
    }
    if (changeAccount) {
      changeAccount = false
      if (scenario === 'delivery') signedOut = true
      else person++
      return new Response(null, { status: 403 })
    }
    const proactiveRunId =
      body.delivery === 'proactive_turn' ? 'run-1' : undefined
    return {
      record: { ...body, observationId: 'obs-1', proactiveRunId },
      records: [],
    }
  }
  const restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': async () => {
      await gate
      if (signedOut) return new Response(null, { status: 401 })
      if (scenario.startsWith('refresh') && refreshCount++ > 0) {
        await refreshGate
        if (unavailable)
          return new Response(null, { status: 503 })
        if (scenario === 'refreshLeave')
          return new Response(null, { status: 401 })
      }
      return {
        tenantId: 't1',
        principalId: String(person),
        ...(['refreshRotate', 'refreshReturn', 'refreshCombined'].includes(scenario) ? { personKey: 'sha256:' + 'a'.repeat(64) } : {}),
        csrfToken: 'csrf-' + person,
      }
    },
    'GET /api/xanadu/v1/threads/:threadId/hypotheses': () => ({
      hypotheses: [{ hypothesisId: 'h1', claim: 'Heat rises', revision: 1 }],
    }),
    'PATCH /api/xanadu/v1/hypotheses/:id': storeReport,
    'POST /api/xanadu/v1/threads/:threadId/observations': storeReport,
    'POST /api/xanadu/v1/threads/:threadId/experiments': storeReport,
    'POST /api/xanadu/v1/placements': async (_p, req) => {
      tokens.push(req.headers.get('X-CSRF-Token'))
      snapshots.push((await req.json()).selectionSnapshot)
      if (scenario === 'replayPin') {
        keys.push(req.headers.get('Idempotency-Key'))
        if (snapshots.length === 1) return new Response(null, { status: 503 })
        return { record: {}, replayed: keys.at(-1) === keys.at(-2) }
      }
      return { record: {} }
    },
    'POST /api/xanadu/v1/activities/from-resource': async (_p, req) => {
      snapshots.push((await req.json()).selectionSnapshot)
      return { record: { discussion: { thread: { threadId: 'started' } } } }
    },
  })
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation(
    (html) => originalHosted(html, esbuild),
  )
  let frame: Frame | undefined
  try {
    const view = await render(
      <QueryClientProvider client={new QueryClient()}>
        <Conversation threadId="thread-a" running={false} sent={[]}>
          <DocumentAppView app={app} initiallyRunning />
        </Conversation>
      </QueryClientProvider>,
    )
    const mounted = { view, frame: await connectAppFrame(view.container) }
    frame = mounted.frame
    const { container } = mounted.view
    const toggle = () =>
      click(container.querySelector('[data-action="toggle-proactive-watch"]')!)
    const report = async (delivery: 'proactive_turn' | 'context_only') => {
      await act(async () => {
        const reply = await call<PageMethods, 'frame.observe'>(
          mounted.frame.rpc,
          'frame.observe',
          { kind: 'parameter_change', summary: 'Heat increased', delivery },
        )
        expect(reply.accepted).toBe(true)
      })
      return posts.at(-1)!
    }
    const origin = {
      actorKind: 'sandbox_app',
      warrant: 'app_reported',
      untrustedSandboxOrigin: true,
      summary: 'Heat increased',
    }
    const denied = () =>
      call<PageMethods, 'frame.observe'>(mounted.frame.rpc, 'frame.observe', {
        kind: 'parameter_change',
        summary: 'Account refresh',
        state: { oldAccount: 42 },
        delivery: 'proactive_turn',
      })
    const experiments = () =>
      call<PageMethods, 'experiments.record'>(
        mounted.frame.rpc,
        'experiments.record',
        {
          entries: [{ inputs: { heat: 4 }, outputs: { cost: 3 } }],
        },
      )
    if (scenario !== 'delivery') {
      release()
      await toggle()
      if (scenario.startsWith('refresh')) {
        const client = await import('@/lib/theorem/client')
        const { recordEnvironmentObservation } =
          await import('@/lib/theorem/xanadu')
        const send = (summary: string) =>
          recordEnvironmentObservation(
            'thread-observe',
            {
              source: {
                resource: {
                  kind: 'graph-object',
                  objectId: app.documentId,
                  objectType: 'theorem.app',
                },
              },
              kind: 'parameter_change',
              summary,
              delivery: 'context_only',
            },
            client.captureReportOwner(),
          )
        if (scenario === 'refreshConcurrent') {
          const both = Promise.all([send('First'), send('Second')])
          await waitFor(() => posts.length === 2 && refreshCount >= 2)
          await letRun()
          resume()
          expect((await both).map((r) => r?.record.summary).sort()).toEqual([
            'First',
            'Second',
          ])
          expect(refreshCount).toBe(2)
          expect(keys.slice(2).sort()).toEqual(keys.slice(0, 2).sort())
          expect(new Set(keys).size).toBe(2)
          return
        }
        if (scenario === 'refreshRace') {
          const pending = send('Overtaken')
          const refresh = client.bootstrap(true)
          await letRun()
          expect(posts).toHaveLength(0)
          resume()
          await refresh
          expect((await pending)?.record.summary).toBe('Overtaken')
          expect(posts).toHaveLength(1)
          return
        }
        if (scenario === 'refreshHeld') {
          resume()
          person++
          await act(async () => {
            await expect(client.bootstrap(true)).rejects.toThrow('Reload this page')
          })
          await click(buttonNamed(container, 'Start investigation')!)
          await waitFor(() => container.textContent.includes('Reload this page'))
          expect(await denied()).toEqual({ accepted: false })
          expect(snapshots).toHaveLength(0)
          expect(posts).toHaveLength(0)
          expect(refreshCount).toBe(2)
          return
        }
        delayResponse = scenario === 'refreshRun'
        const pending = denied()
        await waitFor(() => posts.length === 1)
        if (!delayResponse) await pending
        if (['refreshOldSelect', 'refreshNewSelect', 'refreshBoth', 'refreshCombined'].includes(scenario)) {
          const select = (row: string) => act(() =>
            call<PageMethods, 'frame.selection'>(mounted.frame.rpc, 'frame.selection', {
              text: row + ' row', rowId: row, state: { row },
            }),
          )
          if (scenario !== 'refreshNewSelect') await select('old')
          await click(buttonNamed(container, 'Preserve finding')!)
          await waitFor(() => buttonNamed(container, 'Pin to activity'))
          resume()
          const rotate = scenario === 'refreshCombined'
          await act(async () => {
            if (rotate) person++
            else {
              signedOut = true
              await expect(client.bootstrap(true)).rejects.toThrow()
              signedOut = false
            }
            await client.bootstrap(true)
          })
          if (!rotate) {
            expect(buttonNamed(container, 'Ask about selection')).toBeUndefined()
            expect(buttonNamed(container, 'Ask about this App')).toBeDefined()
            expect(buttonNamed(container, 'Pin to activity')).toBeUndefined()
            expect(buttonNamed(container, 'Preserve finding')).toBeUndefined()
            expect(container.textContent).toContain('Report the finding again')
          }
          const freshReport = scenario === 'refreshOldSelect'
          if (freshReport) await report('context_only')
          else if (!rotate) await select('new')
          expect(container.textContent).not.toContain('Report the finding again')
          expect(Boolean(buttonNamed(container, 'Ask about selection'))).toBe(!freshReport)
          const before = posts.length
          await click(buttonNamed(container, 'Preserve finding')!)
          await waitFor(() => posts.length === before + 1)
          const finding = posts.at(-1)!
          const state = rotate ? { oldAccount: 42, row: 'old' } : freshReport ? undefined : { row: 'new' }
          expect(finding.summary).toBe(rotate ? 'Account refresh' : freshReport ? 'Heat increased' : 'new row')
          expect(finding.state).toEqual(state)
          expect((finding.evidence as { inputSnapshot?: unknown } | undefined)?.inputSnapshot).toEqual(state)
          expect(tokens.at(-1)).toBe('csrf-' + person)
          await waitFor(() => buttonNamed(container, 'Pin to activity'))
          await click(buttonNamed(container, 'Pin to activity')!)
          await waitFor(() => snapshots.length === 1)
          expect(snapshots[0]?.excerpt).toBe('App-reported finding: ' + String(finding.summary))
          const row = rotate ? 'old' : freshReport ? undefined : 'new'
          expect(snapshots[0]?.rowId).toBe(row)
          expect(snapshots[0]?.state).toEqual(state)
          act(() => useXanaduInstrumentLinks.setState({ links: {} }))
          await click(buttonNamed(container, 'Start investigation')!)
          await waitFor(() => snapshots.length === 2)
          expect(snapshots[1]?.excerpt).toBe('App-reported: ' + (row ? row + ' row' : 'Heat increased'))
          expect(snapshots[1]?.state).toEqual(row ? { row } : undefined)
          return
        }
        if (['refreshPage', 'refreshRotate', 'refreshReturn', 'refreshSignOut'].includes(scenario)) {
          await click(buttonNamed(container, 'Preserve finding')!)
          await waitFor(() => buttonNamed(container, 'Pin to activity'))
          resume()
          if (scenario === 'refreshSignOut') {
            await act(async () => {
              signedOut = true
              await expect(client.bootstrap(true)).rejects.toThrow()
              signedOut = false
              await client.bootstrap(true)
            })
            expect(container.textContent).toContain('Report the finding again')
            expect(buttonNamed(container, 'Pin to activity')).toBeUndefined()
            expect(buttonNamed(container, 'Preserve finding')).toBeUndefined()
            await report('context_only')
            expect(container.textContent).not.toContain('Report the finding again')
            expect(buttonNamed(container, 'Preserve finding')).toBeDefined()
            return
          }
          if (scenario !== 'refreshPage') person++
          await act(async () => {
            if (scenario === 'refreshRotate') await client.bootstrap(true)
            else {
              window.dispatchEvent(new Event('pagehide'))
              window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
              await client.bootstrap()
            }
          })
          expect(buttonNamed(container, scenario === 'refreshRotate'
            ? 'Auto-discuss: on' : 'Auto-discuss changes')).toBeDefined()
          await click(buttonNamed(container, 'Pin to activity')!)
          await waitFor(() => snapshots.length === 1)
          await click(buttonNamed(container, 'Preserve finding')!)
          await waitFor(() => posts.length === 3)
          expect(tokens.slice(-2)).toEqual(['csrf-' + person, 'csrf-' + person])
          expect(posts.at(-1)?.kind).toBe('finding_preserved')
          return
        }
        if (scenario === 'refreshBackground') {
          await click(buttonNamed(container, 'Preserve finding')!)
          const receipt = () => container.querySelector('[data-slot="finding-preserved-receipt"]')
          await waitFor(receipt)
          await act(() => call<PageMethods, 'frame.selection'>(
            mounted.frame.rpc, 'frame.selection', { text: 'Previous row', rowId: 'old' },
          ))
          unavailable = true
          const refresh = client.bootstrap(true).catch(() => undefined)
          await waitFor(() => refreshCount === 2)
          const background = experiments()
          await letRun()
          resume()
          await refresh
          expect(await background).toEqual({ recorded: 0 })
          expect(posts).toHaveLength(2)
          expect(receipt()).toBeTruthy()
          expect(buttonNamed(container, 'Ask about selection')).toBeTruthy()
          expect(container.textContent).not.toMatch(/try again/i)
          const select = container.querySelector<HTMLSelectElement>(
            '[aria-label="Link finding to hypothesis"]',
          )!
          await act(async () => {
            select.value = 'h1'
            select.dispatchEvent(new Event('change', { bubbles: true }))
          })
          for (const action of ['Apply', 'Pin to activity', 'Start investigation']) {
            const count = refreshCount
            await click(buttonNamed(container, action)!)
            await waitFor(() => refreshCount > count)
            await letRun()
            expect(container.textContent).toMatch(/try again/i)
            expect(buttonNamed(container, action)?.disabled).toBe(false)
          }
          expect(snapshots).toHaveLength(0)
          expect(posts).toHaveLength(2)
          unavailable = false
          person++
          await act(async () => { await expect(client.bootstrap(true)).rejects.toThrow('Reload this page') })
          expect(buttonNamed(container, 'Pin to activity')).toBeUndefined()
          expect(snapshots).toHaveLength(0)
          return
        }
        if (scenario === 'refreshRetry' || scenario === 'refreshSwitch') {
          // A mounted canvas may also check the account on focus. Keep the
          // outage in effect until the person actually retries the finding.
          unavailable = true
          retry = true
          await click(buttonNamed(container, 'Preserve finding')!)
          await waitFor(() => refreshCount === 2)
          resume()
          await letRun()
          expect(container.textContent).toMatch(/try again/i)
          await act(async () => { window.dispatchEvent(new Event('focus')) })
          await letRun()
          expect(container.textContent).toMatch(/try again/i)
          expect(posts).toHaveLength(2)
          expect(client.captureReportOwner()?.owner.principalId).toBe('1')
          const beforeRetry = refreshCount
          unavailable = false
          if (scenario === 'refreshSwitch') person++
          await click(buttonNamed(container, 'Preserve finding')!)
          await letRun()
          expect(refreshCount).toBe(beforeRetry + 1)
          if (scenario === 'refreshSwitch') {
            expect(posts).toHaveLength(2)
            expect(client.captureReportOwner()).toBeUndefined()
          } else {
            expect(posts).toHaveLength(3)
            expect(keys[2]).toBe(keys[1])
            expect(container.textContent).not.toMatch(/try again/i)
          }
          return
        }
        const refreshing = client.bootstrap(true).catch(() => undefined)
        await waitFor(() => refreshCount === 2)
        if (delayResponse) {
          finish()
          expect(await pending).toEqual({ accepted: true })
          expect(runs).toEqual(['thread-observe'])
          resume()
          await refreshing
          return
        }
        if (scenario === 'refreshSelection') {
          await act(() =>
            call<PageMethods, 'frame.selection'>(
              mounted.frame.rpc,
              'frame.selection',
              { text: 'New row', rowId: 'r' },
            ),
          )
          const during = denied()
          await letRun()
          expect(posts).toHaveLength(1)
          resume()
          await refreshing
          expect(await during).toEqual({ accepted: true })
          expect(Boolean(buttonNamed(container, 'Preserve finding'))).toBe(true)
          return
        }
        await click(buttonNamed(container, 'Preserve finding')!)
        expect(posts).toHaveLength(1)
        expect(client.captureReportOwner()?.owner.principalId).toBe('1')
        if (scenario === 'refreshOther') person++
        await act(async () => {
          resume()
          await refreshing
        })
        await letRun()
        if (scenario === 'refreshFinding') {
          expect(posts.at(-1)?.kind).toBe('finding_preserved')
        } else {
          expect(posts).toHaveLength(1)
          expect(client.captureReportOwner()).toBeUndefined()
          expect(buttonNamed(container, 'Auto-discuss changes')).toBeDefined()
        }
        return
      }
      if (scenario === 'dispatch') {
        const { captureReportOwner } = await import('@/lib/theorem/client')
        const { recordEnvironmentObservation } =
          await import('@/lib/theorem/xanadu')
        const owner = captureReportOwner()!
        let enabled = true
        const pending = recordEnvironmentObservation(
          'thread-observe',
          {
            source: {
              resource: {
                kind: 'graph-object',
                objectId: app.documentId,
                objectType: 'theorem.app',
              },
            },
            kind: 'parameter_change',
            summary: 'Heat increased',
            delivery: 'proactive_turn',
          },
          owner,
          { owner: owner.owner, isCurrent: () => enabled },
        )
        enabled = false
        expect(await pending).toBeDefined()
        expect(posts[0]?.delivery).toBe('safe_checkpoint')
        expect(posts[0]?.ownerProactiveWatch).toBeUndefined()
        return
      }
      if (
        scenario === 'accepted' ||
        scenario === 'retry' ||
        scenario === 'changed'
      ) {
        delayResponse = true
        retry = scenario === 'retry'
        const pending = denied()
        await waitFor(() => posts.length === 1)
        expect(posts[0]?.ownerProactiveWatch).toBe(true)
        if (scenario === 'changed') {
          person++
          const client = await import('@/lib/theorem/client')
          await act(async () => {
            await expect(client.bootstrap(true)).rejects.toThrow('Reload this page')
          })
          finish()
          expect(await pending).toEqual({ accepted: false })
          expect(runs).toEqual([])
          return
        }
        await toggle()
        finish()
        expect(await pending).toEqual({ accepted: true })
        if (scenario === 'accepted') {
          expect(runs).toEqual(['thread-observe'])
        } else {
          expect(posts).toHaveLength(2)
          expect(posts[1]?.delivery).toBe('safe_checkpoint')
          expect(posts[1]?.ownerProactiveWatch).toBeUndefined()
          expect(runs).toEqual([])
        }
        return
      }
      await report('context_only')
      await click(buttonNamed(container, 'Preserve finding')!)
      await waitFor(() =>
        container.querySelector('[data-slot="finding-preserved-receipt"]'),
      )
      if (scenario === 'replayPin') {
        await click(buttonNamed(container, 'Pin to activity')!)
        await waitFor(() => container.textContent.includes('Try again'))
        // The first request committed and the person undid it in activity.
        await click(buttonNamed(container, 'Pin to activity')!)
        await waitFor(() => buttonNamed(container, 'Pin request already processed'))
        expect(keys.at(-1)).toBe(keys.at(-2))
        expect(buttonNamed(container, 'Pinned')).toBeUndefined()
        return
      }
      changeAccount = true
      if (scenario === 'evaluation') {
        const select = container.querySelector<HTMLSelectElement>(
          '[aria-label="Link finding to hypothesis"]',
        )!
        await act(async () => {
          select.value = 'h1'
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await click(buttonNamed(container, 'Apply')!)
        await waitFor(() => !changeAccount)
        await letRun()
        expect(posts.filter((body) => body.evaluateFinding)).toHaveLength(1)
        return
      }
      await act(() =>
        call<PageMethods, 'frame.selection'>(
          mounted.frame.rpc,
          'frame.selection',
          { text: 'Previous row', rowId: 'old' },
        ),
      )
      expect(buttonNamed(container, 'Ask about selection')).toBeDefined()
      await act(async () => {
        expect(await denied()).toEqual({ accepted: false })
      })
      const before = posts.length
      expect(buttonNamed(container, 'Preserve finding')).toBeUndefined()
      expect(buttonNamed(container, 'Pin to activity')).toBeUndefined()
      await letRun()
      expect(posts).toHaveLength(before)
      expect(snapshots).toHaveLength(0)
      return
    }
    expect(await denied()).toEqual({ accepted: false })
    expect(await experiments()).toEqual({ recorded: 0 })
    expect(posts).toEqual([])
    await toggle()
    expect(
      container
        .querySelector('[data-action="toggle-proactive-watch"]')
        ?.getAttribute('aria-busy'),
    ).toBe('true')
    await toggle()
    release()
    await act(async () => {
      const { bootstrap } = await import('@/lib/theorem/client')
      await bootstrap()
    })
    expect(buttonNamed(container, 'Auto-discuss changes')).toBeDefined()
    const first = await report('proactive_turn')
    expect(first).toMatchObject({ ...origin, delivery: 'safe_checkpoint' })
    expect(first.ownerProactiveWatch).toBeUndefined()
    await toggle()
    expect(await report('proactive_turn')).toMatchObject({
      ...origin,
      ownerProactiveWatch: true,
      delivery: 'proactive_turn',
    })
    expect(await report('context_only')).toMatchObject({
      ...origin,
      ownerProactiveWatch: true,
      delivery: 'context_only',
    })
    await toggle()
    expect(runs).toEqual(['thread-observe'])
    const last = await report('proactive_turn')
    expect(last).toMatchObject({ ...origin, delivery: 'safe_checkpoint' })
    expect(last.ownerProactiveWatch).toBeUndefined()

    await click(buttonNamed(container, 'Preserve finding')!)
    const receipt = await waitFor(() =>
      container.querySelector('[data-slot="finding-preserved-receipt"]'),
    )
    expect(posts.at(-1)).toMatchObject({
      ...origin,
      kind: 'finding_preserved',
      delivery: 'context_only',
    })
    expect(receipt.textContent).toContain('App-reported')
    await click(buttonNamed(container, 'Cite finding')!)
    expect(useComposerReferences.getState().take().at(-1)?.label).toContain(
      'App-reported finding',
    )

    await click(buttonNamed(container, 'Pin to activity')!)
    await waitFor(() => buttonNamed(container, 'Pinned'))
    act(() => useXanaduInstrumentLinks.setState({ links: {} }))
    await click(buttonNamed(container, 'Start investigation')!)
    await waitFor(() => snapshots.length === 2)
    for (const snapshot of snapshots) {
      expect(snapshot.label).toContain('App-reported')
      expect(snapshot.excerpt).toContain('App-reported')
      expect(snapshot.excerpt).toContain('Heat increased')
    }

    // Theo changed the control. The App supplied its resulting label and value.
    act(() => {
      useReciprocalControl.getState().recordReceipt({
        id: 'observed-control',
        documentId: app.documentId,
        actorKind: 'agent',
        actorLabel: 'Theo',
        action: 'controls.set',
        controlName: 'heat',
        summary: 'Set Heat to 4',
        state: { heat: 4 },
        createdAtMs: Date.now(),
      })
    })
    await waitFor(() => posts.at(-1)?.summary === 'Theo: Set Heat to 4')
    expect(posts.at(-1)).toMatchObject({
      ...origin,
      summary: 'Theo: Set Heat to 4',
      delivery: 'context_only',
    })
    expect(container.textContent).toContain('Updated by Theo')
    expect(container.textContent).toContain('App-reported result')

    await toggle()
    changeAccount = true
    const before = posts.length
    await act(async () => {
      expect(await denied()).toEqual({ accepted: false })
    })
    expect(posts).toHaveLength(before + 1)
    expect(posts.at(-1)?.ownerProactiveWatch).toBe(true)
    expect(buttonNamed(container, 'Auto-discuss changes')).toBeDefined()

    const signBackIn = async () => {
      signedOut = false
      const { bootstrap } = await import('@/lib/theorem/client')
      await act(async () => { await bootstrap(true) })
    }
    await signBackIn()
    const refuseOnce = async (action: () => Promise<void>) => {
      const count = posts.length
      changeAccount = true
      await act(action)
      await waitFor(() => !changeAccount)
      await letRun()
      expect(posts).toHaveLength(count + 1)
      await signBackIn()
    }
    await refuseOnce(async () => {
      expect(await denied()).toEqual({ accepted: false })
    })
    await refuseOnce(async () => {
      expect(await experiments()).toEqual({ recorded: 0 })
    })
    await report('context_only')
    await refuseOnce(async () => {
      buttonNamed(container, 'Preserve finding')!.click()
    })
    expect(posts.at(-1)?.kind).toBe('finding_preserved')
    await refuseOnce(async () => {
      useReciprocalControl.getState().recordReceipt({
        id: 'changed-account',
        documentId: app.documentId,
        actorKind: 'agent',
        actorLabel: 'Theo',
        action: 'controls.set',
        summary: 'Set Heat to 6',
        createdAtMs: Date.now(),
      })
    })
    expect(posts.at(-1)?.summary).toBe('Theo: Set Heat to 6')
    expect(useReciprocalControl.getState().receiptsByDocument[app.documentId]?.guard?.isCurrent()).toBe(false)
    await toggle()
    expect(buttonNamed(container, 'Auto-discuss: on')).toBeDefined()
    act(() => useArtifactView.setState({ threadId: 'another-thread' }))
    expect(buttonNamed(container, 'Auto-discuss changes')).toBeDefined()
    await toggle()
    expect(buttonNamed(container, 'Auto-discuss: on')).toBeDefined()
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(buttonNamed(container, 'Auto-discuss changes')).toBeDefined()
  } finally {
    resume()
    finish()
    release()
    unsubscribe()
    frame?.close()
    await cleanup()
    compile.mockRestore()
    restore()
    page.setURL(previous)
    useArtifactView.setState({ threadId })
    useXanaduInstrumentLinks.setState({ links: previousLinks })
    useReciprocalControl.getState().clearReceipt(app.documentId)
  }
}

test('DocumentAppView renders reciprocal control receipt with one-click Undo and standalone Start investigation button (Spec §1.1, §2.3)', async () => {
  const happyPage = (
    window as unknown as { happyDOM?: { setURL: (url: string) => void } }
  ).happyDOM
  const prevHref = window.location.href
  happyPage?.setURL('http://localhost:3000/')
  useReciprocalControl.getState().reset()
  useXanaduDock.getState().reset()
  const store = await appDocumentFixture()
  const app = new AppDocument('app-reciprocal', store.api, store.change)

  let restoredSnapshot: FrameHandoffSnapshot | undefined
  const ch = new MessageChannel()
  const hostRpc = rpcOver(ch.port1)
  const frameRpc = rpcOver(ch.port2)
  serve<SandboxMethods, 'frame.adopt_state'>(
    frameRpc,
    'frame.adopt_state',
    ({ snapshot }) => {
      restoredSnapshot = snapshot
      return { adopted: true }
    },
  )
  const untrack = trackRunningApp('app-reciprocal', 'Thermal model', {
    connected: Promise.resolve(hostRpc),
  } as unknown as FrameConnection)

  const openedDiscussions: string[] = []
  useXanaduDock.setState({
    dock: {
      openDiscussionBeside: (req) => openedDiscussions.push(req.discussionThreadId),
      closeDiscussion: () => {},
    },
  })
  const restoreHttp = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      contract: 'theorem.chat/1',
      tenantId: 't1',
      principalId: 'alice',
      csrfToken: 'csrf_test_token',
      sessionId: 'sess_1',
      capabilities: [],
    }),
    'POST /api/xanadu/v1/activities/from-resource': async (_p, request) => {
      const body = (await request.json()) as {
        originResource: { resource: { objectId: string } }
      }
      expect(body.originResource.resource.objectId).toBe('app-reciprocal')
      return {
        record: {
          discussion: {
            thread: {
              threadId: 'thread_from_instrument',
              title: 'Thermal model',
              revision: 1,
            },
            branch: { branchId: 'b1' },
            placements: [],
            lineage: [],
            parentThreadIds: [],
          },
          originResource: body.originResource,
        },
      }
    },
  })

  try {
    const { container } = await render(<DocumentAppView app={app} />)
    await waitFor(() =>
      container.querySelector('[data-action="start-investigation-from-resource"]'),
    )

    // Emit reciprocal control receipt from Theo
    await act(async () => {
      useReciprocalControl.getState().recordReceipt({
        id: 'recip_test_1',
        documentId: 'app-reciprocal',
        actorKind: 'agent',
        actorLabel: 'Theo',
        action: 'controls.set',
        summary: 'Set Wall thickness to 260',
        controlName: 'wallThicknessMm',
        priorControlValue: 180,
        priorSnapshot: {
          schema: 'thermal/1',
          stateGeneration: 2,
          payload: { wallThicknessMm: 180 },
        },
        createdAtMs: Date.now(),
      })
    })

    const receiptEl = await waitFor(() =>
      container.querySelector('[data-slot="reciprocal-control-receipt"]'),
    )
    expect(receiptEl.textContent).toContain('Updated by Theo')
    const undoBtn = receiptEl.querySelector<HTMLButtonElement>(
      '[data-action="undo-reciprocal-control"]',
    )!
    await click(undoBtn)
    await waitFor(
      () =>
        container.querySelector('[data-slot="reciprocal-control-receipt"]') ===
        null,
    )
    expect(restoredSnapshot?.payload).toEqual({ wallThicknessMm: 180 })

    // Standalone "Start investigation" calls /activities/from-resource and opens discussion beside
    const startBtn = container.querySelector<HTMLButtonElement>(
      '[data-action="start-investigation-from-resource"]',
    )!
    await click(startBtn)
    await waitFor(() => openedDiscussions.length === 1)
    expect(openedDiscussions).toEqual(['thread_from_instrument'])
  } finally {
    untrack()
    restoreHttp()
    useReciprocalControl.getState().reset()
    useXanaduDock.getState().reset()
    ch.port1.close()
    ch.port2.close()
    happyPage?.setURL(prevHref || 'about:blank')
  }
})
