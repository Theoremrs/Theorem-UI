import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import type {
  PinnedComment,
  ResourceLocationRecord,
} from '@/lib/theorem/xanadu'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { PinnedComments } from './pinned-comments'
import type { MarginPlacement } from './xanadu-surface'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterEach(cleanup)
afterAll(() => page.setURL('about:blank'))

const placement: MarginPlacement = {
  placementId: 'pin_a',
  sourceThreadId: 'source',
  sourceMessageId: 'message',
  blockId: 'block',
  revisionId: 'revision_a',
  destinationThreadId: 'destination',
  destinationTitle: 'Destination',
  markdown: 'Pinned passage',
  kind: 'paragraph',
  ordinal: 0,
  revision: 1,
}

const chatLocation: ResourceLocationRecord = {
  resource: { kind: 'message', threadId: 'source', messageId: 'message' },
  anchor: { kind: 'block', id: 'block' },
  revision: 'revision_a',
}

type PostComment = {
  bodies: PinnedComment['bodies']
  targets: Array<{
    location: ResourceLocationRecord
    sourceState?: { pinnedRevision: unknown }
  }>
}

const fakeOwner = (routes: FakeRoutes) =>
  installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({
      contract: 'theorem.chat/1',
      tenantId: 'tenant',
      principalId: 'alice',
      csrfToken: 'csrf_test_token',
      sessionId: 'session',
      capabilities: [],
    }),
    'POST /api/xanadu/v1/annotations/inbound': () => ({ items: [] }),
    ...routes,
  })

function annotation(
  annotationId: string,
  text: string,
  location: ResourceLocationRecord,
): PinnedComment {
  return {
    annotationId,
    author: { principalId: 'alice' },
    bodies: [{ kind: 'textual', text }],
    targets: [{ location }],
  }
}

async function mount(pin = placement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  const view = (value: MarginPlacement) => (
    <QueryClientProvider client={client}>
      <PinnedComments principal="alice" placement={value} />
    </QueryClientProvider>
  )
  const mounted = await render(view(pin))
  return {
    container: mounted.container,
    client,
    switchPin: (value: MarginPlacement) => mounted.rerender(view(value)),
  }
}

async function open(container: HTMLElement) {
  await click(container.querySelector('summary')!)
  expect(container.querySelector('details')!.open).toBe(true)
  return container.querySelector('textarea')!
}

async function write(input: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function keydown(
  input: HTMLTextAreaElement,
  options: KeyboardEventInit,
  keyCode?: number,
) {
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    ...options,
  })
  if (keyCode !== undefined)
    Object.defineProperty(event, 'keyCode', { value: keyCode })
  await act(async () => input.dispatchEvent(event))
  return event.defaultPrevented
}

test('posts with the shared button and renders only literal text for the exact pinned target', async () => {
  const posts: PostComment[] = []
  const items = [
    annotation('other-revision', 'Different revision', {
      ...chatLocation,
      revision: 'revision_b',
    }),
    annotation('other-message', 'Different message', {
      ...chatLocation,
      resource: { kind: 'message', threadId: 'source', messageId: 'other' },
    }),
  ]
  const restore = fakeOwner({
    'POST /api/xanadu/v1/annotations/inbound': () => ({ items }),
    'POST /api/xanadu/v1/annotations': async (_params, request) => {
      const submitted: PostComment = await request.json()
      posts.push(submitted)
      const record = annotation(
        'posted',
        submitted.bodies[0]!.text!,
        chatLocation,
      )
      items.push(record)
      return { record }
    },
  })
  try {
    const { container } = await mount()
    const input = await open(container)
    const post = buttonNamed(container, 'Post comment')!
    expect(post.disabled).toBe(true)
    await write(input, '  ')
    expect(post.disabled).toBe(true)

    const text = 'Mémo **literal**\n<b>words</b>'
    await write(input, `  ${text}  `)
    expect(post.disabled).toBe(false)
    await click(post)
    const comment = await waitFor(() =>
      container.querySelector('[data-annotation-id="posted"] p'),
    )
    expect(comment.textContent).toBe(text)
    expect(comment.querySelector('b')).toBeNull()
    expect(
      container.querySelector('[data-annotation-id="other-revision"]'),
    ).toBeNull()
    expect(
      container.querySelector('[data-annotation-id="other-message"]'),
    ).toBeNull()
    expect(input.value).toBe('')
    expect(posts).toMatchObject([
      {
        bodies: [{ kind: 'textual', text }],
        targets: [
          {
            location: chatLocation,
            sourceState: { pinnedRevision: 'revision_a' },
          },
        ],
      },
    ])
  } finally {
    restore()
  }
})

