// SOURCING: bun:test + React happy-dom over the whole Thread, given stored messages the way history gives them (the SDK's toAssistantMessages). What one turn's activity shows, and what it keeps in step with the workbench.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toHistoryMessages } from '@/lib/theorem/message-history'
import type { Theorem } from '@/lib/theorem/client'
import { useWorkspaceOrigin } from '@/lib/workbench/command-binding'
import {
  libraryReadMessages,
  transcriptMessages,
} from '@/stories/fixtures/activity'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { beyondHeadline, TheoremPartRenderers } from './theorem-parts'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'

const queryClient = new QueryClient()
function Harness({
  stored,
  status,
}: {
  stored: Theorem.Message[]
  status?: ThreadMessageLike['status']
}) {
  const messages = toHistoryMessages(stored).map((message) =>
    status && message.role === 'assistant' ? { ...message, status } : message,
  )
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: status?.type === 'running',
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
  })
  return (
    <QueryClientProvider client={queryClient}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TheoremPartRenderers />
        <Thread autoFocus={false} />
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}
afterEach(cleanup)
afterEach(() => useWorkspaceOrigin.setState({ originatingWork: null }))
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

const slot = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
]
const openActivity = async (container: HTMLElement) => {
  const line = await waitFor(() => slot(container, 'activity')[0])
  await click(
    buttonNamed(line, 'Show activity') ??
      line.querySelector<HTMLElement>('[role="button"]')!,
  )
  return waitFor(() => slot(line, 'activity-details')[0])
}

type Part = Theorem.Message['parts'][number]
const reply = (parts: Part[]): Theorem.Message[] =>
  transcriptMessages().map((message) =>
    message.role === 'assistant' ? { ...message, parts } : message,
  )
const hostCall = (
  id: string,
  name: string,
  more: Record<string, unknown> = {},
): Part => ({
  partId: id,
  type: 'host_call',
  payload: {
    partId: id,
    name,
    state: 'resolved',
    invocationId: `inv-${id}`,
    operationRole: 'logical_action',
    ...more,
  },
})
/** One declaration read as the run records it: the wrapper, the call it reached, and what it asked the page. */
const read = (
  id: string,
  library: string,
  file: string,
  more: { reusedFrom?: string; missing?: boolean } = {},
): Part[] => [
  hostCall(`${id}-invoke`, 'invoke', { operationRole: 'invoke_wrapper' }),
  hostCall(`${id}-check`, 'app__check', {
    viaInvocationId: `inv-${id}-invoke`,
    ...(more.missing && { state: 'failed' }),
  }),
  {
    partId: `${id}-page`,
    type: 'client_operation',
    payload: {
      partId: `${id}-page`,
      operation: 'app.check',
      state: 'answered',
      requestRef: `req-${id}`,
      invocationId: `inv-${id}-check`,
      ...(more.reusedFrom && { reusedFrom: more.reusedFrom }),
      args: { library, file },
      receipt: more.missing
        ? { outcome: 'rejected', reason: `${library} has no file ${file}.` }
        : { outcome: 'applied', result: { library, file, digest: 'd1' } },
    },
  },
]

