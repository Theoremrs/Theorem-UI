// SOURCING: mounted checks of the host contract for a customized Review: the
// real CodeReviewPanel drawn in the host's groups, its own actions still its
// own, preview unable to act, and nothing crossing accounts or instances.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { CodeReviewPanel } from '@/components/code/code-review-panel'
import {
  buildReviewFeedbackItem,
  useReviewFeedback,
} from '@/components/code/review-comments'
import {
  PageRuntimeProvider,
  InstanceProvider,
  useModuleAction,
  usePageRuntime,
} from '@/components/pages/page-runtime'
import {
  buildArtifactBundle,
  evaluateBundleOperations,
} from '@/lib/customize/authoring'
import type { CustomizeClient } from '@/lib/customize/client'
import { setCustomizeClientOverride } from '@/lib/customize/client'
import {
  BROWSER_TARGET_PROFILE,
  GENESIS_CURSOR,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
  REVIEW_SHIPPED_ARTIFACT_DIGEST,
  reviewInstanceId,
  validateBundleAgainstRole,
} from '@/lib/customize/contracts'
import type { CustomizeArtifactBundle } from '@/lib/customize/contracts'
import { useCustomizeStore } from '@/lib/customize/store'
import { builtin } from '@/lib/modules/registry'
import type { ModuleViewProps } from '@/lib/modules/registry'
import type { Scm } from '@/lib/workbench/scm/scm'
import { WorkspaceRuntimeContext } from '@/lib/workbench/workspace-runtime'
import type { WorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import { CustomizeDrawer } from './customize-drawer'
import { RoleModuleHost } from './role-module-host'

beforeEach(() => {
  window.localStorage.clear()
  useCustomizeStore.getState().reset()
  useReviewFeedback.getState().hydrateForAccount('default')
})

afterEach(() => {
  cleanup()
  setCustomizeClientOverride(undefined)
})

const patch = (path: string) =>
  [
    `diff --git a/${path} b/${path}`,
    'index 1111111..2222222 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    '@@ -1,2 +1,2 @@',
    ' keep',
    `-old ${path}`,
    `+new ${path}`,
    '',
  ].join('\n')

function fakeScm(initial: string[]) {
  const state = { paths: initial, staged: [] as string[] }
  const accepted = <T,>(value: T) =>
    Promise.resolve({ outcome: 'accepted' as const, value })
  const scm = {
    status: () =>
      accepted({
        branch: 'main',
        head: 'abc123',
        headOid: 'abc123',
        staged: [],
        unstaged: state.paths.map((path) => ({ path })),
        untracked: [],
        conflicted: [],
      }),
    diff: () => accepted({ text: state.paths.map(patch).join('') }),
    branches: () => accepted([]),
    stage: ({ paths }: { paths: string[] }) => {
      state.staged.push(...paths)
      return accepted({ paths })
    },
  } as unknown as Scm
  return { scm, state }
}

/** A customize service resolving Review to `bundle`, or to the original. */
function fakeService(
  bundle: CustomizeArtifactBundle | null,
  extra: {
    epoch?: number
    attemptId?: string | null
    observed?: Array<{ epoch: number; attemptId: string }>
  } = {},
) {
  const shipped = {
    moduleId: REVIEW_ROLE_ID,
    version: REVIEW_ROLE_VERSION,
    artifactDigest: REVIEW_SHIPPED_ARTIFACT_DIGEST,
  }
  return {
    ensureInstance: async () => ({ root: GENESIS_CURSOR }),
    targetDescribe: async () => ({
      operation: 'customize.target.describe' as const,
      root: GENESIS_CURSOR,
      contract: {
        roleId: REVIEW_ROLE_ID,
        version: REVIEW_ROLE_VERSION,
        fallback: shipped,
      },
      resolution: {
        role: REVIEW_ROLE_ID,
        instance: 'review',
        effective: bundle
          ? { ...shipped, artifactDigest: bundle.artifactDigest }
          : shipped,
        effectiveRevision: bundle
          ? { variant: bundle.moduleId, revision: 'rev-1' }
          : null,
        target: BROWSER_TARGET_PROFILE,
        winningRule: { kind: 'shipped_default' },
        effectiveScope: null,
        fallbacks: [],
      },
      hostFence: {
        runtime: 'browser',
        epoch: extra.epoch ?? 0,
        latestAttemptId: extra.attemptId ?? null,
      },
      currentAttemptId: extra.attemptId ?? null,
    }),
    getBundle: async () => bundle,
    getSettings: async () => ({ values: {}, root: GENESIS_CURSOR }),
    reconcileActivations: async () => ({
      reconciled: [],
      root: GENESIS_CURSOR,
    }),
    observeActivation: async (input: { epoch: number; attemptId: string }) => {
      extra.observed?.push({ epoch: input.epoch, attemptId: input.attemptId })
      return { lastWorkingPromoted: true, root: GENESIS_CURSOR }
    },
  } as unknown as CustomizeClient
}

const definition = builtin({
  id: REVIEW_ROLE_ID,
  label: 'Review',
  Component: () => null,
})
const moduleView: ModuleViewProps = {
  instanceId: 'review',
  path: 'review',
  settings: {},
  inputs: {},
  output: () => {},
  emit: () => {},
  arranging: false,
}

const probe: {
  refreshed: number
  attached: string[]
  excerpts: (string | undefined)[]
  refresh?: () => void
} = { refreshed: 0, attached: [], excerpts: [] }

/** The stock module as the page mounts it: the one panel and its own actions. */
function Stock({ scm }: { scm: Scm }) {
  const [signal, setSignal] = useState(0)
  const runtime = usePageRuntime()
  useModuleAction('refresh', () => {
    probe.refreshed += 1
    setSignal((n) => n + 1)
  })
  probe.refresh = () => runtime.act('review', 'refresh', {})
  return (
    <CodeReviewPanel
      workspaceId="ws"
      draftKey="thread:t1"
      scm={scm}
      delegations={undefined}
      refreshSignal={signal}
      onEditFile={() => {}}
      onAttachToDraft={(_, reference) => {
        probe.attached.push(reference.label ?? '')
        probe.excerpts.push(reference.excerpt)
      }}
    />
  )
}

async function mount(
  service: CustomizeClient,
  scm: Scm,
  runtime?: WorkspaceRuntime,
) {
  probe.refreshed = 0
  probe.attached = []
  probe.excerpts = []
  setCustomizeClientOverride(service)
  return render(
    <WorkspaceRuntimeContext.Provider value={runtime}>
      <PageRuntimeProvider>
        <InstanceProvider path="review">
          <RoleModuleHost
            definition={definition}
            view={moduleView}
            renderStock={() => <Stock scm={scm} />}
          />
        </InstanceProvider>
      </PageRuntimeProvider>
    </WorkspaceRuntimeContext.Provider>,
  )
}

const drawnBundle = (source: string, moduleId = 'review.grouped') =>
  buildArtifactBundle({
    moduleId,
    exportFunction: 'groupChanges',
    files: { 'index.js': source },
    declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
  })

// Written here, after the host: groups by the folder each file is in.
const BY_FOLDER = `
export function groupChanges(p: { files: { path: string }[] }, s: unknown) {
  const byFolder: Record<string, string[]> = {}
  for (const file of p.files) {
    const folder = file.path.includes('/') ? file.path.split('/')[0] : 'root'
    ;(byFolder[folder] ??= []).push(file.path)
  }
  return { groups: Object.entries(byFolder).map(([label, files]) => ({ label, files })) }
}`

const groups = (container: Element) =>
  [...container.querySelectorAll('[data-review-group]')].map((node) =>
    node.getAttribute('data-review-group'),
  )
const rows = (container: Element) =>
  [...container.querySelectorAll('[data-diff-file]')].map((node) =>
    node.getAttribute('data-diff-file'),
  )
const click = (node: Element | null | undefined) =>
  act(async () => {
    ;(node as HTMLElement).click()
  })

describe('host-drawn grouping', () => {
  test('regroups the real Review, which still stages and refreshes', async () => {
    const { scm, state } = fakeScm(['src/a.ts', 'README.md', 'docs/b.md'])
    const view = await mount(fakeService(await drawnBundle(BY_FOLDER)), scm)
    await waitFor(() => groups(view.container).length === 3)
    expect(groups(view.container)).toEqual(['src', 'root', 'docs'])
    expect(rows(view.container)).toEqual(['src/a.ts', 'README.md', 'docs/b.md'])
    expect(view.container.querySelector('iframe')).toBeNull()

    await click(view.container.querySelector('button[title="Stage docs/b.md"]'))
    await waitFor(() => state.staged.length === 1)
    expect(state.staged).toEqual(['docs/b.md'])

    state.paths = ['lib/new.ts']
    await click(
      view.container.querySelector('button[aria-label="Refresh diff"]'),
    )
    await waitFor(() => groups(view.container)[0] === 'lib')

    // The page's own `refresh` action still reaches the module on screen.
    state.paths = ['pkg/c.ts']
    await act(async () => probe.refresh?.())
    expect(probe.refreshed).toBe(1)
    await waitFor(() => groups(view.container)[0] === 'pkg')
  })

  test('quotes one changed block into the draft without selecting text', async () => {
    const { scm } = fakeScm(['src/a.ts', 'docs/b.md'])
    const view = await mount(fakeService(await drawnBundle(BY_FOLDER)), scm)
    await waitFor(() => groups(view.container).length === 2)
    const quote = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Quote change at docs/b.md line 2"]',
    )
    // A real button in the tab order, so the keyboard reaches it.
    expect(quote?.tabIndex).toBe(0)
    await click(quote)
    expect(probe.attached).toHaveLength(1)
    expect(probe.attached[0]).toContain('b.md')
    expect(probe.excerpts[0]).toContain('new docs/b.md')
    expect(probe.excerpts[0]).not.toContain('keep')
  })

  test('tells the function which workspace it reads, never which account', async () => {
    const { scm } = fakeScm(['a.ts'])
    const bundle = await drawnBundle(
      `export function groupChanges(p) { return { groups: [{ label: JSON.stringify({ ...p, files: [] }), files: ['a.ts'] }] } }`,
    )
    const view = await mount(fakeService(bundle), scm, {
      key: 'tenant:ada\0project-a',
      account: 'tenant:ada',
      projectId: 'project-a',
      workspaceId: 'workspace-a',
      scm,
    } as unknown as WorkspaceRuntime)
    await waitFor(() => groups(view.container).length === 1)
    const seen = groups(view.container)[0] ?? ''
    expect(JSON.parse(seen)).toMatchObject({
      projectId: 'project-a',
      worktreeId: 'workspace-a',
    })
    expect(seen).not.toContain('ada')
  })

  test('shows files the groups leave out under "Not grouped"', async () => {
    const { scm } = fakeScm(['a.ts', 'b.ts'])
    const bundle = await drawnBundle(
      `export function groupChanges() { return { groups: [{ label: 'Mine', files: [{ path: 'a.ts' }] }] } }`,
    )
    const view = await mount(fakeService(bundle), scm)
    await waitFor(() => groups(view.container).length === 2)
    expect(groups(view.container)).toEqual(['Mine', 'Not grouped'])
    expect(rows(view.container)).toEqual(['a.ts', 'b.ts'])
  })

  for (const [name, source, reason] of [
    [
      'an unknown path',
      `return { groups: [{ label: 'X', files: ['nope'] }] }`,
      'not in this review',
    ],
    ['a Promise', `return Promise.resolve({ groups: [] })`, 'Promise'],
    ['no groups array', `return []`, '{ groups: [...] }'],
    ['a throw', `throw new Error('boom-7')`, 'boom-7'],
  ] as const) {
    test(`keeps the original Review and says why for ${name}`, async () => {
      const { scm } = fakeScm(['a.ts'])
      const bundle = await drawnBundle(
        `export function groupChanges() { ${source} }`,
      )
      const view = await mount(fakeService(bundle), scm)
      await waitFor(() =>
        view.container.querySelector('[data-slot="review-grouping-error"]'),
      )
      expect(
        view.container.querySelector('[data-slot="review-grouping-error"]')
          ?.textContent,
      ).toContain(reason)
      expect(rows(view.container)).toEqual(['a.ts'])
      expect(groups(view.container)).toEqual([])
    })
  }

  test('evaluation runs the same grouping and reports only what ran', async () => {
    const good = await evaluateBundleOperations(await drawnBundle(BY_FOLDER))
    expect(good.ok).toBe(true)
    expect(Object.keys(good.requestChecks)).not.toContain(
      'runtime.model_disabled',
    )
    const bad = await evaluateBundleOperations(
      await drawnBundle(`export function groupChanges(p) { return p.files }`),
    )
    expect(bad.ok).toBe(false)
  })

  test('the digest covers the compiled output every host runs', async () => {
    const bundle = await drawnBundle(BY_FOLDER)
    const check = (candidate: CustomizeArtifactBundle) =>
      validateBundleAgainstRole(candidate, {
        expectedRoleId: REVIEW_ROLE_ID,
        expectedRoleVersion: REVIEW_ROLE_VERSION,
      })
    expect(bundle.compiled?.['index.js']).not.toContain(': string')
    expect((await check(bundle)).ok).toBe(true)
    expect((await check({ ...bundle, compiled: { 'index.js': '1' } })).ok).toBe(
      false,
    )
    expect(
      (await check({ ...bundle, settingsSchema: [], version: '9.9.9' })).ok,
    ).toBe(false)
  })
})

