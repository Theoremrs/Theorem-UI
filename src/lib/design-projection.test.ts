// SOURCING: none — bun:test over lib/design-projection and the real appearance store, against a projection Platinum wrote
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APPEARANCE_STORAGE_KEY, useAppearance } from './appearance'
import { COLOR_ROLES } from './appearance-policy'
import {
  applyDesignProjection,
  isDesignProjection,
  mapDesignProjection,
} from './design-projection'
import type { DesignWebProjection } from './design-projection'

/**
 * Written by Platinum's Design Lab through its "Export for Theorem UI" control
 * (mounted test `dl_at_16_web_export_writes_the_theorem_ui_projection`, run
 * with PLATINUM_DESIGN_EVIDENCE=1): the Calm recipe with accent #3366aa and
 * refractive glass on the composer. Copied byte for byte from Platinum's
 * `apps/platinum-desktop/evidence/web/calm-glass.theorem-ui.json`.
 */
const FIXTURE_PATH = join(
  import.meta.dir,
  '../../test/fixtures/design/calm-glass.theorem-ui.json',
)
const FIXTURE_SHA256 =
  'e9a843fdbd630dde3b8c62bae1a34bdd68d9ee468f9d3f6140d2552edf6ae86d'

const bytes = readFileSync(FIXTURE_PATH)
const fixture = (): DesignWebProjection => JSON.parse(bytes.toString('utf8'))

beforeEach(() => {
  useAppearance.getState().loadSelection({ preset: 'calm', overrides: {} })
})
afterEach(() => {
  localStorage.removeItem(APPEARANCE_STORAGE_KEY)
})

test('the fixture is the projection Platinum wrote', () => {
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(FIXTURE_SHA256)
  expect(isDesignProjection(fixture())).toBe(true)
})

test('a Platinum design maps onto the appearance owner, with every gap it reports kept', () => {
  const projection = fixture()
  const result = mapDesignProjection(projection)
  if (!result.ok) throw new Error(result.issues.join('\n'))
  const tokens = [...new Set(Object.values(COLOR_ROLES))].sort()
  for (const mode of ['light', 'dark'] as const)
    expect(Object.keys(result.patch.customPalette[mode]).sort()).toEqual(tokens)
  expect(result.patch.palette).toBe('custom')
  expect(result.patch.customPalette.name).toBe('Calm')
  expect(result.patch.materials).toEqual({
    artifact: 'flat',
    canvas: 'flat',
    composer: 'liquid',
    navigation: 'flat',
    popover: 'liquid',
    status: 'flat',
  })
  expect(result.report.programId).toBe(projection.program_id)
  expect(result.report.unsupported.length).toBeGreaterThan(0)
  expect(result.report.unsupported).toEqual(projection.unsupported)
  expect(
    result.report.unsupported.some(
      ({ role, consumer }) =>
        role === 'composer' && consumer === 'material `liquid`',
    ),
  ).toBe(true)
  expect(result.report.notApplied).toEqual([])
})

test('applying it sets the palette and materials through the store and keeps the other choices', () => {
  useAppearance.getState().setOverrides({ density: 'compact' })
  const projection = fixture()
  const result = applyDesignProjection(projection)
  expect(result.ok).toBe(true)
  const { preset, overrides, appearance } = useAppearance.getState()
  expect(preset).toBe('calm')
  expect(overrides.density).toBe('compact')
  expect(appearance.palette).toBe('custom')
  for (const mode of ['light', 'dark'] as const)
    for (const [token, hex] of Object.entries(
      projection.overrides.customPalette[mode],
    ))
      expect(appearance.customPalette?.[mode][token]).toBe(hex)
  expect(appearance.materials.composer).toBe('liquid')
  expect(appearance.materials.popover).toBe('liquid')
  expect(appearance.materials.canvas).toBe('flat')
  // What the live resolver writes on the document root: the palette switch
  // and custom colors src/appearance.css reads, and the per-surface materials
  // (each surface also reads its own through useSurfaceMaterial).
  const root = document.documentElement
  expect(root.dataset.palette).toBe('custom')
  expect(root.getAttribute('data-material-composer')).toBe('liquid')
  expect(root.getAttribute('data-material-navigation')).toBe('flat')
  for (const mode of ['light', 'dark'] as const)
    expect(root.style.getPropertyValue(`--custom-${mode}-redwood`)).toBe(
      projection.overrides.customPalette[mode].redwood!,
    )
})

test('tokens, surfaces and materials this build does not know are reported, not applied', () => {
  const projection = fixture()
  projection.overrides.customPalette.light['surface-glow'] = '#123456'
  projection.overrides.customPalette.dark['surface-glow'] = '#654321'
  projection.overrides.materials.dock = 'glass'
  projection.overrides.materials.navigation = 'holographic'
  const result = mapDesignProjection(projection)
  if (!result.ok) throw new Error(result.issues.join('\n'))
  expect(
    result.report.notApplied.map(({ kind, name }) => `${kind}:${name}`),
  ).toEqual(['token:surface-glow', 'surface:dock', 'surface:navigation'])
  expect(result.patch.customPalette.light).not.toHaveProperty('surface-glow')
  expect(result.patch.materials).not.toHaveProperty('dock')
  expect(result.patch.materials).not.toHaveProperty('navigation')
  expect(result.patch.materials.composer).toBe('liquid')
})

test('a palette that fails the contrast gate is refused and changes nothing', () => {
  useAppearance.getState().setOverrides({ density: 'touch' })
  const before = useAppearance.getState().overrides
  const projection = fixture()
  const light = projection.overrides.customPalette.light
  light.ink = light['surface-neutral']!
  const result = applyDesignProjection(projection)
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.issues.join(' ')).toMatch(/primary on canvas needs 4.5:1/)
  expect(useAppearance.getState().overrides).toEqual(before)
})

test('other documents are not projections', () => {
  expect(isDesignProjection({ version: 1, preset: 'calm' })).toBe(false)
  expect(isDesignProjection(null)).toBe(false)
  const result = mapDesignProjection({
    ...fixture(),
    schema: 'theorem.design-web-projection/2',
  })
  expect(result.ok).toBe(false)
})
