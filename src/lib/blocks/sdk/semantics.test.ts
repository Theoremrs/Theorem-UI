// SOURCING: bun:test over TR-22/AC-22: the semantic object model is DERIVED from
// the scene — identity, role, words, state, relationships, operations, focus and
// live policy all come from the definitions and instances that are already
// there — an operation reached from it is the same one a pointer and an agent
// reach, a change is announced once with the words it produced rather than per
// frame, reduced motion takes out decoration and keeps the simulation's meaning,
// and focus goes to what survives when what it was on is gone.
//
// What this does NOT establish: no screen reader ran here. These are unit tests of
// the model a DOM adapter draws from; conformance needs real assistive technology
// (NVDA/JAWS/VoiceOver) against a rendered page.
import { describe, expect, test } from 'bun:test'
import { Construction } from './construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from './construction-ops'
import { MASS_DEFINITION, MASS_MOVE, massMove } from './mass'
import type { Point } from './mass'
import type { SemanticRequest } from './operations'
import {
  announcements,
  focusAfterLoss,
  perform,
  projectSemantics,
} from './semantics'
import type { ComponentDefinition, ObjectRef } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'immersive-mass',
  position: '1',
  contentDigest: 'sha256:immersive-mass',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** A bare definition: no accessibility descriptor, no words of its own. */
const BARE: ComponentDefinition<{ level: number }> = {
  id: 'theorem.test/bare',
  version: '1',
  state: {
    schema: 'theorem.test/bare-state',
    codec: {
      name: 'theorem.test/bare',
      version: '1',
      encode: (state) => ({ level: state.level }),
      decode: (encoded) => ({ level: (encoded as { level: number }).level }),
    },
  },
  operations: [],
  ports: [],
  dependencies: { definitions: [] },
  initial: () => ({ level: 0 }),
}

