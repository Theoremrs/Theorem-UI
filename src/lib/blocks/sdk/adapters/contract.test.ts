// The contract two adapters are written against (DR-02): what a renderer may know
// of the model, and how an adapter says which capabilities it keeps. Both are
// small on purpose — a seam an adapter cannot widen on its own.
import { describe, expect, test } from 'bun:test'
import { Construction } from '../construction'
import { MASS_DEFINITION, massMove } from '../mass'
import { Refused } from '../refusal'
import { librarySources } from '../../app-library-sources'
import { keeps, modelView, objectAnchor, requireCapability } from './contract'
import type { ModelView } from './contract'
import { RAPIER_CAPABILITIES, RAPIER_ENGINE } from './rapier'

const source = {
  kind: 'document' as const,
  documentId: 'contract',
  position: '1',
  contentDigest: 'sha256:contract',
}

const scene = () => {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  construction.instantiate({
    id: 'mass/a',
    definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
    args: { x: 1, y: 1 },
  })
  return construction
}

describe('what an adapter may read', () => {
  test("is the construction's own reads, and nothing that writes", async () => {
    const construction = scene()
    const view = modelView(construction)
    expect(Object.keys(view).sort()).toEqual([
      'definition',
      'object',
      'objects',
      'revision',
      'state',
      'subscribe',
    ])
    // What it answers is the construction's answer, now — not a copy taken once.
    expect(view.revision).toBe('0')
    expect(view.object('mass/a')?.id).toBe('mass/a')
    expect((view.state('mass/a') as { position: unknown }).position).toEqual({
      x: 1,
      y: 1,
    })
    expect(view.definition(MASS_DEFINITION.id)?.version).toBe('1')

    // A write reaches the construction, and the view shows it: there is one
    // state, and the view is a window on it.
    let told = 0
    const stop = view.subscribe(() => {
      told++
    })
    await construction.dispatch('mass.move', {
      target: {
        id: 'mass/a',
        definition: { id: MASS_DEFINITION.id, version: '1' },
      },
      args: { x: 2, y: 2 },
      entry: 'pointer',
    })
    stop()
    expect(told).toBe(1)
    expect(view.revision).toBe('1')
    expect((view.state('mass/a') as { position: unknown }).position).toEqual({
      x: 2,
      y: 2,
    })
  })

  test('a construction is that shape already, so the narrowing is the interface', () => {
    // Compile-time, and the reason `modelView` exists: the *type* an adapter is
    // handed is what keeps a writer out of its hands at runtime, because the
    // object it is handed carries no writer.
    const structural: ModelView = scene()
    expect(typeof structural.objects).toBe('function')
  })
})

describe('what an adapter says it keeps', () => {
  test('refuses a capability it does not claim, naming what it does', () => {
    for (const capability of RAPIER_CAPABILITIES)
      expect(keeps(RAPIER_ENGINE, capability)).toBe(true)
    expect(keeps(RAPIER_ENGINE, 'replay')).toBe(false)
    let refused: unknown
    try {
      requireCapability(RAPIER_ENGINE, 'replay')
    } catch (error) {
      refused = error
    }
    expect(refused).toBeInstanceOf(Refused)
    expect((refused as Refused).code).toBe('unsupported-capability')
    expect((refused as Refused).message).toContain('step, inspect')
  })

  test("names an object's anchor by its identity, in every renderer", () => {
    expect(objectAnchor('mass/a')).toBe('object:mass/a')
    expect(objectAnchor('mass/a')).not.toBe(objectAnchor('mass/b'))
  })
})

describe('where the engine libraries are allowed to be', () => {
  test('the SDK served to App builds carries the contract and none of them', () => {
    // `@theorem/sdk` is served as source, so a library a renderer needs would
    // become a dependency of every App that imports the SDK. The CONTRACT the
    // two adapters share names no engine and is served and exported; the three
    // adapters that do name one are in neither the served module map nor the
    // entry — the same rule that confines `fflate` to `package/zip.ts`.
    const served = librarySources['@theorem/sdk']
    expect(served).toBeDefined()
    const files = Object.keys(served ?? {})
    expect(files).toContain('adapters/contract.ts')
    const engines = /from '(three|phaser|@dimforge\/rapier2d-compat)'/
    const leaky = Object.entries(served ?? {})
      .filter(([, source]) => engines.test(source))
      .map(([file]) => file)
    expect(leaky).toEqual([])
    for (const adapter of ['rapier.ts', 'three.ts', 'phaser.ts'])
      expect({
        adapter,
        served: files.includes(`adapters/${adapter}`),
      }).toEqual({ adapter, served: false })
  })
})
