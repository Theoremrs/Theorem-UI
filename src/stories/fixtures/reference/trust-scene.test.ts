// SOURCING: bun:test over the trust toy's own scene (TR-04/TR-20): four knots
// strung with signal connections, and the four construction acts — create,
// duplicate, delete, extract — reaching it through the SDK's one validated path.
// The rendered half is `reference-trust-toy.test.tsx`.
import { describe, expect, test } from 'bun:test'
import { CONSTRUCTION_ACTS } from '@/lib/blocks/sdk/construction-ops'
import {
  KNOT,
  KNOT_MOVE,
  apart,
  springsOf,
  startTrustToy,
  stretchOf,
} from './trust-scene'
import type { KnotState } from './trust-scene'

const KNOT_REF = { id: KNOT, version: '1' }

const refOf = (scene: ReturnType<typeof startTrustToy>, id: string) => {
  const instance = scene.construction.object(id)
  if (!instance) throw new Error(`there is no ${id}`)
  return { id: instance.id, definition: instance.definition }
}

describe('the trust toy reference construction', () => {
  test('starts as a network of knots strung with springs', () => {
    const scene = startTrustToy()
    expect(scene.construction.objects().map((one) => one.id)).toEqual([
      'knot/a',
      'knot/b',
      'knot/c',
      'knot/d',
    ])
    const springs = springsOf(scene)
    expect(springs.map((one) => one.id)).toEqual([
      'spring/1',
      'spring/2',
      'spring/3',
    ])
    // A chain, not a mesh: each knot's `pull` has one writer, which is the
    // framework's own port rule.
    expect(new Set(springs.map((one) => one.to)).size).toBe(springs.length)
    // A spring rests a little shorter than it was strung, so the network starts
    // under tension and a drag changes it.
    expect(springs.every((one) => one.stretch > 0)).toBe(true)
    expect(stretchOf({ x: 0, y: 0 }, { x: 2, y: 0 }, 1)).toBe(1)
  })

  test('a create act brings a knot into being, through the one path', async () => {
    const scene = startTrustToy()
    const before = scene.construction.revision
    const receipt = await scene.construction.dispatch(
      CONSTRUCTION_ACTS.create,
      {
        target: { id: 'knot/e', definition: KNOT_REF },
        args: { x: 0, y: -2 },
        entry: 'keyboard',
      },
    )
    expect(receipt.outcome).toBe('accepted')
    expect(scene.construction.object('knot/e')).toBeDefined()
    expect((scene.construction.state('knot/e') as KnotState).position).toEqual({
      x: 0,
      y: -2,
    })
    expect(scene.construction.revision).not.toBe(before)
  })

  test('a duplicate copies the knot and the spring it reads, and says what it could not carry', async () => {
    const scene = startTrustToy()
    const receipt = await scene.construction.dispatch(
      CONSTRUCTION_ACTS.duplicate,
      {
        target: { id: 'knot/e', definition: KNOT_REF },
        args: { from: refOf(scene, 'knot/b') },
        entry: 'keyboard',
      },
    )
    expect(receipt.outcome).toBe('accepted')
    // The copy is where the source was, and reads what the source read.
    expect(scene.construction.state('knot/e')).toEqual(
      scene.construction.state('knot/b'),
    )
    const copied = springsOf(scene).filter((one) => one.to === 'knot/e')
    expect(copied).toHaveLength(1)
    expect(copied[0]!.from).toBe('knot/a')
    // The springs it wrote are not wired a second time: they are declared.
    expect(receipt.scene?.declared.map((one) => one.code)).toContain(
      'output-wire-not-carried',
    )
  })

  test('a delete takes a knot out for good, and its springs with it', async () => {
    const scene = startTrustToy()
    const receipt = await scene.construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      {
        target: refOf(scene, 'knot/c'),
        args: {},
        entry: 'keyboard',
      },
    )
    expect(receipt.outcome).toBe('accepted')
    expect(scene.construction.object('knot/c')).toBeUndefined()
    // The identity stays taken out: a tombstone, never a free slot.
    expect(scene.construction.resolve('knot/c').status).toBe('deleted')
    // The springs that named it went with it, and are on the receipt.
    expect(springsOf(scene).map((one) => one.id)).toEqual(['spring/1'])
    expect(receipt.scene?.retired.map((one) => one.id)).toEqual(['knot/c'])
  })

  test('an extract saves the selection as a definition, with its closure', async () => {
    const scene = startTrustToy()
    const receipt = await scene.construction.dispatch(
      CONSTRUCTION_ACTS.extract,
      {
        target: refOf(scene, 'knot/b'),
        args: {
          definition: { id: 'assembly/pair', version: '1' },
          members: [refOf(scene, 'knot/a'), refOf(scene, 'knot/b')],
        },
        entry: 'keyboard',
      },
    )
    expect(receipt.outcome).toBe('accepted')
    const [saved] = scene.construction.extracted()
    expect(saved?.id).toBe('assembly/pair')
    expect(saved?.members.map((one) => one.id).sort()).toEqual([
      'knot/a',
      'knot/b',
    ])
    // The definition it becomes is composed from its members' own codecs, and
    // declares no operations of its own (a compound object is the members').
    const composed = scene.construction.definition('assembly/pair')
    expect(composed?.operations).toEqual([])
    expect(composed?.dependencies.definitions).toEqual([KNOT_REF])
    // The springs that crossed the boundary are declared, not dropped.
    expect(saved?.external.map((one) => one.code)).toContain('interior-wire')
  })

  test('a knot moves where it is put, and the springs read it', async () => {
    const scene = startTrustToy()
    const receipt = await scene.construction.dispatch(KNOT_MOVE, {
      target: refOf(scene, 'knot/b'),
      args: { x: 2, y: 2 },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('accepted')
    const spring = springsOf(scene).find((one) => one.id === 'spring/1')!
    const a = (scene.construction.state('knot/a') as KnotState).position
    expect(spring.a).toEqual(a)
    expect(spring.b).toEqual({ x: 2, y: 2 })
    expect(spring.stretch).toBeCloseTo(
      apart(a, { x: 2, y: 2 }) / scene.rest.get('spring/1')! - 1,
      6,
    )
  })
})