test('commands between prose are one list in the order they ran, and none stands in the reply', async () => {
  const { container } = await render(<Harness stored={transcriptMessages()} />)
  const details = await openActivity(container)

  expect(slot(container, 'activity')).toHaveLength(1)
  expect(slot(container, 'command-terminal')).toHaveLength(0)
  const list = slot(details, 'activity-timeline')[0]!
  const order = [
    ...list.querySelectorAll(
      '[data-slot="activity-note"], [data-slot="activity-command"] code',
    ),
  ].map((row) => row.textContent.replace(/^\$ /, '').split('\n')[0])
  expect(order).toEqual([
    "I'll look at the parser and the test that fails first.",
    'git status --short && git log --oneline -3',
    'grep -rn "offset" src/dates/parse.py | head -20',
    'The pattern reads the minutes and nothing uses them. I need the test dependencies to confirm it.',
    'python -m pip install --quiet --editable ".[test]"',
    'python -m pytest',
    'One failure, and it is the minutes. Fixing that line.',
    "python - <<'PY'",
    'python -m pytest',
    'Everything passes. A last look at the change.',
    'git diff --stat',
  ])
  // The allowed command is one row that says so, not a call and a question.
  const install = slot(list, 'activity-command').filter((row) =>
    row.textContent.includes('pip install'),
  )
  expect(install).toHaveLength(1)
  expect(install[0]!.textContent).toContain('Approved')
  // The answer is the reply's, never a line of the list.
  expect(list.textContent).not.toContain('now keep their minutes')
  expect(
    slot(container, 'aui_assistant-message-content')[0]!.textContent,
  ).toContain('now keep their minutes')
})

test('a long output shows how it ended, and the rest when asked', async () => {
  const { container } = await render(<Harness stored={transcriptMessages()} />)
  const details = await openActivity(container)
  const failed = slot(details, 'activity-command').find((row) =>
    row.textContent.includes('Exit 1'),
  )!
  expect(failed.textContent).toContain('1 failed, 183 passed')
  expect(failed.textContent).not.toContain('test session starts')
  await click(buttonNamed(failed, 'Show 10 earlier lines')!)
  expect(failed.textContent).toContain('test session starts')
  expect(buttonNamed(failed, 'Show less')).toBeDefined()
  // Each command opens in the workbench by itself.
  expect(failed.querySelector('[aria-label="Open in workbench"]')).not.toBeNull()
})

test('a request still open shows what it would run, once, in the reply', async () => {
  const stored = transcriptMessages('approval')
  const request = stored[0]!.parts[0]!
  request.payload = { ...(request.payload as Record<string, unknown>), origin: { kind: 'app', name: 'Project helper' } }
  const { container } = await render(
    <Harness
      stored={stored}
      status={{ type: 'requires-action', reason: 'tool-calls' }}
    />,
  )
  const card = await waitFor(() => slot(container, 'approval-card')[0])
  expect(slot(container, 'approval-card')).toHaveLength(1)
  const origins = slot(container, 'aui_user-message-origin')
  expect(origins).toHaveLength(1)
  expect(origins[0]!.textContent).toContain('Project helper')
  expect(slot(container, 'aui_user-message-root')[0]!.contains(origins[0]!)).toBe(true)
  expect(card.textContent).toContain('pip install --quiet')
  expect(card.textContent).toContain('network access to pypi.org')
  expect(buttonNamed(card, 'Allow once')).toBeDefined()
  // Waiting on the person is not the end of the turn.
  const line = slot(container, 'activity-line')[0]!
  expect(line.textContent.replace(/\s+/g, ' ')).toContain(
    'Waiting for your approval',
  )
  expect(line.textContent).not.toContain('Did not finish')
})

