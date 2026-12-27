import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import type { Theorem } from '@/lib/theorem/client'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from './theorem-parts'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

const queryClient = new QueryClient()

function Harness({ messages }: { messages: ThreadMessageLike[] }) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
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

let restoreFetch: (() => void) | undefined
const originalUrl = window.location.href

beforeEach(() => {
  window.location.href = 'https://theorem.test/'
  const spy = spyOn(window, 'fetch').mockImplementation(
    Object.assign(
      async (input: RequestInfo | URL) => {
        const url = new URL(
          input instanceof globalThis.Request ? input.url : String(input),
        )
        if (url.pathname.endsWith('/bootstrap')) {
          return Response.json({
            csrfToken: 'csrf-1',
            tenantId: 'tenant',
            principalId: 'user-1',
          })
        }
        if (url.pathname.endsWith('/commands')) {
          return Response.json({ accepted: true })
        }
        return new Response(null, { status: 404 })
      },
      { preconnect: window.fetch.preconnect },
    ),
  )
  restoreFetch = () => spy.mockRestore()
})

afterEach(async () => {
  await cleanup()
  restoreFetch?.()
  restoreFetch = undefined
  window.location.href = originalUrl
})

function approvalMessages(
  approvalId: string,
  summary: string,
  extra: Record<string, unknown> = {},
) {
  const stored: Theorem.Message[] = [
    {
      schema: 'theorem.chat.message.v1',
      messageId: 'm-1',
      tenantId: 'tenant',
      threadId: 'thread',
      originBranchId: 'branch',
      role: 'assistant',
      createdAtMs: 1_000,
      runId: 'run-1',
      parts: [
        {
          partId: 'tc-part',
          type: 'tool_call',
          payload: {
            toolCallId: 'tc-1',
            toolName: 'bash',
            safeArguments: { command: 'echo hi' },
          },
        },
        {
          partId: `ap-${approvalId}`,
          type: 'tool_approval',
          payload: {
            approvalId,
            toolCallId: 'tc-1',
            toolName: 'bash',
            summary,
            risk: 'medium',
            status: 'requires_action',
            ...extra,
          },
        },
      ],
    },
  ]
  return toAssistantMessages(stored)
}

test('switching approvalId on the same tool call remounts TheoremApprovalCard instead of keeping the prior decision', async () => {
  const { container, rerender } = await render(
    <Harness messages={approvalMessages('ap-1', 'First approval question')} />,
  )
  const denyFirst = await waitFor(() =>
    container.querySelector('[data-slot="approval-card-deny"]'),
  )
  await click(denyFirst)
  await waitFor(() => container.textContent.includes('Denied'))
  expect(container.querySelector('[data-slot="approval-card-deny"]')).toBeNull()

  // Same toolCallId slot receives a brand new approvalId awaiting a decision.
  await rerender(
    <Harness messages={approvalMessages('ap-2', 'Second approval question')} />,
  )
  const denySecond = await waitFor(() =>
    container.querySelector('[data-slot="approval-card-deny"]'),
  )
  expect(denySecond).not.toBeNull()
  expect(container.textContent).toContain('Second approval question')
  const allowSecond = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  ) as HTMLButtonElement
  expect(allowSecond.disabled).toBe(false)
  expect(allowSecond.getAttribute('aria-disabled')).toBe('true')
})

test('the wrap points the server writes into a summary are not shown as hidden characters', async () => {
  const word = 'x'.repeat(40)
  const { container } = await render(
    <Harness
      messages={approvalMessages('ap-1', `Run ${word}\u200B${word} r\u200Bm`)}
    />,
  )
  await waitFor(() => container.querySelector('h5') !== null)
  expect(container.querySelector('h5')!.textContent).toBe(
    `Run ${word}${word} r⟨U+200B⟩m`,
  )
})

test('an allowed approval that failed draws as failed with its reason instead of finished', async () => {
  const { container, rerender } = await render(
    <Harness
      messages={approvalMessages('ap-fail', 'Run workspace script', {
        status: 'failed',
        approved: true,
        reason: 'Workspace refused the command',
      })}
    />,
  )
  // A settled approval sits inside the activity Details sheet; open it to inspect the drawn card.
  const detailsButton = await waitFor(() =>
    Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Details'),
    ),
  )
  await click(detailsButton)
  const card = await waitFor(() =>
    document.body.querySelector('[data-slot="approval-card"]'),
  )
  expect(card.textContent).toContain('Run workspace script')
  expect(card.textContent).toContain('Workspace refused the command')
  expect(card.textContent).not.toContain('Finished')
  expect(card.textContent).not.toContain('Approved, running')
  expect(
    card.querySelector('[data-slot="approval-card-allow-once"]'),
  ).toBeNull()
  expect(card.querySelector('[data-slot="approval-card-deny"]')).toBeNull()

  // Without a server reason, the drawn card falls back to "The request failed".
  await rerender(
    <Harness
      messages={approvalMessages('ap-fail-2', 'Run second script', {
        status: 'failed',
        approved: true,
      })}
    />,
  )
  await waitFor(() =>
    document.body
      .querySelector('[data-slot="approval-card"]')
      ?.textContent.includes('The request failed'),
  )
  const secondCard = document.body.querySelector('[data-slot="approval-card"]')!
  expect(secondCard.textContent).toContain('The request failed')
  expect(secondCard.textContent).not.toContain('Finished')
})
