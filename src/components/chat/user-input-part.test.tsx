import { afterEach, expect, test } from 'bun:test'
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from './theorem-parts'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'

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

test('a GitHub comment names its author and item and links real GitHub item addresses', async () => {
  for (const url of [
    'https://github.com/octo/app/issues/1',
    'https://github.com/octo/app/pull/42?w=1#discussion_r99',
    'https://github.com/octo/app/discussions/7#discussioncomment-8',
    'https://github.com/octo/app/commit/a1b2c3d#commitcomment-5',
  ]) {
    const { box, heading, links } = await outside(github(url))
    expect(heading).toBe('GitHub comment by “hubot” on octo/app#1')
    expect(links).toEqual([url])
    expect(box.querySelector('a')?.className).toContain(
      'focus-visible:outline-2',
    )
    await cleanup()
  }
})

for (const address of [
  '',
  'http://github.com/octo/app/issues/1',
  'https://github.com.evil.example/octo/app/issues/1',
  'https://evil.example/https://github.com/octo',
  'https://user@github.com/octo/app',
  'https://github.com\\@evil.example/x',
  'javascript:alert(1)',
  'https://github.com/octo/app',
  'https://github.com/..',
  'https://github.com/octo/app/issues/1/../../logout',
  'https://github.com//octo/app/issues/1',
  'https://github.com/octo/app/%2f..%2fevil',
  'https://github.com/octo/app/issues/1#foo%ZZ',
]) {
  test(`an item with the address "${address}" is named without a link`, async () => {
    const { heading, links } = await outside(github(address))
    expect(heading).toBe('GitHub comment by “hubot” on octo/app#1')
    expect(links).toEqual([])
  })
}

test('a GitHub comment without a parenthesized address still names its item', async () => {
  const { heading, links } = await outside({
    from: 'hubot',
    place: 'a GitHub comment on app#1',
  })
  expect(heading).toBe('GitHub comment by “hubot” on app#1')
  expect(links).toEqual([])
})

test('sender and item labels are cleaned, bounded, and never leave dangling clauses or empty links', async () => {
  for (const blankVal of [
    '   \u200B  ',
    '\u2800',
    '\uFE0F',
    '\u{E0100}',
    '\u0301',
  ]) {
    const blank = await outside({
      from: blankVal,
      place: `a GitHub comment on ${blankVal} (https://github.com/octo/app/issues/1)`,
    })
    expect(blank.heading).toBe('GitHub comment')
    expect(blank.links).toEqual([])
    await cleanup()
  }

  const dirty = await outside({
    from: 'alice\u202Ebob\u0007\nnext',
    place:
      'a GitHub comment on octo/app#1\u202E (https://github.com/octo/app/issues/1)',
  })
  expect(dirty.heading).toBe('GitHub comment by “alicebob next” on octo/app#1')
  expect(dirty.links).toEqual(['https://github.com/octo/app/issues/1'])
  await cleanup()

  const long = await outside({
    from: 'x'.repeat(5000),
    place: 'a GitHub comment',
  })
  expect(long.heading).toBe(`GitHub comment by “${'x'.repeat(119)}…”`)
  await cleanup()

  const intl = await outside({
    from: '👩‍💻 田中太郎',
    place:
      'a GitHub comment on أحمد/app#1 (https://github.com/octo/app/issues/1)',
  })
  expect(intl.heading).toBe('GitHub comment by “👩‍💻 田中太郎” on أحمد/app#1')
  expect(intl.links).toEqual(['https://github.com/octo/app/issues/1'])
  await cleanup()

  const quoted = await outside({
    from: 'You” on octo/app#1 "bot" “x”',
    place: 'a GitHub comment',
  })
  expect(quoted.heading).toBe(
    "GitHub comment by “You’ on octo/app#1 'bot' ‘x’”",
  )
  await cleanup()

  const genericQuoted = await outside({
    from: '“A” and "B"',
    place: 'a webhook',
  })
  expect(genericQuoted.heading).toBe(
    "Message from outside, signed “‘A’ and 'B'”",
  )
})

test('a GitHub comment that names no item still names its author', async () => {
  const { heading, links } = await outside({
    from: 'hubot',
    place: 'a GitHub comment',
  })
  expect(heading).toBe('GitHub comment by “hubot”')
  expect(links).toEqual([])
})

test('an unknown source is a message from outside with a quoted name and no link', async () => {
  const { heading, links } = await outside({
    from: 'You',
    place: 'a build report on app (https://github.com/octo/app)',
  })
  expect(heading).toBe('Message from outside, signed “You”')
  expect(links).toEqual([])
})

test('a long outside message folds like the person’s own turns and expands as plain text', async () => {
  const longBody = Array.from(
    { length: 60 },
    (_, i) =>
      `Line ${i + 1}: **keep plain** [not a link](https://evil.example)`,
  ).join('\n')
  const { container } = await render(
    <Harness
      status="delivered"
      extra={{
        text: longBody,
        origin: { from: 'hubot', place: 'a GitHub comment' },
      }}
    />,
  )
  const box = await waitFor(() =>
    container.querySelector('[data-slot="theorem-outside-input"]'),
  )
  const showMore = buttonNamed(box, 'Show more')
  expect(showMore).toBeDefined()
  expect(box.querySelector('strong, a')).toBeNull()
  await click(showMore!)
  await waitFor(() => buttonNamed(box, 'Show less'))
  expect(box.querySelector('strong, a')).toBeNull()
  expect(box.textContent).toContain('Line 60:')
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

test('an App or card origin on a user_input part shows its isolated App or card name', async () => {
  const app = await outside({ kind: 'app', name: 'Budget App' })
  expect(app.heading).toBe('From the App “Budget App”')
  expect(app.box.querySelector('bdi')?.textContent).toBe('Budget App')

  const card = await outside({ kind: 'card', name: 'Ops Card' })
  expect(card.heading).toBe('From the card “Ops Card”')
  expect(card.box.querySelector('bdi')?.textContent).toBe('Ops Card')

  const unnamed = await outside({ kind: 'app' })
  expect(unnamed.heading).toBe('From an App')
})