test('a read of declarations is one row that names its file, and like reads fold', async () => {
  const { container } = await render(
    <Harness
      stored={reply([
        hostCall('find-1', 'search_tools', { operationRole: 'discovery' }),
        hostCall('find-2', 'describe_tool', { operationRole: 'discovery' }),
        ...read('a', '@theorem/scenery', 'index.d.ts'),
        ...read('b', '@theorem/sdk', 'index.d.ts'),
        ...read('c', '@theorem/scenery', 'index.d.ts', { reusedFrom: 'req-a' }),
        ...read('d', '@theorem/scenery', 'gone.d.ts', { missing: true }),
        ...read('e', '@theorem/scenery', 'lights.d.ts'),
      ])}
    />,
  )
  const details = await openActivity(container)
  const [lookups, reads] = slot(details, 'activity-group-row')
  expect(slot(details, 'activity-group-row')).toHaveLength(2)
  expect(lookups!.textContent).toContain('Looked up tools 2 times')
  // Three reads of two files: the same name in two libraries is two files.
  const heading = reads!.querySelector('summary')!.textContent
  expect(heading).toContain('Read 2 files from @theorem/scenery, @theorem/sdk')
  expect(heading).toContain('1 already read')
  const rows = slot(reads!, 'activity-operation-row').map(
    (row) => row.querySelector('summary')!.textContent,
  )
  expect(rows).toEqual([
    'Read index.d.ts from @theorem/scenery',
    'Read index.d.ts from @theorem/sdk',
    'Read index.d.ts from @theorem/scenery Already read',
  ].map((text) => text.replace(' Already', 'Already')))
  // What the run recorded for it is still there to read.
  expect(slot(reads!, 'activity-steps')[0]!.textContent).toContain(
    'Called through invoke',
  )
  // The read that failed is not folded away, and says why.
  const failed = slot(details, 'activity-operation-row').find((row) =>
    row.textContent.includes('gone.d.ts'),
  )!
  expect(failed.closest('[data-slot="activity-group-row"]')).toBeNull()
  expect(failed.textContent).toContain('Failed')
  expect(failed.textContent).toContain('has no file gone.d.ts')
})

test('the 45 steps of a recorded turn are two rows that open to 19', async () => {
  const stored = libraryReadMessages()
  const steps = stored[1]!.parts.filter(
    ({ type }) => type === 'host_call' || type === 'client_operation',
  )
  expect(steps).toHaveLength(45)
  const { container } = await render(<Harness stored={stored} />)
  const line = await waitFor(() => slot(container, 'activity')[0])
  expect(line.textContent).not.toContain('45')
  const details = await openActivity(container)
  const rows = slot(details, 'activity-timeline')[0]!.querySelectorAll(
    ':scope > ol > li',
  )
  expect(rows).toHaveLength(2)
  expect(rows[0]!.querySelector('summary')!.textContent).toContain(
    'Looked up tools 6 times',
  )
  expect(rows[1]!.querySelector('summary')!.textContent).toContain(
    'Read 9 files from @theorem/scenery, @theorem/sdk',
  )
  expect(rows[1]!.querySelector('summary')!.textContent).toContain(
    '4 already read',
  )
  expect(slot(details, 'activity-operation-row')).toHaveLength(19)
  // The counts are the engine's, and say which is which.
  expect(details.textContent).toContain('Logical actions13')
  expect(details.textContent).toContain('Operations42 (6 lookups)')
})

test('a command open in the workbench follows the run while the activity is closed', async () => {
  const stored = transcriptMessages('live')
  const { container, rerender } = await render(
    <Harness stored={stored} status={{ type: 'running' }} />,
  )
  const details = await openActivity(container)
  const running = slot(details, 'activity-command').at(-1)!
  expect(running.textContent).toContain('Running')
  await click(running.querySelector<HTMLElement>('[aria-label="Open in workbench"]')!)
  expect(useWorkspaceOrigin.getState().originatingWork?.state).toBe('running')
  await click(
    slot(container, 'activity')[0]!.querySelector<HTMLElement>(
      '[role="button"]',
    )!,
  )

  await rerender(<Harness stored={transcriptMessages()} />)
  await waitFor(
    () => useWorkspaceOrigin.getState().originatingWork?.state === 'done',
  )
  expect(useWorkspaceOrigin.getState().originatingWork?.stdout).toContain(
    '184 passed',
  )
})

test('the summary does not repeat the headline above it', () => {
  expect(
    beyondHeadline('Ran 7 commands', 'Ran 7 commands (1 failed, 1 retry).'),
  ).toBe('1 failed, 1 retry.')
  expect(beyondHeadline('Ran 2 commands', 'Ran 2 commands.')).toBeUndefined()
  expect(beyondHeadline('Searched the web', 'Ran 2 web searches.')).toBe(
    'Ran 2 web searches.',
  )
})
