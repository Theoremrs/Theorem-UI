// SOURCING: none — bun:test over the Life panel, with test/media-theorem's fake server.
// It shows what the panel says for the answers given here, not what Theorem produces.
import { pageForCredential } from '../../../test/session-page'
import { afterEach, beforeAll, expect, test } from 'bun:test'
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
} from '@tanstack/react-query'
import { act, Fragment, useEffect, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { installMediaFake, problem } from '../../../test/media-theorem'
import type { ToolHandlers } from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import type { FakeRoutes } from '@/stories/fake-theorem'
import { SidebarProvider } from '@/components/coss/sidebar'
import { ownerOf } from '@/components/connections/personal-context-api'
import { bootstrap, startSessionPage } from '@/lib/theorem/client'
import { LifePanel } from './life-panel'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(async () => {
  await cleanup()
  fake?.restore()
  fake = undefined
})

/** A refused call, as the server answers one. */
const refused = (status: number, message: string) => () =>
  new Response(
    JSON.stringify({ ok: false, capability_id: null, refusal: { message } }),
    { status, headers: { 'content-type': 'application/json' } },
  )

/** How the server answers a tool it does not have. */
const missing = (name: string) =>
  refused(404, `MCP method ${name} is not supported`)

const present: ToolHandlers = {
  life_aliases: () => ({ domain: 'mail.example', aliases: [] }),
  life_agent_identity: () => ({ identity: null }),
  life_gate_log: () => ({ entries: [] }),
  life_outbound_log: () => ({ entries: [] }),
  life_outbound_templates: () => ({ templates: ['acknowledgment'] }),
  life_grants: () => ({ grants: [] }),
  jmap_connections: () => ({ connections: [] }),
}

async function open(
  tools: ToolHandlers,
  {
    Frame = Fragment,
    calendar = 'not_connected',
    routes,
    onReload,
    gcTime,
  }: {
    Frame?: ComponentType<{ children: ReactNode }>
    calendar?: string
    onReload?: () => void
    routes?: FakeRoutes
    gcTime?: number
  } = {},
) {
  startSessionPage(onReload ?? (() => {}))
  const visit = pageForCredential()
  const path = 'GET /api/chat/v1/bootstrap'
  const answer = routes?.[path]
  const pages: FakeRoutes =
    answer && !onReload
      ? {
          [path]: async (params, request) => {
            const session = await answer(params, request)
            if (
              session &&
              typeof session === 'object' &&
              !(session instanceof Response)
            )
              visit(ownerOf(session))
            return session
          },
        }
      : {}
  fake = installMediaFake({
    tools: { ...present, ...tools },
    routes: {
      'GET /api/chat/v1/connectors': () => ({
        providers: [
          { provider: 'gmail', status: 'connected', account: null },
          {
            provider: 'google_calendar',
            status: calendar,
            account: null,
          },
        ],
      }),
      ...routes,
      ...pages,
    },
  })
  const { container } = await render(
    <QueryClientProvider
      client={
        // The app's retries, without the wait between them.
        new QueryClient({
          defaultOptions: { queries: { retryDelay: 0, gcTime } },
        })
      }
    >
      <SidebarProvider>
        <Frame>
          <LifePanel />
        </Frame>
      </SidebarProvider>
    </QueryClientProvider>,
  )
  return container
}

/** Fills a React-controlled field the way typing does. */
async function type(container: HTMLElement, label: string, value: string) {
  const field = container.querySelector<HTMLInputElement>(
    `[aria-label="${label}"]`,
  )!
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!
  await act(async () => {
    set.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function send(container: HTMLElement) {
  await waitFor(() => container.textContent.includes('acknowledgment'))
  await type(container, 'To', 'someone@example.com')
  await type(container, 'Subject', 'Hello')
  await click(buttonNamed(container, 'Send')!)
}

test('a message the server did not send is said to be not sent', async () => {
  const container = await open({
    life_outbound_send: () => ({ transmitted: false }),
  })
  await send(container)
  await waitFor(() => container.textContent.includes('Not sent.'))
  // Editing the draft clears an answer that was about the old one.
  await type(container, 'Subject', 'Hello again')
  expect(container.textContent).not.toContain('Not sent.')
})

test('a message the server sent carries no warning', async () => {
  let asked = 0
  const container = await open({
    life_outbound_send: () => {
      asked += 1
      return { transmitted: true }
    },
  })
  await send(container)
  await waitFor(() => asked === 1)
  await waitFor(() => !buttonNamed(container, 'Send')!.disabled)
  expect(container.textContent).not.toContain('Not sent.')
})

test('a server without mail accounts says so and takes no token', async () => {
  const container = await open({
    jmap_connections: missing('jmap_connections'),
    life_gate_log: missing('life_gate_log'),
  })
  await waitFor(
    () =>
      container.textContent.split('Not available on this server.').length === 3,
  )
  expect(container.textContent).not.toContain('MCP method')
  expect(container.querySelector('[aria-label="API token"]')).toBeNull()
  expect(container.textContent).not.toContain('Nothing has arrived yet.')
})

test('a server without grants offers no grant to give', async () => {
  const container = await open({ life_grants: missing('life_grants') })
  await waitFor(() =>
    container.textContent.includes('Not available on this server.'),
  )
  // Linking the account is a different door, and it is there.
  await waitFor(() => buttonNamed(container, 'Connect'))
  expect(buttonNamed(container, 'Allow')).toBeUndefined()
})

const shareChoice = (root: ParentNode) =>
  [...root.querySelectorAll('label')].find((label) =>
    label.textContent.startsWith('Everyone in this workspace'),
  )

const ticked = (choice: Element) =>
  choice.querySelector('[role="checkbox"]')!.getAttribute('aria-checked')

// The hidden input is what the label ticks: this DOM runs a click on the
// drawn box twice, which leaves it as it was.
const tick = (choice: Element) =>
  click(choice.querySelector('input[type="checkbox"]')!)

test('an inbox is allowed only after the share choice is ticked', async () => {
  const given: Array<unknown> = []
  const container = await open({
    life_store_grant: (args) => {
      given.push(args)
      return { grant: {} }
    },
  })
  const box = await waitFor(() => shareChoice(container))
  expect(ticked(box)).toBe('false')
  expect(buttonNamed(container, 'Allow')!.disabled).toBe(true)
  await tick(box)
  expect(ticked(box)).toBe('true')
  await click(buttonNamed(container, 'Allow')!)
  await waitFor(() => given.length === 1)
  expect(given[0]).toEqual({ source: 'gmail', share_with_workspace: true })
  // The yes was for that Allow, and focus stays on the row the button was in.
  await waitFor(() => ticked(box) === 'false')
  expect(buttonNamed(container, 'Allow')!.disabled).toBe(true)
  expect(document.activeElement?.getAttribute('aria-label')).toBe('gmail')
})

test('a grant stored without the yes offers no sync until it is given', async () => {
  const container = await open({
    life_grants: () => ({
      grants: [
        {
          source: 'gmail',
          status: 'active',
          scopes: [],
          stored_at: '1',
          share_with_workspace: false,
        },
      ],
    }),
  })
  await waitFor(() => buttonNamed(container, 'Revoke'))
  // A boolean, because a failure that prints the button takes minutes.
  expect(buttonNamed(container, 'Sync') === undefined).toBe(true)
  expect(buttonNamed(container, 'Allow')!.disabled).toBe(true)
  expect(container.textContent).toContain('Allowed without sharing')
  expect(container.textContent).toContain('Items already synced stay readable')
})

const gmailGrant = (status: string, share: boolean) => () => ({
  grants: [
    {
      source: 'gmail',
      status,
      scopes: [],
      stored_at: '1',
      share_with_workspace: share,
    },
  ],
})

test('an earlier permission says why it is asked for again', async () => {
  const container = await open({
    life_grants: gmailGrant('grant_again', false),
  })
  await waitFor(() => container.textContent.includes('no longer counts'))
  await waitFor(() => buttonNamed(container, 'Allow'))
  expect(buttonNamed(container, 'Sync') === undefined).toBe(true)
  expect(buttonNamed(container, 'Revoke') === undefined).toBe(true)
})

test('Allow holds Revoke while it runs and clears the refusal before it', async () => {
  const container = await open({
    life_grants: gmailGrant('active', false),
    life_revoke_grant: refused(422, 'revoke was refused'),
    life_store_grant: () => new Promise(() => {}),
  })
  await click(await waitFor(() => buttonNamed(container, 'Revoke')))
  await waitFor(() => container.textContent.includes('revoke was refused'))
  await tick(await waitFor(() => shareChoice(container)))
  await click(buttonNamed(container, 'Allow')!)
  await waitFor(() => buttonNamed(container, 'Revoke')!.disabled)
  expect(container.textContent).not.toContain('revoke was refused')
})

test('a tool the server does not have is asked for once', async () => {
  let asked = 0
  const container = await open({
    jmap_connections: () => {
      asked += 1
      return missing('jmap_connections')()
    },
  })
  await waitFor(() =>
    container.textContent.includes('Not available on this server.'),
  )
  expect(asked).toBe(1)
})

test('a missing sent log is not read as sending being off', async () => {
  const container = await open({
    life_outbound_log: missing('life_outbound_log'),
  })
  await waitFor(() =>
    container.textContent.includes(
      'The list of sent messages is not available',
    ),
  )
  expect(container.textContent).not.toContain('Not available on this server.')
  expect(buttonNamed(container, 'Send') === undefined).toBe(false)
})

const mailAccount = (
  connection_id: string,
  last_status: string,
  share_with_workspace = true,
) => ({
  connection_id,
  host_base: 'https://mail.example',
  mailbox_ids: ['mb-inbox'],
  share_with_workspace,
  last_status,
})

const row = (container: HTMLElement, id: string) =>
  [...container.querySelectorAll('li')].find((item) =>
    item.textContent.startsWith(id),
  )

test('a stored mail account offers only what can work', async () => {
  const container = await open({
    jmap_connections: () => ({
      connections: [
        mailAccount('good', 'healthy'),
        mailAccount('unshared', 'healthy', false),
        mailAccount('gone', 'disconnected'),
        mailAccount('locked', 'reconnect_required'),
        mailAccount('rejected', 'auth_refused'),
      ],
    }),
  })
  await waitFor(() => row(container, 'good'))
  const offers = (id: string) =>
    [...row(container, id)!.querySelectorAll('button')].map(
      (button) => button.textContent,
    )
  expect(offers('good')).toEqual(['Sync', 'Disconnect'])
  expect(offers('unshared')).toEqual(['Disconnect'])
  expect(offers('gone')).toEqual([])
  expect(offers('locked')).toEqual(['Disconnect'])
  expect(row(container, 'unshared')!.textContent).toContain('without sharing')
  expect(row(container, 'gone')!.textContent).toContain('Connect it again')
  expect(row(container, 'locked')!.textContent).toContain('no longer be opened')
  expect(row(container, 'locked')!.textContent).toContain(
    'Needs connecting again',
  )
  expect(row(container, 'rejected')!.textContent).toContain(
    'The mail host refused the token',
  )
  expect(container.textContent).not.toContain('reconnect_required')
  expect(container.textContent).not.toContain('auth_refused')
  // Said where Disconnect is offered, and only there.
  const readable = 'Mail already synced stays readable'
  expect(row(container, 'good')!.textContent).toContain(readable)
  expect(row(container, 'gone')!.textContent).not.toContain(readable)
})

test('a mail sync the host refused says so on its account', async () => {
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('good', 'healthy')],
    }),
    jmap_sync: () => ({ auth_error: 'the mail host refused the token' }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() =>
    row(container, 'good')!.textContent.includes('Not synced:'),
  )
})

test('saving over the account of the same host is confirmed first', async () => {
  const given: Array<unknown> = []
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: () => ({
      mailboxes: [{ id: 'mb-inbox', name: 'Inbox', role: 'inbox' }],
    }),
    jmap_connect: (args) => {
      given.push(args)
      return { connection: {} }
    },
  })
  await waitFor(() => container.querySelector('[aria-label="API token"]'))
  const form = container
    .querySelector('[aria-label="API token"]')!
    .closest('form')!
  await type(container, 'JMAP host', 'https://mail.example')
  await type(container, 'API token', 'token')
  await click(buttonNamed(form, 'Find mailboxes')!)
  await tick(await waitFor(() => shareChoice(form)))
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)
  const replace = [...form.querySelectorAll('label')].find((label) =>
    label.textContent.startsWith('Replace the account'),
  )!
  await tick(replace)
  await click(buttonNamed(form, 'Connect')!)
  await waitFor(() => given.length === 1)
  expect(given[0]).toMatchObject({ connection_id: 'mail-example' })
})

test('a mail account is connected only after the share choice is ticked', async () => {
  const given: Array<unknown> = []
  const container = await open({
    jmap_mailboxes_discover: () => ({
      mailboxes: [{ id: 'mb-inbox', name: 'Inbox', role: 'inbox' }],
    }),
    jmap_connect: (args) => {
      given.push(args)
      return { connection: {} }
    },
  })
  await waitFor(() => container.querySelector('[aria-label="API token"]'))
  const form = container
    .querySelector('[aria-label="API token"]')!
    .closest('form')!
  await type(container, 'JMAP host', 'https://mail.example')
  await type(container, 'API token', 'token')
  await click(buttonNamed(form, 'Find mailboxes')!)
  const box = await waitFor(() => shareChoice(form))
  expect(ticked(box)).toBe('false')
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)
  await tick(box)
  expect(ticked(box)).toBe('true')
  await click(buttonNamed(form, 'Connect')!)
  await waitFor(() => given.length === 1)
  expect(given[0]).toMatchObject({ share_with_workspace: true })
})

test('no token is asked for before the server has listed connections', async () => {
  const container = await open({
    jmap_connections: () => new Promise(() => {}),
  })
  await waitFor(() => container.textContent.includes('acknowledgment'))
  expect(container.querySelector('[aria-label="API token"]') === null).toBe(
    true,
  )
})

test('typing while a send is in flight keeps Send held and keeps the answer', async () => {
  const answers: Array<(value: unknown) => void> = []
  const container = await open({
    life_outbound_send: () => new Promise((done) => answers.push(done)),
  })
  await send(container)
  await waitFor(() => answers.length === 1)
  await waitFor(() => buttonNamed(container, 'Send')!.disabled)
  await type(container, 'Subject', 'Hello again')
  expect(buttonNamed(container, 'Send')!.disabled).toBe(true)
  await act(async () => answers[0]!({ transmitted: false }))
  await waitFor(() => container.textContent.includes('Not sent.'))
})

test('a sync the provider refused says so', async () => {
  const container = await open({
    life_grants: () => ({
      grants: [
        {
          source: 'gmail',
          status: 'active',
          scopes: [],
          stored_at: '1',
          share_with_workspace: true,
        },
      ],
    }),
    life_sync_inbox: () => ({ auth_error: 'the provider refused the token' }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() => container.textContent.includes('Not synced:'))
})

test('a sync says what was cancelled and that there is more', async () => {
  const cancelled = [1, 3]
  const container = await open({
    life_grants: () => ({
      grants: [
        {
          source: 'gmail',
          status: 'active',
          scopes: [],
          stored_at: '1',
          share_with_workspace: true,
        },
      ],
    }),
    life_sync_inbox: () => ({
      cancelled: cancelled.shift() ?? 0,
      more: cancelled.length > 0,
    }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() => container.textContent.includes('1 event was cancelled.'))
  expect(container.textContent).toContain('There is more to fetch. Sync again.')
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() =>
    container.textContent.includes('3 events were cancelled.'),
  )
  expect(container.textContent).not.toContain('There is more to fetch')
})

test('a mail sync that stopped short says so on its account', async () => {
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('good', 'healthy')],
    }),
    jmap_sync: () => ({ more: true }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() =>
    row(container, 'good')!.textContent.includes(
      'There is more to fetch. Sync again.',
    ),
  )
})

test('each share box sits in a group named for its inbox', async () => {
  const container = await open({})
  const box = await waitFor(() => shareChoice(container))
  expect(box.closest('[role="group"]')?.getAttribute('aria-label')).toBe(
    'gmail',
  )
  const allow = buttonNamed(container, 'Allow')!
  // The box comes first, so tabbing from it reaches the button it unlocks.
  expect(
    Boolean(
      box.compareDocumentPosition(allow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ),
  ).toBe(true)
})

test('a refusal that is not a missing tool keeps its own words', async () => {
  const container = await open({
    life_grants: refused(422, 'graph write scope required'),
  })
  await waitFor(() =>
    container.textContent.includes('graph write scope required'),
  )
  expect(container.textContent).not.toContain('Not available on this server.')
})

const inbox = () => ({
  mailboxes: [{ id: 'mb-inbox', name: 'Inbox', role: 'inbox' }],
})

const mailForm = async (container: HTMLElement) =>
  (
    await waitFor(() => container.querySelector('[aria-label="API token"]'))
  ).closest('form')!

const replaceChoice = (root: ParentNode) =>
  [...root.querySelectorAll('label')].find((label) =>
    label.textContent.startsWith('Replace the account'),
  )

/** Types a host and a token and asks the host for its mailboxes. */
async function findMailboxes(
  container: HTMLElement,
  host = 'https://mail.example',
) {
  const form = await mailForm(container)
  await type(container, 'JMAP host', host)
  await type(container, 'API token', 'token')
  await click(buttonNamed(form, 'Find mailboxes')!)
  await waitFor(() => shareChoice(form))
  return form
}

/** Holds each call until the test answers it. */
function held() {
  const answers: Array<(value: unknown) => void> = []
  const tool = () => new Promise((done) => answers.push(done))
  return { answers, tool }
}

const says = (container: HTMLElement, words: string) =>
  waitFor(() => container.textContent.includes(words))

test.each(['Sync', 'Disconnect'])(
  'a refused %s is said, not the refused Connect before it',
  async (action) => {
    const container = await open({
      jmap_connections: () => ({ connections: [mailAccount('a', 'healthy')] }),
      jmap_mailboxes_discover: inbox,
      jmap_connect: refused(422, 'the new account was refused'),
      jmap_sync: refused(422, 'Sync was refused'),
      jmap_disconnect: refused(422, 'Disconnect was refused'),
    })
    const form = await findMailboxes(container, 'https://other.example')
    await tick(shareChoice(form)!)
    await click(buttonNamed(form, 'Connect')!)
    await says(container, 'the new account was refused')
    await click(buttonNamed(row(container, 'a')!, action)!)
    await says(container, `${action} was refused`)
    expect(container.textContent).not.toContain('the new account was refused')
  },
)

test('a refused Disconnect stays said when an earlier Sync fails after it', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: () => ({ connections: [mailAccount('a', 'healthy')] }),
    jmap_sync: sync.tool,
    jmap_disconnect: refused(422, 'disconnect was refused'),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(
    () => sync.answers.length === 1 && buttonNamed(container, 'Sync')!.disabled,
  )
  await click(buttonNamed(container, 'Disconnect')!)
  await says(container, 'disconnect was refused')
  await act(async () => sync.answers[0]!(refused(422, 'sync was refused')()))
  await says(container, 'sync was refused')
  expect(container.textContent).toContain('disconnect was refused')
})

