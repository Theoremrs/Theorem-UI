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
import {
  AccountChanged,
  ownerOf,
  readFor,
} from '@/components/connections/personal-context-api'
import type { FilingRule } from '@/components/index/contract'
import * as api from '@/components/index/api'
import { RulesNotServed } from '@/components/index/api'
import { Filing } from '@/components/index/inspector'
import {
  useCollections,
  useFilingRuleDocuments,
  useFilingRules,
} from '@/components/index/queries'
import { day, filedText } from './words'
import { bootstrap } from '@/lib/theorem/client'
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
/** Who the session answers as, and whether this deployment has sign-in. */
let account: { principalId: string; personKey?: string }
let signIn: boolean
let bootstrapResponse: (() => Response) | undefined
let bootstrapReads: number
let folderReads: number
let folderList: [id: string, name: string][]
let foldersWait: Promise<void> | undefined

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
  account = { principalId: 'p' }
  signIn = true
  bootstrapResponse = undefined
  bootstrapReads = 0
  folderReads = 0
  folderList = [
    ['c-receipts', 'Receipts'],
    ['c-travel', 'Travel'],
  ]
  foldersWait = undefined
  const spy = spyOn(window, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const url = new URL(
      input instanceof globalThis.Request ? input.url : String(input),
    )
    if (url.pathname.endsWith('/bootstrap')) {
      bootstrapReads += 1
      return (
        bootstrapResponse?.() ??
        Response.json({
          csrfToken: 'test-csrf',
          tenantId: 't',
          ...account,
        })
      )
    }
    if (url.pathname.endsWith('/collections')) {
      folderReads += 1
      await foldersWait
      return Response.json({
        collections: folderList.map(([collectionId, name]) => ({
          collectionId,
          name,
          kind: 'manual',
          documentIds: [],
        })),
      })
    }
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
  client.setQueryData(['theorem', 'sign-in-configured'], signIn)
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
      'The sender is a saved contact (name not shown)',
      'It is a file in a watched folder',
      'Its path starts with “/scans”',
      'Its file type is “application/pdf”',
      'Its subject contains “invoice”',
      'It is in the mailbox “inbox”',
      'Proposed by the agent codex. Why: “these all go to Receipts”',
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
    const gate = new Promise<void>((resolve) => (answer = resolve))
    intercept = (request) =>
      request.method === 'POST'
        ? gate.then(() => undefined as never)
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
    const gate = new Promise<void>((resolve) => (answer = resolve))
    intercept = (request) =>
      request.method === 'POST'
        ? gate.then(() => undefined as never)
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
    expect(alerts(container)).toContain(
      'Its current values are shown beside your changes.',
    )
    // The server's values are set out, and saving waits for a choice.
    const now = container.querySelector('ul[aria-label="The rule now"]')!
    expect(text(now)).toContain('Folder: Travel')
    expect(buttonNamed(container, 'Save changes')!.disabled).toBe(true)
    await press(buttonNamed(container, 'Keep my changes')!)
    expect(container.querySelector('ul[aria-label="The rule now"]')).toBeNull()
    // The field the person left alone now follows the server.
    expect(folder(container).value).toBe('c-travel')
    await waitFor(() => document.activeElement?.textContent === 'Save changes')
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

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

/** An answer that is sent when the test says. */
function held() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => (release = resolve))
  return { promise, release: () => act(async () => release()) }
}

const PERSON_A = `sha256:${'a'.repeat(64)}`
const PERSON_B = `sha256:${'b'.repeat(64)}`

const editOn = async (container: ParentNode) => {
  await press(await waitFor(() => labelled('Edit: File into Receipts')))
  await waitFor(() => container.querySelector('form'))
}
const why = (container: ParentNode) =>
  fieldLabelled(container, 'Why this rule exists')
const writes = () => sent.filter((request) => request.method !== 'GET')

describe('a rule that moves on under a draft', () => {
  const movedOn = () => [
    rule({
      id: 'on',
      version: 2,
      destination: 'c-travel',
      destinationName: 'Travel',
      urgent: true,
    }),
  ]

  test('a background read shows the new values and holds the save', async () => {
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await editOn(container)
    await type(why(container), 'tax season')
    rules = movedOn()
    await act(() => clients[0]!.refetchQueries())
    await waitFor(() => text(container).includes('changed somewhere else'))
    const now = container.querySelector('ul[aria-label="The rule now"]')!
    expect(text(now)).toContain('Folder: Travel')
    expect(text(now)).toContain('Urgent: yes')
    expect(why(container).value).toBe('tax season')
    expect(buttonNamed(container, 'Save changes')!.disabled).toBe(true)
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(writes()).toEqual([])
    await press(buttonNamed(container, 'Discard my changes')!)
    expect(why(container).value).toBe('')
    expect(text(container)).not.toContain('changed somewhere else')
  })
})

