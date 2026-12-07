// SOURCING: bun:test over TR-02/AC-02: pointer, keyboard and agent calls reach
// the same semantic operation, give the same domain value and the same result
// reference, and get the same refusal out of range; a conditional update that
// lost is superseded; a retried call is one edit.
import { describe, expect, test } from 'bun:test'
import { Construction } from './construction'
import { MASS_BOUNDS, MASS_DEFINITION, massMove } from './mass'
import type { Entry, SemanticOperation } from './operations'
import { refuse } from './refusal'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-scene',
  position: '1',
  contentDigest: 'sha256:scene',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

function scene() {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  construction.instantiate({
    id: 'mass/a',
    definition: MASS,
    args: { x: 0, y: 0 },
  })
  return construction
}

/** The place a call moves the mass to, whichever way it was asked for. */
const move = (construction: Construction, entry: Entry, x: number, y: number) =>
  construction.dispatch('mass.move', {
    target: { id: 'mass/a', definition: MASS },
    args: { x, y },
    entry,
  })

describe('one semantic operation (TR-02)', () => {
  test('pointer, keyboard and agent reach it, and give the same domain value', async () => {
    const entries: ReadonlyArray<Entry> = ['pointer', 'keyboard', 'agent']
    const results: Array<Awaited<ReturnType<typeof move>>> = []
    const states: Array<unknown> = []
    for (const entry of entries) {
      const construction = scene()
      results.push(await move(construction, entry, 3, -1))
      states.push(construction.state('mass/a'))
    }
    for (const receipt of results) {
      expect(receipt.outcome).toBe('accepted')
      expect(receipt.operation.name).toBe('mass.move')
      expect(receipt.operation.effect).toBe('construction')
    }
    // One operation, one meaning: the same domain value and the same result
    // reference under the artifact store's own key, so the entry path is not
    // part of what was done.
    expect(states).toEqual([
      { position: { x: 3, y: -1 } },
      { position: { x: 3, y: -1 } },
      { position: { x: 3, y: -1 } },
    ])
    expect(new Set(results.map((receipt) => receipt.result?.id)).size).toBe(1)
    const provenance = results[0]!.result?.provenance
    expect(provenance?.kind === 'computed' && provenance.operation?.name).toBe(
      'mass.move',
    )
    // The entries are told apart in the record, and reach one operation.
    expect(results.map((receipt) => receipt.entry)).toEqual([...entries])
  })

  test('out of range is refused through every entry, with the bound named in metres', async () => {
    for (const entry of [
      'pointer',
      'keyboard',
      'precision',
      'agent',
    ] as const) {
      const construction = scene()
      const receipt = await move(construction, entry, MASS_BOUNDS + 1, 0)
      expect(receipt.outcome).toBe('rejected')
      expect(receipt.refusal).toMatchObject({
        code: 'out-of-range',
        detail: {
          argument: 'x',
          value: MASS_BOUNDS + 1,
          min: -MASS_BOUNDS,
          max: MASS_BOUNDS,
          unit: 'm',
        },
      })
      expect(receipt.refusal?.message).toContain('m')
      expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
      expect(construction.object('mass/a')!.revision).toBe('0')
    }
  })

  test('a value that is not a number is out of range, never clamped', async () => {
    const construction = scene()
    const receipt = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: Number.NaN, y: 0 },
      entry: 'precision',
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('out-of-range')
    expect(receipt.refusal?.message).toContain('not a number')
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
  })

  test('a conditional update whose revision has moved is superseded, not applied', async () => {
    const construction = scene()
    const first = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 1, y: 0 },
      entry: 'pointer',
      expectedRevision: '0',
    })
    expect(first.outcome).toBe('accepted')
    const late = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 5, y: 0 },
      entry: 'agent',
      // The revision it saw before the person moved the mass.
      expectedRevision: '0',
    })
    expect(late.outcome).toBe('superseded')
    expect(late.refusal).toMatchObject({
      code: 'stale-revision',
      detail: { expected: '0', revision: '1' },
    })
    expect(construction.state('mass/a')).toEqual({ position: { x: 1, y: 0 } })
  })

  test('a call the domain refuses is a receipt, not a thrown error', async () => {
    const guarded: SemanticOperation<{ x: number; y: number }> = {
      ...massMove,
      name: 'mass.place',
      // A constraint only the domain knows: the mass may not sit exactly on the
      // origin. It refuses rather than clamping.
      run: (call) => {
        if (call.args.x === 0 && call.args.y === 0)
          throw refuse('occupied', 'The origin is taken.')
        return { state: { position: { x: call.args.x, y: call.args.y } } }
      },
    }
    const construction = new Construction({
      definitions: [
        { ...MASS_DEFINITION, operations: ['mass.move', 'mass.place'] },
      ],
      source,
    })
    construction.define(massMove)
    construction.define(guarded)
    construction.instantiate({ id: 'mass/a', definition: MASS })
    const receipt = await construction.dispatch('mass.place', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 0, y: 0 },
      entry: 'agent',
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('occupied')
    expect(construction.object('mass/a')!.revision).toBe('0')
  })

  test('a retried call is one edit while nothing has changed, and a new one after', async () => {
    const construction = scene()
    const first = await move(construction, 'pointer', 2, 2)
    const retried = await move(construction, 'pointer', 2, 2)
    expect(retried.deduped).toBe(true)
    expect(retried.revision).toBe(first.revision)
    expect(construction.object('mass/a')!.revision).toBe('1')
    expect(construction.undo()).toMatchObject({
      operation: { name: 'mass.move' },
    })
    expect(construction.undo()).toBeUndefined()
    // Once the mass has moved, the same call is a new edit: the state it acts on
    // is what makes it mean something.
    await move(construction, 'keyboard', 4, 4)
    const again = await move(construction, 'pointer', 2, 2)
    expect(again.deduped).toBeUndefined()
    expect(again.outcome).toBe('accepted')
    // 1 the first move, 2 the undo, 3 the keyboard move, 4 this one.
    expect(again.revision).toBe('4')
  })

  test('a call that names another definition version lands nowhere', async () => {
    const construction = scene()
    const receipt = await construction.dispatch('mass.move', {
      target: {
        id: 'mass/a',
        definition: { id: MASS_DEFINITION.id, version: '2' },
      },
      args: { x: 1, y: 1 },
      entry: 'agent',
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('target-moved')
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
  })

  test('an operation the definition does not declare cannot act on it', async () => {
    const construction = new Construction({
      definitions: [{ ...MASS_DEFINITION, operations: [] }],
      source,
    })
    construction.define(massMove)
    construction.instantiate({ id: 'mass/a', definition: MASS })
    const receipt = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 1, y: 1 },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('undeclared-operation')
  })

  test('discovery answers what an agent may call, with its effect and units', () => {
    const construction = scene()
    const listed = construction.operations.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      name: 'mass.move',
      effect: 'construction',
      target: MASS_DEFINITION.id,
      units: { x: 'm', y: 'm' },
    })
  })

  test('a preview is what the call would make, and changes nothing', async () => {
    const construction = scene()
    const preview = await construction.preview('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 2.5, y: 1 },
      entry: 'pointer',
    })
    expect(preview).toEqual({
      accepted: true,
      state: { position: { x: 2.5, y: 1 } },
    })
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
    expect(construction.object('mass/a')!.revision).toBe('0')
    const refused = await construction.preview('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 99, y: 0 },
      entry: 'pointer',
    })
    expect(refused).toMatchObject({
      accepted: false,
      refusal: { code: 'out-of-range' },
    })
  })

  test('an unregistered operation and a non-semantic one are told apart', async () => {
    const construction = scene()
    const missing = await construction.dispatch('mass.fly', {
      target: { id: 'mass/a', definition: MASS },
      args: {},
      entry: 'agent',
    })
    expect(missing.refusal?.code).toBe('unknown-operation')
    expect(missing.operation).toEqual({ name: 'mass.fly' })
    // An artifact's ordinary operation is discoverable, and is not actable on an
    // object: it says so instead of pretending.
    construction.operations.define({
      name: 'report.energy',
      version: '1',
      summary: 'Reads the energy of the scene.',
      input: { type: 'object' },
      output: { type: 'object' },
      reproducibility: 'deterministic',
      recovery: ['rerun'],
      run: () => ({ joules: 1 }),
    })
    const plain = await construction.dispatch('report.energy', {
      target: { id: 'mass/a', definition: MASS },
      args: {},
      entry: 'agent',
    })
    expect(plain.refusal?.code).toBe('not-semantic')
    expect(construction.operations.list().map((listed) => listed.name)).toEqual(
      ['mass.move', 'report.energy'],
    )
  })

  test('a state the codec cannot write is refused, and nothing is applied', async () => {
    // An authored codec that writes a behavior closure with any state but the
    // first: a closure has no stored form, so the change cannot be kept.
    const writing: typeof MASS_DEFINITION = {
      ...MASS_DEFINITION,
      state: {
        ...MASS_DEFINITION.state,
        codec: {
          ...MASS_DEFINITION.state.codec,
          encode: (state) => ({
            position: state.position,
            ...(state.position.x !== 0 && { behavior: () => undefined }),
          }),
        },
      },
    }
    const construction = new Construction({ definitions: [writing], source })
    construction.define(massMove)
    construction.instantiate({ id: 'mass/a', definition: MASS })
    const receipt = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 1, y: 1 },
      entry: 'agent',
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('state-invalid')
    expect(receipt.refusal?.message).toContain('no JSON form')
    expect(construction.object('mass/a')!.revision).toBe('0')
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
  })

  test('an operation that throws without refusing is reported as a failed change', async () => {
    const broken: SemanticOperation<{ x: number; y: number }> = {
      ...massMove,
      run: () => {
        throw new Error('the solver exploded')
      },
    }
    const construction = new Construction({
      definitions: [MASS_DEFINITION],
      source,
    })
    construction.define(broken)
    construction.instantiate({ id: 'mass/a', definition: MASS })
    const receipt = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 1, y: 1 },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('rejected')
    expect(receipt.refusal?.code).toBe('change-failed')
    expect(receipt.refusal?.message).toContain('the solver exploded')
    expect(construction.object('mass/a')!.revision).toBe('0')
  })
})
