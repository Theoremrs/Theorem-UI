import { afterEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import type { ThreadMessageLike } from '@assistant-ui/react'
import type { Theorem } from '@/lib/theorem/client'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from './theorem-parts'
import { blocksForPart, RESPONSE_BLOCKS_PART } from './response-blocks'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

// Xanadu 1.0 M1: the mounted thread draws the owner's settled blocks with the
// owner's ids (X04/X05 mounted half), and provisional text without any.

const queryClient = new QueryClient()
function Harness({ messages }: { messages: ThreadMessageLike[] }) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (message: ThreadMessageLike) => message,
    adapters: {
      threadList: {
        threadId: 'blocks',
        threads: [
          { status: 'regular', id: 'blocks', remoteId: 'thread_blocks' },
        ],
      },
    },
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

const TEXT =
  'First idea.\n\n## Second idea\n\n- a list\n- of two\n\n```ts\nconst x = 1\n```'

function block(
  ordinal: number,
  kind: string,
  markdown: string,
  partId = 'answer',
  messageId = 'chatmsg_settled',
) {
  return {
    blockId: `chatblock_${messageId}_${ordinal}`,
    revisionId: `chatblockrev_${messageId}_${ordinal}`,
    contentDigest: `sha256:${String(ordinal).padStart(64, '0')}`,
    encoding: 'theorem-chat-block/1',
    kind,
    markdown,
    threadId: 'thread',
    messageId,
    partId,
    ordinal,
    purpose: 'answer',
    author: { role: 'assistant', runId: 'run-1' },
    position: ordinal,
  }
}

const BLOCKS = [
  block(0, 'paragraph', 'First idea.'),
  block(1, 'heading', '## Second idea'),
  block(2, 'list', '- a list\n- of two'),
  block(3, 'code', '```ts\nconst x = 1\n```'),
]

/** The message as `GET /api/chat/v1/threads/:id` returns it after settlement. */
function settled(blocks = BLOCKS, messageId = 'chatmsg_settled') {
  return {
    schema: 'theorem-chat/1',
    messageId,
    tenantId: 'tenant',
    threadId: 'thread',
    originBranchId: 'branch',
    role: 'assistant',
    runId: 'run-1',
    createdAtMs: 1,
    parts: [
      {
        partId: 'answer',
        type: 'text',
        payload: {
          text: TEXT,
          segment: 0,
          purpose: 'answer',
          status: 'complete',
        },
      },
      {
        partId: `${messageId}:response_blocks`,
        type: 'response_blocks',
        payload: {
          status: 'complete',
          messageId,
          encoding: 'theorem-chat-block/1',
          // Deliberately out of order: placement decides, not arrival.
          blocks: [...blocks].reverse(),
        },
      },
    ],
  } satisfies Theorem.Message
}

const drawn = (container: HTMLElement) =>
  Array.from(
    container.querySelectorAll<HTMLElement>('[data-block-state="settled"]'),
  )

test('the SDK hands the derived blocks part to the thread as one data part', () => {
  const [message] = toAssistantMessages([settled()])
  const parts = (message?.content ?? []) as unknown[]
  const data = parts.filter(
    (part) => (part as { name?: string }).name === RESPONSE_BLOCKS_PART,
  )
  expect(data).toHaveLength(1)
  expect(blocksForPart(parts, 'answer').map((b) => b.blockId)).toEqual(
    BLOCKS.map((b) => b.blockId),
  )
  expect(blocksForPart(parts, 'other-part')).toEqual([])
  expect(blocksForPart(parts, undefined)).toEqual([])
})

test('a settled answer draws each block with its owner-issued identity, in order', async () => {
  const { container } = await render(
    <Harness messages={toAssistantMessages([settled()])} />,
  )
  await waitFor(() => drawn(container).length === 4)
  const blocks = drawn(container)
  expect(blocks.map((el) => el.dataset.blockId)).toEqual(
    BLOCKS.map((b) => b.blockId),
  )
  expect(blocks.map((el) => el.dataset.blockRevision)).toEqual(
    BLOCKS.map((b) => b.revisionId),
  )
  expect(blocks.map((el) => el.dataset.blockKind)).toEqual([
    'paragraph',
    'heading',
    'list',
    'code',
  ])
  // Each block renders its own Markdown, and the text is drawn exactly once.
  expect(blocks[1]?.querySelector('h2')?.textContent).toBe('Second idea')
  expect(blocks[2]?.querySelectorAll('li')).toHaveLength(2)
  expect(container.textContent.split('First idea.').length).toBe(2)
  expect(container.querySelector('[data-block-state="provisional"]')).toBeNull()
})

test('equal text from two messages keeps two identities after a remount', async () => {
  const one = settled(
    [block(0, 'paragraph', 'Same words.', 'answer', 'chatmsg_one')],
    'chatmsg_one',
  )
  const two = settled(
    [block(0, 'paragraph', 'Same words.', 'answer', 'chatmsg_two')],
    'chatmsg_two',
  )
  one.parts[0]!.payload.text = 'Same words.'
  two.parts[0]!.payload.text = 'Same words.'
  const messages = toAssistantMessages([one, two])
  const first = await render(<Harness messages={messages} />)
  await waitFor(() => drawn(first.container).length === 2)
  const ids = drawn(first.container).map((el) => el.dataset.blockId)
  expect(new Set(ids).size).toBe(2)
  await cleanup()
  const second = await render(
    <Harness messages={toAssistantMessages([one, two])} />,
  )
  await waitFor(() => drawn(second.container).length === 2)
  expect(drawn(second.container).map((el) => el.dataset.blockId)).toEqual(ids)
})

test('text without published blocks stays provisional and has no identity', async () => {
  const message = settled()
  message.parts = [message.parts[0]!]
  const { container } = await render(
    <Harness messages={toAssistantMessages([message])} />,
  )
  await waitFor(() =>
    container.querySelector('[data-block-state="provisional"]'),
  )
  expect(
    container.querySelector(
      '[data-slot="aui_assistant-message-content"] [data-block-id]',
    ),
  ).toBeNull()
  expect(container.textContent).toContain('Second idea')
})

test('F-LEGACY / AC-12: unknown block kind normalizes to other and still renders its canonical Markdown', async () => {
  const customBlocks = [
    block(0, 'paragraph', 'First idea.'),
    block(1, 'heading', '## Second idea'),
    block(2, 'future_callout_v9', '- a list\n- of two'),
    block(3, 'code', '```ts\nconst x = 1\n```'),
  ]
  const { container } = await render(
    <Harness messages={toAssistantMessages([settled(customBlocks)])} />,
  )
  await waitFor(() => drawn(container).length === 4)
  const blocks = drawn(container)
  expect(blocks.map((el) => el.dataset.blockKind)).toEqual([
    'paragraph',
    'heading',
    'other',
    'code',
  ])
  expect(blocks[2]?.querySelectorAll('li')).toHaveLength(2)
})

test('F-LEGACY / AC-12: partial-invalid or non-complete block sets fall back completely to provisional Markdown without dropping content or inventing IDs', async () => {
  // Case 1: One malformed block inside payload.blocks (missing blockId on block 1)
  const malformedPayload = settled([
    BLOCKS[0]!,
    { ...BLOCKS[1]!, blockId: '' },
    BLOCKS[2]!,
    BLOCKS[3]!,
  ])
  const first = await render(
    <Harness messages={toAssistantMessages([malformedPayload])} />,
  )
  await waitFor(() =>
    first.container.querySelector('[data-block-state="provisional"]'),
  )
  expect(
    first.container.querySelector(
      '[data-slot="aui_assistant-message-content"] [data-block-id]',
    ),
  ).toBeNull()
  expect(first.container.textContent).toContain('First idea.')
  expect(first.container.textContent).toContain('Second idea')
  expect(first.container.textContent).toContain('of two')
  expect(first.container.textContent).toContain('const x = 1')
  await cleanup()

  // Case 2: Position gap (block 1 omitted from array)
  const gapPayload = settled([BLOCKS[0]!, BLOCKS[2]!, BLOCKS[3]!])
  const second = await render(
    <Harness messages={toAssistantMessages([gapPayload])} />,
  )
  await waitFor(() =>
    second.container.querySelector('[data-block-state="provisional"]'),
  )
  expect(
    second.container.querySelector(
      '[data-slot="aui_assistant-message-content"] [data-block-id]',
    ),
  ).toBeNull()
  expect(second.container.textContent).toContain('Second idea')
  await cleanup()

  // Case 3: Trailing block omitted (positions 0..2 contiguous, but block 3 missing from canonical text)
  const truncatedPayload = settled([BLOCKS[0]!, BLOCKS[1]!, BLOCKS[2]!])
  const third = await render(
    <Harness messages={toAssistantMessages([truncatedPayload])} />,
  )
  await waitFor(() =>
    third.container.querySelector('[data-block-state="provisional"]'),
  )
  expect(
    third.container.querySelector(
      '[data-slot="aui_assistant-message-content"] [data-block-id]',
    ),
  ).toBeNull()
  expect(third.container.textContent).toContain('const x = 1')
  await cleanup()

  // Case 4: Unsettled payload status
  const streamingPayload = settled()
  ;(
    streamingPayload.parts[1]!.payload as { status: string }
  ).status = 'streaming'
  const fourth = await render(
    <Harness messages={toAssistantMessages([streamingPayload])} />,
  )
  await waitFor(() =>
    fourth.container.querySelector('[data-block-state="provisional"]'),
  )
  expect(
    fourth.container.querySelector(
      '[data-slot="aui_assistant-message-content"] [data-block-id]',
    ),
  ).toBeNull()
  expect(fourth.container.textContent).toContain('First idea.')
})

test('F-MIXED / AC-11: mounted Thread Copy button copies complete canonical Markdown including structured ui.present tables and unknown values', async () => {
  let copiedText = ''
  const originalClipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: async (value: string) => {
        copiedText = value
      },
    },
  })

  try {
    const mixedMessage: ThreadMessageLike = {
      id: 'msg_mixed',
      role: 'assistant',
      status: { type: 'complete', reason: 'stop' },
      content: [
        {
          type: 'text',
          text: 'Measured p95 latency across storage backends (preliminary):',
        },
        {
          type: 'data',
          name: 'theorem-client_operation',
          data: {
            operation: 'ui.present',
            requestRef: 'req-mixed-1',
            args: {
              _type: 'Table',
              caption: 'Backend latency',
              columns: [
                { label: 'Backend', priority: 'primary' },
                { label: 'p95', format: { kind: 'number', unit: 'ms' } },
              ],
              rows: [
                ['SQLite WAL', 4.2],
                ['Cold S3', null],
              ],
            },
          },
        },
      ],
    }

    const { container } = await render(<Harness messages={[mixedMessage]} />)
    await waitFor(() => container.textContent.includes('Backend latency'))
    const copyBtn = await waitFor(() =>
      Array.from(container.querySelectorAll('button')).find((b) =>
        (b.getAttribute('aria-label') ?? b.textContent).includes('Copy'),
      ),
    )
    expect(copyBtn.hasAttribute('disabled')).toBe(false)
    await click(copyBtn)
    await waitFor(() => copiedText.includes('| Cold S3 | — |'))
    expect(copiedText).toContain(
      'Measured p95 latency across storage backends (preliminary):',
    )
    expect(copiedText).toContain('| Backend | p95 (ms) |')
    expect(copiedText).toContain('| SQLite WAL | 4.2 |')
    expect(copiedText).toContain('| Cold S3 | — |')
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  }
})

