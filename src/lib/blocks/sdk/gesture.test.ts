// SOURCING: bun:test over TR-02/§4.3: a gesture is a transaction. One drag is
// one undoable edit with a transient preview; an intervention's samples are
// applied as they arrive and cancelling cannot erase them; cancelling releases
// the capture exactly once and commits nothing.
import { describe, expect, test } from 'bun:test'
import { Construction } from './construction'
import { beginGesture } from './gesture'
import { MASS_BOUNDS, MASS_DEFINITION, massMove } from './mass'
import type { SemanticOperation } from './operations'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-scene',
  position: '1',
  contentDigest: 'sha256:scene',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** A force applied while a run goes on: the mass does not move, the run has an input. */
const push: SemanticOperation<{ fx: number; fy: number }> = {
  name: 'mass.push',
  version: '1',
  summary: 'Applies a force to the mass for as long as it is held.',
  effect: 'intervention',
  target: MASS_DEFINITION.id,
  units: { fx: 'N', fy: 'N' },
  input: { type: 'object' },
  output: { type: 'object' },
  reproducibility: 'recorded',
  recovery: ['input-replay'],
  preconditions: [
    { kind: 'in-range', argument: 'fx', min: -50, max: 50 },
    { kind: 'in-range', argument: 'fy', min: -50, max: 50 },
  ],
  run: (call) => ({ 'x-change': { applied: call.args } }),
}

function scene(operations: ReadonlyArray<SemanticOperation<never>> = []) {
  const construction = new Construction({
    definitions: [
      { ...MASS_DEFINITION, operations: ['mass.move', 'mass.push'] },
    ],
    source,
  })
  construction.define(massMove)
  construction.define(push)
  for (const operation of operations) construction.define(operation)
  construction.instantiate({ id: 'mass/a', definition: MASS })
  return construction
}

const gesture = (
  construction: Construction,
  given: { operation?: string; args?: unknown; release?: () => void } = {},
) =>
  beginGesture({
    construction,
    operation: given.operation ?? 'mass.move',
    target: { id: 'mass/a', definition: MASS },
    entry: 'pointer',
    args: given.args ?? { x: 0, y: 0 },
    ...(given.release && { release: given.release }),
  })

