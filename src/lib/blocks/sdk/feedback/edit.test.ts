// SOURCING: bun:test over the visible half of a construction edit (SPEC 4.3,
// TR-02): what it would change is shown before it is made, it commits once
// through the one path (one revision, one undo), and going back says which value
// it went back to — as a new revision, never a rewind.
import { describe, expect, test } from 'bun:test'
import { Construction } from '../construction'
import { MASS_DEFINITION } from '../mass'
import type { SemanticOperation } from '../operations'
import { editable } from './edit'

const source = {
  kind: 'document' as const,
  documentId: 'feedback-edit',
  position: '1',
  contentDigest: 'sha256:edit',
}

/** A length, in metres, with the rod's own bounds: a construction edit. */
const setLength: SemanticOperation<{ length: number }> = {
  name: 'rod.length',
  version: '1',
  summary: 'Sets how long the rod is, in metres.',
  effect: 'construction',
  target: 'theorem.example/rod',
  units: { length: 'm' },
  input: {
    type: 'object',
    required: ['length'],
    additionalProperties: false,
    properties: { length: { type: 'number' } },
  },
  output: { type: 'object' },
  representation: { schema: 'theorem.example/rod', version: '1' },
  reproducibility: 'deterministic',
  recovery: ['reopen'],
  preconditions: [{ kind: 'in-range', argument: 'length', min: 0.6, max: 2.4 }],
  accepts: (input): input is { args: { length: number } } & never =>
    typeof input === 'object' && input !== null && 'args' in input,
  run: (call) => ({ state: call.args }),
}

/** A rod whose state is its length: the shape a construction edit changes. */
const ROD = {
  ...MASS_DEFINITION,
  id: 'theorem.example/rod',
  version: '1',
  operations: ['rod.length'],
  accessibility: {
    role: 'slider' as const,
    roleDescription: 'rod length',
    label: 'Rod length',
    describe: (state: unknown) =>
      `${(state as { length: number }).length.toFixed(2)} metres`,
  },
  state: {
    schema: 'theorem.example/rod-state',
    codec: {
      name: 'theorem.example/rod',
      version: '1',
      encode: (state: unknown) => ({
        length: (state as { length: number }).length,
      }),
      decode: (encoded: unknown) => encoded as { length: number },
    },
  },
  initial: () => ({ length: 1.6 }),
  ports: [],
}

function scene(): Construction {
  const construction = new Construction({
    definitions: [ROD],
    source,
  })
  construction.define(setLength)
  construction.instantiate({
    id: 'rod/1',
    definition: { id: ROD.id, version: ROD.version },
  })
  return construction
}

const editing = (construction: Construction) =>
  editable({
    construction,
    operation: 'rod.length',
    target: 'rod/1',
    consequence: ({ after }) =>
      after === undefined ? [] : ['The run starts again at the new length.'],
  })

describe('a construction edit shows its consequence, commits once, and undoes in words (SPEC 4.3)', () => {
  test('a preview says what would change and changes nothing', async () => {
    const construction = scene()
    const revision = construction.revision
    const preview = await editing(construction).preview({ length: 2 })
    expect(preview.accepted).toBe(true)
    expect(preview.state).toEqual({ length: 2 })
    expect(preview.consequences).toEqual([
      'Rod length 1.6 m → 2 m',
      'The run starts again at the new length.',
    ])
    expect(preview.undoable).toBe(true)
    // Nothing was applied, and no revision was taken.
    expect(construction.state('rod/1')).toEqual({ length: 1.6 })
    expect(construction.revision).toBe(revision)
  })

  test('a refused preview names the bound it broke', async () => {
    const preview = await editing(scene()).preview({ length: 3 })
    expect(preview.accepted).toBe(false)
    expect(preview.refusal?.code).toBeDefined()
    expect(preview.words).toContain('would not change')
    expect(preview.consequences).toEqual([])
  })

  test('committing is one revision and one undo, and the undo names the value it went back to', async () => {
    const construction = scene()
    const revision = Number(construction.revision)
    const made = await editing(construction).commit({ length: 2 })
    expect(made.outcome).toBe('accepted')
    expect(made.words).toBe(
      'Rod length 1.6 m → 2 m The run starts again at the new length.',
    )
    expect(Number(construction.revision)).toBe(revision + 1)

    const undone = editing(construction).undo()
    expect(undone).toBeDefined()
    expect(undone!.operation.name).toBe('rod.length')
    // A new revision, never the old number again.
    expect(Number(undone!.revision)).toBe(revision + 2)
    expect(undone!.restored[0]?.words).toBe('Rod length: 1.60 metres')
    expect(undone!.words).toContain('rod.length undone')
    expect(undone!.words).toContain('1.60 metres')
    expect(construction.state('rod/1')).toEqual({ length: 1.6 })
  })

  test('nothing left to undo says nothing instead of guessing', () => {
    // A scene built by the author has no act behind it: building is not an edit.
    expect(editing(scene()).undo()).toBeUndefined()
  })
})
