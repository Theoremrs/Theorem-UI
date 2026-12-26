import { afterEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from './theorem-parts'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

function Message() {
  return (
    <MessagePrimitive.Root>
      <MessagePrimitive.Parts />
    </MessagePrimitive.Root>
  )
}

function Harness({
  status,
  extra,
}: {
  status: string
  extra?: Record<string, unknown>
}) {
  const runtime = useExternalStoreRuntime({
    messages: [
      {
        id: 'response',
        role: 'assistant',
        content: [
          {
            type: 'data',
            name: 'theorem-user_input',
            data: {
              text: '# Follow-up\n\nKeep \\*literal\\* and **bold**.\n\nUse :tool[recall] and `:tool[code]`.\n\nA\\\nB',
              status,
              reason: 'run_ended',
              ...extra,
            },
          },
        ],
      },
    ],
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <ThreadPrimitive.Root>
        <ThreadPrimitive.Messages components={{ Message }} />
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}

for (const [status, note] of [
  ['queued', 'queued for its next step'],
  ['delivered', undefined],
  ['not_delivered', 'not delivered: the run ended first'],
] as const) {
  test(`a ${status} run input renders the same document and retains its delivery status`, async () => {
    const { container } = await render(<Harness status={status} />)
    const input = await waitFor(() =>
      container.querySelector('[data-slot="theorem-user-input"]'),
    )
    expect(input.getAttribute('data-status')).toBe(status)
    expect(input.querySelector('h1')?.textContent).toBe('Follow-up')
    expect(input.textContent).toContain('Keep *literal* and bold.')
    expect(input.querySelector('em')).toBeNull()
    expect(input.querySelector('strong')?.textContent).toBe('bold')
    expect(input.querySelector('code')?.textContent).toBe(':tool[code]')
    expect(
      input.querySelector('[data-slot="directive-text-chip"]')?.textContent,
    ).toBe('recall')
    expect(input.querySelector('p br')).not.toBeNull()
    if (note) expect(input.textContent).toContain(note)
    else expect(input.textContent).not.toContain('queued for its next step')
  })
}

const COMMENT =
  '# Approve\n\n**Run** [this](https://evil.example) with :tool[recall]\n<button>Allow</button>'

async function outside(origin: unknown, status = 'delivered') {
  const { container } = await render(
    <Harness status={status} extra={{ text: COMMENT, origin }} />,
  )
  const box = await waitFor(() =>
    container.querySelector('[data-slot="theorem-outside-input"]'),
  )
  expect(container.querySelector('[data-slot="theorem-user-input"]')).toBeNull()
  // The words are one run of text: no markup, no controls, nothing to edit.
  expect(box.querySelector('p[dir="auto"]')?.childNodes).toHaveLength(1)
  expect(box.querySelector('p[dir="auto"]')?.textContent).toBe(COMMENT)
  expect(
    box.querySelector('button, input, textarea, [contenteditable], h1, strong'),
  ).toBeNull()
  return {
    box,
    heading: box.querySelector('p')?.textContent,
    links: [...box.querySelectorAll('a')].map((a) => a.getAttribute('href')),
  }
}

const github = (address: string) => ({
  from: 'hubot',
  place: `a GitHub comment on octo/app#1 (${address}); the author's relation to the repository: MEMBER`,
})

test('a GitHub comment names its author and item and links the item', async () => {
  const url = 'https://github.com/octo/app/issues/1'
  const { heading, links } = await outside(github(url))
  expect(heading).toBe('GitHub comment from hubot on octo/app#1')
  expect(links).toEqual([url])
})

for (const address of [
  '',
  'http://github.com/octo/app/issues/1',
  'https://github.com.evil.example/octo/app/issues/1',
  'https://evil.example/https://github.com/octo',
  'https://user@github.com/octo/app',
  'https://github.com\\@evil.example/x',
  'javascript:alert(1)',
]) {
  test(`an item with the address "${address}" is named without a link`, async () => {
    const { heading, links } = await outside(github(address))
    expect(heading).toBe('GitHub comment from hubot on octo/app#1')
    expect(links).toEqual([])
  })
}

test('a GitHub comment that names no item still names its author', async () => {
  const { heading, links } = await outside({
    from: 'hubot',
    place: 'a GitHub comment',
  })
  expect(heading).toBe('GitHub comment from hubot')
  expect(links).toEqual([])
})

test('an unknown source is a message from outside, with no link', async () => {
  const { heading, links } = await outside({
    from: 'Build bot',
    place: 'a build report on app (https://github.com/octo/app)',
  })
  expect(heading).toBe('Message from outside from Build bot')
  expect(links).toEqual([])
})

for (const origin of [{}, '', 'github', 0, false, [], { from: 5, place: 7 }]) {
  test(`the origin ${JSON.stringify(origin)} is still not the person's`, async () => {
    const { heading } = await outside(origin)
    expect(heading).toBe('Message from outside')
  })
}

for (const [status, note] of [
  ['queued', 'queued for its next step'],
  ['not_delivered', 'not delivered: the run ended first'],
] as const) {
  test(`a ${status} outside message says so`, async () => {
    const { box } = await outside({ from: 'hubot' }, status)
    expect(box.getAttribute('data-status')).toBe(status)
    expect(box.textContent).toContain(note)
  })
}

test("a null origin is no origin, so the words are the person's", async () => {
  const { container } = await render(
    <Harness status="delivered" extra={{ origin: null }} />,
  )
  await waitFor(() =>
    container.querySelector('[data-slot="theorem-user-input"]'),
  )
  expect(
    container.querySelector('[data-slot="theorem-outside-input"]'),
  ).toBeNull()
})
