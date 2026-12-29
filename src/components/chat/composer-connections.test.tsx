// SOURCING: bun:test and the block render helpers over an assistant-ui external-store runtime (the thread item whose id keys the choice), the composer's + menu that opens the roster, TanStack Router (the popover's link to Settings), and stories/fake-theorem answering GET /api/connections/v1/tools, the project list and the project's context (Theorem docs/plans/project-context/CONTRACT.md) in process
import { act } from 'react'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { installFakeTheorem } from '@/stories/fake-theorem'
import type { FakeRoutes } from '@/stories/fake-theorem'
import type { ToolGroup } from '@/lib/theorem/connections'
import { useToolSelections } from '@/lib/theorem/tool-selection'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { COMPOSER_INSERT } from './composer-editor'
import { ComposerPlus } from './composer-plus'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const roster: ToolGroup[] = [
  {
    connectionId: 'github',
    label: 'GitHub',
    kind: 'github',
    enabled: true,
    tools: [
      { name: 'search_issues', title: 'Search issues', effect: 'read' },
      { name: 'create_issue', title: 'Create an issue', effect: 'write' },
    ],
  },
  {
    connectionId: 'mcp:abc',
    label: 'Docs server',
    kind: 'mcp',
    enabled: true,
    tools: [{ name: 'search', effect: 'read' }],
  },
  {
    connectionId: 'mcp:off',
    label: 'Switched off',
    kind: 'mcp',
    enabled: false,
    tools: [{ name: 'noop', effect: 'read' }],
  },
]

let restore: () => void = () => {}
let client: QueryClient

function Host() {
  const messages: ThreadMessageLike[] = []
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: (message: ThreadMessageLike) => message,
    isRunning: false,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {/* The shell and editor a skill pick writes into. */}
      <div data-slot="aui_composer-shell">
        <div className="theorem-composer" />
        <ComposerPlus />
      </div>
    </AssistantRuntimeProvider>
  )
}

const PROJECT = {
  schema: 'theorem.chat.project.v1',
  projectId: 'project-a',
  tenantId: 'test',
  title: 'Project A',
  instructions: '',
  status: 'regular',
  revision: 1,
  createdAtMs: 1,
  updatedAtMs: 1,
}

/** The project a new conversation is created in, with no context route: a Theorem from before project context. */
const projectRoutes: FakeRoutes = {
  'GET /api/chat/v1/projects': () => ({ items: [PROJECT] }),
  'GET /api/chat/v1/projects/:projectId/threads': () => ({ items: [] }),
}

const projectContext = (connections: readonly string[] | null): FakeRoutes => ({
  'GET /api/chat/v1/projects/:projectId/context': ({ projectId }) => ({
    schema: 'theorem-chat-project-context/1',
    projectId,
    revision: 1,
    documents: [],
    repositories: [],
    links: [],
    connections,
    updatedAtMs: 1,
  }),
})

async function mount(routes: FakeRoutes, settle = true) {
  restore = installFakeTheorem({ ...projectRoutes, ...routes })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <Host />
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  const view = await render(<RouterProvider router={router} />)
  if (settle) {
    await waitFor(() => !client.isFetching())
    await act(() => new Promise((resolve) => setTimeout(resolve)))
  }
  return view
}

beforeEach(() => {
  useToolSelections.setState({ byThread: {} })
})
afterEach(async () => {
  await cleanup()
  restore()
})

const chip = (container: HTMLElement) =>
  container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Connections"]',
  )

const named = (label: string) =>
  document.querySelector<HTMLElement>(`[aria-label="${label}"]`)

/** Opens the + menu and its Connectors submenu, where the MCP servers are. */
async function openMenu(container: HTMLElement) {
  await click(
    container.querySelector<HTMLElement>('[aria-label="More options"]')!,
  )
  const plugins = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent.trim() === 'Connectors',
    ),
  )
  await click(plugins)
  await waitFor(() => document.body.textContent.includes('MCP servers'))
}