describe('while a save is out', () => {
  test('the fields take no typing that would be thrown away', async () => {
    rules = [rule({ id: 'on' })]
    const answer = held()
    intercept = (request) =>
      request.method === 'PATCH'
        ? answer.promise.then(() => undefined as never)
        : undefined
    const container = await screen()
    await editOn(container)
    await type(why(container), 'tax season')
    expect(why(container).closest('fieldset[disabled]')).toBeNull()
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => status(container) === 'Saving…')
    for (const field of container.querySelectorAll('input, select, textarea'))
      expect(field.closest('fieldset[disabled]')).not.toBeNull()
    await answer.release()
    await waitFor(() => status(container)?.startsWith('Changes saved.'))
  })

  test('a read begun before a change cannot undo it on the screen', async () => {
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await waitFor(() => card(container, 'on'))
    const before = structuredClone(rules)
    const late = held()
    let holding = true
    intercept = (request) => {
      if (request.method !== 'GET' || !holding) return undefined
      holding = false
      return late.promise.then(() => Response.json({ rules: before }))
    }
    await act(async () => void clients[0]!.refetchQueries())
    await press(buttonNamed(container, 'Pause')!)
    await waitFor(() => status(container)?.startsWith('Paused.'))
    await late.release()
    await settle()
    expect([...container.querySelectorAll('h2')].map(text)).toEqual(['Paused'])
  })
})

describe('when the account changes', () => {
  test('a refused change is not sent again as someone else', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    intercept = (request) => {
      if (request.method !== 'POST') return undefined
      account = { principalId: 'q', personKey: PERSON_B }
      rules = [rule({ id: 'theirs', destinationName: 'Travel' })]
      return problem(403, 'refused', 'no')
    }
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() => text(container).includes('Your sign-in changed.'))
    await waitFor(() => card(container, 'theirs'))
    await settle()
    expect(writes()).toHaveLength(1)
    expect(container.querySelector('#filing-rule-on')).toBeNull()
  })

  test('the same person with a renewed credential is asked to try again', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    intercept = (request) => {
      if (request.method !== 'POST') return undefined
      account = { principalId: 'p2', personKey: PERSON_A }
      return problem(403, 'refused', 'no')
    }
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() =>
      alerts(container).includes(
        'Nothing was changed. Your sign-in was renewed. Try again.',
      ),
    )
    expect(writes()).toHaveLength(1)
  })

  test('coming back as someone else clears the list and what was typed', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await editOn(container)
    await type(why(container), 'mine')
    account = { principalId: 'q', personKey: PERSON_B }
    rules = [rule({ id: 'on', reason: 'theirs' })]
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => text(container).includes('Your sign-in changed.'))
    await waitFor(() => text(container).includes('“theirs”'))
    expect(container.querySelector('form')).toBeNull()
    expect(text(container)).not.toContain('mine')
  })

  test('a move is not sent again as someone else', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on', filedCount: 1 })]
    documents = [
      {
        documentId: 'd1',
        receiptId: 'a',
        currentReceiptId: 'now',
        title: 'March invoice',
        folder: { id: 'c-receipts', name: 'Receipts' },
      },
    ]
    intercept = (request) => {
      if (request.method !== 'POST') return undefined
      account = { principalId: 'q', personKey: PERSON_B }
      return problem(403, 'refused', 'no')
    }
    const container = await screen()
    await press(
      await waitFor(() => labelled('Show filed documents: File into Receipts')),
    )
    await press(await waitFor(() => labelled('Move to… March invoice')))
    await press(
      await waitFor(() =>
        [...document.body.querySelectorAll('[role="menuitem"]')].find(
          (item) => item.textContent === 'Travel',
        ),
      ),
    )
    await waitFor(() => text(container).includes('Your sign-in changed.'))
    await settle()
    expect(writes()).toHaveLength(1)
  })
})

describe('folders', () => {
  const filed = (folder: unknown) => [
    {
      documentId: 'd1',
      receiptId: 'a',
      currentReceiptId: 'now',
      destination: 'c-receipts',
      title: 'March invoice',
      folder,
    },
  ]
  const openMenu = async (folder: unknown) => {
    rules = [rule({ id: 'on', filedCount: 1 })]
    documents = filed(folder)
    const container = await screen()
    await press(
      await waitFor(() => labelled('Show filed documents: File into Receipts')),
    )
    await press(
      await waitFor(() => {
        // Not there until the filed documents have been read.
        const move = document.body.querySelector<HTMLButtonElement>(
          'button[aria-label="Move to… March invoice"]',
        )
        return move && !move.disabled && move
      }),
    )
    await waitFor(() => document.body.querySelector('[role="menuitem"]'))
    return container
  }
  const items = () => [
    ...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ]

  test('a document in no folder says so and can go to any folder', async () => {
    const container = await openMenu(null)
    expect(text(container)).toContain('In no folder')
    expect(items().map(text)).toEqual(['Receipts', 'Travel'])
  })

  test('a document can be taken out of its folder', async () => {
    const container = await openMenu({ id: 'c-receipts', name: 'Receipts' })
    expect(items().map(text)).toEqual(['Travel', 'No folder'])
    documents = filed(null)
    await press(items()[1]!)
    await waitFor(
      () =>
        text(container).includes('Moved out of its folder.') &&
        text(container).includes('In no folder'),
    )
    expect(writes()[0]!.body).toMatchObject({ destinationCollectionId: '' })
  })

  test('a move into a folder that is gone says so and reads the folders', async () => {
    intercept = (request) =>
      request.method === 'POST'
        ? problem(404, 'collection_not_found', 'no such collection')
        : undefined
    const container = await openMenu({ id: 'c-receipts', name: 'Receipts' })
    const reads = folderReads
    await press(items()[0]!)
    await waitFor(() =>
      alerts(container).includes(
        'Nothing was moved: that folder is no longer there.',
      ),
    )
    await waitFor(() => folderReads > reads)
  })

  test('a save into a folder that is gone says so and reads the folders', async () => {
    rules = [rule({ id: 'on' })]
    intercept = (request) =>
      request.method === 'PATCH'
        ? problem(404, 'collection_not_found', 'no such collection')
        : undefined
    const container = await screen()
    await editOn(container)
    await waitFor(() => container.querySelector('option[value="c-travel"]'))
    const reads = folderReads
    await type(
      container.querySelector(
        'select[aria-label="Folder"]',
      ) as HTMLSelectElement,
      'c-travel',
    )
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() =>
      alerts(container).includes('that folder is no longer there'),
    )
    expect(text(container)).not.toContain('not available on this server')
    await waitFor(() => folderReads > reads)
  })
})

