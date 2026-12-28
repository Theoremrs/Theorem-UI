import { act } from 'react'
import type { ReactNode } from 'react'
import * as esbuild from 'esbuild-wasm'
import { APP_CONTROL, answerAppRequest } from '@/lib/blocks/app-operations'
import { runningApps, trackRunningApp } from '@/lib/blocks/running-apps'
import { call, rpcOver, serve } from '@/lib/blocks/sandbox/protocol'
import type {
  DossierState,
  FrameHandoffSnapshot,
  PageMethods,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import { BLOCK_SANDBOX } from '@/lib/blocks/executor'
import * as hosted from '@/lib/blocks/hosted-app'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import type { TheoremContextReference } from '@theoremharness/sdk'
import { AppDocument } from '@/lib/theorem/apps'
import { useReciprocalControl } from '@/lib/blocks/reciprocal-control'
import { useComposerReferences } from '@/components/chat/composer-references'
import { DOSSIER_METADATA } from '@/lib/theorem/app-dossier'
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
      const [asked] = useComposerReferences.getState().take()
      expect(asked).toMatchObject({ location: { revision: '3' } })
      expect(JSON.parse(asked!.excerpt!)).toEqual({
        selection: { text: 'Saved updated row', rowId: 'row' },
        view: { viewId: runningApps()[0]!.viewId },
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

test('S16: a selection a view names only by ids and state is sent, at its own revision', async () => {
  const store = await appDocumentFixture()
  await store.remote('<canvas></canvas>')
  const app = new AppDocument('app-document', store.api, store.change)
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  let frame: Frame | undefined
  try {
    const { container } = await render(<DocumentAppView app={app} initiallyRunning />)
    frame = await connectAppFrame(container)
    const select = (selection: PageMethods['frame.selection']['params']) =>
      act(() => call<PageMethods, 'frame.selection'>(frame!.rpc, 'frame.selection', selection))
    await select({
      text: '',
      entityLabel: 'Ridge 7',
      ids: ['ridge-7'],
      state: { view: 'plan' },
    })
    await click(await waitFor(() => buttonNamed(container, 'Ask about selection')))
    const [reference] = useComposerReferences.getState().take()
    expect(reference).toMatchObject({
      label: 'Comparison: Ridge 7',
      location: { revision: '2' },
    })
    expect(JSON.parse(reference!.excerpt!).selection).toMatchObject({
      ids: ['ridge-7'],
      state: { view: 'plan' },
    })
    // An id that names nothing is refused, and what was chosen before it is
    // not left standing in for it.
    let refused: unknown
    await act(async () => {
      refused = await call<PageMethods, 'frame.selection'>(
        frame!.rpc,
        'frame.selection',
        { text: '', entityLabel: 'Nothing', ids: [''] },
      ).catch((error: unknown) => error)
    })
    expect(String(refused)).toContain('id that is empty')
    expect(buttonNamed(container, 'Ask about selection')).toBeUndefined()
    useComposerReferences.getState().take()
  } finally {
    frame?.close()
    compile.mockRestore()
  }
}, 30_000)

test('S17: with one App open twice, an operation reaches the view it names and never the other', async () => {
  const store = await appDocumentFixture()
  await store.remote('<button>Paint</button>')
  const app = new AppDocument('app-document', store.api, store.change)
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  const written: Array<string> = []
  const views = (older: boolean, epoch = 0) => (
    <>
      <div data-slot="older">
        {older && <DocumentAppView key={epoch} app={app} initiallyRunning />}
      </div>
      <div data-slot="newer">
        <DocumentAppView app={app} initiallyRunning />
      </div>
    </>
  )
  const mounted = async (container: HTMLElement, slot: string, name: string) => {
    const before = runningApps().length
    const frame = await connectAppFrame(
      container.querySelector(`[data-slot="${slot}"]`) as HTMLElement,
    )
    frames.push(frame)
    serve<SandboxMethods, 'controls.act'>(frame.rpc, 'controls.act', async () => {
      written.push(name)
      return { name: 'paint', label: 'Paint', kind: 'action' }
    })
    await waitFor(() => runningApps().length > before)
    return frame
  }
  const control = (args: Record<string, unknown>) =>
    answerAppRequest({
      runId: 'run',
      requestRef: `ref-${Math.random()}`,
      operation: APP_CONTROL,
      args: { action: 'invoke', name: 'paint', documentId: 'app-document', ...args },
      expectedRevision: 0,
    })
  try {
    const view = await render(views(true))
    await mounted(view.container, 'older', 'older')
    const [older] = runningApps()
    await mounted(view.container, 'newer', 'newer')
    expect(runningApps()).toHaveLength(2)
    const newer = runningApps().find((one) => one.viewId !== older!.viewId)!

    // The document alone names two views: neither is guessed.
    const ambiguous = await control({})
    expect(ambiguous.outcome).toBe('rejected')
    expect(ambiguous.reason).toContain(older!.viewId)
    expect(ambiguous.reason).toContain(newer.viewId)
    expect(written).toEqual([])

    expect((await control({ viewId: older!.viewId })).outcome).toBe('applied')
    expect(written).toEqual(['older'])

    // Closed: the write is refused, not redirected to the view still open.
    await view.rerender(views(false))
    await waitFor(() => runningApps().length === 1)
    const closed = await control({ viewId: older!.viewId })
    expect(closed.outcome).toBe('rejected')
    expect(closed.reason).toContain('closed')
    expect(written).toEqual(['older'])
    // One view is left, so the document alone is enough again.
    expect((await control({})).outcome).toBe('applied')
    expect(written).toEqual(['older', 'newer'])

    // Mounted again in the same place: a new view, and the old handle stays expired.
    await view.rerender(views(true, 1))
    await mounted(view.container, 'older', 'older again')
    expect(runningApps().map((one) => one.viewId)).not.toContain(older!.viewId)
    expect((await control({ viewId: older!.viewId })).outcome).toBe('rejected')
    expect(written).toEqual(['older', 'newer'])
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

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
  const tracked = trackRunningApp('app-reciprocal', 'Thermal model', {
    connected: Promise.resolve(hostRpc),
  })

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
        viewId: tracked.viewId,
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
    tracked.untrack()
    restoreHttp()
    useReciprocalControl.getState().reset()
    useXanaduDock.getState().reset()
    ch.port1.close()
    ch.port2.close()
    happyPage?.setURL(prevHref || 'about:blank')
  }
})

describe('undoing a reciprocal control change reaches the view that made it (S17)', () => {
  // One frame of the App: its end of the bridge, and what it was told to restore.
  function openFrame(documentId: string) {
    const channel = new MessageChannel()
    const host = rpcOver(channel.port1)
    const frame = rpcOver(channel.port2)
    const restored: Array<FrameHandoffSnapshot> = []
    serve<SandboxMethods, 'frame.adopt_state'>(frame, 'frame.adopt_state', ({ snapshot }) => {
      restored.push(snapshot)
      return { adopted: true }
    })
    const view = trackRunningApp(documentId, 'Thermal model', {
      connected: Promise.resolve(host),
    })
    return {
      view,
      restored,
      close: () => {
        view.untrack()
        channel.port1.close()
        channel.port2.close()
      },
    }
  }
  const receiptFor = (documentId: string, viewId: string | undefined) => ({
    id: `recip_${Math.random()}`,
    documentId,
    ...(viewId && { viewId }),
    actorKind: 'agent' as const,
    actorLabel: 'Theo',
    action: 'controls.set',
    summary: 'Set Wall thickness to 260',
    controlName: 'wallThicknessMm',
    priorControlValue: 180,
    priorSnapshot: { schema: 'thermal/1', stateGeneration: 2, payload: { wallThicknessMm: 180 } },
    createdAtMs: Date.now(),
  })
  const undo = async (container: HTMLElement, documentId: string, viewId: string | undefined) => {
    await act(async () => {
      useReciprocalControl.getState().recordReceipt(receiptFor(documentId, viewId))
    })
    const button = await waitFor(() =>
      container.querySelector<HTMLButtonElement>('[data-action="undo-reciprocal-control"]'),
    )
    await click(button)
    await waitFor(() => container.querySelector('[data-slot="reciprocal-control-receipt"]') === null)
  }
  const mount = async (documentId: string) => {
    useReciprocalControl.getState().reset()
    const store = await appDocumentFixture()
    const app = new AppDocument(documentId, store.api, store.change)
    return render(<DocumentAppView app={app} />)
  }

  test('with two frames of one App open, only the one that made the change is restored', async () => {
    const first = openFrame('app-undo-two')
    const second = openFrame('app-undo-two')
    try {
      const { container } = await mount('app-undo-two')
      await undo(container, 'app-undo-two', second.view.viewId)
      expect(second.restored.map((one) => one.payload)).toEqual([{ wallThicknessMm: 180 }])
      expect(first.restored).toEqual([])
    } finally {
      first.close()
      second.close()
      useReciprocalControl.getState().reset()
    }
  })

  test('when the view is gone, nothing is written to another frame and the receipt is cleared', async () => {
    const gone = openFrame('app-undo-gone')
    const left = openFrame('app-undo-gone')
    const goneId = gone.view.viewId
    gone.close()
    try {
      const { container } = await mount('app-undo-gone')
      await undo(container, 'app-undo-gone', goneId)
      expect(left.restored).toEqual([])
      expect(gone.restored).toEqual([])
    } finally {
      left.close()
      useReciprocalControl.getState().reset()
    }
  })

  test('a receipt with no view, beside two open frames, is ambiguous and writes to neither', async () => {
    const first = openFrame('app-undo-none')
    const second = openFrame('app-undo-none')
    try {
      const { container } = await mount('app-undo-none')
      await undo(container, 'app-undo-none', undefined)
      expect(first.restored).toEqual([])
      expect(second.restored).toEqual([])
    } finally {
      first.close()
      second.close()
      useReciprocalControl.getState().reset()
    }
  })
})
