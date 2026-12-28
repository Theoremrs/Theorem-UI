// Mounted: the "Reusable block" module on real vault pages and the offer after
// an extraction, against fake-server.ts. Each run goes through a real worker.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from '@tanstack/react-router'
import { act, useState } from 'react'
import {
  cleanup,
  fakeWorkspace,
  render,
  waitFor,
} from '../../../test/workspace'
import { CustomizeDrawer } from '@/components/customize/customize-drawer'
import { CustomizeHostBar } from '@/components/customize/customize-host-bar'
import { BlockExtractedOffer } from '@/components/blocks/reuse-placements-offer'
import '@/components/pages/builtins'
import { VaultPage } from '@/components/pages/page-view'
import { useReleaseRemovedBlocks } from '@/components/pages/reusable-block-release'
import { setBlockReuseClientOverride } from '@/lib/blocks/reuse/client'
import { fakeReuseServer } from '@/lib/blocks/reuse/fake-server'
import { ensurePlacement } from '@/lib/blocks/reuse/placements'
import {
  GROUPER,
  bundleOf,
  engineCounter,
} from '@/lib/blocks/reuse/reuse-test-bundle'
import { useBlockReuseStore } from '@/lib/blocks/reuse/store'
import { buildArtifactBundle } from '@/lib/customize/authoring'
import {
  GENESIS_CURSOR,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
} from '@/lib/customize/contracts'
import { useCustomizeStore } from '@/lib/customize/store'
import { pageText } from '@/lib/modules/contract'
import type { LayoutData } from '@/lib/modules/contract'
import { usePageDrafts } from '@/lib/modules/drafts'
import { newPage } from '@/lib/modules/layout'
import * as modules from '@/lib/modules/store'
import { bootstrap } from '@/lib/theorem/client'

let server: ReturnType<typeof fakeReuseServer>
let vault: { mockRestore: () => void } | undefined

beforeEach(() => {
  server = fakeReuseServer()
  server.install()
  useBlockReuseStore.getState().reset()
  useCustomizeStore.getState().reset()
  usePageDrafts.setState({ drafts: {} })
})

afterEach(() => {
  cleanup()
  useCustomizeStore.getState().reset()
  vault?.mockRestore()
  setBlockReuseClientOverride()
})

const PAGE = 'Pages/desk.page.json'

const block = (id: string, blockInstance: string) => ({
  type: 'theorem.block.reusable',
  props: { id, blockInstance },
})

const layoutOf = (content: LayoutData['content']): LayoutData => ({
  root: { props: {} },
  content,
})

async function deskPage(content: LayoutData['content']) {
  const { client } = fakeWorkspace({
    [PAGE]: pageText({ ...newPage('Desk'), layout: layoutOf(content) }),
  })
  vault = spyOn(modules, 'useVaultClient').mockReturnValue({
    client,
    isPending: false,
    missing: '',
  })
  const entry = (await client.tree()).find((one) => one.path === PAGE)!
  return () => render(<VaultPage client={client} entryId={entry.id} />)
}

async function seeded(source?: string) {
  await useBlockReuseStore.getState().extractCustomizeBundle({
    bundle: await bundleOf('user.g', source),
  })
  for (const instanceId of ['i1', 'j1'])
    await server.client.createInstance({
      instanceId,
      definitionId: 'block.user.g',
    })
}

const views = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLElement>('[data-slot="block-placement"]'),
]
const output = (view: HTMLElement) =>
  view.querySelector('[data-slot="placement-output"]')!.textContent
/** Until the expectations in `check` hold. */
const settle = (check: () => void) =>
  waitFor(
    () => {
      check()
      return true
    },
    { timeout: 8000 },
  )