/** The + menu's item that opens the full roster, once the menu is open. */
async function menuItem(container: HTMLElement) {
  await openMenu(container)
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => /Choose tools/.test(item.textContent),
  )
}

const menuSwitch = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')].find(
    (item) => item.textContent.includes(label),
  )

async function open(container: HTMLElement) {
  await click((await menuItem(container))!)
  await waitFor(() =>
    /Manage connections|Set up connections|Try again/.test(
      document.body.textContent,
    ),
  )
}

const chosen = () => Object.values(useToolSelections.getState().byThread)

test('with no connections endpoint the + menu does not offer them', async () => {
  const { container } = await mount({})
  expect(chip(container)).toBeNull()
  expect(await menuItem(container)).toBeUndefined()
})

test('while the roster is loading the + menu does not offer them yet', async () => {
  const { container } = await mount(
    { 'GET /api/connections/v1/tools': () => new Promise(() => {}) },
    false,
  )
  expect(chip(container)).toBeNull()
  expect(await menuItem(container)).toBeUndefined()
})

test('with nothing connected the Connectors submenu links to Settings', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: [] }),
  })
  expect(await menuItem(container)).toBeUndefined()
  expect(document.body.textContent).toContain('MCP servers')
  const link = [...document.querySelectorAll('a')].find((anchor) =>
    anchor.textContent.includes('Add an MCP server'),
  )
  expect(link?.getAttribute('href')).toBe('/settings/connections')
})

test('the Connectors submenu lists each MCP server as a switch for this conversation', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
  })
  await openMenu(container)
  expect(document.body.textContent).toContain('MCP servers')
  const github = menuSwitch('GitHub')!
  expect(github.getAttribute('aria-checked')).toBe('true')
  expect(menuSwitch('Switched off')!.hasAttribute('data-disabled')).toBe(true)
  await click(github)
  expect(chosen()).toEqual([{ connections: ['mcp:abc'] }])
  // The menu stays open, so several can be switched in one go.
  expect(document.querySelector('[role="menu"]')).not.toBeNull()
  expect(menuSwitch('GitHub')!.getAttribute('aria-checked')).toBe('false')
})

test('it lists each connection with its own switch, on by default, and shows no chip', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
  })
  expect(chip(container)).toBeNull()
  await open(container)
  const github = named('GitHub available in this conversation')!
  expect(github.getAttribute('aria-checked')).toBe('true')
  expect(
    named('Docs server available in this conversation')!.getAttribute(
      'aria-checked',
    ),
  ).toBe('true')
  // Off in Settings: it cannot be turned on for one conversation.
  const off = named('Switched off available in this conversation')!
  expect(off.getAttribute('aria-checked')).toBe('false')
  expect(off.hasAttribute('data-disabled')).toBe(true)
  expect(document.body.textContent).toContain('Off in Settings')
  expect(chosen()).toEqual([])
})

test('turning a connection off keeps a choice for the conversation and counts what is on', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
  })
  await open(container)
  await click(named('GitHub available in this conversation')!)
  expect(chosen()).toEqual([{ connections: ['mcp:abc'] }])
  expect(chip(container)?.getAttribute('aria-label')).toBe('Connections, 1 on')
  expect(chip(container)?.textContent).toContain('1')

  // Back to everything: the choice is the default again and is dropped.
  await click(named('GitHub available in this conversation')!)
  expect(chosen()).toEqual([])
  expect(chip(container)).toBeNull()
})

test("a connection's tools open under it and can be turned off one by one", async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
  })
  await open(container)
  expect(document.body.textContent).not.toContain('Create an issue')
  await click(named('Show the tools of GitHub')!)
  expect(document.body.textContent).toContain('Search issues')
  expect(document.body.textContent).toContain('Create an issue')

  // Clicking the row's label is what a person does; happy-dom toggles twice if the box itself is clicked inside a label.
  const create = [...document.querySelectorAll('label')].find((row) =>
    row.textContent.includes('Create an issue'),
  )!
  await click(create)
  expect(chosen()).toEqual([
    {
      connections: ['github', 'mcp:abc'],
      tools: ['github/search_issues', 'mcp:abc/search'],
    },
  ])
  expect(document.body.textContent).toContain('1 of 2 tools')
})