describe('preview cannot act', () => {
  test('the live Review stays mounted and cannot stage, discard or attach', async () => {
    const { scm, state } = fakeScm(['a.ts'])
    const view = await mount(fakeService(null), scm)
    await waitFor(() => rows(view.container).length === 1)
    const panel = view.container.querySelector(
      '[data-slot="code-review-panel"]',
    )
    const stage = () =>
      view.container.querySelector<HTMLButtonElement>(
        '[data-slot="compare-stock-pane"] button[title="Stage a.ts"]',
      )
    act(() => {
      useReviewFeedback.getState().add(
        buildReviewFeedbackItem({
          draftKey: 'thread:t1',
          source: { kind: 'working', workspaceId: 'ws' },
          filePath: 'a.ts',
          startLine: 1,
          endLine: 1,
          side: 'additions',
          text: 'note',
          excerpt: 'keep',
        }),
      )
    })
    const bundle = await drawnBundle(BY_FOLDER)
    const instance = view.container
      .querySelector('[data-slot="role-module-host"]')!
      .getAttribute('data-instance-id')
    await act(async () => {
      useCustomizeStore.getState().startComparePreview({
        sessionId: 's1',
        surfaceId: `compare-${instance}`,
        mode: 'live_read',
        draftId: 'd1',
        bundle,
        revision: { variantId: 'v', revisionId: 'r' } as never,
        journal: [],
      })
    })
    await waitFor(() => stage())
    // The same element, not a second mount of it.
    expect(
      view.container.querySelector(
        '[data-slot="compare-stock-pane"] [data-slot="code-review-panel"]',
      ),
    ).toBe(panel)
    expect(stage()?.disabled).toBe(true)
    expect(
      view.container.querySelector<HTMLButtonElement>(
        '[data-slot="compare-stock-pane"] button[aria-label="Discard changes in a.ts"]',
      )?.disabled,
    ).toBe(true)
    const attach = [...view.container.querySelectorAll('button')].filter((b) =>
      b.textContent?.includes('Attach all to draft'),
    )
    expect(attach.length).toBeGreaterThan(0)
    for (const button of attach) await click(button)
    await click(stage())
    expect(state.staged).toEqual([])
    expect(probe.attached).toEqual([])
    // The candidate draws its groups on the same source.
    await waitFor(() =>
      view.container.querySelector(
        '[data-slot="compare-candidate-pane"] [data-review-group="root"]',
      ),
    )

    // Cancel: the same panel acts again, and `refresh` still reaches it.
    await act(async () => useCustomizeStore.getState().stopComparePreview())
    await waitFor(
      () =>
        !view.container.querySelector<HTMLButtonElement>(
          'button[title="Stage a.ts"]',
        )?.disabled,
    )
    await act(async () => probe.refresh?.())
    expect(probe.refreshed).toBe(1)
    await click(view.container.querySelector('button[title="Stage a.ts"]'))
    expect(state.staged).toEqual(['a.ts'])
    await click(
      [...view.container.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Attach all to draft'),
      ),
    )
    expect(probe.attached).toHaveLength(1)
  })
})

