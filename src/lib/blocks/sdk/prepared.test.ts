// SOURCING: bun:test over TR-08/AC-08: a prepared edit names the identities and
// revisions it saw; validation refuses a deleted target, an identity already
// taken, a definition version this construction does not have, a revision that
// already moved and a changed dependency; applying it either lands whole through
// the one validated path or answers a conflict with every change named — never a
// merge, never an overwrite of a newer accepted revision. A presentation change
// is not a change to the model, so it does not fork a construction edit; an undo
// makes a new revision, and a prepared edit cannot land over it.
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_RUNTIME_SCHEMA } from '@theorem/runtime'
import type { ObservationRef, RunRef } from '@theorem/runtime'
import { Construction } from './construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from './construction-ops'
import { constructionRun } from './durable'
import { MASS_DEFINITION, massMove } from './mass'
import type { Point } from './mass'
import type { SemanticOperation, SemanticRequest } from './operations'
import { applyPrepared, conflictOf, forkOf, prepare } from './prepared'
import type { PreparedEdit } from './prepared'
import type { StateCodec } from './codec'
import type { ComponentDefinition, ObjectRef } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-mass',
  position: '1',
  contentDigest: 'sha256:immersive-mass',
}

/** A mass with a selected flag: a state with a model part and a view part. */
interface ViewedMass {
  position: Point
  selected: boolean
}

const viewedCodec: StateCodec<ViewedMass> = {
  name: 'theorem.test/viewed-mass',
  version: '1',
  encode: (state) => ({
    position: { x: state.position.x, y: state.position.y },
    selected: state.selected,
  }),
  decode: (encoded) => {
    const held = encoded as ViewedMass
    return {
      position: { x: held.position.x, y: held.position.y },
      selected: held.selected === true,
    }
  },
}

const VIEWED_MOVE = 'viewed.move'
const VIEWED_SELECT = 'viewed.select'

/** A construction edit of the viewed mass. */
const viewedMove: SemanticOperation<Point> = {
  name: VIEWED_MOVE,
  version: '1',
  summary: 'Moves the viewed mass.',
  effect: 'construction',
  target: 'theorem.test/viewed-mass',
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: 'theorem.test/viewed-mass-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun'],
  accepts: (input): input is never =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: { ...(call.state as ViewedMass), position: call.args },
  }),
}

