// SOURCING: bun:test over the workspace file panel's dispatch to handlers,
// rendered with React into happy-dom against the in-memory workspace. The
// folder lookup is spied on, as the desktop server is not running.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from 'bun:test'
import type { DockviewApi } from 'dockview-react'
import { act } from 'react'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments } from '@/components/notes/engine/document'
import { registerBuiltinHandlers } from '@/lib/handlers/builtins'
import { registerHandler, useHandlerRegistry } from '@/lib/handlers/registry'
import type { FileHandler, FileViewProps } from '@/lib/handlers/types'
import { useWorkspaceFileView } from '@/lib/workspace/open'
import type { WorkspaceFileRef } from '@/lib/workspace/open'
import type {
  TheoremAbilities,
  WorkspaceClient,
  WorkspaceEntry,
  WorkspaceEvent,
} from '@/lib/workspace/types'
import * as workspaces from '@/lib/workspace/workspaces'
import { mockLayout } from '../../../test/layout'
import {
  cleanup,
  fakeWorkspace,
  render,
  settle,
  waitFor,
} from '../../../test/workspace'
import type { FakeWorkspace } from '../../../test/workspace'

const { WorkspaceFilePanel, openWorkspaceFilePanel } =
  await import('./workspace-file-panel')

const FILES = {
  'Boards/Launch.md': '---\nkind: board\n---\n# Launch\n',
  'Notes/Today.md': '# Today\n',
  'data/runs.csv': 'name,loss\nbeta,0.31\n',
  'data.bin': new Uint8Array(16),
}

/** A handler whose Panel names itself and the file it shows. */
const standIn = (
  id: string,
  priority: number,
  match: FileHandler['match'],
): FileHandler => {
  const View = ({ path }: FileViewProps) => (
    <p data-view={id}>
      {id}: {path}
    </p>
  )
  return { id, label: `View ${id}`, priority, match, Panel: View, Card: View }
}

const STAND_INS = [
  standIn('note', 80, (input) => input.mime === 'text/markdown'),
  standIn('board', 90, (input) => input.properties?.kind === 'board'),
  standIn('table', 70, (input) => input.extension === 'csv'),
  standIn('info', 0, (input) => input.entry.kind === 'file'),
]

let client: WorkspaceClient | undefined
let undoSetup: Array<() => void> = []
beforeAll(() => {
  const spies = [
    spyOn(workspaces, 'useWorkspaceClient').mockImplementation(() => client),
    spyOn(workspaces, 'useWorkspaces').mockImplementation(
      () =>
        ({
          isPending: false,
          available: true,
          workspaces: [],
        }) as unknown as ReturnType<typeof workspaces.useWorkspaces>,
    ),
  ]
  undoSetup = [mockLayout(), ...spies.map((spy) => () => spy.mockRestore())]
})
afterAll(() => {
  for (const fn of undoSetup) fn()
})
/** The in-memory Theorem a test of the vault installed, taken down after it. */
let uninstallVault: (() => void) | undefined
const { happyDOM } = window as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
// The fake Theorem answers on the page's own origin.
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))
afterEach(async () => {
  cleanup()
  client = undefined
  uninstallVault?.()
  uninstallVault = undefined
  await closeEngineDocuments()
  useWorkspaceFileView.setState({ file: undefined, dock: undefined })
})

/** Opens the file at `path`, by its entry's id as the dock does. */
async function openFile(
  file: Omit<WorkspaceFileRef, 'workspaceId' | 'entryId'>,
  ws: FakeWorkspace = fakeWorkspace(FILES),
) {
  client = ws.client
  const entryId =
    (await ws.client.tree()).find((e) => e.path === file.path)?.id ??
    'vf_missing'
  const moves: Array<WorkspaceFileRef> = []
  const { container } = await render(
    <WorkspaceFilePanel
      file={{ workspaceId: 'ws_test', entryId, ...file }}
      onMoved={(next) => moves.push(next)}
    />,
  )
  await settle()
  return { ws, container, moves, entryId }
}

const shown = (container: HTMLElement) =>
  container.querySelector('[data-view]')?.textContent ?? null

