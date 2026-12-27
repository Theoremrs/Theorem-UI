import { expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import {
  bootstrap,
  describeError,
  describeRunFailure,
  isStorageLimit,
  mutate,
  SessionOwnerChangedError,
  StaleRequestError,
} from './client'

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
const journalFullDetail =
  'chunk_store_journal_io: append journal record: No space left on device (os error 28)'
const storageReference = 'chatreq_01M6QFM64PDHBTYJ7T036GDB3K'

test('a source-bound store-full problem explains capacity without guessing persistence', () => {
  const message = describeError(
    new TheoremError({
      statusCode: 500,
      body: {
        type: '/problems/chat_store_error',
        code: 'chat_store_error',
        title: 'The chat graph could not satisfy the request',
        detail: journalFullDetail,
        correlationId: storageReference,
      },
    }),
  )
  expect(message).toBe(
    `The server ran out of storage while processing this request. Retry after server storage capacity is restored. Code: chat_store_error / chunk_store_journal_io. Reference: ${storageReference}`,
  )
  expect(message).not.toMatch(/message was (?:not )?saved|message was not sent/)
})

test.each([
  [
    'chat_store_error',
    'chunk_store_journal_io: append journal record: Permission denied (os error 13)',
  ],
  [
    'chat_store_error',
    'chunk_store_journal_poisoned: No space left on device (os error 28)',
  ],
  ['other_failure', journalFullDetail],
])(
  'unrelated storage conditions retain their actual detail: %s %s',
  (code, detail) => {
    expect(
      describeError(
        new TheoremError({
          statusCode: 500,
          body: { code, detail, correlationId: storageReference },
        }),
      ),
    ).toBe(`${detail} Reference: ${storageReference}`)
  },
)

test('a store problem without a detail does not invent capacity exhaustion', () => {
  expect(
    describeError(
      new TheoremError({
        statusCode: 500,
        body: {
          code: 'chat_store_error',
          title: 'Unspecified store failure',
          correlationId: storageReference,
        },
      }),
    ),
  ).toBe(`Unspecified store failure Reference: ${storageReference}`)
})

test('tenant memory admission failure explains the data budget and retains its reference', () => {
  const message = describeError(
    new TheoremError({
      statusCode: 500,
      body: {
        code: 'chat_store_error',
        title: 'The chat graph could not satisfy the request',
        detail:
          'tenant_memory_quota_exceeded: tenant memory quota exceeded: projected 805853256 > quota 805306368',
        correlationId: 'chatreq-capacity',
      },
    }),
  )
  expect(message).toBe(
    'The chat store reached its configured memory budget. The server operator must restore capacity before this request can succeed. Reference: chatreq-capacity',
  )
  expect(message).not.toMatch(/model|upstream|disk|message was (?:not )?saved/)
})

test.each([429, 500])(
  'a note removal refused for want of room says storage is full (%i)',
  (statusCode) => {
    const error = new TheoremError({
      statusCode,
      body: {
        code: 'projection_mismatch',
        detail: 'tenant memory quota exceeded: projected 10 > quota 9',
        correlationId: 'doc-full',
      },
    })
    expect(describeError(error, 'document')).toBe(
      "Theorem has reached its storage limit, so it refused this. Deleting notes may not help. Ask whoever runs your Theorem server to raise the limit, then try again. If you run it yourself, the limit is the memory allowed to each account: raise RUSTY_RED_TENANT_MEMORY_QUOTA_BYTES, or the account's own limit in the tenant config if it has one, which wins. Then restart the server. Reference: doc-full",
    )
    expect(isStorageLimit(error)).toBe(true)
  },
)

test('a read refused for want of room to load it is the same refusal', () => {
  const error = new TheoremError({
    statusCode: 500,
    body: {
      code: 'projection_mismatch',
      detail: 'cannot rehydrate doc:1: resident 10 >= quota 9',
    },
  })
  expect(isStorageLimit(error)).toBe(true)
  expect(describeError(error, 'document')).toContain(
    'RUSTY_RED_TENANT_MEMORY_QUOTA_BYTES',
  )
})

test.each([429, 500])(
  'a note removal refused for another reason keeps its own wording (%i)',
  (statusCode) => {
    const detail = 'the document store is busy'
    const error = new TheoremError({
      statusCode,
      body: {
        code: 'projection_mismatch',
        detail,
        correlationId: 'doc-busy',
      },
    })
    expect(describeError(error, 'document')).toBe(
      `${detail} Reference: doc-busy`,
    )
    expect(isStorageLimit(error)).toBe(false)
  },
)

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

test('mutate accepts a tenant+principal guard when bootstrap carries personKey and refuses another principal', async () => {
  const originalFetch = window.fetch
  const originalGlobalFetch = globalThis.fetch
  const browser = window as unknown as {
    happyDOM: { setURL: (url: string) => void }
  }
  const originalUrl = window.location.href
  browser.happyDOM.setURL('https://client.test/')
  window.dispatchEvent(new Event('pagehide'))

  const ALICE_KEY = `sha256:${'a'.repeat(64)}`
  let session = {
    tenantId: 'tenant-1',
    principalId: 'alice-1',
    personKey: ALICE_KEY,
    csrfToken: 'csrf-1',
  }
  const fetcher = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(
        typeof input === 'string'
          ? new URL(input, window.location.href)
          : input,
        init,
      )
      if (new URL(req.url).pathname === '/api/chat/v1/bootstrap') {
        return Response.json(session)
      }
      return Response.json({ ok: true })
    },
    { preconnect: originalFetch.preconnect },
  )
  window.fetch = globalThis.fetch = fetcher
  try {
    let sent: Array<string> = []
    const ok = await mutate(
      async (headers) => {
        sent.push(headers['X-CSRF-Token'])
        return 'saved'
      },
      {
        owner: { tenantId: 'tenant-1', principalId: 'alice-1' },
        isCurrent: () => true,
      },
    )
    expect(ok).toBe('saved')
    expect(sent).toEqual(['csrf-1'])

    // A different principal must still be refused even when personKey matches.
    session = {
      ...session,
      principalId: 'alice-2',
      csrfToken: 'csrf-2',
    }
    await bootstrap(true)
    sent = []
    await expect(
      mutate(
        async (headers) => {
          sent.push(headers['X-CSRF-Token'])
          return 'should-not-send'
        },
        {
          owner: { tenantId: 'tenant-1', principalId: 'alice-1' },
          isCurrent: () => true,
        },
      ),
    ).rejects.toBeInstanceOf(SessionOwnerChangedError)
    expect(sent).toEqual([])
  } finally {
    window.fetch = originalFetch
    globalThis.fetch = originalGlobalFetch
    browser.happyDOM.setURL(originalUrl)
    window.dispatchEvent(new Event('pagehide'))
  }
})

