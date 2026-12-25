import { afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import {
  ThreadSearch,
  matchSearchQuery,
} from '@/components/assistant-ui/elements/thread-search'
import type { SearchableThread } from '@/components/assistant-ui/elements/thread-search'
import { RenameField } from './thread-row'
import { cleanup, click, render } from '../../../test/blocks/render'

afterEach(async () => {
  await cleanup()
})

const SAMPLE_THREADS: ReadonlyArray<SearchableThread> = [
  {
    id: 't-1',
    title: 'Coastal kelp-reef optical pass',
    group: 'Semantic UI',
    preview: 'Calibrating matte glass transmission',
    pinned: true,
  },
  {
    id: 't-2',
    title: 'Source card squircle curvature',
    group: 'Semantic UI',
    preview: '3-across 1-row compact layout',
  },
  {
    id: 't-3',
    title: 'Neon S3 media storage boundary',
    group: 'Platform',
    preview: '',
  },
]

/** The live panel over the sample projects, with the Theorem project open. */
async function renderPanel() {
  const { AssistantRuntimeProvider, useExternalStoreRuntime } = await import(
    '@assistant-ui/react'
  )
  const { QueryClient, QueryClientProvider } = await import(
    '@tanstack/react-query'
  )
  const {
    Outlet,
    RouterProvider,
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
  } = await import('@tanstack/react-router')
  const { SidebarProvider } = await import('@/components/coss/sidebar')
  const { useShell } = await import('@/components/shell/shell-state')
  const { organizationKey } = await import('@/lib/theorem/organization')
  const { organizationFixture } = await import(
    '@/stories/fixtures/organization'
  )
  const { OrganizedPanel } = await import('./organized-panel')

  const now = 1_765_400_000_000
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(organizationKey, {
    ...organizationFixture(now),
    served: true,
    complete: true,
  })

  useShell.setState({
    organizeOpen: { 'project:project-theorem': true },
  })

  function RuntimeShell() {
    const runtime = useExternalStoreRuntime({
      messages: [] as readonly ThreadMessageLike[],
      convertMessage: (msg) => msg,
      onNew: async () => {},
    })
    return (
      <QueryClientProvider client={client}>
        <AssistantRuntimeProvider runtime={runtime}>
          <SidebarProvider>
            <div className="h-[720px] w-[320px]">
              <OrganizedPanel />
              <Outlet />
            </div>
          </SidebarProvider>
        </AssistantRuntimeProvider>
      </QueryClientProvider>
    )
  }

  const root = createRootRoute({ component: RuntimeShell })
  const indexRoute = createRoute({ getParentRoute: () => root, path: '/' })
  const threadRoute = createRoute({
    getParentRoute: () => root,
    path: '/c/$threadId',
  })
  const projectRoute = createRoute({
    getParentRoute: () => root,
    path: '/projects/$projectId',
  })
  const router = createRouter({
    routeTree: root.addChildren([indexRoute, threadRoute, projectRoute]),
    history: createMemoryHistory({
      initialEntries: ['/c/thread-app-gallery'],
    }),
  })

  const { container } = await render(<RouterProvider router={router} />)
  return { container, router }
}

describe('Sidebar interior search & lifecycle (N-02, N-03, AC-15, AC-16)', () => {
  test('ThreadSearch renders adjacent New thread action, maintains valid aria-activedescendant, shows project context, and returns focus on Clear search', async () => {
    let created = 0
    const selected: Array<string> = []

    function Harness() {
      const [query, setQuery] = useState('')
      const [activeId, setActiveId] = useState('t-1')
      const matches = SAMPLE_THREADS.filter((t) => matchSearchQuery(t, query))
      const active = matches.some((t) => t.id === activeId)
        ? activeId
        : (matches[0]?.id ?? '')
      return (
        <ThreadSearch
          threads={SAMPLE_THREADS}
          query={query}
          activeId={active}
          onQueryChange={setQuery}
          onActiveChange={setActiveId}
          onSelect={(id) => selected.push(id)}
          listWhenEmpty={false}
          adjacentAction={
            <button
              type="button"
              aria-label="New thread"
              onClick={() => {
                created += 1
              }}
            >
              +
            </button>
          }
        />
      )
    }

    const { container } = await render(<Harness />)
    const searchEl = container.querySelector('[role="search"]')
    expect(searchEl).not.toBeNull()

    const newThreadBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="New thread"]',
    )!
    expect(searchEl!.contains(newThreadBtn)).toBe(true)
    await click(newThreadBtn)
    expect(created).toBe(1)

    const input = container.querySelector<HTMLInputElement>(
      'input[role="combobox"]',
    )!
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(container.querySelector('[data-slot="thread-search-clear"]')).toBeNull()

    // Type query with surrounding spaces (trimmed matching) -> shows flat results with project context.
    await act(async () => {
      input.focus()
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, '  squircle  ')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    expect(input.getAttribute('aria-expanded')).toBe('true')
    const activeDescId = input.getAttribute('aria-activedescendant')
    expect(activeDescId).toBeTruthy()
    const activeOption = document.getElementById(activeDescId!)
    expect(activeOption).not.toBeNull()
    expect(activeOption!.textContent).toContain('Source card squircle curvature')
    expect(activeOption!.textContent).toContain(
      'Semantic UI · 3-across 1-row compact layout',
    )

    // Narrow query to 0 matches -> aria-activedescendant clears cleanly (never dangles!).
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, 'zzzz_no_match')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(input.getAttribute('aria-activedescendant')).toBeNull()
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'No thread matches “zzzz_no_match”',
    )

    // Click Clear search -> clears query and restores focus directly to the input!
    const clearBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="thread-search-clear"]',
    )!
    await act(async () => {
      clearBtn.focus()
    })
    await click(clearBtn)
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
  })

  test('RenameField preserves IME composition (isComposing and keyCode 229) without premature commit and cancels cleanly on Escape', async () => {
    const committed: Array<string> = []
    let doneCount = 0

    const { container } = await render(
      <RenameField
        title="Initial title"
        onCommit={(next) => committed.push(next)}
        onDone={() => {
          doneCount += 1
        }}
      />,
    )
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Rename thread"]',
    )!

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(input, '日本語タイトル')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // Enter during active IME composition (isComposing = true) MUST NOT commit.
    await act(async () => {
      const imeEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        isComposing: true,
      })
      input.dispatchEvent(imeEnter)
    })
    expect(committed).toEqual([])
    expect(doneCount).toBe(0)

    // Enter with legacy IME keyCode 229 MUST NOT commit either.
    await act(async () => {
      const key229 = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
      })
      Object.defineProperty(key229, 'keyCode', { value: 229 })
      input.dispatchEvent(key229)
    })
    expect(committed).toEqual([])
    expect(doneCount).toBe(0)

    // Plain Enter after composition ends commits the trimmed new title once.
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    expect(committed).toEqual(['日本語タイトル'])
    expect(doneCount).toBe(1)
  })

  test('ComposableThreadRowContent renders 3-band T3 hierarchy, folds absent metadata on ordinary threads, deduplicates project context in folders, and renders ProjectMonogram', async () => {
    const {
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      moveSidebarRowToken,
      setSidebarRowLineKept,
    } = await import('@/lib/theorem/thread-row-layout')
    const { ComposableThreadRowContent } = await import('./thread-row-bands')
    const { ProjectMonogram } = await import('./project-monogram')

    // 1. A rich pinned card renders the marks beside a bold title over one line of facts
    const rich = await render(
      <div>
        <ProjectMonogram name="Theorem-UI" />
        <ComposableThreadRowContent
          variant="card"
          layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
          data={{
            title: 'Semantic UI 1.1 — readable source previews',
            projectName: 'Theorem-UI',
            environmentLabel: 'Personal workspace',
            outputsLabel: 'Review · 2',
            branchLabel: 'Layout',
            providerVendor: 'anthropic',
            modelLabel: 'Opus 5.6',
            effortLabel: 'max',
            contextPercent: 42,
            pinned: true,
            unread: true,
            isActive: true,
            status: { kind: 'done', label: 'Done' },
            ageLabel: '8m',
          }}
        />
      </div>,
    )
    expect(
      rich.container
        .querySelector('[data-slot="project-monogram"]')
        ?.getAttribute('data-monogram'),
    ).toBe('TU')
    const beside = rich.container.querySelector('[data-row-band="start"]')
    expect(beside?.querySelector('[data-status="done"]')).not.toBeNull()
    expect(
      beside?.querySelector('[data-model-mark="anthropic"]'),
    ).not.toBeNull()
    expect(
      rich.container.querySelector('[data-row-band="middle"]')?.textContent,
    ).toContain('Semantic UI 1.1 — readable source previews')
    expect(
      rich.container.querySelector('[data-row-band="bottom"]')?.textContent,
    ).toBe('Theorem-UI·Opus 5.6·max·42% of context used·8m·Review · 2')
    await cleanup()

    // 2. Ordinary conversation thread with only a title folds empty Top & Bottom bands under Fit each thread
    const minimal = await render(
      <ComposableThreadRowContent
        variant="card"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
        data={{
          title: 'What can you tell me about P vs NP?',
        }}
      />,
    )
    expect(minimal.container.querySelector('[data-row-band="top"]')).toBeNull()
    expect(
      minimal.container.querySelector('[data-row-band="middle"]')?.textContent,
    ).toBe('What can you tell me about P vs NP?')
    expect(
      minimal.container.querySelector('[data-row-band="bottom"]'),
    ).toBeNull()
    await cleanup()

    // 3. Folder sub-row omits redundant projectName/projectIcon already shown on parent Project header
    const folder = await render(
      <ComposableThreadRowContent
        variant="folder"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
        data={{
          title: 'Python SDK client',
          projectName: 'Theorem',
          branchLabel: 'Coding',
          ageLabel: '2h',
          status: { kind: 'working', label: 'Working 14m' },
        }}
      />,
    )
    expect(folder.container.textContent).toContain('Python SDK client')
    expect(folder.container.textContent).toContain('Working 14m')
    expect(folder.container.textContent).toContain('2h')
    // The session type is off until someone switches it on.
    expect(folder.container.textContent).not.toContain('Coding')
    expect(folder.container.textContent).not.toContain('Theorem')
    await cleanup()

    // 4. Same height reserves empty bands; hiding status and time keeps active status on Top band
    const hiddenTimeSameHeight = setSidebarRowLineKept(
      moveSidebarRowToken(
        moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'time', 'hidden', 0),
        'status',
        'hidden',
        0,
      ),
      'bottom',
      true,
    )
    const kept = await render(
      <ComposableThreadRowContent
        variant="card"
        layout={hiddenTimeSameHeight}
        data={{
          title: 'Unify Spaces and Canvas Experience',
          projectName: 'Theorem',
          status: { kind: 'input', label: 'Input' },
          ageLabel: '42m',
        }}
      />,
    )
    expect(
      kept.container.querySelector('[data-row-band="top"]')?.textContent,
    ).toContain('Input')
    expect(kept.container.textContent).not.toContain('42m')
    expect(
      kept.container.querySelector('[data-row-band="bottom"]'),
    ).not.toBeNull()
  })

  test('OrganizedPanel omits redundant Projects group heading, removes expanded project left guide line/margin, and spans row & project highlights full-width', async () => {
    const { container, router } = await renderPanel()

    // 1. No redundant "Projects" group heading above individual project headers.
    const groupLabels = [
      ...container.querySelectorAll('[data-slot="sidebar-group-label"]'),
    ].map((el) => el.textContent.trim())
    expect(groupLabels).not.toContain('Projects')

    // Individual project rows still render with their monogram and per-project actions.
    expect(
      container.querySelector('a[href="/projects/project-theorem"]')
        ?.textContent,
    ).toContain('Theorem')
    expect(
      container.querySelector('button[aria-label="New thread in Theorem"]'),
    ).not.toBeNull()

    // 2. Expanded project dropdown has no left border or outer left margin indent.
    const theoremSub = container.querySelector<HTMLElement>(
      '#project-tree-project-theorem',
    )
    expect(theoremSub).not.toBeNull()
    const subClasses = theoremSub!.className.split(/\s+/)
    expect(subClasses).toContain('border-0')
    expect(subClasses).toContain('mx-0')
    expect(subClasses).not.toContain('border-s')
    expect(subClasses).not.toContain('border-l')
    expect(subClasses).not.toContain('ms-4')

    // 3. Expanded folder thread row button spans w-full with its marks at the start
    // and overlaid hover actions (no external flex-sibling gutter shrinking the highlight).
    const activeThreadLink = container.querySelector<HTMLAnchorElement>(
      '#project-tree-project-theorem a[href="/c/thread-app-gallery"]',
    )
    expect(activeThreadLink).not.toBeNull()
    expect(activeThreadLink!.className).toContain('w-full')
    expect(activeThreadLink!.className).toContain('ps-2')
    const actionsSlot = activeThreadLink!.parentElement?.querySelector(
      '[data-slot="thread-row-actions"]',
    )
    expect(actionsSlot).not.toBeNull()
    expect(actionsSlot!.className).toContain('absolute')

    // Outer sidebar content uses tighter px-1.5 inset so highlights sit close to both edges.
    const navContent = container.querySelector<HTMLElement>(
      '[data-slot="sidebar-content"]',
    )
    expect(navContent?.className).toContain('px-1.5')

    // Navigating to a project marks the full-width project row container as primary highlight target.
    await act(async () => {
      await router.navigate({
        to: '/projects/$projectId',
        params: { projectId: 'project-theorem' },
      })
    })
    const highlightedProjectRow = container.querySelector<HTMLElement>(
      '[data-slot="project-row"][data-organize-row="primary"]',
    )
    expect(highlightedProjectRow).not.toBeNull()
    expect(highlightedProjectRow!.className).toContain('w-full')

    // 4. Focusing a real ThreadRow inside OrganizedPanel opens the shared right-side ThreadHoverCard.
    await act(async () => {
      activeThreadLink!.focus()
    })
    const hoverCard = document.querySelector<HTMLElement>(
      '[data-slot="thread-hover-card"]',
    )
    expect(hoverCard).not.toBeNull()
    expect(hoverCard!.getAttribute('data-side')).toBe('right')
    expect(hoverCard!.textContent).toContain('App gallery layout')
    expect(hoverCard!.textContent).toContain('Theorem')
    expect(hoverCard!.textContent).toContain('Gemini 2.5 Pro')
    // The first to load the whole panel, which takes seconds on a busy machine.
  }, 20_000)

  test('the customize menu takes details off a row, regroups the threads, hides a section, and puts it all back', async () => {
    const { useSidebarPrefs } = await import('@/lib/theorem/sidebar-prefs')
    const { DEFAULT_SIDEBAR_ROW_LAYOUT } = await import(
      '@/lib/theorem/thread-row-layout'
    )
    const { container } = await renderPanel()
    const row = () =>
      container.querySelector('a[href="/c/thread-app-gallery"]')!
    const groups = () =>
      [...container.querySelectorAll('[data-slot="thread-group"] h3')].map(
        (heading) => heading.textContent,
      )
    const button = (group: string, name: string) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          `[role="group"][aria-label="${group}"] button`,
        ),
      ].find((el) => el.textContent === name)!

    expect(row().querySelector('[data-model-mark="google"]')).not.toBeNull()
    expect(row().textContent).toContain('38%')
    expect(groups()).toEqual([])

    await click(container.querySelector('[aria-label="Customize sidebar"]')!)
    await click(button('On each thread', 'Provider'))
    await click(button('On each thread', 'Context used'))
    await click(button('On each thread', 'Machine'))
    expect(row().querySelector('[data-model-mark]')).toBeNull()
    expect(row().textContent).not.toContain('38%')
    expect(row().textContent).toContain('Laptop')

    await click(button('Threads: Group by', 'Machine'))
    expect(groups()).toEqual([
      'Laptop',
      'Studio Mac',
      'Theorem cloud',
      'Not run yet',
    ])
    await click(button('Threads: Group by', 'Provider'))
    expect(groups()).toEqual([
      'Anthropic',
      'DeepSeek',
      'Google',
      'OpenAI',
      'Not run yet',
    ])

    await click(document.querySelector('[aria-label="Show Threads"]')!)
    expect(container.querySelector('a[href="/c/thread-app-gallery"]')).toBeNull()

    await click(
      [...document.querySelectorAll('button')].find(
        (el) => el.textContent === 'Restore defaults',
      )!,
    )
    expect(groups()).toEqual([])
    expect(row().textContent).toContain('38%')
    expect(useSidebarPrefs.getState().rowLayout).toEqual(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
    )
  })

  test('folder rows show Workspace when enabled, support Always projectName, render trailing end lane, and display token counts when window is absent', async () => {
    const {
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      moveSidebarRowToken,
      setSidebarRowItemShown,
      setSidebarRowTokenForm,
    } = await import('@/lib/theorem/thread-row-layout')
    const { ComposableThreadRowContent } = await import('./thread-row-bands')

    let layout = setSidebarRowItemShown(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
      'environment',
      true,
    )
    layout = setSidebarRowTokenForm(layout, 'projectName', 'wide')
    layout = moveSidebarRowToken(layout, 'context', 'end', 0)

    const { container } = await render(
      <ComposableThreadRowContent
        variant="folder"
        layout={layout}
        titleWeight="medium"
        density="comfortable"
        letterSpacing="normal"
        data={{
          title: 'Local llama experiment',
          projectName: 'Theorem',
          environmentLabel: 'Personal workspace',
          contextTokens: 84_000,
        }}
      />,
    )
    expect(container.textContent).toContain('Personal workspace')
    expect(container.textContent).toContain('Theorem')
    expect(
      container.querySelector('[data-row-band="end"]')?.textContent,
    ).toContain('84K tok')
    expect(
      container
        .querySelector('[data-slot="thread-row-bands"]')
        ?.getAttribute('data-sidebar-density'),
    ).toBe('comfortable')
    expect(
      container
        .querySelector('[data-slot="thread-row-bands"]')
        ?.getAttribute('data-sidebar-tracking'),
    ).toBe('normal')
  })

  test('idle thread rows collapse empty status and provider placeholders so leading icons left-align cleanly', async () => {
    const { DEFAULT_SIDEBAR_ROW_LAYOUT } = await import(
      '@/lib/theorem/thread-row-layout'
    )
    const { ComposableThreadRowContent } = await import('./thread-row-bands')

    // Idle thread with provider: no empty [data-slot="thread-status"] spacer before <ModelMark>.
    const idleWithVendor = await render(
      <ComposableThreadRowContent
        variant="folder"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
        data={{
          title: 'Idle chat with provider',
          providerVendor: 'deepseek',
          modelLabel: 'DeepSeek V4',
          status: null,
        }}
      />,
    )
    expect(
      idleWithVendor.container.querySelector('[data-slot="thread-status"]'),
    ).toBeNull()
    expect(
      idleWithVendor.container.querySelector('[data-model-mark="deepseek"]'),
    ).not.toBeNull()
    expect(
      idleWithVendor.container.querySelector('[data-row-band="start"]')
        ?.childElementCount,
    ).toBe(1)
    await cleanup()

    // Idle thread without provider: entire start lane omits so no phantom gap precedes title.
    const idleBare = await render(
      <ComposableThreadRowContent
        variant="folder"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
        data={{
          title: 'Brand new thread',
          status: null,
        }}
      />,
    )
    expect(
      idleBare.container.querySelector('[data-row-band="start"]'),
    ).toBeNull()
    await cleanup()

    // Active thread statuses still render [data-slot="thread-status"].
    for (const status of [
      { kind: 'working' as const, label: 'Working' },
      { kind: 'input' as const, label: 'Input' },
      { kind: 'done' as const, label: 'Done' },
      { kind: 'failed' as const, label: 'Failed' },
      { kind: 'scheduled' as const, label: 'Tomorrow' },
    ]) {
      const active = await render(
        <ComposableThreadRowContent
          variant="folder"
          layout={DEFAULT_SIDEBAR_ROW_LAYOUT}
          data={{
            title: `Thread ${status.kind}`,
            providerVendor: 'openai',
            status,
          }}
        />,
      )
      const mark = active.container.querySelector('[data-slot="thread-status"]')
      expect(mark).not.toBeNull()
      expect(mark!.getAttribute('data-status')).toBe(status.kind)
      await cleanup()
    }
  })

  test('OrganizedPanel left-aligns thread rows with project/unfiled headers and omits stat counts and New thread button from ChatContextHeader', async () => {
    const { container, router } = await renderPanel()

    // 1. Thread rows align with ProjectNode (px-2) and No project (px-2), while nested forks keep ps-6.
    const projectLink = container.querySelector<HTMLElement>(
      'a[href="/projects/project-theorem"]',
    )!
    expect(projectLink.className).toContain('px-2')
    const noProjectTrigger = container.querySelector<HTMLElement>(
      'button[aria-label*="unfiled sessions"]',
    )!
    expect(noProjectTrigger.className).toContain('px-2')
    const topThreadLink = container.querySelector<HTMLElement>(
      '#project-tree-project-theorem a[href="/c/thread-app-gallery"]',
    )!
    expect(topThreadLink.className).toContain('ps-2')

    // 2. Open-thread ChatContextHeader has no <dl> stat box and no New thread button (keeping Pin & Search's New thread icon).
    const header = container.querySelector<HTMLElement>(
      '[data-slot="context-header"]',
    )!
    expect(header).not.toBeNull()
    expect(header.className).toContain('px-3.5')
    expect(header.querySelector('dl')).toBeNull()
    expect(
      [...header.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'New thread',
      ),
    ).toBe(false)
    expect(
      container.querySelector('[data-slot="sidebar-new-thread"]'),
    ).not.toBeNull()

    // 3. Project/Chats ChatContextHeader on `/` also renders without <dl> Threads/Outputs box or red New thread button.
    await act(async () => {
      await router.navigate({ to: '/' })
    })
    const projectHeader = container.querySelector<HTMLElement>(
      '[data-slot="context-header"]',
    )!
    expect(projectHeader).not.toBeNull()
    expect(projectHeader.className).toContain('px-3.5')
    expect(projectHeader.querySelector('dl')).toBeNull()
    expect(projectHeader.textContent).not.toContain('Outputs')
    expect(
      [...projectHeader.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'New thread',
      ),
    ).toBe(false)
  }, 20_000)
})
