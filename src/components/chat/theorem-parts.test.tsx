import { afterEach, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { AppendMessage, ThreadMessageLike } from '@assistant-ui/react'
import { defaultGenerativeUILibrary } from '@assistant-ui/generative-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ORIGIN_METADATA } from '@/lib/theorem/message-origin'
import {
  CardPressContext,
  createCardPress,
  withCardButtonGate,
} from './card-press'
import { createPressGate } from '@/lib/theorem/person-press'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from './theorem-parts'
import {
  buttonNamed,
  cleanup,
  render,
  waitFor,
} from '../../../test/blocks/render'

const queryClient = new QueryClient()
afterEach(cleanup)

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

/** A pointer or assistive-technology click as the browser reports it. */
function press(element: Element, own: boolean, detail = 1) {
  return act(async () => {
    const event = new MouseEvent('click', { bubbles: true, detail })
    Object.defineProperty(event, 'isTrusted', { value: own })
    element.dispatchEvent(event)
  })
}

function presentTreeMessage(
  tree: Record<string, unknown>,
  title = 'Controls',
): ThreadMessageLike {
  return {
    id: 'msg_tree',
    role: 'assistant',
    status: { type: 'complete', reason: 'stop' },
    content: [
      {
        type: 'data',
        name: 'theorem-client_operation',
        data: {
          operation: 'ui.present',
          requestRef: 'req-tree',
          args: { title, ...tree },
        },
      },
    ],
  }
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
  expect(sent[0]?.metadata.custom[ORIGIN_METADATA]).toEqual(origin)
  expect(sent[0]?.runConfig?.custom?.theoremTurnOptions).toEqual({ origin })
  expect(sent[0]?.runConfig?.custom?.theoremContextReferences).toEqual([])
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
  expect(sent[0]?.metadata.custom[ORIGIN_METADATA]).toEqual({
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
    'From the App “Trip planner”',
    'From the card “ops”',
    'From “Nightly job”',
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

  // GitHub item in SentBy gets its own <bdi> (safe for RTL), and a user message
  // whose only part is an originated user_input renders one label and hides Edit.
  await cleanup()
  const { container: ghAndInput } = await render(
    <Harness
      messages={[
        {
          id: 'u-gh-rtl',
          role: 'user',
          content: [{ type: 'text', text: 'External body' }],
          metadata: {
            custom: {
              [ORIGIN_METADATA]: {
                kind: 'other',
                github: true,
                from: 'hubot',
                item: 'مشروع/أ#12',
              },
            },
          },
        },
        {
          id: 'u-input-only',
          role: 'user',
          content: [
            {
              type: 'data',
              name: 'theorem-user_input',
              data: {
                text: 'From outside input',
                status: 'delivered',
                origin: { kind: 'app', name: 'Board App' },
              },
            },
          ],
        },
      ]}
      onNew={async () => {}}
      onEdit={async () => {}}
    />,
  )
  const sentBy = await waitFor(() =>
    ghAndInput.querySelector('[data-slot="aui_user-message-origin"]'),
  )
  expect([...sentBy.querySelectorAll('bdi')].map((el) => el.textContent)).toEqual([
    'hubot',
    'مشروع/أ#12',
  ])
  expect(ghAndInput.querySelectorAll('.aui-user-action-edit')).toHaveLength(0)
})

test('card press gate covers every interactive control exported by the generative UI library', async () => {
  // Dynamically discover every interactive component in defaultGenerativeUILibrary
  // so adding a new interactive control fails this test until covered.
  const discovered = Object.entries(defaultGenerativeUILibrary)
    .filter(([, def]) => {
      const source = String(def.render)
      return (
        source.includes('$action') ||
        source.includes('$dispatch') ||
        source.includes('ListViewItemRender')
      )
    })
    .map(([name]) => name)
    .sort()

  const expectedInteractive = [
    'Button',
    'Card',
    'Checkbox',
    'CheckboxGroup',
    'DatePicker',
    'Form',
    'Input',
    'ListViewItem',
    'RadioGroup',
    'Select',
    'Slider',
  ]
  expect(discovered).toEqual(expectedInteractive)

  const action = (name: string) => ({
    type: 'a2ui:action',
    name,
    surfaceId: 'controls',
  })
  const sent: AppendMessage[] = []
  const { container } = await render(
    <Harness
      messages={[
        presentTreeMessage({
          $type: 'Col',
          children: [
            { $type: 'Button', label: 'Run now', $action: action('btn') },
            {
              $type: 'Select',
              label: 'Region',
              options: [
                { value: 'us', label: 'US' },
                { value: 'eu', label: 'EU' },
              ],
              $action: action('select'),
            },
            {
              $type: 'DatePicker',
              label: 'Launch date',
              $action: action('date'),
            },
            {
              $type: 'Checkbox',
              label: 'Enable alerts',
              $action: action('checkbox'),
            },
            {
              $type: 'Checkbox',
              variant: 'switch',
              label: 'Auto-scale',
              $action: action('switch'),
            },
            {
              $type: 'RadioGroup',
              label: 'Tier',
              options: [
                { value: 'a', label: 'Standard' },
                { value: 'b', label: 'Pro' },
              ],
              $action: action('radio'),
            },
            {
              $type: 'CheckboxGroup',
              label: 'Channels',
              options: [
                { value: 'email', label: 'Email' },
                { value: 'sms', label: 'SMS' },
              ],
              $action: action('checkgroup'),
            },
            {
              $type: 'Slider',
              label: 'Concurrency',
              min: 0,
              max: 10,
              defaultValue: 2,
              $action: action('slider'),
            },
            {
              $type: 'Input',
              label: 'Quick note',
              defaultValue: 'ready',
              $action: action('input'),
            },
            {
              $type: 'Form',
              $action: action('form'),
              children: [
                {
                  $type: 'Input',
                  name: 'tag',
                  defaultValue: 'v1',
                  label: 'Tag',
                },
                { $type: 'Button', label: 'Submit form', submit: true },
              ],
            },
            {
              $type: 'Card',
              title: 'Confirm card',
              confirm: { label: 'Approve', $action: action('card-confirm') },
            },
            {
              $type: 'ListView',
              children: [
                {
                  $type: 'ListViewItem',
                  $action: action('list-item'),
                  children: [{ $type: 'Text', value: 'Row Alpha' }],
                },
              ],
            },
          ],
        }),
      ]}
      onNew={async (message) => {
        sent.push(message)
      }}
    />,
  )

  const dispatchTrusted = (el: Element, event: Event) =>
    act(async () => {
      Object.defineProperty(event, 'isTrusted', { value: true })
      el.dispatchEvent(event)
    })

  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  // 1. Button (after Tab navigation key, which must neither arm nor block an AT click).
  const btn = await waitFor(() => buttonNamed(container, 'Run now'))
  await dispatchTrusted(
    btn,
    new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
  )
  await press(btn, true, 0)
  expect(sent).toHaveLength(1)
  await nextTask()

  const setNativeValue = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
  }

  // 2. Select (native change fires even without a preceding click).
  const select = container.querySelector<HTMLSelectElement>(
    'select[aria-label="Region"]',
  )!
  await act(async () => {
    select.value = 'eu'
    const change = new Event('change', { bubbles: true })
    Object.defineProperty(change, 'isTrusted', { value: true })
    select.dispatchEvent(change)
  })
  expect(sent).toHaveLength(2)
  await nextTask()

  // 3. DatePicker (native input/change).
  const dateInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="Launch date"]',
  )!
  await act(async () => {
    setNativeValue(dateInput, '2026-12-30')
    const inputEv = new Event('input', { bubbles: true })
    Object.defineProperty(inputEv, 'isTrusted', { value: true })
    dateInput.dispatchEvent(inputEv)
  })
  expect(sent).toHaveLength(3)
  await nextTask()

  // 4. Checkbox (trusted click).
  const checkbox = container.querySelector<HTMLInputElement>(
    '[data-aui="checkbox"]:not([data-aui-variant="switch"]) input[type="checkbox"]',
  )!
  await press(checkbox, true)
  expect(sent).toHaveLength(4)
  await nextTask()

  // 5. Switch (Checkbox variant="switch").
  const switchInput = container.querySelector<HTMLInputElement>(
    'input[role="switch"]',
  )!
  await press(switchInput, true)
  expect(sent).toHaveLength(5)
  await nextTask()

  // 6. RadioGroup.
  const radio = container.querySelector<HTMLInputElement>(
    'input[type="radio"][value="b"]',
  )!
  await press(radio, true)
  expect(sent).toHaveLength(6)
  await nextTask()

  // 7. CheckboxGroup.
  const groupBox = container.querySelector<HTMLInputElement>(
    'input[data-aui-checkbox-group][value="email"]',
  )!
  await press(groupBox, true)
  expect(sent).toHaveLength(7)
  await nextTask()

  // 8. Slider.
  const slider = container.querySelector<HTMLInputElement>(
    'input[type="range"]',
  )!
  await act(async () => {
    setNativeValue(slider, '7')
    const inputEv = new Event('input', { bubbles: true })
    Object.defineProperty(inputEv, 'isTrusted', { value: true })
    slider.dispatchEvent(inputEv)
    const change = new Event('change', { bubbles: true })
    Object.defineProperty(change, 'isTrusted', { value: true })
    slider.dispatchEvent(change)
  })
  expect(sent).toHaveLength(8)
  await nextTask()

  // 9. Input with Enter.
  const textInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="Quick note"]',
  )!
  await dispatchTrusted(
    textInput,
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
  )
  expect(sent).toHaveLength(9)
  await nextTask()

  // 10. Form submit.
  const form = container.querySelector<HTMLFormElement>(
    'form[data-aui="form"]',
  )!
  await dispatchTrusted(
    form,
    new Event('submit', { bubbles: true, cancelable: true }),
  )
  expect(sent).toHaveLength(10)
  await nextTask()

  // 11. Card confirm button.
  const approve = buttonNamed(container, 'Approve')!
  await press(approve, true)
  expect(sent).toHaveLength(11)
  await nextTask()

  // 12. ListViewItem (clicking content text inside the item).
  const itemContent = container.querySelector<HTMLElement>(
    '[data-aui="listview-item-content"]',
  )!
  await press(itemContent, true)
  expect(sent).toHaveLength(12)
  await nextTask()

  // Untrusted events on any control are refused.
  await act(async () => {
    select.value = 'us'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(sent).toHaveLength(12)

  // Every card send carries its card origin and empty theoremContextReferences (never draft refs).
  for (const message of sent) {
    expect(message.metadata.custom[ORIGIN_METADATA]).toEqual({
      kind: 'card',
      name: 'controls',
    })
    expect(message.runConfig?.custom?.theoremContextReferences).toEqual([])
  }
})