describe('a deployment without sign-in', () => {
  test('a refused read does not ask for a sign-in', async () => {
    signIn = false
    intercept = () => problem(401, 'refused', 'no')
    const container = await screen()
    await waitFor(() =>
      text(container).includes('Theorem refused to show your filing rules'),
    )
    expect(text(container)).not.toContain('Sign in again')
    expect(container.querySelector('a')).toBeNull()
  })

  test('a refused change does not ask for a sign-in', async () => {
    signIn = false
    rules = [rule({ id: 'on' })]
    intercept = (request) =>
      request.method === 'POST'
        ? problem(403, 'rule_person_required', 'x')
        : undefined
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() => alerts(container).includes('has no sign-in'))
    expect(text(container)).not.toContain('Sign in again')
  })
})

describe('telling rules apart', () => {
  test('the number of withheld rules is said', async () => {
    unreadable = ['it has no consent state', 'it has no consent state']
    const container = await screen()
    await waitFor(() => text(container).includes('2 stored rules are withheld'))
    expect(container.querySelectorAll('li')).toHaveLength(2)
  })

  test('names are isolated from the words round them', async () => {
    rules = [
      rule({
        id: 'new',
        state: 'pending-consent',
        proposedBy: { kind: 'agent', id: 'codex' },
        reason: 'receipts',
      }),
    ]
    const container = await screen()
    await waitFor(() => card(container, 'new'))
    expect(
      [...card(container, 'new').querySelectorAll('bdi')].map(text),
    ).toEqual(['Receipts', 'codex', 'receipts'])
  })

  test('two rules for one folder have different names', async () => {
    rules = [
      rule({ id: 'a' }),
      rule({ id: 'b', predicates: [{ kind: 'source', source: 'save' }] }),
      rule({ id: 'c' }),
    ]
    const container = await screen()
    await waitFor(() => card(container, 'c'))
    const headings = [...container.querySelectorAll('h3')].map(text)
    expect(headings).toEqual([
      'File into Receipts (It came in by mail), 1',
      'File into Receipts (You saved it)',
      'File into Receipts (It came in by mail), 2',
    ])
    for (const heading of headings)
      expect(labelled(`Pause: ${heading}`)).toBeDefined()
  })
})

