import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import { createLocalHost } from '@/lib/patch/local-host'
import { createPatchStore, PatchStoreContext } from '@/lib/patch/store'
import type { PatchStore } from '@/lib/patch/store'
import type { Patch } from '@/lib/patch/types'
import { BlockInspector } from './block-inspector'
import { CanvasActionsContext } from './canvas-actions'
import { InvestigationFace } from './investigation-face'
import { MotifFace } from './motif-face'
import { PartDossier } from './part-dossier'
import type { PartEditScope } from './part-dossier'

const stores: Array<PatchStore> = []
afterEach(async () => {
  await cleanup()
  for (const store of stores.splice(0)) store.getState().dispose()
})

const SPATIAL_PATCH: Patch = {
  id: 'p-spatial-ui',
  nodes: [
    {
      id: 'inv',
      op: 'spatial.investigate',
      params: {
        baseline_mm: 0,
        reading_px: 640,
        origin: 'independent',
        visible: true,
        provenance: {
          part_id: 'hinge_pin',
          layer: 'Asserted',
          derivation: 'inferred',
          review_state: 'proposed',
          source_locator: {
            source_id: 'src-drawing-1',
            label: 'Front elevation drawing',
            span: 'p.1 rect(40,60,120,140)',
          },
          unobserved_sides: ['Rear wall behind 50 mm cover'],
          contrary_evidence: [
            {
              id: 'c1',
              label: '452 px caliper check',
              summary: 'Falls outside both A and B bands',
              jump_target: { kind: 'claim', ref: 'claim-pin-depth' },
            },
          ],
        },
      },
    },
    {
      id: 'motif',
      op: 'spatial.motif',
      params: {
        span_mm: 800,
        settling: 'unsettled',
        revision: 'rev1',
      },
    },
  ],
  wires: [],
}

