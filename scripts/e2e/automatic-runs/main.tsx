// SOURCING: the app's own AutomaticRunsDialog, store and styles over TanStack Router's memory history; scripts/e2e/automatic-runs.mjs answers /api/ as a stand-in Theorem
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from '@tanstack/react-router'
import { createRoot } from 'react-dom/client'
import { AutomaticRunsDialog } from '@/components/chat/automatic-runs-dialog'
import { useAutomaticRunsDialog } from '@/components/chat/automatic-runs-store'
import { Button } from '@/components/ui/button'
import '@/styles.css'

const theme = new URLSearchParams(window.location.search).get('theme')
document.documentElement.classList.toggle('dark', theme === 'dark')

function Page() {
  return (
    <main className="min-h-dvh bg-background p-4 text-foreground">
      <Button onClick={() => useAutomaticRunsDialog.getState().setOpen(true)}>
        Automatic run
      </Button>
      <Outlet />
      <AutomaticRunsDialog />
    </main>
  )
}

function Conversation() {
  const { threadId } = useParams({ strict: false })
  return <h1>Conversation {threadId}</h1>
}

const root = createRootRoute({ component: Page })
const router = createRouter({
  routeTree: root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: '/',
      component: () => null,
    }),
    createRoute({
      getParentRoute: () => root,
      path: '/c/$threadId',
      component: Conversation,
    }),
  ]),
  history: createMemoryHistory({ initialEntries: ['/'] }),
})
const client = new QueryClient()

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
)
