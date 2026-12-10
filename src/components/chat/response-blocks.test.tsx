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
import { cleanup, render, waitFor } from '../../../test/blocks/render'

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
  expect(container.querySelector('[data-block-id]')).toBeNull()
  expect(container.textContent).toContain('Second idea')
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
  expect(container.querySelector('[data-block-id]')).toBeNull()
  expect(container.textContent).toContain('First idea.')
  expect(container.textContent).toContain('Second idea')
})
