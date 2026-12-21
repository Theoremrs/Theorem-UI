// SOURCING: Mounted React DOM tests (`happy-dom`) for Gate Reuse
// (`BS-012`, `BS-014`) and Customize extraction + reauth polish:
// - Mounts instance `I` twice (`P_I1`, `P_I2`) and independent instance `J` once (`P_J`).
// - Verifies single-owner invocation, live sync across `P_I1` & `P_I2`, full isolation of `J`.
// - Verifies shutdown + fresh catalog hydration/reopen + repeat invocation.
// - Verifies `movePlacement`, `removePlacement` subscription cleanup & slot survival.
// - Verifies `"Extract as block"` in `CustomizeHostBar` and `CustomizeDrawer`.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { cleanup, render, waitFor } from '../../../test/workspace'
import { CustomizeDrawer } from '@/components/customize/customize-drawer'
import { CustomizeHostBar } from '@/components/customize/customize-host-bar'
import {
  BlockReuseCatalog,
  createMemoryReuseStorage,
  useBlockReuseStore,
} from '@/lib/blocks/reuse'
import { buildArtifactBundle } from '@/lib/customize/authoring'
import {
  GENESIS_CURSOR,
  REVIEW_REQUIRED_OPERATIONS,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
} from '@/lib/customize/contracts'
import { useCustomizeStore } from '@/lib/customize/store'
import { BlockPlacementView } from './block-placement-view'

const GROUPER_JS = `
export function groupChanges(input, settings) {
  var otherLabel = (settings && settings.otherLabel) || 'Other';
  var files = Array.isArray(input) ? input : [];
  var groups = {};
  for (var i = 0; i < files.length; i++) {
    var p = files[i];
    var parts = p.split('/');
    var key = parts.length > 1 ? parts[0] : otherLabel;
    if (!groups[key]) groups[key] = [];
    groups[key].push(p);
  }
  return { groups: groups, label: otherLabel };
}
`

beforeEach(() => {
  useCustomizeStore.getState().reset()
  useBlockReuseStore.getState().reset()
})

afterEach(() => {
  cleanup()
  useCustomizeStore.getState().reset()
  useBlockReuseStore.getState().reset()
})

