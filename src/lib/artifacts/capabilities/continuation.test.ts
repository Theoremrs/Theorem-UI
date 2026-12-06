// SOURCING: bun:test over TR-23/AC-23 — what a second agent is given to
// continue a saved construction: the artifact's own primitives, which execution
// targets are available and which are not (and why), the executable examples
// the selected documentation carries, and the obligations that keep the result
// reopenable, all inside one declared budget with what did not fit named. The
// package records are the SDK's own (`@theorem/sdk`'s package schema), and the
// documentation is this build's capability records, so nothing here invents a
// second description of the system.
import { describe, expect, test } from 'bun:test'
import { INTERFACE_RECORDS } from './records'
import type { CapabilityRecord } from './contract'
import {
  CONTINUATION_BUDGET,
  continuationContext,
  continuationText,
  providersOf,
} from './continuation'
import type { ContinuationGiven } from './continuation'
import {
  MASS_DEFINITION,
  MASS_MOVE,
  massCodec,
  massMove,
} from '../../blocks/sdk/mass'
import { defineConstructionOperations } from '../../blocks/sdk/construction-ops'
import { discoverOperations } from '../../blocks/sdk/semantics'
import { Construction } from '../../blocks/sdk/construction'
import type { SemanticOperationDescriptor } from '../../blocks/sdk/operations'

const source = {
  kind: 'document' as const,
  documentId: 'continued-descent',
  position: '1',
  contentDigest: 'sha256:continued-descent',
}
const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** The operations a scene offers, as a package records them. */
function primitives(): Array<SemanticOperationDescriptor> {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  defineConstructionOperations(construction)
  construction.instantiate({
    id: 'mass/a',
    definition: MASS,
    args: { x: 0, y: 0 },
  })
  return discoverOperations(construction)
}

/** The package's own manifest, as `theorem.artifact-package/1` writes it:
 * only the fields a continuation reads are stated here. */
const manifest = {
  schema: 'theorem.artifact-package/1',
  artifact: { id: 'continued-descent', title: 'Why gradient descent zig-zags' },
  source,
  entry: { module: 'source/descent-scene.ts' },
  capabilities: [],
  dependencies: {
    runtimes: { '@theorem/sdk': '1', '@theorem/runtime': '1' },
    packages: [],
    services: [],
  },
  provenance: { tool: 'theorem', at: '2026-11-30T00:00:00Z' },
  licenses: [],
  assets: [],
  fixtures: [],
  continuation: 'CONTINUING.md',
  integrity: { algorithm: 'sha256', files: {} },
}

const state = {
  schema: 'theorem.package-state/1',
  construction: {
    schema: 'theorem.construction/1',
    artifact: 'continued-descent',
    revision: '2',
    objects: [
      {
        id: 'mass/a',
        definition: MASS,
        slot: 'object/mass/a',
        revision: '1',
        state: {
          codec: { name: massCodec.name, version: massCodec.version },
          value: { position: { x: 3, y: 0 } },
        },
      },
    ],
  },
  relationships: { containment: [], constraints: [], connections: [] },
  recovery: ['snapshot'],
}

const definitions = {
  schema: 'theorem.package-definitions/1',
  definitions: [
    {
      id: MASS.id,
      version: MASS.version,
      state: { schema: 'theorem.example/mass', codec: massCodec },
      operations: [MASS_MOVE],
      ports: [],
      dependencies: { definitions: [], packages: [] },
      module: 'source/descent-scene.ts',
    },
  ],
  operations: primitives(),
}

const given = (over: Partial<ContinuationGiven> = {}): ContinuationGiven => ({
  manifest,
  state,
  definitions,
  ...over,
})