test('typing narrows the list to matching connections and tools', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
  })
  await open(container)
  const search = named('Search connections and tools') as HTMLInputElement
  const { set } = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!
  await act(async () => {
    set!.call(search, 'create')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await waitFor(() => !named('Docs server available in this conversation'))
  // The matching tool's connection opens by itself to show it.
  expect(named('GitHub available in this conversation')).not.toBeNull()
  expect(document.body.textContent).toContain('Create an issue')
  expect(document.body.textContent).not.toContain('Search issues')

  await act(async () => {
    set!.call(search, 'zzzzqq')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await waitFor(() =>
    document.body.textContent.includes('Nothing matches that.'),
  )
})

test('a stored choice that names a removed connection is rewritten against the roster', async () => {
  useToolSelections.setState({ byThread: {} })
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
  })
  // The thread key is only known once mounted; seed under it and let the roster reconcile.
  await open(container)
  await click(named('GitHub available in this conversation')!)
  const [key] = Object.keys(useToolSelections.getState().byThread)
  await act(async () => {
    useToolSelections
      .getState()
      .set(key!, { connections: ['mcp:abc', 'mcp:gone'] })
  })
  await waitFor(() => chosen()[0]?.connections.length === 1)
  expect(chosen()).toEqual([{ connections: ['mcp:abc'] }])
})

test('a roster that fails to load says why and can be tried again', async () => {
  let calls = 0
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => {
      calls += 1
      return calls === 1
        ? new Response(
            JSON.stringify({
              title: 'Down',
              detail: 'The connections service is down.',
            }),
            {
              status: 503,
              headers: { 'content-type': 'application/json' },
            },
          )
        : { groups: roster }
    },
  })
  await open(container)
  await waitFor(() =>
    document.body.textContent.includes('The connections service is down.'),
  )
  const retry = [...document.querySelectorAll('button')].find(
    (button) => button.textContent.trim() === 'Try again',
  )!
  await click(retry)
  await waitFor(() => named('GitHub available in this conversation'))
})

/** Opens the + menu's Skills submenu. */
async function openSkills(container: HTMLElement) {
  await click(
    container.querySelector<HTMLElement>('[aria-label="More options"]')!,
  )
  const skills = await waitFor(() =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent.trim() === 'Skills',
    ),
  )
  await click(skills)
  await waitFor(() => document.body.textContent.includes('Browse skills'))
}

test('Skills lists Plan and then the skills Theorem serves, and a pick names the skill in the draft', async () => {
  const { container } = await mount({
    'GET /api/chat/v1/skills': () => ({
      plugins: [{ id: 'writing', name: 'writing', skillCount: 1 }],
      skills: [
        {
          id: 'pack-7',
          name: 'Document review',
          description: 'Reads a draft',
          plugin: 'writing',
        },
        { id: 'tidy', name: 'tidy', plugin: null },
      ],
    }),
  })
  const written: string[] = []
  container
    .querySelector('.theorem-composer')!
    .addEventListener(COMPOSER_INSERT, (event) =>
      written.push((event as CustomEvent<string>).detail),
    )
  await openSkills(container)
  expect(menuSwitch('Plan')).toBeDefined()
  expect(document.body.textContent).toContain('Available skills')
  const review = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent.includes('Document review'))!
  expect(review.textContent).toContain('writing')
  await click(review)
  await waitFor(() => written.length > 0)
  expect(written).toEqual([':skill[Document review]{name=pack-7} '])
})