describe('focus', () => {
  const folderSelect = (container: ParentNode) =>
    container.querySelector('select[aria-label="Folder"]') as HTMLSelectElement

  test('Edit lands on the folder before the folders have been read', async () => {
    rules = [rule({ id: 'on' })]
    const folders = held()
    foldersWait = folders.promise
    const container = await screen()
    await editOn(container)
    expect(container.querySelector('option[value="c-travel"]')).toBeNull()
    expect(folderSelect(container).disabled).toBe(false)
    expect(document.activeElement).toBe(folderSelect(container))
    await folders.release()
  })

  test.each([
    [2, 'Condition 1: its subject contains'],
    [3, 'Condition 2: its path starts with'],
  ])(
    'removing the last of %i conditions keeps focus in the form',
    async (count, field) => {
      rules = [
        rule({
          id: 'on',
          predicates: [
            { kind: 'subject_contains' as const, subject_contains: 'a' },
            { kind: 'path_prefix' as const, path_prefix: 'b' },
            { kind: 'mailbox_id' as const, mailbox_id: 'c' },
          ].slice(0, count),
        }),
      ]
      const container = await screen()
      await editOn(container)
      await press(labelled(`Remove condition ${count}`))
      await waitFor(
        () => document.activeElement === fieldLabelled(container, field),
      )
    },
  )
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

const settled = async () => {
  await settle()
  await settle()
}
const reread = async () => {
  await act(() => clients[0]!.refetchQueries())
  await settled()
}
const urgentBox = (container: ParentNode) =>
  container.querySelector('input[type="checkbox"]') as HTMLInputElement
const folderPick = (container: ParentNode) =>
  container.querySelector('select[aria-label="Folder"]') as HTMLSelectElement
const saveHeld = (container: ParentNode) =>
  buttonNamed(container, 'Save changes')!.disabled
// Booleans, so that a failure does not print the page.
const says = (container: ParentNode, words: string) =>
  text(container).includes(words)
const has = (container: ParentNode, selector: string) =>
  container.querySelector(selector) !== null
const focusIsOn = (element: Element) => document.activeElement === element
const focusOn = (element: HTMLElement) => act(async () => element.focus())

describe('a field put back as it was', () => {
  const subject = () => fieldLabelled(document.body, 'Condition 1: its subject')

  test.each([
    [
      'urgent, ticked and unticked',
      async (container: ParentNode) => {
        await press(urgentBox(container))
        await press(urgentBox(container))
      },
    ],
    [
      'a reason, typed and erased',
      async (container: ParentNode) => {
        await type(why(container), 'x')
        await type(why(container), '')
      },
    ],
    [
      'a folder, picked and picked back',
      async (container: ParentNode) => {
        await type(folderPick(container), 'c-travel')
        await type(folderPick(container), 'c-receipts')
      },
    ],
    [
      'a condition, typed over and restored',
      async () => {
        await type(subject(), 'invoices')
        await type(subject(), 'invoice')
      },
    ],
  ])('%s, does not undo a later change from elsewhere', async (_, touch) => {
    const predicates = [
      { kind: 'subject_contains' as const, subject_contains: 'invoice' },
    ]
    rules = [rule({ id: 'on', predicates })]
    const container = await screen()
    await editOn(container)
    await waitFor(() => has(container, 'option[value="c-travel"]'))
    await touch(container)
    rules = [
      rule({
        id: 'on',
        version: 2,
        urgent: true,
        reason: 'set elsewhere',
        destination: 'c-travel',
        destinationName: 'Travel',
        predicates: [{ kind: 'subject_contains', subject_contains: 'receipt' }],
      }),
    ]
    await reread()
    expect(says(container, 'changed somewhere else')).toBe(false)
    expect(urgentBox(container).checked).toBe(true)
    expect(why(container).value).toBe('set elsewhere')
    expect(folderPick(container).value).toBe('c-travel')
    expect(subject().value).toBe('receipt')
    expect(saveHeld(container)).toBe(true)
  })

  test('a change kept as the same as the new value is not held over a later one', async () => {
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await editOn(container)
    await press(urgentBox(container))
    rules = [rule({ id: 'on', version: 2, urgent: true })]
    await reread()
    await press(buttonNamed(container, 'Keep my changes')!)
    rules = [rule({ id: 'on', version: 3 })]
    await reread()
    expect(urgentBox(container).checked).toBe(false)
    expect(saveHeld(container)).toBe(true)
  })
})

describe('a sender condition', () => {
  const sender = {
    kind: 'sender_entity' as const,
    entity: 'g1',
    addresses: ['ada@example.com'],
  }
  const two = () => [
    rule({
      id: 'on',
      predicates: [sender, { kind: 'source', source: 'mail' }],
    }),
  ]

  test('is a saved contact whose addresses are not shown or edited', async () => {
    rules = two()
    const container = await screen()
    await waitFor(() => card(container, 'on'))
    expect(says(container, 'The sender is a saved contact')).toBe(true)
    expect(says(container, 'ada@')).toBe(false)
    await editOn(container)
    expect(says(container, 'The sender is a saved contact')).toBe(true)
    expect(says(container, 'ada@')).toBe(false)
    expect(has(container, '[data-condition="0"] input')).toBe(false)
    await press(urgentBox(container))
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => writes().length === 1)
    expect(writes()[0]!.body).toEqual({ expectedVersion: 1, urgent: true })
  })

  test('can be removed', async () => {
    rules = two()
    const container = await screen()
    await editOn(container)
    await press(labelled('Remove condition 1'))
    await press(buttonNamed(container, 'Save changes')!)
    await waitFor(() => writes().length === 1)
    expect(writes()[0]!.body).toEqual({
      expectedVersion: 1,
      predicates: [{ kind: 'source', source: 'mail' }],
    })
  })
})

describe('what the screen says after a change elsewhere', () => {
  test('a rule that is on with its folder gone says it files nothing', async () => {
    rules = [rule({ id: 'on', destinationName: null })]
    const container = await screen()
    await waitFor(() => card(container, 'on'))
    expect(
      says(
        card(container, 'on'),
        'It files nothing while its folder is gone. Choose another with Edit.',
      ),
    ).toBe(true)
  })

  test('what was done is not still said once the rule has moved on', async () => {
    rules = [rule({ id: 'new', state: 'pending-consent' })]
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Turn on')))
    await waitFor(() => status(container)?.startsWith('Turned on.'))
    expect(says(card(container, 'new'), 'Turned on.')).toBe(true)
    rules = [rule({ id: 'new', state: 'paused', version: 3 })]
    await reread()
    expect(status(container)).toBe('')
    expect(says(card(container, 'new'), 'Turned on.')).toBe(false)
  })

  test('a rule deleted while it is being edited is said to be gone', async () => {
    const travel = rule({
      id: 'other',
      destination: 'c-travel',
      destinationName: 'Travel',
    })
    rules = [rule({ id: 'on' }), travel]
    const container = await screen()
    await waitFor(() => card(container, 'other'))
    rules = [rule({ id: 'on' })]
    await reread()
    expect(alerts(container)).toBe('')
    await editOn(container)
    await type(why(container), 'tax season')
    rules = []
    await reread()
    expect(alerts(container)).toContain(
      'A rule you were editing is no longer there',
    )
  })
})

describe('who a change is sent for, and what is read', () => {
  test('nothing is sent once another account holds the session', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const container = await screen()
    const pause = await waitFor(() => buttonNamed(container, 'Pause'))
    // The session is read again, and the button pressed before the redraw.
    await act(async () => {
      account = { principalId: 'q', personKey: PERSON_B }
      await bootstrap(true)
      pause.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await settled()
    expect(writes().length).toBe(0)
  })

  test('one account is not offered another account\u2019s folders', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await editOn(container)
    await waitFor(() => has(container, 'option[value="c-travel"]'))
    account = { principalId: 'q', personKey: PERSON_B }
    folderList = [
      ['c-receipts', 'Receipts'],
      ['c-theirs', 'Their folder'],
    ]
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => says(container, 'Your sign-in changed.'))
    await editOn(container)
    await settled()
    expect(has(container, 'option[value="c-travel"]')).toBe(false)
    expect(has(container, 'option[value="c-theirs"]')).toBe(true)
  })

  test('one account is not shown what another account\u2019s rule filed', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on', filedCount: 1 })]
    documents = [{ documentId: 'd1', receiptId: 'a', title: 'March invoice' }]
    const opener = 'Show filed documents: File into Receipts'
    const container = await screen()
    await press(await waitFor(() => labelled(opener)))
    await waitFor(() => says(container, 'March invoice'))
    account = { principalId: 'q', personKey: PERSON_B }
    const theirs = held()
    intercept = (request) =>
      request.path.endsWith('/documents')
        ? theirs.promise.then(() => Response.json([]))
        : undefined
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => says(container, 'Your sign-in changed.'))
    await press(await waitFor(() => labelled(opener)))
    await settled()
    expect(says(container, 'March invoice')).toBe(false)
    await theirs.release()
  })

  test('a rule being paused cannot be paused twice', async () => {
    rules = [rule({ id: 'on' })]
    const answer = held()
    intercept = (request) =>
      request.method === 'POST'
        ? answer.promise.then(() => undefined as never)
        : undefined
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() => status(container) === 'Pausing\u2026')
    expect(buttonNamed(container, 'Pause')!.disabled).toBe(true)
    await press(buttonNamed(container, 'Pause')!)
    await settled()
    expect(writes().length).toBe(1)
    await answer.release()
  })
})

