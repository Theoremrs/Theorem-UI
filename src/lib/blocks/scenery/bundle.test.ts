import { describe, expect, test } from 'bun:test'
import { appDependencies, AppDependencies } from '../app-dependencies'
import { APP_LIBRARIES } from '../app-libraries'
import { APP_OPERATIONS } from '../app-operations'
import { librarySources } from '../app-library-sources'
import { INTERFACE_RECORDS } from '../../artifacts/capabilities/records'
import {
  clearCapabilityDegradations,
  readCapabilityDegradations,
} from '../../theorem/send-recovery'
import { SCENERY_DEPENDENCY_VERSION } from './init'

describe('@theorem/scenery App compiler & capability integration', () => {
  test('APP_LIBRARIES pins exact scenerystack@3.0.0 without leaking into @theorem/sdk', () => {
    expect(APP_LIBRARIES['@theorem/scenery']?.dependencies).toEqual({
      scenerystack: SCENERY_DEPENDENCY_VERSION,
    })
    expect(APP_LIBRARIES['@theorem/sdk']?.dependencies).toEqual({})
    expect(APP_LIBRARIES['@theorem/rapier']?.dependencies).toEqual({
      '@dimforge/rapier2d-compat': '0.21.0',
    })
    expect(APP_LIBRARIES['@theorem/three']?.dependencies.three).toBe('0.187.0')
    expect(APP_LIBRARIES['@theorem/phaser']?.dependencies.phaser).toBe('4.2.1')
    expect(APP_LIBRARIES['@theorem/phaser']?.dependencies.three).toBeUndefined()
  })

  test('direct scenerystack/* import pins to exact 3.0.0 instead of unbounded latest', () => {
    const resolver = new AppDependencies()
    const resolved = resolver.resolve('scenerystack/scenery')
    expect(resolved.kind).toBe('url')
    expect(resolved.path).toContain('scenerystack@3.0.0/scenery')
    expect(resolved.path).not.toContain('latest')

    const appResolver = appDependencies({
      entry: 'main.tsx',
      files: {
        'main.tsx': `import { ScenerySurface } from '@theorem/scenery'`,
      },
    })
    expect(appResolver.versions.scenerystack).toBe('3.0.0')
    expect(appResolver.resolve('@theorem/scenery')).toEqual({
      kind: 'library',
      path: '@theorem/scenery',
    })
  })

  test('librarySources serves all @theorem/scenery and engine adapter modules cleanly', () => {
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('index.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('layout.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/controls.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/grab.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/paint.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/connect.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/probe.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/compare.ts')
    expect(Object.keys(librarySources['@theorem/scenery'] ?? {})).toContain('components/edit.ts')
    expect(Object.keys(librarySources['@theorem/rapier'] ?? {})).toContain('index.ts')
    expect(Object.keys(librarySources['@theorem/three'] ?? {})).toContain('index.ts')
    expect(Object.keys(librarySources['@theorem/phaser'] ?? {})).toContain('index.ts')
  })

  test('INTERFACE_RECORDS publishes @theorem/scenery API reference and executable example', () => {
    const rec = INTERFACE_RECORDS.find((r) => r.id === 'library:@theorem/scenery')
    expect(rec).toBeDefined()
    expect(rec?.kind).toBe('library')
    if (rec?.kind === 'library') {
      expect(rec.import).toBe('@theorem/scenery')
    }
    expect(rec?.sections?.some((s) => s.body.includes('ScenerySurface') && s.body.includes('SceneryGrabHandle'))).toBe(true)
    expect(rec?.sections?.some((s) => s.body.includes('SceneryActionBar') && s.body.includes('fitSubject') && s.body.includes('surface.exclusions'))).toBe(true)
    expect(rec?.sections?.some((s) => /\bimport\b/.test(s.body) && s.body.includes('@theorem/scenery'))).toBe(true)
    expect(rec?.summary.toLowerCase()).toContain('slider')
    expect(INTERFACE_RECORDS.some((r) => r.id === 'library:@theorem/rapier')).toBe(true)
    expect(INTERFACE_RECORDS.some((r) => r.id === 'library:@theorem/three')).toBe(true)
    expect(INTERFACE_RECORDS.some((r) => r.id === 'library:@theorem/phaser')).toBe(true)
  })

  test('APP_OPERATIONS descriptions stay within the backend 1024-byte client_operation limit', () => {
    for (const op of APP_OPERATIONS) {
      expect(Buffer.byteLength(op.description, 'utf8')).toBeLessThanOrEqual(1024)
    }
    const checkOp = APP_OPERATIONS.find((op) => op.name === 'app.check')
    expect(checkOp?.description).toContain('@theorem/scenery')
  })

  test('send-recovery degradation tracker starts clean and can be inspected/cleared', () => {
    clearCapabilityDegradations()
    expect(readCapabilityDegradations()).toEqual([])
  })
})