/** A presentation change of the same object: what is selected is the view's. */
const viewedSelect: SemanticOperation<{ selected: boolean }> = {
  name: VIEWED_SELECT,
  version: '1',
  summary: 'Selects or deselects the viewed mass: a presentation change.',
  effect: 'presentation',
  target: 'theorem.test/viewed-mass',
  input: { type: 'object' },
  output: { type: 'object' },
  representation: { schema: 'theorem.test/viewed-mass-state', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['rerun'],
  accepts: (input): input is never =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({
    state: {
      ...(call.state as ViewedMass),
      selected: (call.args as { selected: boolean }).selected,
    },
  }),
}

const VIEWED: ComponentDefinition<ViewedMass> = {
  id: 'theorem.test/viewed-mass',
  version: '1',
  state: { schema: 'theorem.test/viewed-mass-state', codec: viewedCodec },
  operations: [VIEWED_MOVE, VIEWED_SELECT],
  ports: [],
  dependencies: { definitions: [] },
  initial: () => ({ position: { x: 0, y: 0 }, selected: false }),
  accessibility: { role: 'figure', label: 'Viewed mass' },
}

const VIEWED_REF = { id: VIEWED.id, version: VIEWED.version }

/** A scene of viewed masses: the construction's acts and the mass's own, registered. */
function scene() {
  const construction = new Construction({
    definitions: [VIEWED],
    source,
  })
  construction.define(viewedMove)
  construction.define(viewedSelect)
  defineConstructionOperations(construction)
  construction.instantiate({ id: 'mass/a', definition: VIEWED_REF })
  construction.instantiate({ id: 'mass/b', definition: VIEWED_REF })
  return construction
}

const ref = (construction: Construction, id: string): ObjectRef => {
  const instance = construction.object(id)
  if (!instance) throw new Error(`no object ${id}`)
  return { id: instance.id, definition: instance.definition }
}

const call = <TArgs>(
  target: ObjectRef,
  args: TArgs,
  extra: Partial<SemanticRequest<TArgs>> = {},
): SemanticRequest<TArgs> => ({ target, args, entry: 'agent', ...extra })

const move = (construction: Construction, id: string, at: Point) => ({
  name: VIEWED_MOVE,
  request: call(ref(construction, id), at),
})

const prepared = (
  construction: Construction,
  acts: Array<{ name: string; request: SemanticRequest }>,
): PreparedEdit => {
  const made = prepare({ construction, acts })
  if (made.status !== 'prepared')
    throw new Error(`not prepared: ${made.reason.code} ${made.reason.message}`)
  return made.prepared
}

const moment: ObservationRef = {
  schema: ARTIFACT_RUNTIME_SCHEMA,
  runId: constructionRun({ artifact: 'immersive-mass' }).id,
  index: '3',
  domain: 'x-construction',
  time: '1',
  stateDigest: 'sha256:immersive-mass-state',
}

const run: RunRef = constructionRun({ artifact: 'immersive-mass' })

describe('a prepared edit (TR-08)', () => {
  test('names its targets, the revisions it saw, its dependencies and its class', () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 1, y: 0 }),
    ])
    expect(edit.at).toBe('0')
    expect(edit.targets.map((target) => target.id)).toEqual(['mass/a'])
    expect(edit.acts[0]).toMatchObject({
      name: VIEWED_MOVE,
      scope: 'object',
      expectedRevision: '0',
      definition: VIEWED_REF,
      effect: 'construction',
    })
    expect(edit.dependencies).toEqual([VIEWED_REF])
    expect(edit.effect).toBe('construction')
  })

  test('applies through the one validated path, and an edit of several acts lands in order', async () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 1, y: 0 }),
      {
        name: CONSTRUCTION_ACTS.delete,
        request: call(ref(construction, 'mass/b'), {}),
      },
    ])
    expect(edit.effect).toBe('construction')
    const outcome = await applyPrepared({ prepared: edit, construction })
    expect(outcome.outcome).toBe('accepted')
    if (outcome.outcome !== 'accepted') return
    expect(outcome.acts.map((act) => act.outcome)).toEqual([
      'accepted',
      'accepted',
    ])
    expect(construction.state('mass/a')).toEqual({
      position: { x: 1, y: 0 },
      selected: false,
    })
    expect(construction.resolve('mass/b').status).toBe('deleted')
    expect(outcome.revision).toBe('2')
  })

  test('a presentation change does not fork a construction edit', async () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 2, y: 2 }),
    ])
    // A view change to the same object, prepared after this and applied before it.
    await construction.dispatch(
      VIEWED_SELECT,
      call(ref(construction, 'mass/a'), { selected: true }),
    )
    // The object moved on, the model did not: the edit still names what it saw.
    expect(conflictOf(edit, construction)).toBeUndefined()
    const outcome = await applyPrepared({ prepared: edit, construction })
    expect(outcome.outcome).toBe('accepted')
    expect(construction.state('mass/a')).toEqual({
      position: { x: 2, y: 2 },
      selected: true,
    })
  })

  test('a change to another object does not stop it', async () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 1, y: 1 }),
    ])
    await construction.dispatch(
      VIEWED_MOVE,
      call(ref(construction, 'mass/b'), { x: 9, y: 9 }),
    )
    const outcome = await applyPrepared({ prepared: edit, construction })
    expect(outcome.outcome).toBe('accepted')
    expect(construction.state('mass/a')).toEqual({
      position: { x: 1, y: 1 },
      selected: false,
    })
  })

  test('a change to a target is a conflict, with every change named and nothing applied', async () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 1, y: 0 }),
    ])
    await construction.dispatch(
      VIEWED_MOVE,
      call(ref(construction, 'mass/a'), { x: 5, y: 5 }),
    )
    const outcome = await applyPrepared({ prepared: edit, construction })
    expect(outcome.outcome).toBe('superseded')
    if (outcome.outcome !== 'superseded') return
    expect(outcome.applied).toEqual([])
    expect(outcome.conflict.resolution).toBe('none')
    expect(outcome.conflict.alternatives).toEqual(['retry', 'fork'])
    expect(outcome.conflict.changed).toEqual([
      {
        target: ref(construction, 'mass/a'),
        why: 'stale-revision',
        expected: '0',
        found: '1',
      },
    ])
    // Nothing is merged: the other person's move is the only one there.
    expect(construction.state('mass/a')).toEqual({
      position: { x: 5, y: 5 },
      selected: false,
    })
    expect(outcome.conflict.message).toContain('Nothing was applied')
  })

  test('an undo makes a new revision, and a prepared edit cannot land over it', async () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 1, y: 0 }),
    ])
    expect(
      (await applyPrepared({ prepared: edit, construction })).outcome,
    ).toBe('accepted')
    const undone = construction.undo()!
    expect(undone.revision).toBe('2')
    expect(construction.state('mass/a')).toEqual({
      position: { x: 0, y: 0 },
      selected: false,
    })
    const again = await applyPrepared({ prepared: edit, construction })
    expect(again.outcome).toBe('superseded')
    if (again.outcome !== 'superseded') return
    expect(again.conflict.changed[0]).toMatchObject({ why: 'stale-revision' })
  })
})

