import { describe, expect, test } from 'bun:test'
import {
  ARTIFACT_THEMES,
  DEFAULT_LAYOUT_COMPOSITION,
  ProceduralWorld,
  computeStageLayout,
  resolveContributionPlacement,
  wcagContrastHex,
} from './index'
import type { ArtifactContributionDescriptor } from './index'

function makeTestWorld(id: string) {
  return new ProceduralWorld({
    id,
    title: `World ${id}`,
    timeline: { duration: 12, fps: 30, seed: 42, currentTime: 2, playing: false },
    shots: [
      { id: 'overview', label: 'Overview', time: 0 },
      { id: 'detail', label: 'Detail', time: 6 },
    ],
    nodes: [
      { id: 'clock', opType: 'time.clock', family: 'TIMING', label: 'Clock', params: { timeScale: 1 } },
      { id: 'box', opType: 'geom.box', family: 'GEOMETRY', label: 'Box', params: { width: 4, height: 4, depth: 4 } },
      { id: 'cam', opType: 'camera.rig', family: 'CAMERA', label: 'Cam', params: { waypoints: [{ t: 0, position: [0, 5, 10], target: [0, 0, 0] }] } },
      { id: 'ren', opType: 'render.lineScene', family: 'RENDER', label: 'Render', params: {} },
    ],
    edges: [
      { id: 'e1', fromNode: 'clock', fromPort: 'time', toNode: 'cam', toPort: 'time' },
      { id: 'e2', fromNode: 'box', fromPort: 'geometry', toNode: 'ren', toPort: 'geometry' },
      { id: 'e3', fromNode: 'cam', fromPort: 'camera', toNode: 'ren', toPort: 'camera' },
    ],
    outputNodeId: 'ren',
  })
}

