// SOURCING: the app's own `_chat` route component (src/routes/_chat.tsx) in a memory router, as the
// rail's and palette's tests mount their pieces. Nothing of the chat is replaced: the route chooses
// the project, loads SignedInChat and mounts ChatShell with the real runtime, composer and dock.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Route as ChatRoute } from '#/routes/_chat'
import type { PageClock } from './page-clock'
import './workspace'

const inputOf = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[aria-label="Message input"]')

const buttons = () => [
  ...document.querySelectorAll<HTMLButtonElement>('button'),
]

export async function openChatPage(clock: PageClock, path = '/') {
  const root = createRootRoute({ component: Outlet })
  const chat = createRoute({
    getParentRoute: () => root,
    id: '_chat',
    component: ChatRoute.options.component,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      chat.addChildren(
        ['/', 'c/$threadId', 'code', 'settings'].map((child) =>
          createRoute({ getParentRoute: () => chat, path: child }),
        ),
      ),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const container = document.createElement('div')
  document.body.append(container)
  const page = createRoot(container)
  act(() =>
    page.render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  )
  return {
    container,
    router,
    queryClient,
    /** The composer, once a person could type in it. */
    composer: () =>
      clock.until(() => {
        const input = inputOf(container)
        return input?.isContentEditable && input.querySelector('p')
          ? input
          : undefined
      }, 'the composer'),
    /** Types as a person does: the line holds the text and the editor hears of it. */
    async type(text: string) {
      await act(async () => {
        const input = inputOf(container)!
        const line = input.querySelector('p')!
        line.textContent = text
        window.getSelection()!.collapse(line.firstChild, text.length)
        input.dispatchEvent(
          new InputEvent('input', {
            bubbles: true,
            inputType: 'insertText',
            data: text,
          }),
        )
      })
    },
    /** Presses the first button a person would find by this name, once it can be pressed. */
    async press(name: string | RegExp) {
      const button = await clock.until(
        () =>
          buttons().find(
            (candidate) =>
              !candidate.disabled &&
              [candidate.getAttribute('aria-label'), candidate.textContent.trim()].some(
                (label) => label && (typeof name === 'string' ? label === name : name.test(label)),
              ),
          ),
        `the "${name}" button`,
      )
      await act(async () => {
        button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
      return button
    },
    /** Follows a link inside the app, as the sidebar's and a shared address do. */
    visit: (to: string) => act(async () => router.history.push(to)),
    sees: (text: string) =>
      clock.until(
        () => document.body.textContent.includes(text),
        `"${text}" on the page`,
      ),
    leave: () => act(() => page.unmount()),
  }
}