describe('identity and accounts', () => {
  test('the instance is the project and workspace', async () => {
    const a = await reviewInstanceId('p1', 'w1')
    expect(a).toMatch(/^review\.[0-9a-f]{16}$/)
    expect(await reviewInstanceId('p1', 'w1')).toBe(a)
    expect(await reviewInstanceId('p2', 'w1')).not.toBe(a)
    expect(await reviewInstanceId('p1', 'w2')).not.toBe(a)
  })

  test('drafts, comments, settings and undo never cross accounts', async () => {
    const bundle = await drawnBundle(BY_FOLDER)
    const store = () => useCustomizeStore.getState()
    store().adoptAccount('alice')
    store().saveDraft({
      draft: { draftId: 'd-alice' } as never,
      bundle,
      revision: {} as never,
      updatedAt: 1,
    })
    store().setSettingsValues('settings:x', { otherLabel: 'alice' })
    store().recordReverseDelta('x', { scope: {} } as never)
    useReviewFeedback.getState().add(
      buildReviewFeedbackItem({
        draftKey: 'thread:t1',
        source: { kind: 'working', workspaceId: 'ws' },
        filePath: 'a.ts',
        startLine: 1,
        endLine: 1,
        side: 'additions',
        text: 'alice only',
        excerpt: 'keep',
      }),
    )

    store().adoptAccount('bob')
    expect(Object.keys(store().drafts)).toEqual([])
    expect(store().settingsByRef).toEqual({})
    expect(store().lastReverseDeltaByInstance).toEqual({})
    expect(useReviewFeedback.getState().forDraft('thread:t1')).toEqual([])

    store().adoptAccount('alice')
    expect(Object.keys(store().drafts)).toEqual(['d-alice'])
    expect(Object.keys(store().lastReverseDeltaByInstance)).toEqual(['x'])
    expect(useReviewFeedback.getState().forDraft('thread:t1')).toHaveLength(1)
  })
})