test.each(['Sync', 'Disconnect'])(
  '%s drops a failed mailbox search and keeps one that worked',
  async (action) => {
    let searches = 0
    const container = await open({
      jmap_connections: () => ({ connections: [mailAccount('a', 'healthy')] }),
      jmap_mailboxes_discover: () =>
        ++searches === 1 ? refused(422, 'search was refused')() : inbox(),
      jmap_sync: () => ({}),
      jmap_disconnect: () => ({}),
    })
    const form = await mailForm(container)
    await type(container, 'JMAP host', 'https://other.example')
    await type(container, 'API token', 'token')
    await click(buttonNamed(form, 'Find mailboxes')!)
    await says(container, 'search was refused')
    await click(buttonNamed(row(container, 'a')!, action)!)
    await waitFor(() => !container.textContent.includes('search was refused'))
    await click(buttonNamed(form, 'Find mailboxes')!)
    await waitFor(() => shareChoice(form))
    await click(buttonNamed(row(container, 'a')!, action)!)
    expect(shareChoice(form) === undefined).toBe(false)
  },
)

test.each([
  // Another path on the same host, so the same saved account is at stake.
  ['JMAP host', 'https://mail.example/jmap'],
  ['API token', 'another-token'],
])('a new %s takes back the mailboxes and both ticks', async (field, value) => {
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: refused(422, 'the new account was refused'),
  })
  const form = await findMailboxes(container)
  await tick(shareChoice(form)!)
  await tick(await waitFor(() => replaceChoice(form)))
  await click(buttonNamed(form, 'Connect')!)
  await says(container, 'the new account was refused')
  await type(container, field, value)
  expect(container.textContent).not.toContain('the new account was refused')
  expect(shareChoice(form) === undefined).toBe(true)
  await click(buttonNamed(form, 'Find mailboxes')!)
  await waitFor(() => shareChoice(form))
  expect(ticked(shareChoice(form)!)).toBe('false')
  expect(ticked(replaceChoice(form)!)).toBe('false')
})

test('an account saved meanwhile is seen when the mailboxes are found', async () => {
  const later = held()
  let listed = 0
  const container = await open({
    // Nothing on the first read; another window has saved one by the next.
    jmap_connections: () =>
      ++listed === 1 ? { connections: [] } : later.tool(),
    jmap_mailboxes_discover: inbox,
  })
  const form = await findMailboxes(container)
  await tick(shareChoice(form)!)
  // Nothing can be saved over until that read answers.
  await waitFor(() => later.answers.length === 1)
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)
  await act(async () =>
    later.answers[0]!({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
  )
  await waitFor(() => replaceChoice(form))
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)
})

test.each([
  ['Disconnect', 'Sync'],
  ['Sync', 'Disconnect'],
])('a refused %s is not left standing over a later %s', async (first, next) => {
  const answer = (action: string) =>
    action === first ? refused(422, `${action} was refused`) : () => ({})
  const container = await open({
    jmap_connections: () => ({ connections: [mailAccount('a', 'healthy')] }),
    jmap_sync: answer('Sync'),
    jmap_disconnect: answer('Disconnect'),
  })
  await click(await waitFor(() => buttonNamed(container, first)))
  await says(container, `${first} was refused`)
  await click(buttonNamed(row(container, 'a')!, next)!)
  await waitFor(() => !container.textContent.includes(`${first} was refused`))
})

test('the host and token are held while Connect runs', async () => {
  const connect = held()
  const container = await open({
    jmap_mailboxes_discover: inbox,
    jmap_connect: connect.tool,
  })
  const form = await findMailboxes(container)
  const fields = () =>
    ['JMAP host', 'API token'].map((label) =>
      form.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!,
    )
  // A token field a browser will not fill with a saved password.
  expect(fields()[1]!.getAttribute('autocomplete')).toBe('new-password')
  await tick(shareChoice(form)!)
  await click(buttonNamed(form, 'Connect')!)
  await waitFor(() => connect.answers.length === 1)
  await waitFor(() => fields().every((field) => field.disabled))
  await act(async () => connect.answers[0]!({ connection: {} }))
  await waitFor(() => fields().every((field) => !field.disabled))
  expect(fields().map((field) => field.value)).toEqual(['', ''])
})

async function reconnect(container: HTMLElement) {
  const form = await findMailboxes(container)
  await tick(shareChoice(form)!)
  await tick(await waitFor(() => replaceChoice(form)))
  await click(buttonNamed(form, 'Connect')!)
}

test('"Not synced" goes once a new token is saved', async () => {
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: () => ({ connection: {} }),
    jmap_sync: () => ({ auth_error: 'the mail host refused the token' }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await says(container, 'Not synced:')
  await reconnect(container)
  await waitFor(() => !container.textContent.includes('Not synced:'))
})

test('a Sync pressed while Connect runs still reports', async () => {
  const connect = held()
  const sync = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [
        mailAccount('mail-example', 'healthy'),
        mailAccount('b', 'healthy'),
      ],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: connect.tool,
    jmap_sync: sync.tool,
  })
  const press = async (id: string) =>
    click(buttonNamed(await waitFor(() => row(container, id)), 'Sync')!)
  await press('mail-example')
  await waitFor(() => sync.answers.length === 1)
  await act(async () => sync.answers[0]!({ auth_error: 'refused' }))
  await says(container, 'Not synced:')
  const token = () =>
    container.querySelector<HTMLInputElement>('[aria-label="API token"]')!
  await reconnect(container)
  // Each call is waited for until it renders as running, which is the least
  // a person sees before pressing anything else.
  await waitFor(() => connect.answers.length === 1 && token().disabled)
  await press('b')
  await waitFor(() => sync.answers.length === 2)
  await waitFor(() => buttonNamed(row(container, 'b')!, 'Sync')!.disabled)
  await act(async () => connect.answers[0]!({ connection: {} }))
  await waitFor(() => token().value === '')
  await act(async () => sync.answers[1]!({ auth_error: 'refused' }))
  await waitFor(() => row(container, 'b')!.textContent.includes('Not synced:'))
})

test('Disconnect holds the other account while it runs and shows its refusal', async () => {
  const disconnect = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('a', 'healthy'), mailAccount('b', 'healthy')],
    }),
    jmap_disconnect: disconnect.tool,
  })
  const disconnectButton = (id: string) =>
    buttonNamed(row(container, id)!, 'Disconnect')!
  await waitFor(() => row(container, 'b'))
  await click(disconnectButton('a'))
  await waitFor(() => disconnect.answers.length === 1)
  await waitFor(
    () => disconnectButton('a').disabled && disconnectButton('b').disabled,
  )
  await act(async () =>
    disconnect.answers[0]!(refused(422, 'disconnect a was refused')()),
  )
  await says(container, 'disconnect a was refused')
  await waitFor(
    () => !disconnectButton('a').disabled && !disconnectButton('b').disabled,
  )
})

test('Revoke holds the other address while it runs and shows its refusal', async () => {
  const revoke = held()
  const container = await open({
    life_aliases: () => ({
      domain: 'mail.example',
      aliases: [
        { alias: 'alpha', counterparty: 'Alpha', status: 'active' },
        { alias: 'beta', counterparty: 'Beta', status: 'active' },
      ],
    }),
    life_revoke_alias: revoke.tool,
  })
  const revokeButton = (address: string) =>
    buttonNamed(row(container, address)!, 'Revoke')!
  await waitFor(() => row(container, 'beta@mail.example'))
  await click(revokeButton('alpha@mail.example'))
  await waitFor(() => revoke.answers.length === 1)
  await waitFor(
    () =>
      revokeButton('alpha@mail.example').disabled &&
      revokeButton('beta@mail.example').disabled,
  )
  await act(async () =>
    revoke.answers[0]!(refused(422, 'revoke alpha was refused')()),
  )
  await says(container, 'revoke alpha was refused')
  await waitFor(
    () =>
      !revokeButton('alpha@mail.example').disabled &&
      !revokeButton('beta@mail.example').disabled,
  )
})

test('a Sync answering more after Disconnect does not ask to Sync again', async () => {
  const sync = held()
  let status = 'healthy'
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('a', status)],
    }),
    jmap_sync: sync.tool,
    jmap_disconnect: () => {
      status = 'disconnected'
      return { connection: mailAccount('a', status) }
    },
  })
  const accountRow = await waitFor(() => row(container, 'a'))
  await click(buttonNamed(accountRow, 'Sync')!)
  await waitFor(() => sync.answers.length === 1)
  await waitFor(() => buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  await click(buttonNamed(row(container, 'a')!, 'Disconnect')!)
  await waitFor(() =>
    row(container, 'a')!.textContent.includes('Connect it again'),
  )
  await act(async () =>
    sync.answers[0]!({
      ingested: 10,
      more: true,
      cancelled: 1,
      auth_error: 'stale refusal',
    }),
  )
  await act(() => new Promise((done) => setTimeout(done, 20)))
  const disconnectedRow = row(container, 'a')!
  expect(buttonNamed(disconnectedRow, 'Stop')).toBeUndefined()
  expect(disconnectedRow.textContent).not.toContain('Syncing…')
  expect(disconnectedRow.textContent).not.toContain('10 messages saved')
  expect(disconnectedRow.textContent).not.toContain('1 event was cancelled.')
  expect(disconnectedRow.textContent).not.toContain(
    'There is more to fetch. Sync again.',
  )
  expect(disconnectedRow.textContent).not.toContain('Not synced:')
})

test('a Sync answering more after Revoke does not ask to Sync again', async () => {
  const sync = held()
  let grantStatus = 'active'
  const container = await open({
    life_grants: () => ({
      grants: [
        {
          source: 'gmail',
          status: grantStatus,
          scopes: [],
          stored_at: '1',
          share_with_workspace: true,
        },
      ],
    }),
    life_sync_inbox: sync.tool,
    life_revoke_grant: () => {
      grantStatus = 'revoked'
      return { grant: { source: 'gmail', status: 'revoked' } }
    },
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() => sync.answers.length === 1)
  await waitFor(() => buttonNamed(container, 'Sync')!.disabled)
  await click(buttonNamed(container, 'Revoke')!)
  await waitFor(() => buttonNamed(container, 'Sync') === undefined)
  await act(async () =>
    sync.answers[0]!({ more: true, cancelled: 1, auth_error: 'stale refusal' }),
  )
  await says(container, '1 event was cancelled.')
  expect(container.textContent).not.toContain(
    'There is more to fetch. Sync again.',
  )
  expect(container.textContent).not.toContain('Not synced:')
})

test.each(['before', 'during'])(
  'a Sync started %s Connect says nothing about the new token',
  async (order) => {
    const connect = held()
    const sync = held()
    let listed = 0
    const container = await open({
      jmap_connections: () => {
        listed += 1
        return { connections: [mailAccount('mail-example', 'healthy')] }
      },
      jmap_mailboxes_discover: inbox,
      jmap_connect: connect.tool,
      jmap_sync: sync.tool,
    })
    const press = async () => {
      await click(await waitFor(() => buttonNamed(container, 'Sync')))
      await waitFor(() => sync.answers.length === 1)
      await waitFor(
        () => buttonNamed(row(container, 'mail-example')!, 'Sync')!.disabled,
      )
    }
    const token = () =>
      container.querySelector<HTMLInputElement>('[aria-label="API token"]')!
    if (order === 'before') await press()
    await reconnect(container)
    await waitFor(() => connect.answers.length === 1 && token().disabled)
    if (order === 'during') await press()
    await act(async () => connect.answers[0]!({ connection: {} }))
    await waitFor(() => token().value === '')
    // The list is read again once the Sync has answered, which is how its
    // arrival is known.
    const before = listed
    await act(async () =>
      sync.answers[0]!({ auth_error: 'the old token was refused' }),
    )
    await waitFor(() => listed > before)
    await act(() => new Promise((done) => setTimeout(done, 20)))
    expect(container.textContent).not.toContain('Not synced:')
  },
)

test('a refused address Revoke and a refused Mint are both said', async () => {
  const revoke = held()
  const container = await open({
    life_aliases: () => ({
      domain: 'mail.example',
      aliases: [{ alias: 'alpha', counterparty: 'Alpha', status: 'active' }],
    }),
    life_revoke_alias: revoke.tool,
    life_mint_alias: refused(422, 'mint was refused'),
  })
  await click(await waitFor(() => buttonNamed(container, 'Revoke')))
  await waitFor(() => buttonNamed(container, 'Revoke')!.disabled)
  await type(container, 'Who this address is for', 'Beta')
  await click(buttonNamed(container, 'Mint')!)
  await says(container, 'mint was refused')
  await act(async () =>
    revoke.answers[0]!(refused(422, 'revoke was refused')()),
  )
  await says(container, 'revoke was refused')
  expect(container.textContent).toContain('mint was refused')
})

test('Revoke clears an earlier refused Mint', async () => {
  const container = await open({
    life_aliases: () => ({
      domain: 'mail.example',
      aliases: [{ alias: 'alpha', counterparty: 'Alpha', status: 'active' }],
    }),
    life_mint_alias: refused(422, 'mint was refused'),
    life_revoke_alias: () => ({}),
  })
  await waitFor(() => buttonNamed(container, 'Revoke'))
  await type(container, 'Who this address is for', 'Beta')
  await click(buttonNamed(container, 'Mint')!)
  await says(container, 'mint was refused')
  await click(buttonNamed(container, 'Revoke')!)
  expect(container.textContent).not.toContain('mint was refused')
})

test('a refused inbox Revoke and a refused Connect are both said', async () => {
  const container = await open(
    {
      life_grants: () => ({ grants: [synced('calendar')] }),
      life_revoke_grant: refused(422, 'revoke was refused'),
    },
    {
      routes: {
        'POST /api/chat/v1/connectors/google_calendar/connect': () =>
          problem(422, 'refused', 'connect was refused'),
      },
    },
  )
  await click(await waitFor(() => buttonNamed(container, 'Revoke')))
  await says(container, 'revoke was refused')
  await click(await waitFor(() => buttonNamed(container, 'Connect')))
  await says(container, 'connect was refused')
  expect(container.textContent).toContain('revoke was refused')
})

test("Sync on one account leaves another account's refused Disconnect", async () => {
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('a', 'healthy'), mailAccount('b', 'healthy')],
    }),
    jmap_disconnect: refused(422, 'disconnect a was refused'),
    jmap_sync: () => ({ cancelled: 1 }),
  })
  await click(
    buttonNamed(await waitFor(() => row(container, 'a')), 'Disconnect')!,
  )
  await says(container, 'disconnect a was refused')
  await click(buttonNamed(row(container, 'b')!, 'Sync')!)
  await says(container, '1 event was cancelled.')
  expect(container.textContent).toContain('disconnect a was refused')
})

test("Sync on one inbox leaves the other inbox's refused Revoke", async () => {
  const container = await open(
    {
      life_grants: () => ({
        grants: [synced('gmail'), synced('calendar')],
      }),
      life_revoke_grant: refused(422, 'revoke was refused'),
      life_sync_inbox: () => ({ cancelled: 1 }),
    },
    { calendar: 'connected' },
  )
  const inboxRow = (source: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!
  await click(await waitFor(() => buttonNamed(inboxRow('gmail'), 'Revoke')))
  await says(container, 'revoke was refused')
  await click(await waitFor(() => buttonNamed(inboxRow('calendar'), 'Sync')))
  await says(container, '1 event was cancelled.')
  expect(container.textContent).toContain('revoke was refused')
})

/** An item the server could not save, as it answers for one. */
let items = 0
const tooLarge = (title?: string, item_id = `item-${++items}`) => ({
  item_id,
  external_id: 'external-88',
  title,
  records: 300,
  limit: 256,
  error: 'raw server words',
})

const synced = (source: string) => ({
  source,
  status: 'active',
  scopes: [],
  stored_at: '1',
  share_with_workspace: true,
})

const unsavedNotice = (root: ParentNode) =>
  [...root.querySelectorAll('[role="alert"]')].find((alert) =>
    alert.textContent.includes('Syncing again will not save'),
  )

/** The panel as a tab holds it: leaving the tab unmounts it. */
function Tab({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setShown((was) => !was)}>
        Other tab
      </button>
      {shown && children}
    </>
  )
}