test('mutate retries 403 for a guarded same-person refresh even after an intervening bootstrap, and keeps staleMessage distinct', async () => {
  const originalFetch = window.fetch
  const originalGlobalFetch = globalThis.fetch
  const browser = window as unknown as {
    happyDOM: { setURL: (url: string) => void }
  }
  const originalUrl = window.location.href
  browser.happyDOM.setURL('https://client.test/')
  window.dispatchEvent(new Event('pagehide'))

  const ALICE_KEY = `sha256:${'b'.repeat(64)}`
  let session = {
    tenantId: 'tenant-1',
    principalId: 'alice-1',
    personKey: ALICE_KEY,
    csrfToken: 'csrf-1',
  }
  const fetcher = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(
        typeof input === 'string'
          ? new URL(input, window.location.href)
          : input,
        init,
      )
      if (new URL(req.url).pathname === '/api/chat/v1/bootstrap') {
        return Response.json(session)
      }
      return Response.json({ ok: true })
    },
    { preconnect: originalFetch.preconnect },
  )
  window.fetch = globalThis.fetch = fetcher
  try {
    const tokens: Array<string> = []
    let attempts = 0
    const result = await mutate(
      async (headers) => {
        attempts += 1
        tokens.push(headers['X-CSRF-Token'])
        if (attempts === 1) {
          // Intervening refresh rotates credential for the same personKey.
          session = {
            ...session,
            principalId: 'alice-2',
            csrfToken: 'csrf-2',
          }
          await bootstrap(true)
          throw new TheoremError({ statusCode: 403, body: { code: 'csrf' } })
        }
        return 'retried-ok'
      },
      {
        owner: {
          tenantId: 'tenant-1',
          principalId: 'alice-1',
          personKey: ALICE_KEY,
        },
        isCurrent: () => true,
        accountChangedMessage: 'The signed-in account changed.',
        staleMessage: 'Your sign-in refreshed.',
      },
    )
    expect(result).toBe('retried-ok')
    expect(tokens).toEqual(['csrf-1', 'csrf-2'])

    // When only the bootstrap was superseded (isCurrent returns false), staleMessage is used—not accountChangedMessage.
    await expect(
      mutate(async () => 'never', {
        owner: {
          tenantId: 'tenant-1',
          principalId: 'alice-2',
          personKey: ALICE_KEY,
        },
        isCurrent: () => false,
        accountChangedMessage: 'The signed-in account changed.',
        staleMessage: 'Your sign-in refreshed.',
      }),
    ).rejects.toThrow(new StaleRequestError('Your sign-in refreshed.'))
  } finally {
    window.fetch = originalFetch
    globalThis.fetch = originalGlobalFetch
    browser.happyDOM.setURL(originalUrl)
    window.dispatchEvent(new Event('pagehide'))
  }
})
