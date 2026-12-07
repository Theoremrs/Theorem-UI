// SOURCING: bun:test over TR-03 (identity and distinct kinds of state) and
// TR-04's three relationship graphs, through the SDK's own contract: an
// object's identity is never a renderer, DOM or array position, moving the view
// is not a change to the construction, and a retired object is a tombstone
// rather than whatever reused its index.
import { describe, expect, test } from 'bun:test'
import { readSubjectRef, sameSubject } from '../artifact-runtime'
import { Construction } from './construction'
import { MASS_DEFINITION, massMove } from './mass'
import type { MassState } from './mass'
import type { SemanticOperation } from './operations'
import type { ComponentDefinition } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-scene',
  position: '1',
  contentDigest: 'sha256:scene',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

interface CameraState {
  look: { x: number; y: number }
}

/** A camera of this test's own: the seam another author builds on, no SDK change. */
const camera: ComponentDefinition<CameraState> = {
  id: 'theorem.test/camera',
  version: '1',
  state: {
    schema: 'theorem.test/camera-state',
    codec: {
      name: 'theorem.test/camera',
      version: '1',
      encode: (state) => ({ look: state.look }),
      decode: (encoded) => ({ look: (encoded as CameraState).look }),
    },
  },
  operations: ['camera.look'],
  ports: [],
  dependencies: { definitions: [] },
  initial: () => ({ look: { x: 0, y: 0 } }),
}

const look: SemanticOperation<{ x: number; y: number }> = {
  name: 'camera.look',
  version: '1',
  summary: 'Points the camera at a place in the workspace.',
  effect: 'presentation',
  target: 'theorem.test/camera',
  units: { x: 'm', y: 'm' },
  input: { type: 'object' },
  output: { type: 'object' },
  reproducibility: 'deterministic',
  recovery: ['rerun'],
  run: (call) => ({ state: { look: { x: call.args.x, y: call.args.y } } }),
}

function scene() {
  const construction = new Construction({
    definitions: [MASS_DEFINITION, camera],
    source,
  })
  construction.define(massMove)
  construction.define(look)
  construction.instantiate({
    id: 'mass/a',
    definition: MASS,
    args: { x: 1, y: 2 },
  })
  construction.instantiate({
    id: 'mass/b',
    definition: MASS,
    args: { x: -1, y: 2 },
  })
  construction.instantiate({
    id: 'camera/one',
    definition: { id: camera.id, version: camera.version },
  })
  return construction
}