describe('what preparing refuses (TR-08)', () => {
  test('a target that was taken out', async () => {
    const construction = scene()
    const b = ref(construction, 'mass/b')
    await construction.dispatch(CONSTRUCTION_ACTS.delete, call(b, {}))
    const made = prepare({
      construction,
      acts: [{ name: VIEWED_MOVE, request: call(b, { x: 1, y: 0 }) }],
    })
    expect(made.status).toBe('refused')
    if (made.status !== 'refused') return
    expect(made.reason.code).toBe('deleted-target')
    expect(made.act?.target.id).toBe('mass/b')
  })

  test('a target that is not here, and an identity that is already taken', () => {
    const construction = scene()
    const missing = prepare({
      construction,
      acts: [
        {
          name: VIEWED_MOVE,
          request: call(
            { id: 'mass/z', definition: VIEWED_REF },
            { x: 0, y: 0 },
          ),
        },
      ],
    })
    expect(missing).toMatchObject({
      status: 'refused',
      reason: { code: 'missing-target' },
    })
    const taken = prepare({
      construction,
      acts: [
        {
          name: CONSTRUCTION_ACTS.create,
          request: call({ id: 'mass/a', definition: VIEWED_REF }, {}),
        },
      ],
    })
    expect(taken).toMatchObject({
      status: 'refused',
      reason: { code: 'identity-taken' },
    })
  })

  test('a definition version this construction does not have', () => {
    const construction = scene()
    const made = prepare({
      construction,
      acts: [
        {
          name: VIEWED_MOVE,
          request: call(
            { id: 'mass/a', definition: { id: VIEWED.id, version: '9' } },
            { x: 1, y: 0 },
          ),
        },
      ],
    })
    expect(made).toMatchObject({
      status: 'refused',
      reason: { code: 'incompatible-version' },
    })
  })

  test('a revision the caller expected that has already moved', async () => {
    const construction = scene()
    await construction.dispatch(
      VIEWED_MOVE,
      call(ref(construction, 'mass/a'), { x: 3, y: 3 }),
    )
    const made = prepare({
      construction,
      acts: [
        {
          name: VIEWED_MOVE,
          request: call(
            ref(construction, 'mass/a'),
            { x: 1, y: 0 },
            {
              expectedRevision: '0',
            },
          ),
        },
      ],
    })
    expect(made).toMatchObject({
      status: 'refused',
      reason: { code: 'stale-revision' },
    })
  })

  test('one identity named twice, and an empty edit', () => {
    const construction = scene()
    const twice = prepare({
      construction,
      acts: [
        move(construction, 'mass/a', { x: 1, y: 0 }),
        move(construction, 'mass/a', { x: 2, y: 0 }),
      ],
    })
    expect(twice).toMatchObject({
      status: 'refused',
      reason: { code: 'overlapping-targets' },
    })
    expect(prepare({ construction, acts: [] })).toMatchObject({
      status: 'refused',
      reason: { code: 'empty-edit' },
    })
  })

  test('a dependency that changed under it', async () => {
    const before = new Construction({
      definitions: [VIEWED, MASS_DEFINITION],
      source,
    })
    before.define(viewedMove)
    before.define(massMove)
    defineConstructionOperations(before)
    before.instantiate({ id: 'mass/a', definition: VIEWED_REF })
    const edit = (() => {
      const made = prepare({
        construction: before,
        acts: [
          {
            name: VIEWED_MOVE,
            request: call(ref(before, 'mass/a'), { x: 1, y: 0 }),
          },
        ],
        dependsOn: [{ id: MASS_DEFINITION.id, version: '1' }],
      })
      if (made.status !== 'prepared') throw new Error(made.reason.message)
      return made.prepared
    })()
    // Another session's scene has those definitions, one version on.
    const after = new Construction({
      definitions: [
        { ...VIEWED, version: '1' },
        { ...MASS_DEFINITION, version: '2' },
      ],
      source,
    })
    defineConstructionOperations(after)
    after.instantiate({ id: 'mass/a', definition: VIEWED_REF })
    const outcome = await applyPrepared({ prepared: edit, construction: after })
    expect(outcome.outcome).toBe('superseded')
    if (outcome.outcome !== 'superseded') return
    expect(outcome.conflict.changed.map((change) => change.why)).toContain(
      'changed-dependency',
    )
  })
})