test('createPressGate scopes actions to active event delivery, enforces one action per task, refuses repeated Enter/Space, allows arrow keyup and edited input blur', async () => {
  const gate = createPressGate()
  const card = document.createElement('div')
  const staticText = document.createElement('p')
  const input = document.createElement('input')
  const btn = document.createElement('button')
  card.append(staticText, input, btn)
  document.body.append(card)
  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

  const dispatch = (
    target: Element,
    event: Event,
    trusted = true,
    onBubble?: () => void,
  ) => {
    Object.defineProperty(event, 'isTrusted', { value: trusted })
    const onCap = (ev: Event) => {
      gate.note({ nativeEvent: ev, currentTarget: card })
    }
    card.addEventListener(event.type, onCap, true)
    if (onBubble) target.addEventListener(event.type, onBubble)
    try {
      target.dispatchEvent(event)
    } finally {
      card.removeEventListener(event.type, onCap, true)
      if (onBubble) target.removeEventListener(event.type, onBubble)
    }
  }

  try {
    // 1. Clicking static text leaves no permit after dispatch finishes (eventPhase === 0).
    dispatch(staticText, new MouseEvent('click', { bubbles: true }))
    expect(gate.consume()).toBe(false)

    // 2. Active delivery succeeds once; second consume in the same task (e.g. input + change) is refused.
    let first = false
    let second = false
    dispatch(input, new Event('input', { bubbles: true }), true, () => {
      first = gate.consume()
    })
    dispatch(input, new Event('change', { bubbles: true }), true, () => {
      second = gate.consume()
    })
    expect(first).toBe(true)
    expect(second).toBe(false)
    await nextTask()

    // 3. Repeated Enter or Space blocks both the keydown and the click caused in the same task.
    for (const key of ['Enter', ' ']) {
      let keyAllowed = false
      let clickAllowed = false
      dispatch(
        btn,
        new KeyboardEvent('keydown', { key, repeat: true, bubbles: true }),
        true,
        () => {
          keyAllowed = gate.consume()
        },
      )
      dispatch(btn, new MouseEvent('click', { bubbles: true }), true, () => {
        clickAllowed = gate.consume()
      })
      expect(keyAllowed).toBe(false)
      expect(clickAllowed).toBe(false)
      await nextTask()
    }

    // 4. Arrow key commits on keyup regardless of hold duration (not on keydown).
    let downAllowed = false
    let upAllowed = false
    dispatch(
      input,
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      true,
      () => {
        downAllowed = gate.consume()
      },
    )
    dispatch(
      input,
      new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }),
      true,
      () => {
        upAllowed = gate.consume()
      },
    )
    expect(downAllowed).toBe(false)
    expect(upAllowed).toBe(true)
    await nextTask()

    // 5. Blur counts ONLY for an input edited with a trusted key/input/paste/cut since its last commit.
    let uneditedBlur = false
    dispatch(input, new FocusEvent('focusout', { bubbles: true }), true, () => {
      uneditedBlur = gate.consume()
    })
    expect(uneditedBlur).toBe(false)

    // Typing a digit into an input (no immediate commit) allows blur later with no time limit.
    dispatch(
      input,
      new KeyboardEvent('keydown', { key: '2', bubbles: true }),
      true,
    )
    let editedBlur = false
    dispatch(input, new FocusEvent('focusout', { bubbles: true }), true, () => {
      editedBlur = gate.consume()
    })
    expect(editedBlur).toBe(true)
    await nextTask()

    // Second blur without another edit is refused.
    let secondBlur = false
    dispatch(input, new FocusEvent('focusout', { bubbles: true }), true, () => {
      secondBlur = gate.consume()
    })
    expect(secondBlur).toBe(false)

    // Paste marks the input as edited so its blur commits.
    dispatch(input, new Event('paste', { bubbles: true }), true)
    let pasteBlur = false
    dispatch(input, new FocusEvent('focusout', { bubbles: true }), true, () => {
      pasteBlur = gate.consume()
    })
    expect(pasteBlur).toBe(true)
    await nextTask()
  } finally {
    card.remove()
  }
})

