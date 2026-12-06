// SOURCING: bun:test over TR-04/AC-04: creating, duplicating, deleting and
// extracting are acts of the construction, not authoring structure. Each one is
// one construction revision, one undo, and one saved observation; each one names
// its target identity; a duplicate carries what it can and declares the rest; a
// delete leaves a tombstone nothing is rebound onto; an extract declares every
// relationship that touched the selection, and the definition it saves is one
// this construction can make an object of.
//
// The store at the end is the App bridge's artifacts surface over the fake of
// the backend's durable routes, as `durable.test.ts` uses it.
import { describe, expect, test } from 'bun:test'
import { backend } from '../../../../test/blocks/artifact-backend'
import { appDocumentFixture } from '../../../../test/blocks/app-documents'
import { AppDocument } from '@/lib/theorem/apps'
import { appArtifacts } from '@/lib/theorem/app-artifacts'
import { Construction } from './construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from './construction-ops'
import {
  DurableConstruction,
  constructionRun,
  reopenConstruction,
} from './durable'
import type { DurableStore } from './durable'
import { MASS_DEFINITION, massMove, massCodec } from './mass'
import type { SemanticRequest } from './operations'
import type { AnyDefinition, ComponentDefinition, ObjectRef } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-mass',
  position: '1',
  contentDigest: 'sha256:immersive-mass',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
const PAIR = { id: 'theorem.example/pair', version: '1' }

/** A scene of masses, with the construction's acts and the mass's own registered. */
function scene(ids: ReadonlyArray<string> = ['mass/a', 'mass/b']) {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  defineConstructionOperations(construction)
  for (const id of ids)
    construction.instantiate({ id, definition: MASS, args: { x: 0, y: 0 } })
  return construction
}

/** One object of a scene, by identity and definition. */
const ref = (construction: Construction, id: string): ObjectRef => {
  const instance = construction.object(id)
  if (!instance) throw new Error(`no object ${id}`)
  return { id: instance.id, definition: instance.definition }
}

/** One call, as an agent or a surface makes it. */
const call = <TArgs>(
  target: ObjectRef,
  args: TArgs,
  extra: Partial<SemanticRequest<TArgs>> = {},
) => ({ target, args, entry: 'agent', ...extra }) as SemanticRequest<TArgs>

/** `mass/b` reads `mass/a`'s position: one wire, one writer. */
function wire(construction: Construction) {
  construction.relate({
    kind: 'signal-connection',
    id: 'wire/1',
    from: { object: ref(construction, 'mass/a'), port: 'position' },
    to: { object: ref(construction, 'mass/b'), port: 'target' },
  })
}

/** A joint between the two masses. */
function spring(construction: Construction) {
  construction.relate({
    kind: 'physical-constraint',
    id: 'spring/1',
    between: [ref(construction, 'mass/a'), ref(construction, 'mass/b')],
    parameters: { length: 0.5, stiffness: 40 },
  })
}

describe('creating an object is an act (TR-04)', () => {
  test('one revision, one undo, and the identity it names', async () => {
    const construction = scene(['mass/a'])
    const before = await construction.revisions()
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.create,
      call(
        { id: 'mass/c', definition: MASS },
        {
          x: 3,
          y: -2,
        },
      ),
    )
    expect(receipt.outcome).toBe('accepted')
    expect(receipt.target.id).toBe('mass/c')
    expect(receipt.scene?.added.map((object) => object.id)).toEqual(['mass/c'])
    expect(receipt.operation.effect).toBe('construction')
    // It is here, at its definition's initial state for the arguments given.
    expect(construction.state('mass/c')).toEqual({ position: { x: 3, y: -2 } })
    expect(construction.object('mass/c')!.revision).toBe('0')
    // The construction moved, by exactly one revision.
    expect((await construction.revisions()).construction).toBe(
      String(BigInt(before.construction) + 1n),
    )
    expect((await construction.revisions()).presentation).toBe(
      before.presentation,
    )
    // One undo, and the identity it made is taken out, never handed out again.
    const undone = construction.undo()!
    expect(undone.removed.map((object) => object.id)).toEqual(['mass/c'])
    expect(construction.resolve('mass/c')).toMatchObject({
      status: 'deleted',
    })
    expect(construction.undo()).toBeUndefined()
  })

  test('a retried create is one edit, and the identity is never handed out twice', async () => {
    const construction = scene(['mass/a'])
    const once = call(
      { id: 'mass/c', definition: MASS },
      {
        x: 1,
        y: 0,
      },
    )
    const first = await construction.dispatch(CONSTRUCTION_ACTS.create, once)
    const retried = await construction.dispatch(CONSTRUCTION_ACTS.create, once)
    expect(retried.deduped).toBe(true)
    expect(retried.result?.id).toBe(first.result?.id)
    expect((await construction.revisions()).construction).toBe('1')
    // A different create for the same identity is refused, not applied.
    const second = await construction.dispatch(
      CONSTRUCTION_ACTS.create,
      call(
        { id: 'mass/c', definition: MASS },
        {
          x: 5,
          y: 5,
        },
      ),
    )
    expect(second.outcome).toBe('rejected')
    expect(second.refusal?.code).toBe('object-exists')
    expect(construction.state('mass/c')).toEqual({ position: { x: 1, y: 0 } })
  })

  test('a definition this construction does not have is refused, and nothing is made', async () => {
    const construction = scene(['mass/a'])
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.create,
      call({ id: 'mass/c', definition: { id: MASS.id, version: '9' } }, {}),
    )
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('unknown-definition-version')
    expect(construction.object('mass/c')).toBeUndefined()
  })

  test('an object owns its state slot: a second object cannot share one', () => {
    const construction = scene(['mass/a'])
    expect(() =>
      construction.instantiate({
        id: 'mass/c',
        definition: MASS,
        slot: 'object/mass/a',
      }),
    ).toThrow(/slot/)
    expect(construction.slotOwner('object/mass/a')).toBe('mass/a')
  })
})

