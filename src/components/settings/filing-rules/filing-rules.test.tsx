// SOURCING: bun:test over the Filing rules screen and the inspector's rule link,
// rendered with React into happy-dom. No Theorem is running: fetch is stubbed
// with a small in-memory rule store that answers as the documented routes do.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { act } from 'react'
import type { ReactNode } from 'react'
import type { FilingRule } from '@/components/index/contract'
import { Filing } from '@/components/index/inspector'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../../test/blocks/render'
import { FilingRules } from './filing-rules'

const rule = (patch: Partial<FilingRule> & { id: string }): FilingRule => ({
  version: 1,
  state: 'active',
  predicates: [{ kind: 'source', source: 'mail' }],
  destination: 'c-receipts',
  destinationName: 'Receipts',
  urgent: false,
  provenance: 'user',
  proposedBy: null,
  reason: null,
  consentedAtMs: null,
  filedCount: 0,
  lastFiledAtMs: null,
  ...patch,
})

const problem = (status: number, code: string, detail: string) =>
  Response.json(
    { type: `/problems/${code}`, title: code, status, code, detail },
    { status },
  )

type Request = {
  method: string
  path: string
  query: string
  body?: Record<string, unknown>
  headers: Headers
}

let rules: FilingRule[]
let unreadable: string[]
let documents: unknown[]
let sent: Request[]
/** Answers one request instead of the store, when it returns something. */
let intercept: (request: Request) => Response | Promise<Response> | undefined

const clients: QueryClient[] = []
let restore: () => void
const originalUrl = window.location.href

beforeEach(() => {
  window.location.href = 'https://theorem.test/settings/filing-rules'
  rules = []
  unreadable = []
  documents = []
  sent = []
  intercept = () => undefined
  const spy = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = new URL(
      input instanceof globalThis.Request ? input.url : String(input),
    )
    if (url.pathname.endsWith('/bootstrap'))
      return Response.json({
        csrfToken: 'test-csrf',
        tenantId: 't',
        principalId: 'p',
      })
    if (url.pathname.endsWith('/collections'))
      return Response.json({
        collections: [
          {
            collectionId: 'c-receipts',
            name: 'Receipts',
            kind: 'manual',
            documentIds: [],
          },
          {
            collectionId: 'c-travel',
            name: 'Travel',
            kind: 'manual',
            documentIds: [],
          },
        ],
      })
    if (url.pathname.endsWith('/filings'))
      return Response.json({
        receipts: [
          {
            receiptId: 'r1',
            documentId: 'd1',
            destinationCollectionId: 'c-receipts',
            tier: 'precedent',
            attribution: { kind: 'rule', ruleId: 'on' },
            confidence: 1,
            actor: { kind: 'engine' },
            lowConfidence: false,
            generation: 1,
          },
        ],
      })
    if (url.pathname.endsWith('/corrections')) {
      const request: Request = {
        method: init?.method ?? 'GET',
        path: url.pathname.replace('/api/documents/v2', ''),
        query: url.search,
        body: JSON.parse(String(init?.body)),
        headers: new Headers(init?.headers),
      }
      sent.push(request)
      return (
        (await intercept(request)) ??
        Response.json({
          correctionId: 'k',
          fromCollectionId: 'c-receipts',
          toCollectionId: request.body!.destinationCollectionId,
        })
      )
    }
    if (!url.pathname.includes('/rules')) return Response.json({})
    const request: Request = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace('/api/documents/v2', ''),
      query: url.search,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: new Headers(init?.headers),
    }
    if (request.method !== 'GET') sent.push(request)
    const instead = await intercept(request)
    if (instead) return instead
    const [, , id, verb] = request.path.split('/')
    if (request.method === 'GET')
      return verb === 'documents'
        ? Response.json(documents)
        : Response.json({ rules, unreadable })
    const at = rules.findIndex((old) => old.id === id)
    if (request.method === 'DELETE') {
      rules.splice(at, 1)
      return new Response(null, { status: 204 })
    }
    const { expectedVersion: _, ...edit } = request.body!
    rules[at] = {
      ...rules[at]!,
      ...(edit as Partial<FilingRule>),
      ...(verb === 'turn-on' && { state: 'active' as const }),
      ...(verb === 'pause' && { state: 'paused' as const }),
      version: rules[at]!.version + 1,
    }
    return Response.json(rules[at])
  }) as typeof fetch)
  restore = () => spy.mockRestore()
})

