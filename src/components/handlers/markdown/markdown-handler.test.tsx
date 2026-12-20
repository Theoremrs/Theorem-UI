// SOURCING: bun:test over the terminal-first Markdown handler (edamame terminal
// session launch, Rust/Ratzilla Terminal IDE document panel switch, explicit
// terminal retry/recovery when no terminal runtime is attached or edamame fails,
// preserved read-only file access + download/copy, zero silent React CodeMirror
// Markdown fallback, and structured Editor.js blocks for Theorem-backed documents).
import { afterEach, describe, expect, test } from 'bun:test'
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
import {
  MarkdownCard,
  MarkdownPanel,
  edamameArgv,
  edamameTarget,
} from './markdown-handler'

const PLAN = `---
title: Plan
done: false
---
# Plan

Body text in Markdown.
`

const entry = (path: string, extra?: Partial<WorkspaceEntry>): WorkspaceEntry => ({
  id: `vf_${path}`,
  path,
  kind: 'file',
  size: 1,
  mtimeMs: 1,
  ...extra,
})

afterEach(() => {
  cleanup()
  useWorkspaceFileView.setState({ file: undefined })
  useRevealRequest.setState({ request: null })
})

describe('edamameTarget and edamameArgv', () => {
  test('passes a single file path or path#heading for heading jumps', () => {
    expect(edamameTarget('Notes/Plan.md')).toBe('Notes/Plan.md')
    expect(edamameTarget('Notes/Plan.md', '#Details')).toBe(
      'Notes/Plan.md#Details',
    )
    expect(edamameTarget('Notes/Plan.md', '#^blk_1')).toBe('Notes/Plan.md')
    expect(edamameArgv('Notes/Plan.md', '#Overview')).toEqual([
      'edamame',
      'Notes/Plan.md#Overview',
    ])
  })
})