describe('duplicating an object (TR-04)', () => {
  test('copies the state and the wire it read, and declares what it could not carry', async () => {
    const construction = scene()
    wire(construction)
    spring(construction)
    await construction.dispatch(
      'mass.move',
      call(ref(construction, 'mass/b'), { x: 2, y: 1 }),
    )
    // `mass/b` is the reader: its copy reads the same wire, so the wire it
    // depends on is carried rather than invented.
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.duplicate,
      call(
        { id: 'mass/c', definition: MASS },
        { from: ref(construction, 'mass/b') },
      ),
    )
    expect(receipt.outcome).toBe('accepted')
    expect(construction.state('mass/c')).toEqual({ position: { x: 2, y: 1 } })
    expect(construction.object('mass/c')!.revision).toBe('0')
    // The copy reads what the source read: one connection into its own input.
    expect(construction.connections()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'wire/mass/c/target',
          to: { object: ref(construction, 'mass/c'), port: 'target' },
        }),
      ]),
    )
    // The joint it was part of is not copied, and it says so.
    expect(receipt.scene?.declared.map((declared) => declared.code)).toContain(
      'constraint-names-bodies',
    )
    expect(construction.constraints()).toHaveLength(1)
    // Independent: moving the copy moves nothing else, and the reverse holds.
    await construction.dispatch(
      'mass.move',
      call(ref(construction, 'mass/c'), { x: -1, y: 0 }),
    )
    expect(construction.state('mass/b')).toEqual({ position: { x: 2, y: 1 } })
    await construction.dispatch(
      'mass.move',
      call(ref(construction, 'mass/b'), { x: 0, y: 4 }),
    )
    expect(construction.state('mass/c')).toEqual({ position: { x: -1, y: 0 } })
  })

  test('the output side is declared, never wired a second time', async () => {
    const construction = scene()
    wire(construction)
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.duplicate,
      call(
        { id: 'mass/c', definition: MASS },
        { from: ref(construction, 'mass/a') },
      ),
    )
    expect(receipt.outcome).toBe('accepted')
    expect(receipt.scene?.declared.map((declared) => declared.code)).toContain(
      'output-wire-not-carried',
    )
    // One writer for `mass/b`'s target: the copy did not add a second one.
    expect(
      construction.connections().filter((held) => held.to.port === 'target'),
    ).toHaveLength(1)
    expect(construction.undo()!.removed.map((object) => object.id)).toEqual([
      'mass/c',
    ])
  })
})