afterEach(async () => {
  await cleanup()
  clients.splice(0).forEach((client) => client.clear())
  document.body.innerHTML = ''
  restore()
  window.location.href = originalUrl
})

async function show(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0 } },
  })
  clients.push(client)
  const router = createRouter({
    routeTree: createRootRoute({ component: () => ui }),
    history: createMemoryHistory(),
  })
  const { container } = await render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return container
}

async function screen(linked?: string) {
  const container = await show(<FilingRules linked={linked} />)
  await waitFor(
    () =>
      !container.querySelector('.sr-only')?.textContent.startsWith('Reading'),
  )
  return container
}

const text = (container: ParentNode) => (container as HTMLElement).textContent
const alerts = (container: ParentNode) =>
  [...container.querySelectorAll('[role="alert"]')]
    .map((a) => a.textContent)
    .join(' ')
const status = (container: ParentNode) =>
  container.querySelector('#filing-rules-status')?.textContent
const labelled = (label: string) =>
  [...document.body.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === label,
  )!
const card = (container: ParentNode, id: string) =>
  container.querySelector(`[aria-labelledby="filing-rule-${id}"]`)!
const press = async (element: Element) => {
  await click(element)
}

/** Types into a field as React hears it. */
async function type(
  field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      'value',
    )!.set!
    setter.call(field, value)
    field.dispatchEvent(
      new Event(field.tagName === 'SELECT' ? 'change' : 'input', {
        bubbles: true,
      }),
    )
  })
}

const fieldLabelled = (container: ParentNode, label: string) =>
  [...container.querySelectorAll('label')]
    // A textarea's typed text is part of its label's textContent.
    .find((l) => l.textContent.trim().startsWith(label))!
    .querySelector('input, textarea') as HTMLInputElement