describe('with stand-in handlers', () => {
  let undo: Array<() => void> = []
  beforeAll(() => {
    undo = STAND_INS.map(registerHandler)
  })
  afterAll(() => {
    for (const fn of undo) fn()
  })

  test('shows the file with the Panel of the handler that opens it', async () => {
    const { container } = await openFile({ path: 'data/runs.csv' })
    expect(shown(container)).toBe('table: data/runs.csv')
    expect(container.querySelector('h2')?.textContent).toBe('runs.csv')
  })

  test("a Markdown file's properties reach the handlers' match", async () => {
    const board = await openFile({ path: 'Boards/Launch.md' })
    await waitFor(() => shown(board.container) === 'board: Boards/Launch.md')
    const note = await openFile({ path: 'Notes/Today.md' })
    expect(shown(note.container)).toBe('note: Notes/Today.md')
  })

  test('a handler chosen in "Open with" shows the file instead', async () => {
    const { container } = await openFile({
      path: 'data/runs.csv',
      handler: 'info',
    })
    expect(shown(container)).toBe('info: data/runs.csv')
  })

  test('a chosen handler that is gone leaves the choice to the registry', async () => {
    const { container } = await openFile({
      path: 'data/runs.csv',
      handler: 'uninstalled',
    })
    expect(shown(container)).toBe('table: data/runs.csv')
  })

  /** Opens the header's "Open with" menu; returns its views. */
  async function openWithMenu(container: HTMLElement) {
    const trigger = container.querySelector<HTMLElement>(
      'button[aria-label="Open with"]',
    )
    if (!trigger) throw new Error('expected the Open with button')
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, button: 0 }),
      )
      trigger.click()
    })
    const menu = await waitFor(() => document.querySelector('[role="menu"]'))
    // Floating UI places the popup a few frames later.
    await settle()
    return [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
  }

  test('"Open with" marks the view in use and reopens the file with another', async () => {
    const { container } = await openFile({ path: 'data/runs.csv' })
    const radios = await openWithMenu(container)
    // The views that open the file first.
    expect(radios.map((r) => r.textContent)).toEqual([
      'View table',
      'View info',
      'View note',
      'View board',
    ])
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true')
    act(() => radios[1]?.click())
    await settle()
    expect(useWorkspaceFileView.getState().file).toEqual({
      workspaceId: 'ws_test',
      entryId: expect.stringMatching(/^vf_/),
      path: 'data/runs.csv',
      handler: 'info',
    })
  })

  test('"Open with" matches on the properties too', async () => {
    const { container } = await openFile({ path: 'Boards/Launch.md' })
    await waitFor(() => shown(container)?.startsWith('board'))
    const radios = await openWithMenu(container)
    expect(radios.map((r) => r.textContent)).toEqual([
      'View board',
      'View note',
      'View info',
      'View table',
    ])
  })

  test('a deleted file says so, and comes back when it is restored', async () => {
    const { ws, container } = await openFile({ path: 'data/runs.csv' })
    ws.emit({
      type: 'deleted',
      id: 'vf_x',
      path: 'data',
      origin: 'external',
    })
    await waitFor(() =>
      container.textContent.includes('This file was deleted.'),
    )
    expect(shown(container)).toBeNull()
    await ws.external('data/runs.csv', 'name\nalpha\n')
    await waitFor(() => shown(container) === 'table: data/runs.csv')
  })

  test('a renamed file stays in its panel and reports where it went', async () => {
    const { ws, container, moves, entryId } = await openFile({
      path: 'data/runs.csv',
    })
    const view = container.querySelector('[data-view]')
    await act(() => ws.client.rename('data', 'archive/data'))
    await waitFor(() => shown(container) === 'table: archive/data/runs.csv')
    // The same view, not a new one for the new path.
    expect(container.querySelector('[data-view]')).toBe(view)
    expect(moves).toEqual([
      { workspaceId: 'ws_test', entryId, path: 'archive/data/runs.csv' },
    ])
  })

  test('a file found only by its old path takes on its entry', async () => {
    client = fakeWorkspace(FILES).client
    const moves: Array<WorkspaceFileRef> = []
    const { container } = await render(
      <WorkspaceFilePanel
        file={{ workspaceId: 'ws_test', entryId: '', path: 'data/runs.csv' }}
        onMoved={(next) => moves.push(next)}
      />,
    )
    await settle()
    expect(shown(container)).toBe('table: data/runs.csv')
    expect(moves[0]?.entryId).toMatch(/^vf_/)
  })

  test('a path that is not in the folder says so', async () => {
    const { container } = await openFile({ path: 'gone.csv' })
    expect(container.textContent).toContain('This file is not in this folder.')
  })

  test('a folder no handler opens says so', async () => {
    const { container } = await openFile({ path: 'data' })
    expect(container.textContent).toContain('Nothing here can show this file.')
    expect(container.querySelector('button[aria-label="Open with"]')).toBeNull()
  })

  test('a folder that is not open says so', async () => {
    const { container } = await render(
      <WorkspaceFilePanel
        file={{
          workspaceId: 'ws_closed',
          entryId: 'vf_1',
          path: 'data/runs.csv',
        }}
        onMoved={() => undefined}
      />,
    )
    expect(container.textContent).toContain('This folder is not open.')
  })
})

