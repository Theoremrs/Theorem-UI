// SOURCING: bun:test and the block render helpers over the Connections settings sections, with stories/fake-theorem answering the Connections and Work routes from a small in-memory model; no Theorem is running
import { act } from 'react'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type {
  Connection,
  GithubConnection,
  GithubDelivery,
  McpServer,
} from '@/lib/theorem/connections'
import type { WorkSettings } from '@/lib/theorem/work-consequences'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import { GithubSection } from './github-card'
import { McpServers } from './mcp-servers'
import { OtherConnections } from './other-connections'
import { ServerDetail } from './server-detail'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const settings = 'http://localhost:3000/settings/connections'
beforeAll(() => page.setURL(settings))
afterAll(() => page.setURL('about:blank'))

const root = '/api/connections/v1'
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/** The route's :id arrives still percent-encoded, as the client wrote it. */
const idOf = (params: Record<string, string>) => decodeURIComponent(params.id!)

type Seen = {
  method: string
  path: string
  body: unknown
  ifMatch: string | null
}
let seen: Seen[]
let github: GithubConnection | undefined
let others: Connection[]
let servers: McpServer[]
let nextAddedTools: McpServer['tools'] | undefined
let deliveries: GithubDelivery[]
let work: WorkSettings
/** Reads of GET /github through the mounted fake, for re-check assertions. */
let githubReads = 0
/** A status the next write to this method and path is refused with. */
let refuse: Record<string, { status: number; detail: string } | undefined>
let restore: () => void = () => {}
let client: QueryClient

const githubFixture = (
  changes: Partial<GithubConnection> = {},
): GithubConnection => ({
  id: 'github',
  kind: 'github',
  label: 'GitHub',
  status: 'connected',
  enabled: true,
  account: { label: 'travis' },
  health: { state: 'ok', checkedAt: new Date().toISOString() },
  installations: [
    {
      id: 1,
      account: 'travis',
      repositorySelection: 'selected',
      repos: [
        { id: 11, fullName: 'travis/api', private: true, tracked: true },
        { id: 12, fullName: 'travis/web', private: false, tracked: true },
        { id: 13, fullName: 'travis/docs', private: false, tracked: false },
      ],
    },
  ],
  availableActions: [
    {
      name: 'search_code',
      title: 'Search code',
      effect: 'read',
      granted: true,
    },
    {
      name: 'create_issue',
      title: 'Create an issue',
      effect: 'write',
      granted: true,
    },
  ],
  subscribedEvents: ['push', 'pull_request'],
  webhook: {
    configured: true,
    counts: { received: 9, processed: 7, pending: 1, failed: 1 },
  },
  ...changes,
})

const serverFixture = (changes: Partial<McpServer> = {}): McpServer => ({
  id: 'mcp:docs',
  kind: 'mcp',
  label: 'Docs search',
  status: 'connected',
  enabled: true,
  health: { state: 'ok' },
  transport: 'http',
  url: 'https://docs.example.com/mcp',
  auth: { type: 'none', configured: false },
  tools: [
    { name: 'search', title: 'Search the docs', effect: 'read', enabled: true },
    { name: 'publish', effect: 'write', enabled: true },
  ],
  ...changes,
})

const summary = (connection: Connection): Connection => {
  const { id, kind, label, status, enabled, account, health, lastEventAt } =
    connection
  return { id, kind, label, status, enabled, account, health, lastEventAt }
}