describe('reading', () => {
  test('proposals wait first, then rules that are on, then paused, in plain words', async () => {
    rules = [
      rule({ id: 'off', state: 'paused', destinationName: null }),
      rule({
        id: 'on',
        filedCount: 3,
        lastFiledAtMs: Date.UTC(2026, 0, 15, 12),
        urgent: true,
      }),
      rule({
        id: 'new',
        state: 'pending-consent',
        proposedBy: { kind: 'agent', id: 'codex' },
        reason: 'these all go to Receipts',
        predicates: [
          {
            kind: 'sender_entity',
            entity: 'g1',
            addresses: ['ada@example.com'],
          },
          { kind: 'source', source: 'watched-file' },
          { kind: 'path_prefix', path_prefix: '/scans' },
          { kind: 'mime_class', mime_class: 'application/pdf' },
          { kind: 'subject_contains', subject_contains: 'invoice' },
          { kind: 'mailbox_id', mailbox_id: 'inbox' },
        ],
      }),
    ]
    const container = await screen()
    await waitFor(() => card(container, 'new'))
    expect([...container.querySelectorAll('h2')].map(text)).toEqual([
      'Waiting for you',
      'On',
      'Paused',
    ])
    const proposal = text(card(container, 'new'))
    for (const words of [
      'File into Receipts',
      'When all of these are true',
      'The sender is ada@example.com',
      'It is a file in a watched folder',
      'Its path starts with “/scans”',
      'Its file type is “application/pdf”',
      'Its subject contains “invoice”',
      'It is in the mailbox “inbox”',
      'Proposed by the agent codex. Why: these all go to Receipts',
      'No filed documents to show',
    ])
      expect(proposal).toContain(words)
    expect(text(card(container, 'on'))).toContain(
      'Filed 3 documents, the last on Jan 15, 2026',
    )
    expect(text(card(container, 'on'))).toContain('Urgent')
    expect(text(card(container, 'on'))).toContain('Written by you')
    expect(text(card(container, 'off'))).toContain('Folder no longer exists')
    expect(buttonNamed(card(container, 'off'), 'Turn on')!.disabled).toBe(true)
    expect(buttonNamed(card(container, 'new'), 'Turn down')).toBeDefined()
    expect(buttonNamed(card(container, 'on'), 'Pause')).toBeDefined()
  })

  test.each([
    ['404', () => new Response(null, { status: 404 })],
    ['405', () => new Response(null, { status: 405 })],
  ])(
    'a server without the routes (%s) is said to be so, with no error',
    async (_, answer) => {
      intercept = answer
      const container = await screen()
      await waitFor(() =>
        text(container).includes('not available on this server yet'),
      )
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(container.querySelector('button')).toBeNull()
    },
  )

  test.each([401, 403])(
    'a %s asks the person to sign in again',
    async (code) => {
      intercept = () => problem(code, 'refused', 'no')
      const container = await screen()
      await waitFor(() =>
        text(container).includes('Sign in again to see your filing rules'),
      )
      expect(container.querySelector('a')!.getAttribute('href')).toBe(
        '/login?returnTo=%2Fsettings%2Ffiling-rules',
      )
    },
  )

  test('a sign-in that is not the person sees no rules', async () => {
    intercept = () => problem(404, 'rule_not_found', 'no such filing rule')
    const container = await screen()
    await waitFor(() =>
      text(container).includes('This sign-in cannot see filing rules'),
    )
  })

  test('a failed read is not an empty list, and can be tried again', async () => {
    let down = true
    intercept = () =>
      down ? problem(503, 'store_down', 'The store is busy.') : undefined
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await waitFor(() =>
      text(container).includes('did not read your filing rules'),
    )
    expect(text(container)).toContain('The store is busy.')
    expect(text(container)).not.toContain('No filing rules')
    down = false
    await press(buttonNamed(container, 'Try again')!)
    await waitFor(() => card(container, 'on'))
  })

  test('no rules, and rules that could not be read', async () => {
    const empty = await screen()
    await waitFor(() => text(empty).includes('No filing rules'))
    await cleanup()
    unreadable = ['filing rule x is withheld: it has no consent state']
    const container = await screen()
    await waitFor(() => text(container).includes('Could not be read'))
    expect(text(container)).toContain('withheld: it has no consent state')
  })

  test.each([
    ['no count', {}],
    ['a zero count', { filedCount: 0, lastFiledAtMs: null }],
    ['a null count', { filedCount: null }],
  ])(
    '%s does not claim the rule never filed, and offers no list',
    async (_, patch) => {
      const {
        filedCount: _count,
        lastFiledAtMs: _last,
        ...older
      } = rule({ id: 'on' })
      rules = [{ ...older, ...patch }]
      const container = await screen()
      await waitFor(() => card(container, 'on'))
      expect(text(card(container, 'on'))).toContain(
        'No filed documents to show.',
      )
      expect(
        labelled('Show filed documents: File into Receipts'),
      ).toBeUndefined()
    },
  )

  test('a list with no unreadable field reads the same as an empty one', async () => {
    intercept = (request) =>
      request.method === 'GET'
        ? Response.json({ rules: [rule({ id: 'on' })] })
        : undefined
    const container = await screen()
    await waitFor(() => card(container, 'on'))
    expect(text(container)).not.toContain('Could not be read')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  test('a changed suggestion is its own proposal, beside the rule it resembles', async () => {
    rules = [
      rule({ id: 'on' }),
      rule({
        id: 'again',
        state: 'pending-consent',
        predicates: [{ kind: 'source', source: 'save' }],
      }),
    ]
    const container = await screen()
    await press(
      await waitFor(() => buttonNamed(card(container, 'again'), 'Turn on')),
    )
    await waitFor(() => status(container)?.startsWith('Turned on.'))
    expect(sent.map((request) => request.path)).toEqual([
      '/rules/again/turn-on',
    ])
    expect(text(card(container, 'on'))).toContain('It came in by mail')
    expect(text(card(container, 'again'))).toContain('You saved it')
  })

  test('a linked rule takes focus; a rule that is gone is said to be', async () => {
    rules = [rule({ id: 'on' })]
    await screen('on')
    await waitFor(() => document.activeElement?.id === 'filing-rule-on')
    await cleanup()
    const container = await screen('deleted')
    await waitFor(() => text(container).includes('no longer here'))
  })
})

describe('filed documents', () => {
  const row = (patch: Record<string, unknown> = {}) => ({
    documentId: 'd1',
    receiptId: 'a',
    currentReceiptId: 'now',
    destination: 'c-receipts',
    filedAtMs: null,
    status: 'available',
    title: 'March invoice',
    folder: { id: 'c-receipts', name: 'Receipts' },
    ...patch,
  })
  const open = async () => {
    rules = [rule({ id: 'on', filedCount: 2 })]
    const container = await screen()
    await press(
      await waitFor(() => labelled('Show filed documents: File into Receipts')),
    )
    await waitFor(() => rows(container).length)
    return container
  }
  // The conditions are list items too; a filed document's row holds a live line.
  const rows = (container: ParentNode) =>
    [...container.querySelectorAll('li')].filter((li) =>
      li.querySelector('[role="status"], [role="alert"]'),
    )
  const chooseFolder = async (name: string, title = 'March invoice') => {
    await press(
      await waitFor(
        () =>
          !labelled(`Move to… ${title}`).disabled &&
          labelled(`Move to… ${title}`),
      ),
    )
    const item = await waitFor(() =>
      [...document.body.querySelectorAll('[role="menuitem"]')].find(
        (i) => i.textContent === name,
      ),
    )
    await press(item)
  }

  test('each row shows its title, folder and way to move, or that it is gone', async () => {
    documents = [
      row(),
      row({
        documentId: 'd2',
        receiptId: 'b',
        status: 'no-longer-exists',
        title: null,
        folder: null,
        currentReceiptId: null,
      }),
      row({
        documentId: 'd3',
        receiptId: 'c',
        title: null,
        folder: { id: 'x', name: null },
      }),
    ]
    const container = await open()
    const [first, second, third] = rows(container)
    expect(text(first!)).toContain('March invoice')
    expect(text(first!)).toContain('In Receipts')
    expect(first!.querySelector('a')!.getAttribute('href')).toBe(
      '/index?item=d1',
    )
    expect(text(second!)).toContain('A document that no longer exists')
    expect(second!.querySelector('a, button')).toBeNull()
    expect(third!.querySelector('a')!.textContent).toBe('d3')
    expect(text(third!)).toContain('In a folder that no longer exists')
    expect(
      labelled('Hide filed documents: File into Receipts').getAttribute(
        'aria-expanded',
      ),
    ).toBe('true')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  test('a row without the newer fields has a link and nothing to move', async () => {
    documents = [{ documentId: 'd9', receiptId: 'a' }]
    const container = await open()
    const [only] = rows(container)
    expect(only!.querySelector('a')!.textContent).toBe('d9')
    expect(only!.querySelector('button')).toBeNull()
    // No date is made up for what the server did not date.
    expect(only!.querySelector('a')!.parentElement!.textContent).toBe('d9')
  })

  test('moving corrects the current receipt, shows busy and then where it went', async () => {
    documents = [row()]
    let answer!: () => void
    const held = new Promise<void>((resolve) => (answer = resolve))
    intercept = (request) =>
      request.method === 'POST'
        ? held.then(() => undefined as never)
        : undefined
    const container = await open()
    await chooseFolder('Travel')
    await waitFor(() => text(container).includes('Moving…'))
    expect(labelled('Move to… March invoice').disabled).toBe(true)
    expect(text(container)).not.toContain('Moved to')
    documents = [
      row({
        folder: { id: 'c-travel', name: 'Travel' },
        currentReceiptId: 'next',
      }),
    ]
    await act(async () => answer())
    await waitFor(
      () =>
        text(container).includes('Moved to Travel.') &&
        text(container).includes('In Travel'),
    )
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/filings/now/corrections',
      body: { receiptId: 'now', destinationCollectionId: 'c-travel' },
    })
  })

  test.each([
    [403, 'refused', 'Sign in again, then try again.'],
    [409, 'stale', 'filed again meanwhile'],
    [404, 'missing', 'that filing is no longer there'],
    [422, 'invalid', 'Nothing was moved. the folder is gone'],
    [503, 'down', 'did not confirm the move.'],
  ])(
    'a %s move is shown, and does not look moved',
    async (code, name, words) => {
      documents = [row()]
      intercept = (request) =>
        request.method === 'POST'
          ? problem(code, name, 'the folder is gone')
          : undefined
      const container = await open()
      await chooseFolder('Travel')
      await waitFor(() => alerts(container).includes(words))
      expect(text(container)).not.toContain('Moved to')
      expect(text(container)).toContain('In Receipts')
      expect(!!container.querySelector('li [role="alert"] a')).toBe(
        code === 403,
      )
    },
  )

  test('a count with no date, and a counted rule whose list is empty', async () => {
    rules = [rule({ id: 'on', filedCount: 1, lastFiledAtMs: undefined })]
    const container = await screen()
    await waitFor(() => card(container, 'on'))
    expect(text(card(container, 'on'))).toContain('Filed 1 document.')
    await press(labelled('Show filed documents: File into Receipts'))
    await waitFor(() => text(container).includes('No filed documents to show.'))
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  test('documents of a rule that is gone are not an error', async () => {
    rules = [rule({ id: 'on', filedCount: 2 })]
    intercept = () => undefined
    const container = await screen()
    await waitFor(() => card(container, 'on'))
    intercept = (request) =>
      request.path.endsWith('/documents')
        ? problem(404, 'rule_not_found', 'no such filing rule')
        : undefined
    await press(labelled('Show filed documents: File into Receipts'))
    await waitFor(() =>
      text(container).includes('This rule is no longer there.'),
    )
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})

describe('changing', () => {
  test('turning on shows it is busy, then moves the rule and says so', async () => {
    rules = [rule({ id: 'new', state: 'pending-consent', version: 4 })]
    let answer!: () => void
    const held = new Promise<void>((resolve) => (answer = resolve))
    intercept = (request) =>
      request.method === 'POST'
        ? held.then(() => undefined as never)
        : undefined
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Turn on')))
    await waitFor(() => status(container) === 'Turning on…')
    expect(buttonNamed(container, 'Turn on')!.disabled).toBe(true)
    expect(buttonNamed(container, 'Edit')!.disabled).toBe(true)
    // Nothing moved on the person's word alone.
    expect([...container.querySelectorAll('h2')].map(text)).toEqual([
      'Waiting for you',
    ])
    await act(async () => answer())
    await waitFor(() => status(container) === 'Turned on. File into Receipts.')
    expect([...container.querySelectorAll('h2')].map(text)).toEqual(['On'])
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/rules/new/turn-on',
      body: { expectedVersion: 4 },
    })
    expect(sent[0]!.headers.get('x-csrf-token')).toBe('test-csrf')
    expect(sent[0]!.headers.get('idempotency-key')).toBeTruthy()
    await waitFor(() => document.activeElement?.id === 'filing-rule-new')
  })

  test('pausing a rule that is on', async () => {
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() => status(container) === 'Paused. File into Receipts.')
    expect(buttonNamed(container, 'Turn on')).toBeDefined()
  })

  test.each([
    ['active', 'Delete', 'Delete rule'],
    ['pending-consent', 'Turn down', 'Turn down'],
  ] as const)(
    '%s: %s asks first, then removes',
    async (state, label, confirm) => {
      rules = [rule({ id: 'x', state, version: 7 })]
      const container = await screen()
      const trigger = await waitFor(() =>
        labelled(`${label}: File into Receipts`),
      )
      await press(trigger)
      await waitFor(() => document.body.querySelector('[role="alertdialog"]'))
      await press(
        buttonNamed(
          document.body.querySelector('[role="alertdialog"]')!,
          'Cancel',
        )!,
      )
      expect(sent).toEqual([])
      await press(trigger)
      const dialog = await waitFor(() =>
        document.body.querySelector('[role="alertdialog"]'),
      )
      await press(buttonNamed(dialog, confirm)!)
      await waitFor(() => status(container) === 'Removed. File into Receipts.')
      expect(container.querySelector('article')).toBeNull()
      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatchObject({
        method: 'DELETE',
        path: '/rules/x',
        query: '?expectedVersion=7',
      })
    },
  )

  test.each([
    [403, 'rule_person_required', 'x', 'Sign in again, then try again.'],
    [
      422,
      'rule_destination_unavailable',
      'the rule files into a folder that does not exist',
      'the rule files into a folder that does not exist',
    ],
    [
      422,
      'rule_invalid',
      'a filing rule needs between one and eight conditions',
      'between one and eight conditions',
    ],
    [
      409,
      'rule_not_active',
      'only a rule that is on can be paused',
      'only a rule that is on can be paused',
    ],
    [
      409,
      'rule_unreadable',
      'filing rule on is withheld',
      'filing rule on is withheld',
    ],
    [
      503,
      'store_down',
      'The store is busy.',
      'did not confirm the change. The store is busy.',
    ],
  ])(
    'a %s %s is shown, and nothing looks saved',
    async (code, name, detail, words) => {
      rules = [rule({ id: 'on' })]
      intercept = (request) =>
        request.method === 'POST' ? problem(code, name, detail) : undefined
      const container = await screen()
      await press(await waitFor(() => buttonNamed(container, 'Pause')))
      await waitFor(() => alerts(container).includes(words))
      expect(status(container)).toBe('')
      expect(text(container)).not.toContain('Paused.')
      expect(buttonNamed(container, 'Pause')!.disabled).toBe(false)
      expect([...container.querySelectorAll('h2')].map(text)).toEqual(['On'])
      expect(!!container.querySelector('[role="alert"] a')).toBe(code === 403)
      await waitFor(
        () => document.activeElement?.id === 'filing-rule-on-failure',
      )
    },
  )

  test('a lost reply is not shown as saved', async () => {
    rules = [rule({ id: 'on' })]
    intercept = (request) => {
      if (request.method === 'POST') throw new TypeError('Failed to fetch')
      return undefined
    }
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() =>
      alerts(container).includes(
        'did not confirm the change. Check your connection.',
      ),
    )
    expect(text(container)).not.toContain('Paused.')
  })

  test('a 409 reads the rule again and says so', async () => {
    rules = [rule({ id: 'on' })]
    intercept = (request) => {
      if (request.method !== 'POST') return undefined
      rules = [rule({ id: 'on', version: 2, state: 'paused', urgent: true })]
      return problem(
        409,
        'rule_version_conflict',
        'the rule changed since it was read',
      )
    }
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() => alerts(container).includes('changed somewhere else'))
    expect([...container.querySelectorAll('h2')].map(text)).toEqual(['Paused'])
    expect(text(container)).toContain('Urgent')
  })

  test('a rule that is gone leaves the page with a reason', async () => {
    rules = [rule({ id: 'on' })]
    intercept = (request) => {
      if (request.method !== 'POST') return undefined
      rules = []
      return problem(404, 'rule_not_found', 'no such filing rule')
    }
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() =>
      alerts(container).includes('that rule is no longer there'),
    )
    expect(container.querySelector('article')).toBeNull()
  })
})