describe('with the built-in handlers', () => {
  let undo: () => void
  beforeAll(() => {
    useHandlerRegistry.setState({ handlers: [] })
    undo = registerBuiltinHandlers()
  })
  afterAll(() => undo())

  test('a CSV file opens as a table, loaded when first shown', async () => {
    const { container } = await openFile({ path: 'data/runs.csv' })
    await waitFor(() => container.querySelector('tbody tr'))
    expect(container.textContent).toContain('1 row, 2 columns')
  })

  test('a file no other handler opens shows its file info', async () => {
    const { container } = await openFile({ path: 'data.bin' })
    await waitFor(() => container.querySelector('dl'))
    expect(container.textContent).toContain('application/octet-stream')
  })

  const NOTE = '# Agent plan\n\nKeep the provenance badge durable.\n'

  /**
   * A Theorem vault holding one agent's note at `path`, which promotion
   * turns into the person's document at `to`. Its feed sends the note's
   * deletion and the document's creation together, as the server does.
   */
  function theoremVault(path: string, to: string) {
    // The vault's documents are pages: the two notes are in the in-memory Theorem the page route reads.
    const vault = fakeVault({ 'agent-note': NOTE, 'mine-note': NOTE }, { pages: true })
    vault.encodeByAgent('agent-note')
    uninstallVault = vault.install()
    const ws = fakeWorkspace({ [path]: NOTE, [to]: NOTE })
    const note: WorkspaceEntry = {
      id: 'doc:agent-note',
      path,
      kind: 'file',
      size: NOTE.length,
      mtimeMs: 1,
      theorem: {
        backing: 'document',
        readOnly: true,
        placed: path === to,
        agent: true,
        documentId: 'agent-note',
      },
    }
    const mine: WorkspaceEntry = {
      ...note,
      id: 'doc:mine',
      path: to,
      theorem: {
        ...note.theorem!,
        readOnly: false,
        agent: false,
        documentId: 'mine-note',
      },
    }
    let entries = [note]
    const listeners = new Set<(event: WorkspaceEvent) => void>()
    const theorem = {
      promote: (from: string) => {
        entries = [mine]
        for (const listener of listeners) {
          listener({ type: 'deleted', id: note.id, path: from, origin: 'app' })
          listener({ type: 'created', entry: mine, origin: 'app' })
        }
        return Promise.resolve(mine)
      },
    } as unknown as TheoremAbilities
    const opened = mock((_file: WorkspaceFileRef, _replacing?: string) => {})
    useWorkspaceFileView.setState({ dock: { open: opened } })
    return {
      ws: {
        ...ws,
        client: {
          ...ws.client,
          tree: () => Promise.resolve(entries),
          subscribe: (listener: (event: WorkspaceEvent) => void) => {
            listeners.add(listener)
            return () => void listeners.delete(listener)
          },
          theorem,
        },
      },
      opened,
    }
  }

  async function makeItMine(container: HTMLElement) {
    await waitFor(() =>
      container.querySelector('[data-markdown-surface="vault-page"] [contenteditable]'),
    )
    const button = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Make it mine',
    )!
    await act(async () => button.click())
  }

  const editable = (container: HTMLElement) =>
    container
      .querySelector('[data-markdown-surface="vault-page"] [contenteditable]')
      ?.getAttribute('contenteditable')

  test('"Make it mine" turns a placed note into the person\'s, in place', async () => {
    const { ws, opened } = theoremVault('Mine.md', 'Mine.md')
    const { container } = await openFile({ path: 'Mine.md' }, ws)
    await waitFor(() => editable(container) === 'false')
    await makeItMine(container)
    await waitFor(() => !container.textContent.includes('Make it mine'))
    await settle()
    expect(container.textContent).not.toContain('This file was deleted.')
    expect(editable(container)).toBe('true')
    expect(container.textContent).toContain(
      'Keep the provenance badge durable.',
    )
    expect(opened).toHaveBeenCalledWith(
      { workspaceId: 'ws_test', entryId: 'doc:mine', path: 'Mine.md' },
      'Mine.md',
    )
  })

  test("a note made mine elsewhere opens there, in the note's tab", async () => {
    const { ws, opened } = theoremVault(
      'Agent/Agent plan.md',
      'Notes/Agent plan.md',
    )
    const { container } = await openFile({ path: 'Agent/Agent plan.md' }, ws)
    await makeItMine(container)
    await waitFor(() => opened.mock.calls.length > 0)
    expect(opened).toHaveBeenCalledWith(
      {
        workspaceId: 'ws_test',
        entryId: 'doc:mine',
        path: 'Notes/Agent plan.md',
      },
      'Agent/Agent plan.md',
    )
  })
})