test('an item too large to save is named until it is dismissed', async () => {
  const container = await open({
    life_grants: () => ({ grants: [synced('gmail')] }),
    life_sync_inbox: () => ({
      skipped: 1,
      item_errors: [tooLarge('Quarterly report', 'item-77')],
    }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  const notice = await waitFor(() => unsavedNotice(container))
  expect(notice.textContent).toContain('1 message was too large to save:')
  expect(notice.textContent).toContain('Quarterly report')
  expect(notice.textContent).toContain('Syncing again will not save it.')
  expect(notice.textContent).toContain('Open it in Gmail to read it.')
  for (const internal of ['item-77', 'external-88', '256', '300', 'raw server'])
    expect(container.textContent).not.toContain(internal)
  await click(buttonNamed(notice, 'Dismiss')!)
  await waitFor(() => !unsavedNotice(container))
  expect(document.activeElement?.getAttribute('aria-label')).toBe('gmail')
})

test('each unsaved event is listed, with words for one without a title', async () => {
  const sync = held()
  const container = await open(
    {
      life_grants: () => ({ grants: [synced('calendar')] }),
      life_sync_inbox: sync.tool,
    },
    { calendar: 'connected' },
  )
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() => sync.answers.length === 1)
  await act(async () =>
    sync.answers[0]!({
      item_errors: [tooLarge('All hands'), tooLarge('  '), tooLarge()],
    }),
  )
  const notice = await waitFor(() => unsavedNotice(container))
  expect(notice.textContent).toContain('3 events were too large to save:')
  expect(
    [...notice.querySelectorAll('li')].map((item) => item.textContent),
  ).toEqual(['All hands', 'Untitled event', 'Untitled event'])
  expect(notice.textContent).toContain('Open them in your calendar app')
})

/** Presses Sync on a mail account and waits for the server to be asked. */
async function syncAccount(
  container: HTMLElement,
  sync: ReturnType<typeof held>,
  id = 'a',
) {
  const asked = sync.answers.length
  await click(
    await waitFor(() => {
      const button = buttonNamed(row(container, id) ?? container, 'Sync')
      return button && !button.disabled && button
    }),
  )
  await waitFor(() => sync.answers.length > asked)
}

const answerLast = (sync: ReturnType<typeof held>, answer: unknown) =>
  act(async () => sync.answers.at(-1)!(answer))

const listed = (container: ParentNode) =>
  [...(unsavedNotice(container)?.querySelectorAll('li') ?? [])].map(
    (item) => item.textContent,
  )

const oneAccount = () => ({ connections: [mailAccount('a', 'healthy')] })

test('later Syncs add to the list once each, and failed ones leave it', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: sync.tool,
  })
  await syncAccount(container, sync)
  await answerLast(sync, {
    more: true,
    skipped: 1,
    item_errors: [tooLarge('Big thread', 'big')],
  })
  await says(container, 'There is more to fetch. Sync again.')
  expect(unsavedNotice(container)!.textContent).toContain('your mail app')

  // Following that prompt keeps what was said, while the Sync runs and after.
  await syncAccount(container, sync)
  expect(listed(container)).toEqual(['Big thread'])
  await answerLast(sync, refused(422, 'sync was refused')())
  await says(container, 'sync was refused')
  expect(listed(container)).toEqual(['Big thread'])
  await syncAccount(container, sync)
  await answerLast(sync, { auth_error: 'the mail host refused the token' })
  await says(container, 'Not synced:')
  expect(listed(container)).toEqual(['Big thread'])

  await syncAccount(container, sync)
  await answerLast(sync, {
    skipped: 2,
    item_errors: [tooLarge('Big thread', 'big'), tooLarge('Bigger', 'bigger')],
  })
  await says(container, 'Bigger')
  expect(listed(container)).toEqual(['Big thread', 'Bigger'])
  expect(unsavedNotice(container)!.textContent).toContain('2 messages were')
  expect(container.textContent).not.toContain('could not be read')
})

test('what could not be read is counted, and a re-read is not counted twice', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: sync.tool,
  })
  const answer = async (body: unknown, words: string) => {
    await syncAccount(container, sync)
    await answerLast(sync, body)
    await says(container, words)
    await waitFor(() => !buttonNamed(container, 'Sync')!.disabled)
  }
  await answer(
    { skipped: 2, skipped_malformed: 1 },
    '3 messages could not be read and were not saved. Some may have been deleted from your mail account in the meantime.',
  )
  await answer(
    { skipped: 2, skipped_malformed: 1, resync_count: 1, cancelled: 1 },
    '1 event was cancelled.',
  )
  expect(container.textContent).toContain('3 messages could not be read')
  await answer(
    { skipped: 2, item_errors: [tooLarge('Big thread')] },
    '4 other messages could not be read',
  )
  expect(unsavedNotice(container)!.textContent).toContain(
    'Check your mail app for anything you expected to find here.',
  )
})

test('an unreadable event is said without names or a guess at why', async () => {
  const container = await open(
    {
      life_grants: () => ({ grants: [synced('calendar')] }),
      life_sync_inbox: () => ({ skipped: 1, item_errors: [] }),
    },
    { calendar: 'connected' },
  )
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await says(container, '1 event could not be read and was not saved.')
  expect(listed(container)).toEqual([])
  expect(container.textContent).not.toContain('deleted')
})

test('a long list shows the first five and the total until asked for all', async () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
  const container = await open({
    life_grants: () => ({ grants: [synced('gmail')] }),
    life_sync_inbox: () => ({
      skipped: 7,
      item_errors: names.map((name) => tooLarge(name)),
    }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await says(container, '7 messages were too large to save:')
  expect(listed(container)).toEqual(names.slice(0, 5))
  const all = buttonNamed(container, 'Show all 7')!
  expect(all.getAttribute('aria-expanded')).toBe('false')
  await click(all)
  await waitFor(() => listed(container).length === 7)
  await click(buttonNamed(container, 'Show fewer')!)
  await waitFor(() => listed(container).length === 5)
})

test('Dismiss leaves a running Sync to say what it could not save', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: sync.tool,
  })
  await syncAccount(container, sync)
  await answerLast(sync, { skipped: 1, item_errors: [tooLarge('First')] })
  await says(container, 'First')
  await syncAccount(container, sync)
  await click(buttonNamed(container, 'Dismiss')!)
  await waitFor(() => !unsavedNotice(container))
  await answerLast(sync, { skipped: 1, item_errors: [tooLarge('Second')] })
  await says(container, 'Second')
  expect(listed(container)).toEqual(['Second'])
})

test.each([
  ['done', () => ({}), []],
  ['refused', refused(422, 'disconnect was refused'), ['Big thread']],
])(
  'a Disconnect that is %s leaves the notice as it should be',
  async (_, disconnect, left) => {
    const sync = held()
    const container = await open({
      jmap_connections: oneAccount,
      jmap_sync: sync.tool,
      jmap_disconnect: disconnect,
    })
    await syncAccount(container, sync)
    await answerLast(sync, {
      skipped: 1,
      item_errors: [tooLarge('Big thread')],
    })
    await says(container, 'Big thread')
    // A Sync still running when it is disconnected brings nothing back.
    await syncAccount(container, sync)
    await click(buttonNamed(container, 'Disconnect')!)
    await waitFor(() => !buttonNamed(container, 'Disconnect')!.disabled)
    await answerLast(sync, {
      cancelled: 1,
      skipped: left.length,
      item_errors: left.map(() => tooLarge('Big thread', 'late')),
    })
    await waitFor(() => !buttonNamed(container, 'Sync')!.disabled)
    expect(listed(container)).toEqual(
      left.length ? ['Big thread', 'Big thread'] : [],
    )
  },
)

test.each([
  ['done', () => ({ grant: { source: 'gmail', status: 'revoked' } }), false],
  ['refused', refused(422, 'revoke was refused'), true],
])(
  'a Revoke that is %s leaves the notice as it should be',
  async (_, revoke, kept) => {
    const sync = held()
    const container = await open({
      life_grants: () => ({ grants: [synced('gmail')] }),
      life_sync_inbox: sync.tool,
      life_revoke_grant: revoke,
    })
    await click(await waitFor(() => buttonNamed(container, 'Sync')))
    await waitFor(() => sync.answers.length === 1)
    await answerLast(sync, { skipped: 1, item_errors: [tooLarge('Before')] })
    await says(container, 'Before')
    await click(await waitFor(() => buttonNamed(container, 'Sync')))
    await waitFor(() => sync.answers.length === 2)
    await waitFor(() => buttonNamed(container, 'Sync')!.disabled)
    await click(buttonNamed(container, 'Revoke')!)
    await waitFor(() => !buttonNamed(container, 'Revoke')!.disabled)
    await answerLast(sync, {
      cancelled: 1,
      skipped: 1,
      item_errors: [tooLarge('After')],
    })
    await says(container, '1 event was cancelled.')
    expect(listed(container)).toEqual(kept ? ['Before', 'After'] : [])
  },
)

test('another account for an inbox has its own list', async () => {
  let label = 'one@example.com'
  const container = await open(
    {
      life_grants: () => ({ grants: [synced('gmail')] }),
      life_sync_inbox: () => ({
        skipped: 1,
        item_errors: [tooLarge('From the first account')],
      }),
    },
    {
      Frame: Tab,
      routes: {
        'GET /api/chat/v1/connectors': () => ({
          providers: [
            { provider: 'gmail', status: 'connected', account: { label } },
          ],
        }),
      },
    },
  )
  const reopen = async () => {
    await click(buttonNamed(container, 'Other tab')!)
    await click(buttonNamed(container, 'Other tab')!)
  }
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await says(container, 'From the first account')
  label = 'two@example.com'
  await reopen()
  await says(container, 'two@example.com')
  expect(unsavedNotice(container)?.textContent).toBeUndefined()
  label = 'one@example.com'
  await reopen()
  await says(container, 'From the first account')
})

test('each mail account and each inbox has its own list', async () => {
  const container = await open(
    {
      jmap_connections: () => ({
        connections: [mailAccount('a', 'healthy'), mailAccount('b', 'healthy')],
      }),
      jmap_sync: () => ({ skipped: 1, item_errors: [tooLarge('Only in a')] }),
      life_grants: () => ({ grants: [synced('gmail'), synced('calendar')] }),
      life_sync_inbox: () => ({
        skipped: 1,
        item_errors: [tooLarge('Only in gmail')],
      }),
    },
    {
      // The same account name on both inboxes.
      routes: {
        'GET /api/chat/v1/connectors': () => ({
          providers: ['gmail', 'google_calendar'].map((provider) => ({
            provider,
            status: 'connected',
            account: { label: 'me@example.com' },
          })),
        }),
      },
    },
  )
  const inboxRow = (source: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!
  await click(
    await waitFor(() => buttonNamed(row(container, 'a') ?? container, 'Sync')),
  )
  await says(container, 'Only in a')
  expect(unsavedNotice(row(container, 'b')!)?.textContent).toBeUndefined()
  await click(await waitFor(() => buttonNamed(inboxRow('gmail'), 'Sync')))
  await says(container, 'Only in gmail')
  expect(unsavedNotice(inboxRow('calendar'))?.textContent).toBeUndefined()
})

test("one account's refused Sync and Not synced outlast the other's actions", async () => {
  let asked = 0
  const container = await open({
    jmap_connections: () => ({
      connections: [
        mailAccount('a', 'healthy'),
        mailAccount('b', 'healthy'),
        mailAccount('c', 'healthy'),
      ],
    }),
    jmap_sync: () =>
      [
        refused(422, 'sync a was refused')(),
        { auth_error: 'b token refused' },
        { cancelled: 1 },
      ][asked++],
    jmap_disconnect: () => ({}),
  })
  const press = async (id: string, action: string) =>
    click(
      await waitFor(() => {
        const button = buttonNamed(row(container, id) ?? container, action)
        return button && !button.disabled && button
      }),
    )
  await press('a', 'Sync')
  await says(container, 'sync a was refused')
  await press('b', 'Sync')
  await says(container, 'b token refused')
  await press('c', 'Sync')
  await says(container, '1 event was cancelled.')
  await press('c', 'Disconnect')
  await waitFor(
    () => !buttonNamed(row(container, 'c')!, 'Disconnect')!.disabled,
  )
  expect(row(container, 'a')!.textContent).toContain('sync a was refused')
  expect(row(container, 'b')!.textContent).toContain('b token refused')
})

test('a second refused Disconnect or address Revoke keeps the first said', async () => {
  const container = await open({
    life_aliases: () => ({
      domain: 'mail.example',
      aliases: [
        { alias: 'one', counterparty: 'One', status: 'active' },
        { alias: 'two', counterparty: 'Two', status: 'active' },
      ],
    }),
    life_revoke_alias: (input: unknown) =>
      refused(
        422,
        `${JSON.stringify(input).includes('one') ? 'one' : 'two'} revoke refused`,
      )(),
    jmap_connections: () => ({
      connections: [mailAccount('a', 'healthy'), mailAccount('b', 'healthy')],
    }),
    jmap_disconnect: (input: unknown) =>
      refused(
        422,
        `${JSON.stringify(input).includes('"a"') ? 'a' : 'b'} disconnect refused`,
      )(),
  })
  const press = async (id: string, action: string) =>
    click(
      await waitFor(() => {
        const found = row(container, id)
        const button = found && buttonNamed(found, action)
        return button && !button.disabled && button
      }),
    )
  await press('a', 'Disconnect')
  await says(container, 'a disconnect refused')
  await press('b', 'Disconnect')
  await says(container, 'b disconnect refused')
  expect(container.textContent).toContain('a disconnect refused')
  await press('one@mail.example', 'Revoke')
  await says(container, 'one revoke refused')
  await press('two@mail.example', 'Revoke')
  await says(container, 'two revoke refused')
  expect(container.textContent).toContain('one revoke refused')
})

test("one inbox's Not synced and refused Sync outlast the other's Revoke", async () => {
  const container = await open(
    {
      life_grants: () => ({
        grants: [synced('gmail'), synced('calendar')],
      }),
      life_sync_inbox: (input: unknown) =>
        JSON.stringify(input).includes('gmail')
          ? { auth_error: 'gmail token refused' }
          : refused(422, 'calendar sync refused')(),
      life_revoke_grant: () => ({}),
    },
    { calendar: 'connected' },
  )
  const inboxRow = (source: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!
  const press = async (source: string, action: string) =>
    click(
      await waitFor(() => {
        const button = buttonNamed(inboxRow(source), action)
        return button && !button.disabled && button
      }),
    )
  await press('gmail', 'Sync')
  await says(container, 'gmail token refused')
  await press('calendar', 'Sync')
  await says(container, 'calendar sync refused')
  expect(inboxRow('gmail').textContent).toContain('gmail token refused')
  await press('calendar', 'Revoke')
  await waitFor(() => !buttonNamed(inboxRow('calendar'), 'Revoke')!.disabled)
  expect(inboxRow('gmail').textContent).toContain('gmail token refused')
})

test.each([
  ['jmap_sync', 'Sync', 'Sync'],
  ['jmap_disconnect', 'Disconnect', 'Disconnect'],
])('%s on one account holds the same on the other', async (tool, action) => {
  const call = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('a', 'healthy'), mailAccount('b', 'healthy')],
    }),
    [tool]: call.tool,
  })
  await click(buttonNamed(await waitFor(() => row(container, 'a')), action)!)
  await waitFor(() => buttonNamed(row(container, 'b')!, action)!.disabled)
})