describe('deleting an object (TR-04)', () => {
  test('leaves a tombstone and takes the wires it named, and undo puts both back', async () => {
    const construction = scene()
    wire(construction)
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(ref(construction, 'mass/a'), {}),
    )
    expect(receipt.outcome).toBe('accepted')
    expect(receipt.scene?.retired.map((object) => object.id)).toEqual([
      'mass/a',
    ])
    expect(
      receipt.scene?.removed.map(
        (removed) => removed.kind === 'signal-connection' && removed.id,
      ),
    ).toEqual(['wire/1'])
    // The identity resolves as deleted, and nothing holds its place.
    expect(construction.resolve('mass/a')).toMatchObject({
      status: 'deleted',
      tombstone: { object: { id: 'mass/a' }, revision: '0', at: '1' },
    })
    expect(construction.connections()).toEqual([])
    const forIt = await construction.dispatch(
      'mass.move',
      call(ref(construction, 'mass/b'), { x: 1, y: 0 }),
    )
    expect(forIt.outcome).toBe('accepted')
    const call1 = await construction.dispatch(
      'mass.move',
      call(ref(construction, 'mass/b'), { x: 2, y: 0 }),
    )
    expect(call1.outcome).toBe('accepted')
    // An undo restores the object at a new revision, with its wire.
    const undone = construction.undo()!
    expect(undone.operation.name).toBe('mass.move')
    construction.undo()
    const restored = construction.undo()!
    expect(restored.operation.name).toBe(CONSTRUCTION_ACTS.delete)
    expect(restored.returned.map((object) => object.id)).toEqual(['mass/a'])
    expect(construction.object('mass/a')!.revision).toBe('1')
    expect(construction.connections()).toHaveLength(1)
    expect(construction.resolve('mass/a').status).toBe('held')
  })

  test('a call for a deleted object is answered as deleted, not as another object', async () => {
    const construction = scene()
    const a = ref(construction, 'mass/a')
    await construction.dispatch(CONSTRUCTION_ACTS.delete, call(a, {}))
    const receipt = await construction.dispatch(
      'mass.move',
      call(a, { x: 1, y: 0 }),
    )
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('deleted-target')
    expect(receipt.refusal?.message).toContain('taken out')
    // …and its identity is not free: a create of it is refused.
    const again = await construction.dispatch(
      CONSTRUCTION_ACTS.create,
      call({ id: 'mass/a', definition: MASS }, {}),
    )
    expect(again.outcome).toBe('rejected')
    expect(again.refusal?.code).toBe('object-exists')
  })

  test('a delete whose revision moved is superseded; a second one is already deleted', async () => {
    const construction = scene()
    const a = ref(construction, 'mass/a')
    await construction.dispatch('mass.move', call(a, { x: 1, y: 0 }))
    const stale = await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(a, {}, { expectedRevision: '0' }),
    )
    expect(stale.outcome).toBe('superseded')
    expect(stale.refusal?.code).toBe('stale-revision')
    expect(construction.object('mass/a')).toBeDefined()
    const fresh = await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(a, {}, { expectedRevision: '1' }),
    )
    expect(fresh.outcome).toBe('accepted')
    const twice = await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(a, {}),
    )
    expect(twice.outcome).toBe('rejected')
    expect(twice.refusal?.code).toBe('deleted-target')
  })
})

describe('extracting a selection (TR-04)', () => {
  test('saves a definition with its closure, and every relationship that touched it', async () => {
    const construction = scene()
    wire(construction)
    spring(construction)
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.extract,
      call(ref(construction, 'mass/a'), {
        definition: PAIR,
        members: [ref(construction, 'mass/a'), ref(construction, 'mass/b')],
      }),
    )
    expect(receipt.outcome).toBe('accepted')
    expect(receipt.scene?.defined).toEqual([PAIR])
    const [declaration] = construction.extracted()
    expect(declaration).toMatchObject({
      id: PAIR.id,
      version: PAIR.version,
      // Cut at the revision the scene was at when the act read it.
      at: '0',
      members: [
        { id: 'mass/a', definition: MASS },
        { id: 'mass/b', definition: MASS },
      ],
      dependencies: { definitions: [MASS] },
    })
    // Interior wiring and an interior joint are named, not dropped.
    expect(declaration!.external.map((external) => external.code)).toEqual(
      expect.arrayContaining(['interior-wire', 'interior-constraint']),
    )
    // It is a definition this construction can make an object of, at once.
    const created = await construction.dispatch(
      CONSTRUCTION_ACTS.create,
      call({ id: 'pair/1', definition: PAIR }, {}),
    )
    expect(created.outcome).toBe('accepted')
    expect(construction.state('pair/1')).toEqual({
      members: {
        'mass/a': { position: { x: 0, y: 0 } },
        'mass/b': { position: { x: 0, y: 0 } },
      },
    })
    // The compound definition says it declares no operations of its own.
    expect(construction.definition(PAIR.id)!.operations).toEqual([])
    expect(construction.definition(PAIR.id)!.dependencies.definitions).toEqual([
      MASS,
    ])
  })

  test('a wire crossing the boundary becomes a port the definition needs, declared', async () => {
    const construction = scene()
    wire(construction)
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.extract,
      call(ref(construction, 'mass/b'), {
        definition: PAIR,
        members: [ref(construction, 'mass/b')],
      }),
    )
    expect(receipt.outcome).toBe('accepted')
    const [declaration] = construction.extracted()
    expect(declaration!.ports.map((port) => port.id)).toEqual(['mass/b/target'])
    expect(declaration!.ports[0]).toMatchObject({ direction: 'in' })
    expect(declaration!.external[0]).toMatchObject({
      carriedBy: 'port',
      code: 'required-input',
    })
    expect(declaration!.external[0]!.reason).toContain('mass/a')
    // The scene keeps its wire: extracting copies structure, it does not cut.
    expect(construction.connections()).toHaveLength(1)
  })

  test('a definition that would need itself is refused, with the path', async () => {
    // A definition whose declared needs name the definition being saved.
    const chain: ComponentDefinition<{ at: number }> = {
      id: 'theorem.example/chain',
      version: '1',
      state: {
        schema: 'theorem.example/chain-state',
        codec: {
          name: 'theorem.example/chain',
          version: '1',
          encode: (state) => ({ at: state.at }),
          decode: (encoded) => ({ at: (encoded as { at: number }).at }),
        },
      },
      operations: [],
      ports: [],
      dependencies: { definitions: [PAIR] },
      initial: () => ({ at: 0 }),
    }
    const construction = new Construction({
      definitions: [MASS_DEFINITION, chain],
      source,
    })
    defineConstructionOperations(construction)
    construction.instantiate({
      id: 'chain/1',
      definition: { id: chain.id, version: '1' },
    })
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.extract,
      call(ref(construction, 'chain/1'), {
        definition: PAIR,
        members: [ref(construction, 'chain/1')],
      }),
    )
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('dependency-cycle')
    expect(receipt.refusal?.message).toContain(PAIR.id)
    expect(construction.extracted()).toEqual([])
  })

  test('an extract of an object it was not given is refused', async () => {
    const construction = scene()
    const receipt = await construction.dispatch(
      CONSTRUCTION_ACTS.extract,
      call(ref(construction, 'mass/a'), {
        definition: PAIR,
        members: [ref(construction, 'mass/b')],
      }),
    )
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('wrong-target')
  })
})

