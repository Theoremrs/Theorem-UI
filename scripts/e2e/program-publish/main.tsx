// SOURCING: the app's own ProgramHeader, PublishDialog, RunFailure and styles over an empty
// React Flow canvas; scripts/e2e/program-publish.mjs answers /api/ as a stand-in Theorem
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { createRoot } from 'react-dom/client'
import { ProgramHeader } from '@/components/program/program-header'
import { PublishDialog, RunFailure } from '@/components/program/publish-dialog'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { useProgramDoc } from '@/lib/program/store'
import '@xyflow/react/dist/style.css'
import '@/styles.css'

const theme = new URLSearchParams(window.location.search).get('theme')
document.documentElement.classList.toggle('dark', theme === 'dark')

const node = (id: string, block_id: string) => ({
  id,
  block_id,
  kind: 'rule',
  expression_root: id,
  inputs: [],
  outputs: [],
  bypassed: false,
  muted: false,
})

// Long names and a long line of code, to find anything that pushes the page sideways.
const program = {
  tenant_id: 'tenant',
  name: 'Weekly digest of every open question across the workspace',
  intent: '',
  authority: 'advisory',
  trigger: { kind: 'schedule', cron: '0 9 * * 1' },
  metadata: {
    code_nodes: {
      summarise_every_open_question: {
        runtime: 'quick_js',
        source: Array.from(
          { length: 40 },
          (_, line) => `const part${line} = ${'x'.repeat(90)};`,
        ).join('\n'),
      },
    },
  },
  nodes: [node('summarise_every_open_question', 'theorem.code.quickjs')],
  edges: [],
} as unknown as ProgramDefinition

useProgramDoc.getState().open(
  {
    node_id: 'program-draft:tenant:1',
    program,
    content_id: 'program:shown',
    layout: null,
    status: 'draft',
  },
  {},
)

function Page() {
  return (
    <main className="flex h-dvh flex-col bg-background text-foreground">
      <div className="p-2">
        <RunFailure failure="host_access_refused: running a code cell was refused. This program (program:shown) has no publication by anyone holding host access, so it runs without yours. Review it, have someone whose sign-in holds `execute` publish this revision with `programmable_graph_apply` (`action: publish`), then run it again. That also fixes a revision they published before." />
      </div>
      <div className="min-h-0 flex-1">
        <ReactFlowProvider>
          <ReactFlow nodes={[]} edges={[]}>
            <ProgramHeader />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
      <PublishDialog />
    </main>
  )
}

const router = createRouter({
  routeTree: createRootRoute({ component: Page }),
  history: createMemoryHistory({ initialEntries: ['/'] }),
})

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient()}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
)