describe('Theorem Artifact Interaction Profile 0.1', () => {
  test('AIC-08: Dusk, Graphite, and Pearl opaque fallback palettes meet >= 4.5:1 WCAG contrast on all text & accent roles', () => {
    for (const [id, theme] of Object.entries(ARTIFACT_THEMES)) {
      const textRatio = wcagContrastHex(theme.text, theme.solid)
      const mutedRatio = wcagContrastHex(theme.muted, theme.solid)
      const quietRatio = wcagContrastHex(theme.quiet, theme.solid)
      const accentRatio = wcagContrastHex(theme.accentInk, theme.accent)
      const handleRatio = wcagContrastHex(theme.handleText, theme.handleBg)
      const toastRatio = wcagContrastHex(theme.toastText, theme.toastBg)

      expect(textRatio, `${id} text/solid`).toBeGreaterThanOrEqual(12)
      expect(mutedRatio, `${id} muted/solid`).toBeGreaterThanOrEqual(5.5)
      expect(quietRatio, `${id} quiet/solid`).toBeGreaterThanOrEqual(4.5)
      expect(accentRatio, `${id} accentInk/accent`).toBeGreaterThanOrEqual(6.0)
      expect(handleRatio, `${id} handleText/handleBg`).toBeGreaterThanOrEqual(10)
      expect(toastRatio, `${id} toastText/toastBg`).toBeGreaterThanOrEqual(10)
    }
  })

  test('AIC-02: Open contribution placement enforces dock budget, overflows extra primary requests to More, and records inspectable decisions', () => {
    const contributions: Array<ArtifactContributionDescriptor> = [
      {
        id: 'pulse.burst',
        operationId: 'domain.pulseBurst',
        role: 'domain.unfamiliar.burst',
        kind: 'action',
        label: 'Harmonic Burst',
        requestedSurface: 'dock',
        priority: 10,
        run: () => 'ok',
      },
      {
        id: 'measure.bounds',
        operationId: 'analysis.measureBounds',
        role: 'analysis.spatial-audit',
        kind: 'action',
        label: 'Measure Span',
        requestedSurface: 'dock',
        priority: 5,
        run: () => 'ok',
      },
      {
        id: 'density.gain',
        operationId: 'domain.densityGain',
        role: 'domain.field.density',
        kind: 'number',
        label: 'Field Density',
        requestedSurface: 'inspector',
        run: () => 1.5,
      },
    ]

    const desktop = resolveContributionPlacement(contributions, { compact: false })
    expect(desktop.dockItems.map((c) => c.id)).toEqual(['pulse.burst'])
    expect(desktop.moreItems.map((c) => c.id)).toEqual(['measure.bounds'])
    expect(desktop.inspectorItems.map((c) => c.id)).toEqual(['density.gain'])
    expect(desktop.decisions.find((d) => d.id === 'measure.bounds')?.resolvedSurface).toBe('more')

    const phone = resolveContributionPlacement(contributions, { compact: true })
    expect(phone.dockItems).toHaveLength(0)
    expect(phone.moreItems.map((c) => c.id)).toEqual(['pulse.burst', 'measure.bounds'])
  })

  test('AIC-05: Measured layout derives dock position dynamically from live composer exclusion and mobile keyboard without fixed offsets', () => {
    const collapsed = computeStageLayout({
      width: 1280,
      height: 800,
      exclusions: [{ x: 315, y: 668, width: 650, height: 110 }],
      dockHeight: 52,
      layout: DEFAULT_LAYOUT_COMPOSITION,
    })
    expect(collapsed.composerDetected).toBe(true)
    expect(collapsed.dockBottomPx).toBe(800 - (668 - 12))

    // Composer expands vertically to 210px height (y moves up from 668 to 568)
    const expanded = computeStageLayout({
      width: 1280,
      height: 800,
      exclusions: [{ x: 315, y: 568, width: 650, height: 210 }],
      dockHeight: 52,
      layout: DEFAULT_LAYOUT_COMPOSITION,
    })
    expect(expanded.dockBottomPx).toBe(collapsed.dockBottomPx + 100)
    expect(expanded.safeBottomY).toBeLessThan(collapsed.safeBottomY)

    // Mobile viewport (390x844) with soft keyboard reducing visualViewport height to 520
    const mobileKeyboard = computeStageLayout({
      width: 390,
      height: 844,
      visualViewportTop: 0,
      visualViewportHeight: 520,
      exclusions: [{ x: 12, y: 390, width: 366, height: 120 }],
      dockHeight: 54,
      layout: DEFAULT_LAYOUT_COMPOSITION,
    })
    expect(mobileKeyboard.compact).toBe(true)
    // Dock bottom must stay strictly above composer top (390 - 10 = 380 -> bottom >= 464)
    expect(mobileKeyboard.dockBottomPx).toBeGreaterThanOrEqual(844 - 380)
    expect(mobileKeyboard.panelMaxHeightPx).toBeGreaterThanOrEqual(120)

    // Full-bleed desktop stage with liquid-glass sidebar floating on left (0..270px)
    const withSidebar = computeStageLayout({
      width: 1384,
      height: 894,
      exclusions: [
        { x: 0, y: 0, width: 270, height: 894 }, // full-height liquid-glass sidebar
        { x: 278, y: 8, width: 170, height: 36 }, // "Show conversation" host chrome
        { x: 430, y: 760, width: 680, height: 110 }, // floating glass composer
      ],
      dockHeight: 52,
      layout: DEFAULT_LAYOUT_COMPOSITION,
    })
    expect(withSidebar.safeLeftX).toBe(270)
    expect(withSidebar.stageCenterX).toBe(Math.round(270 + (1384 - 270) / 2))
    expect(withSidebar.composerDetected).toBe(true)
    expect(withSidebar.dockBottomPx).toBe(894 - (760 - 12))
    expect(withSidebar.safeTopY).toBe(8 + 36 + 8)
    expect(withSidebar.safeBottomY).toBeGreaterThan(withSidebar.safeTopY + 200)
  })

  test('AIC-06: Pending async contribution stays strictly bound to its originating instance and rejects cross-instance or disposed messages', async () => {
    const worldA = makeTestWorld('alpha')
    const worldB = makeTestWorld('beta')
    expect(worldA.instanceId).not.toBe(worldB.instanceId)

    let releasePending!: () => void
    const gate = new Promise<void>((resolve) => {
      releasePending = resolve
    })

    worldA.registerContribution({
      id: 'async.widen',
      operationId: 'geom.widen',
      role: 'domain.custom.widen',
      kind: 'action',
      label: 'Async Widen',
      run: async (_payload, ctx) => {
        expect(ctx.instanceId).toBe(worldA.instanceId)
        await gate
        worldA.setNodeParams('box', { width: 9.5 }, 'Async widen on alpha')
        return 9.5
      },
    })

    // Start async dispatch bound to worldA
    const pendingPromise = worldA.dispatchContribution('async.widen', undefined, {
      expectedInstanceId: worldA.instanceId,
      source: 'menu',
    })
    expect(worldA.isContributionBusy('async.widen')).toBe(true)

    // Simulate stale/wrong instance dispatch targeting worldB with worldA's instanceId
    const staleReject = await worldB.dispatchContribution('async.widen', undefined, {
      expectedInstanceId: worldA.instanceId,
      source: 'agent',
    })
    expect(staleReject.status).toBe('stale-instance')

    // Complete pending async operation on worldA
    releasePending()
    const outcome = await pendingPromise
    expect(outcome.status).toBe('applied')
    expect(outcome.instanceId).toBe(worldA.instanceId)
    expect(worldA.isContributionBusy('async.widen')).toBe(false)
    expect(worldA.getNode('box')?.params.width).toBe(9.5)
    // worldB must be 100% untouched!
    expect(worldB.getNode('box')?.params.width).toBe(4)
    expect(worldB.revision).toBe(1)

    // Disposed world refuses further dispatches
    worldA.dispose()
    const afterDispose = await worldA.dispatchContribution('async.widen')
    expect(afterDispose.status).toBe('stale-instance')
    worldB.dispose()
  })

  test('AIC-09 & AIC-10: View unmounting and layout overrides never reset domain revision, timeline, or undo history', () => {
    const world = makeTestWorld('ownership')
    const unmount1 = world.mountView('stage-3d')
    const unmount2 = world.mountView('operator-graph')
    world.setNodeParams('box', { width: 7.2 }, 'Resize box')
    world.seek(5.5)
    const revBefore = world.revision
    const undoBefore = world.undoDepth

    // Unmount all control/view projections — world survives completely intact
    unmount1()
    unmount2()
    expect(world.mountedViewCount()).toBe(0)
    expect(world.isDisposed).toBe(false)
    expect(world.revision).toBe(revBefore)
    expect(world.undoDepth).toBe(undoBefore)
    expect(world.getTimeline().currentTime).toBe(5.5)

    // Layout override is strictly view-only composition state
    const overridden = computeStageLayout({
      width: 1280,
      height: 800,
      exclusions: [{ x: 315, y: 668, width: 650, height: 110 }],
      layout: { dockPosition: 'above-composer', shotNavigation: 'top-bar' },
    })
    const reset = computeStageLayout({
      width: 1280,
      height: 800,
      exclusions: [{ x: 315, y: 668, width: 650, height: 110 }],
      layout: DEFAULT_LAYOUT_COMPOSITION,
    })
    expect(overridden.safeTopY).toBeGreaterThan(reset.safeTopY)
    expect(world.revision).toBe(revBefore)
    world.dispose()
  })
})