test.each([
  ['life_sync_inbox', 'Sync'],
  ['life_revoke_grant', 'Revoke'],
])('%s on one inbox holds the same on the other', async (tool, action) => {
  const call = held()
  const container = await open(
    {
      life_grants: () => ({
        grants: [synced('gmail'), synced('calendar')],
      }),
      [tool]: call.tool,
    },
    { calendar: 'connected' },
  )
  const inboxRow = (source: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!
  await click(await waitFor(() => buttonNamed(inboxRow('gmail'), action)))
  await waitFor(() => buttonNamed(inboxRow('calendar'), action)!.disabled)
})

test('Connect for one inbox holds Connect for the other', async () => {
  const container = await open(
    {},
    {
      routes: {
        'GET /api/chat/v1/connectors': () => ({
          providers: ['gmail', 'google_calendar'].map((provider) => ({
            provider,
            status: 'not_connected',
            account: null,
          })),
        }),
        'POST /api/chat/v1/connectors/gmail/connect': () =>
          new Promise<Response>(() => {}),
      },
    },
  )
  const connectButton = (source: string) =>
    buttonNamed(
      container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!,
      'Connect',
    )
  await click(await waitFor(() => connectButton('gmail')))
  await waitFor(() => connectButton('calendar')!.disabled)
})

test.each([
  ['nothing was left out', { item_errors: [], skipped: 0 }],
  ['records were only unchanged or deleted', { unchanged: 3, deleted: 2 }],
  ['the server does not say', {}],
])('no unsaved notice when %s', async (_, answer) => {
  const container = await open({
    life_grants: () => ({ grants: [synced('gmail')] }),
    life_sync_inbox: () => ({ ...answer, cancelled: 1 }),
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await says(container, '1 event was cancelled.')
  expect(unsavedNotice(container)?.textContent).toBeUndefined()
})

test('the unsaved notice outlasts another inbox and a closed tab', async () => {
  const gmail = held()
  const container = await open(
    {
      life_grants: () => ({
        grants: [synced('gmail'), synced('calendar')],
      }),
      life_sync_inbox: (input: unknown) =>
        JSON.stringify(input).includes('gmail')
          ? gmail.tool()
          : { cancelled: 1 },
    },
    { Frame: Tab, calendar: 'connected', gcTime: 0 },
  )
  const inboxRow = (source: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!
  await click(await waitFor(() => buttonNamed(inboxRow('gmail'), 'Sync')))
  await waitFor(() => gmail.answers.length === 1)
  // Answered while the tab is closed, with time for the client to drop what
  // it would not keep.
  const pause = () => act(() => new Promise((done) => setTimeout(done, 20)))
  await click(buttonNamed(container, 'Other tab')!)
  await pause()
  await act(async () =>
    gmail.answers[0]!({ item_errors: [tooLarge('Quarterly report')] }),
  )
  await pause()
  await click(buttonNamed(container, 'Other tab')!)
  await waitFor(() => unsavedNotice(container))
  await click(await waitFor(() => buttonNamed(inboxRow('calendar'), 'Sync')))
  await says(container, '1 event was cancelled.')
  expect(unsavedNotice(inboxRow('gmail'))?.textContent).toContain(
    'Quarterly report',
  )
  await click(buttonNamed(container, 'Other tab')!)
  expect(container.textContent).not.toContain('Quarterly report')
  await click(buttonNamed(container, 'Other tab')!)
  await waitFor(() => unsavedNotice(container))
})

test('Connect stays disabled when jmap_connections refresh fails, shows separate errors, and Try again reloads', async () => {
  let failList = false
  let findCalls = 0
  const container = await open({
    jmap_connections: () =>
      failList
        ? refused(500, 'connections refresh failed')()
        : { connections: [] },
    jmap_mailboxes_discover: () => {
      findCalls += 1
      if (findCalls === 1) failList = true
      if (findCalls === 2) return refused(422, 'mailbox search refused')()
      return inbox()
    },
    jmap_connect: () => ({ connection: {} }),
  })
  const form = await findMailboxes(container)
  await says(container, 'connections refresh failed')
  await tick(shareChoice(form)!)
  // Connect stays disabled while accounts list is in error.
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)

  // A separate error from Find mailboxes is not hidden behind accounts.error.
  await type(container, 'API token', 'other-token')
  await click(buttonNamed(form, 'Find mailboxes')!)
  await says(container, 'mailbox search refused')
  expect(container.textContent).toContain('connections refresh failed')

  // Clicking Try again reloads the list and clears the list error.
  failList = false
  await click(buttonNamed(container, 'Try again')!)
  await waitFor(
    () => !container.textContent.includes('connections refresh failed'),
  )
  await click(buttonNamed(form, 'Find mailboxes')!)
  await waitFor(() => buttonNamed(form, 'Connect'))
  await tick(shareChoice(form)!)
  await waitFor(() => !buttonNamed(form, 'Connect')!.disabled)
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(false)
})

test('switching inbox accounts while mounted clears the previous account status, errors, and consent', async () => {
  let label = 'one@example.com'
  const sync = held()
  function Refetch({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    return (
      <>
        <button
          type="button"
          onClick={() => {
            void client.invalidateQueries({ queryKey: ['life'] })
          }}
        >
          Refresh connectors
        </button>
        {children}
      </>
    )
  }
  const container = await open(
    {
      life_grants: () => ({ grants: [synced('gmail')] }),
      life_sync_inbox: sync.tool,
      life_revoke_grant: refused(422, 'revoke one refused'),
    },
    {
      Frame: Refetch,
      routes: {
        'GET /api/chat/v1/connectors': () => ({
          providers: [
            { provider: 'gmail', status: 'connected', account: { label } },
            {
              provider: 'google_calendar',
              status: 'connected',
              account: { label },
            },
          ],
        }),
      },
    },
  )
  const inboxRow = (source: string) =>
    container.querySelector<HTMLElement>(`[aria-label="${source}"]`)!

  // Tick consent on calendar for account one, and create sync + revoke state on gmail.
  await waitFor(() => shareChoice(inboxRow('calendar')))
  await tick(shareChoice(inboxRow('calendar'))!)
  await click(buttonNamed(inboxRow('gmail'), 'Sync')!)
  await waitFor(() => sync.answers.length === 1)
  await answerLast(sync, {
    auth_error: 'one token expired',
    cancelled: 2,
    more: true,
    item_errors: [tooLarge('Only on one')],
  })
  await says(container, 'Not synced: one token expired.')
  await click(buttonNamed(inboxRow('gmail'), 'Revoke')!)
  await says(container, 'revoke one refused')

  // Start an in-flight sync for account one, then switch connectors while mounted.
  await click(buttonNamed(inboxRow('gmail'), 'Sync')!)
  await waitFor(() => sync.answers.length === 2)
  label = 'two@example.com'
  await click(buttonNamed(container, 'Refresh connectors')!)
  await says(container, 'two@example.com')

  expect(inboxRow('gmail').textContent).not.toContain('Not synced:')
  expect(inboxRow('gmail').textContent).not.toContain('events were cancelled')
  expect(inboxRow('gmail').textContent).not.toContain('more to fetch')
  expect(inboxRow('gmail').textContent).not.toContain('revoke one refused')
  expect(unsavedNotice(inboxRow('gmail'))?.textContent).toBeUndefined()
  expect(ticked(shareChoice(inboxRow('calendar'))!)).toBe('false')

  // The in-flight sync started for account one must not appear on account two.
  await answerLast(sync, {
    auth_error: 'late one error',
    item_errors: [tooLarge('Late one item')],
  })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(inboxRow('gmail').textContent).not.toContain('late one error')
  expect(inboxRow('gmail').textContent).not.toContain('Late one item')
})

test('malformed, null, and non-integer sync answers never throw, hide notices, or invent items', async () => {
  const nullContainer = await open({
    life_grants: () => ({ grants: [synced('gmail')] }),
    life_sync_inbox: () => null,
  })
  await click(await waitFor(() => buttonNamed(nullContainer, 'Sync')))
  await waitFor(() => !buttonNamed(nullContainer, 'Sync')!.disabled)
  expect(nullContainer.querySelector('[role="alert"]')).toBeNull()
  expect(unsavedNotice(nullContainer)?.textContent).toBeUndefined()
  await cleanup()
  fake?.restore()

  const sync = held()
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: sync.tool,
  })

  // Non-integer / negative / string counts and non-object item_errors are ignored;
  // real items with blank/missing ids are each counted separately.
  await syncAccount(container, sync)
  await answerLast(sync, {
    skipped: 'bad',
    skipped_malformed: -2,
    cancelled: 1.5,
    item_errors: [
      null,
      42,
      'oops',
      [],
      { item_id: '', title: 'First blank id' },
      { item_id: '   ', title: 'Second blank id' },
      { item_id: '', title: 'Third blank id' },
    ],
  })
  await says(container, '3 messages were too large to save:')
  expect(listed(container)).toEqual([
    'First blank id',
    'Second blank id',
    'Third blank id',
  ])
  expect(container.textContent).not.toContain('could not be read')
  expect(container.textContent).not.toContain('NaN')
  expect(container.textContent).not.toContain('cancelled')

  // String skipped_malformed never string-concatenates into "002".
  await syncAccount(container, sync)
  await answerLast(sync, { skipped_malformed: '2' })
  await waitFor(() => !buttonNamed(container, 'Sync')!.disabled)
  expect(container.textContent).not.toContain('002')
  expect(container.textContent).not.toContain('could not be read')
})

test('untrusted sender, subject, and account names are isolated in bdi while joined text and multi-line errors stay intact', async () => {
  const container = await open(
    {
      life_aliases: () => ({
        domain: 'mail.example',
        aliases: [
          {
            alias: 'vendor',
            address: 'vendor@mail.example',
            counterparty: 'Acme\u202EInc',
            status: 'active',
          },
        ],
      }),
      life_gate_log: () => ({
        entries: [
          {
            row_id: 'g1',
            decided_at: '2026-12-27T00:00:00Z',
            title: 'Team update 👨‍👩‍👧‍👦 می‌خواهم',
            route: {
              class: 'mail',
              kind: 'email',
              item_id: 'i1',
              evidence: {},
            },
          },
        ],
      }),
      life_outbound_log: () => ({
        entries: [
          {
            row_id: 's1',
            sent_at: '2026-12-27T00:00:00Z',
            receipt: {
              to: 'recipient@mail.example',
              subject: 'Hello 👩‍💻',
            },
          },
        ],
      }),
      life_grants: () => ({ grants: [synced('gmail')] }),
      life_sync_inbox: () => ({
        auth_error: 'inbox line 1\ninbox line 2',
      }),
      jmap_connections: () => ({
        connections: [mailAccount('mail-acct', 'healthy')],
      }),
      jmap_sync: () => ({
        auth_error: 'bad token\nsecond line',
        item_errors: [{ item_id: 'm1', title: 'Big 🏳️‍🌈 subject' }],
      }),
      jmap_disconnect: refused(422, 'Could not save.\nCheck permissions.'),
    },
    {
      routes: {
        'GET /api/chat/v1/connectors': () => ({
          providers: [
            {
              provider: 'gmail',
              status: 'connected',
              account: { label: 'a@example.com' },
            },
            {
              provider: 'google_calendar',
              status: 'not_connected',
              account: null,
            },
          ],
        }),
      },
    },
  )
  await says(container, 'Team update 👨‍👩‍👧‍👦 می‌خواهم')
  expect(container.textContent).not.toContain('\\u200D')
  expect(container.textContent).not.toContain('\\u200C')
  expect(container.textContent).not.toContain('\\u000A')

  const gmailRow = container.querySelector<HTMLElement>('[aria-label="gmail"]')!
  await click(await waitFor(() => buttonNamed(gmailRow, 'Sync')))
  await says(container, 'Not synced: inbox line 1\ninbox line 2.')

  await click(
    await waitFor(() => buttonNamed(row(container, 'mail-acct')!, 'Sync')),
  )
  await says(container, 'Not synced: bad token\nsecond line.')
  expect(container.textContent).toContain('Big 🏳️‍🌈 subject')
  const mailAuthAlert = [
    ...row(container, 'mail-acct')!.querySelectorAll(
      '[data-slot="alert-description"]',
    ),
  ].find((desc) => desc.textContent.includes('Not synced: bad token'))
  expect(mailAuthAlert?.className).toContain('whitespace-pre-line')
  expect(mailAuthAlert?.className).toContain('break-words')
  expect(mailAuthAlert?.querySelector('bdi')?.textContent).toBe(
    'bad token\nsecond line',
  )

  await click(buttonNamed(container, 'Disconnect')!)
  await says(container, 'Could not save.\nCheck permissions.')

  const bdiTexts = [...container.querySelectorAll('bdi')].map(
    (node) => node.textContent,
  )
  expect(bdiTexts).toContain('vendor@mail.example')
  expect(bdiTexts).toContain('Acme\u202EInc')
  expect(bdiTexts).toContain('Team update 👨‍👩‍👧‍👦 می‌خواهم')
  expect(bdiTexts).toContain('Hello 👩‍💻')
  expect(bdiTexts).toContain('recipient@mail.example')
  expect(bdiTexts).toContain('Big 🏳️‍🌈 subject')
  expect(bdiTexts).toContain('a@example.com')
  expect(bdiTexts).toContain('mail-acct')
  expect(bdiTexts).toContain('inbox line 1\ninbox line 2')

  const descriptions = [
    ...container.querySelectorAll('[data-slot="alert-description"]'),
  ]
  expect(descriptions.length).toBeGreaterThan(0)
  for (const desc of descriptions) {
    expect(desc.className).toContain('min-w-0')
  }
  const serverErrors = descriptions.filter(
    (desc) =>
      desc.textContent.includes('Could not save.') ||
      desc.textContent.includes('Not synced:'),
  )
  expect(serverErrors.length).toBe(2)
  for (const desc of serverErrors) {
    expect(desc.className).toContain('whitespace-pre-line')
    expect(desc.className).toContain('break-words')
  }
})

test('Connect resets the submitted connection and keeps a draft that changed while Connect ran', async () => {
  const connect = held()
  const syncMail = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [
        mailAccount('mail-example', 'healthy'),
        mailAccount('other-example', 'healthy'),
      ],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: connect.tool,
    jmap_sync: (args) => {
      if (
        (args as { connection_id?: string }).connection_id === 'other-example'
      ) {
        return { skipped: 1, item_errors: [tooLarge('Other unsaved item')] }
      }
      return syncMail.tool()
    },
  })

  // Give other-example an unsaved notice and start a pre-Connect sync on mail-example.
  await click(
    await waitFor(() => {
      const otherRow = row(container, 'other-example')
      return otherRow ? buttonNamed(otherRow, 'Sync') : undefined
    }),
  )
  await says(row(container, 'other-example')!, 'Other unsaved item')
  await click(buttonNamed(row(container, 'mail-example')!, 'Sync')!)
  await waitFor(() => syncMail.answers.length === 1)

  // Start Connect for mail-example.
  const form = await findMailboxes(container, 'https://mail.example')
  await tick(shareChoice(form)!)
  await tick(await waitFor(() => replaceChoice(form)))
  await click(buttonNamed(form, 'Connect')!)
  await waitFor(() => connect.answers.length === 1)

  // Programmatically change the host input while Connect is pending.
  await type(container, 'JMAP host', 'https://other.example')
  expect(
    container.querySelector<HTMLInputElement>('[aria-label="JMAP host"]')!
      .value,
  ).toBe('https://other.example')

  await act(async () => connect.answers[0]!({ connection: {} }))
  await act(() => new Promise((done) => setTimeout(done, 20)))

  // The changed draft was NOT wiped, and other-example kept its unsaved notice.
  expect(
    container.querySelector<HTMLInputElement>('[aria-label="JMAP host"]')!
      .value,
  ).toBe('https://other.example')
  expect(row(container, 'other-example')!.textContent).toContain(
    'Other unsaved item',
  )

  // mail-example WAS reset, so its pre-Connect sync cannot write onto the new row.
  await answerLast(syncMail, {
    skipped: 1,
    item_errors: [tooLarge('Old mail-example item')],
  })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(row(container, 'mail-example')!.textContent).not.toContain(
    'Old mail-example item',
  )
})

test('a Sync started before Connect writes no unsaved notice onto the new account row', async () => {
  const connect = held()
  const sync = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: connect.tool,
    jmap_sync: sync.tool,
  })
  await click(await waitFor(() => buttonNamed(container, 'Sync')))
  await waitFor(() => sync.answers.length === 1)
  await reconnect(container)
  await waitFor(() => connect.answers.length === 1)
  await act(async () => connect.answers[0]!({ connection: {} }))
  await waitFor(
    () =>
      container.querySelector<HTMLInputElement>('[aria-label="API token"]')!
        .value === '',
  )
  await answerLast(sync, {
    skipped: 2,
    item_errors: [tooLarge('From old token')],
  })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(unsavedNotice(container)?.textContent).toBeUndefined()
  expect(container.textContent).not.toContain('From old token')
})

test('Outbound says Not sent on an empty answer and shows templates error', async () => {
  const container = await open({
    life_outbound_send: () => null,
  })
  await send(container)
  await says(container, 'Not sent.')
  await cleanup()
  fake?.restore()

  const missingTemplates = await open({
    life_outbound_templates: missing('life_outbound_templates'),
  })
  await says(
    missingTemplates,
    'Message templates are not available on this server.',
  )
})

test('checkboxes stay disabled while Allow or Connect is running', async () => {
  const allow = held()
  const connect = held()
  const container = await open({
    life_store_grant: allow.tool,
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: connect.tool,
  })
  const gmailRow = container.querySelector<HTMLElement>('[aria-label="gmail"]')!
  await waitFor(() => shareChoice(gmailRow))
  await tick(shareChoice(gmailRow)!)
  await click(buttonNamed(gmailRow, 'Allow')!)
  await waitFor(
    () =>
      allow.answers.length === 1 && buttonNamed(gmailRow, 'Allow')!.disabled,
  )
  expect(
    shareChoice(gmailRow)!
      .querySelector('[role="checkbox"]')!
      .getAttribute('aria-disabled'),
  ).toBe('true')
  await act(async () => allow.answers[0]!({ grant: synced('gmail') }))
  await waitFor(
    () =>
      !buttonNamed(gmailRow, 'Allow')!.disabled ||
      ticked(shareChoice(gmailRow)!) === 'false',
  )

  const form = await findMailboxes(container)
  await tick(shareChoice(form)!)
  await tick(await waitFor(() => replaceChoice(form)))
  await click(buttonNamed(form, 'Connect')!)
  await waitFor(
    () =>
      connect.answers.length === 1 &&
      form.querySelector<HTMLInputElement>('[aria-label="API token"]')!
        .disabled,
  )
  const boxes = [...form.querySelectorAll('[role="checkbox"]')]
  expect(boxes.length).toBe(3)
  for (const box of boxes) {
    expect(box.getAttribute('aria-disabled')).toBe('true')
  }
  await act(async () => connect.answers[0]!({ connection: {} }))
  await waitFor(
    () =>
      form.querySelector<HTMLInputElement>('[aria-label="API token"]')!
        .value === '',
  )
})

test('Arrivals explains when titles are hidden', async () => {
  const container = await open({
    life_gate_log: () => ({
      titles_unavailable_reason: 'shared_workspace',
      entries: [
        {
          row_id: 'g1',
          decided_at: '2026-12-27T00:00:00Z',
          title: null,
          route: {
            class: 'mail',
            kind: 'email',
            item_id: 'item-1',
            evidence: {},
          },
        },
      ],
    }),
  })
  await says(
    container,
    'Titles are hidden because everyone in this workspace can read this list.',
  )
})

test('MailRow has an accessible name, SyncNotes uses a polite live region, and Sync again stays hidden beside auth_error', async () => {
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: () => ({
      auth_error: 'token refused',
      more: true,
      cancelled: 1,
    }),
  })
  const mailRow = await waitFor(() => row(container, 'a'))
  expect(mailRow.getAttribute('aria-label')).toBe('a')
  const liveRegion = mailRow.querySelector(
    '[role="status"][aria-live="polite"]',
  )
  expect(liveRegion).not.toBeNull()

  await click(buttonNamed(mailRow, 'Sync')!)
  await says(container, 'Not synced: token refused.')
  expect(liveRegion!.textContent).toContain('1 event was cancelled.')
  expect(mailRow.textContent).not.toContain(
    'There is more to fetch. Sync again.',
  )
})

