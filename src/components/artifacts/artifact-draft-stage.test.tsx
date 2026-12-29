import { afterAll, afterEach, beforeAll, expect, test, spyOn } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import { act, useState } from 'react'
import { toHistoryMessages } from '@/lib/theorem/message-history'
import type { Theorem } from '@/lib/theorem/client'
import { useFollow } from '@/components/ide/follow'
import { WorkspaceSurface } from '@/components/shell/workspace-surface'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from '../chat/theorem-parts'
import { ArtifactDraftStage, HANDOVER_MS } from './artifact-draft-stage'
import type { TheoremArtifact } from './artifact-model'
import {
  DISMISSALS_KEPT,
  isWorkspaceStageOpen,
  useArtifactRuntimes,
} from './artifact-runtime'
import type { RuntimeRecord } from './artifact-runtime'
import {
  ArtifactRuntimeHost,
  HostedArtifact,
  mountRuntimes,
  RuntimeSurfaceContext,
} from './artifact-runtime-host'
import { readToolProgress } from './tool-progress'

type StoredPart = Theorem.Message['parts'][number]

const progress = (
  extra: Record<string, unknown> = {},
  partId = 'progress-1',
): StoredPart => ({
  partId,
  type: 'tool_progress',
  payload: {
    type: 'tool_progress',
    partId,
    toolName: 'write_app',
    status: 'running',
    streaming: true,
    step: 1,
    callIndex: 0,
    callId: 'c1',
    title: 'Dune field',
    stack: 'procedural-3d',
    bytesStreamed: 2048,
    linesStreamed: 40,
    ...extra,
  },
})

const call: StoredPart = {
  partId: 'call-1',
  type: 'tool_call',
  payload: { toolCallId: 'c1', toolName: 'write_app', safeArguments: {} },
}
const result = (status: 'complete' | 'failed'): StoredPart => ({
  partId: 'result-1',
  type: 'tool_result',
  payload: { toolCallId: 'c1', status, safeOutput: {} },
})

type Reply = {
  id?: string
  parts: StoredPart[]
  running?: boolean
  /** The page gave up reconnecting before the run said how it ended. */
  lost?: boolean
}

function messagesOf({
  id = 'answer',
  parts,
  running = true,
  lost = false,
}: Reply) {
  const project = running ? toAssistantMessages : toHistoryMessages
  const projected = project([
    {
      schema: 'theorem.chat.message.v1',
      messageId: id,
      tenantId: 'tenant',
      threadId: 'thread',
      originBranchId: 'branch',
      role: 'assistant',
      createdAtMs: 1,
      parts: [
        ...parts,
        { partId: 'text', type: 'text', payload: { text: 'Working on it.' } },
      ],
    },
  ])
  return projected.map((message): ThreadMessageLike => ({
    ...message,
    status: lost
      ? { type: 'incomplete', reason: 'error' }
      : running
        ? { type: 'running' }
        : { type: 'complete', reason: 'stop' },
    ...(lost ? { metadata: { custom: { theoremReconnecting: true } } } : {}),
  }))
}

const artifact: TheoremArtifact = {
  partId: 'part-1',
  artifactId: 'counter',
  revision: '1',
  kind: 'app',
  rendererId: 'theorem-app',
  contractVersion: '1',
  lifecycle: 'ready',
  patchSequence: 1,
  title: 'Counter',
  content: '',
  language: undefined,
  fallbackText: 'Counter',
  payloadRef: undefined,
  runId: undefined,
  sourceTool: undefined,
  documentId: 'counter-doc',
  documentPosition: 1,
}

function CounterRuntime({ runtime }: { runtime: RuntimeRecord }) {
  const [count, setCount] = useState(0)
  return (
    <button data-for={runtime.id} onClick={() => setCount((n) => n + 1)}>
      Count {count}
    </button>
  )
}
mountRuntimes({ 'draft-test-counter': { Runtime: CounterRuntime } })

const queryClient = new QueryClient()

function App({
  reply,
  conversationShown = true,
  stage = true,
  runtime = false,
  thread = false,
  revision = '1',
}: {
  reply: Reply
  conversationShown?: boolean
  stage?: boolean
  runtime?: boolean
  thread?: boolean
  revision?: string
}) {
  const store = useExternalStoreRuntime({
    messages: messagesOf(reply),
    isRunning: reply.running ?? true,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <QueryClientProvider client={queryClient}>
      <AssistantRuntimeProvider runtime={store}>
        <TheoremPartRenderers />
        <ArtifactRuntimeHost />
        {stage && <ArtifactDraftStage conversationShown={conversationShown} />}
        <div data-workspace-area="">
          <WorkspaceSurface />
          <button>Open in thread</button>
          <div data-runtime-exclusion="">
            <textarea aria-label="Message" />
          </div>
          {runtime && (
            <RuntimeSurfaceContext value="inline">
              <HostedArtifact
                artifact={{ ...artifact, revision }}
                documentId="counter-doc"
                renderer="draft-test-counter"
              />
            </RuntimeSurfaceContext>
          )}
          {thread && <Thread autoFocus={false} />}
        </div>
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}

const stageNode = () =>
  document.querySelector<HTMLElement>('[data-slot="artifact-draft-stage"]')
const announced = () =>
  document.querySelector('[data-slot="artifact-draft-announcer"]')?.textContent
const notice = () =>
  document.querySelector<HTMLElement>('[data-slot="artifact-update-notice"]')
const state = () => useArtifactRuntimes.getState()
const updateSaid = () =>
  document.querySelector('[data-slot="artifact-update-announcer"]')?.textContent
const writing: Reply = { parts: [progress()] }

// The thread's thinking indicator and the composer wait on fonts; happy-dom has none.
beforeAll(() => {
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      status: 'loaded',
      ready: Promise.resolve(),
      addEventListener() {},
      removeEventListener() {},
    },
  })
})
afterAll(() => Reflect.deleteProperty(document, 'fonts'))
afterEach(async () => {
  await cleanup()
  state().reset()
  useFollow.getState().resume()
})