describe('SD-03 / SD-05 UI: InvestigationFace, MotifFace, BlockInspector Provenance & PartDossier', () => {
  test('InvestigationFace computes 0/60/120 mm separation, enforces source origin gate & occlusion offline', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SPATIAL_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-spatial-ui')

    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'inv')!
    const spec = store.getState().specFor('spatial.investigate')!

    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <InvestigationFace node={node} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )

    // Initial 0 mm front view shows overlap & both possible
    expect(container.textContent).toContain('640.00 px')
    expect(container.textContent).toContain('-6.00 px overlap')
    expect(container.textContent).toContain('Offline · Atlas optional')

    // Click "Try 120 mm & 448 px" -> supports A (+25 mm clearance), +5.73 px gap
    const tryBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Try 120 mm'),
    )!
    await click(tryBtn)
    await store.getState().settled()

    // Re-render with updated node params from store
    const updatedNode = store
      .getState()
      .view!.patch.nodes.find((n) => n.id === 'inv')!
    await cleanup()
    const view2 = await render(
      <PatchStoreContext.Provider value={store}>
        <InvestigationFace node={updatedNode} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )

    expect(view2.container.textContent).toContain('+5.73 px gap')
    expect(
      view2.container
        .querySelector('[data-slot="investigation-verdict"]')
        ?.getAttribute('data-decision'),
    ).toBe('A')

    // Verify source origin gate refuses generated view with identical 448 px
    await cleanup()
    store.getState().edit([
      { edit: 'set_param', node_id: 'inv', name: 'origin', value: 'generated' },
    ])
    await store.getState().settled()
    const genNode = store
      .getState()
      .view!.patch.nodes.find((n) => n.id === 'inv')!
    const view3 = await render(
      <PatchStoreContext.Provider value={store}>
        <InvestigationFace node={genNode} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )
    expect(
      view3.container
        .querySelector('[data-slot="investigation-verdict"]')
        ?.getAttribute('data-decision'),
    ).toBe('visual_only')
    expect(view3.container.textContent).toContain('Visual check only')

    // Verify 452 px independent reading reopens assumptions
    await cleanup()
    store.getState().edit([
      { edit: 'set_param', node_id: 'inv', name: 'origin', value: 'independent' },
      { edit: 'set_param', node_id: 'inv', name: 'reading_px', value: 452 },
    ])
    await store.getState().settled()
    const neitherNode = store
      .getState()
      .view!.patch.nodes.find((n) => n.id === 'inv')!
    const view4 = await render(
      <PatchStoreContext.Provider value={store}>
        <InvestigationFace node={neitherNode} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )
    expect(
      view4.container
        .querySelector('[data-slot="investigation-verdict"]')
        ?.getAttribute('data-decision'),
    ).toBe('neither')
    expect(view4.container.textContent).toContain('reopen assumptions')

    // Verify Pin obscured toggle button (keeping <= 3 form controls on the panel)
    expect(view4.container.querySelectorAll('input, select')).toHaveLength(3)
    const obscureBtn = [...view4.container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Pin obscured'),
    )!
    expect(obscureBtn.getAttribute('aria-pressed')).toBe('false')

    // Verify nodrag nowheel isolation & min-h-9 hit targets on buttons
    const faceEl = view4.container.querySelector('[data-slot="investigation-face"]')
    expect(faceEl?.className).toContain('nodrag')
    expect(faceEl?.className).toContain('nowheel')
    const buttons = [...view4.container.querySelectorAll('button')]
    expect(buttons.length).toBeGreaterThan(0)
    expect(buttons.every((btn) => btn.className.includes('min-h-9'))).toBe(true)
  })

  test('MotifFace settles 600 mm rule, checks counterexamples, pins @rev1 while authoring @rev2 & shows rights notice', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SPATIAL_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-spatial-ui')

    const node = store.getState().view!.patch.nodes.find((n) => n.id === 'motif')!
    const spec = store.getState().specFor('spatial.motif')!

    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <MotifFace node={node} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )

    expect(container.textContent).toContain(
      'Fresh measurements per project · Zero inherited source locators or evidence',
    )
    expect(container.textContent).toContain('paired-supports@rev1')
    expect(container.textContent).toContain('Pinned project copies')

    // Settle on 600 mm -> 150 / 450 mm (centred spacing -> 800 mm predicts 250 / 550 mm)
    const settleCentred = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('150 / 450 mm'),
    )!
    await click(settleCentred)
    expect(container.textContent).toContain('250 / 550 mm')

    // Trigger missing bracket challenge
    const missingBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Missing bracket'),
    )!
    await click(missingBtn)
    expect(container.textContent).toContain('Missing bracket: expected 2 supports')

    // Author next revision -> header becomes @rev2 while pinned instance stays @rev1
    const nextRevBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Author next revision'),
    )!
    await click(nextRevBtn)
    expect(container.textContent).toContain('paired-supports@rev2')
    expect(container.textContent).toContain('@rev1')
  })

  test('BlockInspector renders Provenance tab with layered status, unobserved sides & contrary evidence jump', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SPATIAL_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-spatial-ui')

    const jumped: Array<{ kind: string; ref: string }> = []
    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <BlockInspector
          nodeId="inv"
          onClose={() => {}}
          onJump={(target) => jumped.push(target)}
        />
      </PatchStoreContext.Provider>,
    )

    const provTab = [...container.querySelectorAll('[role="tab"]')].find((el) =>
      el.textContent.includes('Provenance'),
    ) as HTMLElement
    expect(provTab).toBeDefined()
    await click(provTab)

    expect(container.textContent).toContain('What is this based on?')
    expect(container.textContent).toContain('Asserted')
    expect(container.textContent).toContain('inferred')
    expect(container.textContent).toContain('Rear wall behind 50 mm cover')
    expect(container.textContent).toContain('452 px caliper check')

    const jumpBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent.includes('Jump to contrary evidence'),
    )!
    await click(jumpBtn)
    expect(jumped).toEqual([{ kind: 'claim', ref: 'claim-pin-depth' }])
  })

  test('PartDossier renders pre-commit impact summary and Instance Override / New Branch / Published Motif Revision scopes', async () => {
    const scopeUpdates: Array<PartEditScope> = []
    const { container } = await render(
      <PartDossier
        shown={[]}
        more={0}
        expanded={false}
        onExpand={() => {}}
        solid={undefined}
        problem={undefined}
        live={null}
        hot={null}
        onHot={() => {}}
        onLive={() => {}}
        onCommit={() => {}}
        onClose={() => {}}
        panel={null}
        onPanel={() => {}}
        editScope="instance_override"
        onEditScopeChange={(next) => {
          scopeUpdates.push(next)
        }}
        impactSummary={{
          affectedClaims: ['clearance_hinge_pin'],
          validCachedViews: 2,
          staleRenders: ['atlas-chisel-right'],
          estimatedCostLabel: 'Up to 500 credits on refresh',
        }}
      />,
    )

    expect(container.textContent).toContain('clearance_hinge_pin')
    expect(container.textContent).toContain('atlas-chisel-right')
    expect(container.textContent).toContain('Instance override')
    expect(container.textContent).toContain('New branch')
    expect(container.textContent).toContain('Published motif revision')

    const branchBtn = [...container.querySelectorAll('button[role="radio"]')].find(
      (b) => b.textContent.includes('New branch'),
    )!
    await click(branchBtn)
    expect(scopeUpdates).toEqual(['new_branch'])
  })

  test('DEFECT-01 & DEFECT-03: distant/overview InvestigationFace & MotifFace expose min-h-9 Focus/Open button and constrain canvas height/width', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SPATIAL_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-spatial-ui')

    const focused: Array<string> = []
    const actions = {
      addAfter: () => {},
      keep: () => {},
      putResultAway: () => {},
      showResult: () => {},
      select: () => {},
      runAfter: () => {},
      focusNode: (id: string) => focused.push(id),
      openInspector: () => {},
    }

    const invNode = store.getState().view!.patch.nodes.find((n) => n.id === 'inv')!
    const invSpec = store.getState().specFor('spatial.investigate')!

    const distantInv = await render(
      <PatchStoreContext.Provider value={store}>
        <CanvasActionsContext.Provider value={actions}>
          <InvestigationFace node={invNode} spec={invSpec} zoomTier="distant" />
        </CanvasActionsContext.Provider>
      </PatchStoreContext.Provider>,
    )
    const openInvBtn = distantInv.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Focus block"]',
    )
    expect(openInvBtn).not.toBeNull()
    expect(openInvBtn!.className).toContain('min-h-9')
    expect(openInvBtn!.className).toContain('nodrag')
    await click(openInvBtn!)
    await store.getState().settled()
    expect(focused).toEqual(['inv'])
    expect(
      (store.getState().view!.patch.nodes.find((n) => n.id === 'inv')?.ui as Record<string, unknown> | undefined)
        ?.open,
    ).toBe(true)

    // Working InvestigationFace enforces compact bounded height/width for 390x844
    await cleanup()
    const workingInv = await render(
      <PatchStoreContext.Provider value={store}>
        <CanvasActionsContext.Provider value={actions}>
          <InvestigationFace node={invNode} spec={invSpec} zoomTier="working" />
        </CanvasActionsContext.Provider>
      </PatchStoreContext.Provider>,
    )
    const invFace = workingInv.container.querySelector('[data-slot="investigation-face"]')!
    expect(invFace.className).toContain('overflow-y-auto')
    expect(invFace.className).toContain('max-h-[min(33rem,calc(100dvh-10rem))]')
    expect(invFace.className).toContain('max-w-[min(20rem,calc(100vw-2.5rem))]')

    // Distant MotifFace also exposes min-h-9 Focus button calling focusNode + open: true
    await cleanup()
    const motifNode = store.getState().view!.patch.nodes.find((n) => n.id === 'motif')!
    const motifSpec = store.getState().specFor('spatial.motif')!
    const distantMotif = await render(
      <PatchStoreContext.Provider value={store}>
        <CanvasActionsContext.Provider value={actions}>
          <MotifFace node={motifNode} spec={motifSpec} zoomTier="overview" />
        </CanvasActionsContext.Provider>
      </PatchStoreContext.Provider>,
    )
    const openMotifBtn = distantMotif.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Focus block"]',
    )
    expect(openMotifBtn).not.toBeNull()
    expect(openMotifBtn!.className).toContain('min-h-9')
    await click(openMotifBtn!)
    await store.getState().settled()
    expect(focused).toEqual(['inv', 'motif'])
    expect(
      (store.getState().view!.patch.nodes.find((n) => n.id === 'motif')?.ui as Record<string, unknown> | undefined)
        ?.open,
    ).toBe(true)
  })

  test('BUG-1: InvestigationFace stays responsive after first run when cached outputs are stale', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SPATIAL_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-spatial-ui')

    // Run once so cached outputs hold 0 mm / 640 px / Ambiguous (both)
    const runId = await store.getState().run('inv')
    await store.getState().runDone(runId!)
    expect(store.getState().view?.status.inv?.freshness).toBe('current')

    // Edit params to 120 mm / 448 px (freshness becomes stale while cached outputs still hold 0 mm / 640 px)
    store.getState().edit([
      { edit: 'set_param', node_id: 'inv', name: 'baseline_mm', value: 120 },
      { edit: 'set_param', node_id: 'inv', name: 'reading_px', value: 448 },
    ])
    await store.getState().settled()
    expect(store.getState().view?.status.inv?.freshness).toBe('stale')

    const updatedNode = store.getState().view!.patch.nodes.find((n) => n.id === 'inv')!
    const spec = store.getState().specFor('spatial.investigate')!
    const { container } = await render(
      <PatchStoreContext.Provider value={store}>
        <InvestigationFace node={updatedNode} spec={spec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )

    expect(container.querySelector('[data-slot="baseline-readout"]')?.textContent).toBe('120 mm')
    expect(container.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('448')
    expect(container.textContent).toContain('Supports A')
    expect(
      container
        .querySelector('[data-slot="investigation-verdict"]')
        ?.getAttribute('data-decision'),
    ).toBe('A')
  })

  test('P1 #8b: MotifFace guards set_param on strict tool:motif_derive schema and syncs live tool:motif_evaluate outputs without freezing presets', async () => {
    const host = createLocalHost({ delayMs: 0 })
    host.seed(SPATIAL_PATCH)
    const store = createPatchStore({ send: host.send, pollMs: 0 })
    stores.push(store)
    await store.getState().load('p-spatial-ui')

    // 1. Strict tool:motif_derive schema omits settling/rule/revision: clicking settle must NOT emit disallowed set_param
    const motifNode = store.getState().view!.patch.nodes.find((n) => n.id === 'motif')!
    const strictDeriveSpec = {
      ...store.getState().specFor('spatial.motif')!,
      id: 'tool:motif_derive',
      params: {
        type: 'object',
        additionalProperties: false,
        properties: { examples: { type: 'array' } },
      },
    }
    const deriveRender = await render(
      <PatchStoreContext.Provider value={store}>
        <MotifFace node={motifNode} spec={strictDeriveSpec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )
    const settleBtn = [...deriveRender.container.querySelectorAll('button')].find(
      (b) => b.textContent.includes('150 / 450 mm'),
    )!
    const editCountBefore = host.requests.filter((r) => r.action === 'edit').length
    await click(settleBtn)
    await store.getState().settled()
    const afterParams = store.getState().view!.patch.nodes.find((n) => n.id === 'motif')!.params
    expect(afterParams?.settling).toBe('unsettled')
    expect(afterParams?.rule).toBeUndefined()
    expect(host.requests.filter((r) => r.action === 'edit').length).toBe(editCountBefore)
    expect(deriveRender.container.textContent).toContain('250 / 550 mm')
    await cleanup()

    // 2. Live tool:motif_evaluate output with freshness === 'current' renders "Live · synced" & server violation,
    //    then releases smoothly when the user clicks another preset.
    const currentView = store.getState().view!
    store.setState({
      view: {
        ...currentView,
        status: {
          ...currentView.status,
          motif: {
            freshness: 'current',
            outputs: {
              out: [
                {
                  kind: 'application/json',
                  body: {
                    at: 'inline',
                    value: {
                      predictedCentresMm: [120, 680],
                      valid: false,
                      violations: ['Server check: right rail support out of tolerance'],
                    },
                  },
                },
              ],
            },
          },
        },
      },
    })

    const evalSpec = store.getState().specFor('spatial.motif')!
    const evalRender = await render(
      <PatchStoreContext.Provider value={store}>
        <MotifFace node={motifNode} spec={evalSpec} zoomTier="working" />
      </PatchStoreContext.Provider>,
    )
    expect(evalRender.container.querySelector('[data-slot="motif-live-badge"]')?.textContent).toBe(
      'Live · synced',
    )
    expect(evalRender.container.textContent).toContain('120 / 680 mm')
    expect(evalRender.container.textContent).toContain(
      'Server check: right rail support out of tolerance',
    )

    // Clicking a local preset unlocks interactive exploration immediately
    const settleMarginBtn = [...evalRender.container.querySelectorAll('button')].find(
      (b) => b.textContent.includes('50 / 550 mm'),
    )!
    await click(settleMarginBtn)
    expect(evalRender.container.querySelector('[data-slot="motif-live-badge"]')).toBeNull()
    expect(evalRender.container.textContent).toContain('50 / 750 mm')
  })
})
