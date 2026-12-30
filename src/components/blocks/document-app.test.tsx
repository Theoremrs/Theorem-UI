import { act, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
import { answerAppRequest } from '@/lib/blocks/app-operations'
import { afterEach, expect, spyOn, test } from 'bun:test'
import { saveProperty } from '../../../test/restore-property'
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
import { bootstrap, theorem } from '@/lib/theorem/client'
import { useDossierQueue } from '@/lib/theorem/dossier-queue'
import { ORIGIN_METADATA } from '@/lib/theorem/message-origin'
import { AppAskConfirm } from './app-ask-confirm'
import {
  ArtifactRuntimeHostAppAsk,
  ComposerAppAsk,
  publishPendingAsk,
} from './app-ask-slots'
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
  threadId?: string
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
    ...(threadId !== undefined
      ? { adapters: { threadList: { threadId } } }
      : {}),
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

/** A pointer click as the browser reports it: the person's own, or a script's. */
function press(element: Element, trusted: boolean, detail = 1) {
  return act(async () => {
    const event = new MouseEvent('click', { bubbles: true, detail })
    Object.defineProperty(event, 'isTrusted', { value: trusted })
    element.dispatchEvent(event)
  })
}

/**
 * One trusted key event followed by what a browser does with it: Enter clicks
 * on keydown and Space clicks on keyup, unless that event was cancelled.
 * Returns whether it was cancelled.
 */
async function userKey(
  element: Element,
  type: 'keydown' | 'keyup',
  key: 'Enter' | ' ',
  repeat = false,
) {
  const event = new KeyboardEvent(type, {
    key,
    repeat,
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, 'isTrusted', { value: true })
  await act(async () => {
    element.dispatchEvent(event)
  })
  const clicks = type === (key === 'Enter' ? 'keydown' : 'keyup')
  if (clicks && !event.defaultPrevented) await press(element, true, 0)
  return event.defaultPrevented
}

/**
 * Captures the 500 ms settle timeout used by AppAskConfirm so tests can verify
 * early refusal and exact unlock timing without sleeping half a second.
 */
function installAskTimers() {
  const callbacks = new Map<number, () => void>()
  let nextHandle = 900_000
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const setSpy = spyOn(globalThis, 'setTimeout').mockImplementation(((
    fn: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 500) {
      const id = ++nextHandle
      callbacks.set(id, () => fn(...args))
      return id as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn, ms, ...args)
  }) as typeof setTimeout)
  const clearSpy = spyOn(globalThis, 'clearTimeout').mockImplementation(((
    id: ReturnType<typeof setTimeout>,
  ) => {
    if (typeof id === 'number' && callbacks.has(id)) {
      callbacks.delete(id)
      return
    }
    realClearTimeout(id)
  }) as typeof clearTimeout)

  return {
    pendingCount: () => callbacks.size,
    flush: async () => {
      await act(async () => {
        const list = [...callbacks.entries()]
        callbacks.clear()
        for (const [, fn] of list) fn()
      })
    },
    restore: () => {
      setSpy.mockRestore()
      clearSpy.mockRestore()
    },
  }
}

/** Asks through the App frame, then confirms with a trusted Send press after the 500 ms wait. */
async function askAndConfirm(
  container: ParentNode,
  frame: Frame,
  text: string,
  context: Record<string, unknown> = {},
) {
  const timers = installAskTimers()
  try {
    const pending = call<PageMethods, 'dossier.ask'>(frame.rpc, 'dossier.ask', {
      text,
      context,
    })
    const confirm = await waitFor(() =>
      container.querySelector('[data-slot="app-ask-confirm"]'),
    )
    await timers.flush()
    await press(buttonNamed(confirm, 'Send')!, true)
    await pending
  } finally {
    timers.restore()
  }
}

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
      await askAndConfirm(asked.view.container, asked.frame, text)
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
    for (const message of sent) {
      expect(sentAs(message).metadata?.custom?.[DOSSIER_METADATA]).toMatchObject({
        documentId: 'app-document',
      })
      expect(sentAs(message).metadata?.custom?.[ORIGIN_METADATA]).toEqual({
        kind: 'app',
        name: 'Comparison',
      })
      expect(sentAs(message).runConfig?.custom?.theoremTurnOptions).toEqual({
        origin: { kind: 'app', name: 'Comparison' },
      })
    }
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
    await askAndConfirm(
      asked.view.container,
      asked.frame,
      'Why is the top row red?',
    )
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
    const card = view.container.querySelector('[data-slot="card"]') as HTMLElement
    const inCard = await connectAppFrame(card)
    const inPanel = await connectAppFrame(
      view.container.querySelector('[data-slot="panel"]') as HTMLElement,
    )
    frames.push(inCard, inPanel)
    // Asked from one of them, confirmed by the person, and held there.
    await askAndConfirm(card, inCard, 'Why is the top row red?')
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
    await askAndConfirm(
      asked.view.container,
      asked.frame,
      'What broke in this commit?',
      context,
    )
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

test('an App ask shows the full plain text outside the frame, keeps focus away, ignores early or untrusted clicks, and posts the snapshot on trusted Send', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  let timers: ReturnType<typeof installAskTimers> | undefined
  try {
    const view = await render(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <textarea aria-label="Composer" />
        <DocumentAppView app={app} initiallyRunning />
      </Conversation>,
    )
    const frame = await connectAppFrame(view.container)
    frames.push(frame)
    timers = installAskTimers()
    const composer = view.container.querySelector('textarea')!
    await act(async () => composer.focus())
    expect(document.activeElement).toBe(composer)

    const liveRegion = view.container.querySelector(
      '[role="status"][aria-live="polite"]',
    )!
    expect(liveRegion.textContent).toBe('')

    const fullText = 'First line\n<b>Not HTML</b>\nThird line'
    const askPromise = call<PageMethods, 'dossier.ask'>(frame.rpc, 'dossier.ask', {
      text: fullText,
      context: {},
    })

    const confirm = await waitFor(() =>
      view.container.querySelector<HTMLElement>('[data-slot="app-ask-confirm"]'),
    )
    // Rendered in the host page, outside the App's iframe.
    expect(confirm.closest('iframe')).toBeNull()
    expect(confirm.textContent).toContain('Comparison')
    // Announced once in the polite live region.
    expect(liveRegion.textContent).toContain('Comparison')

    // Exact full text rendered as plain text with line breaks, no HTML elements parsed.
    const textBox = confirm.querySelector<HTMLElement>(
      '[data-slot="app-ask-text"]',
    )!
    expect(textBox.textContent).toBe(fullText)
    expect(textBox.querySelector('b')).toBeNull()

    // Focus stays on the composer; Enter typed there does not trigger Send.
    expect(document.activeElement).toBe(composer)
    await act(async () => {
      composer.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(sent).toHaveLength(0)

    const sendButton = buttonNamed(confirm, 'Send')!
    // Before 500 ms elapse, Send is aria-disabled and ignores presses without taking focus.
    expect(sendButton.getAttribute('aria-disabled')).toBe('true')
    expect(sendButton.disabled).toBe(false)
    await press(sendButton, true)
    expect(sent).toHaveLength(0)
    expect(view.container.querySelector('[data-slot="app-ask-confirm"]')).not.toBeNull()

    // After 500 ms, untrusted clicks are still ignored.
    await timers.flush()
    expect(sendButton.getAttribute('aria-disabled')).toBeNull()
    await press(sendButton, false)
    expect(sent).toHaveLength(0)

    // Trusted click after 500 ms sends the exact snapshot and resolves the App's promise.
    await press(sendButton, true)
    await askPromise
    expect(sent).toHaveLength(1)
    expect(askedText(sent[0]!)).toBe(fullText)
    expect(sentAs(sent[0]!).metadata?.custom?.[ORIGIN_METADATA]).toEqual({
      kind: 'app',
      name: 'Comparison',
    })
    expect(sentAs(sent[0]!).runConfig?.custom?.theoremTurnOptions).toEqual({
      origin: { kind: 'app', name: 'Comparison' },
    })
    expect(view.container.querySelector('[data-slot="app-ask-confirm"]')).toBeNull()
    expect(liveRegion.textContent).toBe('')
  } finally {
    timers?.restore()
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('only one waiting request per App is allowed; a second is refused plainly without replacing the first, and Cancel rejects', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const view = await render(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <div data-slot="card">
          <DocumentAppView app={app} initiallyRunning />
        </div>
        <div data-slot="panel">
          <DocumentAppView app={app} initiallyRunning />
        </div>
      </Conversation>,
    )
    const card = view.container.querySelector('[data-slot="card"]') as HTMLElement
    const panel = view.container.querySelector('[data-slot="panel"]') as HTMLElement
    const inCard = await connectAppFrame(card)
    const inPanel = await connectAppFrame(panel)
    frames.push(inCard, inPanel)

    const settleError = (promise: Promise<unknown>) =>
      promise.then(
        () => '',
        (error: Error) => error.message,
      )

    const firstError = settleError(
      call<PageMethods, 'dossier.ask'>(inCard.rpc, 'dossier.ask', {
        text: 'First request',
        context: {},
      }),
    )
    const confirm = await waitFor(() =>
      card.querySelector<HTMLElement>('[data-slot="app-ask-confirm"]'),
    )
    expect(confirm.querySelector('[data-slot="app-ask-text"]')?.textContent).toBe(
      'First request',
    )

    // Second request from the same frame is refused plainly, not queued or swapped in.
    const sameFrameRefusal = await settleError(
      call<PageMethods, 'dossier.ask'>(inCard.rpc, 'dossier.ask', {
        text: 'Second request',
        context: {},
      }),
    )
    expect(sameFrameRefusal).toContain('already has a message waiting')

    // Second request from another view of the same App is also refused.
    const otherViewRefusal = await settleError(
      call<PageMethods, 'dossier.ask'>(inPanel.rpc, 'dossier.ask', {
        text: 'Third request',
        context: {},
      }),
    )
    expect(otherViewRefusal).toContain('already has a message waiting')
    expect(confirm.querySelector('[data-slot="app-ask-text"]')?.textContent).toBe(
      'First request',
    )

    // Cancel rejects the waiting request plainly and sends nothing.
    await click(buttonNamed(confirm, 'Cancel')!)
    expect(await firstError).toContain('Cancelled')
    expect(sent).toHaveLength(0)
    expect(card.querySelector('[data-slot="app-ask-confirm"]')).toBeNull()
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('closing, reloading, or switching thread cancels a waiting App ask so it goes to its thread or nowhere', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const settleError = (promise: Promise<unknown>) =>
      promise.then(
        () => '',
        (error: Error) => error.message,
      )

    // 1. Reload cancels the waiting request.
    const first = await appInConversation(app, sent, {
      threadId: 'thread-a',
      running: false,
    })
    frames.push(first.frame)
    const onReload = settleError(
      call<PageMethods, 'dossier.ask'>(first.frame.rpc, 'dossier.ask', {
        text: 'Before reload',
        context: {},
      }),
    )
    await waitFor(() =>
      first.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    )
    await click(buttonNamed(first.view.container, 'Reload')!)
    expect(await onReload).toContain('reloaded')
    expect(
      first.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    ).toBeNull()

    // 2. Switching thread cancels the waiting request and never sends to the new thread.
    const onSwitch = settleError(
      call<PageMethods, 'dossier.ask'>(first.frame.rpc, 'dossier.ask', {
        text: 'Only for thread-a',
        context: {},
      }),
    )
    await waitFor(() =>
      first.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    )
    await first.view.rerender(
      <Conversation threadId="thread-b" running={false} sent={sent}>
        <DocumentAppView app={app} initiallyRunning />
      </Conversation>,
    )
    expect(await onSwitch).toContain('conversation changed')
    expect(
      first.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    ).toBeNull()

    // 3. Closing (Stop App) cancels the waiting request.
    const onStop = settleError(
      call<PageMethods, 'dossier.ask'>(first.frame.rpc, 'dossier.ask', {
        text: 'Before close',
        context: {},
      }),
    )
    await waitFor(() =>
      first.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    )
    await click(buttonNamed(first.view.container, 'Stop App')!)
    expect(await onStop).toContain('closed')
    expect(sent).toHaveLength(0)
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('an agent pressing an App control through app.control can only open the same host confirmation and can never press Send', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const mounted = await appInConversation(app, sent, {
      threadId: 'thread-a',
      running: false,
    })
    frames.push(mounted.frame)
    let pendingAsk: Promise<null> | undefined
    serve<SandboxMethods, 'controls.list'>(
      mounted.frame.rpc,
      'controls.list',
      () => [{ name: 'ask-now', label: 'Ask now', kind: 'action' }],
    )
    serve<SandboxMethods, 'controls.act'>(
      mounted.frame.rpc,
      'controls.act',
      ({ name }) => {
        if (name !== 'ask-now') throw new Error(`No control named "${name}".`)
        pendingAsk = call<PageMethods, 'dossier.ask'>(
          mounted.frame.rpc,
          'dossier.ask',
          { text: 'Prompt triggered via app.control', context: {} },
        )
        return { name: 'ask-now', label: 'Ask now', kind: 'action' }
      },
    )

    // The agent invokes the App's control through app.control (`controlApp`).
    const timers = installAskTimers()
    try {
      const invoked = await answerAppRequest({
        runId: 'run-control',
        requestRef: 'ref-control-1',
        operation: 'app.control',
        args: { action: 'invoke', name: 'ask-now', documentId: 'app-document' },
        expectedRevision: 0,
      })
      expect(invoked.outcome).toBe('applied')

      // That only opens the host confirmation; nothing is sent on its own.
      const confirm = await waitFor(() =>
        mounted.view.container.querySelector<HTMLElement>(
          '[data-slot="app-ask-confirm"]',
        ),
      )
      expect(confirm.querySelector('[data-slot="app-ask-text"]')?.textContent).toBe(
        'Prompt triggered via app.control',
      )
      expect(sent).toHaveLength(0)

      // app.control cannot see or press the host Send control.
      const trySend = await answerAppRequest({
        runId: 'run-control',
        requestRef: 'ref-control-2',
        operation: 'app.control',
        args: { action: 'invoke', name: 'Send', documentId: 'app-document' },
        expectedRevision: 0,
      })
      expect(trySend.outcome).toBe('rejected')
      expect(sent).toHaveLength(0)

      // Only the person's own trusted press of Send after the 500 ms wait posts it.
      await timers.flush()
      await press(buttonNamed(confirm, 'Send')!, false)
      expect(sent).toHaveLength(0)
      await press(buttonNamed(confirm, 'Send')!, true)
      await pendingAsk
    } finally {
      timers.restore()
    }
    expect(sent).toHaveLength(1)
    expect(askedText(sent[0]!)).toBe('Prompt triggered via app.control')
    expect(sentAs(sent[0]!).metadata?.custom?.[ORIGIN_METADATA]).toEqual({
      kind: 'app',
      name: 'Comparison',
    })
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('AppAskConfirm waits 500 ms while visible, restarts on visibilitychange/pageshow/change/account switch, clears on pagehide, keeps focus with aria-disabled, blocks pre-held keys, and uses a bounded scrollable text box', async () => {
  let sentCount = 0
  let cancelCount = 0
  let visibilityState: DocumentVisibilityState = 'hidden'
  const savedVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibilityState,
  })

  let currentPrincipal = 'person-a'
  const bootSpy = spyOn(theorem().session, 'bootstrap').mockImplementation(
    (() =>
      Promise.resolve({
        csrfToken: 'csrf',
        tenantId: 'tenant-1',
        principalId: currentPrincipal,
      })) as never,
  )
  const timers = installAskTimers()
  const basePending = {
    id: 'ask-1',
    documentId: 'doc-1',
    origin: { kind: 'app' as const, name: 'LongUnbrokenAppNameWithoutSpaces'.repeat(3) },
    text: 'Line 1\nLine 2\nLine 3',
  }
  try {
    await bootstrap(true)
    const view = await render(
      <AppAskConfirm
        pending={basePending}
        onSend={() => {
          sentCount += 1
        }}
        onCancel={() => {
          cancelCount += 1
        }}
      />,
    )
    const section = view.container.querySelector<HTMLElement>(
      '[data-slot="app-ask-confirm"]',
    )!
    expect(section.querySelector('bdi')?.textContent).toBe(basePending.origin.name)
    const buttons = [...section.querySelectorAll('button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['Send', 'Cancel'])
    const sendBtn = buttons[0]!
    const cancelBtn = buttons[1]!

    // 1. Page starts hidden: timer does not start, Send is aria-disabled (not native disabled), Cancel works immediately.
    expect(sendBtn.disabled).toBe(false)
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    expect(timers.pendingCount()).toBe(0)
    await press(cancelBtn, true)
    expect(cancelCount).toBe(1)

    // 2. Becoming visible starts the 500 ms wait; hiding cancels it; visible again restarts it.
    visibilityState = 'visible'
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expect(timers.pendingCount()).toBe(1)
    visibilityState = 'hidden'
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expect(timers.pendingCount()).toBe(0)
    visibilityState = 'visible'
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    // 3. pagehide clears readiness and pageshow restarts 500 ms from zero.
    await act(async () => window.dispatchEvent(new Event('pagehide')))
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    expect(timers.pendingCount()).toBe(0)
    await act(async () => window.dispatchEvent(new Event('pageshow')))
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    expect(timers.pendingCount()).toBe(1)
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    // 4. Changing App name or documentId restarts the 500 ms wait WITHOUT blurring focus.
    sendBtn.focus()
    expect(document.activeElement).toBe(sendBtn)
    await view.rerender(
      <AppAskConfirm
        pending={{ ...basePending, origin: { kind: 'app', name: 'Renamed App' } }}
        onSend={() => {
          sentCount += 1
        }}
        onCancel={() => {
          cancelCount += 1
        }}
      />,
    )
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(sendBtn)
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    await view.rerender(
      <AppAskConfirm
        pending={{ ...basePending, documentId: 'doc-2', origin: { kind: 'app', name: 'Renamed App' } }}
        onSend={() => {
          sentCount += 1
        }}
        onCancel={() => {
          cancelCount += 1
        }}
      />,
    )
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    // 5. Account switch restarts the 500 ms wait.
    currentPrincipal = 'person-b'
    await act(async () => {
      await expect(bootstrap(true)).rejects.toThrow('Reload this page')
    })
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    // 6. Keys & pointers: a press that began during the wait, or on another
    //    request, never sends when released later; a fresh press sends once.
    await act(async () => window.dispatchEvent(new Event('pageshow')))
    await userKey(sendBtn, 'keydown', ' ')
    await timers.flush()
    expect(await userKey(sendBtn, 'keyup', ' ')).toBe(true)
    expect(sentCount).toBe(0)

    // Enter during the wait never sends, and does not block a later assistive
    // click (detail 0, no key or pointer event) once ready.
    await act(async () => window.dispatchEvent(new Event('pageshow')))
    await userKey(sendBtn, 'keydown', 'Enter')
    await userKey(sendBtn, 'keyup', 'Enter')
    expect(sentCount).toBe(0)
    await timers.flush()
    await press(sendBtn, true, 0)
    expect(sentCount).toBe(1)

    // Pointer pressed down before ready and released after ready never sends.
    await act(async () => window.dispatchEvent(new Event('pageshow')))
    await act(async () => {
      const down = new Event('pointerdown', { bubbles: true })
      Object.defineProperty(down, 'isTrusted', { value: true })
      sendBtn.dispatchEvent(down)
    })
    await timers.flush()
    await press(sendBtn, true, 1)
    expect(sentCount).toBe(1)

    // Blur clears any prior pointerDown state so a subsequent trusted AT click works.
    await act(async () => window.dispatchEvent(new Event('pageshow')))
    await act(async () => {
      sendBtn.focus()
      const down = new Event('pointerdown', { bubbles: true })
      Object.defineProperty(down, 'isTrusted', { value: true })
      sendBtn.dispatchEvent(down)
      sendBtn.blur()
    })
    await timers.flush()
    await press(sendBtn, true, 0)
    expect(sentCount).toBe(2)

    // Holding Space across an askKey change never sends the new request.
    await userKey(sendBtn, 'keydown', ' ')
    await view.rerender(
      <AppAskConfirm
        pending={{ ...basePending, id: 'ask-changed-while-held', text: 'Swapped text' }}
        onSend={() => {
          sentCount += 1
        }}
        onCancel={() => {
          cancelCount += 1
        }}
      />,
    )
    await timers.flush()
    await userKey(sendBtn, 'keydown', ' ', true)
    expect(await userKey(sendBtn, 'keyup', ' ')).toBe(true)
    expect(sentCount).toBe(2)

    // Enter still held from elsewhere only repeats, and repeats never send.
    expect(await userKey(sendBtn, 'keydown', 'Enter', true)).toBe(true)
    expect(sentCount).toBe(2)

    // A fresh Space held long enough to repeat sends once, on release.
    await userKey(sendBtn, 'keydown', ' ')
    await userKey(sendBtn, 'keydown', ' ', true)
    expect(sentCount).toBe(2)
    await userKey(sendBtn, 'keyup', ' ')
    expect(sentCount).toBe(3)

    await userKey(sendBtn, 'keydown', 'Enter')
    expect(sentCount).toBe(4)

    // 7. Bounded responsive height and fixed-height scroll hint slot.
    const textBox = section.querySelector<HTMLElement>('[data-slot="app-ask-text"]')!
    expect(textBox.className).toContain('max-h-[min(12rem,30dvh)]')
    let scrollTop = 0
    Object.defineProperty(textBox, 'scrollHeight', { configurable: true, get: () => 400 })
    Object.defineProperty(textBox, 'clientHeight', { configurable: true, get: () => 120 })
    Object.defineProperty(textBox, 'scrollTop', { configurable: true, get: () => scrollTop })
    await act(async () => textBox.dispatchEvent(new Event('scroll')))
    const moreHint = section.querySelector('[data-slot="app-ask-more"]')
    expect(moreHint?.textContent).toContain('More below')
    const hintSlot = moreHint?.parentElement
    expect(hintSlot?.className).toContain('min-h-4')
    scrollTop = 280
    await act(async () => textBox.dispatchEvent(new Event('scroll')))
    expect(section.querySelector('[data-slot="app-ask-more"]')).toBeNull()
    expect(hintSlot?.querySelector('[aria-hidden="true"]')).not.toBeNull()
  } finally {
    timers.restore()
    bootSpy.mockRestore()
    if (savedVisibility) Object.defineProperty(document, 'visibilityState', savedVisibility)
    else delete (document as { visibilityState?: unknown }).visibilityState
  }
})

test('AppAskConfirm renders one question at a time in one visible fixed place, handles dock .dv-hidden and inert, waits when no place is visible, and queues FIFO with a waiting count', async () => {
  const storeA = await appDocumentFixture()
  await storeA.remote('<p>Shortlist A</p>')
  const appA = new AppDocument('app-doc-a', storeA.api, storeA.change)
  const storeB = await appDocumentFixture()
  await storeB.remote('<p>Shortlist B</p>')
  const appB = new AppDocument('app-doc-b', storeB.api, storeB.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  let timers: ReturnType<typeof installAskTimers> | undefined

  // Layout-aware ResizeObserver + getBoundingClientRect helper for happy-dom:
  // width is 0 whenever the element or any ancestor has [hidden], .dv-hidden, or display:none.
  const isBoxHidden = (el: Element): boolean => {
    for (let n: Element | null = el; n; n = n.parentElement) {
      if (n.hasAttribute('hidden') || n.classList.contains('dv-hidden')) return true
      if (n instanceof HTMLElement && n.style.display === 'none') return true
    }
    return false
  }
  const observed = new Map<Element, Set<ResizeObserverCallback>>()
  const restoreObserver = saveProperty(globalThis, 'ResizeObserver')
  const restoreRect = saveProperty(
    HTMLElement.prototype,
    'getBoundingClientRect',
  )
  class LayoutResizeObserver {
    constructor(private readonly cb: ResizeObserverCallback) {}
    observe(target: Element) {
      let set = observed.get(target)
      if (!set) {
        set = new Set()
        observed.set(target, set)
      }
      set.add(this.cb)
    }
    unobserve(target: Element) {
      observed.get(target)?.delete(this.cb)
    }
    disconnect() {
      for (const set of observed.values()) set.delete(this.cb)
    }
  }
  const notifyLayout = () => {
    for (const [el, cbs] of observed) {
      const width = el.isConnected && !isBoxHidden(el) ? 600 : 0
      const entry = {
        target: el,
        contentRect: { width, height: 0 },
        borderBoxSize: [{ inlineSize: width, blockSize: 0 }],
      } as unknown as ResizeObserverEntry
      for (const cb of cbs) cb([entry], {} as ResizeObserver)
    }
  }
  globalThis.ResizeObserver = LayoutResizeObserver
  HTMLElement.prototype.getBoundingClientRect = function () {
    const width = this.isConnected && !isBoxHidden(this) ? 600 : 0
    return new DOMRect(0, 0, width, 0)
  }

  try {
    const view = await render(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <div data-slot="app-column-a">
          <DocumentAppView app={appA} initiallyRunning />
        </div>
        <div data-slot="app-column-b">
          <DocumentAppView app={appB} initiallyRunning />
        </div>
        <div data-slot="dock-thread-wrap" className="dv-resize-container">
          <ComposerAppAsk />
        </div>
        <div data-slot="host-wrap">
          <ArtifactRuntimeHostAppAsk />
        </div>
      </Conversation>,
    )
    const frameA = await connectAppFrame(
      view.container.querySelector('[data-slot="app-column-a"]')!,
    )
    const frameB = await connectAppFrame(
      view.container.querySelector('[data-slot="app-column-b"]')!,
    )
    frames.push(frameA, frameB)
    timers = installAskTimers()

    const askA = call<PageMethods, 'dossier.ask'>(frameA.rpc, 'dossier.ask', {
      text: 'First app prompt',
      context: {},
    })

    // 1. Composer visible: rendered ONLY inside ComposerAppAsk (anchor is always a block box).
    const composerSlot = view.container.querySelector<HTMLElement>(
      '[data-slot="composer-app-ask"]',
    )!
    expect(composerSlot.className).toContain('block')
    expect(composerSlot.className).not.toContain('contents')
    const inComposer = await waitFor(() =>
      composerSlot.querySelector<HTMLElement>('[data-slot="app-ask-confirm"]'),
    )
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(1)
    expect(inComposer.querySelector('[data-slot="app-ask-text"]')?.textContent).toBe(
      'First app prompt',
    )
    await timers.flush()
    expect(buttonNamed(inComposer, 'Send')!.getAttribute('aria-disabled')).toBeNull()

    // 2. R2: Second App asks while App A is shown -> still ONE prompt (App A stays ready),
    //    and a plain waiting line says "1 more app is waiting".
    const askB = call<PageMethods, 'dossier.ask'>(frameB.rpc, 'dossier.ask', {
      text: 'Second app prompt',
      context: {},
    })
    await waitFor(() => inComposer.querySelector('[data-slot="app-ask-waiting"]'))
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(1)
    expect(inComposer.querySelector('[data-slot="app-ask-text"]')?.textContent).toBe(
      'First app prompt',
    )
    expect(inComposer.querySelector('[data-slot="app-ask-waiting"]')?.textContent).toBe(
      '1 more app is waiting',
    )
    expect(buttonNamed(inComposer, 'Send')!.getAttribute('aria-disabled')).toBeNull()

    // 3. R1: Dock hides thread panel via .dv-hidden (display: none) -> ResizeObserver reports
    //    width 0 -> ComposerAppAsk yields to ArtifactRuntimeHostAppAsk (fresh 500 ms wait).
    const dockWrap = view.container.querySelector<HTMLElement>(
      '[data-slot="dock-thread-wrap"]',
    )!
    await act(async () => {
      dockWrap.classList.add('dv-hidden')
      notifyLayout()
    })
    const inHost = await waitFor(() =>
      view.container.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-app-ask"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(1)
    expect(buttonNamed(inHost, 'Send')!.getAttribute('aria-disabled')).toBe('true')
    expect(inHost.querySelector('[data-slot="app-ask-waiting"]')?.textContent).toBe(
      '1 more app is waiting',
    )

    // 4. R1: When NO slot is visible (host also hidden), the question does not render anywhere
    //    and does not run a 500 ms timer; when a slot becomes visible again, 500 ms starts fresh.
    const hostWrap = view.container.querySelector<HTMLElement>(
      '[data-slot="host-wrap"]',
    )!
    await act(async () => {
      hostWrap.hidden = true
      notifyLayout()
    })
    await waitFor(() =>
      view.container.querySelectorAll('[data-slot="app-ask-confirm"]').length === 0
        ? true
        : null,
    )
    expect(timers.pendingCount()).toBe(0)

    // Restore Composer via removing .dv-hidden, then test ancestor inert handoff.
    await act(async () => {
      dockWrap.classList.remove('dv-hidden')
      hostWrap.hidden = false
      notifyLayout()
    })
    const backInComposer = await waitFor(() =>
      composerSlot.querySelector<HTMLElement>('[data-slot="app-ask-confirm"]'),
    )
    expect(buttonNamed(backInComposer, 'Send')!.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      dockWrap.setAttribute('inert', '')
    })
    const inertHost = await waitFor(() =>
      view.container.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-app-ask"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(buttonNamed(inertHost, 'Send')!.getAttribute('aria-disabled')).toBe('true')

    // Send App A -> App B mounts fresh with aria-disabled="true" (new 500 ms) and no waiting line.
    await timers.flush()
    await press(buttonNamed(inertHost, 'Send')!, true)
    await askA
    expect(sent).toHaveLength(1)
    expect(askedText(sent[0]!)).toBe('First app prompt')

    const nextPrompt = await waitFor(() => {
      const el = view.container.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-app-ask"] [data-slot="app-ask-confirm"]',
      )
      return el?.querySelector('[data-slot="app-ask-text"]')?.textContent ===
        'Second app prompt'
        ? el
        : null
    })
    expect(buttonNamed(nextPrompt, 'Send')!.getAttribute('aria-disabled')).toBe('true')
    expect(nextPrompt.querySelector('[data-slot="app-ask-waiting"]')).toBeNull()
    await timers.flush()
    await press(buttonNamed(nextPrompt, 'Send')!, true)
    await askB
    expect(sent).toHaveLength(2)
    expect(askedText(sent[1]!)).toBe('Second app prompt')
  } finally {
    restoreObserver()
    restoreRect()
    timers?.restore()
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('AppAskConfirm renders above AppProblems so runtime notices do not shift Send', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const mounted = await appInConversation(app, sent, {
      threadId: 'thread-a',
      running: false,
    })
    frames.push(mounted.frame)
    // Emit a runtime error so AppProblems renders inside the view.
    await call<PageMethods, 'frame.error'>(mounted.frame.rpc, 'frame.error', {
      message: 'Synthetic frame problem',
    })
    const problemsNode = await waitFor(() =>
      mounted.view.container.querySelector('[data-slot="app-problems"]'),
    )
    const ask = call<PageMethods, 'dossier.ask'>(
      mounted.frame.rpc,
      'dossier.ask',
      { text: 'Check this', context: {} },
    )
    const settled = ask.then(
      () => '',
      (e: Error) => e.message,
    )
    const confirmNode = await waitFor(() =>
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    )
    // confirmNode must precede problemsNode in document order.
    expect(
      confirmNode.compareDocumentPosition(problemsNode) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeGreaterThan(0)
    await click(buttonNamed(confirmNode, 'Cancel')!)
    await settled
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
  }
}, 30_000)

test('stopping an App drops its held questions so they never send after the turn ends', async () => {
  useDossierQueue.setState({ buckets: {} })
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const mounted = await appInConversation(app, sent, {
      threadId: 'thread-a',
      running: true,
    })
    frames.push(mounted.frame)
    await askAndConfirm(
      mounted.view.container,
      mounted.frame,
      'Held while running',
    )
    expect(sent).toHaveLength(0)

    // Stop the App before the turn ends.
    await click(buttonNamed(mounted.view.container, 'Stop App')!)

    // Turn ends: nothing is sent even if the user later starts the App again.
    await mounted.view.rerender(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <DocumentAppView app={app} initiallyRunning={false} />
      </Conversation>,
    )
    await letRun()
    expect(sent).toHaveLength(0)
    await click(buttonNamed(mounted.view.container, 'Run App')!)
    await letRun()
    expect(sent).toHaveLength(0)
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
    useDossierQueue.setState({ buckets: {} })
  }
}, 30_000)

test('two mounted runtimes without a conversation id do not share a dossier queue bucket', async () => {
  useDossierQueue.setState({ buckets: {} })
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sentA: Array<AppendMessage> = []
  const sentB: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const view = await render(
      <>
        <div data-slot="runtime-a">
          <Conversation running={true} sent={sentA}>
            <DocumentAppView app={app} initiallyRunning />
          </Conversation>
        </div>
        <div data-slot="runtime-b">
          <Conversation running={false} sent={sentB}>
            <DocumentAppView app={app} initiallyRunning />
          </Conversation>
        </div>
      </>,
    )
    const boxA = view.container.querySelector('[data-slot="runtime-a"]') as HTMLElement
    const boxB = view.container.querySelector('[data-slot="runtime-b"]') as HTMLElement
    const frameA = await connectAppFrame(boxA)
    const frameB = await connectAppFrame(boxB)
    frames.push(frameA, frameB)

    // Hold a question in runtime A while A's turn is running.
    await askAndConfirm(boxA, frameA, 'Only for runtime A')
    await letRun()
    // Idle runtime B must NOT drain or send runtime A's held question.
    expect(sentB).toHaveLength(0)
    expect(sentA).toHaveLength(0)
    expect(heldOf(await watch(frameB))).toEqual([])
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
    useDossierQueue.setState({ buckets: {} })
  }
}, 30_000)

test('account change or sign-out cancels waiting App questions and empties the held queue', async () => {
  useDossierQueue.setState({ buckets: {} })
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  let currentPrincipal = 'person-a'
  const bootSpy = spyOn(theorem().session, 'bootstrap').mockImplementation(
    (() =>
      Promise.resolve({
        csrfToken: 'csrf',
        tenantId: 'tenant-1',
        principalId: currentPrincipal,
      })) as never,
  )
  const frames: Array<Frame> = []
  try {
    await bootstrap(true)
    const mounted = await appInConversation(app, sent, {
      threadId: 'thread-a',
      running: true,
    })
    frames.push(mounted.frame)

    // Hold one confirmed question while the turn runs.
    await askAndConfirm(mounted.view.container, mounted.frame, 'Held before switch')
    expect(Object.keys(useDossierQueue.getState().buckets)).toHaveLength(1)

    // Start a second waiting question.
    const waitingError = call<PageMethods, 'dossier.ask'>(
      mounted.frame.rpc,
      'dossier.ask',
      { text: 'Waiting before switch', context: {} },
    ).then(
      () => '',
      (e: Error) => e.message,
    )
    await waitFor(() =>
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    )

    // Switch account -> cancels waiting ask and clears held queue.
    currentPrincipal = 'person-b'
    await act(async () => {
      await expect(bootstrap(true)).rejects.toThrow('Reload this page')
    })
    expect(await waitingError).toContain('session changed')
    expect(
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    ).toBeNull()
    expect(useDossierQueue.getState().buckets).toEqual({})

    // When the turn ends, nothing is sent.
    await mounted.view.rerender(
      <Conversation threadId="thread-a" running={false} sent={sent}>
        <DocumentAppView app={app} initiallyRunning />
      </Conversation>,
    )
    await letRun()
    expect(sent).toHaveLength(0)
  } finally {
    for (const frame of frames) frame.close()
    bootSpy.mockRestore()
    compile.mockRestore()
    useDossierQueue.setState({ buckets: {} })
  }
}, 30_000)

test('initial or same-person bootstrap does not cancel waiting asks or clear held queues, while pagehide clears both', async () => {
  useDossierQueue.setState({ buckets: {} })
  // Reset any prior session state via pagehide before mounting.
  window.dispatchEvent(new Event('pagehide'))
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const bootSpy = spyOn(theorem().session, 'bootstrap').mockImplementation(
    (() =>
      Promise.resolve({
        csrfToken: 'csrf-fresh',
        tenantId: 'tenant-1',
        principalId: 'person-same',
      })) as never,
  )
  const frames: Array<Frame> = []
  try {
    const mounted = await appInConversation(app, sent, {
      threadId: 'thread-a',
      running: true,
    })
    frames.push(mounted.frame)

    // Hold one confirmed question and start a second waiting ask before bootstrap runs.
    await askAndConfirm(
      mounted.view.container,
      mounted.frame,
      'Held before first bootstrap',
    )
    expect(Object.keys(useDossierQueue.getState().buckets)).toHaveLength(1)

    const waitingError = call<PageMethods, 'dossier.ask'>(
      mounted.frame.rpc,
      'dossier.ask',
      { text: 'Waiting across same-person refresh', context: {} },
    ).then(
      () => '',
      (e: Error) => e.message,
    )
    await waitFor(() =>
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    )

    // 1. First-time bootstrap learning who is signed in does NOT cancel or clear.
    await act(async () => {
      await bootstrap(true)
    })
    expect(
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    ).not.toBeNull()
    expect(Object.keys(useDossierQueue.getState().buckets)).toHaveLength(1)

    // 2. Refreshing CSRF for the same person does NOT cancel or clear.
    await act(async () => {
      await bootstrap(true)
    })
    expect(
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    ).not.toBeNull()
    expect(Object.keys(useDossierQueue.getState().buckets)).toHaveLength(1)

    // 3. Leaving the page (pagehide) clears both the waiting ask and the held queue.
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(await waitingError).toContain('session changed')
    expect(
      mounted.view.container.querySelector('[data-slot="app-ask-confirm"]'),
    ).toBeNull()
    expect(useDossierQueue.getState().buckets).toEqual({})
  } finally {
    for (const frame of frames) frame.close()
    bootSpy.mockRestore()
    compile.mockRestore()
    useDossierQueue.setState({ buckets: {} })
  }
}, 30_000)

test('stopping an App while viewing another conversation drops its held questions from the original conversation', async () => {
  useDossierQueue.setState({ buckets: {} })
  const store = await appDocumentFixture()
  await store.remote('<p>Shortlist</p>')
  const app = new AppDocument('app-document', store.api, store.change)
  const sentA: Array<AppendMessage> = []
  const sentB: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const frames: Array<Frame> = []
  try {
    const mounted = await appInConversation(app, sentA, {
      threadId: 'thread-a',
      running: true,
    })
    frames.push(mounted.frame)

    // Hold a question while thread-a is running.
    await askAndConfirm(
      mounted.view.container,
      mounted.frame,
      'Held in thread A',
    )
    expect(Object.keys(useDossierQueue.getState().buckets)).toHaveLength(1)

    // Switch to thread-b (elsewhere = true) and stop the App there.
    await mounted.view.rerender(
      <Conversation threadId="thread-b" running={false} sent={sentB}>
        <DocumentAppView app={app} initiallyRunning elsewhere />
      </Conversation>,
    )
    await click(buttonNamed(mounted.view.container, 'Stop App')!)

    // The held question from thread-a was dropped immediately.
    expect(useDossierQueue.getState().buckets).toEqual({})
    expect(sentA).toHaveLength(0)
    expect(sentB).toHaveLength(0)
  } finally {
    for (const frame of frames) frame.close()
    compile.mockRestore()
    useDossierQueue.setState({ buckets: {} })
  }
}, 30_000)

test('a composer slot first rendered in a detached portal, attached, moved, or hidden with visibility:hidden tracks inert and visibility', async () => {
  const store = await appDocumentFixture()
  await store.remote('<p>Portal App</p>')
  const app = new AppDocument('app-portal', store.api, store.change)
  const sent: Array<AppendMessage> = []
  const compile = spyOn(hosted, 'hostedAppDocument').mockImplementation((html) =>
    originalHosted(html, esbuild),
  )
  const restoreObserver = saveProperty(globalThis, 'ResizeObserver')
  const restoreRect = saveProperty(
    HTMLElement.prototype,
    'getBoundingClientRect',
  )
  const observed = new Map<Element, Set<ResizeObserverCallback>>()
  class LayoutRO implements ResizeObserver {
    constructor(private readonly cb: ResizeObserverCallback) {}
    observe(el: Element) {
      let set = observed.get(el)
      if (!set) {
        set = new Set()
        observed.set(el, set)
      }
      set.add(this.cb)
    }
    unobserve(el: Element) {
      observed.get(el)?.delete(this.cb)
    }
    disconnect() {
      for (const set of observed.values()) set.delete(this.cb)
    }
  }
  const notifyLayout = () => {
    for (const [el, cbs] of observed) {
      const width = el.isConnected ? 600 : 0
      const entry = {
        target: el,
        contentRect: { width, height: 0 },
        borderBoxSize: [{ inlineSize: width, blockSize: 0 }],
      } as unknown as ResizeObserverEntry
      for (const cb of cbs) cb([entry], {} as ResizeObserver)
    }
  }
  globalThis.ResizeObserver = LayoutRO
  HTMLElement.prototype.getBoundingClientRect = function () {
    return new DOMRect(0, 0, this.isConnected ? 600 : 0, 0)
  }

  function DetachedPortalSlot({ which }: { which: 'first' | 'second' }) {
    const [layer] = useState(() => {
      const div = document.createElement('div')
      div.style.display = 'contents'
      return div
    })
    const firstRef = useRef<HTMLDivElement | null>(null)
    const secondRef = useRef<HTMLDivElement | null>(null)
    useLayoutEffect(() => {
      const target = which === 'first' ? firstRef.current : secondRef.current
      if (target && layer.parentElement !== target) target.append(layer)
    }, [layer, which])
    return (
      <>
        <div data-slot="sheet-first" ref={firstRef} />
        <div data-slot="sheet-second" ref={secondRef} />
        {createPortal(<ComposerAppAsk />, layer)}
      </>
    )
  }

  const portalTree = (which: 'first' | 'second') => (
    <Conversation threadId="thread-portal" running={false} sent={sent}>
      <div data-slot="app-col">
        <DocumentAppView app={app} initiallyRunning />
      </div>
      <DetachedPortalSlot which={which} />
      <div data-slot="host-wrap">
        <ArtifactRuntimeHostAppAsk />
      </div>
    </Conversation>
  )

  const frames: Array<Frame> = []
  try {
    const view = await render(portalTree('first'))
    const frame = await connectAppFrame(
      view.container.querySelector('[data-slot="app-col"]')!,
    )
    frames.push(frame)
    await act(async () => {
      notifyLayout()
    })

    const askError = call<PageMethods, 'dossier.ask'>(frame.rpc, 'dossier.ask', {
      text: 'Portal prompt',
      context: {},
    }).then(
      () => '',
      (e: Error) => e.message,
    )
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="sheet-first"] [data-slot="app-ask-confirm"]',
      ),
    )

    // 1. Setting inert on sheet-first (attached AFTER child effect ran) hands off to host.
    const first = view.container.querySelector<HTMLElement>(
      '[data-slot="sheet-first"]',
    )!
    await act(async () => {
      first.setAttribute('inert', '')
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    )
    await act(async () => {
      first.removeAttribute('inert')
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="sheet-first"] [data-slot="app-ask-confirm"]',
      ),
    )

    // 2. Moving the portal container into sheet-second still observes inert on sheet-second.
    await view.rerender(portalTree('second'))
    await act(async () => {
      notifyLayout()
    })
    const second = view.container.querySelector<HTMLElement>(
      '[data-slot="sheet-second"]',
    )!
    await act(async () => {
      second.setAttribute('inert', '')
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    )

    // 3. visibility: hidden on an ancestor hides the composer slot without touching inert or calling notifyLayout().
    await act(async () => {
      second.removeAttribute('inert')
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="sheet-second"] [data-slot="app-ask-confirm"]',
      ),
    )
    await act(async () => {
      second.style.visibility = 'hidden'
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(
      view.container.querySelector(
        '[data-slot="sheet-second"] [data-slot="app-ask-confirm"]',
      ),
    ).toBeNull()
    await act(async () => {
      second.style.visibility = ''
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="sheet-second"] [data-slot="app-ask-confirm"]',
      ),
    )
    await act(async () => {
      second.style.visibility = 'hidden'
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    )

    await click(
      buttonNamed(
        view.container.querySelector('[data-slot="host-wrap"]')!,
        'Cancel',
      )!,
    )
    expect(await askError).toContain('Cancel')
  } finally {
    for (const frame of frames) frame.close()
    restoreObserver()
    restoreRect()
    compile.mockRestore()
  }
}, 30_000)

test('AppAskConfirm keeps Space blocked when it was pressed during the wait and held again without a fresh press', async () => {
  let sends = 0
  const timers = installAskTimers()
  try {
    const view = await render(
      <AppAskConfirm
        pending={{
          id: 'ask-fast-rehold',
          documentId: 'doc-1',
          origin: { kind: 'app', name: 'Key App' },
          text: 'Fast rehold test',
        }}
        onSend={() => {
          sends += 1
        }}
        onCancel={() => {}}
      />,
    )
    const sendBtn = buttonNamed(view.container, 'Send')!
    sendBtn.focus()

    // Pressed during the wait and released after it.
    await userKey(sendBtn, 'keydown', ' ')
    await timers.flush()
    expect(await userKey(sendBtn, 'keyup', ' ')).toBe(true)
    // A repeat with no fresh keydown belongs to a press that began elsewhere.
    expect(await userKey(sendBtn, 'keydown', ' ', true)).toBe(true)
    expect(await userKey(sendBtn, 'keyup', ' ')).toBe(true)
    expect(sends).toBe(0)

    // A fresh press sends once.
    await userKey(sendBtn, 'keydown', ' ')
    await userKey(sendBtn, 'keyup', ' ')
    expect(sends).toBe(1)
  } finally {
    timers.restore()
  }
})

test('ComposerAppAsk reacts to ancestor style.visibility on a detached portal without inert or resize, does not mutate ancestors in a loop, and disconnects the shared inert observer when the last slot unmounts', async () => {
  const sent: Array<AppendMessage> = []
  const restoreRect = saveProperty(
    HTMLElement.prototype,
    'getBoundingClientRect',
  )
  HTMLElement.prototype.getBoundingClientRect = function () {
    return new DOMRect(0, 0, this.isConnected ? 600 : 0, 0)
  }

  // Track shared documentElement inert MutationObserver connections/disconnections.
  const restoreObserve = saveProperty(MutationObserver.prototype, 'observe')
  const restoreDisconnect = saveProperty(
    MutationObserver.prototype,
    'disconnect',
  )
  const origObserve = MutationObserver.prototype.observe
  const origDisconnect = MutationObserver.prototype.disconnect
  const inertObservers = new Set<MutationObserver>()
  let inertDisconnects = 0
  MutationObserver.prototype.observe = function (
    target: Node,
    options?: MutationObserverInit,
  ) {
    if (
      target === document.documentElement &&
      options?.attributeFilter?.includes('inert')
    ) {
      inertObservers.add(this)
    }
    return origObserve.call(this, target, options)
  }
  MutationObserver.prototype.disconnect = function () {
    if (inertObservers.has(this)) inertDisconnects += 1
    return origDisconnect.call(this)
  }

  function DetachedPortal({ showHost }: { showHost: boolean }) {
    const [layer] = useState(() => {
      const div = document.createElement('div')
      div.style.display = 'contents'
      return div
    })
    const sheetRef = useRef<HTMLDivElement | null>(null)
    useLayoutEffect(() => {
      if (sheetRef.current && layer.parentElement !== sheetRef.current) {
        sheetRef.current.append(layer)
      }
    }, [layer])
    return (
      <Conversation threadId="thread-vis-only" running={false} sent={sent}>
        <div data-slot="dock-overlay" ref={sheetRef} />
        {createPortal(<ComposerAppAsk />, layer)}
        {showHost ? (
          <div data-slot="host-wrap">
            <ArtifactRuntimeHostAppAsk />
          </div>
        ) : null}
      </Conversation>
    )
  }

  let unpub: (() => void) | undefined
  let ancestorMutations = 0
  let watchOverlay: MutationObserver | undefined
  try {
    const view = await render(<DetachedPortal showHost />)
    // Wait a microtask (no ResizeObserver notification!) so post-mount refresh runs.
    await act(async () => {
      await Promise.resolve()
    })
    expect(inertObservers.size).toBe(1)

    unpub = publishPendingAsk({
      id: 'ask-vis-only',
      documentId: 'doc-1',
      conversation: 'thread-vis-only',
      origin: { kind: 'app', name: 'Dock App' },
      text: 'Hide by visibility only',
      onSend: () => {},
      onCancel: () => {},
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="dock-overlay"] [data-slot="app-ask-confirm"]',
      ),
    )

    const overlay = view.container.querySelector<HTMLElement>(
      '[data-slot="dock-overlay"]',
    )!
    watchOverlay = new MutationObserver((records) => {
      ancestorMutations += records.length
    })
    watchOverlay.observe(overlay, {
      attributes: true,
      attributeFilter: ['style', 'class'],
    })

    // Toggle style.visibility = hidden and back WITHOUT inert and WITHOUT resize.
    await act(async () => {
      overlay.style.visibility = 'hidden'
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(
      view.container.querySelector(
        '[data-slot="dock-overlay"] [data-slot="app-ask-confirm"]',
      ),
    ).toBeNull()

    await act(async () => {
      overlay.style.visibility = ''
    })
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="dock-overlay"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(
      view.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    ).toBeNull()
    // Only the two intentional style.visibility changes happened on the ancestor (no loop).
    expect(ancestorMutations).toBe(2)

    // Unmounting one of two slots keeps the shared inert observer connected.
    await view.rerender(<DetachedPortal showHost={false} />)
    expect(inertDisconnects).toBe(0)

    // Unmounting the last slot disconnects the shared inert observer.
    await view.unmount()
    expect(inertDisconnects).toBe(1)

    // Mounting a fresh slot reconnects a new shared inert observer.
    const view2 = await render(<DetachedPortal showHost />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(inertObservers.size).toBe(2)
    const overlay2 = view2.container.querySelector<HTMLElement>(
      '[data-slot="dock-overlay"]',
    )!
    await act(async () => {
      overlay2.setAttribute('inert', '')
    })
    await waitFor(() =>
      view2.container.querySelector(
        '[data-slot="host-wrap"] [data-slot="app-ask-confirm"]',
      ),
    )
    await view2.unmount()
    expect(inertDisconnects).toBe(2)
  } finally {
    watchOverlay?.disconnect()
    unpub?.()
    restoreObserve()
    restoreDisconnect()
    restoreRect()
  }
})

test('AppAskConfirm blocks a mouse press held across a request change, owner change, or hidden page, and keeps untrusted events from reaching the press guard', async () => {
  const sent: Array<string> = []
  const timers = installAskTimers()
  let currentPrincipal = 'person-a'
  const bootSpy = spyOn(theorem().session, 'bootstrap').mockImplementation(
    (() =>
      Promise.resolve({
        csrfToken: `csrf-${currentPrincipal}`,
        tenantId: 'tenant-1',
        principalId: currentPrincipal,
      })) as never,
  )
  const savedVisibility = Object.getOwnPropertyDescriptor(
    document,
    'visibilityState',
  )
  const setVisibility = (value: 'visible' | 'hidden') => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value,
    })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  const pointerOn = (
    el: HTMLElement,
    type: 'pointerdown' | 'pointercancel',
    trusted: boolean,
  ) => {
    const ev = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'isTrusted', { value: trusted })
    el.dispatchEvent(ev)
  }
  const clickOn = (el: HTMLElement, trusted: boolean, detail: number) => {
    const ev = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail,
    })
    Object.defineProperty(ev, 'isTrusted', { value: trusted })
    el.dispatchEvent(ev)
  }
  const keyEventOn = (
    el: HTMLElement,
    type: 'keydown' | 'keyup',
    key: string,
    trusted: boolean,
    repeat = false,
  ) => {
    const ev = new KeyboardEvent(type, {
      key,
      repeat,
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(ev, 'isTrusted', { value: trusted })
    el.dispatchEvent(ev)
    return ev
  }

  try {
    await bootstrap(true)
    const askA = {
      id: 'ask-held-a',
      documentId: 'doc-1',
      origin: { kind: 'app' as const, name: 'Board' },
      text: 'Request A',
    }
    const askB = {
      id: 'ask-held-b',
      documentId: 'doc-1',
      origin: { kind: 'app' as const, name: 'Board' },
      text: 'Request B',
    }
    const renderAsk = (pending: typeof askA) => (
      <AppAskConfirm
        pending={pending}
        onSend={() => sent.push(pending.text)}
        onCancel={() => {}}
      />
    )
    const view = await render(renderAsk(askA))
    const sendBtn = buttonNamed(view.container, 'Send')!
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    // 1. Mouse press held on Request A -> request swaps to B -> settles -> release sends nothing;
    //    a fresh full press then sends Request B once.
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
    })
    await view.rerender(renderAsk(askB))
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()
    await act(async () => {
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual([])
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B'])

    // 2. Mouse press held across an owner change -> settles -> release sends nothing;
    //    a fresh full press sends once.
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
    })
    currentPrincipal = 'person-b'
    await act(async () => {
      await expect(bootstrap(true)).rejects.toThrow('Reload this page')
    })
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    await timers.flush()
    await act(async () => {
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B'])
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B', 'Request B'])

    // 3. Mouse press held across a hidden page -> returns visible & settles -> release sends nothing;
    //    a fresh full press sends once.
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
      setVisibility('hidden')
    })
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    await act(async () => {
      setVisibility('visible')
    })
    await timers.flush()
    await act(async () => {
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B', 'Request B'])
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B', 'Request B', 'Request B'])

    // 4. Untrusted pointerdown after settle must NOT overwrite a held trusted press's stale record.
    const askC = { ...askB, id: 'ask-held-c', text: 'Request C' }
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
    })
    await view.rerender(renderAsk(askC))
    await timers.flush()
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', false)
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B', 'Request B', 'Request B'])

    // 5. Untrusted click after settle must NEITHER send NOR consume a held trusted press's stale record.
    const askD = { ...askB, id: 'ask-held-d', text: 'Request D' }
    await act(async () => {
      pointerOn(sendBtn, 'pointerdown', true)
    })
    await view.rerender(renderAsk(askD))
    await timers.flush()
    await act(async () => {
      clickOn(sendBtn, false, 1)
      clickOn(sendBtn, false, 0)
      pointerOn(sendBtn, 'pointercancel', false)
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B', 'Request B', 'Request B'])

    // 6. Untrusted Space keydown/keyup must NOT overwrite or clear a held trusted Space press.
    const askE = { ...askB, id: 'ask-held-e', text: 'Request E' }
    await act(async () => {
      keyEventOn(sendBtn, 'keydown', ' ', true)
    })
    await view.rerender(renderAsk(askE))
    await timers.flush()
    let trustedUp!: KeyboardEvent
    await act(async () => {
      keyEventOn(sendBtn, 'keydown', ' ', false)
      keyEventOn(sendBtn, 'keyup', ' ', false)
      trustedUp = keyEventOn(sendBtn, 'keyup', ' ', true)
    })
    expect(trustedUp.defaultPrevented).toBe(true)
    expect(sent).toEqual(['Request B', 'Request B', 'Request B'])

    // 7. Untrusted clicks on a ready button never send, while a trusted label/AT click
    //    (detail: 1 with no pointerdown) sends once after the wait.
    await act(async () => {
      clickOn(sendBtn, false, 1)
      clickOn(sendBtn, false, 0)
    })
    expect(sent).toEqual(['Request B', 'Request B', 'Request B'])
    await act(async () => {
      clickOn(sendBtn, true, 1)
    })
    expect(sent).toEqual(['Request B', 'Request B', 'Request B', 'Request E'])

    // 8. An untrusted keyup does not use up the person's own held Space press.
    await act(async () => {
      keyEventOn(sendBtn, 'keydown', ' ', true)
      keyEventOn(sendBtn, 'keyup', ' ', false)
      trustedUp = keyEventOn(sendBtn, 'keyup', ' ', true)
    })
    expect(trustedUp.defaultPrevented).toBe(false)
  } finally {
    timers.restore()
    bootSpy.mockRestore()
    if (savedVisibility) {
      Object.defineProperty(document, 'visibilityState', savedVisibility)
    } else {
      delete (document as { visibilityState?: unknown }).visibilityState
    }
  }
})