describe('epoch and attempt come from the service', () => {
  test('advances from the fence and reports the resolving attempt', async () => {
    const observed: Array<{ epoch: number; attemptId: string }> = []
    const { scm } = fakeScm(['a.ts'])
    const view = await mount(
      fakeService(await drawnBundle(BY_FOLDER), {
        epoch: 7,
        attemptId: 'attempt-from-service',
        observed,
      }),
      scm,
    )
    await waitFor(() => groups(view.container).length === 1)
    await waitFor(() => observed.length > 0)
    expect(observed[0]).toEqual({
      epoch: 8,
      attemptId: 'attempt-from-service',
    })
  })

  test('reports nothing without an attempt', async () => {
    const observed: Array<{ epoch: number; attemptId: string }> = []
    const { scm } = fakeScm(['a.ts'])
    const view = await mount(
      fakeService(await drawnBundle(BY_FOLDER), { epoch: 7, observed }),
      scm,
    )
    await waitFor(() => groups(view.container).length === 1)
    expect(observed).toEqual([])
  })

  test('says so when a report or the resolution fails', async () => {
    const { scm } = fakeScm(['a.ts'])
    const service = fakeService(null)
    service.targetDescribe = async () => {
      throw new Error('service-down-9')
    }
    const view = await mount(service, scm)
    await waitFor(() => view.container.textContent?.includes('service-down-9'))
    expect(rows(view.container)).toEqual(['a.ts'])
  })
})