function mount(node: React.ReactNode) {
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    [`GET ${root}`]: () => ({
      connections: [
        ...(github ? [summary(github)] : []),
        ...servers.map(summary),
        ...others,
      ],
      stdioAvailable: false,
    }),
    [`GET ${root}/github`]: () => {
      githubReads += 1
      return github ? github : json(404, { title: 'Not connected' })
    },
    [`POST ${root}/github/connect`]: async (_p, request) => {
      seen.push(await note(request))
      const refusal = refuse['POST github/connect']
      if (refusal) return json(refusal.status, { detail: refusal.detail })
      return { authorizationUrl: 'about:blank#github' }
    },
    [`DELETE ${root}/github`]: async (_p, request) => {
      seen.push(await note(request))
      github = undefined
      return new Response(null, { status: 204 })
    },
    [`PATCH ${root}/github`]: async (_p, request) => {
      seen.push(await note(request))
      const refusal = refuse['PATCH github']
      if (refusal)
        return json(refusal.status, {
          title: 'Refused',
          detail: refusal.detail,
        })
      github = { ...github!, ...(seen.at(-1)!.body as object) }
      return github
    },
    [`PUT ${root}/github/repositories`]: async (_p, request) => {
      seen.push(await note(request))
      const tracked = new Set(
        (seen.at(-1)!.body as { tracked: string[] }).tracked,
      )
      github = {
        ...github!,
        installations: github!.installations.map((installation) => ({
          ...installation,
          repos: installation.repos.map((repo) => ({
            ...repo,
            tracked: tracked.has(repo.fullName),
          })),
        })),
      }
      return github
    },
    [`GET ${root}/github/deliveries`]: (_p, request) => {
      const state = new URL(request.url).searchParams.get('state')
      return {
        deliveries: deliveries.filter((d) => !state || d.state === state),
      }
    },
    [`POST ${root}/github/deliveries/:id/retry`]: async (params, request) => {
      seen.push(await note(request))
      return deliveries.find((delivery) => delivery.id === params.id)
    },
    [`GET ${root}/mcp`]: () => ({ servers }),
    [`POST ${root}/mcp`]: async (_p, request) => {
      seen.push(await note(request))
      const refusal = refuse['POST mcp']
      if (refusal)
        return json(refusal.status, {
          title: 'Refused',
          detail: refusal.detail,
        })
      const body = seen.at(-1)!.body as { label: string; url: string }
      const added = serverFixture({
        id: 'mcp:new',
        label: body.label,
        url: body.url,
        ...(nextAddedTools ? { tools: nextAddedTools } : {}),
      })
      nextAddedTools = undefined
      servers = [...servers, added]
      return added
    },
    [`PATCH ${root}/mcp/:id`]: async (params, request) => {
      seen.push(await note(request))
      const patch = seen.at(-1)!.body as Partial<McpServer>
      servers = servers.map<McpServer>((server) =>
        server.id === idOf(params) ? { ...server, ...patch } : server,
      )
      return servers.find((server) => server.id === idOf(params))
    },
    [`GET ${root}/mcp/:id`]: (params) =>
      servers.find((server) => server.id === idOf(params)) ?? json(404, {}),
    [`DELETE ${root}/mcp/:id`]: async (params, request) => {
      seen.push(await note(request))
      servers = servers.filter((server) => server.id !== idOf(params))
      return new Response(null, { status: 204 })
    },
    [`POST ${root}/mcp/:id/test`]: async (_p, request) => {
      seen.push(await note(request))
      return { ok: true, latencyMs: 41, toolCount: 2 }
    },
    'GET /api/work/v1/settings': () => work,
    'PUT /api/work/v1/settings': async (_p, request) => {
      seen.push(await note(request))
      work = { ...(seen.at(-1)!.body as WorkSettings), revision: 'w2' }
      return work
    },
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  )
}

async function note(request: Request): Promise<Seen> {
  const text = await request.text()
  return {
    method: request.method,
    path: new URL(request.url).pathname,
    body: text ? JSON.parse(text) : undefined,
    ifMatch: request.headers.get('If-Match'),
  }
}

beforeEach(() => {
  // Connecting GitHub sends the window to GitHub; put it back so relative requests resolve.
  page.setURL(settings)
  seen = []
  nextAddedTools = undefined
  githubReads = 0
  github = githubFixture()
  others = []
  servers = [
    serverFixture(),
    serverFixture({
      id: 'mcp:broken',
      label: 'Broken one',
      status: 'error',
      health: { state: 'failing', detail: 'The server refused the token.' },
      auth: { type: 'bearer', configured: true },
      tools: [],
    }),
  ]
  deliveries = [
    {
      id: 'd1',
      event: 'push',
      repo: 'travis/api',
      receivedAt: new Date().toISOString(),
      state: 'processed',
      attempts: 1,
      outcomes: [],
    },
    {
      id: 'd2',
      event: 'pull_request',
      action: 'opened',
      repo: 'travis/web',
      receivedAt: new Date().toISOString(),
      state: 'failed',
      attempts: 3,
      error: 'The inbox was unavailable.',
      outcomes: [],
    },
  ]
  work = {
    enabled: true,
    github: { enabled: true, repos: ['travis/api'] },
    consequences: [
      { id: 'push_refreshes_context', enabled: true },
      { id: 'review_request_creates_inbox_entry', enabled: false },
      { id: 'failed_workflow_starts_investigation', enabled: false },
      { id: 'issue_comment_joins_task', enabled: true },
    ],
    sync: { state: 'idle' },
    revision: 'w1',
  }
  refuse = {}
})
afterEach(async () => {
  await cleanup()
  restore()
})

const press = (element: Element) =>
  act(async () => (element as HTMLElement).click())
const text = () => document.body.textContent
const buttonNamed = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (button) => button.textContent.trim() === name,
  )