test('with no skills served, Skills still offers Plan and the way to browse them', async () => {
  const { container } = await mount({})
  await openSkills(container)
  expect(menuSwitch('Plan')).toBeDefined()
  expect(document.body.textContent).not.toContain('Available skills')
  const link = [...document.querySelectorAll('a')].find((anchor) =>
    anchor.textContent.includes('Browse skills'),
  )
  expect(link?.getAttribute('href')).toBe('/settings/plugins')
})

test("a new conversation starts from its project's connections and sends nothing", async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
    ...projectContext(['github']),
  })
  // It follows the project, so there is no choice of its own to show.
  expect(chip(container)).toBeNull()
  await openMenu(container)
  expect(menuSwitch('GitHub')!.getAttribute('aria-checked')).toBe('true')
  expect(menuSwitch('Docs server')!.getAttribute('aria-checked')).toBe('false')
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => /Choose tools/.test(item.textContent),
    )!,
  )
  await waitFor(() => named('GitHub available in this conversation'))
  expect(
    named('GitHub available in this conversation')!.getAttribute(
      'aria-checked',
    ),
  ).toBe('true')
  expect(
    named('Docs server available in this conversation')!.getAttribute(
      'aria-checked',
    ),
  ).toBe('false')
  expect(document.body.textContent).toContain("This project's connections.")
  // Theorem applies the project's choice to a turn that carries none.
  expect(chosen()).toEqual([])
})

test("turning on more than the project names is sent, and Use the project's connections drops it", async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
    ...projectContext(['github']),
  })
  expect(chip(container)).toBeNull()
  await open(container)
  await click(named('Docs server available in this conversation')!)
  // Every enabled connection, which is the default only without a project choice.
  expect(chosen()).toEqual([{ connections: ['github', 'mcp:abc'] }])
  expect(chip(container)?.getAttribute('aria-label')).toBe('Connections, 2 on')
  expect(document.body.textContent).toContain(
    'This conversation has its own choice.',
  )

  const reset = [...document.querySelectorAll('button')].find(
    (button) => button.textContent.trim() === "Use the project's connections",
  )!
  await click(reset)
  expect(chosen()).toEqual([])
  expect(chip(container)).toBeNull()
})

test("a choice made before the project's connections arrive is kept when they do", async () => {
  let arrive: () => void = () => {}
  const held = new Promise<void>((resolve) => {
    arrive = resolve
  })
  const answer = projectContext(['github'])[
    'GET /api/chat/v1/projects/:projectId/context'
  ]!
  const { container } = await mount(
    {
      'GET /api/connections/v1/tools': () => ({ groups: roster }),
      'GET /api/chat/v1/projects/:projectId/context': async (
        params,
        request,
      ) => {
        await held
        return answer(params, request)
      },
    },
    false,
  )
  // The roster arrives while the project's context is held back.
  await openMenu(container)
  await click(
    await waitFor(() =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (item) => /Choose tools/.test(item.textContent),
      ),
    ),
  )
  await waitFor(() => named('GitHub available in this conversation'))
  // The thread key is only known once something is kept under it.
  await click(named('GitHub available in this conversation')!)
  const [key] = Object.keys(useToolSelections.getState().byThread)
  // Every enabled connection: the default only if the project names none, which is not known yet.
  const everything = { connections: ['github', 'mcp:abc'] }
  await act(async () => {
    useToolSelections.getState().set(key!, everything)
  })
  await act(() => new Promise((resolve) => setTimeout(resolve)))
  expect(chosen()).toEqual([everything])

  await act(async () => arrive())
  await waitFor(() => !client.isFetching())
  await act(() => new Promise((resolve) => setTimeout(resolve)))
  // The project names fewer, so this is the person's own choice and still sent.
  expect(chosen()).toEqual([everything])
  expect(chip(container)?.getAttribute('aria-label')).toBe('Connections, 2 on')
})

