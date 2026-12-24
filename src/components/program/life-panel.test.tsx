// SOURCING: none — bun:test over the Life panel, with test/media-theorem's fake server.
// It shows what the panel says for the answers given here, not what Theorem produces.
import { afterEach, beforeAll, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { installMediaFake } from '../../../test/media-theorem'
import type { ToolHandlers } from '../../../test/media-theorem'
import {
  buttonNamed,
  cleanup,
  click,
  render,
  waitFor,
} from '../../../test/blocks/render'
import { SidebarProvider } from '@/components/coss/sidebar'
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

async function open(tools: ToolHandlers) {
  fake = installMediaFake({
    tools: { ...present, ...tools },
    routes: {
      'GET /api/chat/v1/connectors': () => ({
        providers: [
          { provider: 'gmail', status: 'connected', account: null },
          {
            provider: 'google_calendar',
            status: 'not_connected',
            account: null,
          },
        ],
      }),
    },
  })
  const { container } = await render(
    <QueryClientProvider
      client={
        // The app's retries, without the wait between them.
        new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
      }
    >
      <SidebarProvider>
        <LifePanel />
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
  await click(buttonNamed(row(container, 'a')!, 'Disconnect')!)
  await waitFor(() =>
    row(container, 'a')!.textContent.includes('Connect it again'),
  )
  await act(async () =>
    sync.answers[0]!({ more: true, auth_error: 'stale refusal' }),
  )
  await waitFor(() => !row(container, 'a')!.textContent.includes('Sync again'))
  expect(row(container, 'a')!.textContent).not.toContain(
    'There is more to fetch. Sync again.',
  )
  expect(row(container, 'a')!.textContent).not.toContain('Not synced:')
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
  await click(buttonNamed(container, 'Revoke')!)
  await waitFor(() => buttonNamed(container, 'Sync') === undefined)
  await act(async () => sync.answers[0]!({ more: true }))
  expect(container.textContent).not.toContain(
    'There is more to fetch. Sync again.',
  )
})
