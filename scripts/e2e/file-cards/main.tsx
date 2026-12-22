// A file handler's panel in a real browser over an in-memory file client: what it draws, what it writes, and
// what it says when the file cannot be read. No server, no project. The page reads its scenario from the
// address (`?open=canvas|markdown&theme=dark|light`) and exposes `window.files` to the script that drives it:
//
//   files.text(path)         the bytes stored for a file, as text
//   files.writes             every write the client was asked for, in order
//   ?fail=1                  answers every read with an error, as a host that is not there would
//   ?open=markdown&runtime=yes&dir=<path>&plan=<text>   Plan.md in a folder, with a runtime that starts programs
//   window.closePanel()      unmounts the panel (the person closes it), which must not lose what was typed
import '@/styles.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { registerHandler } from '@/lib/handlers/registry'
import { CanvasPanel } from '@/components/handlers/canvas/canvas-handler'
import { MarkdownPanel } from '@/components/handlers/markdown/markdown-handler'
import { WorkspaceRuntimeContext } from '@/lib/workbench/workspace-runtime'
import type { WorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import { WorkspaceConflictError } from '@/lib/workspace/types'
import type {
  WorkspaceClient,
  WorkspaceEntry,
  WorkspaceEvent,
} from '@/lib/workspace/types'

const encode = (text: string) => new TextEncoder().encode(text)

async function hashOf(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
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

const query = new URLSearchParams(location.search)
const files = new Map<string, Uint8Array>([
  ['Board.canvas', encode(JSON.stringify(BOARD, null, '\t'))],
  ['Plan.md', encode(query.get('plan') ?? '# Plan\n')],
])
const listeners = new Set<(event: WorkspaceEvent) => void>()
const writes: Array<{ path: string; expectedHash: string | null | undefined }> =
  []
const failing = query.get('fail') === '1'

const entry = (path: string): WorkspaceEntry => ({
  id: `vf_${path}`,
  path,
  kind: 'file',
  size: files.get(path)?.length ?? 0,
  mtimeMs: 1,
})

async function read(path: string) {
  if (failing) throw new Error('503: no workspace host')
  const bytes = files.get(path)
  if (!bytes) throw new Error(`${path} not found`)
  return { bytes, hash: await hashOf(bytes) }
}

const client = {
  workspace: {
    id: 'ws_e2e',
    name: 'Notes',
    path: query.get('dir') ?? '/tmp/notes',
    trusted: false,
    policy: 'LocalOnly' as const,
  },
  read,
  async readText(path: string) {
    const { bytes, hash } = await read(path)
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

document.documentElement.classList.toggle('dark', query.get('theme') === 'dark')
document.documentElement.style.colorScheme =
  query.get('theme') === 'dark' ? 'dark' : 'light'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
let root: Root | undefined

// The host's terminals live in the script that drives the page, which starts the real launch script as a program
// would be started: `window.hostOpen` answers an open, and `window.__emit` carries what the host says back.
const hostListeners = new Set<(event: unknown) => void>()
const screens: Record<string, string> = {}
Object.assign(window, {
  __screens: screens,
  __emit: (event: unknown) => {
    for (const listener of hostListeners) listener(event)
  },
  __screen: (session: string, text: string) => {
    screens[session] = text
  },
})

const continuity = new Map<string, object>()
const runtime = {
  workspaceId: 'ws_e2e',
  terminalHost: {
    canList: () => Promise.resolve(false),
    list: () => Promise.resolve({ sessions: [] }),
    open: (body: unknown) =>
      (
        window as unknown as { hostOpen: (body: unknown) => Promise<unknown> }
      ).hostOpen(body),
    kill: () => Promise.resolve(),
    close: () => Promise.resolve(),
    onEvent: (listener: (event: unknown) => void) => {
      hostListeners.add(listener)
      return () => void hostListeners.delete(listener)
    },
  },
  getPanelContinuity: (key: string) => continuity.get(key),
  setPanelContinuity: (key: string, patch: object) =>
    continuity.set(key, { ...continuity.get(key), ...patch }),
  clearPanelContinuity: (key: string) => continuity.delete(key),
} as unknown as WorkspaceRuntime

function open() {
  root = createRoot(document.getElementById('root')!)
  const markdown = query.get('open') === 'markdown'
  const panel = markdown ? (
    <MarkdownPanel client={client} path="Plan.md" entry={entry('Plan.md')} />
  ) : (
    <CanvasPanel
      client={client}
      path="Board.canvas"
      entry={entry('Board.canvas')}
    />
  )
  root.render(
    <QueryClientProvider client={queryClient}>
      {markdown && query.get('runtime') === 'yes' ? (
        <WorkspaceRuntimeContext.Provider value={runtime}>
          {panel}
        </WorkspaceRuntimeContext.Provider>
      ) : (
        panel
      )}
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
