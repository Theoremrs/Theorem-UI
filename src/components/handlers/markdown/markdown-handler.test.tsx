// SOURCING: bun:test over the Markdown handler: a document of the Theorem vault
// opens as its page (the in-memory Theorem of notes/blocks/fake-vault behind
// the real client); a folder's .md file launches edamame in a shell terminal
// panel through a fake runtime whose terminal host answers as the real one
// does; and when it cannot, the recovery view says why, with read-only access,
// download and copy, and no Markdown writer of its own.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { EDIT_ZOOM } from '@/components/canvas/zoom'
import { PanelMountOverrideContext } from '@/components/workbench/panel-surface'
import { useRevealRequest } from '@/lib/handlers/actions'
import { WorkspaceRuntimeContext } from '@/lib/workbench/workspace-runtime'
import type { WorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import { useWorkspaceFileView } from '@/lib/workspace/open'
import type { WorkspaceEntry } from '@/lib/workspace/types'
import {
  cleanup,
  fakeWorkspace,
  render,
  settle,
  waitFor,
} from '../../../../test/workspace'
import { fakeVault } from '@/components/notes/blocks/fake-vault'
import { closeEngineDocuments } from '@/components/notes/engine/document'
import { launchArgv } from './edamame'
import {
  MarkdownCard,
  MarkdownPanel,
  terminalGate,
} from './markdown-handler'

const PLAN = `---
title: Plan
done: false
---
# Plan

Body text in Markdown.

## Details

More.
`
const sha256 = (text: string) =>
  new Bun.CryptoHasher('sha256').update(text).digest('hex')

const entry = (path: string, extra?: Partial<WorkspaceEntry>): WorkspaceEntry => ({
  id: `vf_${path}`,
  path,
  kind: 'file',
  size: 1,
  mtimeMs: 1,
  ...extra,
})

const { happyDOM } = window as unknown as {
  happyDOM: { setURL: (url: string) => void }
}
// The fake Theorem answers on the page's own origin.
beforeAll(() => happyDOM.setURL('http://localhost:3000/'))
afterAll(() => happyDOM.setURL('about:blank'))

afterEach(async () => {
  cleanup()
  await closeEngineDocuments()
  useWorkspaceFileView.setState({ file: undefined })
  useRevealRequest.setState({ request: null })
})

/** A runtime whose terminal host answers as the real one does; it keeps panel continuity. */
function fakeRuntime(
  options: { opens?: Array<Error | { session: string }> } = {},
) {
  const opened: Array<Record<string, unknown>> = []
  const continuity = new Map<string, Record<string, unknown>>()
  const held = new Set<string>()
  const listeners = new Set<(event: unknown) => void>()
  const replies = [...(options.opens ?? [])]
  let count = 0
  const runtime = {
    key: 'rt-1',
    workspaceId: 'ws-1',
    getPanelContinuity: (key: string) => continuity.get(key),
    setPanelContinuity: (key: string, patch: object) =>
      continuity.set(key, { ...continuity.get(key), ...patch }),
    clearPanelContinuity: (key: string) => continuity.delete(key),
    terminalHost: {
      canList: async () => true,
      list: async () => ({ sessions: [...held].map((session) => ({ session })) }),
      onEvent: (listener: (event: unknown) => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      open: async (body: Record<string, unknown>) => {
        opened.push(body)
        const next = replies.shift()
        if (next instanceof Error) throw next
        count += 1
        const session = next?.session ?? `pty-${count}`
        held.add(session)
        return { session, backend: 'native' }
      },
    },
  } as unknown as WorkspaceRuntime
  return {
    runtime,
    opened,
    exit: (session: string, code: number) => {
      held.delete(session)
      for (const listener of listeners)
        listener({
          kind: 'terminal.exited',
          data: { session, exit_code: code, reason: 'exited' },
        })
    },
  }
}

/** The panel the surface mounts, recorded instead of drawn. */
function recordingPanels(mounted: Array<{ kind: string; initialStateJson: string }>) {
  return {
    mount: ({
      kind,
      initialStateJson,
    }: {
      kind: string
      initialStateJson: string
    }) => {
      mounted.push({ kind, initialStateJson })
      return {
        handle: {
          revealFile: () => false,
          setPanel: () => {},
          panelState: () => initialStateJson,
          panelTabLabel: () => ({ title: 'edamame Plan.md', modified: false }),
          act: () => '{}',
          focus: () => {},
        },
        dispose: () => {},
      }
    },
  }
}

function folderPanel(
  ws: ReturnType<typeof fakeWorkspace>,
  rig: ReturnType<typeof fakeRuntime>,
  mounted: Array<{ kind: string; initialStateJson: string }>,
) {
  return (
    <WorkspaceRuntimeContext.Provider value={rig.runtime}>
      <PanelMountOverrideContext.Provider value={recordingPanels(mounted)}>
        <MarkdownPanel client={ws.client} path="Plan.md" entry={entry('Plan.md')} />
      </PanelMountOverrideContext.Provider>
    </WorkspaceRuntimeContext.Provider>
  )
}

const buttons = (container: HTMLElement) =>
  [...container.querySelectorAll('button, a')].map((el) => el.textContent.trim())

describe('a document of the Theorem vault is its page', () => {
  const vaultEntry = (extra: Partial<NonNullable<WorkspaceEntry['theorem']>>) =>
    entry('Notes/A.md', {
      theorem: {
        backing: 'document',
        readOnly: false,
        placed: true,
        agent: false,
        ...extra,
      },
    })

  test('it opens by its document id as blocks, and nothing starts a terminal', async () => {
    const restore = fakeVault({ a: '# A\n\nBody of a.' }, { pages: true }).install()
    try {
      const ws = fakeWorkspace({ 'Notes/A.md': '# A\n\nBody of a.' })
      const rig = fakeRuntime()
      const { container } = await render(
        <WorkspaceRuntimeContext.Provider value={rig.runtime}>
          <MarkdownPanel
            client={{ ...ws.client, theorem: {} as never }}
            path="Notes/A.md"
            entry={vaultEntry({ documentId: 'a' })}
          />
        </WorkspaceRuntimeContext.Provider>,
      )
      await waitFor(() =>
        container.querySelector('[data-markdown-surface="vault-page"] [contenteditable="true"]'),
      )
      await waitFor(() => container.textContent.includes('Body of a.'))
      expect(rig.opened).toHaveLength(0)
      expect(ws.writes).toHaveLength(0)
    } finally {
      restore()
    }
  })

  test('a writable vault file is edited as blocks and saved as the same file, untouched blocks as they were', async () => {
    const TEXT =
      '---\ntitle: A\n---\n\nFirst para.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n<div>raw</div>\n\n- one\n  - nested\n'
    const ws = fakeWorkspace({ 'Notes/A.md': TEXT })
    const { container } = await render(
      <MarkdownPanel
        client={{ ...ws.client, theorem: {} as never }}
        path="Notes/A.md"
        entry={vaultEntry({ backing: 'agentfs' })}
      />,
    )
    const first = await waitFor(() =>
      [
        ...container.querySelectorAll<HTMLElement>(
          '[data-markdown-surface="vault-file"] [contenteditable="true"]',
        ),
      ].find((block) => block.textContent === 'First para.'),
    )
    // Opening writes nothing.
    await act(async () => {
      await Bun.sleep(300)
    })
    expect(ws.writes).toHaveLength(0)
    await act(async () => {
      first.textContent = 'First para, edited.'
      first.dispatchEvent(
        new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: 'x' }),
      )
      first.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
      )
      await Bun.sleep(50)
    })
    await waitFor(() => ws.writes.length > 0, { timeout: 5000 })
    expect(ws.text('Notes/A.md')).toBe(
      TEXT.replace('First para.', 'First para, edited.'),
    )
  })

  test('a change on disk while the file has unsaved edits says so, with the choice', async () => {
    const TEXT = 'First para.\n\nSecond.\n'
    const ws = fakeWorkspace({ 'Notes/A.md': TEXT })
    const { container } = await render(
      <MarkdownPanel
        client={{ ...ws.client, theorem: {} as never }}
        path="Notes/A.md"
        entry={vaultEntry({ backing: 'agentfs' })}
      />,
    )
    const first = await waitFor(() =>
      [
        ...container.querySelectorAll<HTMLElement>(
          '[data-markdown-surface="vault-file"] [contenteditable="true"]',
        ),
      ].find((block) => block.textContent === 'First para.'),
    )
    await act(async () => {
      first.textContent = 'Mine.'
      first.dispatchEvent(
        new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: 'x' }),
      )
      first.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText' }),
      )
      // The editor hands an edit to the file about 250 ms after it, and the file saves 400 ms after that: the
      // change on disk lands between the two.
      await Bun.sleep(400)
    })
    await ws.external('Notes/A.md', 'Theirs.\n')
    const alert = await waitFor(() =>
      container.querySelector<HTMLElement>('[role="alert"]'),
    )
    expect(alert.textContent).toContain(
      'This file changed on disk while you were editing it.',
    )
    expect(buttons(container)).toContain('Use the file on disk')
    expect(buttons(container)).toContain('Keep my edits')
  })

  test('a vault file Theorem keeps read-only (a plan) is shown as text and offers no editing', async () => {
    const ws = fakeWorkspace({ 'Notes/A.md': PLAN })
    const rig = fakeRuntime()
    const { container } = await render(
      <WorkspaceRuntimeContext.Provider value={rig.runtime}>
        <MarkdownPanel
          client={{ ...ws.client, theorem: {} as never }}
          path="Notes/A.md"
          entry={vaultEntry({ backing: 'plan', readOnly: true })}
        />
      </WorkspaceRuntimeContext.Provider>,
    )
    await waitFor(() => container.textContent.includes('Body text in Markdown.'))
    expect(container.querySelector('[contenteditable="true"]')).toBeNull()
    expect(container.querySelector('[data-structured-blocks]')).toBeNull()
    expect(container.textContent).toContain(
      'Theorem keeps this plan; agents change it as they work.',
    )
    expect(rig.opened).toHaveLength(0)
  })
})