describe('where focus goes', () => {
  const both = () => [
    rule({ id: 'on', filedCount: 1 }),
    rule({
      id: 'other',
      destination: 'c-travel',
      destinationName: 'Travel',
    }),
  ]
  const typeElsewhere = async (container: ParentNode) => {
    await press(labelled('Edit: File into Travel'))
    const field = await waitFor(() => why(container))
    await focusOn(field)
    return field
  }

  test('Cancel puts focus back on the rule', async () => {
    rules = [rule({ id: 'on' })]
    const container = await screen()
    await editOn(container)
    const cancel = buttonNamed(container, 'Cancel')!
    await focusOn(cancel)
    await press(cancel)
    await settled()
    expect(document.activeElement?.id).toBe('filing-rule-on')
  })

  test('a refusal takes focus from the button that asked', async () => {
    rules = [rule({ id: 'on' })]
    intercept = (request) =>
      request.method === 'POST'
        ? problem(422, 'rule_invalid', 'not this one')
        : undefined
    const container = await screen()
    const pause = await waitFor(() => buttonNamed(container, 'Pause'))
    await focusOn(pause)
    await press(pause)
    await waitFor(() => alerts(container).includes('not this one'))
    await settled()
    expect(document.activeElement?.id).toBe('filing-rule-on-failure')
  })

  test('a late answer leaves focus in the rule being typed in', async () => {
    rules = both()
    const answer = held()
    intercept = (request) =>
      request.method === 'POST'
        ? answer.promise.then(() => undefined as never)
        : undefined
    const container = await screen()
    await press(await waitFor(() => labelled('Pause: File into Receipts')))
    const field = await typeElsewhere(container)
    await answer.release()
    await waitFor(() => status(container)?.startsWith('Paused.'))
    await settled()
    expect(focusIsOn(field)).toBe(true)
  })

  test('a late move leaves focus in the rule being typed in', async () => {
    rules = both()
    documents = [
      {
        documentId: 'd1',
        receiptId: 'a',
        currentReceiptId: 'now',
        title: 'March invoice',
        folder: { id: 'c-receipts', name: 'Receipts' },
      },
    ]
    const answer = held()
    intercept = (request) =>
      request.method === 'POST'
        ? answer.promise.then(() => undefined as never)
        : undefined
    const container = await screen()
    await press(
      await waitFor(() => labelled('Show filed documents: File into Receipts')),
    )
    await press(await waitFor(() => labelled('Move to\u2026 March invoice')))
    await press(
      await waitFor(() =>
        [...document.body.querySelectorAll('[role="menuitem"]')].find(
          (item) => item.textContent === 'Travel',
        ),
      ),
    )
    const field = await typeElsewhere(container)
    await answer.release()
    await waitFor(() => says(container, 'Moved to Travel.'))
    await settled()
    expect(focusIsOn(field)).toBe(true)
  })
})

