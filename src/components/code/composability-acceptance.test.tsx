// SOURCING: bun:test + happy-dom acceptance suite verifying all 8 rows of the
// SPEC-THEOREM-CODE-1.0 Composability Acceptance Test against real mounted
// Theorem page layouts (@puckeditor/core Render, PageRuntimeProvider,
// PageScopeProvider, BUILTIN_MODULES, shared WorkspaceRuntime, real Documents
// multi-view synchronization, CodeReviewPanel, ConversationModule, and
// pageText/parsePage persistence).
import { Render } from '@puckeditor/core'
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { act, useState } from 'react'
import type { ReactNode } from 'react'
import { cleanup, render } from '../../../test/workspace'
import * as thread from '@/components/assistant-ui/elements/thread.aui'
import { useComposerReferences } from '@/components/chat/composer-references'
import { useFollow } from '@/components/ide/follow'
import * as life from '@/components/life/life-backdrop'
import { BUILTIN_MODULES } from '@/components/pages/builtins'
import {
  PageRuntimeProvider,
  PageScopeProvider,
} from '@/components/pages/page-runtime'
import { LAYOUT_TYPES, pageConfig } from '@/components/pages/puck-config'
import { useShell } from '@/components/shell/shell-state'
import { PanelMountOverrideContext } from '@/components/workbench/panel-surface'
import type {
  PanelHostHandle,
  PanelMountOverride,
} from '@/components/workbench/panel-surface'
import { createDocuments } from '@/lib/workbench/documents/documents'
import type { DocumentHandle } from '@/lib/workbench/documents/documents'
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '@/lib/workbench/environment/test-host'
import type { Scm } from '@/lib/workbench/scm/scm'
import type { Delegations } from '@/lib/workbench/delegations/delegations'
import type {
  PanelContinuityRecord,
  WorkspaceRuntime,
} from '@/lib/workbench/workspace-runtime'
import {
  WorkspaceRuntimeContext,
  acquireWorkspaceRuntime,
  resetWorkspaceRuntimes,
  setWorkspaceRuntimeFactory,
} from '@/lib/workbench/workspace-runtime'
import type { LayoutData, PageDocument } from '@/lib/modules/contract'
import { PAGE_SCHEMA, pageText, parsePage } from '@/lib/modules/contract'
import { prepareLayout } from '@/lib/modules/layout'
import { moduleById } from '@/lib/modules/registry'
import { CODE_TEMPLATE, pageFromTemplate } from '@/lib/modules/templates'

/**
 * In-memory real Environment backing `createDocuments` so multi-view document
 * sync runs through the exact production `Documents` implementation (not stubs).
 */