function scene(ids: ReadonlyArray<string> = ['mass/a', 'mass/b']) {
  const construction = new Construction({
    definitions: [MASS_DEFINITION, BARE],
    source,
  })
  construction.define(massMove)
  defineConstructionOperations(construction)
  for (const id of ids)
    construction.instantiate({ id, definition: MASS, args: { x: 0, y: 0 } })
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

const move = (construction: Construction, id: string, at: Point) =>
  construction.dispatch(MASS_MOVE, call(ref(construction, id), at))

describe('the accessible object model is the scene (TR-22)', () => {
  test('identity, role, words, state and relationships come from the scene', async () => {
    const construction = scene()
    construction.relate({
      kind: 'visual-containment',
      parent: ref(construction, 'mass/a'),
      child: ref(construction, 'mass/b'),
      order: '1',
    })
    construction.relate({
      kind: 'signal-connection',
      id: 'wire/1',
      from: { object: ref(construction, 'mass/a'), port: 'position' },
      to: { object: ref(construction, 'mass/b'), port: 'target' },
    })
    await move(construction, 'mass/b', { x: 2, y: 1 })
    const projection = projectSemantics(construction, { label: 'Two masses' })
    expect(projection.root).toMatchObject({
      id: 'construction',
      domId: 'theorem-construction',
      role: 'region',
      label: 'Two masses',
    })
    const node = projection.objects.find((held) => held.id === 'mass/b')!
    expect(node).toMatchObject({
      domId: 'object-mass/b',
      role: 'figure',
      roleDescription: 'mass',
      label: 'Mass',
      value: 'at 2 m right, 1 m up',
      focus: { tabIndex: 0, domId: 'object-mass/b' },
      live: { politeness: 'polite' },
      motion: 'kept',
    })
    // Its relationships are the ones the three graphs keep, by identity.
    expect(node.relationships.map((relationship) => relationship.kind)).toEqual(
      ['visual-containment', 'signal-connection'],
    )
    expect(node.relationships[0]!.with).toEqual(['mass/a'])
    expect(node.relationships[1]!.text).toContain("reads mass/a's position")
    // The identity is the object's, and the state it describes is the revision.
    expect(node.revision).toBe(construction.object('mass/b')!.revision)
    expect(projection.revision).toBe(construction.revision)
  })

  test('a definition with no words of its own is still projected, honestly', () => {
    const construction = new Construction({ definitions: [BARE], source })
    construction.instantiate({
      id: 'bare/1',
      definition: { id: BARE.id, version: BARE.version },
    })
    const [node] = projectSemantics(construction).objects
    expect(node).toMatchObject({
      id: 'bare/1',
      role: 'group',
      // Named by what it is — its definition — never by its identity.
      label: 'bare',
      // And its state as it is written, not a sentence invented for it.
      value: '{"level":0}',
      focus: { tabIndex: -1 },
    })
    expect(node!.operations).toEqual([])
  })

  test("the operations it offers are discovery's own, at the object and at the scene", () => {
    const construction = scene()
    const projection = projectSemantics(construction)
    const node = projection.objects[0]!
    // An object offers what an act on an object can do: move it, join or take
    // away one of its relationships, delete it, and cut an extract from it.
    expect(node.operations.map((operation) => operation.name).sort()).toEqual(
      [
        MASS_MOVE,
        CONSTRUCTION_ACTS.connect,
        CONSTRUCTION_ACTS.disconnect,
        CONSTRUCTION_ACTS.delete,
        CONSTRUCTION_ACTS.extract,
      ].sort(),
    )
    expect(
      projection.root.operations.map((operation) => operation.name).sort(),
    ).toEqual([CONSTRUCTION_ACTS.create, CONSTRUCTION_ACTS.duplicate].sort())
  })

  test('an operation reached from a node is the same act a pointer and an agent reach', async () => {
    const byNode = scene(['mass/a'])
    const projection = projectSemantics(byNode)
    const node = projection.objects[0]!
    const receipt = await perform(byNode, {
      node,
      operation: MASS_MOVE,
      args: { x: 1, y: -2 },
    })
    expect(receipt.outcome).toBe('accepted')
    expect(receipt.entry).toBe('keyboard')
    // The same act, the same domain value, the same stored result as an agent's.
    const byAgent = scene(['mass/a'])
    // The same call, from the agent's entry, at the revision the node named: one
    // act, one stored result, whichever surface asked for it.
    const agent = await byAgent.dispatch(
      MASS_MOVE,
      call(ref(byAgent, 'mass/a'), { x: 1, y: -2 }, { expectedRevision: '0' }),
    )
    expect(byNode.state('mass/a')).toEqual(byAgent.state('mass/a'))
    expect(receipt.result?.id).toBe(agent.result?.id)
    expect(receipt.result?.provenance).toMatchObject({
      kind: 'computed',
      operation: { name: MASS_MOVE },
    })
    // A node describes a revision: the scene moving on refuses its call.
    const stale = await perform(byNode, {
      node: projectSemantics(byNode).objects[0]!,
      operation: MASS_MOVE,
      args: { x: 2, y: 0 },
    })
    expect(stale.outcome).toBe('accepted')
    const outdated = await perform(byNode, {
      node: { ...node, revision: '0' },
      operation: MASS_MOVE,
      args: { x: 2, y: 0 },
    })
    expect(outdated.outcome).toBe('superseded')
  })
})

describe('what a change says (TR-22)', () => {
  test('one edit, one announcement, with the words it produced', async () => {
    const construction = scene()
    const was = projectSemantics(construction)
    await move(construction, 'mass/a', { x: 1, y: 1 })
    const now = projectSemantics(construction)
    expect(announcements(was, now)).toEqual([
      {
        object: 'mass/a',
        politeness: 'polite',
        text: 'Mass: at 1 m right, 1 m up',
      },
    ])
  })

  test('an edit that changes nothing a person would hear says nothing', async () => {
    const construction = scene()
    const was = projectSemantics(construction)
    // The same place, asked for again: an accepted edit, the same words.
    await move(construction, 'mass/a', { x: 0, y: 0 })
    expect(announcements(was, projectSemantics(construction))).toEqual([])
  })

  test('an object added is said once, and one taken out is said once and gone', async () => {
    const construction = scene(['mass/a'])
    const was = projectSemantics(construction)
    await construction.dispatch(
      CONSTRUCTION_ACTS.create,
      call({ id: 'mass/c', definition: MASS }, { x: 3, y: 0 }),
    )
    const added = projectSemantics(construction)
    expect(announcements(was, added)).toEqual([
      { object: 'mass/c', politeness: 'polite', text: 'Mass was added' },
    ])
    expect(added.objects.map((node) => node.id)).toContain('mass/c')
    await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(ref(construction, 'mass/a'), {}),
    )
    const removed = projectSemantics(construction)
    expect(removed.objects.map((node) => node.id)).toEqual(['mass/c'])
    expect(announcements(added, removed)).toEqual([
      { object: 'mass/a', politeness: 'polite', text: 'Mass was removed' },
    ])
  })

  test('reduced motion takes out decoration and keeps what carries meaning', () => {
    const construction = scene(['mass/a'])
    const decorated: ComponentDefinition<{ level: number }> = {
      ...BARE,
      accessibility: { role: 'group', label: 'Glow', motion: 'decorative' },
    }
    const withGlow = new Construction({
      definitions: [MASS_DEFINITION, decorated],
      source,
    })
    withGlow.define(massMove)
    defineConstructionOperations(withGlow)
    withGlow.instantiate({
      id: 'glow/1',
      definition: { id: decorated.id, version: decorated.version },
    })
    for (const id of ['mass/a'])
      withGlow.instantiate({ id, definition: MASS, args: { x: 4, y: 2 } })
    const still = projectSemantics(withGlow)
    const quiet = projectSemantics(withGlow, { reduceMotion: true })
    const glow = (projection: typeof still) =>
      projection.objects.find((node) => node.id === 'glow/1')!
    const mass = (projection: typeof still) =>
      projection.objects.find((node) => node.id === 'mass/a')!
    expect(glow(still).motion).toBe('kept')
    expect(glow(quiet).motion).toBe('suppressed')
    // The mass moving is the simulation: its meaning survives reduced motion.
    expect(mass(quiet).motion).toBe('kept')
    expect(mass(quiet).value).toBe(mass(still).value)
    expect(mass(quiet).operations.map((operation) => operation.name)).toEqual(
      mass(still).operations.map((operation) => operation.name),
    )
    expect(construction.revision).toBe('0')
  })
})

describe('where focus goes when what it was on is gone (TR-22)', () => {
  test('to what contained it, and to the scene when nothing does', async () => {
    const construction = scene()
    construction.relate({
      kind: 'visual-containment',
      parent: ref(construction, 'mass/a'),
      child: ref(construction, 'mass/b'),
      order: '1',
    })
    const was = projectSemantics(construction)
    await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(ref(construction, 'mass/b'), {}),
    )
    const now = projectSemantics(construction)
    expect(focusAfterLoss({ was, now, lost: ['mass/b'] })).toEqual({
      domId: 'object-mass/a',
      because: 'container',
      label: 'Mass',
    })
    // The container goes too: focus lands on the scene, which is still there.
    await construction.dispatch(
      CONSTRUCTION_ACTS.delete,
      call(ref(construction, 'mass/a'), {}),
    )
    const empty = projectSemantics(construction)
    expect(focusAfterLoss({ was: now, now: empty, lost: ['mass/a'] })).toEqual({
      domId: 'theorem-construction',
      because: 'root',
      label: 'Construction',
    })
  })
})