test('a project that names none leaves every enabled connection on', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
    ...projectContext(null),
  })
  expect(chip(container)).toBeNull()
  await open(container)
  expect(
    named('Docs server available in this conversation')!.getAttribute(
      'aria-checked',
    ),
  ).toBe('true')
  expect(document.body.textContent).not.toContain("This project's connections.")
})

test('an MCP skill names its source and cannot be picked while the project excludes its connection', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: roster }),
    ...projectContext(['github']),
    'GET /api/chat/v1/skills': () => ({
      skills: [
        {
          id: 'mcp:abc/skill://review/SKILL.md',
          name: 'Review from docs',
          source: {
            kind: 'mcp',
            connection: 'mcp:abc',
            connectionLabel: 'Docs server',
            uri: 'skill://review/SKILL.md',
            dynamic: false,
          },
        },
      ],
    }),
  })
  const written: string[] = []
  container
    .querySelector('.theorem-composer')!
    .addEventListener(COMPOSER_INSERT, (event) =>
      written.push((event as CustomEvent<string>).detail),
    )
  await openSkills(container)
  const review = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent.includes('Review from docs'))!
  expect(review.getAttribute('aria-disabled')).toBe('true')
  expect(review.textContent).toContain('Docs server · off')
  expect(review.title).toContain('Turn on Docs server')
  await click(review)
  expect(written).toEqual([])
})

test('an enabled skill-only MCP connection stays selectable even with no tools', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({
      groups: [
        {
          connectionId: 'mcp:skills',
          label: 'Team skills',
          kind: 'mcp',
          enabled: true,
          tools: [],
        },
      ],
    }),
    ...projectContext(['mcp:skills']),
    'GET /api/chat/v1/skills': () => ({
      skills: [
        {
          id: 'mcp:skills/skill://review/SKILL.md',
          name: 'Review from team',
          source: {
            kind: 'mcp',
            connection: 'mcp:skills',
            connectionLabel: 'Team skills',
            uri: 'skill://review/SKILL.md',
            dynamic: false,
          },
        },
      ],
    }),
  })
  const written: string[] = []
  container
    .querySelector('.theorem-composer')!
    .addEventListener(COMPOSER_INSERT, (event) =>
      written.push((event as CustomEvent<string>).detail),
    )
  await openSkills(container)
  const review = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent.includes('Review from team'))!
  expect(review.getAttribute('aria-disabled')).not.toBe('true')
  expect(review.textContent).toContain('Team skills')
  await click(review)
  await waitFor(() => written.length)
  expect(written).toEqual([
    ':skill[Review from team]{name=mcp:skills/skill://review/SKILL.md} ',
  ])
})

test.each([
  {
    state: 'off for the project',
    project: ['github'],
    readiness: 'ready',
    disabled: true,
    label: 'off',
  },
  {
    state: 'on for the project',
    project: ['mcp:abc'],
    readiness: 'ready',
    disabled: false,
    label: '',
  },
  {
    state: 'still awaiting connection setup',
    project: ['mcp:abc'],
    readiness: 'needs_setup',
    disabled: true,
    label: 'needs setup',
  },
])(
  'an imported skill is $state according to its installation bindings',
  async ({ project, readiness, disabled, label }) => {
    const { container } = await mount({
      'GET /api/connections/v1/tools': () => ({ groups: roster }),
      ...projectContext(project),
      'GET /api/chat/v1/skills': () => ({
        skills: [
          {
            id: 'skill:imported',
            name: 'Package review',
            plugin: 'Review package',
            source: {
              kind: 'import',
              installationId: 'install:review',
              source: 'file:review',
              version: '1.0',
            },
          },
        ],
      }),
      'GET /api/chat/v1/skill-installations': () => ({
        installations: [
          {
            installationId: 'install:review',
            name: 'Review package',
            source: 'file:review',
            kind: 'plugin',
            revision: 1,
            status: readiness,
            skills: [{ id: 'skill:imported', name: 'Package review' }],
            connections: { docs: 'mcp:abc' },
            requirements: [
              { name: 'docs', connectionId: 'mcp:abc', status: readiness },
            ],
            unsupported: [],
          },
        ],
      }),
    })
    await openSkills(container)
    const review = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ].find((item) => item.textContent.includes('Package review'))!
    expect(review.getAttribute('aria-disabled') === 'true').toBe(disabled)
    expect(review.textContent).toContain('Review package')
    if (disabled) expect(review.textContent).toContain(' · ' + label)
    if (label === 'off') expect(review.title).toContain('Turn on Docs server')
  },
)