async function createInMemoryWorkspaceRuntime(
  projectId: string,
  workspaceId: string,
) {
  const files = new Map<string, { text: string; revision: number }>([
    ['src/app.ts', { text: 'export const version = 1\n', revision: 1 }],
    ['src/shared.ts', { text: 'const greeting = "hello world"\n', revision: 1 }],
    [
      'src/lib/core.ts',
      { text: 'export function run() { return true }\n', revision: 1 },
    ],
  ])

  const host = stubHost([
    op('documents.open'),
    op('documents.edit'),
    op('documents.save'),
    op('documents.close'),
    op('documents.reconcile'),
    op('documents.head'),
  ])

  const headOf = (resourceId: string) => {
    const entry = files.get(resourceId) ?? { text: '', revision: 1 }
    files.set(resourceId, entry)
    return {
      document_id: `doc:${resourceId}`,
      revision: entry.revision,
      content_hash: `h-${entry.revision}`,
      disk_hash: `h-${entry.revision}`,
      text: entry.text,
    }
  }

  host.client = {
    ...host.client,
    documentSessions: {
      open: async (params: { resource_id: string }) => headOf(params.resource_id),
      head: async (params: { resource_id: string }) => headOf(params.resource_id),
      edit: async (params: {
        resource_id: string
        base_revision: number
        edits: Array<{ start: number; end: number; insert: string }>
      }) => {
        const entry = files.get(params.resource_id) ?? { text: '', revision: 1 }
        let next = entry.text
        for (const edit of params.edits) {
          next = next.slice(0, edit.start) + edit.insert + next.slice(edit.end)
        }
        entry.text = next
        entry.revision = params.base_revision + 1
        files.set(params.resource_id, entry)
        return headOf(params.resource_id)
      },
      save: async (params: { resource_id: string }) => ({
        revision: files.get(params.resource_id)?.revision ?? 1,
      }),
      close: async () => ({}),
      reconcile: async (params: { resource_id: string }) =>
        headOf(params.resource_id),
    },
  } as never

  const live = new FakeLive()
  const { environment } = testEnvironment(host, live, { workspaceId })
  await environment.settled()
  const documents = createDocuments(environment)

  const sampleDiff = [
    'diff --git a/src/app.ts b/src/app.ts',
    'index 1111111..2222222 100644',
    '--- a/src/app.ts',
    '+++ b/src/app.ts',
    '@@ -1,1 +1,2 @@',
    '-export const version = 1',
    '+export const version = 2',
    '+export const composable = true',
  ].join('\n')

  const scm: Scm = {
    status: async () => ({
      outcome: 'accepted',
      value: {
        state: 'ready',
        repository: true,
        branch: 'feat/terminal-ide-0.3',
        head: 'abc1234',
        headOid: 'abc1234000000000000000000000000000000000',
        indexTree: '1111111000000000000000000000000000000000',
        upstream: null,
        ahead: 0,
        behind: 0,
        clean: false,
        staged: [],
        unstaged: [
          {
            resource: { workspaceId, path: 'src/app.ts' },
            path: 'src/app.ts',
            status: 'modified',
          },
        ],
        untracked: [],
        conflicted: [],
        unclassified: [],
      },
    }),
    diff: async () => ({
      outcome: 'accepted',
      value: {
        state: 'ready',
        text: sampleDiff,
        staged: false,
        hunks: [],
      },
    }),
    branches: async () => ({
      outcome: 'accepted',
      value: [
        { name: 'main', remote: false, current: false, upstream: null },
        {
          name: 'feat/terminal-ide-0.3',
          remote: false,
          current: true,
          upstream: null,
        },
      ],
    }),
    log: async () => ({ outcome: 'accepted', value: { commits: [] } }),
    show: async () => ({
      outcome: 'accepted',
      value: { exists: true, text: 'export const version = 1\n' },
    }),
    stage: async () => ({ outcome: 'accepted', value: { staged: true } }),
    unstage: async () => ({ outcome: 'accepted', value: { unstaged: true } }),
    discard: async () => ({ outcome: 'accepted', value: { discarded: true } }),
    commit: async () => ({ outcome: 'accepted', value: { commit: 'def5678' } }),
    branch: async () => ({ outcome: 'accepted', value: { ok: true } }),
    fetch: async () => ({ outcome: 'accepted', value: { ok: true } }),
    push: async () => ({ outcome: 'accepted', value: { ok: true } }),
    merge: async () => ({ outcome: 'accepted', value: { ok: true } }),
    conflict: async () => ({
      outcome: 'accepted',
      value: { path: '', base: '', ours: '', theirs: '', markers: '' },
    }),
    resolve: async () => ({ outcome: 'accepted', value: { resolved: true } }),
    blame: async () => ({ outcome: 'accepted', value: { lines: [] } }),
    restore: async () => ({ outcome: 'accepted', value: { restored: true } }),
  } as unknown as Scm

  const delegations = {
    list: async () => ({ outcome: 'accepted', value: { delegations: [] } }),
    changes: async () => ({ outcome: 'accepted', value: { changes: [] } }),
    dispose: () => {},
  } as unknown as Delegations

  const ptyStats = {
    openCount: 0,
    attachCount: 0,
    detachCount: 0,
    killCount: 0,
    activeSessions: new Set<string>(),
  }

  const continuity = new Map<string, PanelContinuityRecord>()

  const runtime = {
    key: `acct-1\0${projectId}`,
    account: 'acct-1',
    projectId,
    workspaceId,
    identity: {
      schema: 'theorem-environment/1',
      tenantId: 'tenant-1',
      principalId: 'user-1',
      productPrincipalKey: 'pk-1',
      csrfToken: 'csrf-1',
      canDelegate: true,
    },
    environment,
    documents,
    scm,
    delegations,
    files: { list: async () => ({ outcome: 'accepted', value: { entries: [] } }) },
    terminalHost: {
      open: () => {
        ptyStats.openCount += 1
        const id = `pty-live-${ptyStats.openCount}`
        ptyStats.activeSessions.add(id)
        return id
      },
      attach: (id: string) => {
        ptyStats.attachCount += 1
        return ptyStats.activeSessions.has(id)
      },
      detach: () => {
        ptyStats.detachCount += 1
      },
      kill: (id: string) => {
        ptyStats.killCount += 1
        ptyStats.activeSessions.delete(id)
      },
    },
    getPanelContinuity: (key: string) => continuity.get(key),
    setPanelContinuity: (
      key: string,
      patch: Partial<Omit<PanelContinuityRecord, 'updatedAt'>>,
    ) => {
      continuity.set(key, {
        ...continuity.get(key),
        ...patch,
        updatedAt: Date.now(),
      })
    },
    clearPanelContinuity: (key: string) => {
      continuity.delete(key)
    },
    onLayoutStatus: () => () => {},
    onAccountRetired: () => () => {},
    retired: false,
    release: () => {},
  } as unknown as WorkspaceRuntime

  return { runtime, files, ptyStats }
}

interface MountedPanelRecord {
  continuityKey: string
  kind: string
  runtime: WorkspaceRuntime
  mountCount: number
  text: string
  selection: { start: number; end: number }
  setSelection: (start: number, end: number) => void
  applyEdit: (insert: string, start: number, end: number) => Promise<void>
  selectFile: (path: string, expanded?: string[], scroll?: number) => void
  terminalSessionId?: string
  state: Record<string, unknown>
}

/**
 * Interactive single-panel harness bound to the REAL `runtime.documents` and
 * `runtime.terminalHost` so every panel mounts chromelessly through `PanelSurface`
 * without requiring a browser WASM fetch inside happy-dom.
 */
