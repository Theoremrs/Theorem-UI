import { expect, spyOn, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import {
  bootstrap,
  describeError,
  describeRunFailure,
  mutate,
} from './client'
import type { MutationHeaders } from './client'

test('an API refusal shows its explanation and reference, not the SDK dump', () => {
  const error = new TheoremError({
    statusCode: 422,
    body: {
      code: 'chat_model_not_configured',
      title: 'The requested chat model is not available',
      detail: 'Choose a model configured on this server.',
      correlationId: 'chatreq-test',
    },
  })
  expect(describeError(error)).toBe(
    'Choose a model configured on this server. Reference: chatreq-test',
  )
})

test('a partial send says the message was saved and preserves its cause', () => {
  expect(
    describeError(
      new TheoremError({
        statusCode: 503,
        body: {
          code: 'chat_run_start_pending',
          detail: 'The model service is unavailable.',
        },
      }),
    ),
  ).toBe(
    'Your message was saved, but its response could not start. The model service is unavailable.',
  )
})

test.each([
  [401, 'Sign in to continue.'],
  [403, 'You do not have permission to perform this action.'],
  [413, 'The message or attachment is too large.'],
  [429, 'Too many requests. Try again shortly.'],
  [503, 'The chat service is unavailable. Try again shortly.'],
])(
  'status %i has a useful fallback when no problem body is available',
  (statusCode, message) => {
    expect(
      describeError(
        new TheoremError({ statusCode, body: '<html>proxy error</html>' }),
      ),
    ).toBe(message)
  },
)

test('malformed problem fields are never rendered as objects', () => {
  expect(
    describeError(
      new TheoremError({ statusCode: 400, body: { detail: {}, title: 12 } }),
    ),
  ).toBe('The request could not be completed.')
})

test('ordinary errors keep their message', () => {
  expect(describeError(new Error('The connection was interrupted.'))).toBe(
    'The connection was interrupted.',
  )
})

test('run failures use the public event description and request reference', () => {
  expect(
    describeRunFailure({
      message: 'The response could not be saved.',
      correlation_id: 'run-request',
    }),
  ).toBe('The response could not be saved. Reference: run-request')
  expect(
    describeRunFailure({ message: {}, diagnostic: 'private diagnostic' }),
  ).not.toContain('private diagnostic')
})

// Envelope comes from theorem_chat.rs chat_error(Store), not a captured body;
// detail/reference are the exact failure displayed during mounted acceptance.
const journalFullDetail = 'chunk_store_journal_io: append journal record: No space left on device (os error 28)'
const storageReference = 'chatreq_01M6QFM64PDHBTYJ7T036GDB3K'

test('a source-bound store-full problem explains capacity without guessing persistence', () => {
  const message = describeError(new TheoremError({ statusCode: 500, body: {
    type: '/problems/chat_store_error',
    code: 'chat_store_error', title: 'The chat graph could not satisfy the request',
    detail: journalFullDetail, correlationId: storageReference,
  } }))
  expect(message).toBe(`The server ran out of storage while processing this request. Retry after server storage capacity is restored. Code: chat_store_error / chunk_store_journal_io. Reference: ${storageReference}`)
  expect(message).not.toMatch(/message was (?:not )?saved|message was not sent/)
})

test.each([
  ['chat_store_error', 'chunk_store_journal_io: append journal record: Permission denied (os error 13)'],
  ['chat_store_error', 'chunk_store_journal_poisoned: No space left on device (os error 28)'],
  ['other_failure', journalFullDetail],
])('unrelated storage conditions retain their actual detail: %s %s', (code, detail) => {
  expect(describeError(new TheoremError({ statusCode: 500, body: { code, detail, correlationId: storageReference } }))).toBe(`${detail} Reference: ${storageReference}`)
})

test('a store problem without a detail does not invent capacity exhaustion', () => {
  expect(describeError(new TheoremError({ statusCode: 500, body: {
    code: 'chat_store_error', title: 'Unspecified store failure', correlationId: storageReference,
  } }))).toBe(`Unspecified store failure Reference: ${storageReference}`)
})


test('tenant memory admission failure explains the data budget and retains its reference', () => {
  const message = describeError(new TheoremError({ statusCode: 500, body: {
    code: 'chat_store_error', title: 'The chat graph could not satisfy the request',
    detail: 'tenant_memory_quota_exceeded: tenant memory quota exceeded: projected 805853256 > quota 805306368',
    correlationId: 'chatreq-capacity',
  } }))
  expect(message).toBe('The chat store reached its configured memory budget. The server operator must restore capacity before this request can succeed. Reference: chatreq-capacity')
  expect(message).not.toMatch(/model|upstream|disk|message was (?:not )?saved/)
})

test('Files failures name their own service and payload', () => {
  expect(describeError(new TheoremError({ statusCode: 503 }), 'Files')).toBe(
    'The Files service is unavailable. Try again shortly.',
  )
  expect(describeError(new TheoremError({ statusCode: 413 }), 'Files')).toBe(
    'The file is too large.',
  )
})

test.each(['chat_store_unavailable', 'store_unavailable'] as const)(
  '%s with store_not_ready explains startup recovery and keeps the reference',
  (code) => {
    const message = describeError(
      new TheoremError({
        statusCode: 503,
        body: {
          code,
          title: 'The chat store is unavailable',
          detail: 'store_not_ready',
          correlationId: 'chatreq-starting',
        },
      }),
    )
    expect(message).toBe(
      'Theorem is starting up after a restart. Try again in a moment. Reference: chatreq-starting',
    )
  },
)

test('mutate preserves an explicit idempotencyKey across initial attempt and 403 CSRF refresh', async () => {
  const page = (
    window as unknown as { happyDOM?: { setURL: (url: string) => void } }
  ).happyDOM
  const previousUrl = window.location.href
  page?.setURL('http://localhost:3000/')
  let csrfRound = 0
  const fetchSpy = spyOn(window, 'fetch').mockImplementation((async (
    input,
    init,
  ) => {
    const url = new URL(new Request(input, init).url)
    if (url.pathname.endsWith('/bootstrap')) {
      csrfRound += 1
      return Response.json({
        csrfToken: `csrf-${csrfRound}`,
        tenantId: 'tenant-a',
      })
    }
    return new Response('unexpected', { status: 404 })
  }) as typeof fetch)
  try {
    await bootstrap(true)
    const seen: MutationHeaders[] = []
    const result = await mutate(
      async (headers) => {
        seen.push(headers)
        if (seen.length === 1) {
          throw new TheoremError({ statusCode: 403, message: 'CSRF expired' })
        }
        return headers['Idempotency-Key']
      },
      { idempotencyKey: '  op-fixed-key-1  ' },
    )
    expect(result).toBe('op-fixed-key-1')
    expect(seen).toEqual([
      { 'X-CSRF-Token': 'csrf-1', 'Idempotency-Key': 'op-fixed-key-1' },
      { 'X-CSRF-Token': 'csrf-2', 'Idempotency-Key': 'op-fixed-key-1' },
    ])
    await expect(
      mutate(async () => 'never', { idempotencyKey: '   ' }),
    ).rejects.toThrow('idempotency key must not be empty')
  } finally {
    fetchSpy.mockRestore()
    if (previousUrl) page?.setURL(previousUrl)
  }
})
