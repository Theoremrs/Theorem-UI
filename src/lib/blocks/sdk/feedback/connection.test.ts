// SOURCING: bun:test over making a relationship (TR-15, SPEC 9.1): the points a
// scene offers, what joining one would mean, every reason an incompatible one is
// refused, and the one act that commits it — the wire's `connectionVerdict` and
// the construction's own graph, never a second verdict or a second graph.
import { describe, expect, test } from 'bun:test'
import { Construction } from '../construction'
import { defineConstructionOperations } from '../construction-ops'
import { MASS_DEFINITION, massMove } from '../mass'
import { projectSemantics } from '../semantics'
import type { ComponentDefinition, PortDescriptor } from '../types'
import { connectionPoint } from './connection'

const source = {
  kind: 'document' as const,
  documentId: 'feedback-connection',
  position: '1',
  contentDigest: 'sha256:connection',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** A display whose target is in pixels: a port that cannot take metres silently. */
const SCREEN = 'theorem.example/screen'
const screenPorts: ReadonlyArray<PortDescriptor> = [
  {
    id: 'target',
    shapeId: 'theorem.vec2@1',
    scalar: {
      valueType: 'number',
      unit: 'px',
      clock: 'settlement',
      rate: { kind: 'event-driven' },
    },
    direction: 'in',
    carries: 'value',
    frame: 'workspace',
    sampling: 'hold',
    writer: { kind: 'connection' },
  },
]

const SCREEN_DEFINITION: ComponentDefinition = {
  id: SCREEN,
  version: '1',
  state: MASS_DEFINITION.state as unknown as ComponentDefinition['state'],
  operations: [],
  ports: screenPorts,
  dependencies: { definitions: [] },
  initial: () => ({ position: { x: 0, y: 0 } }),
}

/** Two masses, or two masses and a screen. */
function scene(given: { screen?: boolean } = {}): Construction {
  const construction = new Construction({
    definitions: [MASS_DEFINITION, SCREEN_DEFINITION],
    source,
  })
  construction.define(massMove)
  defineConstructionOperations(construction)
  construction.instantiate({ id: 'mass/a', definition: MASS })
  construction.instantiate({ id: 'mass/b', definition: MASS })
  construction.instantiate({ id: 'mass/c', definition: MASS })
  if (given.screen)
    construction.instantiate({
      id: 'screen/1',
      definition: { id: SCREEN, version: '1' },
    })
  return construction
}

const through = (
  construction: Construction,
  given: { screen?: boolean } = {},
) =>
  connectionPoint({
    construction,
    from: { id: 'mass/a', definition: MASS },
    kind: 'signal-connection',
    fromPort: 'position',
    points: () =>
      given.screen
        ? [
            {
              object: {
                id: 'screen/1',
                definition: { id: SCREEN, version: '1' },
              },
              port: 'target',
            },
          ]
        : [{ object: { id: 'mass/b', definition: MASS }, port: 'target' }],
    name: (point) => `wire/${point.object.id}`,
  })

describe('a connection point reveals, previews, refuses and commits (TR-15)', () => {
  test('it reveals the points that would take it, with what joining would mean', () => {
    const look = through(scene()).look()
    expect(look.points).toHaveLength(1)
    expect(look.open).toHaveLength(1)
    expect(look.invitation).toBe('Release to join mass/b')
    expect(look.open[0]!.words).toBe("mass/a's position feeds mass/b's target")
    expect(look.open[0]!.relationship).toMatchObject({
      kind: 'signal-connection',
      id: 'wire/mass/b',
      from: { object: { id: 'mass/a' }, port: 'position' },
      to: { object: { id: 'mass/b' }, port: 'target' },
    })
  })

  test('an incompatible point is shown, with every reason at once', () => {
    const look = through(scene({ screen: true }), { screen: true }).look()
    expect(look.open).toHaveLength(0)
    expect(look.points).toHaveLength(1)
    const candidate = look.points[0]!
    expect(candidate.ok).toBe(false)
    expect(candidate.refusals.map((refusal) => refusal.code)).toContain(
      'unit-mismatch',
    )
    expect(candidate.words).toContain('px')
    expect(candidate.words).toContain('m')
    expect(look.invitation).toContain('It cannot go here')
  })

  test('committing joins it through its own act, and the undo takes it away', async () => {
    const construction = scene()
    const point = through(construction)
    const committed = await point.commit({
      object: { id: 'mass/b', definition: MASS },
      port: 'target',
    })
    expect(committed.committed).toBe(true)
    expect(committed.receipt?.outcome).toBe('accepted')
    expect(construction.connections().map((wire) => wire.id)).toEqual([
      'wire/mass/b',
    ])
    // The node the scene speaks says it, in the projection's own words.
    const node = projectSemantics(construction).objects.find(
      (one) => one.id === 'mass/b',
    )
    expect(node?.relationships[0]?.text).toBe(
      "reads mass/a's position on its target",
    )
    construction.undo()
    expect(construction.connections()).toEqual([])
  })

  test('a second wire into one input is refused, and nothing is joined', async () => {
    const construction = scene()
    const first = await through(construction).commit({
      object: { id: 'mass/b', definition: MASS },
      port: 'target',
    })
    expect(first.committed).toBe(true)
    // A different object feeding the same input: one quantity, one writer.
    const other = connectionPoint({
      construction,
      from: { id: 'mass/c', definition: MASS },
      kind: 'signal-connection',
      fromPort: 'position',
      points: () => [
        { object: { id: 'mass/b', definition: MASS }, port: 'target' },
      ],
      name: () => 'wire/second',
    })
    // The point refuses it BEFORE the act is asked: a person sees why the moment
    // they hold the second wire near the input, not after a failed commit.
    const shown = other.preview({
      object: { id: 'mass/b', definition: MASS },
      port: 'target',
    })
    expect(shown.ok).toBe(false)
    expect(shown.refusals.map((refusal) => refusal.code)).toContain(
      'writer-conflict',
    )
    const second = await other.commit({
      object: { id: 'mass/b', definition: MASS },
      port: 'target',
    })
    expect(second.committed).toBe(false)
    expect(second.refusal?.code).toBe('writer-conflict')
    expect(second.refusal?.code).not.toBe('accepted')
    expect(construction.connections()).toHaveLength(1)
  })

  test('a point the artifact own rule refuses says why, and joins nothing', async () => {
    const construction = scene()
    const pivot = connectionPoint({
      construction,
      from: { id: 'mass/a', definition: MASS },
      kind: 'physical-constraint',
      points: () => [
        { object: { id: 'mass/b', definition: MASS }, port: 'pivot/a' },
      ],
      name: (point) => `joint/${point.port}`,
      parameters: (point) => ({ pivot: point.port }),
      accepts: (point) =>
        point.port === 'pivot/a' && construction.constraints().length > 0
          ? {
              code: 'point-taken',
              message: `${point.object.id}'s ${point.port} already holds a rod.`,
            }
          : undefined,
    })
    // Free: it goes, as a constraint the scene holds and the node speaks.
    const joined = await pivot.commit({
      object: { id: 'mass/b', definition: MASS },
      port: 'pivot/a',
    })
    expect(joined.committed).toBe(true)
    expect(construction.constraints()[0]).toMatchObject({
      id: 'joint/pivot/a',
      parameters: { pivot: 'pivot/a' },
    })
    expect(joined.words).toBe('mass/a and mass/b are joined by joint/pivot/a')
    const node = projectSemantics(construction).objects.find(
      (one) => one.id === 'mass/a',
    )
    expect(node?.relationships[0]?.text).toBe(
      'held by the constraint joint/pivot/a',
    )
    // And the same point again is refused by the artifact's own rule.
    const again = await pivot.commit({
      object: { id: 'mass/b', definition: MASS },
      port: 'pivot/a',
    })
    expect(again.committed).toBe(false)
    expect(again.refusal?.code).toBe('point-taken')
    expect(construction.constraints()).toHaveLength(1)
  })
})
