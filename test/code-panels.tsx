// SOURCING: none — the app's own Debug panel (components/code/debug-module.tsx), the one Code panel
// drawn without the compiled workbench surface, mounted as a page mounts a module. It takes the shared
// workspace runtime, shows its availability messages and keeps its form exactly as it does in the app.
// A test may mount another surface in its place.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
// Loaded first, as the app loads it: builtins and the code modules import each other.
import '@/components/pages/builtins'
import { DebugModule } from '@/components/code/debug-module'
import { PageRuntimeProvider } from '@/components/pages/page-runtime'
import { resetSessionBootstrap } from '@/lib/theorem/client'
import {
  acquireWorkspaceRuntime,
  resetWorkspaceRuntimes,
} from '@/lib/workbench/workspace-runtime'
import { pageClock } from './page-clock'
import { theoremServer } from './theorem-server'
import type { FakeSession, TheoremServer } from './theorem-server'
import './workspace'

/** A page of Code panels over a fake Theorem, with every clock it reads in the test's hands. */
export async function openCodePage(
  session: FakeSession | 'signed_out',
  {
    panels: first = ['panel'],
    prepare,
    panel: draw = () => (
      <DebugModule
        // Where a panel sits changes when it is moved; which panel it is does not.
        instanceId="debug"
        path="debug"
        settings={{}}
        inputs={{}}
        output={() => {}}
        emit={() => {}}
        arranging={false}
      />
    ),
  }: {
    panels?: string[]
    /** What each panel is; the Debug panel unless given. */
    panel?: () => ReactNode
    /** Sets the server up before the page sends anything. */
    prepare?: (server: TheoremServer) => void
  } = {},
) {
  const cameFrom = window.location.href
  window.location.href = 'http://localhost:3000/'
  resetSessionBootstrap()
  resetWorkspaceRuntimes()
  const clock = pageClock()
  const server = theoremServer(session)
  prepare?.(server)
  const restore = server.install()
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)

  /** Shows exactly these panels: one left out is closed, one added is opened. */
  const show = (...names: string[]) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <PageRuntimeProvider>
            {names.map((name) => (
              <section key={name} aria-label={name}>
                {draw()}
              </section>
            ))}
          </PageRuntimeProvider>
        </QueryClientProvider>,
      ),
    )
  const panel = (name: string) =>
    container.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
  const field = (label: string, name = first[0]!) =>
    [...(panel(name)?.querySelectorAll('label') ?? [])]
      .find((candidate) => candidate.textContent.trim() === label)
      ?.querySelector('input')

  const type = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })

  await show(...first)

  return {
    clock,
    server,
    show,
    field,
    /** Everything the page says. */
    text: () => container.textContent,
    /** The workspace runtime a panel is on, as the panel itself names it. */
    runtimeOf: (name = first[0]!) =>
      panel(name)
        ?.querySelector('[data-workspace-runtime]')
        ?.getAttribute('data-workspace-runtime')
        ?.replaceAll('\0', ' ') ?? undefined,
    /** What a panel says in place of its content. */
    messageIn: (name = first[0]!) =>
      panel(name)?.querySelector('[role="alert"]')?.firstChild?.textContent,
    /** What a panel says politely, the panel's own words among it. */
    statusIn: (name = first[0]!) =>
      [...(panel(name)?.querySelectorAll('[role="status"]') ?? [])].map(
        ({ firstChild }) => firstChild?.textContent,
      ),
    async press(label: string, name = first[0]!) {
      const button = await clock.until(
        () =>
          [...(panel(name)?.querySelectorAll('button') ?? [])].find(
            (candidate) =>
              !candidate.disabled && candidate.textContent.trim() === label,
          ),
        `"${label}" in ${name}`,
      )
      await act(async () => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
    },
    type,
    fill: (label: string, value: string, name = first[0]!) =>
      type(field(label, name)!, value),
    /** The runtime the panels are on now, held as one more panel would hold it. */
    share: () => acquireWorkspaceRuntime(server.project.projectId),
    /** The page comes to the front, which is when it reads its session again. */
    async focus() {
      await act(async () => void window.dispatchEvent(new Event('focus')))
      await clock.breathe(12)
    },
    /** The browser hides or shows the tab. */
    async setHidden(hidden: boolean) {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (hidden ? 'hidden' : 'visible'),
      })
      await act(
        async () => void document.dispatchEvent(new Event('visibilitychange')),
      )
      await clock.breathe()
    },
    async leave() {
      act(() => root.unmount())
      container.remove()
      Reflect.deleteProperty(document, 'visibilityState')
      resetWorkspaceRuntimes()
      await clock.stop()
      restore()
      resetSessionBootstrap()
      window.location.href = cameFrom
    },
  }
}

export type CodePage = Awaited<ReturnType<typeof openCodePage>>