describe('round 2 review repros', () => {
  test('B1: a background account switch discards another account\u2019s filed documents instead of showing them', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on', filedCount: 1 })]
    const container = await screen()
    // Session cookie switches in another tab without a focus event yet.
    account = { principalId: 'q', personKey: PERSON_B }
    documents = [
      { documentId: 'd-secret', receiptId: 'b', title: 'Person B private doc' },
    ]
    await press(
      await waitFor(() => labelled('Show filed documents: File into Receipts')),
    )
    await waitFor(() => says(container, 'Your sign-in changed.'))
    expect(says(container, 'Person B private doc')).toBe(false)
  })

  test('B2: first mutation after a background account switch sends nothing without waiting for focus', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const container = await screen()
    const pause = await waitFor(() => buttonNamed(container, 'Pause'))
    // Cookie changes in another tab; no focus event or bootstrap(true) has run.
    account = { principalId: 'q', personKey: PERSON_B }
    await press(pause)
    await settled()
    expect(writes().length).toBe(0)
  })

  test('B2b: pre-send bootstrap failure reports Nothing was changed instead of unconfirmed write', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const container = await screen()
    const pause = await waitFor(() => buttonNamed(container, 'Pause'))
    bootstrapResponse = () => new Response('down', { status: 503 })
    await press(pause)
    await waitFor(() => alerts(container).includes('Nothing was changed'))
    expect(alerts(container)).not.toContain('did not confirm')
    expect(writes().length).toBe(0)
  })

  test('B3: Inspector RuleAttribution caches under the active owner and forgets it on account switch', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const container = await show(
      <Filing
        documentId="d1"
        revision={{ position: 1, contentDigest: 'sha256:1' }}
        scope={{ kind: 'home' }}
      />,
    )
    await waitFor(() => container.querySelector('a'))
    expect(
      clients[0]!.getQueryData(['theorem', 'index', 'filing-rules']),
    ).toBeUndefined()
    account = { principalId: 'q', personKey: PERSON_B }
    rules = []
    await act(async () => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => !container.querySelector('a'))
    expect(
      clients[0]!
        .getQueryCache()
        .findAll({ queryKey: ['theorem', 'index', 'filing-rules'] })
        .some((q) =>
          q.queryKey.includes(JSON.stringify(['t', 'person', PERSON_A])),
        ),
    ).toBe(false)
  })

  test('B4: Delete confirm dialog pins the version seen when opened', async () => {
    rules = [rule({ id: 'on', version: 1 })]
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Delete')))
    const confirm = await waitFor(() =>
      buttonNamed(document.body, 'Delete rule'),
    )
    rules = [rule({ id: 'on', version: 2, reason: 'edited elsewhere' })]
    await reread()
    await press(confirm)
    await waitFor(() => writes().length === 1)
    expect(writes()[0]!.method).toBe('DELETE')
    expect(writes()[0]!.query).toBe('?expectedVersion=1')
  })

  test('B5: a rule moving groups while its editor is open does not steal focus from another rule', async () => {
    rules = [
      rule({ id: 'r1', state: 'active' }),
      rule({
        id: 'r2',
        state: 'active',
        destination: 'c-travel',
        destinationName: 'Travel',
      }),
    ]
    const container = await screen()
    await press(await waitFor(() => labelled('Edit: File into Receipts')))
    await press(await waitFor(() => labelled('Edit: File into Travel')))
    const r2Why = card(container, 'r2').querySelector('textarea')!
    await focusOn(r2Why)
    expect(focusIsOn(r2Why)).toBe(true)

    rules = [
      rule({ id: 'r1', state: 'paused', version: 2 }),
      rule({
        id: 'r2',
        state: 'active',
        destination: 'c-travel',
        destinationName: 'Travel',
      }),
    ]
    await reread()
    await settled()
    expect(focusIsOn(r2Why)).toBe(true)
  })

  test.each([
    [
      '501 Not Implemented',
      () => new Response('not implemented', { status: 501 }),
    ],
    [
      'HTML SPA fallback page',
      () =>
        new Response('<!doctype html><html><body>app</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    ],
    ['200 JSON without a rules list', () => Response.json({})],
  ])(
    'B6: %s shows not-available words on the screen and does not throw in the inspector',
    async (_label, answer) => {
      intercept = (request) => (request.method === 'GET' ? answer() : undefined)
      const container = await screen()
      expect(text(container)).toContain(
        'Filing rules are not available on this server yet',
      )
      const inspector = await show(
        <Filing
          documentId="d1"
          revision={{ position: 1, contentDigest: 'sha256:1' }}
          scope={{ kind: 'home' }}
        />,
      )
      await waitFor(() => says(inspector, 'By the filing rule on.'))
      expect(inspector.querySelector('a')).toBeNull()
    },
  )

  test('B6b: listFilingRules rejects HTML and data without a rules list as RulesNotServed', async () => {
    intercept = () => Response.json({})
    await expect(api.listFilingRules()).rejects.toBeInstanceOf(RulesNotServed)
    intercept = () =>
      new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    await expect(api.listFilingRules()).rejects.toBeInstanceOf(RulesNotServed)
  })

  test('optional fix: day and filedText guard non-finite timestamps without throwing RangeError', () => {
    expect(day(Number.NaN)).toBe('')
    expect(day(Number.POSITIVE_INFINITY)).toBe('')
    expect(
      filedText(rule({ id: 'x', filedCount: 2, lastFiledAtMs: Number.NaN })),
    ).toBe('Filed 2 documents')
  })

  test('optional fixes: missing folder while loading, dismissible edited-gone alert, deleted 409 copy, non-finite date, visible folder label', async () => {
    // Missing folder while collections are still loading + visible <label> for Folder
    const waitFolders = held()
    foldersWait = waitFolders.promise
    rules = [
      rule({
        id: 'missing',
        destination: 'c-gone',
        destinationName: null,
        filedCount: 2,
        lastFiledAtMs: Number.NaN,
      }),
    ]
    const container = await screen()
    expect(text(container)).toContain('Filed 2 documents.')
    await press(await waitFor(() => labelled('Edit: Folder no longer exists')))
    const folderLabel = [...container.querySelectorAll('label')].find((l) =>
      l.textContent.trim().startsWith('Folder'),
    )
    expect(folderLabel).toBeDefined()
    const folderSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Folder"]',
    )!
    expect(folderSelect.id.length).toBeGreaterThan(0)
    expect(folderLabel!.htmlFor).toBe(folderSelect.id)
    expect(folderSelect.options[0]?.textContent).toBe('Folder no longer exists')
    await waitFolders.release()

    // Dismissing the edited-gone alert clears it
    await type(why(container), 'keep me')
    rules = []
    await reread()
    await waitFor(() =>
      alerts(container).includes('A rule you were editing is no longer there'),
    )
    const dismiss = buttonNamed(container, 'Dismiss')
    expect(dismiss).toBeDefined()
    await press(dismiss!)
    await settled()
    expect(alerts(container)).not.toContain(
      'A rule you were editing is no longer there',
    )
  })

  test('optional fix: 409 conflict when rule disappeared does not tell the person to Try again', async () => {
    rules = [rule({ id: 'on', version: 1 })]
    intercept = (request) => {
      if (request.method === 'POST') {
        rules = []
        return problem(409, 'rule_version_conflict', 'version mismatch')
      }
      return undefined
    }
    const container = await screen()
    await press(await waitFor(() => buttonNamed(container, 'Pause')))
    await waitFor(() => alerts(container).includes('changed somewhere else'))
    expect(alerts(container)).not.toContain('Try again')
    expect(alerts(container)).toContain('no longer there')
  })

  test('optional fix: 409 move failure uses present progressive instead of premature past tense', async () => {
    rules = [rule({ id: 'on', filedCount: 1 })]
    documents = [
      {
        documentId: 'd1',
        receiptId: 'a',
        currentReceiptId: 'now',
        title: 'March invoice',
        folder: { id: 'c-receipts', name: 'Receipts' },
      },
    ]
    intercept = (request) =>
      request.path.endsWith('/corrections')
        ? problem(409, 'filing_conflict', 'moved already')
        : undefined
    const container = await screen()
    await press(
      await waitFor(() => labelled('Show filed documents: File into Receipts')),
    )
    await press(await waitFor(() => labelled('Move to\u2026 March invoice')))
    await press(
      await waitFor(() =>
        [...document.body.querySelectorAll('[role="menuitem"]')].find(
          (item) => item.textContent === 'Travel',
        ),
      ),
    )
    await waitFor(() => alerts(container).includes('filed again meanwhile'))
    expect(alerts(container)).not.toContain('has been read again')
    expect(alerts(container)).toContain('Reading the list again')
  })
})