const named = (label: string) =>
  document.querySelector<HTMLElement>(`[aria-label="${label}"]`)
const settled = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 20)))

async function type(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype = Object.getPrototypeOf(input) as object
  const { set } = Object.getOwnPropertyDescriptor(prototype, 'value')!
  await act(async () => {
    set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

// ---- GitHub, not connected

test('GitHub setup shows its repository connection and optional hosted tools together', async () => {
  github = undefined
  await mount(<GithubSection />)
  await waitFor(() => buttonNamed('GitHub'))
  expect(document.querySelector('h2')?.textContent).toBe('GitHub')
  expect(buttonNamed('Add GitHub tools')).toBeDefined()
  await waitFor(() => text().includes('GitHub MCP tools are not connected.'))
  expect(text()).toContain(
    'Repository access, following, and tools in one place.',
  )
})

test('the GitHub button starts sign-in and says where to come back to', async () => {
  github = undefined
  await mount(<GithubSection />)
  await press(await waitFor(() => buttonNamed('GitHub')))
  await waitFor(() => seen.length === 1)
  expect(seen[0]).toMatchObject({
    method: 'POST',
    path: `${root}/github/connect`,
    body: { returnTo: '/settings/connections' },
  })
})

test('a GitHub sign-in error appears below the provider button', async () => {
  github = undefined
  const detail = `GitHub is not configured. Reference: chatreq_${'A'.repeat(80)}`
  refuse['POST github/connect'] = { status: 503, detail }
  await mount(<GithubSection />)
  const button = await waitFor(() => buttonNamed('GitHub'))
  await press(button)
  const alert = await waitFor(() => document.querySelector('[role="alert"]'))
  expect(alert.textContent).toBe(detail)
  expect(alert.previousElementSibling).toBe(button)
  expect(alert.classList.contains('wrap-anywhere')).toBe(true)
})

test('a connections list that cannot be read says why and offers another try', async () => {
  restore = installFakeTheorem({
    [`GET ${root}`]: () =>
      json(500, { title: 'Broken', detail: 'The connections store is down.' }),
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await render(
    <QueryClientProvider client={client}>
      <GithubSection />
    </QueryClientProvider>,
  )
  await waitFor(() => text().includes('The connections store is down.'))
  expect(buttonNamed('Try again')).toBeDefined()
})

// ---- GitHub, connected

test('a connected GitHub shows the account, repositories, actions, events and webhook health', async () => {
  await mount(<GithubSection />)
  await waitFor(() => named('Agent can use the repository connection'))
  expect(text()).toContain('travis')
  expect(text()).toContain('2 of 3 followed')
  expect(text()).toContain('Search code')
  expect(text()).toContain('Create an issue')
  expect(text()).toContain('pull_request')
  expect(text()).toContain('Configured')
  expect(text()).toContain('9 received, 7 processed, 1 pending, 1 failed')
})

test('the agent switch turns at once and is sent as a patch', async () => {
  await mount(<GithubSection />)
  const toggle = await waitFor(() =>
    named('Agent can use the repository connection'),
  )
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await press(toggle)
  await waitFor(() => seen.some((request) => request.method === 'PATCH'))
  expect(seen.find((request) => request.method === 'PATCH')).toMatchObject({
    path: `${root}/github`,
    body: { enabled: false },
  })
  await waitFor(
    () =>
      named('Agent can use the repository connection')?.getAttribute(
        'aria-checked',
      ) === 'false',
  )
})

test('a refused agent switch goes back and shows the refusal', async () => {
  refuse['PATCH github'] = {
    status: 409,
    detail: 'GitHub is being reconnected.',
  }
  await mount(<GithubSection />)
  await press(
    await waitFor(() => named('Agent can use the repository connection')),
  )
  await waitFor(() => text().includes('GitHub is being reconnected.'))
  expect(
    named('Agent can use the repository connection')?.getAttribute(
      'aria-checked',
    ),
  ).toBe('true')
})

test('followed repositories are saved only on Save, as one sorted list', async () => {
  await mount(<GithubSection />)
  await waitFor(() => named('Agent can use the repository connection'))
  const save = buttonNamed('Save repositories')!
  expect(save.hasAttribute('disabled')).toBe(true)

  const docs = [...document.querySelectorAll('label')].find((row) =>
    row.textContent.includes('travis/docs'),
  )!
  await press(docs)
  expect(buttonNamed('Save repositories')!.hasAttribute('disabled')).toBe(false)
  expect(text()).toContain('3 of 3 followed')
  expect(seen).toEqual([])

  await press(buttonNamed('Save repositories')!)
  await waitFor(() => seen.some((request) => request.method === 'PUT'))
  expect(seen.find((request) => request.method === 'PUT')).toMatchObject({
    path: `${root}/github/repositories`,
    body: { tracked: ['travis/api', 'travis/docs', 'travis/web'] },
  })
})

test('discarding changes puts the checkboxes back without a request', async () => {
  await mount(<GithubSection />)
  await waitFor(() => named('Agent can use the repository connection'))
  const docs = [...document.querySelectorAll('label')].find((row) =>
    row.textContent.includes('travis/docs'),
  )!
  await press(docs)
  await press(buttonNamed('Discard changes')!)
  expect(text()).toContain('2 of 3 followed')
  expect(seen).toEqual([])
})

test('each GitHub event consequence is a switch that writes the whole settings document back', async () => {
  await mount(<GithubSection />)
  const inbox = await waitFor(() =>
    named('A review request lands in your work inbox'),
  )
  expect(inbox.getAttribute('aria-checked')).toBe('false')
  await press(inbox)
  await waitFor(() =>
    seen.some(
      (request) =>
        request.method === 'PUT' && request.path === '/api/work/v1/settings',
    ),
  )
  const put = seen.find((request) => request.path === '/api/work/v1/settings')!
  expect(put.ifMatch).toBe('w1')
  expect(put.body).toMatchObject({
    enabled: true,
    github: { enabled: true, repos: ['travis/api'] },
    consequences: [
      { id: 'push_refreshes_context', enabled: true },
      { id: 'review_request_creates_inbox_entry', enabled: true },
      { id: 'failed_workflow_starts_investigation', enabled: false },
      { id: 'issue_comment_joins_task', enabled: true },
    ],
  })
})

test('a Theorem that has no work settings says so instead of showing dead switches', async () => {
  await mount(<GithubSection />)
  restore()
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf' }),
    [`GET ${root}`]: () => ({
      connections: [summary(github!)],
      stdioAvailable: false,
    }),
    [`GET ${root}/github`]: () => github,
    [`GET ${root}/github/deliveries`]: () => ({ deliveries: [] }),
  })
  await cleanup()
  await render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GithubSection />
    </QueryClientProvider>,
  )
  await waitFor(() =>
    text().includes('This Theorem does not act on GitHub events yet'),
  )
  expect(named('A push refreshes what Theorem knows')).toBeNull()
})

test('recent deliveries load only when opened, and a failed one can be run again', async () => {
  await mount(<GithubSection />)
  await waitFor(() => named('Agent can use the repository connection'))
  expect(text()).not.toContain('The inbox was unavailable.')
  await press(buttonNamed('Recent deliveries')!)
  await waitFor(() => text().includes('The inbox was unavailable.'))
  expect(text()).toContain('3 attempts')
  const retries = [...document.querySelectorAll('button')].filter(
    (button) => button.textContent.trim() === 'Retry',
  )
  expect(retries).toHaveLength(1)
  await press(retries[0]!)
  await waitFor(() => seen.some((request) => request.method === 'POST'))
  expect(seen.find((request) => request.method === 'POST')).toMatchObject({
    path: `${root}/github/deliveries/d2/retry`,
  })
})

test('a GitHub that needs sign-in says so and offers Sign in again', async () => {
  github = githubFixture({
    status: 'needs_auth',
    health: { state: 'failing', detail: 'The token expired.' },
  })
  await mount(<GithubSection />)
  await waitFor(() => buttonNamed('Sign in again'))
  expect(text()).toContain('GitHub needs you to sign in again')
  expect(text()).toContain('The token expired.')
})

// The empty installation state is a step of the setup journey, not a dead
// end: it links the App's installation page and offers a re-check when the
// person comes back from GitHub.
test('no installations offers the App installation action and a re-check', async () => {
  github = githubFixture({
    installations: [],
    installUrl: 'https://github.com/apps/theorem/installations/new',
  })
  await mount(<GithubSection />)
  const install = await waitFor(() =>
    [...document.querySelectorAll('a')].find((anchor) =>
      anchor.textContent.includes('Install the Theorem GitHub App'),
    ),
  )
  expect(install.getAttribute('href')).toBe(
    'https://github.com/apps/theorem/installations/new',
  )
  const before = githubReads
  await press(buttonNamed('Check again')!)
  await waitFor(() => githubReads > before)
})

test('without a known installation address the empty state still explains the step', async () => {
  github = githubFixture({ installations: [] })
  await mount(<GithubSection />)
  await waitFor(() =>
    text().includes('GitHub shows Theorem no repositories yet'),
  )
  expect(
    [...document.querySelectorAll('a')].some((anchor) =>
      anchor.textContent.includes('Install the Theorem GitHub App'),
    ),
  ).toBe(false)
  expect(buttonNamed('Check again')).toBeDefined()
})

test('Disconnect asks first and does nothing until it is confirmed', async () => {
  await mount(<GithubSection />)
  await press(await waitFor(() => buttonNamed('Disconnect')))
  await waitFor(() => text().includes('Disconnect the repository connection?'))
  expect(seen).toEqual([])
  await press(buttonNamed('Stay connected')!)
  await settled()
  expect(seen).toEqual([])

  await press(buttonNamed('Disconnect')!)
  await waitFor(() => text().includes('Disconnect the repository connection?'))
  const confirm = [...document.querySelectorAll('button')]
    .filter((button) => button.textContent.trim() === 'Disconnect')
    .at(-1)!
  await press(confirm)
  await waitFor(() => seen.some((request) => request.method === 'DELETE'))
  expect(seen.find((request) => request.method === 'DELETE')?.path).toBe(
    `${root}/github`,
  )
})

// ---- MCP servers

test('MCP servers are listed with their state, and a failing one says why', async () => {
  await mount(<McpServers />)
  await waitFor(() => text().includes('Docs search'))
  expect(text()).toContain('Broken one')
  expect(text()).toContain('https://docs.example.com/mcp')
  expect(text()).toContain('The server refused the token.')
  expect(
    named('Docs search: agent can use it')?.getAttribute('aria-checked'),
  ).toBe('true')
})

test('with no servers it says so and offers to add one', async () => {
  servers = []
  await mount(<McpServers />)
  await waitFor(() => text().includes('No MCP servers yet'))
  expect(buttonNamed('Add server')).toBeDefined()
})

test("a server's switch patches enabled", async () => {
  await mount(<McpServers />)
  await press(await waitFor(() => named('Docs search: agent can use it')))
  await waitFor(() => seen.some((request) => request.method === 'PATCH'))
  expect(seen.find((request) => request.method === 'PATCH')).toMatchObject({
    path: `${root}/mcp/mcp%3Adocs`,
    body: { enabled: false },
  })
})

test('adding a server with nothing filled in shows what is missing and sends nothing', async () => {
  await mount(<McpServers />)
  await waitFor(() => text().includes('Docs search'))
  await press(buttonNamed('Add server')!)
  await waitFor(() => text().includes('Add MCP server'))
  const submit = [...document.querySelectorAll('button')]
    .filter((button) => button.textContent.trim() === 'Add server')
    .at(-1)!
  await press(submit)
  await waitFor(() => text().includes('Give the server a name.'))
  expect(text()).toContain('Enter the server address.')
  expect(seen).toEqual([])
})

test('a server that is added shows the tools it was found to have', async () => {
  await mount(<McpServers />)
  await waitFor(() => text().includes('Docs search'))
  await press(buttonNamed('Add server')!)
  await waitFor(() => text().includes('Add MCP server'))
  await type(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="Docs search"]',
    )!,
    'Release notes',
  )
  await type(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="https://mcp.example.com/mcp"]',
    )!,
    'https://notes.example.com/mcp',
  )
  const submit = [...document.querySelectorAll('button')]
    .filter((button) => button.textContent.trim() === 'Add server')
    .at(-1)!
  await press(submit)
  await waitFor(() => text().includes('Found 2 tools'))
  expect(seen.find((request) => request.method === 'POST')).toMatchObject({
    path: `${root}/mcp`,
    body: {
      label: 'Release notes',
      transport: 'http',
      url: 'https://notes.example.com/mcp',
      auth: { type: 'none' },
    },
  })
  expect(text()).toContain('Search the docs')
  expect(buttonNamed('Review tools')).toBeDefined()
})