describe('identity and the kinds of state (TR-03)', () => {
  test('a subject\u2019s identity survives its view being replaced and its array reordered', async () => {
    const construction = scene()
    const before = construction.subject('mass/a')!
    const digest = await construction.objectDigest('mass/a')
    // The view is replaced: a new list, drawn from the objects in another order,
    // with nothing of the old renderer kept.
    const replaced = construction
      .objects()
      .map((object) => ({ ...object, at: construction.objects().length - 1 }))
      .reverse()
    expect(replaced.map((drawn) => drawn.id)).toEqual([
      'camera/one',
      'mass/b',
      'mass/a',
    ])
    // Picking by identity still names the same object, at the same state.
    const picked = construction.subject('mass/a')!
    expect(picked.kind === 'object' && picked.object.id).toBe('mass/a')
    expect(sameSubject(before, picked)).toBe(true)
    expect(await construction.objectDigest('mass/a')).toBe(digest)
    // And the reference reads back from JSON as the subject it was.
    const read = readSubjectRef(JSON.parse(JSON.stringify(before)))
    expect(read && sameSubject(read, before)).toBe(true)
  })

  test('moving the view is a presentation change, not a construction one', async () => {
    const construction = scene()
    const mass = await construction.objectDigest('mass/a')
    const revisions = await construction.revisions()
    const receipt = await construction.dispatch('camera.look', {
      target: { id: 'camera/one', definition: { id: camera.id, version: '1' } },
      args: { x: 4, y: -2 },
      entry: 'pointer',
    })
    expect(receipt.outcome).toBe('accepted')
    const after = await construction.revisions()
    expect(after.presentation).toBe('1')
    expect(after.construction).toBe(revisions.construction)
    expect(after.definitions).toBe(revisions.definitions)
    expect(await construction.objectDigest('mass/a')).toBe(mass)
    expect(construction.object('mass/a')!.revision).toBe('0')
    // A construction edit moves the other counter and no part of the view's.
    await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 2, y: 2 },
      entry: 'pointer',
    })
    expect(await construction.revisions()).toEqual({
      construction: '1',
      presentation: '1',
      definitions: revisions.definitions,
    })
  })

  test('a definition change is visible apart from the other two', async () => {
    const one = scene()
    const other = new Construction({
      definitions: [{ ...MASS_DEFINITION, version: '2' }, camera],
      source,
    })
    const before = await one.revisions()
    const changed = await other.revisions()
    expect(changed.definitions).not.toBe(before.definitions)
    expect(changed.construction).toBe('0')
    expect(changed.presentation).toBe('0')
  })

  test('a retired object leaves a tombstone, and its identity is never reused', async () => {
    const construction = scene()
    const was = construction.object('mass/a')!
    expect(construction.retire('mass/a')).toBe(true)
    // Another object takes the freed place in every array it was in…
    construction.instantiate({
      id: 'mass/c',
      definition: MASS,
      args: { x: 5, y: 5 },
    })
    expect(construction.objects().map((object) => object.id)).toEqual([
      'mass/b',
      'camera/one',
      'mass/c',
    ])
    // …while history still names what it was, and a call for it lands nowhere.
    expect(construction.tombstone('mass/a')).toMatchObject({
      id: 'mass/a',
      state: was.state,
    })
    const receipt = await construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: MASS },
      args: { x: 2, y: 2 },
      entry: 'agent',
    })
    expect(receipt.outcome).toBe('rejected')
    // Refused for what it is: an identity that was taken out, not one that
    // never existed (TR-04's tombstone, named in the code a caller branches on).
    expect(receipt.refusal?.code).toBe('deleted-target')
    expect(receipt.refusal?.message).toContain('taken out')
    expect(construction.state('mass/c')).toEqual({ position: { x: 5, y: 5 } })
    expect(() =>
      construction.instantiate({ id: 'mass/a', definition: MASS }),
    ).toThrow()
  })

  test('the three relationship graphs stay three, over the same object refs', () => {
    const construction = scene()
    const a = { id: 'mass/a', definition: MASS }
    const b = { id: 'mass/b', definition: MASS }
    construction.relate({
      kind: 'visual-containment',
      parent: a,
      child: b,
      order: '1',
    })
    construction.relate({
      kind: 'physical-constraint',
      id: 'spring/1',
      between: [a, b],
      parameters: { length: 0.5, stiffness: 40 },
    })
    construction.relate({
      kind: 'signal-connection',
      id: 'wire/1',
      from: { object: a, port: 'position' },
      to: { object: b, port: 'target' },
    })
    expect(construction.containment()).toHaveLength(1)
    expect(construction.constraints()).toHaveLength(1)
    expect(construction.connections()).toHaveLength(1)
    // A constraint is not containment: deleting the picture of a group does not
    // cut the spring, and vice versa.
    expect(construction.constraints()[0]).toMatchObject({ id: 'spring/1' })
    expect(construction.containment()[0]).toMatchObject({
      kind: 'visual-containment',
    })
  })

  test('a mass\u2019s state is a copy: nothing outside a validated call writes it', () => {
    const construction = scene()
    const held = construction.state('mass/a') as MassState
    held.position.x = 99
    expect(construction.state('mass/a')).toEqual({ position: { x: 1, y: 2 } })
    const objects = construction.objects()
    objects[0]!.state = { position: { x: 0, y: 0 } }
    expect(construction.object('mass/a')!.state).toEqual({
      position: { x: 1, y: 2 },
    })
  })
})