describe('BS-012 Mounted React Multi-Placement: Instance I twice (P_I1, P_I2) vs Instance J once (P_J)', () => {
  test('invoking & editing through P_I1 updates P_I2 identically, invokes owner once, isolates J, and survives shutdown/reopen', async () => {
    const storage = createMemoryReuseStorage()
    const catalog = new BlockReuseCatalog({ storage })
    const bundle = await buildArtifactBundle({
      moduleId: 'user.mounted-grouper',
      version: '1.0.0',
      roleId: REVIEW_ROLE_ID,
      roleVersion: REVIEW_ROLE_VERSION,
      entryPoint: 'index.js',
      exportFunction: 'groupChanges',
      files: {
        'index.js': GROUPER_JS,
        'index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      },
      settingsSchema: [
        { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })

    const extracted = await catalog.extractFromCustomizeBundle({
      bundle,
      definitionId: 'block.mounted-grouper',
    })
    catalog.createInstance({ instanceId: 'I', definitionId: extracted.definitionId })
    catalog.createInstance({ instanceId: 'J', definitionId: extracted.definitionId })
    catalog.createPlacement({
      placementId: 'P_I1',
      instanceId: 'I',
      parentId: 'panel-a',
      slotId: 'top',
    })
    catalog.createPlacement({
      placementId: 'P_I2',
      instanceId: 'I',
      parentId: 'panel-b',
      slotId: 'bottom',
    })
    catalog.createPlacement({
      placementId: 'P_J',
      instanceId: 'J',
      parentId: 'panel-c',
      slotId: 'aside',
    })

    const recordsI = ['README.md', 'src/main.rs', 'src/util/fmt.rs']
    const recordsJ = ['CHANGELOG.md', 'docs/intro.md']
    let ownerReceiptsForI = 0

    const view = await render(
      <div>
        <BlockPlacementView
          catalog={catalog}
          placementId="P_I1"
          operationInput={recordsI}
          onInvocation={() => {
            ownerReceiptsForI += 1
          }}
        />
        <BlockPlacementView
          catalog={catalog}
          placementId="P_I2"
          operationInput={recordsI}
        />
        <BlockPlacementView
          catalog={catalog}
          placementId="P_J"
          operationInput={recordsJ}
        />
      </div>,
    )

    const pI1 = () =>
      view.container.querySelector('[data-placement-id="P_I1"]')!
    const pI2 = () =>
      view.container.querySelector('[data-placement-id="P_I2"]')!
    const pJ = () =>
      view.container.querySelector('[data-placement-id="P_J"]')!

    // Distinct remapped member IDs in DOM
    expect(
      pI1().querySelector('[data-slot="placement-members"]')?.textContent,
    ).toContain('I::grouper')
    expect(
      pJ().querySelector('[data-slot="placement-members"]')?.textContent,
    ).toContain('J::grouper')

    // Change otherLabel setting on P_I1 via real DOM input
    const inputI1 = pI1().querySelector<HTMLInputElement>(
      'input[data-setting-name="otherLabel"]',
    )!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set
      setter?.call(inputI1, 'TopFiles')
      inputI1.dispatchEvent(new Event('input', { bubbles: true }))
      inputI1.dispatchEvent(new Event('change', { bubbles: true }))
    })

    // P_I2 reflects TopFiles immediately; J remains Other
    const inputI2 = pI2().querySelector<HTMLInputElement>(
      'input[data-setting-name="otherLabel"]',
    )!
    const inputJ = pJ().querySelector<HTMLInputElement>(
      'input[data-setting-name="otherLabel"]',
    )!
    expect(inputI2.value).toBe('TopFiles')
    expect(inputJ.value).toBe('Other')

    // Click `refresh` button on P_I1
    const refreshBtnI1 = pI1().querySelector<HTMLButtonElement>(
      'button[data-operation-name="refresh"]',
    )!
    await act(async () => {
      refreshBtnI1.click()
    })
    await waitFor(() =>
      pI1()
        .querySelector('[data-slot="invocation-count"]')
        ?.textContent?.includes('invocations: 1'),
    )

    // Owner invoked EXACTLY ONCE; P_I1 and P_I2 agree identically; J untouched!
    expect(ownerReceiptsForI).toBe(1)
    expect(catalog.getInstance('I')?.invocationCount).toBe(1)
    expect(catalog.getInstance('J')?.invocationCount).toBe(0)
    const outI1 = pI1().querySelector('[data-slot="placement-output"]')?.textContent
    const outI2 = pI2().querySelector('[data-slot="placement-output"]')?.textContent
    const outJ = pJ().querySelector('[data-slot="placement-output"]')?.textContent
    expect(outI1).toBe(outI2)
    expect(outI1).toContain('"TopFiles":["README.md"]')
    expect(outJ).toContain('No output yet')

    // Full unmount (shutdown) releases all subscriptions back to 0
    cleanup()
    expect(catalog.activeSubscriptionCount()).toBe(0)

    // Fresh catalog hydrated from durable storage (reopen)
    const reopened = new BlockReuseCatalog({ storage })
    const view2 = await render(
      <div>
        <BlockPlacementView
          catalog={reopened}
          placementId="P_I1"
          operationInput={recordsI}
        />
        <BlockPlacementView
          catalog={reopened}
          placementId="P_I2"
          operationInput={recordsI}
        />
        <BlockPlacementView
          catalog={reopened}
          placementId="P_J"
          operationInput={recordsJ}
        />
      </div>,
    )

    const pI1b = view2.container.querySelector('[data-placement-id="P_I1"]')!
    const pI2b = view2.container.querySelector('[data-placement-id="P_I2"]')!
    const pJb = view2.container.querySelector('[data-placement-id="P_J"]')!

    // P_I1 & P_I2 still agree on persisted state and setting after reopen
    expect(
      pI1b.querySelector('[data-slot="placement-output"]')?.textContent,
    ).toBe(pI2b.querySelector('[data-slot="placement-output"]')?.textContent)
    expect(
      pI1b.querySelector('[data-slot="placement-output"]')?.textContent,
    ).toContain('"TopFiles":["README.md"]')
    expect(
      pJb.querySelector('[data-slot="placement-output"]')?.textContent,
    ).toContain('No output yet')

    // Invoke refresh through P_J independently after reopen
    const refreshBtnJ = pJb.querySelector<HTMLButtonElement>(
      'button[data-operation-name="refresh"]',
    )!
    await act(async () => {
      refreshBtnJ.click()
    })
    await waitFor(() =>
      pJb
        .querySelector('[data-slot="invocation-count"]')
        ?.textContent?.includes('invocations: 1'),
    )
    expect(
      pJb.querySelector('[data-slot="placement-output"]')?.textContent,
    ).toContain('"Other":["CHANGELOG.md"]')
    // I still at 1 invocation and TopFiles
    expect(reopened.getInstance('I')?.invocationCount).toBe(1)
  })
})

describe('BS-014 Mounted Placement Move/Remove & Optional Slot Preservation', () => {
  test('moving P_I1 and removing P_I2 preserves shared instance I, state, and filled optional slot while cleaning subscriptions', async () => {
    const catalog = new BlockReuseCatalog()
    const bundle = await buildArtifactBundle({
      moduleId: 'user.slotted-grouper',
      version: '1.0.0',
      roleId: REVIEW_ROLE_ID,
      roleVersion: REVIEW_ROLE_VERSION,
      entryPoint: 'index.js',
      exportFunction: 'groupChanges',
      files: {
        'index.js': GROUPER_JS,
        'index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      },
      settingsSchema: [
        { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
      ],
      declaredOperations: [...REVIEW_REQUIRED_OPERATIONS],
    })
    const extracted = await catalog.extractFromCustomizeBundle({
      bundle,
      definitionId: 'block.slotted',
    })
    catalog.createInstance({ instanceId: 'I', definitionId: extracted.definitionId })
    catalog.fillInstanceSlot('I', 'headerExtra', 'badge-child-99')
    catalog.createPlacement({
      placementId: 'P_I1',
      instanceId: 'I',
      parentId: 'pane-1',
      slotId: 'left',
    })
    catalog.createPlacement({
      placementId: 'P_I2',
      instanceId: 'I',
      parentId: 'pane-2',
      slotId: 'right',
    })

    const view = await render(
      <div>
        <BlockPlacementView catalog={catalog} placementId="P_I1" />
        <BlockPlacementView catalog={catalog} placementId="P_I2" />
      </div>,
    )

    expect(catalog.placementSubscriptionCount('P_I1')).toBe(1)
    expect(catalog.placementSubscriptionCount('P_I2')).toBe(1)

    // Move P_I1 and remove P_I2
    await act(async () => {
      catalog.movePlacement('P_I1', { parentId: 'pane-9', slotId: 'dock' })
      catalog.removePlacement('P_I2')
    })

    const pI1 = view.container.querySelector('[data-placement-id="P_I1"]')!
    expect(pI1.getAttribute('data-parent-id')).toBe('pane-9')
    expect(pI1.getAttribute('data-slot-id')).toBe('dock')
    expect(
      pI1.querySelector('[data-filled-slot-id="headerExtra"]')?.getAttribute(
        'data-child-instance-id',
      ),
    ).toBe('badge-child-99')
    expect(catalog.placementSubscriptionCount('P_I2')).toBe(0)
    expect(
      view.container.querySelector('[data-slot="block-placement-missing"]'),
    ).not.toBeNull()
    expect(catalog.getInstance('I')?.filledSlots.headerExtra).toEqual({
      childInstanceId: 'badge-child-99',
    })
  })
})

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
        'index.js': GROUPER_JS,
        'index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      },
      settingsSchema: [
        { name: 'otherLabel', label: 'Root label', kind: 'text', default: 'Other' },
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
        buildProfile: { runtime: 'browser', renderer: 'web', entryPoint: 'index.js' },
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

    const drawerView = await render(
      <CustomizeDrawer open onClose={() => {}} />,
    )
    const extractDrawerBtn = drawerView.container.querySelector<HTMLButtonElement>(
      '[data-slot="drawer-extract-block"]',
    )
    expect(extractDrawerBtn).not.toBeNull()
    await act(async () => {
      extractDrawerBtn?.click()
    })
    await waitFor(() => useBlockReuseStore.getState().lastExtracted !== null)
    expect(useBlockReuseStore.getState().lastExtracted?.definitionId).toBe(
      'block.user.drawer-extract-demo',
    )
  })
})