describe('round 3 review guards', () => {
  test('R3-B1: rules list is discarded when account changes during read and AccountChanged is not retried', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'a-only', reason: 'Account A rule' })]
    let rulesReads = 0
    const container = await screen()
    await waitFor(() => says(container, 'Account A rule'))

    const inFlight = held()
    intercept = (request) => {
      if (request.method === 'GET' && request.path === '/rules') {
        rulesReads += 1
        // Only hold the first refetch (for Account A's owner) so the cookie
        // flips mid-flight and returns Account B's rules to Account A's query.
        if (rulesReads === 1) {
          return inFlight.promise.then(() =>
            Response.json({
              rules: [
                rule({
                  id: 'b-secret',
                  destinationName: 'B Secret Folder',
                  reason: 'B Secret Reason',
                }),
              ],
              unreadable: [],
            }),
          )
        }
      }
      return undefined
    }

    // Trigger refetch for Account A without switching session first.
    const refetching = clients[0]!.refetchQueries({
      queryKey: ['theorem', 'index', 'filing-rules'],
    })
    await waitFor(() => rulesReads === 1)
    account = { principalId: 'q', personKey: PERSON_B }
    rules = [rule({ id: 'b-own', destinationName: 'B Own Folder' })]
    await inFlight.release()
    await refetching

    // Account A's query must discard B's response without retrying it for A.
    const aKey = [
      'theorem',
      'index',
      'filing-rules',
      ownerOf({ tenantId: 't', principalId: 'p', personKey: PERSON_A }),
    ]
    expect(JSON.stringify(clients[0]!.getQueryData(aKey) ?? '')).not.toContain(
      'B Secret Folder',
    )
    expect(says(container, 'B Secret Folder')).toBe(false)
    await waitFor(() => says(container, 'Your sign-in changed.'))
    await waitFor(() => says(container, 'B Own Folder'))
    // Exactly 1 fetch for A's failed read + 1 fresh fetch for B's new owner (no retry for A).
    expect(rulesReads).toBe(2)
  })

  test('R3-B1: folder list is discarded when account changes during read and AccountChanged is not retried', async () => {
    account = { principalId: 'p', personKey: PERSON_A }
    rules = [rule({ id: 'on' })]
    const waitFolders = held()
    foldersWait = waitFolders.promise
    const container = await screen()
    await waitFor(() => folderReads === 1)
    const readsBeforeSwitch = folderReads

    // Cookie switches while Account A's folder read is still in flight.
    account = { principalId: 'q', personKey: PERSON_B }
    folderList = [['c-b-secret', 'B Private Folder']]
    foldersWait = undefined
    await waitFolders.release()

    const aFoldersKey = [
      'theorem',
      'index',
      'collections',
      ownerOf({ tenantId: 't', principalId: 'p', personKey: PERSON_A }),
    ]
    await waitFor(() => says(container, 'Your sign-in changed.'))
    expect(
      JSON.stringify(clients[0]!.getQueryData(aFoldersKey) ?? ''),
    ).not.toContain('B Private Folder')
    // 1 aborted read for A + 1 fresh read for B; no retry for A.
    expect(folderReads).toBe(readsBeforeSwitch + 1)
  })

  test('R3-B1: AccountChanged is not retried by useFilingRules, useCollections, or useFilingRuleDocuments', async () => {
    const ownerA = ownerOf({
      tenantId: 't',
      principalId: 'p',
      personKey: PERSON_A,
    })
    account = { principalId: 'q', personKey: PERSON_B }
    let rulesReads = 0
    let docReads = 0
    folderReads = 0
    intercept = (request) => {
      if (request.method === 'GET' && request.path === '/rules') {
        rulesReads += 1
        return Response.json({ rules: [], unreadable: [] })
      }
      if (request.method === 'GET' && request.path.endsWith('/documents')) {
        docReads += 1
        return Response.json([
          { documentId: 'd-secret', receiptId: 'b', title: 'B Secret Doc' },
        ])
      }
      return undefined
    }
    let allFailed = false
    function Probe() {
      const r = useFilingRules(ownerA)
      const c = useCollections(ownerA)
      const d = useFilingRuleDocuments('on', true, ownerA)
      allFailed =
        r.error instanceof AccountChanged &&
        c.error instanceof AccountChanged &&
        d.error instanceof AccountChanged
      return null
    }
    await show(<Probe />)
    await waitFor(() => allFailed)
    await act(() => new Promise((resolve) => setTimeout(resolve, 40)))
    expect(rulesReads).toBe(1)
    expect(folderReads).toBe(1)
    expect(docReads).toBe(1)
  })

  test('R3-B2: readFor skips bootstrap check on network error, keeps read error when check fails, and lets AccountChanged win', async () => {
    const ownerA = ownerOf({
      tenantId: 't',
      principalId: 'p',
      personKey: PERSON_A,
    })

    // 1. Network error (no answer arrived): do not call /bootstrap at all.
    bootstrapReads = 0
    await expect(
      readFor(ownerA, async () => {
        throw new TypeError('Failed to fetch')
      }),
    ).rejects.toBeInstanceOf(TypeError)
    expect(bootstrapReads).toBe(0)

    // 2. Server answered with an error (e.g. RulesNotServed / 501) and bootstrap check fails (503): read error wins.
    bootstrapReads = 0
    bootstrapResponse = () => new Response('down', { status: 503 })
    await expect(
      readFor(ownerA, async () => {
        throw new RulesNotServed()
      }),
    ).rejects.toBeInstanceOf(RulesNotServed)
    expect(bootstrapReads).toBe(1)

    // 3. Server answered with an error and bootstrap check detects another account: AccountChanged wins.
    bootstrapResponse = undefined
    account = { principalId: 'q', personKey: PERSON_B }
    await expect(
      readFor(ownerA, async () => {
        throw new RulesNotServed()
      }),
    ).rejects.toBeInstanceOf(AccountChanged)
  })
})