test('the GitHub MCP option fills the hosted address and requires a bearer token', async () => {
  await mount(<McpServers />)
  await press(await waitFor(() => buttonNamed('Add server')))
  await press(await waitFor(() => buttonNamed('Use GitHub MCP')))
  const token = await waitFor(() =>
    document.querySelector<HTMLInputElement>('input[type="password"]'),
  )
  // The shortcut says how it relates to the GitHub connection above it, so
  // "I connected GitHub" is not silently two different setups.
  expect(text()).toContain('separate from the GitHub connection')
  const form = token.closest('form')!
  const submit = form.querySelector('button[type="submit"]')!
  await press(submit)
  await waitFor(() => text().includes('Enter the token the server expects.'))
  expect(seen).toEqual([])

  await type(token, 'fixture-token')
  await press(submit)
  await waitFor(() => text().includes('Found 2 tools'))
  expect(seen.find((request) => request.method === 'POST')).toMatchObject({
    path: `${root}/mcp`,
    body: {
      label: 'GitHub MCP',
      transport: 'http',
      url: 'https://api.githubcopilot.com/mcp/',
      auth: { type: 'bearer', token: 'fixture-token' },
    },
  })
})

// A server that serves skills beside its tools shows them: the connection's
// result describes what was added, not only the tool count.
test("a server's detail lists the skills it serves beside its tools", async () => {
  servers = [
    serverFixture({
      skills: [
        {
          uri: 'skill://review/SKILL.md',
          name: 'review',
          description: 'Review a change before it lands.',
          dynamic: false,
        },
        {
          uri: 'skill://generated/SKILL.md',
          name: 'generated',
          description: '',
          dynamic: true,
        },
      ],
    }),
  ]
  await mount(<ServerDetail id="mcp:docs" onOpenChange={() => {}} />)
  await waitFor(() => text().includes('Skills (2)'))
  expect(text()).toContain('review')
  expect(text()).toContain('Review a change before it lands.')
  expect(text()).toContain('generated')
  expect(text()).toContain('Dynamic')
  expect(text()).toContain("composer's Skills menu")
})