describe('what a continuing agent is given', () => {
  test("the artifact's own primitives, by the discovery the package keeps", () => {
    const context = continuationContext(given())
    const named = context.primitives.map((primitive) => primitive.name)
    expect(named).toContain(MASS_MOVE)
    expect(named).toContain('construction.create')
    expect(named).toContain('construction.delete')
    const move = context.primitives.find(
      (primitive) => primitive.name === MASS_MOVE,
    )!
    expect(move.effect).toBe('construction')
    expect(move.version).toBe('1')
    expect(move.target).toBe(MASS.id)
    // The artifact's objects and the revision the package was saved at.
    expect(context.artifact.revision).toBe('2')
    expect(context.objects).toEqual([
      {
        id: 'mass/a',
        definition: MASS.id,
        version: MASS.version,
        revision: '1',
      },
    ])
  })

  test('the documentation it needs, in a declared order, inside the budget', () => {
    const context = continuationContext(given())
    const order = context.docs.map((doc) => doc.id)
    expect(order[0]).toBe('library:@theorem/sdk')
    expect(order[1]).toBe('library:@theorem/runtime')
    expect(order).toContain('library:@theorem/annotate')
    expect(context.budget.dropped).toEqual([])
    expect(context.budget.limit).toBe(CONTINUATION_BUDGET)
    const text = continuationText(context)
    expect(new TextEncoder().encode(text).length).toBe(context.budget.bytes)
    expect(context.budget.bytes).toBeLessThanOrEqual(CONTINUATION_BUDGET)
    // The text is the request: a section's own words are in it.
    expect(text).toContain('mass.move')
    expect(text).toContain('theorem.artifact-package/1')
  })

  test('documents the whole public surface the entry offers', () => {
    // What an extension may import is what the entry exports. A primitive the
    // request does not describe is one a second agent has to guess at, so every
    // module the entry publishes is named in the request, at the default budget,
    // with nothing dropped.
    const context = continuationContext(given())
    const text = continuationText(context)
    for (const name of [
      'RunCoordinator',
      'SharedControl',
      'Coupling',
      'boundaryCounts',
      'ExecutionAdapter',
      'RendererAdapter',
      'ModelView',
      'Checkpoint',
      'Science',
      'bindingOf',
      'stillBinds',
      'reopenAnalysis',
      'SCIENCE_LIMITS',
    ])
      expect({ name, inRequest: text.includes(name) }).toEqual({
        name,
        inRequest: true,
      })
    expect(context.budget.dropped).toEqual([])
    expect(context.budget.bytes).toBeLessThanOrEqual(CONTINUATION_BUDGET)
  })

  test('names what it had to leave out, keeping what a continuation cannot do without', () => {
    const context = continuationContext(given({ limit: 8192 }))
    expect(context.docs[0]?.id).toBe('library:@theorem/sdk')
    expect(context.budget.dropped.length).toBeGreaterThan(0)
    for (const dropped of context.budget.dropped)
      expect(dropped).toMatch(/^library:@theorem\/[a-z]+#?/)
    expect(new TextEncoder().encode(continuationText(context)).length).toBe(
      context.budget.bytes,
    )
    expect(context.budget.bytes).toBeLessThanOrEqual(8192)
    // What it kept is the part it read first, and the rest is named in the text.
    expect(continuationText(context)).toContain('did not fit')
  })

  test('says the request is over budget rather than silently sending part of it', () => {
    // The artifact, its primitives, the targets and the obligations are the
    // request's body: below their size nothing is a continuation at all, and
    // the request says so by its own measurement instead of dropping them.
    const context = continuationContext(given({ limit: 1000 }))
    expect(context.docs).toEqual([])
    expect(context.primitives.length).toBeGreaterThan(0)
    expect(context.obligations).toHaveLength(4)
    expect(context.budget.bytes).toBeGreaterThan(1000)
    expect(context.budget.dropped).toContain('library:@theorem/sdk')
  })

  test('names a record it does not have instead of describing it', () => {
    const only: ReadonlyArray<CapabilityRecord> = INTERFACE_RECORDS.filter(
      (record) => record.id === 'library:@theorem/sdk',
    )
    const context = continuationContext(given({ records: only }))
    expect(context.budget.dropped).toContain('library:@theorem/runtime')
    expect(context.docs.map((doc) => doc.id)).toEqual(['library:@theorem/sdk'])
  })

  test('the executable examples the selected records carry', () => {
    const context = continuationContext(given())
    for (const example of context.examples)
      expect(
        continuationText(context).includes(example.title) ||
          example.arguments !== undefined,
      ).toBe(true)
    expect(
      context.examples.every((example) =>
        example.record.startsWith('library:@theorem/'),
      ),
    ).toBe(true)
  })

  test('the obligations that keep what it writes reopenable', () => {
    const context = continuationContext(given())
    const ids = context.obligations.map((obligation) => obligation.id)
    expect(ids).toEqual(['codec', 'runtime', 'operation', 'revision'])
    const codec = context.obligations[0]!
    expect(codec.of).toEqual([`theorem.example/mass@1`])
    expect(context.obligations[1]!.of).toEqual([
      '@theorem/runtime@1',
      '@theorem/sdk@1',
    ])
    expect(context.obligations[3]!.statement).toContain('dispatch')
    for (const obligation of context.obligations)
      expect(continuationText(context)).toContain(obligation.statement)
  })
})

describe('which targets are available', () => {
  test('is read from what compute discovery answered, target by target', () => {
    const providers = providersOf({
      targets: [
        {
          target: 'local',
          state: 'unavailable',
          ready: false,
          via: "this host's own Theorem Python",
          cost: 'free',
          unavailable: {
            reason: 'this host has no Theorem Python',
            recovery: 'Install uv',
          },
          alternatives: ['sprite'],
        },
        {
          target: 'sprite',
          state: 'ready',
          ready: true,
          via: "the tenant's own Fly Sprite",
          cost: 'included',
        },
      ],
    })
    expect(providers.available).toEqual([
      {
        target: 'sprite',
        via: "the tenant's own Fly Sprite",
        cost: 'included',
      },
    ])
    expect(providers.unavailable).toEqual([
      {
        target: 'local',
        reason: 'this host has no Theorem Python',
        recovery: 'Install uv',
        alternatives: ['sprite'],
      },
    ])
  })

  test('is empty, not invented, when nothing was discovered', () => {
    expect(providersOf(undefined)).toEqual({ available: [], unavailable: [] })
    const context = continuationContext(given())
    expect(context.providers.available).toEqual([])
  })

  test('is carried into the request it names, and says why not', () => {
    const context = continuationContext(
      given({
        discovered: {
          targets: [
            {
              target: 'span',
              state: 'unavailable',
              ready: false,
              via: 'a remote job',
              unavailable: { reason: 'no credential for this tenant' },
            },
          ],
        },
      }),
    )
    const text = continuationText(context)
    expect(text).toContain('span')
    expect(text).toContain('no credential for this tenant')
  })
})