test('an address without an http or https host keeps Find mailboxes disabled', async () => {
  const container = await open({})
  const form = await mailForm(container)
  await type(container, 'API token', 'secret')
  for (const bad of ['mailto:user@example.com', 'ftp://mail.example']) {
    await type(container, 'JMAP host', bad)
    expect(buttonNamed(form, 'Find mailboxes')!.disabled).toBe(true)
  }
})

test('Aliases and Identity show query and mutation errors separately', async () => {
  const container = await open({
    life_aliases: refused(500, 'aliases list failed'),
    life_mint_alias: refused(422, 'mint failed'),
    life_agent_identity: refused(500, 'identity read failed'),
    life_set_agent_identity: refused(422, 'save failed'),
  })
  await says(container, 'aliases list failed')
  await says(container, 'identity read failed')

  await type(container, 'Who this address is for', 'Vendor')
  await click(buttonNamed(container, 'Mint')!)
  await says(container, 'mint failed')
  expect(container.textContent).toContain('aliases list failed')

  await type(container, 'Agent name', 'Nova')
  await type(container, 'Your name', 'Alex')
  await click(buttonNamed(container, 'Save')!)
  await says(container, 'save failed')
  expect(container.textContent).toContain('identity read failed')
})

test('MailRow hides a late auth_error once the account requires reconnect', async () => {
  let status = 'healthy'
  const sync = held()
  function Refetch({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    return (
      <>
        <button
          type="button"
          onClick={() => {
            void client.invalidateQueries({ queryKey: ['life'] })
          }}
        >
          Refresh accounts
        </button>
        {children}
      </>
    )
  }
  const container = await open(
    {
      jmap_connections: () => ({ connections: [mailAccount('a', status)] }),
      jmap_sync: sync.tool,
    },
    { Frame: Refetch },
  )
  await syncAccount(container, sync)
  status = 'reconnect_required'
  await click(buttonNamed(container, 'Refresh accounts')!)
  await says(container, 'Needs connecting again')
  await answerLast(sync, { auth_error: 'late auth error' })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(container.textContent).not.toContain('Not synced: late auth error.')
})

test('JMAP bearer_token never enters MutationCache or QueryCache for Find mailboxes or Connect', async () => {
  const secret = 'jmap-top-secret-token-999'
  const discover = held()
  const connect = held()
  const captured: { client?: QueryClient } = {}
  function CaptureClient({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured.client = client
    }, [client])
    return <>{children}</>
  }
  const assertNoSecret = () => {
    const queryDump = JSON.stringify(
      captured
        .client!.getQueryCache()
        .getAll()
        .map((q) => ({ key: q.queryKey, data: q.state.data })),
    )
    const mutationDump = JSON.stringify(
      captured
        .client!.getMutationCache()
        .getAll()
        .map((m) => ({
          key: m.options.mutationKey,
          vars: m.state.variables,
          data: m.state.data,
        })),
    )
    expect(queryDump).not.toContain(secret)
    expect(mutationDump).not.toContain(secret)
  }

  const container = await open(
    {
      jmap_mailboxes_discover: discover.tool,
      jmap_connect: connect.tool,
    },
    { Frame: CaptureClient },
  )
  const form = await mailForm(container)
  await type(container, 'JMAP host', 'https://mail.example')
  await type(container, 'API token', secret)

  // Find mailboxes: while running, on failure, and on success.
  await click(buttonNamed(form, 'Find mailboxes')!)
  await waitFor(() => discover.answers.length === 1)
  assertNoSecret()
  await act(async () => discover.answers[0]!(refused(401, 'bad token')()))
  await says(container, 'bad token')
  assertNoSecret()

  await click(buttonNamed(form, 'Find mailboxes')!)
  await waitFor(() => discover.answers.length === 2)
  assertNoSecret()
  await act(async () => discover.answers[1]!(inbox()))
  await says(container, 'Inbox')
  assertNoSecret()

  // Connect: while running, on failure (keeping error visible), and on success.
  await tick(shareChoice(form)!)
  await click(buttonNamed(form, 'Connect')!)
  await waitFor(() => connect.answers.length === 1)
  assertNoSecret()
  await act(async () => connect.answers[0]!(refused(422, 'connect failed')()))
  await says(container, 'connect failed')
  assertNoSecret()

  await click(buttonNamed(form, 'Connect')!)
  await waitFor(() => connect.answers.length === 2)
  assertNoSecret()
  await act(async () => connect.answers[1]!({ connection: {} }))
  await waitFor(
    () =>
      container.querySelector<HTMLInputElement>('[aria-label="API token"]')!
        .value === '',
  )
  assertNoSecret()
  // Also remains absent after unmounting the panel (D1b).
  await cleanup()
  assertNoSecret()
})

test('account switch clears Life caches and blocks late writes, while same-person re-login keeps unsaved notices', async () => {
  const ALICE_KEY = `sha256:${'a'.repeat(64)}`
  const BOB_KEY = `sha256:${'b'.repeat(64)}`
  let session = {
    schema: 'theorem.chat.bootstrap.v1',
    tenantId: 't-shared',
    csrfToken: 'csrf-alice-1',
    principalId: 'alice-cred-1',
    personKey: ALICE_KEY,
    projects: { items: [] },
  }
  const lateSync = held()
  let syncCount = 0
  const captured: { client?: QueryClient } = {}
  function CaptureClient({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured.client = client
    }, [client])
    return <>{children}</>
  }
  const container = await open(
    {
      jmap_connections: () => ({
        connections: [mailAccount('api-fastmail-com', 'healthy')],
      }),
      jmap_sync: () => {
        syncCount += 1
        if (syncCount === 1) {
          return {
            skipped: 1,
            item_errors: [tooLarge('Alice private subject', 'a-1')],
          }
        }
        return lateSync.tool()
      },
    },
    {
      Frame: CaptureClient,
      routes: {
        'GET /api/chat/v1/bootstrap': () => session,
      },
    },
  )

  await click(
    buttonNamed(
      await waitFor(() => row(container, 'api-fastmail-com')),
      'Sync',
    )!,
  )
  await says(container, 'Alice private subject')

  // Same person signs in again with a rotated principalId and the same personKey:
  // unsaved list must stay intact.
  session = {
    ...session,
    csrfToken: 'csrf-alice-2',
    principalId: 'alice-cred-2',
  }
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(row(container, 'api-fastmail-com')!.textContent).toContain(
    'Alice private subject',
  )

  // Start a second sync for Alice that will answer late after Bob signs in.
  await click(buttonNamed(row(container, 'api-fastmail-com')!, 'Sync')!)
  await waitFor(() => lateSync.answers.length === 1)

  // Switch to Bob in another tab and return focus here.
  session = {
    schema: 'theorem.chat.bootstrap.v1',
    tenantId: 't-shared',
    csrfToken: 'csrf-bob-1',
    principalId: 'bob-cred-1',
    personKey: BOB_KEY,
    projects: { items: [] },
  }
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await says(container, 'The signed-in account changed.')
  await waitFor(() => row(container, 'api-fastmail-com'))
  expect(container.textContent).not.toContain('Alice private subject')

  // Alice's cache entries must have been removed.
  const aliceKeysBeforeLate = captured
    .client!.getQueryCache()
    .getAll()
    .filter((q) => JSON.stringify(q.queryKey).includes(ALICE_KEY))
  expect(aliceKeysBeforeLate.length).toBe(0)

  // Resolve Alice's late sync: must NOT leak onto Bob's screen or Bob's cache keys.
  await answerLast(lateSync, {
    skipped: 1,
    item_errors: [tooLarge('Alice late secret', 'a-2')],
  })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(container.textContent).not.toContain('Alice late secret')
  const bobCacheDump = JSON.stringify(
    captured
      .client!.getQueryCache()
      .getAll()
      .filter((q) => JSON.stringify(q.queryKey).includes(BOB_KEY))
      .map((q) => q.state.data),
  )
  expect(bobCacheDump).not.toContain('Alice late secret')
  expect(bobCacheDump).not.toContain('Alice private subject')
})

test('more_to_fetch reads as not finished, unknown status stays readable, and sync never starts on its own', async () => {
  let syncCalls = 0
  const container = await open({
    jmap_connections: () => ({
      connections: [
        mailAccount('long-box', 'more_to_fetch'),
        mailAccount('custom-box', 'rate_limited'),
      ],
    }),
    jmap_sync: () => {
      syncCalls += 1
      return { ingested: 1, more: false }
    },
  })
  const longRow = await waitFor(() => row(container, 'long-box'))
  expect(longRow.textContent).toContain('Not finished: there is more to fetch')
  expect(longRow.textContent).not.toContain('Working')
  expect(longRow.textContent).not.toContain('more_to_fetch')
  expect(longRow.querySelector('[role="alert"]')).toBeNull()
  expect(buttonNamed(longRow, 'Sync')).toBeDefined()

  const customRow = row(container, 'custom-box')!
  expect(customRow.textContent).toContain('Rate limited')
  expect(customRow.textContent).not.toContain('rate_limited')

  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(syncCalls).toBe(0)
})

test('Sync keeps calling while more is true, shows running saved count, and accumulates skipped notices', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('a', 'more_to_fetch')],
    }),
    jmap_sync: sync.tool,
  })
  await syncAccount(container, sync)
  expect(row(container, 'a')!.textContent).toContain('Syncing…')
  expect(buttonNamed(row(container, 'a')!, 'Stop')).toBeDefined()

  await answerLast(sync, {
    ingested: 20,
    updated: 5,
    more: true,
    skipped: 1,
    item_errors: [tooLarge('First huge', 'id-1')],
  })
  await waitFor(() => sync.answers.length === 2)
  expect(row(container, 'a')!.textContent).toContain(
    'Syncing… 25 messages saved so far.',
  )
  expect(listed(container)).toEqual(['First huge'])

  await answerLast(sync, {
    ingested: 10,
    updated: 0,
    more: false,
    skipped: 1,
    item_errors: [tooLarge('Second huge', 'id-2')],
  })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  expect(sync.answers.length).toBe(2)
  expect(buttonNamed(row(container, 'a')!, 'Stop')).toBeUndefined()
  expect(row(container, 'a')!.textContent).toContain('35 messages saved.')
  expect(row(container, 'a')!.textContent).not.toContain(
    'There is more to fetch. Sync again.',
  )
  expect(listed(container)).toEqual(['First huge', 'Second huge'])
})

test('Stop ends a multi-call sync after the current call and leaves Sync again when more remains', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: sync.tool,
  })
  await syncAccount(container, sync)
  await answerLast(sync, { ingested: 12, more: true })
  await waitFor(() => sync.answers.length === 2)

  await click(buttonNamed(row(container, 'a')!, 'Stop')!)
  await says(
    row(container, 'a')!,
    'Stopping after this batch… 12 messages saved so far.',
  )
  await answerLast(sync, { ingested: 8, more: true })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))

  expect(sync.answers.length).toBe(2)
  expect(row(container, 'a')!.textContent).toContain(
    'Sync stopped. 20 messages saved.',
  )
  expect(row(container, 'a')!.textContent).toContain(
    'There is more to fetch. Sync again.',
  )
})

test('a multi-call sync stops on an error, a sign-in error, or an answer that saved nothing new', async () => {
  // 1. Stops on error after first batch and keeps accumulated skipped notice.
  const errSync = held()
  const c1 = await open({
    jmap_connections: oneAccount,
    jmap_sync: errSync.tool,
  })
  await syncAccount(c1, errSync)
  await answerLast(errSync, {
    ingested: 15,
    more: true,
    item_errors: [tooLarge('Before error', 'e1')],
  })
  await waitFor(() => errSync.answers.length === 2)
  await answerLast(errSync, refused(500, 'host unreachable')())
  await says(c1, 'host unreachable')
  expect(errSync.answers.length).toBe(2)
  expect(listed(c1)).toEqual(['Before error'])
  await cleanup()
  fake?.restore()

  // 2. Stops on sign-in error even if more: true is also set.
  let authCalls = 0
  const c2 = await open({
    jmap_connections: oneAccount,
    jmap_sync: () => {
      authCalls += 1
      return { ingested: 5, more: true, auth_error: 'token expired' }
    },
  })
  await click(buttonNamed(await waitFor(() => row(c2, 'a')), 'Sync')!)
  await says(c2, 'Not synced: token expired.')
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(authCalls).toBe(1)
  await cleanup()
  fake?.restore()

  // 3. Stops when an answer saved nothing new and still says more: true.
  let zeroCalls = 0
  const c3 = await open({
    jmap_connections: oneAccount,
    jmap_sync: () => {
      zeroCalls += 1
      return zeroCalls === 1
        ? { ingested: 10, updated: 0, more: true }
        : { ingested: 0, updated: 0, more: true }
    },
  })
  await click(buttonNamed(await waitFor(() => row(c3, 'a')), 'Sync')!)
  await says(c3, 'There is more to fetch. Sync again.')
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(zeroCalls).toBe(2)
  expect(row(c3, 'a')!.textContent).toContain('10 messages saved.')
})

test('a multi-call sync stops after 50 calls and asks to sync again', async () => {
  let calls = 0
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: () => {
      calls += 1
      return { ingested: 1, more: true }
    },
  })
  await click(buttonNamed(await waitFor(() => row(container, 'a')), 'Sync')!)
  await says(container, 'There is more to fetch. Sync again.')
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  expect(calls).toBe(50)
  expect(row(container, 'a')!.textContent).toContain('50 messages saved.')
})

test('a multi-call sync stops on account switch, changed or removed connection, or panel closing', async () => {
  // 1. Panel closing (unmount) stops after current call.
  const closeSync = held()
  const c1 = await open(
    { jmap_connections: oneAccount, jmap_sync: closeSync.tool },
    { Frame: Tab },
  )
  await syncAccount(c1, closeSync)
  await click(buttonNamed(c1, 'Other tab')!)
  await answerLast(closeSync, { ingested: 10, more: true })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(closeSync.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 2. Changed connection (mailboxes changed) stops before next call.
  let mailboxes = ['inbox']
  const changeSync = held()
  function Refetch({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    return (
      <>
        <button
          type="button"
          onClick={() => {
            void client.invalidateQueries({ queryKey: ['life'] })
            void client.invalidateQueries({
              queryKey: ['session', 'bootstrap'],
            })
          }}
        >
          Refresh state
        </button>
        {children}
      </>
    )
  }
  const c2 = await open(
    {
      jmap_connections: () => ({
        connections: [
          { ...mailAccount('a', 'healthy'), mailbox_ids: mailboxes },
        ],
      }),
      jmap_sync: changeSync.tool,
    },
    { Frame: Refetch },
  )
  await syncAccount(c2, changeSync)
  mailboxes = ['inbox', 'archive']
  await click(buttonNamed(c2, 'Refresh state')!)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  await answerLast(changeSync, { ingested: 10, more: true })
  await waitFor(() => !buttonNamed(row(c2, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(changeSync.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 3. Removed connection stops before next call.
  let presentAccounts = [mailAccount('a', 'healthy')]
  const removeSync = held()
  const c3 = await open(
    {
      jmap_connections: () => ({ connections: presentAccounts }),
      jmap_sync: removeSync.tool,
    },
    { Frame: Refetch },
  )
  await syncAccount(c3, removeSync)
  presentAccounts = []
  await click(buttonNamed(c3, 'Refresh state')!)
  await waitFor(() => !row(c3, 'a'))
  await answerLast(removeSync, { ingested: 10, more: true })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(removeSync.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 4. Account (tenant) switch stops before next call.
  let tenant = 'tenant-1'
  const switchSync = held()
  const c4 = await open(
    { jmap_connections: oneAccount, jmap_sync: switchSync.tool },
    {
      Frame: Refetch,
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: tenant,
          csrfToken: 'csrf-fixture',
          principalId: 'p',
          projects: { items: [] },
        }),
      },
    },
  )
  await syncAccount(c4, switchSync)
  tenant = 'tenant-2'
  window.dispatchEvent(new Event('pagehide'))
  await click(buttonNamed(c4, 'Refresh state')!)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  await answerLast(switchSync, { ingested: 10, more: true })
  await waitFor(() => !buttonNamed(row(c4, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(switchSync.answers.length).toBe(1)
})

test('only one sync runs at a time per account and older servers without saved counts behave as before', async () => {
  const sync = held()
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: sync.tool,
  })
  const syncBtn = buttonNamed(await waitFor(() => row(container, 'a')), 'Sync')!
  await click(syncBtn)
  await click(syncBtn)
  await waitFor(() => sync.answers.length === 1)
  expect(sync.answers.length).toBe(1)

  // Older server sends `{ more: true }` with no ingested/updated fields.
  await answerLast(sync, { more: true })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(sync.answers.length).toBe(1)
  expect(row(container, 'a')!.textContent).toContain(
    'There is more to fetch. Sync again.',
  )
  expect(row(container, 'a')!.textContent).not.toContain('saved')
})

test('reopening the panel during an in-flight sync shows progress and Stop, and Stop stops further batches', async () => {
  const sync = held()
  const container = await open(
    { jmap_connections: oneAccount, jmap_sync: sync.tool },
    { Frame: Tab },
  )
  await syncAccount(container, sync)
  await answerLast(sync, { ingested: 10, more: true })
  await waitFor(() => sync.answers.length === 2)

  // Close the panel and reopen it while batch 2 is still in flight.
  await click(buttonNamed(container, 'Other tab')!)
  expect(row(container, 'a')).toBeUndefined()
  await click(buttonNamed(container, 'Other tab')!)

  const reopened = await waitFor(() => row(container, 'a'))
  expect(buttonNamed(reopened, 'Sync')!.disabled).toBe(true)
  expect(buttonNamed(reopened, 'Stop')).toBeDefined()
  expect(buttonNamed(reopened, 'Stop')!.disabled).toBe(false)
  expect(reopened.textContent).toContain('Syncing… 10 messages saved so far.')

  // Pressing Stop in the reopened panel ends the run after batch 2.
  await click(buttonNamed(reopened, 'Stop')!)
  await says(reopened, 'Stopping after this batch… 10 messages saved so far.')
  await answerLast(sync, { ingested: 5, more: true })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))

  expect(sync.answers.length).toBe(2)
  expect(row(container, 'a')!.textContent).toContain(
    'Sync stopped. 15 messages saved.',
  )
  expect(row(container, 'a')!.textContent).toContain(
    'There is more to fetch. Sync again.',
  )
})

test('pre-batch bootstrap check stops on principal switch, other-tab tenant switch, or bootstrap failure, and passes MutationGuard', async () => {
  // 1. Same-tenant principal switch without local query invalidation.
  let principal = 'alice'
  const s1 = held()
  const c1 = await open(
    { jmap_connections: oneAccount, jmap_sync: s1.tool },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-same',
          csrfToken: 'csrf-fixture',
          principalId: principal,
          projects: { items: [] },
        }),
      },
    },
  )
  await syncAccount(c1, s1)
  principal = 'bob'
  await answerLast(s1, { ingested: 10, more: true })
  await says(c1, 'The signed-in account changed.')
  await waitFor(() => !buttonNamed(row(c1, 'a')!, 'Sync')!.disabled)
  expect(s1.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 2. Other-tab tenant switch without local pagehide or query invalidation.
  let tenant = 't-one'
  const s2 = held()
  const c2 = await open(
    { jmap_connections: oneAccount, jmap_sync: s2.tool },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: tenant,
          csrfToken: 'csrf-fixture',
          principalId: 'alice',
          projects: { items: [] },
        }),
      },
    },
  )
  await syncAccount(c2, s2)
  tenant = 't-two'
  await answerLast(s2, { ingested: 10, more: true })
  await says(c2, 'The signed-in account changed.')
  await waitFor(() => !buttonNamed(row(c2, 'a')!, 'Sync')!.disabled)
  expect(s2.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 3. Fresh bootstrap failure before batch 2 stops with its own short message.
  let failBootstrap = false
  const s3 = held()
  const c3 = await open(
    { jmap_connections: oneAccount, jmap_sync: s3.tool },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => {
          if (failBootstrap) return problem(503, 'unavailable', 'auth down')
          return {
            schema: 'theorem.chat.bootstrap.v1',
            tenantId: 't-one',
            csrfToken: 'csrf-fixture',
            principalId: 'alice',
            projects: { items: [] },
          }
        },
      },
    },
  )
  await syncAccount(c3, s3)
  failBootstrap = true
  await answerLast(s3, { ingested: 10, more: true })
  await says(c3, 'Stopped: could not verify your sign-in.')
  await waitFor(() => !buttonNamed(row(c3, 'a')!, 'Sync')!.disabled)
  expect(s3.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 4. MutationGuard blocks a 403 CSRF retry if the signed-in person changed.
  let guardPrincipal = 'alice'
  let syncAttempts = 0
  const c4 = await open(
    {
      jmap_connections: oneAccount,
      jmap_sync: () => {
        syncAttempts += 1
        guardPrincipal = 'bob'
        return problem(403, 'csrf_invalid', 'stale csrf')
      },
    },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-one',
          csrfToken: `csrf-${guardPrincipal}`,
          principalId: guardPrincipal,
          projects: { items: [] },
        }),
      },
    },
  )
  await click(buttonNamed(await waitFor(() => row(c4, 'a')), 'Sync')!)
  await says(c4, 'The signed-in account changed.')
  expect(c4.textContent).not.toMatch(/canvas/i)
  expect(syncAttempts).toBe(1)
})

