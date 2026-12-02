// SOURCING: bun:test over the visible half of a gesture (SPEC 4.3, TR-01): an
// object at rest, invited, held, constrained by what the scene says holds it,
// released into motion, or cancelled cleanly — read from the gesture an adapter
// opened and from the node the scene already speaks.
import { describe, expect, test } from 'bun:test'
import { Construction } from '../construction'
import { beginGesture } from '../gesture'
import type { Gesture } from '../gesture'
import { MASS_DEFINITION, massMove } from '../mass'
import type { SemanticOperation } from '../operations'
import { grabbable } from './grabbable'

const source = {
  kind: 'document' as const,
  documentId: 'feedback-scene',
  position: '1',
  contentDigest: 'sha256:feedback',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** An input applied inside a run: it stays applied, so cancelling cannot erase it. */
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
  run: (call) => ({ 'x-change': { applied: call.args } }),
}

/** A construction whose mass offers both an edit and an input. */
function scene(): Construction {
  const construction = new Construction({
    definitions: [
      { ...MASS_DEFINITION, operations: ['mass.move', 'mass.push'] },
    ],
    source,
  })
  construction.define(massMove)
  construction.define(push)
  construction.instantiate({ id: 'mass/a', definition: MASS })
  return construction
}

const held = (construction: Construction, operation: string) =>
  beginGesture<Record<string, number>>({
    construction,
    operation,
    target: { id: 'mass/a', definition: MASS },
    entry: 'pointer',
    args: { x: 0, y: 0 },
  })

const position = (construction: Construction) =>
  (construction.state('mass/a') as { position: { x: number; y: number } })
    .position

describe('an object taken in hand says what it looks like (TR-01)', () => {
  test("at rest it is idle; pointed at it is invited, in the act's own words", () => {
    const construction = scene()
    const grab = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.move',
    })
    const idle = grab.look()
    expect(idle.phase).toBe('idle')
    expect(idle.held).toBe(false)
    expect(idle.preview).toBe(false)
    expect(idle.announcement).toBeUndefined()
    // The invitation is the effect's, not a string an author had to remember.
    expect(grab.invitation).toBe('Drag to change')
    expect(idle.object.label).toBe('Mass')
    expect(grab.invite('pointer').phase).toBe('invited')
    expect(grab.leave().phase).toBe('idle')
  })

  test('an input that keeps what it is given invites a pull and a release', () => {
    const grab = grabbable({
      construction: scene(),
      target: 'mass/a',
      operation: 'mass.push',
    })
    expect(grab.look().invitation).toBe('Pull and release')
    expect(grab.look().operation).toEqual({
      name: 'mass.push',
      effect: 'intervention',
    })
  })

  test('a hand on it is held, and a scene constraint makes it constrained', async () => {
    const construction = scene()
    const plain = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.move',
    }).watch(held(construction, 'mass.move'))
    expect(plain.phase).toBe('held')
    expect(plain.held).toBe(true)
    expect(plain.constraint).toBeUndefined()
    expect(plain.announcement).toBe('Mass is in your hand')

    construction.relate({
      kind: 'physical-constraint',
      id: 'joint/1',
      between: [
        { id: 'mass/a', definition: MASS },
        { id: 'mass/b', definition: MASS },
      ],
    })
    const bound = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.move',
    }).watch(held(construction, 'mass.move'))
    expect(bound.phase).toBe('constrained')
    // The words are the projection's own, not a second phrasing.
    expect(bound.constraint?.text).toBe('held by the constraint joint/1')
    expect(bound.announcement).toBe(
      'Mass is in your hand, held by the constraint joint/1',
    )
  })

  test('an edit shows a preview state the model does not have yet', async () => {
    const construction = scene()
    const gesture = held(construction, 'mass.move')
    const grab = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.move',
    })
    await gesture.update({ x: 2, y: 1 })
    const look = grab.watch(gesture)
    expect(look.held).toBe(true)
    expect(look.preview).toBe(true)
    expect(look.state).toEqual({ position: { x: 2, y: 1 } })
    // The model is untouched until the hand lets go.
    expect(position(construction)).toEqual({ x: 0, y: 0 })
  })

  test('letting go commits, releases into the state it made, and says it once', async () => {
    const construction = scene()
    const gesture = held(construction, 'mass.move')
    const grab = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.move',
    })
    await gesture.update({ x: 3, y: 1 })
    await gesture.commit()
    const look = grab.watch(gesture)
    expect(look.phase).toBe('released')
    expect(look.preview).toBe(false)
    expect(look.state).toBeUndefined()
    expect(position(construction)).toEqual({ x: 3, y: 1 })
    expect(look.announcement).toBe('Mass: at 3 m right, 1 m up')
    // The same boundary twice is one announcement, not two.
    expect(grab.look().announcement).toBe(look.announcement)
  })

  test('Escape releases an edit cleanly: nothing applied, and it says so', async () => {
    const construction = scene()
    const gesture = held(construction, 'mass.move')
    const grab = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.move',
    })
    await gesture.update({ x: 3, y: 1 })
    gesture.cancel('escape')
    const look = grab.watch(gesture)
    expect(look.phase).toBe('cancelled')
    expect(look.held).toBe(false)
    expect(look.preview).toBe(false)
    expect(position(construction)).toEqual({ x: 0, y: 0 })
    expect(look.announcement).toBe('Mass let go, and nothing was changed')
  })

  test('an input cancelled mid-pull keeps what it applied, and says that instead', async () => {
    const construction = scene()
    const gesture = held(construction, 'mass.push')
    const grab = grabbable({
      construction,
      target: 'mass/a',
      operation: 'mass.push',
    })
    await gesture.update({ fx: 2, fy: 0 })
    // An intervention is applied as it arrives, so its update is not a preview.
    expect(grab.watch(gesture).preview).toBe(false)
    expect(grab.look().preview).toBe(false)
    gesture.cancel('focus-lost')
    const look = grab.watch(gesture)
    expect(look.phase).toBe('cancelled')
    expect(look.announcement).toBe('Mass let go, and what it was given stays')
    expect(look.refusal).toBeUndefined()
  })
})