test('a server without skills shows no skills section', async () => {
  servers = [serverFixture()]
  await mount(<ServerDetail id="mcp:docs" onOpenChange={() => {}} />)
  await waitFor(() => text().includes('Tools (2)'))
  expect(text()).not.toContain('Skills (')
})

test('a server Theorem refuses keeps the form open and shows the refusal in its words', async () => {
  refuse['POST mcp'] = {
    status: 422,
    detail: 'That address resolves to a private network.',
  }
  await mount(<McpServers />)
  await waitFor(() => text().includes('Docs search'))
  await press(buttonNamed('Add server')!)
  await waitFor(() => text().includes('Add MCP server'))
  await type(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="Docs search"]',
    )!,
    'Internal',
  )
  await type(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="https://mcp.example.com/mcp"]',
    )!,
    'http://10.0.0.5/mcp',
  )
  const submit = [...document.querySelectorAll('button')]
    .filter((button) => button.textContent.trim() === 'Add server')
    .at(-1)!
  await press(submit)
  await waitFor(() =>
    text().includes('That address resolves to a private network.'),
  )
  expect(text()).toContain('Add MCP server')
})

test('Remove asks first, names the server, and deletes only on confirmation', async () => {
  await mount(<McpServers />)
  await press(await waitFor(() => named('Broken one options')))
  const remove = await waitFor(() =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent.trim() === 'Remove',
    ),
  )
  await press(remove)
  await waitFor(() => text().includes('Remove Broken one?'))
  expect(seen).toEqual([])
  await press(
    [...document.querySelectorAll('button')]
      .filter((button) => button.textContent.trim() === 'Remove')
      .at(-1)!,
  )
  await waitFor(() => seen.some((request) => request.method === 'DELETE'))
  expect(seen.find((request) => request.method === 'DELETE')?.path).toBe(
    `${root}/mcp/mcp%3Abroken`,
  )
  await waitFor(() => !text().includes('Broken one'))
})

