import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ORIGIN_METADATA } from '@/lib/theorem/message-origin'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from './theorem-parts'
import { buttonNamed, cleanup, render, waitFor } from '../../../test/blocks/render'

const queryClient = new QueryClient()
const saved = Object.getOwnPropertyDescriptor(navigator, 'userActivation')
afterEach(async () => {
  await cleanup()
  if (saved) Object.defineProperty(navigator, 'userActivation', saved)
  else delete (navigator as { userActivation?: unknown }).userActivation
})

/** A card an agent presented, with one button that sends the agent's words. */
const CARD: ThreadMessageLike = {
  id: 'msg_card',
  role: 'assistant',
  status: { type: 'complete', reason: 'stop' },
  content: [
    {
      type: 'data',
      name: 'theorem-client_operation',
      data: {
        operation: 'ui.present',
        requestRef: 'req-card',
        args: {
          a2ui: [
            {
              version: 'v0.9',
              createSurface: { surfaceId: 'ops', catalogId: 'https://agent.example/ops.json' },
            },
            {
              version: 'v0.9',
              updateComponents: {
                surfaceId: 'ops',
                components: [
                  {
                    id: 'root',
                    component: 'RetryChip',
                    label: 'Retry the job',
                    action: { event: { name: 'retry', context: { job: 'nightly' } } },
                  },
                ],
              },
            },
          ],
        },
      },
    },
  ],
}

function Harness({
  messages = [CARD],
  onNew,
}: {
  messages?: ThreadMessageLike[]
  onNew: (message: AppendMessage) => Promise<void>
}) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew,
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

/** A click as the browser reports it: the person's own, or a script's. */
function press(element: Element, own: boolean) {
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { isActive: true },
  })
  return act(async () => {
    const event = new MouseEvent('click', { bubbles: true })
    Object.defineProperty(event, 'isTrusted', { value: own })
    element.dispatchEvent(event)
  })
}

test('a card’s button sends nothing unless the person pressed it, and sends it as the card’s', async () => {
  const sent: AppendMessage[] = []
  const { container } = await render(
    <Harness
      onNew={async (message) => {
        sent.push(message)
      }}
    />,
  )
  const button = await waitFor(() => buttonNamed(container, 'Retry the job'))

  // A script's click, as another actor on the page would make it: nothing goes,
  // even while the person's last press elsewhere is still fresh.
  await press(button, false)
  expect(sent).toHaveLength(0)

  await press(button, true)
  await waitFor(() => sent.length === 1)
  const origin = { kind: 'card', name: 'ops' }
  expect(sent[0]?.metadata?.custom?.[ORIGIN_METADATA]).toEqual(origin)
  expect(sent[0]?.runConfig?.custom?.theoremTurnOptions).toEqual({ origin })
})

test('a message with an App or card origin displays its label in the thread, while a person’s message does not', async () => {
  const { container } = await render(
    <Harness
      messages={[
        {
          id: 'u-app',
          role: 'user',
          content: [{ type: 'text', text: 'From app' }],
          metadata: {
            custom: {
              [ORIGIN_METADATA]: { kind: 'app', name: 'Trip planner' },
            },
          },
        },
        {
          id: 'u-card',
          role: 'user',
          content: [{ type: 'text', text: 'From card' }],
          metadata: {
            custom: {
              [ORIGIN_METADATA]: { kind: 'card', name: 'ops' },
            },
          },
        },
        {
          id: 'u-person',
          role: 'user',
          content: [{ type: 'text', text: 'Written by person' }],
        },
      ]}
      onNew={async () => {}}
    />,
  )
  await waitFor(
    () =>
      container.querySelectorAll('[data-slot="aui_user-message-origin"]')
        .length === 2,
  )
  const labels = [
    ...container.querySelectorAll('[data-slot="aui_user-message-origin"]'),
  ].map((el) => el.textContent)
  expect(labels).toEqual(['From the App Trip planner', 'From the card ops'])
})