describe('a fork (TR-08)', () => {
  test('branches the scene it found, records the moment it branched from, and leaves the original alone', async () => {
    const construction = scene()
    const edit = prepared(construction, [
      move(construction, 'mass/a', { x: 1, y: 0 }),
    ])
    // Someone else's edit, which the prepared edit must not overwrite.
    await construction.dispatch(
      VIEWED_MOVE,
      call(ref(construction, 'mass/a'), { x: 7, y: 7 }),
    )
    const conflicted = await applyPrepared({ prepared: edit, construction })
    expect(conflicted.outcome).toBe('superseded')

    const fork = forkOf({
      construction,
      from: run,
      at: moment,
      change: 'apply the edit that found the scene changed',
      branch: 'branch-1',
      register: (opened) => {
        opened.define(viewedMove)
        opened.define(viewedSelect)
        defineConstructionOperations(opened)
      },
    })
    expect(fork.run.parent).toEqual({
      runId: run.id,
      at: moment,
      change: 'apply the edit that found the scene changed',
    })
    expect(fork.run.id).not.toBe(run.id)
    expect(fork.construction.revision).toBe(construction.revision)

    const again = prepared(fork.construction, [
      move(fork.construction, 'mass/a', { x: 1, y: 0 }),
    ])
    const applied = await applyPrepared({
      prepared: again,
      construction: fork.construction,
    })
    expect(applied.outcome).toBe('accepted')
    expect(fork.construction.state('mass/a')).toEqual({
      position: { x: 1, y: 0 },
      selected: false,
    })
    // The original keeps the edit it accepted.
    expect(construction.state('mass/a')).toEqual({
      position: { x: 7, y: 7 },
      selected: false,
    })
    expect(construction.revision).toBe('1')
  })
})