describe('openWorkspaceFilePanel', () => {
  const file = {
    workspaceId: 'ws_test',
    entryId: 'vf_7',
    path: 'data/runs.csv',
  }

  /** A dock holding `open` file panels. */
  function fakeDock(open: Array<WorkspaceFileRef>) {
    const panels = open.map((params) => ({
      id: `workspace-file:${params.workspaceId}:${params.entryId}`,
      params,
      view: { contentComponent: 'workspaceFile' },
      group: { id: 'files' },
      api: {
        updateParameters: mock(() => undefined),
        setActive: mock(() => undefined),
        setTitle: mock(() => undefined),
        close: mock(() => undefined),
      },
    }))
    const api = {
      getPanel: mock((id: string) => panels.find((p) => p.id === id)),
      addPanel: mock(() => undefined),
      panels,
      width: 1000,
    }
    return { api, panels }
  }

  test('an open file comes forward', () => {
    const { api, panels } = fakeDock([file])
    openWorkspaceFilePanel(api as unknown as DockviewApi, file, 'chat')
    expect(panels[0]!.api.setActive).toHaveBeenCalled()
    expect(panels[0]!.api.updateParameters).not.toHaveBeenCalled()
    expect(api.addPanel).not.toHaveBeenCalled()
  })

  test('an open file is found by its entry, wherever it has moved', () => {
    const { api, panels } = fakeDock([{ ...file, path: 'old/runs.csv' }])
    openWorkspaceFilePanel(api as unknown as DockviewApi, file, 'chat')
    expect(panels[0]!.api.setActive).toHaveBeenCalled()
    expect(panels[0]!.api.updateParameters).toHaveBeenCalledWith(file)
    expect(api.addPanel).not.toHaveBeenCalled()
  })

  test('an open file switches to the view chosen in "Open with"', () => {
    const { api, panels } = fakeDock([file])
    const chosen = { ...file, handler: 'code' }
    openWorkspaceFilePanel(api as unknown as DockviewApi, chosen, 'chat')
    expect(panels[0]!.api.updateParameters).toHaveBeenCalledWith(chosen)
    expect(panels[0]!.api.setActive).toHaveBeenCalled()
  })

  test('a file replacing an open one opens in its tab, which closes', () => {
    const agent = {
      workspaceId: 'ws_test',
      entryId: 'doc:agent',
      path: 'Agent/Plan.md',
    }
    const { api, panels } = fakeDock([agent])
    const mine = {
      workspaceId: 'ws_test',
      entryId: 'doc:mine',
      path: 'Notes/Plan.md',
    }
    openWorkspaceFilePanel(
      api as unknown as DockviewApi,
      mine,
      'chat',
      'Agent/Plan.md',
    )
    expect(api.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-file:ws_test:doc:mine',
        params: mine,
        position: { referencePanel: panels[0]!.id, direction: 'within' },
      }),
    )
    expect(panels[0]!.api.close).toHaveBeenCalled()
  })

  test('a file that is not open gets a panel named for its entry', () => {
    const { api } = fakeDock([])
    openWorkspaceFilePanel(api as unknown as DockviewApi, file, 'chat')
    expect(api.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace-file:ws_test:vf_7',
        params: file,
        title: 'runs.csv',
      }),
    )
  })
})