describe('MarkdownPanel and MarkdownCard (terminal edamame + explicit recovery, zero silent CodeMirror)', () => {
  test('launches edamame in a shell terminal panel when a workspace runtime is connected, and switches explicitly to the Terminal IDE document panel', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const opened: unknown[] = []
    const mounted: Array<{ kind: string; initialStateJson: string }> = []
    useRevealRequest.setState({
      request: {
        workspaceId: ws.client.workspace.id,
        path: 'Plan.md',
        subpath: '#Details',
      },
    })
    const fakeRuntime = {
      key: 'rt-1',
      workspaceId: 'ws-1',
      getPanelContinuity: () => undefined,
      setPanelContinuity: () => {},
      terminalHost: {
        open: async (body: unknown) => {
          opened.push(body)
          return { session: 'pty-edamame-1', backend: 'native' }
        },
      },
    } as unknown as WorkspaceRuntime

    const { container } = await render(
      <WorkspaceRuntimeContext.Provider value={fakeRuntime}>
        <PanelMountOverrideContext.Provider
          value={{
            mount: ({ kind, initialStateJson }) => {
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
          }}
        >
          <MarkdownPanel
            client={ws.client}
            path="Plan.md"
            entry={entry('Plan.md')}
          />
        </PanelMountOverrideContext.Provider>
      </WorkspaceRuntimeContext.Provider>,
    )

    await waitFor(() =>
      container.querySelector('[data-markdown-surface="edamame"]'),
    )
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatchObject({
      argv: ['edamame', 'Plan.md#Details'],
    })
    expect(mounted[0]?.kind).toBe('shell')
    expect(JSON.parse(mounted[0]!.initialStateJson)).toMatchObject({
      session: 'pty-edamame-1',
      workspace: 'ws-1',
    })
    expect(container.querySelector('.cm-editor')).toBeNull()
    expect(container.querySelector('.ProseMirror')).toBeNull()

    // Explicit switch to the Rust/Ratzilla Terminal IDE document surface (kind="document"), never React CodeMirror.
    const ideBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Open in Terminal IDE'),
    )!
    await act(async () => {
      ideBtn.click()
    })
    await waitFor(() =>
      container.querySelector('[data-markdown-surface="terminal-ide"]'),
    )
    const docMount = mounted.find((m) => m.kind === 'document')
    expect(docMount).toBeDefined()
    expect(JSON.parse(docMount!.initialStateJson)).toEqual({
      workspace: 'ws-1',
      path: 'Plan.md',
    })
    expect(container.querySelector('.cm-editor')).toBeNull()
  })

  test('shows explicit terminal retry/recovery with read-only file access (never silent CodeMirror) when no terminal runtime is attached', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    const { container } = await render(
      <MarkdownPanel client={ws.client} path="Plan.md" entry={entry('Plan.md')} />,
    )
    await waitFor(() =>
      container.querySelector('[data-markdown-surface="terminal-recovery"]'),
    )
    await waitFor(() =>
      container.textContent.includes('Body text in Markdown.'),
    )
    await settle()

    // Strictly zero silent writable React Markdown fallback (neither CodeMirror nor Milkdown).
    expect(container.querySelector('.ProseMirror')).toBeNull()
    expect(container.querySelector('.cm-editor')).toBeNull()
    expect(container.querySelector('.cm-content')).toBeNull()
    expect(container.querySelector('[contenteditable="true"]')).toBeNull()

    // Explicit status banner, retry/IDE controls, download/copy actions, and read-only frontmatter + preview.
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Terminal runtime is unavailable',
    )
    const buttonLabels = [...container.querySelectorAll('button, a')].map((el) =>
      el.textContent.trim(),
    )
    expect(buttonLabels).toContain('Retry in terminal')
    expect(buttonLabels).toContain('Open in Terminal IDE')
    expect(buttonLabels).toContain('Download')
    expect(buttonLabels).toContain('Copy source')
    expect(
      container.querySelector('[data-markdown-frontmatter="readonly"]')?.textContent,
    ).toContain('title')
    expect(
      container.querySelector('[data-markdown-frontmatter="readonly"]')?.textContent,
    ).toContain('Plan')
  })

  test('shows an alert recovery banner when edamame fails to open and succeeds when Retry in terminal is clicked', async () => {
    const ws = fakeWorkspace({ 'Plan.md': PLAN })
    let calls = 0
    const fakeRuntime = {
      key: 'rt-retry',
      workspaceId: 'ws-retry',
      getPanelContinuity: () => undefined,
      setPanelContinuity: () => {},
      terminalHost: {
        open: async () => {
          calls += 1
          if (calls === 1) {
            throw new Error('edamame binary not yet ready')
          }
          return { session: 'pty-edamame-recovered', backend: 'native' }
        },
      },
    } as unknown as WorkspaceRuntime

    const { container } = await render(
      <WorkspaceRuntimeContext.Provider value={fakeRuntime}>
        <PanelMountOverrideContext.Provider
          value={{
            mount: ({ initialStateJson }) => ({
              handle: {
                revealFile: () => false,
                setPanel: () => {},
                panelState: () => initialStateJson,
                panelTabLabel: () => ({ title: 'edamame Plan.md', modified: false }),
                act: () => '{}',
                focus: () => {},
              },
              dispose: () => {},
            }),
          }}
        >
          <MarkdownPanel
            client={ws.client}
            path="Plan.md"
            entry={entry('Plan.md')}
          />
        </PanelMountOverrideContext.Provider>
      </WorkspaceRuntimeContext.Provider>,
    )

    const alert = await waitFor(() =>
      container.querySelector<HTMLElement>('[role="alert"]'),
    )
    expect(alert.textContent).toContain('edamame binary not yet ready')
    expect(container.querySelector('.cm-editor')).toBeNull()

    const retryBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Retry in terminal'),
    )!
    await act(async () => {
      retryBtn.click()
    })
    await waitFor(() =>
      container.querySelector('[data-markdown-surface="edamame"]'),
    )
    expect(calls).toBe(2)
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