async function type(element: HTMLElement, value: string) {
  await act(async () => {
    const prototype = Object.getPrototypeOf(element) as object
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(
      element,
      value,
    )
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function press(element: Element) {
  await act(async () => {
    ;(element as HTMLElement).click()
  })
}

const refresh = (view: HTMLElement) =>
  press(view.querySelector('[data-operation-name="refresh"]')!)

describe('a block placed on a page', () => {
  test('two places of one copy agree, a separate copy does not move, and a reload keeps both without duplicate placements', async () => {
    await seeded()
    const open = await deskPage([
      block('one', 'i1'),
      block('two', 'i1'),
      block('three', 'j1'),
    ])
    const first = await open()
    await settle(() => {
      expect(views(first.container)).toHaveLength(3)
      expect(server.placements.size).toBe(3)
      expect(views(first.container).every((v) => v.dataset.placementId)).toBe(
        true,
      )
    })
    const [a, b, c] = views(first.container)

    const label = a!.querySelector<HTMLInputElement>(
      '[data-setting-name="otherLabel"]',
    )!
    await type(label, 'Top')
    await act(async () => {
      label.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
    await settle(() =>
      expect(
        b!.querySelector<HTMLInputElement>('[data-setting-name="otherLabel"]')!
          .value,
      ).toBe('Top'),
    )
    await type(
      a!.querySelector('textarea')!,
      '{"files":["README.md","src/x.rs"]}',
    )
    await refresh(a!)
    await settle(() => expect(output(b!)).toContain('"Top":["README.md"]'))
    expect(output(a!)).toBe(output(b!))
    expect(output(c!)).toBe('No result yet')
    expect(server.receipts.size).toBe(1)

    cleanup()
    const again = await open()
    await settle(() => {
      const [x, y, z] = views(again.container)
      expect(output(x!)).toContain('"Top":["README.md"]')
      expect(output(y!)).toBe(output(x!))
      expect(output(z!)).toBe('No result yet')
    })
    expect(server.placements.size).toBe(3)
  }, 30_000)

  test('a function the engine runs answers in every place of its copy', async () => {
    await server.client.commit(engineCounter)
    await server.client.createInstance({
      instanceId: 'c1',
      definitionId: 'fn.count',
    })
    const page = await (
      await deskPage([block('one', 'c1'), block('two', 'c1')])
    )()
    await settle(() =>
      expect(
        page.container.querySelectorAll('[data-operation-name="count"]'),
      ).toHaveLength(2),
    )
    const [a, b] = views(page.container)
    await type(a!.querySelector('textarea')!, 'hello')
    await press(a!.querySelector('[data-operation-name="count"]')!)
    await settle(() => expect(output(b!)).toBe('{"note":"hello","runs":1}'))
    expect(output(a!)).toBe(output(b!))
    expect(server.requests.some((r) => r.includes('/invocations'))).toBe(false)
  }, 30_000)

  test('an async failure is shown and nothing is recorded', async () => {
    await seeded(
      'export async function groupChanges(input) { if (input && input.fail) throw new Error("no such file"); return 1 }',
    )
    const open = await deskPage([block('one', 'i1')])
    const page = await open()
    await settle(() => expect(views(page.container)).toHaveLength(1))
    const [view] = views(page.container)
    await type(view!.querySelector('textarea')!, '{"fail":true}')
    await refresh(view!)
    await settle(() =>
      expect(view!.querySelector('[role="alert"]')?.textContent).toContain(
        'no such file',
      ),
    )
    expect(server.receipts.size).toBe(0)
  }, 30_000)

  test('a refused recording says why and reloads the copy', async () => {
    await seeded()
    const open = await deskPage([block('one', 'i1')])
    const page = await open()
    await settle(() => expect(views(page.container)).toHaveLength(1))
    const [view] = views(page.container)
    server.state.beforeRecord = () => {
      server.state.beforeRecord = undefined
      const held = server.instances.get('i1')!
      server.instances.set('i1', {
        ...held,
        activationEpoch: held.activationEpoch + 1,
      })
    }
    const reads = () =>
      server.requests.filter((r) => r.includes('instanceId=i1')).length
    const before = reads()
    await refresh(view!)
    await settle(() =>
      expect(view!.querySelector('[role="alert"]')?.textContent).toContain(
        'restarted',
      ),
    )
    expect(reads()).toBeGreaterThan(before)
    expect(output(view!)).toBe('No result yet')
  }, 30_000)

  test('leaving the page stops a run, and its placement stays', async () => {
    // Slow, then done: left alone it records; only the abort stops that.
    await seeded(
      'export function groupChanges(input) { if (input && input.slow) { var end = Date.now() + 1500; while (Date.now() < end) {} } return 1 }',
    )
    const open = await deskPage([block('one', 'i1')])
    const page = await open()
    await settle(() => expect(server.placements.size).toBe(1))
    const [view] = views(page.container)
    await type(view!.querySelector('textarea')!, '{"slow":true}')
    await refresh(view!)
    await settle(() => expect(server.receipts.size).toBe(1))
    await refresh(view!)
    await settle(() => expect(view!.textContent).toContain('Running'))
    cleanup()
    await new Promise((resolve) => setTimeout(resolve, 3500))
    expect(server.receipts.size).toBe(1)
    expect(server.placements.size).toBe(1)
  }, 30_000)

  test('an empty module offers your blocks, and a new copy is placed', async () => {
    await seeded()
    const open = await deskPage([block('one', '')])
    const page = await open()
    await settle(() =>
      expect(
        page.container.querySelector('[data-new-from="block.user.g"]'),
      ).not.toBeNull(),
    )
    await press(page.container.querySelector('[data-new-from="block.user.g"]')!)
    await settle(() => expect(views(page.container)).toHaveLength(1))
    await settle(() => expect(server.placements.size).toBe(1))
    expect(server.instances.size).toBe(3)
  }, 30_000)

  test('choosing a different block frees the place once the page is saved', async () => {
    await seeded()
    const open = await deskPage([block('one', 'i1')])
    const page = await open()
    await settle(() => expect(server.placements.size).toBe(1))
    const choose = [...page.container.querySelectorAll('button')].find(
      (button) => button.textContent.includes('Choose a different block'),
    )!
    await press(choose)
    await settle(() =>
      expect(
        page.container.querySelector('[data-use-instance="j1"]'),
      ).not.toBeNull(),
    )
    // Not saved yet: discarding the change must find the place as it was.
    expect(server.placements.size).toBe(1)
    await press(
      [...page.container.querySelectorAll('button')].find(
        (button) => button.textContent.trim() === 'Save',
      )!,
    )
    await settle(() => expect(server.placements.size).toBe(0))
    await press(page.container.querySelector('[data-use-instance="j1"]')!)
    await settle(() =>
      expect([...server.placements.values()].map((p) => p.instanceId)).toEqual([
        'j1',
      ]),
    )
  }, 30_000)

  test("the next person signed in on this page never sees the last one's block", async () => {
    await seeded()
    const { happyDOM } = window as unknown as {
      happyDOM: { setURL: (url: string) => void }
    }
    happyDOM.setURL('https://blocks.test/')
    const original = window.fetch
    const signIn = async (principalId: string) => {
      window.fetch = Object.assign(
        async () =>
          Response.json({
            schema: 'theorem.chat.bootstrap.v1',
            tenantId: 't',
            principalId,
            csrfToken: 'synthetic',
            projects: { items: [] },
          }),
        { preconnect: original.preconnect },
      )
      try {
        await act(async () => void (await bootstrap(true)))
      } finally {
        window.fetch = original
      }
    }
    await signIn('a')
    const open = await deskPage([block('one', 'i1')])
    const page = await open()
    await settle(() => expect(views(page.container)).toHaveLength(1))
    useBlockReuseStore.setState({
      lastExtracted: { definitionId: 'block.user.g' } as never,
    })
    server.instances.delete('i1') // the server has no such block for person b
    await signIn('b')
    expect(views(page.container)).toHaveLength(0)
    await settle(() =>
      expect(page.container.querySelector('[role="alert"]')).not.toBeNull(),
    )
    expect(useBlockReuseStore.getState().lastExtracted).toBeNull()
  }, 30_000)
})

test('saving a page without a module removes that placement only', async () => {
  await seeded()
  for (const module of ['one', 'two'])
    await ensurePlacement(server.client, 'i1', PAGE, module)
  // The layout changes by state, so the watcher stays mounted across the save.
  let save = (_layout: LayoutData) => {}
  function Saved() {
    const [layout, setLayout] = useState(() =>
      layoutOf([block('one', 'i1'), block('two', 'i1')]),
    )
    save = setLayout
    useReleaseRemovedBlocks(PAGE, layout)
    return null
  }
  await render(<Saved />)
  expect(server.placements.size).toBe(2)
  await act(async () => save(layoutOf([block('two', 'i1')])))
  await settle(() => expect(server.placements.size).toBe(1))
  expect(server.instances.has('i1')).toBe(true)
})

test('after Extract, "Place on a page" leads to the block on a new page', async () => {
  const { client } = fakeWorkspace({})
  vault = spyOn(modules, 'useVaultClient').mockReturnValue({
    client,
    isPending: false,
    missing: '',
  })
  await useBlockReuseStore.getState().extractCustomizeBundle({
    bundle: await bundleOf('user.review-grouper'),
  })

  const root = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <BlockExtractedOffer />
      </>
    ),
  })
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => null,
  })
  const pageRoute = createRoute({
    getParentRoute: () => root,
    path: '/pages/$pageId',
    component: function Opened() {
      return (
        <VaultPage
          client={client}
          entryId={String(useParams({ strict: false }).pageId)}
        />
      )
    },
  })
  const router = createRouter({
    routeTree: root.addChildren([home, pageRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const app = await render(<RouterProvider router={router as never} />)

  await settle(() =>
    expect(
      app.container.querySelector('[data-slot="place-on-page"]'),
    ).not.toBeNull(),
  )
  await press(app.container.querySelector('[data-slot="place-on-page"]')!)
  await settle(() => expect(views(app.container)).toHaveLength(1))
  await settle(() => expect(server.placements.size).toBe(1))
  await refresh(views(app.container)[0]!)
  await settle(() => expect(output(views(app.container)[0]!)).toBe('{}'))
  expect(app.container.querySelector('[data-slot="block-offer"]')).toBeNull()
}, 30_000)

describe('UI Extraction Action in CustomizeHostBar & CustomizeDrawer', () => {
  test('CustomizeHostBar exposes Extract as block button when customized and CustomizeDrawer extracts active draft into BlockReuseStore', async () => {
    let extractedClicked = false
    const barView = await render(
      <CustomizeHostBar
        roleId={REVIEW_ROLE_ID}
        instanceId="review"
        activeModuleId="user.custom-review"
        isCustomized
        sessionRecoveryActive={false}
        hasUndoDelta={false}
        pendingSwap={false}
        onOpenCustomize={() => {}}
        onUseOriginal={() => {}}
        onInherit={() => {}}
        onUndo={() => {}}
        onRecoverSession={() => {}}
        onExtractAsBlock={() => {
          extractedClicked = true
        }}
      />,
    )
    const extractBarBtn = barView.container.querySelector<HTMLButtonElement>(
      '[data-slot="customize-extract-block-btn"]',
    )
    expect(extractBarBtn).not.toBeNull()
    await act(async () => {
      extractBarBtn?.click()
    })
    expect(extractedClicked).toBe(true)
    cleanup()

    // Now test CustomizeDrawer extraction directly into BlockReuseStore
    const bundle = await buildArtifactBundle({
      moduleId: 'user.drawer-extract-demo',
      version: '1.0.0',
      roleId: REVIEW_ROLE_ID,
      roleVersion: REVIEW_ROLE_VERSION,
      entryPoint: 'index.js',
      exportFunction: 'groupChanges',
      files: {
        'index.js': GROUPER,
        'index.html':
          '<!doctype html><html><body><div id="root"></div></body></html>',
      },
      settingsSchema: [
        {
          name: 'otherLabel',
          label: 'Root label',
          kind: 'text',
          default: 'Other',
        },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    useCustomizeStore.getState().openDrawer({
      roleId: REVIEW_ROLE_ID,
      instanceId: 'review',
      owner: 'alice',
    })
    useCustomizeStore.getState().saveDraft({
      draft: {
        draftId: 'draft-1',
        draftRevision: 1,
        owner: 'alice',
        role: REVIEW_ROLE_ID,
        targetInstance: 'review',
        baseline: {
          moduleId: REVIEW_ROLE_ID,
          version: REVIEW_ROLE_VERSION,
          artifactDigest: 'sha256:shipped',
        },
        variantId: 'user.drawer-extract-demo',
        request: 'Group by top-level dir',
        sourceBranch: null,
        scope: { kind: 'instance', owner: 'alice', instance: 'review' },
        stage: 'preview_ready',
        preview: 'live_read',
        inputRefs: [],
        candidate: 'rev-1',
        diagnostics: [],
      },
      bundle,
      revision: {
        revisionId: 'rev-1',
        variantId: 'user.drawer-extract-demo',
        schemaVersion: 'theorem.customize.v1',
        sourceRef: bundle.moduleId,
        sourceDigest: bundle.sourceDigest,
        buildProfile: {
          runtime: 'browser',
          renderer: 'web',
          entryPoint: 'index.js',
        },
        artifacts: [
          {
            renderer: 'web',
            runtime: 'browser',
            artifactDigest: bundle.artifactDigest,
          },
        ],
        roleVersion: REVIEW_ROLE_VERSION,
        settingsSchemaVersion: '1.0.0',
        sourceLicense: null,
        modes: ['configure'],
        operations: [...REVIEW_REQUIRED_OPERATIONS],
        fixtures: [],
        createdBy: { kind: 'human' },
        summary: 'Group by top-level dir',
      },
      updatedAt: Date.now(),
    })
    useCustomizeStore.getState().setRoot(GENESIS_CURSOR)

    const drawerView = await render(<CustomizeDrawer open onClose={() => {}} />)
    const extractDrawerBtn =
      drawerView.container.querySelector<HTMLButtonElement>(
        '[data-slot="drawer-extract-block"]',
      )
    expect(extractDrawerBtn).not.toBeNull()
    await act(async () => {
      extractDrawerBtn?.click()
    })
    await settle(() =>
      expect(useBlockReuseStore.getState().lastExtracted).not.toBeNull(),
    )
    expect(server.definitions.has('block.user.drawer-extract-demo')).toBe(true)
    expect(useBlockReuseStore.getState().lastExtracted?.definitionId).toBe(
      'block.user.drawer-extract-demo',
    )
  })
})
