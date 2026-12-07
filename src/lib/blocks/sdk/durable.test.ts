// SOURCING: bun:test over TR-16/AC-16 (the subset this work package owes): an
// acknowledged save is what a reopen recovers outside the original page, a
// pending or failed write never claims to be acknowledged, and an older state is
// migrated on the way back in without the store being touched.
//
// The store is the App bridge's own artifacts surface over the fake of the
// backend's durable routes (test/blocks/artifact-backend.ts): bytes before
// records, chunks in order from index 0, immutable runs.
import { describe, expect, test } from 'bun:test'
import { backend } from '../../../../test/blocks/artifact-backend'
import { appDocumentFixture } from '../../../../test/blocks/app-documents'
import { AppDocument } from '@/lib/theorem/apps'
import { appArtifacts } from '@/lib/theorem/app-artifacts'
import { Construction } from './construction'
import {
  DurableConstruction,
  constructionRun,
  reopenConstruction,
} from './durable'
import type { DurableStore } from './durable'
import { MASS_DEFINITION, massMove } from './mass'
import { startScene } from '@/stories/fixtures/immersive-artifact'
import type { StateCodec } from './codec'
import type { SemanticOperation } from './operations'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-mass',
  position: '1',
  contentDigest: 'sha256:immersive-mass',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
const ARTIFACT = 'immersive-mass'

/** The App bridge's artifacts surface, as the store this layer commits through. */
async function durableStore(): Promise<{
  store: DurableStore
  fake: ReturnType<typeof backend>
}> {
  const fixture = await appDocumentFixture()
  const snapshot = await new AppDocument(
    'app-document',
    fixture.api,
    fixture.change,
  ).load()
  const fake = backend()
  const store: DurableStore = appArtifacts(snapshot, fake.store)
  return { store, fake }
}

function scene() {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  construction.instantiate({ id: 'mass/a', definition: MASS })
  return construction
}

const move = (construction: Construction, x: number, y: number) =>
  construction.dispatch('mass.move', {
    target: { id: 'mass/a', definition: MASS },
    args: { x, y },
    entry: 'agent',
  })

/** One pointer event, as a browser sends it. */
const pointer = (type: string, at: { x: number; y: number }) =>
  new PointerEvent(type, {
    clientX: at.x,
    clientY: at.y,
    pointerId: 1,
    button: 0,
    bubbles: true,
    cancelable: true,
  })