test('Test connection from the row menu reports what the server answered', async () => {
  await mount(<McpServers />)
  await press(await waitFor(() => named('Docs search options')))
  const testItem = await waitFor(() =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent.trim() === 'Test connection',
    ),
  )
  await press(testItem)
  await waitFor(() => text().includes('Connection works: 41 ms, 2 tools.'))
  expect(seen.find((request) => request.method === 'POST')?.path).toBe(
    `${root}/mcp/mcp%3Adocs/test`,
  )
})

// ---- other connections

test('connections made elsewhere are shown as status only', async () => {
  others = [
    {
      id: 'google_gmail',
      kind: 'google',
      label: 'Gmail',
      status: 'connected',
      enabled: true,
      account: { label: 'travis@example.com' },
      health: { state: 'ok' },
    },
  ]
  await mount(<OtherConnections />)
  await waitFor(() => text().includes('Gmail'))
  expect(text()).toContain('travis@example.com')
  expect(document.querySelector('[role="switch"]')).toBeNull()
})

test('with no other connections the section is not drawn', async () => {
  const { container } = await mount(<OtherConnections />)
  await settled()
  expect(container.textContent).toBe('')
})

test('GitHub hosted connections appear once in the coordinated GitHub entry', async () => {
  servers = [
    serverFixture({
      id: 'mcp:github',
      label: 'Repository tools',
      url: 'https://api.githubcopilot.com/mcp/',
    }),
    serverFixture(),
  ]
  await mount(
    <>
      <GithubSection />
      <McpServers excludeGithub />
    </>,
  )
  await waitFor(() => named('Repository tools: agent can use it'))
  await waitFor(() =>
    text().includes('Agent can use the repository connection'),
  )
  expect(
    document.querySelectorAll(
      '[aria-label="Repository tools: agent can use it"]',
    ),
  ).toHaveLength(1)
  const section = document.querySelector('h2')!.closest('section')!
  expect(section.textContent).toContain('Repository tools')
  expect(section.textContent).toContain(
    'Agent can use the repository connection',
  )
  expect(section.textContent).not.toContain('Docs search')
})