describe('editing', () => {
  const open = async () => {
    const container = await screen()
    await press(await waitFor(() => labelled('Edit: File into Receipts')))
    await waitFor(() => container.querySelector('form'))
    await waitFor(() => container.querySelector('option[value="c-travel"]'))
    return container
  }
  const folder = (container: ParentNode) =>
    container.querySelector('select[aria-label="Folder"]') as HTMLSelectElement

  test('only what changed is sent', async () => {
    rules = [
      rule({
        id: 'on',
        predicates: [{ kind: 'subject_contains', subject_contains: 'invoice' }],
      }),
    ]
    const container = await open()
    expect(document.activeElement).toBe(folder(container))
    expect(buttonNamed(container, 'Save changes')!.disabled).toBe(true)
    await type(folder(container), 'c-travel')
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => status(container)?.startsWith('Changes saved.'))
    expect(sent[0]).toMatchObject({ method: 'PATCH', path: '/rules/on' })
    expect(sent[0]!.body).toEqual({
      expectedVersion: 1,
      destination: 'c-travel',
    })
  })

  test('conditions can be changed, added and removed, but none left blank', async () => {
    rules = [rule({ id: 'on' })]
    const container = await open()
    const add = container.querySelector(
      'select[aria-label="Add a condition"]',
    ) as HTMLSelectElement
    await type(add, 'subject_contains')
    expect(buttonNamed(container, 'Save changes')!.disabled).toBe(true)
    expect(text(container)).toContain('Fill in every condition')
    await type(
      fieldLabelled(container, 'Condition 2: its subject contains'),
      'invoice',
    )
    await press(labelled('Remove condition 1'))
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => status(container)?.startsWith('Changes saved.'))
    expect(sent[0]!.body).toEqual({
      expectedVersion: 1,
      predicates: [{ kind: 'subject_contains', subject_contains: 'invoice' }],
    })
  })

  test('a 409 keeps what was typed and saves it over the new version', async () => {
    rules = [rule({ id: 'on' })]
    let first = true
    intercept = (request) => {
      if (request.method !== 'PATCH' || !first) return undefined
      first = false
      // Someone else moved the rule to another folder meanwhile.
      rules = [
        rule({
          id: 'on',
          version: 2,
          destination: 'c-travel',
          destinationName: 'Travel',
        }),
      ]
      return problem(
        409,
        'rule_version_conflict',
        'the rule changed since it was read',
      )
    }
    const container = await open()
    await type(fieldLabelled(container, 'Why this rule exists'), 'tax season')
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => alerts(container).includes('changed somewhere else'))
    expect(fieldLabelled(container, 'Why this rule exists').value).toBe(
      'tax season',
    )
    // The field the person left alone shows what the server holds now.
    expect(folder(container).value).toBe('c-travel')
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => status(container)?.startsWith('Changes saved.'))
    expect(sent[1]!.body).toEqual({ expectedVersion: 2, reason: 'tax season' })
  })

  test('a refused edit keeps the form; cancel discards it', async () => {
    rules = [rule({ id: 'on' })]
    intercept = (request) =>
      request.method === 'PATCH'
        ? problem(
            422,
            'rule_destination_unavailable',
            'the rule files into a folder that does not exist',
          )
        : undefined
    const container = await open()
    await type(folder(container), 'c-travel')
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() =>
      alerts(container).includes('folder that does not exist'),
    )
    expect(folder(container).value).toBe('c-travel')
    await press(buttonNamed(container, 'Cancel')!)
    expect(container.querySelector('form')).toBeNull()
    expect(text(container)).toContain('File into Receipts')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})

describe('the inspector', () => {
  const filing = () => (
    <Filing
      documentId="d1"
      revision={{ position: 1, contentDigest: 'sha256:1' }}
      scope={{ kind: 'home' }}
    />
  )

  test('the line about a filing rule opens that rule', async () => {
    rules = [rule({ id: 'on' })]
    const container = await show(filing())
    const link = await waitFor(() => container.querySelector('a'))
    expect(link.textContent).toBe('the filing rule on')
    expect(link.getAttribute('href')).toBe('/settings/filing-rules?rule=on')
  })

  test.each([
    [
      'a server without filing rules',
      () => new Response(null, { status: 404 }),
    ],
    ['a rule that is gone', () => Response.json({ rules: [], unreadable: [] })],
  ])('%s has no link and no error', async (_, answer) => {
    let asked = false
    intercept = () => {
      asked = true
      return answer()
    }
    const container = await show(filing())
    await waitFor(
      () => asked && text(container).includes('By the filing rule on.'),
    )
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})