test('card undoable buttons isolate trust per mounted button without adding layout wrappers', async () => {
  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  const action = (name: string) => ({
    type: 'a2ui:action',
    name,
    surfaceId: 'undo-card',
  })
  const sent: AppendMessage[] = []
  const countdowns: Array<() => void> = []
  const realSetTimeout = globalThis.setTimeout
  const timerSpy = spyOn(globalThis, 'setTimeout').mockImplementation(((
    fn: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 1000) {
      countdowns.push(() => fn(...args))
      return countdowns.length as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn, ms, ...args)
  }) as typeof setTimeout)

  const flushCountdowns = async () => {
    for (let step = 0; step < 6; step += 1) {
      const pending = countdowns.splice(0, countdowns.length)
      if (!pending.length) break
      await act(async () => {
        for (const fn of pending) fn()
      })
    }
  }

  try {
    const { container } = await render(
      <Harness
        messages={[
          presentTreeMessage({
            $type: 'Col',
            children: [
              { $type: 'Button', label: 'Harmless' },
              {
                $type: 'Button',
                label: 'Delete A',
                undoable: true,
                $action: action('delete-a'),
              },
              {
                $type: 'Button',
                label: 'Delete B',
                undoable: true,
                $action: action('delete-b'),
              },
            ],
          }),
        ]}
        onNew={async (message) => {
          sent.push(message)
        }}
      />,
    )
    const harmless = await waitFor(() => buttonNamed(container, 'Harmless'))
    const btnA = buttonNamed(container, 'Delete A')!
    const btnB = buttonNamed(container, 'Delete B')!

    // No extra wrapper element around the button: its parent is directly the Col container.
    expect(btnA.parentElement?.getAttribute('data-aui')).toBe('col')

    // 1. Two undo buttons counting down together, plus clicking a harmless button in between:
    //    each undo button fires ONCE.
    await press(btnA, true)
    await nextTask()
    await press(harmless, true)
    await nextTask()
    await press(btnB, true)
    await nextTask()
    await flushCountdowns()
    expect(sent).toHaveLength(2)

    // 2. Untrusted click on an idle undo button neither starts a countdown nor dispatches.
    await press(btnA, false)
    await nextTask()
    expect(btnA.textContent).toBe('Delete A')
    expect(countdowns).toHaveLength(0)
    await flushCountdowns()
    expect(sent).toHaveLength(2)

    // 3. Untrusted click or untrusted Escape during an active countdown cannot cancel it.
    await press(btnA, true)
    await nextTask()
    await press(btnA, false) // untrusted click must not cancel
    await nextTask()
    await act(async () => {
      const fakeEsc = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
      })
      Object.defineProperty(fakeEsc, 'isTrusted', { value: false })
      btnA.dispatchEvent(fakeEsc)
    })
    await nextTask()
    await flushCountdowns()
    expect(sent).toHaveLength(3)

    // 4. Trusted click cancels countdown (without leaving it armed); untrusted restart is refused,
    //    while a subsequent trusted click starts and dispatches cleanly.
    await press(btnA, true)
    await nextTask()
    await press(btnA, true) // trusted cancel
    await nextTask()
    await press(btnA, false) // untrusted restart must not start
    await nextTask()
    await flushCountdowns()
    expect(sent).toHaveLength(3)
    await press(btnA, true) // trusted restart must dispatch
    await nextTask()
    await flushCountdowns()
    expect(sent).toHaveLength(4)

    // 5. Trusted Escape cancels countdown and resets trust so a subsequent trusted click
    //    re-arms cleanly, while an untrusted restart stays refused.
    await press(btnB, true)
    await nextTask()
    await act(async () => {
      const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      Object.defineProperty(esc, 'isTrusted', { value: true })
      btnB.dispatchEvent(esc)
    })
    await nextTask()
    await press(btnB, false)
    await nextTask()
    await flushCountdowns()
    expect(sent).toHaveLength(4)
    await press(btnB, true)
    await nextTask()
    await flushCountdowns()
    expect(sent).toHaveLength(5)
  } finally {
    timerSpy.mockRestore()
  }
})