function createLivePanelHarness() {
  const mountedByKey = new Map<string, MountedPanelRecord>()
  const mountCounts = new Map<string, number>()

  const override: PanelMountOverride = {
    mount: ({
      host,
      kind,
      initialStateJson,
      runtime,
      continuityKey,
      onHostEvent,
    }) => {
      const count = (mountCounts.get(continuityKey) ?? 0) + 1
      mountCounts.set(continuityKey, count)

      let parsed: Record<string, unknown> = {}
      try {
        const raw = JSON.parse(initialStateJson)
        if (raw && typeof raw === 'object') parsed = raw as Record<string, unknown>
      } catch {
        // Keep empty state.
      }

      let currentText = ''
      let docHandle: DocumentHandle | undefined
      let docUnsub: (() => void) | undefined
      let selection = { start: 0, end: 0 }
      let filePath = typeof parsed.path === 'string' ? parsed.path : ''
      let selectedFile =
        typeof parsed.selected === 'string' ? parsed.selected : ''
      let expanded = Array.isArray(parsed.expanded)
        ? (parsed.expanded as string[])
        : []
      let scroll = typeof parsed.scroll === 'number' ? parsed.scroll : 0
      let terminalSessionId =
        typeof parsed.session === 'string' ? parsed.session : undefined

      const syncDom = () => {
        host.textContent =
          kind === 'document'
            ? currentText
            : kind === 'files'
              ? `files:${selectedFile}`
              : kind === 'shell'
                ? `pty:${terminalSessionId ?? ''}`
                : kind
      }

      let openSeq = 0
      const openDoc = async (path: string) => {
        if (!path) return
        const seq = ++openSeq
        docUnsub?.()
        docUnsub = undefined
        void docHandle?.close({ requestId: `close-${continuityKey}-${seq}` })
        docHandle = undefined
        filePath = path
        const opened = await runtime.documents.open({
          requestId: `open-${continuityKey}-${path}-${seq}`,
          path,
        })
        if (opened.outcome !== 'accepted') return
        if (seq !== openSeq) {
          void opened.value.close({ requestId: `stale-close-${continuityKey}-${seq}` })
          return
        }
        docHandle = opened.value
        currentText = docHandle.state.text
        record.text = currentText
        syncDom()
        onHostEvent({
          type: 'tabLabel',
          title: path.split('/').at(-1) ?? path,
          modified: false,
        })
        docUnsub = docHandle.on((event) => {
          if (event.kind === 'changed' || event.kind === 'resync') {
            let next = currentText
            if (event.kind === 'changed') {
              for (const edit of event.edits) {
                next =
                  next.slice(0, edit.start) + edit.insert + next.slice(edit.end)
              }
            } else {
              next = event.text
            }
            currentText = next
            record.text = next
            syncDom()
          }
        })
      }

      const hostShim = runtime.terminalHost as unknown as {
        open: () => string
        attach: (id: string) => boolean
        detach: () => void
        kill: (id: string) => void
      }

      if (kind === 'document' && filePath) {
        void openDoc(filePath)
      } else if (kind === 'shell') {
        if (terminalSessionId && hostShim.attach(terminalSessionId)) {
          // Reattached to the exact running PTY without spawning a new one!
        } else {
          terminalSessionId = hostShim.open()
        }
        onHostEvent({ type: 'tabLabel', title: 'Terminal', modified: false })
        syncDom()
      } else {
        syncDom()
      }

      const buildState = (): Record<string, unknown> => {
        if (kind === 'document') {
          return {
            workspace: runtime.workspaceId,
            path: filePath,
            anchor: selection.start,
            head: selection.end,
          }
        }
        if (kind === 'files') {
          return { expanded, selected: selectedFile, scroll }
        }
        if (kind === 'shell') {
          return {
            v: 1,
            workspace: runtime.workspaceId,
            session: terminalSessionId,
            backend: 'native',
          }
        }
        return {}
      }

      const record: MountedPanelRecord = {
        continuityKey,
        kind,
        runtime,
        mountCount: count,
        text: currentText,
        selection,
        setSelection: (start, end) => {
          selection = { start, end }
          record.selection = selection
        },
        applyEdit: async (insert, start, end) => {
          if (!docHandle) throw new Error('No open document handle')
          const opId = `op-${Date.now()}-${Math.random()}`
          const result = await docHandle.edit({
            requestId: `req-${opId}`,
            operationId: opId,
            baseRevision: docHandle.state.revision,
            edits: [{ start, end, insert }],
          })
          if (result.outcome !== 'accepted') {
            throw new Error(`Edit refused: ${result.reason}`)
          }
          currentText =
            currentText.slice(0, start) + insert + currentText.slice(end)
          record.text = currentText
          syncDom()
          onHostEvent({
            type: 'tabLabel',
            title: filePath.split('/').at(-1) ?? filePath,
            modified: true,
          })
        },
        selectFile: (nextPath, nextExpanded = ['src'], nextScroll = 0) => {
          selectedFile = nextPath
          expanded = nextExpanded
          scroll = nextScroll
          record.state = buildState()
          syncDom()
          onHostEvent({
            type: 'open',
            targetKind: 'document',
            fallbackKind: 'document',
            state: { workspace: runtime.workspaceId, path: nextPath },
          })
        },
        terminalSessionId,
        state: buildState(),
      }
      mountedByKey.set(continuityKey, record)

      const handle: PanelHostHandle = {
        revealFile: (_ws, path) => {
          void openDoc(path)
          return true
        },
        setPanel: () => {},
        panelState: () => JSON.stringify(buildState()),
        panelTabLabel: () => ({
          title: filePath ? (filePath.split('/').at(-1) ?? filePath) : kind,
          modified: false,
        }),
        act: () => JSON.stringify({ outcome: 'accepted' }),
        // As the real handle does: keyboard focus moves to the panel's own input.
        focus: () =>
          host
            .closest('[data-ratzilla-panel]')
            ?.querySelector('textarea')
            ?.focus({ preventScroll: true }),
      }

      return {
        handle,
        dispose: () => {
          docUnsub?.()
          void docHandle?.close({ requestId: `dispose-${continuityKey}` })
          if (kind === 'shell' && terminalSessionId) {
            // Detach-only on unmount/move; never kill the PTY!
            hostShim.detach()
          }
        },
      }
    },
  }

  return { override, mountedByKey, mountCounts }
}

const config = pageConfig(BUILTIN_MODULES, true)

function renderPage(
  layout: LayoutData,
  runtime: WorkspaceRuntime,
  panelOverride: PanelMountOverride,
) {
  const prepared = prepareLayout(
    layout,
    (type) => moduleById(type),
    (type) => LAYOUT_TYPES.has(type),
  )
  return render(
    <WorkspaceRuntimeContext.Provider value={runtime}>
      <PanelMountOverrideContext.Provider value={panelOverride}>
        <PageRuntimeProvider>
          <PageScopeProvider layout={layout}>
            <Render
              config={config}
              data={prepared}
              metadata={{ arranging: false, page: 'Pages/Test.page.json' }}
            />
          </PageScopeProvider>
        </PageRuntimeProvider>
      </PanelMountOverrideContext.Provider>
    </WorkspaceRuntimeContext.Provider>,
  )
}

async function flushAsync() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

