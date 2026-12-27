import { afterEach, expect, spyOn, test } from 'bun:test'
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

function cardMessage({
  surfaceId = 'ops',
  title,
  label = 'Retry the job',
  action = { event: { name: 'retry', context: { job: 'nightly' } } },
}: {
  surfaceId?: string
  title?: string
  label?: string
  action?: Record<string, unknown>
} = {}): ThreadMessageLike {
  return {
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
            ...(title !== undefined ? { title } : {}),
            a2ui: [
              {
                version: 'v0.9',
                createSurface: {
                  surfaceId,
                  catalogId: 'https://agent.example/ops.json',
                },
              },
              {
                version: 'v0.9',
                updateComponents: {
                  surfaceId,
                  components: [
                    {
                      id: 'root',
                      component: 'RetryChip',
                      label,
                      action,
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
}

const CARD = cardMessage()

function Harness({
  messages = [CARD],
  onNew,
  onEdit,
}: {
  messages?: ThreadMessageLike[]
  onNew: (message: AppendMessage) => Promise<void>
  onEdit?: (message: AppendMessage) => Promise<void>
}) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew,
    ...(onEdit ? { onEdit } : {}),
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

/** A pointer click as the browser reports it: the person's own, or a script's. */
function press(element: Element, own: boolean) {
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { isActive: true },
  })
  return act(async () => {
    const event = new MouseEvent('click', { bubbles: true, detail: 1 })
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

  // A script's click, or clicking non-control card chrome, sends nothing.
  await press(button, false)
  expect(sent).toHaveLength(0)

  const wrapper = container.querySelector('[data-slot="theorem-present"]')!
  await press(wrapper, true)
  await press(button, false)
  expect(sent).toHaveLength(0)

  await press(button, true)
  await waitFor(() => sent.length === 1)
  const origin = { kind: 'card', name: 'ops' }
  expect(sent[0]?.metadata?.custom?.[ORIGIN_METADATA]).toEqual(origin)
  expect(sent[0]?.runConfig?.custom?.theoremTurnOptions).toEqual({ origin })
})

test('card openUrl actions also require a trusted press on the control itself', async () => {
  const opened: Array<unknown[]> = []
  const openSpy = spyOn(window, 'open').mockImplementation((...args) => {
    opened.push(args)
    return null
  })
  try {
    const { container } = await render(
      <Harness
        messages={[
          cardMessage({
            label: 'Open docs',
            action: {
              functionCall: {
                call: 'openUrl',
                args: { url: 'https://example.test/docs' },
              },
            },
          }),
        ]}
        onNew={async () => {}}
      />,
    )
    const button = await waitFor(() => buttonNamed(container, 'Open docs'))

    await press(button, false)
    expect(opened).toHaveLength(0)

    await press(button, true)
    expect(opened).toHaveLength(1)
    expect(opened[0]?.[0]).toBe('https://example.test/docs')
  } finally {
    openSpy.mockRestore()
  }
})

test('a blank or invisible card surfaceId falls back to the presented title', async () => {
  const sent: AppendMessage[] = []
  const { container } = await render(
    <Harness
      messages={[
        cardMessage({
          surfaceId: ' \u2800\u200B ',
          title: 'Release Checklist',
        }),
      ]}
      onNew={async (message) => {
        sent.push(message)
      }}
    />,
  )
  const button = await waitFor(() => buttonNamed(container, 'Retry the job'))
  await press(button, true)
  await waitFor(() => sent.length === 1)
  expect(sent[0]?.metadata?.custom?.[ORIGIN_METADATA]).toEqual({
    kind: 'card',
    name: 'Release Checklist',
  })
})

test('a card action with disallowed characters is refused and shows why without sending', async () => {
  const sent: AppendMessage[] = []
  const { container } = await render(
    <Harness
      messages={[
        cardMessage({
          label: 'Run check',
          action: {
            event: {
              name: 'check',
              context: { note: 'hidden \u202E override' },
            },
          },
        }),
      ]}
      onNew={async (message) => {
        sent.push(message)
      }}
    />,
  )
  const button = await waitFor(() => buttonNamed(container, 'Run check'))
  await press(button, true)
  const alert = await waitFor(() =>
    container.querySelector('[data-slot="theorem-present-error"]'),
  )
  expect(alert.getAttribute('role')).toBe('alert')
  expect(alert.textContent).toContain('cannot be sent')
  expect(sent).toHaveLength(0)
})

test('messages with any stored origin show isolated bdi labels and hide Edit, while person messages keep Edit', async () => {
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
          id: 'u-other',
          role: 'user',
          content: [{ type: 'text', text: 'From automation' }],
          metadata: {
            custom: {
              [ORIGIN_METADATA]: { from: 'Nightly job', place: 'schedule' },
            },
          },
        },
        {
          id: 'u-unknown',
          role: 'user',
          content: [{ type: 'text', text: 'Unknown non-person' }],
          metadata: {
            custom: {
              [ORIGIN_METADATA]: { unexpected: true },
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
      onEdit={async () => {}}
    />,
  )
  await waitFor(
    () =>
      container.querySelectorAll('[data-slot="aui_user-message-origin"]')
        .length === 4,
  )
  const originNodes = [
    ...container.querySelectorAll('[data-slot="aui_user-message-origin"]'),
  ]
  expect(originNodes.map((el) => el.textContent)).toEqual([
    'From the App Trip planner',
    'From the card ops',
    'From Nightly job',
    'Not written by you',
  ])
  // Named origins are wrapped in <bdi> so directional marks stay isolated.
  expect(originNodes[0]?.querySelector('bdi')?.textContent).toBe('Trip planner')
  expect(originNodes[1]?.querySelector('bdi')?.textContent).toBe('ops')
  expect(originNodes[2]?.querySelector('bdi')?.textContent).toBe('Nightly job')

  // Only the person's message offers an Edit control.
  expect(container.querySelectorAll('.aui-user-action-edit')).toHaveLength(1)

  // Even when an originated message is the last message in the thread, Edit stays hidden.
  await cleanup()
  const { container: onlyApp } = await render(
    <Harness
      messages={[
        {
          id: 'u-app-last',
          role: 'user',
          content: [{ type: 'text', text: 'From app last' }],
          metadata: {
            custom: {
              [ORIGIN_METADATA]: { kind: 'app', name: 'Trip planner' },
            },
          },
        },
      ]}
      onNew={async () => {}}
      onEdit={async () => {}}
    />,
  )
  await waitFor(
    () =>
      onlyApp.querySelectorAll('[data-slot="aui_user-message-origin"]')
        .length === 1,
  )
  expect(onlyApp.querySelectorAll('.aui-user-action-edit')).toHaveLength(0)
})