test('pre-batch fresh jmap_connections read stops on remote disconnect, auth_refused, or list failure', async () => {
  // 1. Remote disconnect in another window without local query invalidation.
  let status = 'healthy'
  const s1 = held()
  const c1 = await open({
    jmap_connections: () => ({ connections: [mailAccount('a', status)] }),
    jmap_sync: s1.tool,
  })
  await syncAccount(c1, s1)
  status = 'disconnected'
  await answerLast(s1, { ingested: 10, more: true })
  await says(c1, 'Disconnected')
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(s1.answers.length).toBe(1)
  await cleanup()
  fake?.restore()

  // 2. Fresh row reporting auth_refused stops before batch 2.
  let authStatus = 'auth_refused'
  const s2 = held()
  const c2 = await open({
    jmap_connections: () => ({ connections: [mailAccount('a', authStatus)] }),
    jmap_sync: s2.tool,
  })
  await syncAccount(c2, s2)
  await answerLast(s2, { ingested: 10, more: true })
  await waitFor(() => !buttonNamed(row(c2, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(s2.answers.length).toBe(1)
  authStatus = 'healthy'
  await cleanup()
  fake?.restore()

  // 3. Fresh jmap_connections failure before batch 2 stops with its own short message.
  let failList = false
  const s3 = held()
  const c3 = await open({
    jmap_connections: () => {
      if (failList) return refused(500, 'connections unavailable')()
      return { connections: [mailAccount('a', 'healthy')] }
    },
    jmap_sync: s3.tool,
  })
  await syncAccount(c3, s3)
  failList = true
  await answerLast(s3, { ingested: 10, more: true })
  await says(c3, 'Stopped: could not check this mail account.')
  await waitFor(() => !buttonNamed(row(c3, 'a')!, 'Sync')!.disabled)
  expect(s3.answers.length).toBe(1)
})

test('a failed or timed-out mail sync batch still refreshes mail accounts and arrivals', async () => {
  let status = 'connected'
  let arrivals: Array<{
    row_id: string
    decided_at: string
    title: string
    route: { class: string; kind: string; item_id: string; evidence: object }
  }> = []
  const container = await open({
    jmap_connections: () => ({ connections: [mailAccount('a', status)] }),
    life_gate_log: () => ({ entries: arrivals }),
    jmap_sync: () => {
      status = 'more_to_fetch'
      arrivals = [
        {
          row_id: 'g-partial',
          decided_at: '2026-12-27T00:00:00Z',
          title: 'Saved before timeout',
          route: {
            class: 'mail',
            kind: 'email',
            item_id: 'i-partial',
            evidence: {},
          },
        },
      ]
      return refused(504, 'gateway timed out')()
    },
  })
  await says(container, 'Connected, not synced yet')
  await click(buttonNamed(row(container, 'a')!, 'Sync')!)
  await says(container, 'gateway timed out')
  await says(container, 'Not finished: there is more to fetch')
  await says(container, 'Saved before timeout')
})

test('a second Sync press while the server is still syncing shows a calm note instead of an error', async () => {
  const c1 = await open({
    jmap_connections: oneAccount,
    jmap_sync: refused(
      400,
      'jmap_sync: sync_in_progress: a sync of this source is already running in this workspace, so nothing was read or written; try again when it finishes',
    ),
  })
  await click(buttonNamed(await waitFor(() => row(c1, 'a')), 'Sync')!)
  await says(
    c1,
    'A sync is already running for this account. Try again in a moment.',
  )
  expect(row(c1, 'a')!.querySelector('[role="alert"]')).toBeNull()
  await cleanup()
  fake?.restore()

  const c2 = await open({
    jmap_connections: oneAccount,
    jmap_sync: () =>
      new Response(
        JSON.stringify({
          ok: false,
          refusal: { code: 'sync_in_progress', message: 'busy' },
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
  })
  await click(buttonNamed(await waitFor(() => row(c2, 'a')), 'Sync')!)
  await says(
    c2,
    'A sync is already running for this account. Try again in a moment.',
  )
  expect(row(c2, 'a')!.querySelector('[role="alert"]')).toBeNull()
})

test('a page that saves nothing still advances when next_cursor.token changes, without showing or retaining the token', async () => {
  let calls = 0
  const captured: { client?: QueryClient } = {}
  function CaptureClient({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured.client = client
    }, [client])
    return <>{children}</>
  }
  const container = await open(
    {
      jmap_connections: oneAccount,
      jmap_sync: () => {
        calls += 1
        if (calls === 1) {
          return {
            ingested: 0,
            updated: 0,
            more: true,
            next_cursor: { token: 'opaque-cursor-1' },
          }
        }
        if (calls === 2) {
          return {
            ingested: 0,
            updated: 0,
            more: true,
            next_cursor: { token: 'opaque-cursor-2' },
          }
        }
        return {
          ingested: 4,
          updated: 0,
          more: false,
          next_cursor: { token: 'opaque-cursor-3' },
        }
      },
    },
    { Frame: CaptureClient },
  )
  await click(buttonNamed(await waitFor(() => row(container, 'a')), 'Sync')!)
  await says(container, '4 messages saved.')
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  expect(calls).toBe(3)
  expect(container.textContent).not.toContain('opaque-cursor-')
  const cachedQueries = JSON.stringify(
    captured
      .client!.getQueryCache()
      .getAll()
      .map((q) => q.state.data),
  )
  const cachedMutations = JSON.stringify(
    captured
      .client!.getMutationCache()
      .getAll()
      .map((m) => m.state.data),
  )
  expect(cachedQueries).not.toContain('opaque-cursor-')
  expect(cachedMutations).not.toContain('opaque-cursor-')
})

test('a sync stops when nothing is saved and next_cursor.token stands still', async () => {
  let calls = 0
  const captured: { client?: QueryClient } = {}
  function CaptureClient({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured.client = client
    }, [client])
    return <>{children}</>
  }
  const container = await open(
    {
      jmap_connections: oneAccount,
      jmap_sync: () => {
        calls += 1
        return {
          ingested: 0,
          updated: 0,
          more: true,
          next_cursor: { token: 'opaque-stuck-token' },
        }
      },
    },
    { Frame: CaptureClient },
  )
  await click(buttonNamed(await waitFor(() => row(container, 'a')), 'Sync')!)
  await says(container, 'There is more to fetch. Sync again.')
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(calls).toBe(2)
  expect(container.textContent).not.toContain('opaque-stuck-token')
  const cachedQueries = JSON.stringify(
    captured
      .client!.getQueryCache()
      .getAll()
      .map((q) => q.state.data),
  )
  const cachedMutations = JSON.stringify(
    captured
      .client!.getMutationCache()
      .getAll()
      .map((m) => m.state.data),
  )
  expect(cachedQueries).not.toContain('opaque-stuck-token')
  expect(cachedMutations).not.toContain('opaque-stuck-token')
})

test('a sync stops when cursor_persisted is false or connection_changed_during_sync is true', async () => {
  let unpersistedCalls = 0
  const c1 = await open({
    jmap_connections: oneAccount,
    jmap_sync: () => {
      unpersistedCalls += 1
      return {
        ingested: 10,
        more: true,
        next_cursor: { token: `tok-${unpersistedCalls}` },
        cursor_persisted: false,
      }
    },
  })
  await click(buttonNamed(await waitFor(() => row(c1, 'a')), 'Sync')!)
  await says(c1, 'There is more to fetch. Sync again.')
  await waitFor(() => !buttonNamed(row(c1, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(unpersistedCalls).toBe(1)
  expect(row(c1, 'a')!.textContent).toContain('10 messages saved.')
  await cleanup()
  fake?.restore()

  let changedCalls = 0
  const c2 = await open({
    jmap_connections: oneAccount,
    jmap_sync: () => {
      changedCalls += 1
      return {
        ingested: 10,
        more: true,
        next_cursor: { token: `tok-${changedCalls}` },
        connection_changed_during_sync: true,
      }
    },
  })
  await click(buttonNamed(await waitFor(() => row(c2, 'a')), 'Sync')!)
  await says(c2, 'There is more to fetch. Sync again.')
  await waitFor(() => !buttonNamed(row(c2, 'a')!, 'Sync')!.disabled)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(changedCalls).toBe(1)
  expect(row(c2, 'a')!.textContent).toContain('10 messages saved.')
})

test('account switch while a batch runs (more: true and more: false) clears Alice caches and leaks nothing to Bob', async () => {
  const ALICE_KEY = `sha256:${'a'.repeat(64)}`
  const BOB_KEY = `sha256:${'b'.repeat(64)}`
  const makeSession = (who: 'alice' | 'bob') => ({
    schema: 'theorem.chat.bootstrap.v1',
    tenantId: 't-shared',
    csrfToken: `csrf-${who}`,
    principalId: `${who}-cred`,
    personKey: who === 'alice' ? ALICE_KEY : BOB_KEY,
    projects: { items: [] },
  })

  // Case 1 (D2, more: true): Bob signs in before batch 2 runs.
  let active = makeSession('alice')
  const s1 = held()
  const captured1: { client?: QueryClient } = {}
  function Capture1({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured1.client = client
    }, [client])
    return <>{children}</>
  }
  const c1 = await open(
    {
      jmap_connections: () => ({
        connections: [mailAccount('api-fastmail-com', 'healthy')],
      }),
      jmap_sync: s1.tool,
    },
    {
      Frame: Capture1,
      routes: { 'GET /api/chat/v1/bootstrap': () => active },
    },
  )
  await syncAccount(c1, s1, 'api-fastmail-com')
  active = makeSession('bob')
  await answerLast(s1, {
    ingested: 10,
    more: true,
    skipped: 1,
    item_errors: [tooLarge('Alice private title', 'a-more-true')],
  })
  await says(c1, 'The signed-in account changed.')
  await waitFor(() => row(c1, 'api-fastmail-com'))
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(s1.answers.length).toBe(1)
  expect(c1.textContent).not.toContain('Alice private title')
  expect(c1.textContent).not.toContain('10 messages saved')
  expect(c1.textContent).not.toMatch(/canvas/i)
  expect(
    captured1
      .client!.getQueryCache()
      .getAll()
      .filter((q) => JSON.stringify(q.queryKey).includes(ALICE_KEY)).length,
  ).toBe(0)
  await cleanup()
  fake?.restore()

  // Case 2 (more: false + earlier person's late answer): Bob signs in while batch 1 is in flight.
  active = makeSession('alice')
  const s2 = held()
  const captured2: { client?: QueryClient } = {}
  function Capture2({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured2.client = client
    }, [client])
    return <>{children}</>
  }
  const c2 = await open(
    {
      jmap_connections: () => ({
        connections: [mailAccount('api-fastmail-com', 'healthy')],
      }),
      jmap_sync: s2.tool,
    },
    {
      Frame: Capture2,
      routes: { 'GET /api/chat/v1/bootstrap': () => active },
    },
  )
  await syncAccount(c2, s2, 'api-fastmail-com')
  active = makeSession('bob')
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await says(c2, 'The signed-in account changed.')
  await waitFor(() => row(c2, 'api-fastmail-com'))
  expect(
    captured2
      .client!.getQueryCache()
      .getAll()
      .filter((q) => JSON.stringify(q.queryKey).includes(ALICE_KEY)).length,
  ).toBe(0)
  // Resolve Alice's late batch (more: false): must neither show on Bob nor land in Bob's cache keys.
  await answerLast(s2, {
    ingested: 12,
    more: false,
    skipped: 1,
    item_errors: [tooLarge('Alice late title', 'a-more-false')],
  })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(c2.textContent).not.toContain('Alice late title')
  expect(c2.textContent).not.toContain('12 messages saved')
  const bobCacheDump = JSON.stringify(
    captured2
      .client!.getQueryCache()
      .getAll()
      .filter((q) => JSON.stringify(q.queryKey).includes(BOB_KEY))
      .map((q) => q.state.data),
  )
  expect(bobCacheDump).not.toContain('Alice late title')
  expect(bobCacheDump).not.toContain('12')
})

test('same person signing in again with a rotated principal keeps a running multi-batch sync and unsaved list', async () => {
  const ALICE_KEY = `sha256:${'c'.repeat(64)}`
  let session = {
    schema: 'theorem.chat.bootstrap.v1',
    tenantId: 't-same',
    csrfToken: 'csrf-alice-1',
    principalId: 'alice-cred-1',
    personKey: ALICE_KEY,
    projects: { items: [] },
  }
  const sync = held()
  const container = await open(
    { jmap_connections: oneAccount, jmap_sync: sync.tool },
    { routes: { 'GET /api/chat/v1/bootstrap': () => session } },
  )
  await syncAccount(container, sync)
  session = {
    ...session,
    csrfToken: 'csrf-alice-2',
    principalId: 'alice-cred-2',
  }
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await answerLast(sync, {
    ingested: 10,
    more: true,
    skipped: 1,
    item_errors: [tooLarge('Keep across refresh', 'k-1')],
  })
  await waitFor(() => sync.answers.length === 2)
  await answerLast(sync, { ingested: 7, more: false })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  expect(container.textContent).toContain('17 messages saved.')
  expect(container.textContent).toContain('Keep across refresh')
  expect(container.textContent).not.toContain('The signed-in account changed.')
})

test('cache removal while open does not abort multi-batch sync, and two open panels stay balanced', async () => {
  // Part 1 (D3): removing life-mail-sync queries while mounted does not stop batch 2.
  const s1 = held()
  const captured: { client?: QueryClient } = {}
  function Capture({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured.client = client
    }, [client])
    return <>{children}</>
  }
  const c1 = await open(
    { jmap_connections: oneAccount, jmap_sync: s1.tool },
    { Frame: Capture },
  )
  await waitFor(() => row(c1, 'a'))
  await act(async () => {
    captured.client!.removeQueries({ queryKey: ['life-mail-sync'] })
  })
  await syncAccount(c1, s1)
  await answerLast(s1, { ingested: 10, more: true })
  await waitFor(() => s1.answers.length === 2)
  await answerLast(s1, { ingested: 5, more: false })
  await waitFor(() => !buttonNamed(row(c1, 'a')!, 'Sync')!.disabled)
  expect(s1.answers.length).toBe(2)
  await cleanup()
  fake?.restore()

  // Part 2: two panels open simultaneously stay balanced (2 -> 1 -> 0).
  const s2 = held()
  fake = installMediaFake({
    tools: { jmap_connections: oneAccount, jmap_sync: s2.tool },
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  function TwoPanels() {
    const [showFirst, setShowFirst] = useState(true)
    const [showSecond, setShowSecond] = useState(true)
    return (
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <button type="button" onClick={() => setShowFirst(false)}>
            Close first
          </button>
          <button type="button" onClick={() => setShowSecond(false)}>
            Close second
          </button>
          {showFirst && (
            <div data-panel="1">
              <LifePanel />
            </div>
          )}
          {showSecond && (
            <div data-panel="2">
              <LifePanel />
            </div>
          )}
        </SidebarProvider>
      </QueryClientProvider>
    )
  }
  const { container: c2 } = await render(<TwoPanels />)
  const panel1 = () => c2.querySelector<HTMLElement>('[data-panel="1"]')!
  const panel2 = () => c2.querySelector<HTMLElement>('[data-panel="2"]')!
  await waitFor(() => row(panel1(), 'a') && row(panel2(), 'a'))
  await click(buttonNamed(row(panel1(), 'a')!, 'Sync')!)
  await waitFor(() => s2.answers.length === 1)
  // Close panel 2 while panel 1 remains open: batch 2 must still run.
  await click(buttonNamed(c2, 'Close second')!)
  await waitFor(() => !c2.querySelector('[data-panel="2"]'))
  await answerLast(s2, { ingested: 10, more: true })
  await waitFor(() => s2.answers.length === 2)
  // Close panel 1 too: now 0 panels are open, so batch 3 must NOT run.
  await click(buttonNamed(c2, 'Close first')!)
  await waitFor(() => !c2.querySelector('[data-panel="1"]'))
  await answerLast(s2, { ingested: 10, more: true })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(s2.answers.length).toBe(2)
})

test('Stop during pre-batch check shows saved count so far and ignores a failed check note (D4a)', async () => {
  const sync = held()
  const preBatchList = held()
  let listCalls = 0
  const container = await open({
    jmap_connections: () => {
      listCalls += 1
      // Call 1 = initial load, Call 2 = pre-batch 1 check, Call 3 = pre-batch 2 check (held).
      if (listCalls === 3) return preBatchList.tool()
      return { connections: [mailAccount('a', 'healthy')] }
    },
    jmap_sync: sync.tool,
  })
  await syncAccount(container, sync)
  await answerLast(sync, { ingested: 10, more: true })
  await waitFor(() => preBatchList.answers.length === 1)

  // Press Stop while pre-batch 2 check is pending: saved count must already appear.
  await click(buttonNamed(row(container, 'a')!, 'Stop')!)
  await says(container, 'Stopping after this batch… 10 messages saved so far.')

  // Now fail the pending pre-batch check: must show user-stop result and NOT the check failure note.
  await act(async () =>
    preBatchList.answers[0]!(refused(500, 'connections unavailable')()),
  )
  await says(container, 'Sync stopped. 10 messages saved.')
  expect(row(container, 'a')!.textContent).toContain(
    'There is more to fetch. Sync again.',
  )
  expect(row(container, 'a')!.textContent).not.toContain(
    'Stopped: could not check this mail account.',
  )
  expect(sync.answers.length).toBe(1)
})

test('Disconnect during a batch clears the row on success and keeps the batch result on failure (D4b)', async () => {
  // Case 1: Disconnect succeeds while batch 1 is pending.
  const s1 = held()
  const d1 = held()
  const listAfterDisconnect = held()
  let status = 'healthy'
  let holdNextList = false
  const c1 = await open({
    jmap_connections: () => {
      if (holdNextList) return listAfterDisconnect.tool()
      return { connections: [mailAccount('a', status)] }
    },
    jmap_sync: s1.tool,
    jmap_disconnect: () => {
      status = 'disconnected'
      holdNextList = true
      return d1.tool()
    },
  })
  await syncAccount(c1, s1)
  await click(buttonNamed(row(c1, 'a')!, 'Disconnect')!)
  await waitFor(() => d1.answers.length === 1)
  await act(async () =>
    d1.answers[0]!({ connection: mailAccount('a', 'disconnected') }),
  )
  // Even before jmap_connections refreshes, endMailSync clears Stop and Syncing….
  await waitFor(() => !buttonNamed(row(c1, 'a')!, 'Stop'))
  expect(row(c1, 'a')!.textContent).not.toContain('Syncing…')
  holdNextList = false
  await waitFor(() => listAfterDisconnect.answers.length >= 1)
  await act(async () =>
    listAfterDisconnect.answers[0]!({
      connections: [mailAccount('a', 'disconnected')],
    }),
  )
  await says(c1, 'Connect it again below to sync.')
  // While batch 1 is STILL pending on a disconnected row: no Stop and no Syncing…
  expect(buttonNamed(row(c1, 'a')!, 'Stop')).toBeUndefined()
  expect(row(c1, 'a')!.textContent).not.toContain('Syncing…')
  // When batch 1 resolves late: nothing is written onto the disconnected row.
  await answerLast(s1, { ingested: 10, more: true, cancelled: 1 })
  await act(() => new Promise((done) => setTimeout(done, 30)))
  expect(s1.answers.length).toBe(1)
  expect(buttonNamed(row(c1, 'a')!, 'Stop')).toBeUndefined()
  expect(row(c1, 'a')!.textContent).not.toContain('Syncing…')
  expect(row(c1, 'a')!.textContent).not.toContain('10 messages saved')
  expect(row(c1, 'a')!.textContent).not.toContain('1 event was cancelled.')
  await cleanup()
  fake?.restore()

  // Case 2: Disconnect FAILS while batch 1 is pending -> batch 1's result is still shown.
  const s2 = held()
  const d2 = held()
  const c2 = await open({
    jmap_connections: oneAccount,
    jmap_sync: s2.tool,
    jmap_disconnect: d2.tool,
  })
  await syncAccount(c2, s2)
  await click(buttonNamed(row(c2, 'a')!, 'Disconnect')!)
  await waitFor(() => d2.answers.length === 1)
  await act(async () => d2.answers[0]!(refused(500, 'disconnect failed')()))
  await says(c2, 'disconnect failed')
  await answerLast(s2, { ingested: 10, more: true })
  await says(c2, '10 messages saved.')
  expect(row(c2, 'a')!.textContent).toContain('disconnect failed')
  expect(row(c2, 'a')!.textContent).toContain(
    'There is more to fetch. Sync again.',
  )
  expect(s2.answers.length).toBe(1)
})

test('reconnecting during an in-flight batch shows why Sync is disabled and blocks old writes (D4c)', async () => {
  const sync = held()
  const connect = held()
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: inbox,
    jmap_connect: connect.tool,
    jmap_sync: sync.tool,
  })
  await syncAccount(container, sync, 'mail-example')
  await reconnect(container)
  await waitFor(() => connect.answers.length === 1)
  await act(async () => connect.answers[0]!({ connection: {} }))
  await says(container, 'Finishing an earlier sync…')
  expect(buttonNamed(row(container, 'mail-example')!, 'Sync')!.disabled).toBe(
    true,
  )
  expect(buttonNamed(row(container, 'mail-example')!, 'Stop')).toBeUndefined()

  await answerLast(sync, {
    ingested: 10,
    more: true,
    skipped: 1,
    item_errors: [tooLarge('Old token huge', 'old-1')],
  })
  await waitFor(
    () => !buttonNamed(row(container, 'mail-example')!, 'Sync')!.disabled,
  )
  expect(sync.answers.length).toBe(1)
  expect(row(container, 'mail-example')!.textContent).not.toContain(
    'Finishing an earlier sync…',
  )
  expect(row(container, 'mail-example')!.textContent).not.toContain(
    '10 messages saved',
  )
  expect(row(container, 'mail-example')!.textContent).not.toContain(
    'Old token huge',
  )
})

test('Call 1 checks the signed-in owner after pagehide or another view refresh and never runs as the next person (D6)', async () => {
  // Case 1: pagehide (bfcache) + Bob signed in -> Call 1 never runs as Bob.
  let principal = 'alice'
  const ranAs: Array<string> = []
  const c1 = await open(
    {
      jmap_connections: oneAccount,
      jmap_sync: () => {
        ranAs.push(principal)
        return { ingested: 5, more: false }
      },
    },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-1',
          csrfToken: `csrf-${principal}`,
          principalId: principal,
          projects: { items: [] },
        }),
      },
    },
  )
  await waitFor(() => row(c1, 'a'))
  window.dispatchEvent(new Event('pagehide'))
  principal = 'bob'
  await click(buttonNamed(row(c1, 'a')!, 'Sync')!)
  await says(c1, 'The signed-in account changed.')
  expect(c1.textContent).not.toMatch(/canvas/i)
  expect(ranAs).toEqual([])
  await cleanup()
  fake?.restore()

  // Case 2: pagehide (bfcache) + SAME person (Alice) -> Call 1 still runs normally.
  let sameCalls = 0
  const c2 = await open(
    {
      jmap_connections: oneAccount,
      jmap_sync: () => {
        sameCalls += 1
        return { ingested: 5, more: false }
      },
    },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-1',
          csrfToken: 'csrf-alice',
          principalId: 'alice',
          projects: { items: [] },
        }),
      },
    },
  )
  await waitFor(() => row(c2, 'a'))
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  expect(row(c2, 'a')).toBeFalsy()
  await act(async () => {
    window.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: true }),
    )
  })
  await waitFor(() => row(c2, 'a'))
  await click(buttonNamed(row(c2, 'a')!, 'Sync')!)
  await says(c2, '5 messages saved.')
  expect(sameCalls).toBe(1)
  await cleanup()
  fake?.restore()

  // Case 3: another component calls bootstrap(true) switching Alice -> Bob -> panel switches immediately.
  let otherPrincipal = 'alice'
  const c3 = await open(
    { jmap_connections: oneAccount },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-1',
          csrfToken: `csrf-${otherPrincipal}`,
          principalId: otherPrincipal,
          projects: { items: [] },
        }),
      },
    },
  )
  await waitFor(() => row(c3, 'a'))
  otherPrincipal = 'bob'
  await act(async () => {
    await bootstrap(true)
  })
  await says(c3, 'The signed-in account changed.')
  expect(c3.textContent).not.toMatch(/canvas/i)
  await cleanup()
  fake?.restore()

  // Case 4: warm cached Alice session (no pagehide) + Bob signed in elsewhere ->
  // step 0 checkBeforeNextBatch refreshes bootstrap(true) and stops before Call 1 ever posts.
  let warmPrincipal = 'alice'
  let warmSyncCalls = 0
  const c4 = await open(
    {
      jmap_connections: oneAccount,
      jmap_sync: () => {
        warmSyncCalls += 1
        return { ingested: 5, more: false }
      },
    },
    {
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-1',
          csrfToken: `csrf-${warmPrincipal}`,
          principalId: warmPrincipal,
          projects: { items: [] },
        }),
      },
    },
  )
  await waitFor(() => row(c4, 'a'))
  warmPrincipal = 'bob'
  await click(buttonNamed(row(c4, 'a')!, 'Sync')!)
  await says(c4, 'The signed-in account changed.')
  expect(c4.textContent).not.toMatch(/canvas/i)
  expect(warmSyncCalls).toBe(0)
})