test('skips composing or repeated Enter, retains a refused draft, and retries by keyboard', async () => {
  let calls = 0
  const restore = fakeOwner({
    'POST /api/xanadu/v1/annotations': async (_params, request) => {
      calls++
      if (calls === 1) {
        return Response.json({ title: 'Unable to post' }, { status: 422 })
      }
      const submitted: PostComment = await request.json()
      return {
        record: annotation('posted', submitted.bodies[0]!.text!, chatLocation),
      }
    },
  })
  try {
    const { container } = await mount()
    const input = await open(container)
    await write(input, '日本語のコメント')
    expect(await keydown(input, {})).toBe(false)
    expect(await keydown(input, { metaKey: true, isComposing: true })).toBe(
      false,
    )
    expect(await keydown(input, { ctrlKey: true }, 229)).toBe(false)
    expect(await keydown(input, { ctrlKey: true, repeat: true })).toBe(true)
    expect(calls).toBe(0)

    expect(await keydown(input, { metaKey: true })).toBe(true)
    const error = await waitFor(() => container.querySelector('[role="alert"]'))
    expect(error.textContent).toBe('Your comment could not be posted.')
    expect(input.getAttribute('aria-describedby')).toBe(error.id)
    expect(input.value).toBe('日本語のコメント')
    expect(calls).toBe(1)

    expect(await keydown(input, { ctrlKey: true })).toBe(true)
    await waitFor(() => input.value === '' && !input.readOnly)
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(calls).toBe(2)
  } finally {
    restore()
  }
})

test('keeps an in-flight comment and its reset on the original pin when the same placement switches source', async () => {
  let releaseReply: () => void = () => {}
  const reply = new Promise<void>((resolve) => {
    releaseReply = resolve
  })
  const posts: PostComment[] = []
  const reads: ResourceLocationRecord[] = []
  const resourceLocation: ResourceLocationRecord = {
    resource: {
      kind: 'graph-object',
      objectType: 'theorem.app',
      objectId: 'app',
    },
    revision: '2',
  }
  const restore = fakeOwner({
    'POST /api/xanadu/v1/annotations/inbound': async (_params, request) => {
      reads.push((await request.json()).location)
      return { items: [] }
    },
    'POST /api/xanadu/v1/annotations': async (_params, request) => {
      const submitted: PostComment = await request.json()
      posts.push(submitted)
      if (posts.length === 1) await reply
      return {
        record: annotation(
          'posted',
          submitted.bodies[0]!.text!,
          submitted.targets[0]!.location,
        ),
      }
    },
  })
  try {
    const mounted = await mount()
    const input = await open(mounted.container)
    await write(input, 'Original draft')
    await mounted.switchPin({ ...placement, ordinal: 1, revision: 2 })
    expect(input.value).toBe('Original draft')
    await act(async () => {
      input.form!.requestSubmit()
      input.form!.requestSubmit()
    })
    await waitFor(() => posts.length > 0 && input.readOnly)
    expect(posts).toHaveLength(1)
    expect(posts[0]?.targets[0]?.location).toEqual(chatLocation)
    expect(buttonNamed(mounted.container, 'Posting…')?.disabled).toBe(true)

    await mounted.switchPin({ ...placement, resourceLocation })
    const other = await open(mounted.container)
    expect(other.value).toBe('')
    expect(other.readOnly).toBe(false)
    await write(other, 'Resource draft')
    releaseReply()
    await waitFor(() => mounted.client.isMutating() === 0)
    expect(other.value).toBe('Resource draft')

    await keydown(other, { metaKey: true })
    await waitFor(() => other.value === '' && !other.readOnly)
    expect(reads).toContainEqual(chatLocation)
    expect(reads).toContainEqual(resourceLocation)
    expect(posts.map((post) => post.targets)).toEqual([
      [
        {
          location: chatLocation,
          sourceState: { pinnedRevision: 'revision_a' },
        },
      ],
      [{ location: resourceLocation, sourceState: { pinnedRevision: '2' } }],
    ])
  } finally {
    releaseReply()
    restore()
  }
})