test('C-04: settled response blocks publish theorem-semantic-composition-v1 policy and section-specific data-semantic-template roles', async () => {
  const md = [
    'Opening conversational diagnosis without an artificial title.',
    '| Option | p95 |\n| --- | --- |\n| WAL | 4.2 ms |',
    '1. Enable WAL.\n2. Verify checkpoint.',
  ].join('\n\n')
  const customBlocks = [
    block(
      0,
      'paragraph',
      'Opening conversational diagnosis without an artificial title.',
      'answer',
      'msg-freq',
    ),
    block(
      1,
      'table',
      '| Option | p95 |\n| --- | --- |\n| WAL | 4.2 ms |',
      'answer',
      'msg-freq',
    ),
    block(
      2,
      'list',
      '1. Enable WAL.\n2. Verify checkpoint.',
      'answer',
      'msg-freq',
    ),
  ]
  const freqMsg: Theorem.Message = {
    ...settled(customBlocks, 'msg-freq'),
    parts: [
      {
        partId: 'answer',
        type: 'text',
        payload: {
          text: md,
          segment: 0,
          purpose: 'answer',
          status: 'complete',
        },
      },
      {
        partId: 'msg-freq:response_blocks',
        type: 'response_blocks',
        payload: {
          status: 'complete',
          messageId: 'msg-freq',
          encoding: 'theorem-chat-block/1',
          blocks: customBlocks,
        },
      },
    ],
  }

  const { container } = await render(
    <Harness messages={toAssistantMessages([freqMsg])} />,
  )
  await waitFor(() =>
    Boolean(container.querySelector('[data-block-id="chatblock_msg-freq_0"]')),
  )
  const root = container.querySelector('.aui-response-blocks')
  expect(root?.getAttribute('data-semantic-policy')).toBe(
    'theorem-semantic-composition-v1',
  )
  expect(
    container
      .querySelector('[data-block-id="chatblock_msg-freq_0"]')
      ?.getAttribute('data-semantic-template'),
  ).toBe('prose')
  expect(
    container
      .querySelector('[data-block-id="chatblock_msg-freq_1"]')
      ?.getAttribute('data-semantic-template'),
  ).toBe('comparison-table')
  expect(
    container
      .querySelector('[data-block-id="chatblock_msg-freq_2"]')
      ?.getAttribute('data-semantic-template'),
  ).toBe('ordered-procedure')
})

test('C-03 / AC-12: a response_blocks part with any malformed block falls back to complete canonical MarkdownText instead of dropping prose', async () => {
  const message = settled()
  const blocksPart = message.parts.find((p) => p.type === 'response_blocks')!
  const rawBlocks = blocksPart.payload.blocks as Array<Record<string, unknown>>
  // Corrupt the second block's revisionId so partial decomposition would drop it.
  rawBlocks[1] = { ...rawBlocks[1], revisionId: '' }
  const { container } = await render(
    <Harness messages={toAssistantMessages([message])} />,
  )
  await waitFor(() =>
    container.querySelector('[data-block-state="provisional"]'),
  )
  expect(
    container.querySelector(
      '[data-slot="aui_assistant-message-content"] [data-block-id]',
    ),
  ).toBeNull()
  expect(container.textContent).toContain('First idea.')
  expect(container.textContent).toContain('Second idea')
})
