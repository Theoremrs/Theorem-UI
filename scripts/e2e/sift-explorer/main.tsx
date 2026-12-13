import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { renderGenerativeUI } from '@assistant-ui/generative-ui/react'
import '@/styles.css'
import { styledGenerativeUILibrary } from '@/components/assistant-ui/elements/generative-ui'
import { CsvPanel } from '@/components/handlers/data/csv-handler'
import type { WorkspaceClient, WorkspaceEntry } from '@/lib/workspace/types'

const SMALL_TABLE = {
  _type: 'Table',
  caption: 'Quick summary',
  columns: [
    { label: 'Model', priority: 'primary' },
    { label: 'Cost', format: { kind: 'currency', currency: 'USD', decimals: 2 } },
  ],
  rows: [
    ['tiny-a', 0.5],
    ['tiny-b', 1.25],
    ['tiny-c', 2.0],
  ],
}

const REGIONS = ['us-east', 'eu-west', 'ap-south'] as const
const LARGE_TABLE = {
  _type: 'Table',
  caption: 'Benchmark runs',
  columns: [
    { label: 'Model', priority: 'primary' },
    { label: 'Region' },
    { label: 'Cost', format: { kind: 'currency', currency: 'USD', decimals: 2 } },
    { label: 'Pass rate', format: { kind: 'percent', decimals: 0 } },
    { label: 'Active', format: { kind: 'boolean' } },
  ],
  rows: Array.from({ length: 12 }, (_, i) => [
    `model-${String(i + 1).padStart(2, '0')}`,
    REGIONS[i % REGIONS.length],
    Number((1.25 * (i + 1)).toFixed(2)),
    Number((0.5 + (i % 5) * 0.1).toFixed(2)),
    i % 2 === 0,
  ]),
}

const VALID_TSV = [
  'service\tregion\tlatency_ms\tok',
  'ingest\tus-east\t42\ttrue',
  'query\teu-west\t18\ttrue',
  'sync\tus-east\t95\tfalse',
  'index\tap-south\t63\ttrue',
  'relay\teu-west\t27\ttrue',
  'search\tus-east\t51\ttrue',
].join('\n')

const BROKEN_CSV = 'a,b\n1,2\n3,4,5\n'

function makeFakeClient(files: Record<string, string>): WorkspaceClient {
  const encoder = new TextEncoder()
  const entries = Object.fromEntries(
    Object.entries(files).map(([path, text]) => [
      path,
      {
        id: `vf_${path}`,
        path,
        kind: 'file' as const,
        size: encoder.encode(text).byteLength,
        mtimeMs: 1,
      },
    ]),
  )
  return {
    workspace: { id: 'e2e-sift', name: 'E2E Sift', path: '/e2e' },
    list: async () => Object.values(entries),
    stat: async (path: string) => entries[path] ?? null,
    read: async (path: string) => encoder.encode(files[path] ?? ''),
    readText: async (path: string) => ({
      text: files[path] ?? '',
      hash: `hash_${path}`,
    }),
    writeText: async () => ({ hash: 'unused' }),
    create: async () => ({
      id: 'unused',
      path: '',
      kind: 'file',
      size: 0,
      mtimeMs: 1,
    }),
    remove: async () => {},
    rename: async () => {},
    subscribe: () => () => {},
  } as unknown as WorkspaceClient
}

const queryClient = new QueryClient()
const client = makeFakeClient({
  'data/services.tsv': VALID_TSV,
  'data/broken.csv': BROKEN_CSV,
})

const fileEntry = (path: string, text: string): WorkspaceEntry => ({
  id: `vf_${path}`,
  path,
  kind: 'file',
  size: new TextEncoder().encode(text).byteLength,
  mtimeMs: 1,
})

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <main className="mx-auto flex max-w-5xl flex-col gap-6 bg-background p-6 text-ink">
        <section id="small-table">
          {renderGenerativeUI(SMALL_TABLE, styledGenerativeUILibrary, {
            status: 'done',
          })}
        </section>

        <section id="large-table">
          {renderGenerativeUI(LARGE_TABLE, styledGenerativeUILibrary, {
            status: 'done',
          })}
        </section>

        <section id="csv-valid" style={{ height: 360 }}>
          <CsvPanel
            client={client}
            path="data/services.tsv"
            entry={fileEntry('data/services.tsv', VALID_TSV)}
          />
        </section>

        <section id="csv-broken" style={{ height: 240 }}>
          <CsvPanel
            client={client}
            path="data/broken.csv"
            entry={fileEntry('data/broken.csv', BROKEN_CSV)}
          />
        </section>
      </main>
    </QueryClientProvider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
