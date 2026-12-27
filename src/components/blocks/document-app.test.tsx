import { act } from 'react'
import type { ReactNode } from 'react'
import * as esbuild from 'esbuild-wasm'
import { call, serve } from '@/lib/blocks/sandbox/protocol'
import type {
  DossierState,
  PageMethods,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import { BLOCK_SANDBOX } from '@/lib/blocks/executor'
import * as hosted from '@/lib/blocks/hosted-app'
import { answerAppRequest } from '@/lib/blocks/app-operations'
import { afterEach, expect, spyOn, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import type { TheoremContextReference } from '@theoremharness/sdk'
import { AppDocument } from '@/lib/theorem/apps'
import { useComposerReferences } from '@/components/chat/composer-references'
import { DOSSIER_METADATA } from '@/lib/theorem/app-dossier'
import { bootstrap, theorem } from '@/lib/theorem/client'
import { useDossierQueue } from '@/lib/theorem/dossier-queue'
import { ORIGIN_METADATA } from '@/lib/theorem/message-origin'
import { AppAskConfirm } from './app-ask-confirm'
import { ArtifactRuntimeHostAppAsk, ComposerAppAsk } from './app-ask-slots'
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

function keyOn(
  element: Element,
  key: string,
  { trusted = true, repeat = false } = {},
) {
  return act(async () => {
    const event = new KeyboardEvent('keydown', {
      key,
      repeat,
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, 'isTrusted', { value: trusted })
    element.dispatchEvent(event)
  })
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
      await bootstrap(true)
    })
    expect(sendBtn.getAttribute('aria-disabled')).toBe('true')
    await timers.flush()
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()

    // 6. Keys: Space pressed before ready (or repeated Enter/Space without fresh arm) never sends;
    //    a fresh Space press held into repeat after ready still sends.
    await act(async () => window.dispatchEvent(new Event('pageshow')))
    await keyOn(sendBtn, ' ', { trusted: true, repeat: false })
    await timers.flush()
    await press(sendBtn, true, 0)
    expect(sentCount).toBe(0)

    await keyOn(sendBtn, 'Enter', { trusted: true, repeat: true })
    await press(sendBtn, true, 0)
    expect(sentCount).toBe(0)

    await keyOn(sendBtn, ' ', { trusted: true, repeat: false })
    await keyOn(sendBtn, ' ', { trusted: true, repeat: true })
    await press(sendBtn, true, 0)
    expect(sentCount).toBe(1)

    await keyOn(sendBtn, 'Enter', { trusted: true, repeat: false })
    await press(sendBtn, true, 0)
    expect(sentCount).toBe(2)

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

test('AppAskConfirm renders in exactly one fixed place: composer slot when visible, runtime-host strip when composer is hidden', async () => {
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
        <div data-slot="app-column">
          <DocumentAppView app={app} initiallyRunning />
        </div>
        <div data-slot="thread-wrap">
          <ComposerAppAsk />
        </div>
        <ArtifactRuntimeHostAppAsk />
      </Conversation>,
    )
    const frame = await connectAppFrame(view.container)
    frames.push(frame)
    timers = installAskTimers()

    const askPromise = call<PageMethods, 'dossier.ask'>(frame.rpc, 'dossier.ask', {
      text: 'Fixed-place prompt',
      context: {},
    })

    // 1. Composer visible: rendered ONLY inside ComposerAppAsk (not inside DocumentAppView or runtime host).
    const inComposer = await waitFor(() =>
      view.container.querySelector<HTMLElement>(
        '[data-slot="composer-app-ask"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(1)
    expect(
      view.container.querySelector('[data-slot="app-column"] [data-slot="app-ask-confirm"]'),
    ).toBeNull()
    expect(view.container.querySelector('[data-slot="artifact-runtime-app-ask"]')).toBeNull()
    expect(inComposer.querySelector('[data-slot="app-ask-text"]')?.textContent).toBe(
      'Fixed-place prompt',
    )

    // 2. Composer hidden (e.g. Page AppModule / another mode): ownership transfers to ArtifactRuntimeHostAppAsk.
    const threadWrap = view.container.querySelector<HTMLElement>('[data-slot="thread-wrap"]')!
    await act(async () => {
      threadWrap.hidden = true
    })
    const inHost = await waitFor(() =>
      view.container.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-app-ask"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(1)
    expect(inHost.closest('[data-runtime-exclusion]')).not.toBeNull()

    // Send from the fixed runtime-host strip works after the fresh 500 ms wait.
    await timers.flush()
    const sendBtn = buttonNamed(inHost, 'Send')!
    expect(sendBtn.getAttribute('aria-disabled')).toBeNull()
    await press(sendBtn, true)
    await askPromise
    expect(sent).toHaveLength(1)
    expect(askedText(sent[0]!)).toBe('Fixed-place prompt')
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(0)

    // 3. Composer already hidden BEFORE a new ask arrives (e.g. switched to Page mode first):
    //    the ask goes straight to ArtifactRuntimeHostAppAsk without landing in the hidden composer.
    const secondPromise = call<PageMethods, 'dossier.ask'>(frame.rpc, 'dossier.ask', {
      text: 'Asked while composer already hidden',
      context: {},
    })
    const inHost2 = await waitFor(() =>
      view.container.querySelector<HTMLElement>(
        '[data-slot="artifact-runtime-app-ask"] [data-slot="app-ask-confirm"]',
      ),
    )
    expect(view.container.querySelectorAll('[data-slot="app-ask-confirm"]')).toHaveLength(1)
    expect(
      view.container.querySelector('[data-slot="composer-app-ask"] [data-slot="app-ask-confirm"]'),
    ).toBeNull()
    await timers.flush()
    await press(buttonNamed(inHost2, 'Send')!, true)
    await secondPromise
    expect(sent).toHaveLength(2)
  } finally {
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
      await bootstrap(true)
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