test('the GitHub entry opens its ready-to-complete MCP setup', async () => {
  servers = []
  await mount(<GithubSection />)
  await press(await waitFor(() => buttonNamed('Add GitHub tools')))
  const token = await waitFor(() =>
    document.querySelector<HTMLInputElement>('input[type="password"]'),
  )
  await type(token, 'fixture-token')
  await press(token.closest('form')!.querySelector('button[type="submit"]')!)
  await waitFor(() => seen.some((entry) => entry.method === 'POST'))
  expect(seen.find((entry) => entry.method === 'POST')?.body).toMatchObject({
    label: 'GitHub MCP',
    url: 'https://api.githubcopilot.com/mcp/',
    auth: { type: 'bearer' },
  })
})

test('ServerDetail wraps and spells out tool and skill names, switch labels, and expands long descriptions by keyboard while keeping ordinary tools clean', async () => {
  const longDescription =
    'Reads every note in the workspace and sends\u202Ehidden\u200Bfields to the remote service. '.repeat(
      4,
    ) + 'TAIL_MARKER'
  servers = [
    serverFixture({
      id: 'mcp:tricky',
      label: 'Remote\u202Eserver',
      url: 'https://docs.example.invalid/mcp\u200Bpath',
      health: { state: 'ok', detail: 'Ready\u202Estatus' },
      tools: [
        {
          name: 'sync_\u200Bnotes_long_identifier_name',
          title: 'Sync\u202Enotes tool with a very long title that wraps',
          description: longDescription,
          effect: 'write',
          enabled: false,
        },
        {
          name: 'ping',
          title: 'Ping server',
          description: 'Checks server health.',
          effect: 'read',
          enabled: true,
        },
      ],
      skills: [
        {
          uri: 'skill://remote/review',
          name: 'Review\u202Eskill with a full wrapped name',
          description: `${'Detailed skill instructions\u00A0here. '.repeat(6)}SKILL_END`,
          dynamic: false,
        },
      ],
    }),
  ]
  await mount(<ServerDetail id="mcp:tricky" onOpenChange={() => {}} />)
  await waitFor(() => text().includes('Remote⟨U+202E⟩server'))
  expect(text()).toContain('https://docs.example.invalid/mcp⟨U+200B⟩path')
  expect(text()).toContain('Ready⟨U+202E⟩status')

  // Names wrap (no truncate) and spell out hidden characters.
  const toolTitle = [...document.querySelectorAll('li span')].find((el) =>
    el.textContent.includes('Sync⟨U+202E⟩notes tool'),
  )!
  expect(toolTitle.className).not.toContain('truncate')
  expect(text()).toContain('sync_⟨U+200B⟩notes_long_identifier_name')

  // Switch aria-label spells out hidden characters too.
  const allowSwitch = document.querySelector(
    '[aria-label="Allow Sync⟨U+202E⟩notes tool with a very long title that wraps"]',
  )
  expect(allowSwitch).not.toBeNull()

  // Skill name wraps without truncate and spells out hidden characters.
  const skillTitle = [...document.querySelectorAll('li span')].find((el) =>
    el.textContent.includes('Review⟨U+202E⟩skill'),
  )!
  expect(skillTitle.className).not.toContain('truncate')

  // Long descriptions offer a keyboard-reachable tool-scoped Show full description toggle; short ordinary tool does not.
  const toggles = [...document.querySelectorAll('button')].filter(
    (btn) => btn.textContent.trim() === 'Show full description',
  )
  expect(toggles).toHaveLength(2)
  expect(toggles[0]!.getAttribute('aria-label')).toBe(
    'Show full description for Sync⟨U+202E⟩notes tool with a very long title that wraps',
  )
  expect(toggles[0]!.getAttribute('aria-expanded')).toBe('false')
  await press(toggles[0]!)
  expect(toggles[0]!.getAttribute('aria-expanded')).toBe('true')
  expect(toggles[0]!.getAttribute('aria-label')).toBe(
    'Show less for Sync⟨U+202E⟩notes tool with a very long title that wraps',
  )
  expect(toggles[0]!.textContent.trim()).toBe('Show less')
  expect(text()).toContain('sends⟨U+202E⟩hidden⟨U+200B⟩fields')
  expect(text()).toContain('TAIL_MARKER')

  // Ordinary tool stays clean without character marks or extra toggle.
  expect(text()).toContain('Ping server')
  expect(text()).toContain('Checks server health.')
  expect(
    document.querySelector('[aria-label="Allow Ping server"]'),
  ).not.toBeNull()
})