describe('what a definition change affects (TR-04)', () => {
  test('records its dependents and whether they can read what they wrote', () => {
    const construction = scene()
    const sameShape: AnyDefinition = {
      ...MASS_DEFINITION,
      version: '2',
      state: {
        schema: MASS_DEFINITION.state.schema,
        codec: { ...massCodec, version: '2' },
      },
    }
    const bare = construction.impact(sameShape)
    expect(bare.dependents.objects.map((object) => object.id)).toEqual([
      'mass/a',
      'mass/b',
    ])
    expect(bare.compatibility).toMatchObject({
      compatible: false,
      code: 'no-migration',
    })
    const stepped = {
      ...sameShape,
      state: {
        ...sameShape.state,
        codec: {
          ...massCodec,
          version: '2',
          migrations: [
            { from: '1', to: '2', migrate: (value: unknown) => value },
          ],
        },
      },
    }
    expect(construction.impact(stepped).compatibility).toMatchObject({
      compatible: true,
      steps: 1,
    })
    // Nothing was replaced: what is in use is still the definition in use.
    expect(construction.definition(MASS.id)!.version).toBe('1')
  })
})

describe('the acts are durable (TR-04, TR-16)', () => {
  test('a deletion and an extract are what a reopen finds', async () => {
    const fixture = await appDocumentFixture()
    const snapshot = await new AppDocument(
      'app-document',
      fixture.api,
      fixture.change,
    ).load()
    const fake = backend()
    const store: DurableStore = appArtifacts(snapshot, fake.store)

    const construction = scene()
    wire(construction)
    await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(ref(construction, 'mass/a'), {}),
    )
    await construction.dispatch(
      CONSTRUCTION_ACTS.extract,
      call(ref(construction, 'mass/b'), {
        definition: PAIR,
        members: [ref(construction, 'mass/b')],
      }),
    )
    const durable = new DurableConstruction({
      construction,
      store,
      artifact: 'immersive-mass',
    })
    await durable.saved()
    durable.dispose()

    const reopened = await reopenConstruction({
      store,
      runId: constructionRun({ artifact: 'immersive-mass' }).id,
      definitions: [MASS_DEFINITION],
      source,
    })
    expect(reopened.status).toBe('opened')
    if (reopened.status !== 'opened') return
    const opened = reopened.construction
    // The deletion is here: the identity is a tombstone, not a free slot.
    expect(opened.resolve('mass/a')).toMatchObject({ status: 'deleted' })
    expect(() =>
      opened.instantiate({ id: 'mass/a', definition: MASS }),
    ).toThrow()
    // The saved definition is here, and is the definition it was declared as.
    expect(opened.extracted()).toHaveLength(1)
    expect(opened.definition(PAIR.id)!.dependencies.definitions).toEqual([MASS])
    // The scene is at the revision it was written at, not one behind it.
    expect(opened.revision).toBe(construction.revision)
  })
})