test('an engine that reports no progress leaves the page as it was', async () => {
  await render(<App reply={{ parts: [call] }} runtime />)
  await waitFor(() => document.querySelector('[data-for]'))
  expect(stageNode()).toBeNull()
  expect(announced()).toBeUndefined()
  expect(notice()).toBeNull()
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

test('a write being streamed shows a draft that says it does not run', async () => {
  await render(
    <App
      reply={{
        parts: [
          progress({
            modules: [
              { path: 'main.js', status: 'streaming', bytes: 900, lines: 20 },
            ],
            milestones: ['camera'],
            sourcePreview: '<script>window.ran = true</script>',
          }),
        ],
      }}
    />,
  )
  const draft = await waitFor(stageNode)
  expect(draft.getAttribute('aria-label')).toBe('Draft of Dune field')
  expect(draft.dataset.state).toBe('writing')
  expect(draft.textContent).toContain('Draft')
  expect(draft.textContent).toContain('3D scene')
  expect(draft.textContent).toContain(
    'Still being written. Nothing here runs yet.',
  )
  expect(draft.textContent).toContain('2.0 KB · 40 lines of source so far')
  expect(draft.textContent).toContain('main.js')
  expect(draft.textContent).toContain('writing · 20 lines')
  expect(draft.textContent).toContain('Camera')
  // The source is text in a closed disclosure: nothing is made of it.
  const details = draft.querySelector('details')!
  expect(details.open).toBeFalse()
  expect(details.querySelector('code')?.textContent).toBe(
    '<script>window.ran = true</script>',
  )
  expect(draft.querySelector('script, iframe, object, embed')).toBeNull()
  expect(draft.querySelector('progress')?.hasAttribute('value')).toBeFalse()
  expect(isWorkspaceStageOpen(state())).toBeTrue()
  expect(announced()).toBe(
    'Dune field: draft being written, not runnable yet. Camera.',
  )
})

test('a delta updates the same draft, and keeps the colour and tone it was given', async () => {
  const one = { path: 'main.js', status: 'streaming', bytes: 900, lines: 20 }
  const { rerender } = await render(
    <App
      reply={{
        parts: [
          progress({
            stageTone: 'dark',
            backgroundColor: '#0a0d1a',
            modules: [one],
          }),
        ],
      }}
    />,
  )
  const draft = await waitFor(stageNode)
  expect(draft.dataset.stageTone).toBe('dark')
  await rerender(
    <App
      reply={{
        parts: [
          progress({
            title: undefined,
            stack: undefined,
            modules: [{ ...one, status: 'ready' }],
          }),
        ],
      }}
    />,
  )
  await waitFor(() => draft.textContent.includes('written · 20 lines'))
  expect(stageNode()).toBe(draft)
  expect(draft.dataset.stageTone).toBe('dark')
  expect(draft.style.backgroundColor).toBe('#0a0d1a')
  expect(draft.getAttribute('aria-label')).toBe('Draft of Dune field')
})

test('a draft that has no title or source yet is still a draft', async () => {
  await render(
    <App
      reply={{
        parts: [progress({ title: undefined, stack: undefined })],
      }}
    />,
  )
  const draft = await waitFor(stageNode)
  expect(draft.textContent).toContain('Draft')
  expect(draft.querySelector('pre')).toBeNull()
})

test('finished arguments are not an accepted app, and a refusal takes the draft away', async () => {
  const done = progress({ status: 'complete', streaming: false })
  const { rerender } = await render(<App reply={writing} />)
  const draft = await waitFor(stageNode)
  await rerender(<App reply={{ parts: [done, call] }} />)
  await waitFor(() => draft.dataset.state === 'checking')
  expect(draft.textContent).toContain(
    'It is not running until Theorem accepts it.',
  )
  await rerender(<App reply={{ parts: [done, call, result('failed')] }} />)
  await waitFor(() => !stageNode())
  expect(isWorkspaceStageOpen(state())).toBeFalse()
  expect(announced()).toBe('Dune field: not accepted.')
})

test('a run that stops mid-write leaves no draft', async () => {
  const { rerender } = await render(<App reply={writing} />)
  await waitFor(stageNode)
  await rerender(<App reply={{ parts: [progress()], running: false }} />)
  await waitFor(() => !stageNode())
  expect(isWorkspaceStageOpen(state())).toBeFalse()
  expect(announced()).toBe('Dune field: stopped before it finished.')
})

test('nothing is drafted for history, a patch, another view, or someone not following', async () => {
  const patch = progress({ toolName: 'patch_app' })
  const { rerender } = await render(
    <App reply={{ parts: [progress()], running: false }} />,
  )
  expect(stageNode()).toBeNull()
  await rerender(<App reply={{ id: 'patch', parts: [patch] }} />)
  expect(stageNode()).toBeNull()
  await rerender(<App reply={writing} conversationShown={false} />)
  expect(stageNode()).toBeNull()
  await act(() => useFollow.getState().pause())
  await rerender(<App reply={writing} />)
  expect(stageNode()).toBeNull()
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

test('a closed draft stays closed for its run, and a later run drafts again', async () => {
  const { rerender } = await render(<App reply={writing} />)
  const draft = await waitFor(stageNode)
  await click(buttonNamed(draft, 'Show conversation')!)
  await waitFor(() => !stageNode())
  await rerender(<App reply={{ parts: [progress({ bytesStreamed: 9000 })] }} />)
  expect(stageNode()).toBeNull()
  expect(isWorkspaceStageOpen(state())).toBeFalse()
  expect(state().declinedRuns).toEqual(['answer'])
  await rerender(<App reply={{ id: 'next', parts: [progress()] }} />)
  await waitFor(stageNode)
})

test('Escape closes the draft', async () => {
  await render(<App reply={writing} />)
  await waitFor(stageNode)
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  })
  await waitFor(() => !stageNode())
})

test('only a few closed drafts are remembered', () => {
  for (let n = 0; n < DISMISSALS_KEPT * 3; n++)
    state().dismissDraft(`run-${n}:p`, `run-${n}`)
  expect(state().dismissedDrafts).toHaveLength(DISMISSALS_KEPT)
  expect(state().declinedRuns).toHaveLength(DISMISSALS_KEPT)
  expect(state().dismissedDrafts.at(-1)).toBe(
    `run-${DISMISSALS_KEPT * 3 - 1}:p`,
  )
})

test('two writes in one step show one draft', async () => {
  await render(
    <App
      reply={{
        parts: [
          progress({ callId: 'a', title: 'First' }, 'a'),
          progress({ callId: 'b', title: 'Second', callIndex: 1 }, 'b'),
        ],
      }}
    />,
  )
  await waitFor(stageNode)
  const drafts = document.querySelectorAll('[data-slot="artifact-draft-stage"]')
  expect(drafts).toHaveLength(1)
  expect(drafts[0]?.getAttribute('aria-label')).toBe('Draft of Second')
})

test('switching conversations or unmounting leaves no stage behind', async () => {
  const { rerender } = await render(<App reply={writing} />)
  await waitFor(stageNode)
  await rerender(<App reply={{ id: 'elsewhere', parts: [], running: false }} />)
  await waitFor(() => !stageNode())
  expect(isWorkspaceStageOpen(state())).toBeFalse()

  await rerender(<App reply={writing} />)
  await waitFor(stageNode)
  await rerender(<App reply={writing} stage={false} />)
  expect(stageNode()).toBeNull()
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

test('a settled write that no runtime takes over lets the workspace go', async () => {
  const done = progress({ status: 'complete', streaming: false })
  const { rerender } = await render(<App reply={writing} />)
  await waitFor(stageNode)
  await rerender(<App reply={{ parts: [done, call, result('complete')] }} />)
  expect(stageNode()?.dataset.state).toBe('settled')
  await waitFor(() => !stageNode(), HANDOVER_MS * 3)
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

test('no draft covers a running app, and none comes up after the person closes one', async () => {
  const idle: Reply = { id: 'idle', parts: [], running: false }
  const { rerender } = await render(<App reply={idle} runtime />)
  await waitFor(() => document.querySelector('[data-for]'))
  const holder = Object.values(state().runtimes)[0]!.holder!
  // A write that names the running document never drafts over it.
  await rerender(
    <App
      reply={{ parts: [progress({ documentId: 'counter-doc' })] }}
      runtime
    />,
  )
  expect(stageNode()).toBeNull()
  // One that began while its workspace was open does not follow its closing.
  await act(() => state().expand(holder))
  await rerender(<App reply={{ id: 'other', parts: [progress()] }} runtime />)
  expect(stageNode()).toBeNull()
  await act(() => state().restore())
  expect(stageNode()).toBeNull()
})

test('a patch leaves the running app and its state alone, and says what became of it', async () => {
  const idle: Reply = { id: 'idle', parts: [], running: false }
  const patch = (extra: Record<string, unknown> = {}) =>
    progress({ toolName: 'patch_app', documentId: 'counter-doc', ...extra })
  const patchCall: StoredPart = {
    partId: 'call-1',
    type: 'tool_call',
    payload: { toolCallId: 'c1', toolName: 'patch_app', safeArguments: {} },
  }
  const { rerender } = await render(<App reply={idle} runtime />)
  const counter = await waitFor(() =>
    document.querySelector<HTMLButtonElement>('[data-for]'),
  )
  await act(() => state().expand(Object.values(state().runtimes)[0]!.holder!))
  await click(counter)

  await rerender(<App reply={{ parts: [patch()] }} runtime />)
  const pill = await waitFor(notice)
  expect(pill.textContent).toBe('Updating · you can keep using this')
  expect(stageNode()).toBeNull()
  expect(updateSaid()).toBe('Updating · you can keep using this')
  // The notice is out of the control's flow: the width the App keeps clear of
  // does not move with it.
  expect(pill.className).toContain('absolute')
  await click(counter)
  expect(counter.textContent).toBe('Count 2')
  expect(counter.isConnected).toBeTrue()

  await rerender(
    <App
      reply={{
        parts: [patch({ status: 'complete' }), patchCall, result('failed')],
      }}
      runtime
    />,
  )
  await waitFor(() => notice()?.dataset.state === 'refused')
  expect(notice()?.textContent).toBe(
    'Update not applied · still the previous version',
  )
  expect(updateSaid()).toBe('Update not applied · still the previous version')
  await click(counter)
  expect(counter.textContent).toBe('Count 3')
  expect(document.querySelector('[data-for]')).toBe(counter)

  await rerender(
    <App
      reply={{
        parts: [patch({ status: 'complete' }), patchCall, result('complete')],
      }}
      runtime
    />,
  )
  await waitFor(() => !notice())
  expect(document.querySelector('[data-for]')).toBe(counter)
})

test('a program run and a print beside a call change neither its draft nor its outcome', async () => {
  const beside = [
    {
      partId: 'run-1',
      type: 'program_run',
      payload: {
        partId: 'run-1',
        nodeId: 'graph-1',
        programId: 'program-1',
        state: 'awaiting_approval',
      },
    },
    {
      partId: 'print-1',
      type: 'mixed_artifact',
      payload: { partId: 'print-1', artifactId: 'mixed:1', revision: 2 },
    },
  ] as unknown as StoredPart[]
  // Both reach the message, so the draft below is judged beside them.
  const read = messagesOf({ parts: beside })[0]!.content as ReadonlyArray<{
    name?: string
  }>
  expect(read.map((part) => part.name)).toContain('theorem-program_run')
  expect(read.map((part) => part.name)).toContain('theorem-mixed_artifact')
  const { rerender } = await render(
    <App reply={{ parts: [progress(), ...beside] }} />,
  )
  const draft = await waitFor(stageNode)

  // A print's slot replaced while the source streams: the same draft stays.
  await rerender(
    <App
      reply={{
        parts: [
          progress({ bytesStreamed: 4096 }),
          beside[0]!,
          {
            ...beside[1]!,
            payload: { partId: 'print-1', artifactId: 'mixed:1', revision: 3 },
          },
        ],
      }}
    />,
  )
  expect(stageNode()).toBe(draft)

  await rerender(
    <App
      reply={{
        parts: [
          progress({ status: 'complete' }),
          call,
          ...beside,
          result('failed'),
        ],
      }}
    />,
  )
  await waitFor(() => !stageNode())
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

test('focus moves off what the draft covers and back, and stays in the composer', async () => {
  const idle: Reply = { id: 'idle', parts: [], running: false }
  const { rerender } = await render(<App reply={idle} />)
  const opener = buttonNamed(document.body, 'Open in thread')!
  opener.focus()
  await rerender(<App reply={writing} />)
  const draft = await waitFor(stageNode)
  const back = buttonNamed(draft, 'Show conversation')!
  expect(document.activeElement).toBe(back)
  await click(back)
  await waitFor(() => document.activeElement === opener)

  const composer = document.querySelector('textarea')!
  composer.focus()
  await rerender(<App reply={{ id: 'next', parts: [progress()] }} />)
  await waitFor(stageNode)
  expect(document.activeElement).toBe(composer)
})

/** The shape current servers send, one part under one `partId` for every call of a run. */
const older = (extra: Record<string, unknown> = {}): StoredPart => ({
  partId: 'progress-1',
  type: 'tool_progress',
  payload: {
    type: 'tool_progress',
    partId: 'progress-1',
    callIndex: 0,
    toolName: 'write_app',
    documentId: null,
    title: 'Dune field',
    bytesStreamed: 2048,
    stage: 'receiving_source',
    modules: [{ path: 'main.js', bytes: 2048, status: 'writing' }],
    streaming: true,
    ...extra,
  },
})
const received = {
  stage: 'source_received',
  streaming: false,
  modules: [{ path: 'main.js', bytes: 4096, status: 'ready' }],
}
const olderCall = (id: string): StoredPart => ({
  partId: `call-${id}`,
  type: 'tool_call',
  payload: { toolCallId: id, toolName: 'write_app', safeArguments: {} },
})
const olderResult = (
  id: string,
  status: 'complete' | 'failed',
): StoredPart => ({
  partId: `result-${id}`,
  type: 'tool_result',
  payload: { toolCallId: id, status, safeOutput: {} },
})

test('a draft from the older shape shows what is known and nothing else', async () => {
  const { rerender } = await render(<App reply={{ parts: [older()] }} />)
  const draft = await waitFor(stageNode)
  expect(draft.textContent).toContain('Dune field')
  expect(draft.textContent).toContain('2.0 KB of source so far')
  expect(draft.textContent).toContain('main.js')
  expect(draft.textContent).not.toContain('lines')
  expect(draft.querySelector('details')).toBeNull()
  expect(draft.querySelector('[aria-label="Reported so far"]')).toBeNull()
  expect(draft.dataset.stageTone).toBeUndefined()
  await rerender(<App reply={{ parts: [older(received)] }} />)
  await waitFor(() => draft.dataset.state === 'checking')
  expect(draft.textContent).toContain('written')
})

test('a later call under a finished partId drafts again and is not refused for the earlier one', async () => {
  const first = [olderCall('c1'), olderResult('c1', 'failed')]
  const { rerender } = await render(<App reply={{ parts: [older()] }} />)
  const draft = await waitFor(stageNode)
  await click(buttonNamed(draft, 'Show conversation')!)
  await waitFor(() => !stageNode())
  await rerender(<App reply={{ parts: [older(received), ...first] }} />)
  expect(stageNode()).toBeNull()

  // The retry takes the finished part's place: it was not the one closed.
  await rerender(<App reply={{ parts: [older(), ...first] }} />)
  await waitFor(stageNode)
  expect(state().declinedRuns).toEqual([])
  // Its source has arrived and its own call has not shown yet.
  await rerender(<App reply={{ parts: [older(received), ...first] }} />)
  await waitFor(() => stageNode()?.dataset.state === 'checking')
  await rerender(
    <App
      reply={{
        parts: [
          older(received),
          ...first,
          olderCall('c2'),
          olderResult('c2', 'failed'),
        ],
        running: false,
      }}
    />,
  )
  await waitFor(() => !stageNode())
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

test("a later call under a settled draft's partId does not leave it stuck", async () => {
  const first = [olderCall('c1'), olderResult('c1', 'complete')]
  const { rerender } = await render(<App reply={{ parts: [older()] }} />)
  await waitFor(stageNode)
  await rerender(
    <App
      reply={{
        parts: [
          older(received),
          ...first,
          {
            type: 'artifact',
            partId: 'first',
            payload: {
              artifactId: 'dune',
              artifactKind: 'app',
              payload: { title: 'Dune field' },
            },
          },
        ],
      }}
    />,
  )
  await waitFor(() => !stageNode(), HANDOVER_MS * 3)
  await rerender(<App reply={{ parts: [older(), ...first] }} />)
  await waitFor(() => stageNode()?.dataset.state === 'writing')
  await rerender(<App reply={{ parts: [older(), ...first], running: false }} />)
  await waitFor(() => !stageNode())
  expect(isWorkspaceStageOpen(state())).toBeFalse()
})

const outcomes = () =>
  [...document.querySelectorAll('[data-slot="app-outcome"]')].map(
    (node) => node.textContent,
  )

test('cancelled, rejected and unsaved apps are said in the reply itself', async () => {
  const done = progress({ status: 'complete', streaming: false })
  const show = (parts: StoredPart[], running: boolean) => (
    <App reply={{ parts, running }} thread />
  )
  const { rerender } = await render(show([progress()], true))
  await waitFor(stageNode)
  expect(
    document.querySelectorAll('[data-slot="artifact-draft-stage"]'),
  ).toHaveLength(1)
  expect(
    document.querySelector(
      '[data-slot="activity"] [data-slot="artifact-draft-stage"]',
    ),
  ).toBeNull()
  expect(outcomes()).toEqual([])
  // The person stops the reply: the last update still says it is streaming.
  await rerender(show([progress()], false))
  await waitFor(() => !stageNode())
  await waitFor(() => outcomes().length === 1)
  expect(outcomes()).toEqual([
    'One attempt at Dune field stopped before it finished. Nothing was saved from it.',
  ])
  await rerender(show([done, call, result('failed')], false))
  await waitFor(() => outcomes()[0]?.includes('was not accepted'))
  // Accepted arguments and an ended reply are still not a saved app.
  await rerender(show([done], false))
  await waitFor(
    () => outcomes()[0] === 'No app was saved from this draft of Dune field.',
  )
  await rerender(show([done, call, result('complete')], false))
  await waitFor(
    () => outcomes()[0] === 'No app was saved from this draft of Dune field.',
  )
  await rerender(
    show(
      [
        done,
        call,
        result('complete'),
        {
          partId: 'artifact-1',
          type: 'artifact',
          payload: {
            type: 'artifact',
            artifactId: 'dunes',
            revision: '1',
            artifactKind: 'app',
            payload: { title: 'Dune field', documentId: 'dune-doc' },
          },
        },
      ],
      false,
    ),
  )
  await waitFor(() => outcomes().length === 0)
})

test('a failed patch of a known App says the previous version is unchanged', async () => {
  await render(
    <App
      reply={{
        parts: [
          progress({
            toolName: 'patch_app',
            documentId: 'counter-doc',
            status: 'incomplete',
            streaming: false,
          }),
        ],
        running: false,
      }}
      thread
    />,
  )
  await waitFor(() => outcomes().length === 1)
  expect(outcomes()).toEqual([
    'One update to Dune field stopped before it finished. The previous version is unchanged.',
  ])
})

test('the line in the reply says what became of the call', async () => {
  const done = progress({ status: 'complete', streaming: false })
  const line = () =>
    document.querySelector<HTMLElement>('[data-part="theorem-tool-progress"]')
  const open = async () => {
    const step = document.querySelector<HTMLElement>(
      '[data-slot="activity"] [role="button"]',
    )
    if (step && step.getAttribute('aria-expanded') !== 'true') await click(step)
  }
  const { rerender } = await render(
    <App reply={writing} stage={false} thread />,
  )
  await waitFor(() => document.body.textContent.includes('Working on it.'))
  if (!line()) await open()
  await waitFor(() => line()?.textContent.includes('Building Dune field…'))
  await rerender(<App reply={{ parts: [done, call] }} stage={false} thread />)
  await waitFor(() =>
    line()?.textContent.includes('Dune field source received'),
  )
  await rerender(
    <App
      reply={{ parts: [done, call, result('failed')] }}
      stage={false}
      thread
    />,
  )
  await waitFor(() =>
    line()?.textContent.includes("Dune field wasn't accepted"),
  )
})

const draftOf = (n: number, extra: Record<string, unknown> = {}): StoredPart =>
  progress(
    {
      callId: `c${n}`,
      callIndex: n,
      status: 'complete',
      streaming: false,
      ...extra,
    },
    `progress-${n}`,
  )
const callOf = (n: number, toolName = 'write_app'): StoredPart => ({
  partId: `call-${n}`,
  type: 'tool_call',
  payload: { toolCallId: `c${n}`, toolName, safeArguments: {} },
})
const resultOf = (n: number, status: 'complete' | 'failed'): StoredPart => ({
  partId: `result-${n}`,
  type: 'tool_result',
  payload: { toolCallId: `c${n}`, status, safeOutput: {} },
})
const appPart = (documentId: string, title: string): StoredPart => ({
  partId: `artifact-${documentId}`,
  type: 'artifact',
  payload: {
    type: 'artifact',
    artifactId: documentId,
    revision: '1',
    artifactKind: 'app',
    payload: { title, documentId },
  },
})
const ended = (parts: StoredPart[]) => (
  <App reply={{ parts, running: false }} thread />
)

test('a refused write made good by a retry is not reported as unsaved', async () => {
  const refused = [draftOf(1), callOf(1), resultOf(1, 'failed')]
  const { rerender } = await render(ended(refused))
  await waitFor(() => outcomes().length === 1)
  expect(outcomes()).toEqual([
    'One attempt at Dune field was not accepted, so nothing was saved from it.',
  ])
  // Another App being saved says nothing about this one.
  await rerender(
    ended([
      ...refused,
      draftOf(2, { title: 'Kelp', step: 2 }),
      callOf(2),
      resultOf(2, 'complete'),
      appPart('kelp-doc', 'Kelp'),
    ]),
  )
  await waitFor(() => document.body.textContent.includes('Working on it.'))
  expect(outcomes()).toHaveLength(1)
  await rerender(
    ended([
      ...refused,
      draftOf(2, { step: 2 }),
      callOf(2),
      resultOf(2, 'complete'),
      appPart('dune-doc', 'Dune field'),
    ]),
  )
  await waitFor(() => outcomes().length === 0)
})

test('a failed patch followed by a good one in the same reply is not reported', async () => {
  const patched = (n: number) =>
    draftOf(n, { toolName: 'patch_app', documentId: 'counter-doc', step: n })
  const failed = [
    appPart('counter-doc', 'Counter'),
    patched(1),
    callOf(1, 'patch_app'),
    resultOf(1, 'failed'),
  ]
  const { rerender } = await render(ended(failed))
  await waitFor(() => outcomes().length === 1)
  // The good patch, a step later, shows its revision in a part of its own.
  await rerender(
    ended([
      ...failed,
      patched(2),
      callOf(2, 'patch_app'),
      { ...appPart('counter-doc', 'Counter'), partId: 'artifact-counter-2' },
      resultOf(2, 'complete'),
    ]),
  )
  await waitFor(() => outcomes().length === 0)
})

test('one of two patches in a step refused is said, without calling the app unchanged', async () => {
  const patched = (n: number) =>
    draftOf(n, {
      toolName: 'patch_app',
      documentId: 'counter-doc',
      title: 'Counter',
    })
  await render(
    ended([
      appPart('counter-doc', 'Counter'),
      patched(1),
      patched(2),
      callOf(1, 'patch_app'),
      { ...appPart('counter-doc', 'Counter'), partId: 'artifact-counter-2' },
      resultOf(1, 'complete'),
      callOf(2, 'patch_app'),
      resultOf(2, 'failed'),
    ]),
  )
  await waitFor(() => outcomes().length === 1)
  expect(outcomes()).toEqual(['One update to Counter was not applied.'])
})

test('a patch that names no document claims nothing about a previous version', async () => {
  await render(
    ended([
      progress({
        toolName: 'patch_app',
        title: undefined,
        status: 'incomplete',
        streaming: false,
      }),
    ]),
  )
  await waitFor(() => outcomes().length === 1)
  expect(outcomes()).toEqual([
    'One update to an app stopped before it finished.',
  ])
})

test('a run the page lost has an unknown outcome, not an unsaved one', async () => {
  await render(
    <App reply={{ parts: [draftOf(1)], running: false, lost: true }} thread />,
  )
  await waitFor(() => outcomes().length === 1)
  expect(outcomes()).toEqual([
    'The connection was lost before Dune field finished. Whether it was saved is unknown.',
  ])
})

test('how an update ended is not announced to someone who did not watch it', async () => {
  const old: Reply = {
    parts: [
      draftOf(1, { toolName: 'patch_app', documentId: 'counter-doc' }),
      callOf(1, 'patch_app'),
      resultOf(1, 'failed'),
    ],
    running: false,
  }
  await render(<App reply={old} runtime />)
  await waitFor(() => document.querySelector('[data-for]'))
  await act(() => state().expand(Object.values(state().runtimes)[0]!.holder!))
  await waitFor(notice)
  expect(updateSaid()).toBe('')
  expect(announced()).toBe('')
})

test('a revision arriving during a patch ends the notice and keeps the running App', async () => {
  const patch = draftOf(1, {
    toolName: 'patch_app',
    documentId: 'counter-doc',
    status: 'running',
    streaming: true,
  })
  const idle: Reply = { id: 'idle', parts: [], running: false }
  const { rerender } = await render(<App reply={idle} runtime />)
  const counter = await waitFor(() =>
    document.querySelector<HTMLButtonElement>('[data-for]'),
  )
  await act(() => state().expand(Object.values(state().runtimes)[0]!.holder!))
  await click(counter)
  await rerender(<App reply={{ parts: [patch] }} runtime />)
  await waitFor(notice)
  await rerender(
    <App
      reply={{
        parts: [
          draftOf(1, { toolName: 'patch_app', documentId: 'counter-doc' }),
          callOf(1, 'patch_app'),
          resultOf(1, 'complete'),
          appPart('counter-doc', 'Counter'),
        ],
      }}
      revision="2"
      runtime
    />,
  )
  await waitFor(() => !notice())
  expect(document.querySelector('[data-for]')).toBe(counter)
  expect(counter.textContent).toBe('Count 1')
})

test('the runtime takes the workspace over from the draft', async () => {
  const { rerender } = await render(
    <App reply={{ parts: [progress({ documentId: 'counter-doc' })] }} />,
  )
  await waitFor(stageNode)
  await rerender(
    <App
      reply={{
        parts: [
          draftOf(1, { documentId: 'counter-doc' }),
          callOf(1),
          resultOf(1, 'complete'),
          appPart('counter-doc', 'Counter'),
        ],
      }}
      runtime
    />,
  )
  await waitFor(() => document.querySelector('[data-for]'))
  await act(() => state().expand(Object.values(state().runtimes)[0]!.holder!))
  await waitFor(() => !stageNode())
  expect(state().expanded).toBeDefined()
  expect(state().drafting).toBeUndefined()
})

test('a second write after a closed draft drafts again, and focus is never left on the page', async () => {
  const { rerender } = await render(<App reply={writing} />)
  const first = await waitFor(stageNode)
  const close = buttonNamed(first, 'Show conversation')!
  close.focus()
  await click(close)
  await waitFor(() => !stageNode())
  await waitFor(() => document.activeElement?.tagName === 'TEXTAREA')
  await rerender(
    <App
      reply={{
        parts: [
          draftOf(1),
          callOf(1),
          resultOf(1, 'complete'),
          draftOf(2, { status: 'running', streaming: true, title: 'Kelp' }),
        ],
      }}
    />,
  )
  const second = await waitFor(stageNode)
  expect(second.textContent).toContain('Kelp')
})

test('Escape in the composer leaves the draft where it is', async () => {
  await render(<App reply={writing} />)
  await waitFor(stageNode)
  const composer = document.querySelector('textarea')!
  composer.focus()
  await act(() => {
    composer.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  expect(stageNode()).not.toBeNull()
})

test('two modules under one path are both listed', async () => {
  const errors = spyOn(console, 'error')
  try {
    const module = { path: 'main.js', status: 'ready', bytes: 1, lines: 1 }
    await render(
      <App reply={{ parts: [progress({ modules: [module, module] })] }} />,
    )
    const draft = await waitFor(stageNode)
    expect(draft.textContent.match(/main\.js/g)).toHaveLength(2)
    expect(String(errors.mock.calls)).not.toContain('same key')
  } finally {
    errors.mockRestore()
  }
})

test('a see-through background is not used to cover the page', async () => {
  for (const color of ['#00000000', 'rgba(0,0,0,0)', 'rgb(0 0 0 / 0)'])
    expect(
      readToolProgress({
        ...(older().payload as object),
        backgroundColor: color,
      })?.backgroundColor,
    ).toBeUndefined()
  expect(
    readToolProgress({
      ...(older().payload as object),
      backgroundColor: 'rgb(1, 2, 3)',
    })?.backgroundColor,
  ).toBe('rgb(1, 2, 3)')
})

for (const running of [true, false]) {
  for (const toolName of ['write_app', 'patch_app']) {
    test(`Activity counts failed and completed ${toolName} calls (live=${running})`, async () => {
      const parts = [
        older({ ...received, toolName }),
        olderCall('first'),
        olderResult('first', toolName === 'write_app' ? 'failed' : 'complete'),
        olderCall('second'),
        olderResult('second', 'complete'),
      ].map((part, i) => ({
        ...part,
        payload: {
          ...(part.payload as object),
          toolName,
          ...(i === 2 && toolName === 'patch_app'
            ? { safeOutput: { saved: false } }
            : {}),
        },
      }))
      await render(
        <App
          reply={{
            parts: [
              ...parts,
              {
                partId: 'other',
                type: 'artifact',
                payload: {
                  type: 'artifact',
                  artifactId: 'other',
                  artifactKind: 'app',
                  payload: { title: 'Another App', documentId: 'other' },
                },
              },
            ],
            running,
          }}
          thread
        />,
      )
      const toggle = await waitFor(() =>
        document.querySelector<HTMLElement>(
          '[data-slot=activity] [aria-expanded]',
        ),
      )
      toggle.focus()
      expect(document.activeElement).toBe(toggle)
      expect(toggle.tabIndex).toBe(0)
      await click(toggle)
      const rows = await waitFor(() => {
        const entries = document.querySelectorAll(
          '[data-slot="activity-operation-row"]',
        )
        return entries.length > 0 && entries
      })
      expect(rows).toHaveLength(2)
      for (const row of rows)
        expect(row.textContent?.toLowerCase()).toContain(
          toolName.replace('_', ' '),
        )
      expect(rows[0]?.textContent).toContain('Failed')
      expect(rows[1]?.textContent).not.toContain('Failed')
      expect(outcomes()).toEqual([])
      if (!running)
        expect(document.body.textContent).not.toContain('Dune field')
    })
  }
}

test('an earlier refusal cannot reject the legacy draft that replaced it', async () => {
  const parts = [
    older({ ...received, title: 'Map' }),
    olderCall('lake'),
    olderResult('lake', 'failed'),
  ]
  await render(<App reply={{ parts, running: false }} thread />)
  await waitFor(() => outcomes().length)
  expect(outcomes()).toEqual(['No app was saved from this draft of Map.'])
  await click(await waitFor(() => buttonNamed(document.body, 'Show activity')))
  const row = await waitFor(() =>
    document.querySelector('[data-slot="activity-operation-row"]'),
  )
  expect(row.textContent).toContain('Failed')
})

test('a saved script patch with a computed id leaves no unsaved notice', async () => {
  await render(
    ended([
      draftOf(1, { toolName: 'patch_app', documentId: 'doc-' }),
      {
        type: 'tool_call',
        partId: 'script',
        payload: {
          toolCallId: 'c1',
          toolName: 'codemode_js',
          providerCallId: 'c1',
        },
      },
      appPart('doc-7', 'Dune field'),
      resultOf(1, 'complete'),
    ]),
  )
  await waitFor(() => buttonNamed(document.body, 'Show activity'))
  expect(outcomes()).toEqual([])
})

test('a saved direct patch with a truncated padded id leaves no unsaved notice', async () => {
  const raw = ' '.repeat(156) + 'doc-7'
  const toolName = 'patch_app'
  const identity = { toolName, toolCallId: 'engine', providerCallId: 'c1' }
  await render(
    ended([
      draftOf(1, { toolName, documentId: raw.slice(0, 160).trim() }),
      {
        type: 'tool_call',
        partId: 'start',
        payload: { ...identity, safeArguments: { documentId: raw } },
      },
      appPart(raw.trim(), 'Dune field'),
      {
        type: 'tool_result',
        partId: 'end',
        payload: {
          ...identity,
          status: 'complete',
          safeOutput: { documentId: raw.trim(), saved: true, revision: 2 },
        },
      },
    ]),
  )
  await waitFor(() => buttonNamed(document.body, 'Show activity'))
  expect(outcomes()).toEqual([])
})