describe('terminalGate', () => {
  const base = { hasProject: true, loading: false, access: undefined, hasRuntime: false }
  test('says what stands in the way, in its own words', () => {
    expect(terminalGate({ ...base, hasRuntime: true })).toEqual({ kind: 'ready' })
    expect(terminalGate({ ...base, hasProject: false })).toEqual({
      kind: 'blocked',
      message: 'No project is open, so there is no terminal to edit this file in.',
    })
    expect(terminalGate({ ...base, loading: true })).toEqual({ kind: 'waiting' })
    expect(
      terminalGate({ ...base, access: { code: 'signed_out', reason: 'x' } }),
    ).toEqual({
      kind: 'blocked',
      message: 'You are signed out. Sign in again to open a terminal.',
    })
    expect(
      terminalGate({ ...base, access: { code: 'forbidden', reason: 'x' } }),
    ).toEqual({
      kind: 'blocked',
      message: 'This account is not allowed to open a terminal in this project.',
    })
    expect(terminalGate(base)).toEqual({
      kind: 'blocked',
      message: 'The terminal for this project could not be opened.',
    })
  })
})

describe('a folder file in edamame, or the reason it is not', () => {
  test('edamame is started for the file on this machine, at its heading, in a shell panel', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const rig = fakeRuntime()
    const mounted: Array<{ kind: string; initialStateJson: string }> = []
    useRevealRequest.setState({
      request: { workspaceId: ws.client.workspace.id, path: 'Plan.md', subpath: '#Details' },
    })
    const { container } = await render(folderPanel(ws, rig, mounted))
    await waitFor(() => container.querySelector('[data-markdown-surface="edamame"]'))
    expect(rig.opened).toHaveLength(1)
    expect(rig.opened[0]!.argv).toEqual(
      launchArgv({ path: '/tmp/vault/Plan.md', sha256: sha256(PLAN), anchor: 'details' }),
    )
    expect(mounted.map((m) => m.kind)).toEqual(['shell'])
    expect(JSON.parse(mounted[0]!.initialStateJson)).toMatchObject({
      session: 'pty-1',
      workspace: 'ws-1',
    })
    expect(container.querySelector('[contenteditable="true"]')).toBeNull()
    expect(container.textContent).toContain('edamame /tmp/vault/Plan.md')
    expect(container.textContent).toContain('Ctrl-S saves')
  })

  test('closing the view does not end edamame, and opening the file again finds it', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const rig = fakeRuntime()
    const mounted: Array<{ kind: string; initialStateJson: string }> = []
    const first = await render(folderPanel(ws, rig, mounted))
    await waitFor(() => first.container.querySelector('[data-markdown-surface="edamame"]'))
    cleanup()
    const second = await render(folderPanel(ws, rig, mounted))
    await waitFor(() => second.container.querySelector('[data-markdown-surface="edamame"]'))
    expect(rig.opened).toHaveLength(1)
    expect(JSON.parse(mounted.at(-1)!.initialStateJson)).toMatchObject({ session: 'pty-1' })
  })

  test('with no project the reason is said, with read-only access, download and copy and no editor', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const { container } = await render(
      <MarkdownPanel client={ws.client} path="Plan.md" entry={entry('Plan.md')} />,
    )
    await waitFor(() => container.querySelector('[data-markdown-surface="terminal-recovery"]'))
    await waitFor(() => container.textContent.includes('Body text in Markdown.'))
    await settle()
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'No project is open, so there is no terminal to edit this file in.',
    )
    expect(container.querySelector('[contenteditable="true"]')).toBeNull()
    expect(container.querySelector('.cm-editor')).toBeNull()
    expect(buttons(container)).toEqual(['Download', 'Copy source'])
    expect(container.querySelector('[data-markdown-frontmatter="readonly"]')?.textContent).toContain('title')
    // The old document link went nowhere.
    expect(container.querySelector('a[href^="/code"]')).toBeNull()
  })

  test('a launch the host refuses says why and Retry in terminal starts it again', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const rig = fakeRuntime({ opens: [new Error('the host refused the terminal')] })
    const { container } = await render(folderPanel(ws, rig, []))
    const alert = await waitFor(() => container.querySelector<HTMLElement>('[role="alert"]'))
    expect(alert.textContent).toContain('the host refused the terminal')
    const retry = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Retry in terminal',
    )!
    await act(async () => retry.click())
    await waitFor(() => container.querySelector('[data-markdown-surface="edamame"]'))
    expect(rig.opened).toHaveLength(2)
    expect(rig.opened[1]!.argv).toEqual(rig.opened[0]!.argv)
  })

  test('edamame not installed says so with both ways to install it, and Reopen opens it again', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const rig = fakeRuntime()
    const { container } = await render(folderPanel(ws, rig, []))
    await waitFor(() => container.querySelector('[data-markdown-surface="edamame"]'))
    await act(async () => rig.exit('pty-1', 72))
    const alert = await waitFor(() => container.querySelector<HTMLElement>('[role="alert"]'))
    expect(alert.textContent).toContain('edamame is not installed. Install it, then reopen.')
    expect(alert.textContent).toContain('brew install mijowi/tap/edamame')
    expect(alert.textContent).toContain('cargo install edamame')
    const reopen = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Reopen in edamame',
    )!
    await act(async () => reopen.click())
    await waitFor(() => container.querySelector('[data-markdown-surface="edamame"]'))
    expect(rig.opened).toHaveLength(2)
  })

  test('a file that is not on the machine running edamame says that, not that edamame failed', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const rig = fakeRuntime()
    const { container } = await render(folderPanel(ws, rig, []))
    await waitFor(() => container.querySelector('[data-markdown-surface="edamame"]'))
    await act(async () => rig.exit('pty-1', 71))
    const alert = await waitFor(() => container.querySelector<HTMLElement>('[role="alert"]'))
    expect(alert.textContent).toContain(
      'Plan.md is not on this machine, or it changed since it was read.',
    )
  })

  test('quitting edamame is a close, said plainly', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const rig = fakeRuntime()
    const { container } = await render(folderPanel(ws, rig, []))
    await waitFor(() => container.querySelector('[data-markdown-surface="edamame"]'))
    await act(async () => rig.exit('pty-1', 0))
    const status = await waitFor(() => container.querySelector<HTMLElement>('[role="status"]'))
    expect(status.textContent).toContain('edamame closed Plan.md.')
  })

  test('MarkdownCard renders read-only excerpt and an explicit Edit in terminal action at EDIT_ZOOM (never CodeMirror)', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const low = await render(
      <MarkdownCard
        client={ws.client}
        path="Plan.md"
        entry={entry('Plan.md')}
        zoom={EDIT_ZOOM - 0.2}
        selected={false}
      />,
    )
    await waitFor(() =>
      low.container.textContent.includes('Body text in Markdown.'),
    )
    expect(low.container.querySelector('.cm-editor')).toBeNull()
    expect(low.container.textContent).not.toContain('Edit in terminal')
    cleanup()

    const high = await render(
      <MarkdownCard
        client={ws.client}
        path="Plan.md"
        entry={entry('Plan.md')}
        zoom={EDIT_ZOOM}
        selected
      />,
    )
    await waitFor(() =>
      high.container.textContent.includes('Body text in Markdown.'),
    )
    expect(high.container.querySelector('.cm-editor')).toBeNull()
    expect(high.container.querySelector('[contenteditable="true"]')).toBeNull()
    const editBtn = [...high.container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Edit in terminal'),
    )
    expect(editBtn).toBeDefined()
  })
})