test('card undoable buttons stay synchronized when $action arrives later or undoable toggles while counting down', async () => {
  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  const action = (name: string) => ({
    type: 'a2ui:action',
    name,
    surfaceId: 'undo-desync',
  })
  const sent: AppendMessage[] = []
  const countdowns: Array<() => void> = []
  const realSetTimeout = globalThis.setTimeout
  const timerSpy = spyOn(globalThis, 'setTimeout').mockImplementation(((
    fn: (...args: unknown[]) => void,
    ms?: number,
    ...args: unknown[]
  ) => {
    if (ms === 1000) {
      countdowns.push(() => fn(...args))
      return countdowns.length as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn, ms, ...args)
  }) as typeof setTimeout)

  const flushCountdowns = async () => {
    for (let step = 0; step < 6; step += 1) {
      const pending = countdowns.splice(0, countdowns.length)
      if (!pending.length) break
      await act(async () => {
        for (const fn of pending) fn()
      })
    }
  }

  try {
    // Case 4a: undoable=true without $action initially, clicked once, then $action arrives on re-render.
    const { container, rerender } = await render(
      <Harness
        messages={[
          presentTreeMessage({
            $type: 'Col',
            children: [{ $type: 'Button', label: 'Archive', undoable: true }],
          }),
        ]}
        onNew={async (message) => {
          sent.push(message)
        }}
      />,
    )
    const btn1 = await waitFor(() => buttonNamed(container, 'Archive'))
    await press(btn1, true)
    await nextTask()
    expect(btn1.getAttribute('data-aui-state')).toBeNull()

    await rerender(
      <Harness
        messages={[
          presentTreeMessage({
            $type: 'Col',
            children: [
              {
                $type: 'Button',
                label: 'Archive',
                undoable: true,
                $action: action('archive-later'),
              },
            ],
          }),
        ]}
        onNew={async (message) => {
          sent.push(message)
        }}
      />,
    )
    await press(btn1, true)
    await nextTask()
    expect(btn1.getAttribute('data-aui-state')).toBe('pending')
    await flushCountdowns()
    expect(sent).toHaveLength(1)

    // Case 4b: undoable flips false then true while ButtonRender's countdown is pending ->
    // clicking while pending cancels cleanly, and the next click arms and sends.
    await press(btn1, true)
    await nextTask()
    expect(btn1.getAttribute('data-aui-state')).toBe('pending')

    await rerender(
      <Harness
        messages={[
          presentTreeMessage({
            $type: 'Col',
            children: [
              {
                $type: 'Button',
                label: 'Archive',
                undoable: false,
                $action: action('archive-later'),
              },
            ],
          }),
        ]}
        onNew={async (message) => {
          sent.push(message)
        }}
      />,
    )
    await rerender(
      <Harness
        messages={[
          presentTreeMessage({
            $type: 'Col',
            children: [
              {
                $type: 'Button',
                label: 'Archive',
                undoable: true,
                $action: action('archive-later'),
              },
            ],
          }),
        ]}
        onNew={async (message) => {
          sent.push(message)
        }}
      />,
    )
    await press(btn1, true)
    await nextTask()
    expect(btn1.getAttribute('data-aui-state')).toBeNull()
    await flushCountdowns()
    expect(sent).toHaveLength(1)

    await press(btn1, true)
    await nextTask()
    expect(btn1.getAttribute('data-aui-state')).toBe('pending')
    await flushCountdowns()
    expect(sent).toHaveLength(2)

    // Case 4c: an undoable button with no $action does not consume the press gate,
    // and an undoable button reads data-aui-state="pending" directly on click.
    const directPress = createCardPress()
    const directDispatched: string[] = []
    let pendingAttr: string | undefined = 'pending'
    let capturedDispatch: ((action: { type: string }) => void) | undefined
    const gated = withCardButtonGate({
      Button: {
        render: (p: {
          label?: string
          $dispatch?: (action: { type: string }) => void
        }) => {
          capturedDispatch = p.$dispatch
          return (
            <button
              type="button"
              data-aui-state={pendingAttr}
              onClick={() => {}}
            >
              {p.label}
            </button>
          )
        },
      },
    } as never)
    const GatedButton = gated.Button!.render
    let unconsumedDuringNoAction = false
    const directTree = (watchBubble: boolean) => (
      <CardPressContext.Provider value={directPress}>
        <div
          {...directPress.press.handlers}
          onClick={() => {
            if (watchBubble)
              unconsumedDuringNoAction = directPress.consumeAction()
          }}
        >
          <GatedButton
            key="no-action"
            label="No Action Undo"
            undoable
            $dispatch={() => {
              directDispatched.push('no-action')
            }}
          />
          <GatedButton
            key="state-driven"
            label="State Driven Undo"
            undoable
            $action={{ type: 'a2ui:action', name: 'state-driven' }}
            $dispatch={() => {
              directDispatched.push('state-driven')
            }}
          />
        </div>
      </CardPressContext.Provider>
    )
    const directView = await render(directTree(true))
    const noActionBtn = buttonNamed(directView.container, 'No Action Undo')!
    await press(noActionBtn, true)
    expect(unconsumedDuringNoAction).toBe(true)
    await nextTask()

    // Clicking while data-aui-state="pending" cancels (disarming $dispatch);
    // clicking while idle arms ($dispatch runs).
    await directView.rerender(directTree(false))
    const stateBtn = buttonNamed(directView.container, 'State Driven Undo')!
    await press(stateBtn, true)
    capturedDispatch?.({ type: 'a2ui:action' })
    expect(directDispatched).toEqual([])
    await nextTask()

    pendingAttr = undefined
    await directView.rerender(directTree(false))
    await press(stateBtn, true)
    capturedDispatch?.({ type: 'a2ui:action' })
    expect(directDispatched).toEqual(['state-driven'])
  } finally {
    timerSpy.mockRestore()
  }
})