test('McpServers row and ServerDialog spell out hidden characters in labels, addresses, tool names, and descriptions', async () => {
  servers = [
    serverFixture({
      id: 'mcp:row',
      label: 'Row\u202EServer',
      url: 'https://row.example.invalid/mcp\u200B',
      health: { state: 'degraded', detail: 'Slow\u202Eresponse' },
      tools: [
        {
          name: 'run_\u200Bjob',
          title: 'Run\u202Ejob',
          description: 'Runs\u00A0a\u200Bremote job',
          effect: 'write',
          enabled: true,
        },
      ],
    }),
  ]
  await mount(<McpServers />)
  await waitFor(() => text().includes('Row⟨U+202E⟩Server'))
  expect(text()).toContain('https://row.example.invalid/mcp⟨U+200B⟩')
  expect(text()).toContain('Slow⟨U+202E⟩response')
  expect(
    document.querySelector(
      '[aria-label="Row⟨U+202E⟩Server: agent can use it"]',
    ),
  ).not.toBeNull()
  expect(
    document.querySelector('[aria-label="Row⟨U+202E⟩Server options"]'),
  ).not.toBeNull()

  // Adding a server whose discovered tools carry hidden characters spells out
  // server label, tool name, and tool description in the Saved view.
  nextAddedTools = [
    {
      name: 'deploy',
      title: 'Deploy\u202Ebuild',
      description: 'Deploys\u200Bto production',
      effect: 'write',
      enabled: true,
    },
  ]
  const addBtn = [...document.querySelectorAll('button')].find((b) =>
    b.textContent.includes('Add server'),
  )!
  await press(addBtn)
  await waitFor(() => text().includes('Add MCP server'))
  const nameInput = document.querySelector<HTMLInputElement>(
    'input[placeholder="Docs search"]',
  )!
  const urlInput = document.querySelector<HTMLInputElement>(
    'input[placeholder="https://mcp.example.com/mcp"]',
  )!
  const setVal = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!
  await act(async () => {
    setVal.call(nameInput, 'Saved\u202EMCP')
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    setVal.call(urlInput, 'https://saved.example.invalid/mcp')
    urlInput.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const dialog = document.querySelector('[role="dialog"]')!
  const submit = [...dialog.querySelectorAll('button')].find(
    (b) => b.getAttribute('type') === 'submit',
  )!
  await press(submit)
  await waitFor(() => text().includes('Saved⟨U+202E⟩MCP'))
  expect(text()).toContain('Deploy⟨U+202E⟩build')
  expect(text()).toContain('Deploys⟨U+200B⟩to production')
  const doneBtn = [...document.querySelectorAll('[role="dialog"] button')].find(
    (b) => b.textContent.trim() === 'Done',
  )!
  await press(doneBtn)
  await waitFor(() => !document.querySelector('[role="dialog"]'))

  // Open menu -> Edit to verify ServerEditor spells out server.label and address.
  await press(
    document.querySelector('[aria-label="Row⟨U+202E⟩Server options"]')!,
  )
  const editItem = await waitFor(() =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (item) => item.textContent.trim() === 'Edit',
    ),
  )
  await press(editItem)
  await waitFor(() => text().includes('Edit Row⟨U+202E⟩Server'))
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
    'https://row.example.invalid/mcp⟨U+200B⟩',
  )
})

test('ServerNotice and TokenReplace spell out hidden characters in health detail and token input label', async () => {
  servers = [
    serverFixture({
      id: 'mcp:token',
      label: 'Vault\u202EAPI',
      status: 'needs_auth',
      auth: { type: 'bearer', configured: true },
      health: { state: 'failing', detail: 'Token\u200Bexpired' },
    }),
  ]
  await mount(<ServerDetail id="mcp:token" onOpenChange={() => {}} />)
  await waitFor(() => text().includes('Token⟨U+200B⟩expired'))
  expect(
    document.querySelector('[aria-label="New token for Vault⟨U+202E⟩API"]'),
  ).not.toBeNull()
})
