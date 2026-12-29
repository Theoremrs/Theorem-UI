import { beforeEach, describe, expect, test } from 'bun:test'
import { DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import { CDF13_SURFACE_LEDGER, summarizeSurfaceLedger } from '@/lib/cdf'
import {
  dockComposerMonotone,
  fadeInSentMessage,
  isMotionOff,
  prefersReducedMotion,
} from '@/lib/motion'
import { composerSurface } from './composer'

describe('CDF 1.3 Composer Surfaces, Retimed Motion & 26-Surface Census (C13-08..12)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
  })

  test('C13-06 & C13-08 composerSurface keeps glass and liquid on distinct CSS surface classes', () => {
    const glassClass = composerSurface('glass')
    const liquidClass = composerSurface('liquid')
    const paperClass = composerSurface('paper')
    const flatClass = composerSurface('flat')

    expect(glassClass).toContain('surface-glass')
    expect(glassClass).not.toContain('surface-liquid')
    expect(liquidClass).toContain('surface-liquid')
    expect(liquidClass).not.toContain('surface-glass')
    expect(paperClass).toContain('surface-paper')
    expect(flatClass).not.toContain('surface-glass')
    expect(flatClass).not.toContain('surface-liquid')
  })

  test('C13-09 public composer radius is written unscaled to --appearance-radius-composer and --composer-radius', () => {
    useAppearance.getState().setOverrides({
      corners: { shape: 'squircle', composerRadiusPx: 26 },
      geometry: { composerWidthScale: 1.25 },
    })
    expect(
      document.documentElement.style.getPropertyValue(
        '--appearance-radius-composer',
      ),
    ).toBe('26px')
    expect(
      document.documentElement.style.getPropertyValue('--composer-radius'),
    ).toBe('26px')
    expect(
      document.documentElement.style.getPropertyValue(
        '--cdf-composer-width-scale',
      ),
    ).toBe('1.25')
  })

  test('C13-10 motion: off disables decorative send and docking animations immediately', () => {
    useAppearance.getState().setOverrides({
      motion: 'off',
      motionPolicy: { mode: 'off', sendMotion: 'off' },
    })
    expect(document.documentElement.dataset.appearanceMotion).toBe('off')
    expect(isMotionOff()).toBe(true)
    expect(prefersReducedMotion()).toBe(true)

    const el = document.createElement('div')
    document.body.appendChild(el)
    expect(fadeInSentMessage(el)).toBeUndefined()
    expect(
      dockComposerMonotone(el, new DOMRect(0, 100, 400, 80)),
    ).toBeUndefined()
    el.remove()
  })

  test('C13-12 surface ledger retains all 20 baseline surfaces and adds newly discovered routes/editors', () => {
    const baselineIds = [
      'shell-frame',
      'navigation-sidebar',
      'chat-transcript-and-xanadu',
      'source-collections',
      'bottom-composer',
      'settings-appearance',
      'spaces-spatial-surface',
      'program-graph-canvas',
      'notes-and-notebooks',
      'artifacts-and-inspectors',
      'diff-review-compare',
      'terminal-hosts',
      'agents-and-harnesses',
      'command-menus-dialogs-popovers',
      'pages-and-extensions',
      'ide-frame',
      'search',
      'graph-controls',
      'empty-loading-error-states',
      'notifications',
    ]
    const actualIds = CDF13_SURFACE_LEDGER.map((s) => s.id)
    for (const id of baselineIds) {
      expect(actualIds).toContain(id)
    }
    expect(actualIds).toContain('code-terminal-ide')
    expect(actualIds).toContain('editorcn-block-editor')
    expect(actualIds).toContain('customize-inspector-and-recovery')

    const summary = summarizeSurfaceLedger(CDF13_SURFACE_LEDGER)
    expect(summary.total).toBe(26)
    expect(summary.pending).toBe(0)
  })
})