beforeEach(() => {
  spyOn(life, 'LifeBackdrop').mockImplementation(({ children }) => <>{children}</>)
  spyOn(thread, 'Thread').mockImplementation(() => (
    <div data-slot="thread">Conversation Thread</div>
  ))
  useShell.setState({ projectId: 'project:test', chatThreadId: 'thread-a' })
  useComposerReferences.getState().activateDraft('thread:thread-a')
  useComposerReferences.getState().take()
  useComposerReferences.getState().activateDraft('thread:thread-b')
  useComposerReferences.getState().take()
  useComposerReferences.getState().activateDraft('thread:thread-a')
  useFollow.setState({
    following: true,
    pausedReason: undefined,
    followedRuns: [],
    handler: undefined,
    handlers: [],
    pendingIntent: undefined,
    inFlightIntentId: undefined,
    acknowledgedIds: [],
    lastRevealError: undefined,
    workbenchStatus: undefined,
  })
})

afterEach(() => {
  cleanup()
  mock.restore()
  setWorkspaceRuntimeFactory(undefined)
  resetWorkspaceRuntimes()
})

describe('SPEC-THEOREM-CODE-1.0: 8-row Composability Acceptance Test', () => {
  test('Row 1: Add Editor to an empty custom page -> real editable file opens without mounting full Terminal IDE', async () => {
    const { runtime, files } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    const customPage = pageFromTemplate(undefined, 'Custom')
    customPage.layout.content.push({
      type: 'theorem.code.editor',
      props: { id: 'solo-editor', title: 'Editor', v: 1, path: 'src/app.ts' },
    })

    const view = await renderPage(customPage.layout, runtime, harness.override)
    await flushAsync()

    // Real editable file opened through runtime.documents.
    const editorRec = harness.mountedByKey.get('solo-editor')
    expect(editorRec).toBeDefined()
    expect(editorRec?.text).toBe('export const version = 1\n')

    await act(async () => {
      await editorRec!.applyEdit('2', 23, 24)
    })
    expect(editorRec?.text).toBe('export const version = 2\n')
    expect(files.get('src/app.ts')?.text).toBe('export const version = 2\n')

    // Zero monolithic Terminal IDE / Workbench mounted.
    expect(
      view.container.querySelector('[data-code-module="editor"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-ratzilla-panel="document"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="workbench"]'),
    ).toBeNull()
    expect(
      view.container.querySelector('[data-ide-surface="terminal-ide"]'),
    ).toBeNull()
  })

  test('Row 2: Add Review beside Editor -> both use the exact same workspace services', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    // Verify shared factory ref-counting returns exact same service owners too.
    setWorkspaceRuntimeFactory({
      acquire: async () => runtime,
    })
    const acquiredA = await acquireWorkspaceRuntime('project:test')
    const acquiredB = await acquireWorkspaceRuntime('project:test')
    expect(acquiredA.environment).toBe(acquiredB.environment)
    expect(acquiredA.documents).toBe(acquiredB.documents)
    expect(acquiredA.scm).toBe(acquiredB.scm)
    expect(acquiredA.delegations).toBe(acquiredB.delegations)
    expect(acquiredA.terminalHost).toBe(acquiredB.terminalHost)

    const layout: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'pair-split',
            direction: 'row',
            ratio: 50,
            height: 560,
            first: [
              {
                type: 'theorem.code.editor',
                props: { id: 'ed-1', title: 'Editor', v: 1, path: 'src/app.ts' },
              },
            ],
            second: [
              {
                type: 'theorem.code.review',
                props: { id: 'rev-1', title: 'Review', v: 1 },
              },
            ],
          },
        },
      ],
    }

    const view = await renderPage(layout, runtime, harness.override)
    await flushAsync()

    expect(
      view.container.querySelector('[data-code-module="editor"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="review"]'),
    ).not.toBeNull()
    expect(view.container.textContent).toContain('src/app.ts')
    expect(harness.mountedByKey.get('ed-1')?.runtime).toBe(runtime)
    expect(harness.mountedByKey.get('ed-1')?.runtime.scm).toBe(runtime.scm)
    expect(harness.mountedByKey.get('ed-1')?.runtime.documents).toBe(
      runtime.documents,
    )
  })

  test('Row 3: Move Files to another region -> file identity and selection survive', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    const layoutBefore: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'move-split',
            direction: 'row',
            ratio: 30,
            height: 560,
            first: [
              {
                type: 'theorem.code.files',
                props: { id: 'files-1', title: 'Files', v: 1 },
              },
            ],
            second: [
              {
                type: 'theorem.code.editor',
                props: { id: 'ed-1', title: 'Editor', v: 1, path: 'src/app.ts' },
              },
            ],
          },
        },
      ],
    }

    await renderPage(layoutBefore, runtime, harness.override)
    await flushAsync()

    const beforeRec = harness.mountedByKey.get('files-1')
    expect(beforeRec).toBeDefined()
    await act(async () => {
      beforeRec!.selectFile('src/lib/core.ts', ['src', 'src/lib'], 4)
    })

    // Unmount and remount `files-1` in the opposite split region.
    cleanup()

    const layoutAfter: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'move-split',
            direction: 'row',
            ratio: 70,
            height: 560,
            first: [
              {
                type: 'theorem.code.editor',
                props: { id: 'ed-1', title: 'Editor', v: 1, path: 'src/app.ts' },
              },
            ],
            second: [
              {
                type: 'theorem.code.files',
                props: { id: 'files-1', title: 'Files', v: 1 },
              },
            ],
          },
        },
      ],
    }

    const viewAfter = await renderPage(layoutAfter, runtime, harness.override)
    await flushAsync()

    const afterRec = harness.mountedByKey.get('files-1')
    expect(afterRec?.mountCount).toBe(2)
    expect(afterRec?.state).toEqual({
      expanded: ['src', 'src/lib'],
      selected: 'src/lib/core.ts',
      scroll: 4,
    })
    expect(viewAfter.container.textContent).toContain('files:src/lib/core.ts')
  })

  test('Row 4: Split two Editor instances -> independent selections, shared document state', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    const layout: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'dual-editor-split',
            direction: 'row',
            ratio: 50,
            height: 560,
            first: [
              {
                type: 'theorem.code.editor',
                props: {
                  id: 'editor-left',
                  title: 'Editor Left',
                  v: 1,
                  path: 'src/shared.ts',
                },
              },
            ],
            second: [
              {
                type: 'theorem.code.editor',
                props: {
                  id: 'editor-right',
                  title: 'Editor Right',
                  v: 1,
                  path: 'src/shared.ts',
                },
              },
            ],
          },
        },
      ],
    }

    await renderPage(layout, runtime, harness.override)
    await flushAsync()

    const left = harness.mountedByKey.get('editor-left')!
    const right = harness.mountedByKey.get('editor-right')!
    expect(left).toBeDefined()
    expect(right).toBeDefined()
    expect(left.text).toBe('const greeting = "hello world"\n')
    expect(right.text).toBe('const greeting = "hello world"\n')

    // Distinct selections per Editor instance.
    left.setSelection(0, 5)
    right.setSelection(18, 29)

    // Edit in left Editor -> right Editor updates live via shared Documents session!
    await act(async () => {
      await left.applyEdit('theorem', 24, 29)
    })

    expect(left.text).toBe('const greeting = "hello theorem"\n')
    expect(right.text).toBe('const greeting = "hello theorem"\n')
    // Independent selections remain untouched.
    expect(left.selection).toEqual({ start: 0, end: 5 })
    expect(right.selection).toEqual({ start: 18, end: 29 })
  })

  test('Row 5: Move Terminal to the bottom -> the exact same PTY continues running', async () => {
    const { runtime, ptyStats } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    const topLayout: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'term-split',
            direction: 'column',
            ratio: 40,
            height: 560,
            first: [
              {
                type: 'theorem.code.terminal',
                props: { id: 'term-1', title: 'Terminal', v: 1, autoStart: true },
              },
            ],
            second: [
              {
                type: 'theorem.code.editor',
                props: { id: 'ed-1', title: 'Editor', v: 1, path: 'src/app.ts' },
              },
            ],
          },
        },
      ],
    }

    await renderPage(topLayout, runtime, harness.override)
    await flushAsync()

    const firstSession = harness.mountedByKey.get('term-1')?.terminalSessionId
    expect(firstSession).toBe('pty-live-1')
    expect(ptyStats.openCount).toBe(1)
    expect(ptyStats.killCount).toBe(0)

    // Move Terminal to bottom slot (unmount from top, remount at bottom).
    cleanup()

    const bottomLayout: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'term-split',
            direction: 'column',
            ratio: 60,
            height: 560,
            first: [
              {
                type: 'theorem.code.editor',
                props: { id: 'ed-1', title: 'Editor', v: 1, path: 'src/app.ts' },
              },
            ],
            second: [
              {
                type: 'theorem.code.terminal',
                props: { id: 'term-1', title: 'Terminal', v: 1, autoStart: true },
              },
            ],
          },
        },
      ],
    }

    await renderPage(bottomLayout, runtime, harness.override)
    await flushAsync()

    const secondSession = harness.mountedByKey.get('term-1')?.terminalSessionId
    expect(secondSession).toBe(firstSession)
    expect(ptyStats.openCount).toBe(1)
    expect(ptyStats.killCount).toBe(0)
    expect(ptyStats.detachCount).toBe(1)
    expect(ptyStats.attachCount).toBe(1)
  })

  test('Row 6: Close Review -> neither the editor nor the agent run is interrupted', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    // Seed an active agent run.
    useFollow.getState().setFollowedRuns(['run-active-42'])

    const view = await renderPage(
      CODE_TEMPLATE.layout,
      runtime,
      harness.override,
    )
    await flushAsync()

    expect(
      view.container.querySelector('[data-code-module="review"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="editor"]'),
    ).not.toBeNull()
    expect(harness.mountCounts.get('editor')).toBe(1)

    // Close Review via the framework tab bar close button.
    const closeReviewBtn = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Close Review"]',
    )
    expect(closeReviewBtn).not.toBeNull()
    await act(async () => {
      closeReviewBtn!.click()
    })
    await flushAsync()

    // Review is closed/unmounted.
    expect(
      view.container.querySelector('[data-code-module="review"]'),
    ).toBeNull()
    // Editor was NEVER unmounted or interrupted, and is now active.
    expect(
      view.container.querySelector('[data-code-module="editor"]'),
    ).not.toBeNull()
    expect(harness.mountCounts.get('editor')).toBe(1)
    // Conversation and active agent run continue uninterrupted.
    expect(
      view.container.querySelector('[data-slot="thread"]'),
    ).not.toBeNull()
    expect(useFollow.getState().followedRuns).toEqual(['run-active-42'])
  })

  test('Row 6b: one + opens any panel; closing a tab adds no buttons', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()
    const view = await renderPage(
      CODE_TEMPLATE.layout,
      runtime,
      harness.override,
    )
    await flushAsync()

    const plusButtons = () =>
      view.container.querySelectorAll('button[aria-label="Open a panel"]')
    expect(plusButtons().length).toBe(1)

    await act(async () => {
      view.container
        .querySelector<HTMLButtonElement>('button[aria-label="Close Review"]')!
        .click()
    })
    await flushAsync()
    expect(
      view.container.querySelector('[data-code-module="review"]'),
    ).toBeNull()
    // Closing a tab works like closing a tab: no per-panel reopen buttons appear.
    expect(plusButtons().length).toBe(1)
    expect(view.container.querySelector('button[aria-label^="Reopen"]')).toBeNull()

    // The one + lists the panels and opens the one chosen.
    await act(async () => {
      ;(plusButtons()[0] as HTMLButtonElement).click()
    })
    await flushAsync()
    // It is the workbench's own launcher menu, not a second implementation.
    const launcher = document.querySelector<HTMLElement>(
      '[data-slot="workbench-launcher-menu"]',
    )
    expect(launcher).not.toBeNull()
    const items = [
      ...launcher!.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ]
    // The menu names each kind of panel, not whatever document a panel last showed.
    expect(
      items.map((item) => item.textContent?.replace(/Open$/, '').trim()),
    ).toEqual(['Review', 'Editor', 'Files', 'Terminal'])
    const review = items.find((item) => item.textContent?.includes('Review'))
    expect(review).toBeDefined()
    await act(async () => {
      review!.click()
    })
    await flushAsync()
    expect(
      view.container.querySelector('[data-code-module="review"]'),
    ).not.toBeNull()
    expect(plusButtons().length).toBe(1)
  })

  test('Row 6c: closing the last tab closes its side, and the side opens again', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()
    const view = await renderPage(
      CODE_TEMPLATE.layout,
      runtime,
      harness.override,
    )
    await flushAsync()

    const tablist = () =>
      view.container.querySelector('[role="tablist"][aria-label="Panel views"]')
    const closers = () => [
      ...view.container.querySelectorAll<HTMLButtonElement>(
        '[role="tablist"][aria-label="Panel views"] button[aria-label^="Close "]',
      ),
    ]
    expect(closers().length).toBeGreaterThan(1)
    expect(
      view.container.querySelector('button[aria-label="Open the closed panel"]'),
    ).toBeNull()

    while (closers().length > 0) {
      const last = closers().length === 1
      await act(async () => {
        closers()[0]!.click()
      })
      await flushAsync()
      if (last) break
    }

    // The side the tabs lived in is closed, with a control to bring it back.
    expect(tablist()?.closest('[hidden]')).not.toBeNull()
    const reopen = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Open the closed panel"]',
    )
    expect(reopen).not.toBeNull()
    // The conversation keeps the room.
    expect(
      view.container.querySelector('[data-slot="thread"]')?.closest('[hidden]'),
    ).toBeNull()

    await act(async () => {
      reopen!.click()
    })
    await flushAsync()
    expect(tablist()?.closest('[hidden]')).toBeNull()
    // The tab that was last open comes back with its side.
    expect(closers().length).toBe(1)
    expect(
      view.container.querySelector('button[aria-label="Open the closed panel"]'),
    ).toBeNull()
  })

  test('Row 7: Connect Review to a different conversation -> feedback reaches ONLY the configured destination', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    // Conversation A (`thread-a`) is the active conversation on screen.
    useShell.setState({ chatThreadId: 'thread-a' })
    useComposerReferences.getState().activateDraft('thread:thread-a')

    const layout: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'multi-conv-split',
            direction: 'row',
            ratio: 40,
            height: 560,
            first: [
              {
                type: 'theorem.conversation',
                props: {
                  id: 'conv-a',
                  title: 'Conversation A',
                  v: 1,
                  conversation: 'thread-a',
                },
              },
              {
                type: 'theorem.conversation',
                props: {
                  id: 'conv-b',
                  title: 'Conversation B',
                  v: 1,
                  conversation: 'thread-b',
                },
              },
            ],
            second: [
              {
                type: 'theorem.code.review',
                props: {
                  id: 'review',
                  title: 'Review',
                  v: 1,
                  on: {
                    added: [{ to: { instance: 'conv-b', action: 'attach' } }],
                  },
                },
              },
            ],
          },
        },
      ],
    }

    const view = await renderPage(layout, runtime, harness.override)
    await flushAsync()

    // Highlight an added diff line in Review and click Quote on the floating selection toolbar.
    const diffLineRow = Array.from(
      view.container.querySelectorAll<HTMLElement>(
        '[aria-label="Diff lines for src/app.ts"] [data-diff-line]',
      ),
    ).find((row) => row.textContent.includes('export const version = 2'))
    expect(diffLineRow).toBeDefined()

    const codeSpan = diffLineRow!.querySelector('.select-text')!
    const textNode = codeSpan.firstChild!
    const range = document.createRange()
    range.setStart(textNode, 0)
    range.setEnd(textNode, textNode.textContent!.length)
    await act(async () => {
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      diffLineRow!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })

    const quoteBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-slot="selection-toolbar-quote"]',
    )
    expect(quoteBtn).not.toBeNull()

    await act(async () => {
      quoteBtn!.click()
    })

    // Feedback reached ONLY `thread-b` (the configured destination).
    const refsForB = useComposerReferences.getState().forDraft('thread:thread-b')
    const refsForA = useComposerReferences.getState().forDraft('thread:thread-a')
    expect(refsForB).toHaveLength(1)
    expect(refsForB[0]?.location.resource).toMatchObject({
      kind: 'file',
      path: 'src/app.ts',
    })
    expect(refsForA).toHaveLength(0)
    expect(useComposerReferences.getState().references).toHaveLength(0)
  })

  test('Row 8: Save and reopen the arrangement -> the actual composition is restored', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()

    const original: PageDocument = {
      schema: PAGE_SCHEMA,
      title: 'Custom Code Desk',
      pinned: true,
      layout: {
        root: { props: { fill: true, frames: 'flush' } },
        content: [
          {
            type: 'theorem.split',
            props: {
              id: 'outer-split',
              direction: 'row',
              ratio: 38,
              height: 600,
              first: [
                {
                  type: 'theorem.conversation',
                  props: {
                    id: 'conv-main',
                    title: 'Main Conversation',
                    v: 1,
                    conversation: 'thread-saved',
                  },
                },
              ],
              second: [
                {
                  type: 'theorem.tabs',
                  props: {
                    id: 'desk-tabs',
                    labelA: 'Review',
                    labelB: 'Primary Editor',
                    labelC: 'Files',
                    labelD: 'Terminal',
                    height: 600,
                    tabA: [
                      {
                        type: 'theorem.code.review',
                        props: {
                          id: 'rev',
                          title: 'Review',
                          v: 1,
                          on: {
                            added: [
                              {
                                to: { instance: 'conv-main', action: 'attach' },
                              },
                            ],
                            editFile: [
                              { to: { instance: 'ed-primary', action: 'open' } },
                            ],
                          },
                        },
                      },
                    ],
                    tabB: [
                      {
                        type: 'theorem.code.editor',
                        props: {
                          id: 'ed-primary',
                          title: 'Primary Editor',
                          v: 1,
                          path: 'src/app.ts',
                          on: {
                            added: [
                              {
                                to: { instance: 'conv-main', action: 'attach' },
                              },
                            ],
                          },
                        },
                      },
                    ],
                    tabC: [
                      {
                        type: 'theorem.code.files',
                        props: {
                          id: 'files-nav',
                          title: 'Files',
                          v: 1,
                          on: {
                            opened: [
                              { to: { instance: 'ed-primary', action: 'open' } },
                            ],
                          },
                        },
                      },
                    ],
                    tabD: [
                      {
                        type: 'theorem.code.terminal',
                        props: {
                          id: 'shell-main',
                          title: 'Terminal',
                          v: 1,
                          autoStart: true,
                          session: '',
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    }

    // Save to page JSON and reopen in a clean mount.
    const serialized = pageText(original)
    const reopened = parsePage('Pages/Custom Code Desk.page.json', serialized)
    expect(reopened).toEqual(original)

    const view = await renderPage(reopened.layout, runtime, harness.override)
    await flushAsync()

    // Exact saved composition renders all 4 composable panels + Conversation.
    expect(
      view.container.querySelector('[data-slot="thread"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="review"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="editor"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="files"]'),
    ).not.toBeNull()
    expect(
      view.container.querySelector('[data-code-module="terminal"]'),
    ).not.toBeNull()
    // Tab bar shows the actual open filename from Editor (`app.ts`) alongside Review, Files, Terminal!
    const tabTexts = Array.from(
      view.container.querySelectorAll('[role="tab"]'),
    ).map((el) => el.textContent.trim())
    expect(tabTexts).toEqual(['Review', 'app.ts', 'Files', 'Terminal'])
  })
})

const editorInput = (root: HTMLElement) =>
  root.querySelector<HTMLTextAreaElement>(
    '[data-code-module="editor"] textarea',
  )
const filesInput = (root: HTMLElement) =>
  root.querySelector<HTMLTextAreaElement>(
    '[data-code-module="files"] textarea',
  )

describe('IDE-068 / SPEC 15.8: an explicit open moves focus to the opened editor', () => {
  test('Opening a file from Files in the tabbed Code page focuses the Editor input, not the document body', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()
    const view = await renderPage(
      CODE_TEMPLATE.layout,
      runtime,
      harness.override,
    )
    await flushAsync()

    const filesTab = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
    ).find((tab) => tab.textContent.trim() === 'Files')
    expect(filesTab).toBeDefined()
    await act(async () => {
      filesTab!.click()
    })
    await flushAsync()
    filesInput(view.container)!.focus()
    expect(document.activeElement).toBe(filesInput(view.container))

    await act(async () => {
      harness.mountedByKey.get('files')!.selectFile('src/app.ts')
    })
    await flushAsync()

    // The Files tab hid; the Editor shows the file and owns the keyboard.
    const editor = view.container.querySelector<HTMLElement>(
      '[data-code-module="editor"]',
    )
    expect(editor?.dataset.editorPath).toBe('src/app.ts')
    expect(editor?.closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(
      false,
    )
    expect(document.activeElement).toBe(editorInput(view.container))
    expect(document.activeElement).not.toBe(document.body)
  })

  test('A preview reveal (agent follow) opens the file without taking focus from Files', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    const harness = createLivePanelHarness()
    const layout: LayoutData = {
      root: { props: { fill: true, frames: 'flush' } },
      content: [
        {
          type: 'theorem.split',
          props: {
            id: 'focus-split',
            direction: 'row',
            ratio: 30,
            height: 560,
            first: [
              {
                type: 'theorem.code.files',
                props: { id: 'files-1', title: 'Files', v: 1 },
              },
            ],
            second: [
              {
                type: 'theorem.code.editor',
                props: { id: 'ed-1', title: 'Editor', v: 1, path: '' },
              },
            ],
          },
        },
      ],
    }
    const view = await renderPage(layout, runtime, harness.override)
    await flushAsync()
    filesInput(view.container)!.focus()

    await act(async () => {
      await useFollow.getState().requestReveal({
        kind: 'file',
        workspaceId: 'project-test',
        projectId: 'project:test',
        path: 'src/shared.ts',
        preview: true,
      })
    })
    await flushAsync()

    expect(
      view.container.querySelector<HTMLElement>('[data-code-module="editor"]')
        ?.dataset.editorPath,
    ).toBe('src/shared.ts')
    expect(document.activeElement).toBe(filesInput(view.container))

    // The same open made explicitly from Files moves focus to the Editor.
    await act(async () => {
      harness.mountedByKey.get('files-1')!.selectFile('src/app.ts')
    })
    await flushAsync()
    expect(document.activeElement).toBe(editorInput(view.container))
  })
})

/**
 * As `renderPage`, with the runtime the page reads held in state, so a test can hand it over after the
 * first render (the way a remounted module waits for its lease) or swap it for another workspace's.
 */
async function renderPageSwitchingRuntime(
  layout: LayoutData,
  initial: WorkspaceRuntime | undefined,
  panelOverride: PanelMountOverride,
) {
  let setRuntime: (runtime: WorkspaceRuntime | undefined) => void = () => {}
  function Runtime({ children }: { children: ReactNode }) {
    const [runtime, set] = useState(initial)
    setRuntime = set
    return (
      <WorkspaceRuntimeContext.Provider value={runtime}>
        {children}
      </WorkspaceRuntimeContext.Provider>
    )
  }
  const prepared = prepareLayout(
    layout,
    (type) => moduleById(type),
    (type) => LAYOUT_TYPES.has(type),
  )
  const view = await render(
    <Runtime>
      <PanelMountOverrideContext.Provider value={panelOverride}>
        <PageRuntimeProvider>
          <PageScopeProvider layout={layout}>
            <Render
              config={config}
              data={prepared}
              metadata={{ arranging: false, page: 'Pages/Test.page.json' }}
            />
          </PageScopeProvider>
        </PageRuntimeProvider>
      </PanelMountOverrideContext.Provider>
    </Runtime>,
  )
  return {
    view,
    use: async (runtime: WorkspaceRuntime | undefined) => {
      await act(async () => setRuntime(runtime))
      await flushAsync()
    },
  }
}

const FILES_BESIDE_EDITOR: LayoutData = {
  root: { props: { fill: true, frames: 'flush' } },
  content: [
    {
      type: 'theorem.split',
      props: {
        id: 'scope-split',
        direction: 'row',
        ratio: 30,
        height: 560,
        first: [
          {
            type: 'theorem.code.files',
            props: { id: 'files-1', title: 'Files', v: 1 },
          },
        ],
        second: [
          {
            type: 'theorem.code.editor',
            props: { id: 'ed-1', title: 'Editor', v: 1, path: '' },
          },
        ],
      },
    },
  ],
}

describe('TR-I04-03: an Editor view belongs to the runtime of its account and workspace', () => {
  test('an Editor mounted before its runtime arrives (a reopened tab waiting for its lease) shows the file the runtime kept for it', async () => {
    const { runtime } = await createInMemoryWorkspaceRuntime(
      'project:test',
      'project-test',
    )
    runtime.setPanelContinuity('ed-1', { filePath: 'src/app.ts' })
    const harness = createLivePanelHarness()
    const page = await renderPageSwitchingRuntime(
      FILES_BESIDE_EDITOR,
      undefined,
      harness.override,
    )
    await flushAsync()
    await page.use(runtime)
    const editor = page.view.container.querySelector<HTMLElement>(
      '[data-code-module="editor"]',
    )
    expect(editor?.dataset.workspaceRuntime).toBe(runtime.key)
    expect(editor?.dataset.editorPath).toBe('src/app.ts')
  })

  test("another workspace's runtime gets an Editor with none of the first one's file, draft mark or tab state", async () => {
    const a = (await createInMemoryWorkspaceRuntime('project:a', 'project-a'))
      .runtime
    const b = (await createInMemoryWorkspaceRuntime('project:b', 'project-b'))
      .runtime
    expect(b.key).not.toBe(a.key)
    const harness = createLivePanelHarness()
    const page = await renderPageSwitchingRuntime(
      FILES_BESIDE_EDITOR,
      a,
      harness.override,
    )
    await flushAsync()
    await act(async () => {
      harness.mountedByKey.get('files-1')!.selectFile('src/app.ts')
    })
    await flushAsync()
    await act(async () => {
      await harness.mountedByKey.get('ed-1')!.applyEdit('draft ', 0, 0)
    })
    await flushAsync()
    const editorIn = () =>
      page.view.container.querySelector<HTMLElement>(
        '[data-code-module="editor"]',
      )
    expect(editorIn()?.dataset.editorPath).toBe('src/app.ts')
    expect(editorIn()?.dataset.editorModified).toBe('true')

    await page.use(b)
    expect(editorIn()?.dataset.workspaceRuntime).toBe(b.key)
    expect(editorIn()?.dataset.editorPath).toBe('')
    expect(editorIn()?.dataset.editorModified).toBe('false')
    expect(
      page.view.container.querySelector('[aria-label="Unsaved changes"]'),
    ).toBeNull()

    // Back on the first workspace, its Editor takes up the file it kept.
    await page.use(a)
    expect(editorIn()?.dataset.workspaceRuntime).toBe(a.key)
    expect(editorIn()?.dataset.editorPath).toBe('src/app.ts')
  })

  test("Review's run target belongs to the runtime that chose it: another workspace's Review does not show it, and the first gets it back", async () => {
    const a = (await createInMemoryWorkspaceRuntime('project:a', 'project-a'))
      .runtime
    const b = (await createInMemoryWorkspaceRuntime('project:b', 'project-b'))
      .runtime
    const page = await renderPageSwitchingRuntime(
      REVIEW_ALONE,
      a,
      createLivePanelHarness().override,
    )
    await flushAsync()
    const reviewIn = () =>
      page.view.container.querySelector<HTMLElement>(
        '[data-slot="code-review-panel"]',
      )
    expect(reviewIn()?.dataset.reviewSource).toBe('working')

    // A delegated run's changes are revealed in workspace a's Review.
    await act(async () => {
      await useFollow.getState().requestReveal({
        kind: 'delegation-changes',
        workspaceId: a.workspaceId,
        projectId: a.projectId,
        runId: 'run-a-1',
        delegationId: 'del-a-1',
      })
    })
    await flushAsync()
    expect(reviewIn()?.dataset.reviewSource).toBe('run')
    expect(reviewIn()?.dataset.reviewRun).toBe('run-a-1')

    // Workspace b's Review has chosen nothing.
    await page.use(b)
    expect(reviewIn()?.dataset.reviewSource).toBe('working')
    expect(reviewIn()?.dataset.reviewRun ?? '').toBe('')

    // Back on a, the run a's Review was showing.
    await page.use(a)
    expect(reviewIn()?.dataset.reviewSource).toBe('run')
    expect(reviewIn()?.dataset.reviewRun).toBe('run-a-1')
  })
})

const REVIEW_ALONE: LayoutData = {
  root: { props: { fill: true, frames: 'flush' } },
  content: [
    {
      type: 'theorem.code.review',
      props: { id: 'rev-1', title: 'Review', v: 1 },
    },
  ],
}