describe('a gesture is a transaction (TR-02, §4.3)', () => {
  test('one drag is one undoable edit, and its previews are transient', async () => {
    const construction = scene()
    let released = 0
    const drag = gesture(construction, { release: () => void (released += 1) })
    expect(drag.preview).toBeUndefined()
    await drag.update({ x: 1, y: 0 })
    await drag.update({ x: 2, y: 0 })
    await drag.update({ x: 3, y: 1 })
    // What the view draws, while the construction has not changed at all.
    expect(drag.preview).toEqual({
      accepted: true,
      state: { position: { x: 3, y: 1 } },
    })
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
    expect(construction.object('mass/a')!.revision).toBe('0')
    expect(construction.undo()).toBeUndefined()

    const receipt = await drag.commit()
    expect(receipt).toMatchObject({ outcome: 'accepted', entry: 'pointer' })
    expect(construction.state('mass/a')).toEqual({ position: { x: 3, y: 1 } })
    expect((await construction.revisions()).construction).toBe('1')
    expect(released).toBe(1)

    // One edit: the whole drag comes back in one undo.
    expect(construction.undo()).toMatchObject({
      operation: { name: 'mass.move' },
    })
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
    expect(construction.undo()).toBeUndefined()
    // A committed gesture commits nothing more.
    expect(await drag.commit()).toBeUndefined()
    expect(released).toBe(1)
  })

  test('a drag past the bound is refused, and the drag goes on from where it was', async () => {
    const construction = scene()
    const drag = gesture(construction)
    const refused = await drag.update({ x: MASS_BOUNDS + 5, y: 0 })
    expect(refused).toMatchObject({
      accepted: false,
      refusal: { code: 'out-of-range' },
    })
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
    await drag.update({ x: 1, y: 1 })
    const receipt = await drag.commit()
    expect(receipt?.outcome).toBe('accepted')
    // The refused place was never applied: only the last accepted one was.
    expect(construction.state('mass/a')).toEqual({ position: { x: 1, y: 1 } })
  })

  test('Escape releases the capture once, commits nothing, and leaves nothing to undo', async () => {
    const construction = scene()
    let released = 0
    const drag = gesture(construction, { release: () => void (released += 1) })
    await drag.update({ x: 4, y: 4 })
    drag.cancel('escape')
    expect(released).toBe(1)
    expect(await drag.commit()).toBeUndefined()
    // A late pointer move or a second cancel changes nothing at all.
    drag.cancel('focus-lost')
    await drag.update({ x: 9, y: 9 })
    expect(released).toBe(1)
    expect(drag.record()).toMatchObject({ end: 'escape' })
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
    expect(construction.object('mass/a')!.revision).toBe('0')
    expect(construction.undo()).toBeUndefined()
    expect((await construction.revisions()).construction).toBe('0')
  })

  test('a surface removed mid-drag ends it the same way, with no half object', async () => {
    const construction = scene()
    let released = 0
    const drag = gesture(construction, { release: () => void (released += 1) })
    await drag.update({ x: 2, y: 2 })
    drag.cancel('surface-removed')
    expect(await drag.commit()).toBeUndefined()
    expect(released).toBe(1)
    expect(drag.record()).toMatchObject({ end: 'surface-removed', samples: [] })
    expect(construction.objects()).toHaveLength(1)
    expect(construction.state('mass/a')).toEqual({ position: { x: 0, y: 0 } })
    expect(construction.undo()).toBeUndefined()
  })

  test('a running intervention records its samples, and cancelling cannot erase them', async () => {
    const construction = scene()
    let released = 0
    const hold = gesture(construction, {
      operation: 'mass.push',
      args: { fx: 1, fy: 0 },
      release: () => void (released += 1),
    })
    const first = await hold.update({ fx: 1, fy: 0 })
    expect(first.accepted).toBe(true)
    await hold.update({ fx: 2, fy: -1 })
    await hold.update({ fx: 2, fy: -1 })
    // The input was applied as it arrived: three receipts, three samples, in order.
    expect(
      hold.samples().map((sample) => [sample.sequence, sample.args]),
    ).toEqual([
      ['0', { fx: 1, fy: 0 }],
      ['1', { fx: 2, fy: -1 }],
      ['2', { fx: 2, fy: -1 }],
    ])
    expect(hold.samples().map((sample) => sample.outcome)).toEqual([
      'accepted',
      'accepted',
      'accepted',
    ])
    expect(new Set(hold.samples().map((sample) => sample.time)).size).toBe(3)
    // An intervention is not an edit of the construction (undo-edit != seek-run).
    expect(construction.undo()).toBeUndefined()
    expect((await construction.revisions()).construction).toBe('0')

    // Losing the connection cancels the gesture; what was applied stays applied.
    hold.cancel('disconnected')
    expect(released).toBe(1)
    expect(hold.record()).toMatchObject({ end: 'disconnected' })
    expect(hold.samples()).toHaveLength(3)
    expect(await hold.commit()).toBeUndefined()
  })

  test('an intervention click applies one input, and one out of range applies none', async () => {
    const construction = scene()
    const click = gesture(construction, {
      operation: 'mass.push',
      args: { fx: 3, fy: 0 },
    })
    const receipt = await click.commit()
    expect(receipt?.outcome).toBe('accepted')
    expect(click.samples()).toHaveLength(1)
    const outOfRange = gesture(construction, {
      operation: 'mass.push',
      args: { fx: 500, fy: 0 },
    })
    const refused = await outOfRange.commit()
    expect(refused?.outcome).toBe('rejected')
    expect(refused?.refusal?.code).toBe('out-of-range')
    expect(outOfRange.samples()).toHaveLength(1)
    expect(outOfRange.samples()[0]!.outcome).toBe('rejected')
  })

  test('an edit made while a drag is open supersedes its commit, not the other way', async () => {
    const construction = scene()
    const drag = gesture(construction)
    await drag.update({ x: 5, y: 5 })
    // The agent moves the mass while the person is still holding it.
    const other = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: -2, y: -2 },
      entry: 'agent',
    })
    expect(other.outcome).toBe('accepted')
    const receipt = await drag.commit()
    expect(receipt?.outcome).toBe('superseded')
    expect(receipt?.refusal?.code).toBe('stale-revision')
    expect(construction.state('mass/a')).toEqual({ position: { x: -2, y: -2 } })
  })
})