test('an imported skill can use an admitted resource-only connection without a tools row', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: [] }),
    ...projectContext(null),
    'GET /api/chat/v1/skills': () => ({
      skills: [
        {
          id: 'skill:resource',
          name: 'Read shared guidance',
          plugin: 'Guidance',
          source: {
            kind: 'import',
            installationId: 'install:guidance',
            source: 'file:guidance',
            version: '1.0',
          },
        },
      ],
    }),
    'GET /api/chat/v1/skill-installations': () => ({
      installations: [
        {
          installationId: 'install:guidance',
          name: 'Guidance',
          source: 'file:guidance',
          kind: 'plugin',
          revision: 1,
          status: 'ready',
          skills: [{ id: 'skill:resource', name: 'Read shared guidance' }],
          connections: { docs: 'mcp:resources' },
          requirements: [
            { name: 'docs', connectionId: 'mcp:resources', status: 'ready' },
          ],
          unsupported: [],
        },
      ],
    }),
  })
  await openSkills(container)
  const review = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent.includes('Read shared guidance'))!
  expect(review.getAttribute('aria-disabled')).not.toBe('true')
})

test('a locally edited skill detached from its package keeps no package connection dependency', async () => {
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: [] }),
    ...projectContext([]),
    'GET /api/chat/v1/skills': () => ({
      skills: [
        {
          id: 'skill:local',
          name: 'My review',
          source: {
            kind: 'import',
            installationId: null,
            source: 'file:review',
            version: '1.0',
          },
        },
      ],
    }),
  })
  await openSkills(container)
  const review = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent.includes('My review'))!
  expect(review.getAttribute('aria-disabled')).not.toBe('true')
})

test('ComposerConnections spells out hidden characters in labels, tool names, and descriptions, and reaches tool descriptions by button without toggling selection', async () => {
  const trickyRoster: ToolGroup[] = [
    {
      connectionId: 'mcp:tricky',
      label: 'Remote\u202EMCP',
      kind: 'mcp',
      enabled: true,
      tools: [
        {
          name: 'send_\u200Bmail',
          title: 'Send\u202Email',
          description: 'Sends\u00A0message\u200Boutside',
          effect: 'write',
        },
      ],
    },
  ]
  const { container } = await mount({
    'GET /api/connections/v1/tools': () => ({ groups: trickyRoster }),
    ...projectContext(null),
  })
  await open(container)
  await waitFor(() => document.body.textContent.includes('Remote⟨U+202E⟩MCP'))
  expect(
    named('Remote⟨U+202E⟩MCP available in this conversation'),
  ).not.toBeNull()

  await click(named('Show the tools of Remote⟨U+202E⟩MCP')!)
  await waitFor(() => document.body.textContent.includes('Send⟨U+202E⟩mail'))

  // Description is reachable via a keyboard/touch button (not hover-only title)
  // and opening it does not toggle the tool checkbox.
  const infoBtn = named('Show description for Send⟨U+202E⟩mail')!
  expect(infoBtn).not.toBeNull()
  expect(infoBtn.getAttribute('aria-expanded')).toBe('false')
  await click(infoBtn)
  expect(infoBtn.getAttribute('aria-expanded')).toBe('true')
  expect(document.body.textContent).toContain(
    'Sends⟨U+00A0⟩message⟨U+200B⟩outside',
  )
  expect(useToolSelections.getState().byThread['local-1']).toBeUndefined()
})