describe('an acknowledged save (TR-16)', () => {
  test('a pointer drag, saved and reopened, is the place the page left', async () => {
    const { store } = await durableStore()
    // The reference scene, driven the way a person drives it.
    const live = startScene()
    const surface = document.createElement('div')
    document.body.append(surface)
    const drag = live.drag(surface)
    surface.dispatchEvent(pointer('pointerdown', { x: 0, y: 0 }))
    surface.dispatchEvent(pointer('pointermove', { x: 60, y: -40 }))
    surface.dispatchEvent(pointer('pointermove', { x: 100, y: -200 }))
    surface.dispatchEvent(pointer('pointerup', { x: 100, y: -200 }))
    await drag.settled()
    drag.stop()
    surface.remove()
    expect(live.state()).toEqual({ position: { x: 1, y: 2 } })

    const durable = new DurableConstruction({
      construction: live.construction,
      store,
      artifact: 'immersive-mass',
    })
    // The edit saved itself at the boundary; asking again writes nothing new.
    await durable.saved()
    expect(durable.status).toBe('committed')
    durable.dispose()

    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: 'immersive-mass' }).id,
      definitions: [MASS_DEFINITION],
      register: (opened) => void opened.define(massMove),
      source,
    })
    expect(reopened.status).toBe('opened')
    if (reopened.status !== 'opened') return
    expect(reopened.construction.state('mass/a')).toEqual({
      position: { x: 1, y: 2 },
    })
    expect(reopened.construction.object('mass/a')!.id).toBe('mass/a')
  })

  test('is what a reopen outside the original page recovers', async () => {
    const { store } = await durableStore()
    const construction = scene()
    const durable = new DurableConstruction({
      construction,
      store,
      artifact: ARTIFACT,
    })
    await move(construction, 2, -1)
    await move(construction, 3, -1)
    const receipt = await durable.commit()
    expect(receipt.status).toBe('committed')
    expect(receipt.revision).toBe('2')
    expect(durable.status).toBe('committed')
    durable.dispose()

    // The page is gone: nothing of the construction is left but the store.
    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [MASS_DEFINITION],
      register: (opened) => void opened.define(massMove),
      source,
    })
    expect(reopened.status).toBe('opened')
    if (reopened.status !== 'opened') return
    expect(reopened.construction.state('mass/a')).toEqual({
      position: { x: 3, y: -1 },
    })
    expect(reopened.construction.object('mass/a')!.revision).toBe('2')
    expect(reopened.at.time).toBe('2')
    expect(reopened.migrations).toEqual([])
    // The recovered construction is a working one: its next act is a new edit,
    // and its operation still refuses what is out of range.
    const next = await reopened.construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 4, y: 0 },
      entry: 'pointer',
    })
    expect(next.outcome).toBe('accepted')
    expect(next.revision).toBe('3')
    // And the log goes on where the last page left it: the reopened scene's own
    // saves continue the same run, and a second reopen reads the newer state.
    const again = new DurableConstruction({
      construction: reopened.construction,
      store,
      artifact: ARTIFACT,
      resume: reopened.resume,
    })
    expect(reopened.resume.observations).toBe('3')
    const continued = await again.commit()
    expect(continued.at.index).toBe('3')
    const third = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [MASS_DEFINITION],
      register: (opened) => void opened.define(massMove),
      source,
    })
    expect(
      third.status === 'opened' && third.construction.state('mass/a'),
    ).toEqual({
      position: { x: 4, y: 0 },
    })
  })

  test('writes one observation per edit, and none for what changed nothing', async () => {
    const { store, fake } = await durableStore()
    const construction = scene()
    const durable = new DurableConstruction({
      construction,
      store,
      artifact: ARTIFACT,
    })
    await durable.saved()
    // The scene as it opened is the log's first observation…
    expect(fake.chunks).toHaveLength(1)
    await move(construction, 1, 0)
    await durable.commit()
    expect(await durable.commit()).toMatchObject({ revision: '1' })
    // …then one per edit, and none for what changed nothing.
    expect(fake.chunks).toHaveLength(2)
    await move(construction, 1, 1)
    await durable.commit()
    expect(fake.chunks).toHaveLength(3)
    // A refused call is not an edit, so it is not written either.
    await move(construction, 99, 0)
    await durable.commit()
    expect(fake.chunks).toHaveLength(3)
    durable.dispose()
  })

  test('a failed write leaves the last acknowledged revision named, and a retry recovers', async () => {
    const { store } = await durableStore()
    const construction = scene()
    let failing = false
    let failures = 0
    // A store that loses one answer, the way a dropped connection does.
    const flaky: DurableStore = {
      record: async (run, domain, observations) => {
        if (!failing) return store.record(run, domain, observations)
        failures += 1
        throw new Error('the connection went away')
      },
      run: (id) => store.run(id),
    }
    const durable = new DurableConstruction({
      construction,
      store: flaky,
      artifact: ARTIFACT,
    })
    await move(construction, 2, 2)
    const kept = await durable.commit()
    expect(kept.revision).toBe('1')
    failing = true
    await move(construction, 5, 5)
    // The edit's own save runs on its own, and fails: nothing is claimed.
    await durable.saved()
    expect(failures).toBe(1)
    expect(durable.status).toBe('failed')
    await expect(durable.commit()).rejects.toThrow('the connection went away')
    expect(failures).toBe(2)
    expect(durable.status).toBe('failed')
    // The acknowledged revision is still the one the store has, not the edit
    // that never landed.
    expect(durable.acknowledged).toBe('1')
    failing = false
    const retried = await durable.commit()
    expect(retried.revision).toBe('2')
    expect(durable.status).toBe('committed')
    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [MASS_DEFINITION],
      source,
    })
    expect(
      reopened.status === 'opened' && reopened.construction.state('mass/a'),
    ).toEqual({
      position: { x: 5, y: 5 },
    })
    durable.dispose()
  })

  test('an older codec version is migrated on the way back in', async () => {
    const { store } = await durableStore()
    // Written when the mass had only an x: version 1 of this scene's codec.
    const flat: StateCodec<{ x: number }> = {
      name: 'theorem.test/flat-mass',
      version: '1',
      encode: (state) => ({ x: state.x }),
      decode: (encoded) => ({ x: (encoded as { x: number }).x }),
    }
    const flatDefinition = {
      ...MASS_DEFINITION,
      id: 'theorem.test/flat-mass',
      operations: ['mass.slide'],
      state: { schema: 'theorem.test/flat-mass-state', codec: flat },
      initial: () => ({ x: 0 }),
    }
    const construction = new Construction({
      definitions: [flatDefinition],
      source,
    })
    const slide: SemanticOperation<{ x: number }> = {
      name: 'mass.slide',
      version: '1',
      summary: 'Slides the mass along x.',
      effect: 'construction',
      target: flatDefinition.id,
      units: { x: 'm' },
      input: { type: 'object' },
      output: { type: 'object' },
      reproducibility: 'deterministic',
      recovery: ['rerun'],
      run: (call) => ({ state: { x: call.args.x } }),
    }
    construction.define(slide)
    construction.instantiate({
      id: 'mass/a',
      definition: { id: flatDefinition.id, version: '1' },
    })
    const slid = await construction.dispatch('mass.slide', {
      target: {
        id: 'mass/a',
        definition: { id: flatDefinition.id, version: '1' },
      },
      args: { x: 4 },
      entry: 'agent',
    })
    expect(slid.outcome).toBe('accepted')
    await new DurableConstruction({
      construction,
      store,
      artifact: ARTIFACT,
    }).commit()

    // Read now by version 2, which gives the mass a second coordinate.
    const plane: StateCodec<{ x: number; y: number }> = {
      name: 'theorem.test/flat-mass',
      version: '2',
      encode: (state) => ({ x: state.x, y: state.y }),
      decode: (encoded) => {
        const held = encoded as { x: number; y: number }
        if (typeof held.y !== 'number') throw new Error('no y')
        return { x: held.x, y: held.y }
      },
      migrations: [
        {
          from: '1',
          to: '2',
          migrate: (encoded) => ({ ...(encoded as { x: number }), y: 0 }),
        },
      ],
    }
    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [
        {
          ...flatDefinition,
          version: '2',
          state: { schema: 'theorem.test/flat-mass-state', codec: plane },
        },
      ],
      source,
    })
    expect(reopened.status).toBe('opened')
    if (reopened.status !== 'opened') return
    expect(reopened.construction.state('mass/a')).toEqual({ x: 4, y: 0 })
    expect(reopened.migrations).toEqual([
      { object: 'mass/a', from: '1', to: '2' },
    ])
  })

  test('a state a codec cannot migrate is refused, and the store is untouched', async () => {
    const { store, fake } = await durableStore()
    const construction = scene()
    await move(construction, 7, 7)
    await new DurableConstruction({
      construction,
      store,
      artifact: ARTIFACT,
    }).commit()
    const chunks = JSON.stringify(fake.chunks)
    const blobs = [...fake.blobs.keys()].sort()

    const refusing: StateCodec<unknown> = {
      name: MASS_DEFINITION.state.codec.name,
      version: '9',
      encode: (state) => state,
      decode: (encoded) => encoded,
      migrations: [
        {
          from: '1',
          to: '9',
          migrate: () => {
            throw new Error('this state cannot become a version 9 mass')
          },
        },
      ],
    }
    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [
        {
          ...MASS_DEFINITION,
          state: { schema: MASS_DEFINITION.state.schema, codec: refusing },
        },
      ],
      source,
    })
    expect(reopened.status).toBe('refused')
    if (reopened.status !== 'refused') return
    expect(reopened.reason.code).toBe('migration-failed')
    expect(reopened.reason.message).toContain('cannot become a version 9 mass')
    // Reading wrote nothing: same chunks, same blobs.
    expect(JSON.stringify(fake.chunks)).toBe(chunks)
    expect([...fake.blobs.keys()].sort()).toEqual(blobs)
  })

  test('a definition the artifact no longer has is named, not dropped', async () => {
    const { store } = await durableStore()
    const construction = scene()
    await move(construction, 1, 1)
    await new DurableConstruction({
      construction,
      store,
      artifact: ARTIFACT,
    }).commit()
    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [],
      source,
    })
    expect(reopened.status).toBe('refused')
    if (reopened.status !== 'refused') return
    expect(reopened.reason.code).toBe('unknown-definition')
    expect(reopened.reason.message).toContain(MASS_DEFINITION.id)
  })

  test('the state a reopen reads is the one its digest names', async () => {
    const { store } = await durableStore()
    const construction = scene()
    await move(construction, 3, 3)
    await new DurableConstruction({
      construction,
      store,
      artifact: ARTIFACT,
    }).commit()
    // A store whose state does not match the digest it kept.
    const lying: DurableStore = {
      record: store.record,
      run: async (id) => {
        const held = await store.run(id)
        return {
          ...held,
          observations: held.observations.map((observation) => ({
            ...observation,
            state: observation.state?.replace('"x":3', '"x":8'),
          })),
        }
      },
    }
    const reopened = await reopenConstruction({
      store: lying,
      runId: constructionRun({ artifact: ARTIFACT }).id,
      definitions: [MASS_DEFINITION],
      source,
    })
    expect(reopened.status).toBe('refused')
    if (reopened.status !== 'refused') return
    expect(reopened.reason.code).toBe('state-mismatch')
  })
})