test('a batch 3 failure after two good batches shows both saved count and error whether kept open or reopened (D7a and D7b)', async () => {
  // Case 1 (D7a): kept open.
  const s1 = held()
  const c1 = await open({
    jmap_connections: oneAccount,
    jmap_sync: s1.tool,
  })
  await syncAccount(c1, s1)
  await answerLast(s1, { ingested: 10, more: true })
  await waitFor(() => s1.answers.length === 2)
  await answerLast(s1, { ingested: 15, more: true })
  await waitFor(() => s1.answers.length === 3)
  await act(async () => s1.answers[2]!(refused(500, 'batch 3 failed')()))
  await says(c1, '25 messages saved.')
  expect(row(c1, 'a')!.querySelector('[role="alert"]')?.textContent).toContain(
    'batch 3 failed',
  )
  await cleanup()
  fake?.restore()

  // Case 2 (D7b): closed and reopened while batch 3 is in flight, then batch 3 fails.
  const s2 = held()
  function Toggle({ children }: { children: ReactNode }) {
    const [shown, setShown] = useState(true)
    return (
      <>
        <button type="button" onClick={() => setShown((current) => !current)}>
          {shown ? 'Hide panel' : 'Show panel'}
        </button>
        {shown && children}
      </>
    )
  }
  const c2 = await open(
    { jmap_connections: oneAccount, jmap_sync: s2.tool },
    { Frame: Toggle },
  )
  await syncAccount(c2, s2)
  await answerLast(s2, { ingested: 10, more: true })
  await waitFor(() => s2.answers.length === 2)
  await answerLast(s2, { ingested: 15, more: true })
  await waitFor(() => s2.answers.length === 3)
  // Close and reopen while batch 3 is still in flight.
  await click(buttonNamed(c2, 'Hide panel')!)
  await waitFor(() => !row(c2, 'a'))
  await click(buttonNamed(c2, 'Show panel')!)
  await waitFor(() => row(c2, 'a'))
  await act(async () => s2.answers[2]!(refused(500, 'batch 3 failed')()))
  await says(c2, '25 messages saved.')
  expect(row(c2, 'a')!.querySelector('[role="alert"]')?.textContent).toContain(
    'batch 3 failed',
  )
})

test('Life panel mutations and connectors reads refuse an account switch with panel wording and do not linger in cache', async () => {
  const ALICE_KEY = `sha256:${'a'.repeat(64)}`
  const BOB_KEY = `sha256:${'b'.repeat(64)}`
  let who: 'alice' | 'bob' = 'alice'
  let disconnectAttempts = 0
  const captured: { client?: QueryClient } = {}
  function CaptureAndRefetch({ children }: { children: ReactNode }) {
    const client = useQueryClient()
    useEffect(() => {
      captured.client = client
    }, [client])
    return (
      <>
        <button
          type="button"
          onClick={() =>
            void client.invalidateQueries({
              predicate: (q) => q.queryKey.at(-1) === 'connectors',
            })
          }
        >
          Refetch connectors
        </button>
        {children}
      </>
    )
  }
  const container = await open(
    {
      jmap_connections: () => ({
        connections: [mailAccount('mail-a', 'healthy')],
      }),
      life_gate_log: () => ({
        entries: [
          {
            row_id: `r-${who}`,
            decided_at: 'now',
            title: `${who} arrival`,
            route: { class: 'auto', kind: 'email', item_id: '1', evidence: {} },
          },
        ],
      }),
      jmap_disconnect: () => {
        disconnectAttempts += 1
        who = 'bob'
        return problem(403, 'csrf_invalid', 'stale csrf')
      },
    },
    {
      Frame: CaptureAndRefetch,
      routes: {
        'GET /api/chat/v1/bootstrap': () => ({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 't-1',
          csrfToken: `csrf-${who}`,
          principalId: `${who}-cred`,
          personKey: who === 'alice' ? ALICE_KEY : BOB_KEY,
          projects: { items: [] },
        }),
        'GET /api/chat/v1/connectors': () => ({
          providers: [
            {
              provider: 'gmail',
              status: 'connected',
              account: { label: `${who}@example.com` },
            },
            {
              provider: 'google_calendar',
              status: 'not_connected',
              account: null,
            },
          ],
        }),
      },
    },
  )
  await says(container, 'alice arrival')
  await says(container, 'alice@example.com')

  // 1. Guarded mutation 403 after account switch refuses with panel wording (never canvas)
  //    and unmounted mutation is dropped by gcTime: 0.
  await click(
    buttonNamed(await waitFor(() => row(container, 'mail-a')), 'Disconnect')!,
  )
  await says(container, 'The signed-in account changed.')
  await says(container, 'bob@example.com')
  expect(container.textContent).not.toMatch(/canvas/i)
  expect(container.textContent).not.toContain('alice arrival')
  expect(disconnectAttempts).toBe(1)
  expect(captured.client!.getMutationCache().getAll()).toHaveLength(0)

  // 2. Connectors plain GET (readFor) discards an answer for another account on refetch.
  who = 'alice'
  await click(buttonNamed(container, 'Refetch connectors')!)
  await says(container, 'alice@example.com')
  expect(container.textContent).not.toContain('bob arrival')
  expect(container.textContent).not.toContain('bob@example.com')
})