const type = (node: HTMLTextAreaElement | HTMLInputElement, value: string) =>
  act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(node),
      'value',
    )?.set
    setter?.call(node, value)
    node.dispatchEvent(new Event('input', { bubbles: true }))
  })

describe('the drawer evaluates what is on screen', () => {
  test('an unsaved edit is what Evaluate runs, and stays in the editor', async () => {
    const stored: CustomizeArtifactBundle[] = []
    setCustomizeClientOverride({
      putBundle: async (bundle: CustomizeArtifactBundle) => {
        stored.push(bundle)
        return { root: GENESIS_CURSOR }
      },
      variantFork: async () => ({ root: GENESIS_CURSOR }),
      draftUpdate: async (input: { draft: unknown }) => ({
        draft: input.draft,
        root: GENESIS_CURSOR,
      }),
      evaluate: async () => ({
        report: { passed: ['fixture'], failed: [] },
        installable: true,
        root: GENESIS_CURSOR,
      }),
    } as unknown as CustomizeClient)
    useCustomizeStore.getState().openDrawer({
      instanceId: 'review.x',
      owner: 'alice',
    })
    const view = await render(<CustomizeDrawer open onClose={() => {}} />)
    const source = () =>
      view.container.querySelectorAll('textarea')[0] as HTMLTextAreaElement
    const button = (slot: string) =>
      view.container.querySelector(`[data-slot="${slot}"]`)

    await type(source(), BY_FOLDER)
    await click(button('drawer-save-draft'))
    await waitFor(() => stored.length === 1)
    // Host-drawn by default: no page of its own.
    expect(Object.keys(stored[0]!.files)).not.toContain('index.html')

    const edited = `${BY_FOLDER}\n// edited, not saved`
    await type(source(), edited)
    await click(button('drawer-evaluate'))
    await waitFor(() => button('customize-drawer-feedback')?.textContent)
    await waitFor(() =>
      button('customize-drawer-feedback')?.textContent?.includes('Evaluation'),
    )
    expect(stored.at(-1)?.files['index.js']).toBe(edited)
    expect(source().value).toBe(edited)
  })

  test('Escape closes it and focus starts inside it', async () => {
    let closed = 0
    useCustomizeStore.getState().openDrawer({ instanceId: 'review.x' })
    const view = await render(
      <CustomizeDrawer open onClose={() => (closed += 1)} />,
    )
    const drawer = view.container.querySelector(
      '[data-slot="customize-drawer"]',
    )!
    expect(drawer.contains(document.activeElement)).toBe(true)
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(closed).toBe(1)
  })
})
