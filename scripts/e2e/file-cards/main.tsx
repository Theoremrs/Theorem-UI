// A file handler's panel in a real browser over an in-memory file client: what it draws, what it writes, and
// what it says when the file cannot be read. No server, no project. The page reads its scenario from the
// address (`?open=canvas|markdown&theme=dark|light`) and exposes `window.files` to the script that drives it:
//
//   files.text(path)         the bytes stored for a file, as text
//   files.writes             every write the client was asked for, in order
//   ?fail=1                  answers every read with an error, as a host that is not there would
//   window.closePanel()      unmounts the panel (the person closes it), which must not lose what was typed
import '@/styles.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { registerHandler } from '@/lib/handlers/registry'
import { CanvasPanel } from '@/components/handlers/canvas/canvas-handler'
import { WorkspaceConflictError } from '@/lib/workspace/types'
import type {
  WorkspaceClient,
  WorkspaceEntry,
  WorkspaceEvent,
} from '@/lib/workspace/types'

const encode = (text: string) => new TextEncoder().encode(text)

async function hashOf(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

const BOARD = {
  nodes: [
    {
      id: 'card',
      type: 'text',
      x: 0,
      y: 0,
      width: 460,
      height: 420,
      text: '---\ntitle: A card\ntags: [x, y]\n---\n\nFirst paragraph.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nLast paragraph.\n',
    },
  ],
  edges: [],
}

const files = new Map<string, Uint8Array>([
  ['Board.canvas', encode(JSON.stringify(BOARD, null, '\t'))],
])
const listeners = new Set<(event: WorkspaceEvent) => void>()
const writes: Array<{ path: string; expectedHash: string | null | undefined }> =
  []
let failing = new URLSearchParams(location.search).get('fail') === '1'

const entry = (path: string): WorkspaceEntry => ({
  id: `vf_${path}`,
  path,
  kind: 'file',
  size: files.get(path)?.length ?? 0,
  mtimeMs: 1,
})

const client = {
  workspace: {
    id: 'ws_e2e',
    name: 'Notes',
    path: '/tmp/notes',
    trusted: false,
    policy: 'LocalOnly' as const,
  },
  async read(path: string) {
    if (failing) throw new Error('503: no workspace host')
    const bytes = files.get(path)
    if (!bytes) throw new Error(`${path} not found`)
    return { bytes, hash: await hashOf(bytes) }
  },
  async readText(path: string) {
    const { bytes, hash } = await this.read(path)
    return { text: new TextDecoder().decode(bytes), hash }
  },
  async write(
    path: string,
    data: string | Uint8Array,
    options?: { expectedHash?: string | null },
  ) {
    writes.push({ path, expectedHash: options?.expectedHash })
    const current = files.get(path)
    const expected = options?.expectedHash
    if (expected !== undefined) {
      const actual = current ? await hashOf(current) : null
      if (actual !== expected) throw new WorkspaceConflictError(path, actual)
    }
    const bytes = typeof data === 'string' ? encode(data) : data
    files.set(path, bytes)
    const hash = await hashOf(bytes)
    for (const listener of listeners)
      listener({ type: 'changed', entry: entry(path), hash, origin: 'app' })
    return { hash }
  },
  subscribe(listener: (event: WorkspaceEvent) => void) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
  tree: () => Promise.resolve([...files.keys()].map(entry)),
  resolve: () => Promise.resolve(null),
} as unknown as WorkspaceClient

Object.assign(window, {
  files: {
    text: (path: string) => new TextDecoder().decode(files.get(path)),
    writes,
  },
})

// A file node of a canvas is the registry's card for the file; a plain stand-in serves here.
registerHandler({
  id: 'stand-in',
  label: 'Stand-in',
  priority: 1,
  match: () => true,
  Panel: () => null,
  Card: ({ path }) => <div data-card={path}>{path}</div>,
})

const query = new URLSearchParams(location.search)
document.documentElement.classList.toggle('dark', query.get('theme') === 'dark')
document.documentElement.style.colorScheme =
  query.get('theme') === 'dark' ? 'dark' : 'light'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
let root: Root | undefined

function open() {
  root = createRoot(document.getElementById('root')!)
  root.render(
    <QueryClientProvider client={queryClient}>
      <CanvasPanel
        client={client}
        path="Board.canvas"
        entry={entry('Board.canvas')}
      />
    </QueryClientProvider>,
  )
}

Object.assign(window, {
  closePanel: () => {
    root?.unmount()
    root = undefined
  },
})
open()