test('JMAP form Enter cannot skip consent or double-submit Find, offline cleared tokens are never sent, and a second open panel stays clickable', async () => {
  const discover = held()
  const connectPayloads: Array<Record<string, unknown>> = []
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('mail-example', 'healthy')],
    }),
    jmap_mailboxes_discover: discover.tool,
    jmap_connect: (args) => {
      connectPayloads.push(args as Record<string, unknown>)
      return { connection: {} }
    },
  })
  const form = await mailForm(container)
  await type(container, 'JMAP host', 'https://mail.example')
  await type(container, 'API token', 'token-initial')

  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await waitFor(() => discover.answers.length === 1)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(discover.answers.length).toBe(1)

  await act(async () => discover.answers[0]!(inbox()))
  await says(container, 'Inbox')

  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(connectPayloads).toHaveLength(0)

  await tick(shareChoice(form)!)
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(true)
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(connectPayloads).toHaveLength(0)

  const replaceBox = [...form.querySelectorAll('label')].find((label) =>
    label.textContent.startsWith('Replace the account'),
  )!
  await tick(replaceBox)
  expect(buttonNamed(form, 'Connect')!.disabled).toBe(false)
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await waitFor(() => connectPayloads.length === 1)
  expect(connectPayloads[0]?.share_with_workspace).toBe(true)

  await type(container, 'JMAP host', 'https://offline.example')
  await type(container, 'API token', 'cleared-secret')
  const discoverBeforeOffline = discover.answers.length
  try {
    onlineManager.setOnline(false)
    await click(buttonNamed(form, 'Find mailboxes')!)
    await waitFor(() => discover.answers.length === discoverBeforeOffline + 1)
    await act(async () =>
      discover.answers[discoverBeforeOffline]!(
        refused(503, 'offline failure')(),
      ),
    )
    await says(container, 'offline failure')
    await type(container, 'API token', '')
    onlineManager.setOnline(true)
    await act(() => new Promise((done) => setTimeout(done, 30)))
    expect(discover.answers.length).toBe(discoverBeforeOffline + 1)
  } finally {
    onlineManager.setOnline(true)
  }

  // Two open panels sharing a QueryClient: Find in panel 1 must not dead-block panel 2.
  await cleanup()
  fake?.restore()
  const findHosts: Array<string> = []
  const panelDiscover = held()
  fake = installMediaFake({
    tools: {
      jmap_connections: oneAccount,
      jmap_mailboxes_discover: (args) => {
        findHosts.push((args as { host_base: string }).host_base)
        return panelDiscover.tool()
      },
    },
  })
  const sharedClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const { container: two } = await render(
    <QueryClientProvider client={sharedClient}>
      <SidebarProvider>
        <div data-panel="1">
          <LifePanel />
        </div>
        <div data-panel="2">
          <LifePanel />
        </div>
      </SidebarProvider>
    </QueryClientProvider>,
  )
  const p1 = two.querySelector<HTMLElement>('[data-panel="1"]')!
  const p2 = two.querySelector<HTMLElement>('[data-panel="2"]')!
  await waitFor(() => p1.querySelector('[aria-label="JMAP host"]'))
  await waitFor(() => p2.querySelector('[aria-label="JMAP host"]'))
  await type(p1, 'JMAP host', 'https://one.example')
  await type(p1, 'API token', 'tok-1')
  await type(p2, 'JMAP host', 'https://two.example')
  await type(p2, 'API token', 'tok-2')
  await click(buttonNamed(p1, 'Find mailboxes')!)
  await waitFor(() => findHosts.length === 1)
  expect(buttonNamed(p2, 'Find mailboxes')!.disabled).toBe(false)
  await click(buttonNamed(p2, 'Find mailboxes')!)
  await waitFor(() => findHosts.length === 2)
  expect(findHosts).toEqual(['https://one.example', 'https://two.example'])
})

test('unexpected StaleRequestError is shown as the run error when open or reopened after closing (#291 R2)', async () => {
  const ALICE_KEY = `sha256:${'f'.repeat(64)}`
  const runCase = async (closeBeforeError: boolean) => {
    let holdRetryBootstrap = false
    const retryGate = Promise.withResolvers<void>()
    const retryEntered = Promise.withResolvers<void>()
    const batch1 = held()
    let bootCount = 0
    function Toggle({ children }: { children: ReactNode }) {
      const [shown, setShown] = useState(true)
      return (
        <>
          <button type="button" onClick={() => setShown((current) => !current)}>
            {shown ? 'Hide panel' : 'Show panel'}
          </button>
          {shown && children}
        </>
      )
    }
    const container = await open(
      {
        jmap_connections: oneAccount,
        jmap_sync: batch1.tool,
      },
      {
        Frame: closeBeforeError ? Toggle : undefined,
        routes: {
          'GET /api/chat/v1/bootstrap': async () => {
            bootCount += 1
            const currentBoot = bootCount
            if (holdRetryBootstrap) {
              holdRetryBootstrap = false
              retryEntered.resolve()
              await retryGate.promise
            }
            return {
              schema: 'theorem.chat.bootstrap.v1',
              tenantId: 't-1',
              csrfToken: `csrf-${currentBoot}`,
              principalId: 'alice-1',
              personKey: ALICE_KEY,
              projects: { items: [] },
            }
          },
        },
      },
    )

    await syncAccount(container, batch1)
    if (closeBeforeError) {
      await click(buttonNamed(container, 'Hide panel')!)
      await waitFor(() => !row(container, 'a'))
    }
    holdRetryBootstrap = true
    // Trigger a 403 so mutate() calls bootstrap(true) for the retry, then supersede that bootstrap.
    await act(async () =>
      batch1.answers[0]!(problem(403, 'csrf_invalid', 'stale csrf')),
    )
    await retryEntered.promise
    const superseding = bootstrap(true)
    retryGate.resolve()
    await superseding
    if (closeBeforeError) {
      await act(() => new Promise((done) => setTimeout(done, 20)))
      await click(buttonNamed(container, 'Show panel')!)
      await waitFor(() => row(container, 'a'))
    }

    await says(
      container,
      'Your sign-in refreshed while this request was starting. Try again.',
    )
    expect(
      row(container, 'a')!.querySelector('[role="alert"]')?.textContent,
    ).toContain(
      'Your sign-in refreshed while this request was starting. Try again.',
    )
    expect(container.textContent).not.toContain(
      'The signed-in account changed.',
    )
    await cleanup()
    fake?.restore()
  }

  await runCase(false)
  await runCase(true)
})

test('settings changed before the first batch shows a short note and updates the row (#291 O2)', async () => {
  let mailboxes = ['inbox']
  let syncCalls = 0
  const container = await open({
    jmap_connections: () => ({
      connections: [{ ...mailAccount('a', 'healthy'), mailbox_ids: mailboxes }],
    }),
    jmap_sync: () => {
      syncCalls += 1
      return { ingested: 4, more: false }
    },
  })
  await waitFor(() => row(container, 'a'))

  // Another tab changes mailboxes before the user presses Sync.
  mailboxes = ['inbox', 'archive']
  await click(buttonNamed(row(container, 'a')!, 'Sync')!)
  await says(container, "This account's settings changed. Press Sync again.")
  expect(syncCalls).toBe(0)

  // Positive control: pressing Sync again with the refreshed settings succeeds.
  await click(buttonNamed(row(container, 'a')!, 'Sync')!)
  await says(container, '4 messages saved.')
  expect(syncCalls).toBe(1)
})

test('same-row double click in one tick starts one sync walk, finishes cleanly, and Sync works again afterwards (#291 R1)', async () => {
  const sync = held()
  const syncedIds: Array<string> = []
  const container = await open({
    jmap_connections: oneAccount,
    jmap_sync: (args) => {
      syncedIds.push((args as { connection_id: string }).connection_id)
      return sync.tool()
    },
  })
  const btn = buttonNamed(await waitFor(() => row(container, 'a')), 'Sync')!

  // Two clicks in the same synchronous tick before React re-renders disabled.
  await act(async () => {
    btn.click()
    btn.click()
  })
  await waitFor(() => sync.answers.length === 1)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(syncedIds).toEqual(['a'])

  await answerLast(sync, { ingested: 4, more: true })
  await waitFor(() => sync.answers.length === 2)
  await answerLast(sync, { ingested: 3, more: false })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)

  const rowAfter = row(container, 'a')!
  expect(syncedIds).toEqual(['a', 'a'])
  expect(rowAfter.textContent).toContain('7 messages saved.')
  expect(rowAfter.textContent).not.toContain('Stopped:')
  expect(rowAfter.querySelector('[role="alert"]')).toBeNull()

  // Sync works normally again on a subsequent press.
  await click(buttonNamed(rowAfter, 'Sync')!)
  await waitFor(() => sync.answers.length === 3)
  await answerLast(sync, { ingested: 2, more: false })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  expect(syncedIds).toEqual(['a', 'a', 'a'])
  expect(row(container, 'a')!.textContent).toContain('2 messages saved.')
  expect(row(container, 'a')!.querySelector('[role="alert"]')).toBeNull()
})

test('same-tick Sync clicks across two rows start only one walk, show no error, and Sync works again afterwards (#291 R1)', async () => {
  const sync = held()
  const syncedIds: Array<string> = []
  const container = await open({
    jmap_connections: () => ({
      connections: [mailAccount('a', 'healthy'), mailAccount('b', 'healthy')],
    }),
    jmap_sync: (args) => {
      syncedIds.push((args as { connection_id: string }).connection_id)
      return sync.tool()
    },
  })
  const btnA = buttonNamed(await waitFor(() => row(container, 'a')), 'Sync')!
  const btnB = buttonNamed(await waitFor(() => row(container, 'b')), 'Sync')!

  // Click both rows in the same synchronous tick before React disables the other row.
  await act(async () => {
    btnA.click()
    btnB.click()
  })
  await waitFor(() => sync.answers.length === 1)
  await act(() => new Promise((done) => setTimeout(done, 20)))
  expect(syncedIds).toEqual(['a'])

  await answerLast(sync, { ingested: 5, more: false })
  await waitFor(() => !buttonNamed(row(container, 'a')!, 'Sync')!.disabled)
  await waitFor(() => !buttonNamed(row(container, 'b')!, 'Sync')!.disabled)

  expect(row(container, 'a')!.textContent).toContain('5 messages saved.')
  expect(row(container, 'a')!.textContent).not.toContain('Stopped:')
  expect(row(container, 'a')!.querySelector('[role="alert"]')).toBeNull()
  expect(row(container, 'b')!.textContent).not.toContain('Stopped:')
  expect(row(container, 'b')!.querySelector('[role="alert"]')).toBeNull()

  // Row B can now start and complete its own sync cleanly.
  await click(buttonNamed(row(container, 'b')!, 'Sync')!)
  await waitFor(() => sync.answers.length === 2)
  await answerLast(sync, { ingested: 3, more: false })
  await waitFor(() => !buttonNamed(row(container, 'b')!, 'Sync')!.disabled)
  expect(syncedIds).toEqual(['a', 'b'])
  expect(row(container, 'b')!.textContent).toContain('3 messages saved.')
  expect(row(container, 'b')!.querySelector('[role="alert"]')).toBeNull()
})

test('settings change before step 0 that also disconnects or requires reconnect shows no Press Sync again note (#291 O1)', async () => {
  const runCase = async (
    nextStatus: 'disconnected' | 'reconnect_required',
    expectedWhy: string,
  ) => {
    let mailboxes = ['inbox']
    let status = 'healthy'
    let syncCalls = 0
    const captured: { client?: QueryClient } = {}
    function Capture({ children }: { children: ReactNode }) {
      const client = useQueryClient()
      useEffect(() => {
        captured.client = client
      }, [client])
      return <>{children}</>
    }
    const container = await open(
      {
        jmap_connections: () => ({
          connections: [
            { ...mailAccount('a', status), mailbox_ids: mailboxes },
          ],
        }),
        jmap_sync: () => {
          syncCalls += 1
          return { ingested: 1, more: false }
        },
      },
      { Frame: Capture },
    )
    await waitFor(() => row(container, 'a'))

    mailboxes = ['inbox', 'archive']
    status = nextStatus
    await click(buttonNamed(row(container, 'a')!, 'Sync')!)
    await says(container, expectedWhy)
    await act(() => new Promise((done) => setTimeout(done, 20)))

    expect(syncCalls).toBe(0)
    expect(buttonNamed(row(container, 'a')!, 'Sync')).toBeUndefined()
    expect(row(container, 'a')!.textContent).not.toContain(
      "This account's settings changed. Press Sync again.",
    )
    const cachedSyncNotes = captured
      .client!.getQueryCache()
      .findAll({ queryKey: ['life-mail-sync'] })
      .map((q) => (q.state.data as { note?: string | null } | undefined)?.note)
    expect(cachedSyncNotes).not.toContain(
      "This account's settings changed. Press Sync again.",
    )
    await cleanup()
    fake?.restore()
  }

  await runCase('disconnected', 'Connect it again below to sync.')
  await runCase(
    'reconnect_required',
    'The saved token can no longer be opened. Connect it again below to sync.',
  )
})

test('LifePanel spells out hidden characters in inbox account labels and JMAP mailbox names', async () => {
  const container = await open(
    {
      life_grants: () => ({ grants: [] }),
      jmap_connections: () => ({
        connections: [mailAccount('acct\u202Eone', 'healthy')],
      }),
      jmap_mailboxes_discover: () => ({
        mailboxes: [
          { id: 'mb-1', name: 'In\u200Bbox\u202EMail', role: 'inbox' },
        ],
      }),
    },
    {
      routes: {
        'GET /api/chat/v1/connectors': () => ({
          providers: [
            {
              provider: 'gmail',
              status: 'connected',
              account: { label: 'alice\u202E@example.invalid' },
            },
          ],
        }),
      },
    },
  )
  await says(container, 'alice⟨U+202E⟩@example.invalid')
  expect(container.textContent).toContain('acct⟨U+202E⟩one')
  expect(
    container.querySelector('li[aria-label="acct⟨U+202E⟩one"]'),
  ).not.toBeNull()

  const hostInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="JMAP host"]',
  )!
  const tokenInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="API token"]',
  )!
  const setVal = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!
  await act(async () => {
    setVal.call(hostInput, 'https://mail.example.invalid')
    hostInput.dispatchEvent(new Event('input', { bubbles: true }))
    setVal.call(tokenInput, 'tok-secret')
    tokenInput.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click(buttonNamed(container, 'Find mailboxes')!)
  await says(container, 'In⟨U+200B⟩box⟨U+202E⟩Mail')
})

test.each([
  'first call',
  'tenant',
  'next batch',
  'late batch',
  'disconnect',
  'late disconnect',
  'connectors',
  'late connectors',
])(
  'staying on the old page retires Life after a switch during %s',
  async (scenario) => {
    let reloads = 0
    let requestsAtReload = -1
    let switched = false
    let disconnects = 0
    const captured: { client?: QueryClient } = {}
    function Capture({ children }: { children: ReactNode }) {
      const client = useQueryClient()
      useEffect(() => {
        captured.client = client
      }, [client])
      return <>{children}</>
    }
    const sync = held()
    const late = held()
    const container = await open(
      {
        jmap_connections: oneAccount,
        jmap_sync: sync.tool,
        jmap_disconnect: () => {
          disconnects++
          if (scenario === 'late disconnect') return late.tool()
          switched = true
          return problem(403, 'csrf_invalid', 'stale csrf')
        },
      },
      {
        Frame: Capture,
        onReload: () => {
          reloads++
          requestsAtReload = fake!.calls.length
        },
        routes: {
          'GET /api/chat/v1/bootstrap': () => ({
            tenantId: switched && scenario === 'tenant' ? 'other' : 'tenant',
            principalId: switched && scenario !== 'tenant' ? 'bob' : 'alice',
            csrfToken: switched ? 'second' : 'first',
          }),
          'GET /api/chat/v1/connectors': () =>
            switched && scenario === 'late connectors'
              ? late.tool()
              : {
                  providers: [
                    {
                      provider: 'gmail',
                      status: 'connected',
                      account: {
                        label: switched
                          ? 'bob@example.com'
                          : 'alice@example.com',
                      },
                    },
                  ],
                },
        },
      },
    )
    await says(container, 'alice@example.com')
    await waitFor(() => row(container, 'a'))
    const client = captured.client!
    await waitFor(() => !client.isFetching())
    const running = scenario === 'late batch' || scenario === 'next batch'
    if (running) await syncAccount(container, sync)
    const disconnect =
      scenario === 'disconnect' || scenario === 'late disconnect'
    if (disconnect) {
      await click(buttonNamed(row(container, 'a')!, 'Disconnect')!)
      if (scenario === 'late disconnect') {
        await waitFor(() => late.answers.length === 1)
        switched = true
        await act(async () => {
          window.dispatchEvent(new Event('focus'))
        })
      }
    } else {
      switched = true
      if (scenario === 'connectors')
        await act(async () => {
          await client.invalidateQueries({
            predicate: (q) => q.queryKey.at(-1) === 'connectors',
          })
        })
      else if (scenario === 'next batch')
        await answerLast(sync, { more: true, ingested: 10 })
      else if (scenario === 'late batch' || scenario === 'late connectors') {
        if (scenario === 'late connectors') {
          void client.invalidateQueries({
            predicate: (q) => q.queryKey.at(-1) === 'connectors',
          })
          await waitFor(() => late.answers.length === 1)
        }
        await act(async () => {
          window.dispatchEvent(new Event('focus'))
        })
      } else {
        if (scenario === 'first call')
          window.dispatchEvent(new Event('pagehide'))
        await click(buttonNamed(row(container, 'a')!, 'Sync')!)
      }
    }
    await says(
      container,
      'The signed-in account changed. Reload this page to continue.',
    )
    if (scenario === 'late connectors')
      await answerLast(late, {
        providers: [
          {
            provider: 'gmail',
            status: 'connected',
            account: { label: 'bob@example.com' },
          },
        ],
      })
    expect(reloads).toBe(1)
    expect(container.textContent).not.toContain('@example.com')
    expect(row(container, 'a')).toBeFalsy()
    expect(buttonNamed(container, 'Try again')).toBeUndefined()
    if (scenario === 'late disconnect') await answerLast(late, {})
    if (scenario === 'late batch')
      await answerLast(sync, {
        more: true,
        ingested: 10,
        skipped: 1,
        item_errors: [tooLarge('Private title')],
      })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('focus'))
      await client.invalidateQueries()
    })
    expect(reloads).toBe(1)
    expect(fake!.calls).toHaveLength(requestsAtReload)
    expect(disconnects).toBe(disconnect ? 1 : 0)
    expect(sync.answers).toHaveLength(running ? 1 : 0)
    expect(container.textContent).not.toMatch(
      /@example.com|Private title|messages saved/,
    )
    expect(
      client
        .getQueryCache()
        .getAll()
        .filter((q) => String(q.queryKey[0]).startsWith('life')),
    ).toEqual([])
  },
)
