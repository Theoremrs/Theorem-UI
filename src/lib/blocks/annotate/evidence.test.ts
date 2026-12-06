// SOURCING: bun:test over TR-20/AC-20 — an annotation is about a semantic
// subject, not about where that subject is drawn; a note that states something
// about a state names the exact run/revision/step it read; and when that state
// moves on the note either re-reads through the derivation it declared or says
// plainly that it is about the moment it kept. The scene is the SDK's own
// construction (`@theorem/sdk`'s `Construction`, its mass and its delete act),
// so the seam this file tests is the one an App uses; nothing here is a second
// object store.
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_RUNTIME_SCHEMA } from '@theorem/runtime'
import type { ObservationRef } from '@theorem/runtime'
import { Construction } from '../sdk/construction'
import {
  CONSTRUCTION_ACTS,
  defineConstructionOperations,
} from '../sdk/construction-ops'
import { MASS_DEFINITION, MASS_MOVE, massMove } from '../sdk/mass'
import type { AnyDefinition } from '../sdk/types'
import { anchorStore } from './anchors'
import {
  assumptionOf,
  bindingProblems,
  deriveOf,
  evaluateClaim,
  momentAnchor,
  placedAnchor,
  subjectAnchor,
  stateOf,
} from './evidence'
import type { EvidenceBinding } from './evidence'
import { objectAnchor } from '../sdk/adapters/contract'

const source = {
  kind: 'document' as const,
  documentId: 'annotated-descent',
  position: '1',
  contentDigest: 'sha256:annotated-descent',
}

const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
const DEFINITIONS: ReadonlyArray<AnyDefinition> = [MASS_DEFINITION]

/** A scene with one mass, at the place it is given, and the acts to delete it. */
function scene(ids: ReadonlyArray<string> = ['mass/a']) {
  const construction = new Construction({ definitions: DEFINITIONS, source })
  construction.define(massMove)
  defineConstructionOperations(construction)
  for (const id of ids)
    construction.instantiate({ id, definition: MASS, args: { x: 0, y: 0 } })
  return construction
}

/** The moment a construction log holds for a scene as it stands. */
function moment(construction: Construction, id: string): ObservationRef {
  const subject = construction.subject(id)
  if (!subject || subject.kind !== 'object') throw new Error(`no ${id}`)
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: 'construction:annotated-descent',
    index: subject.object.revision,
    domain: 'x-construction',
    time: subject.object.revision,
    stateDigest: `sha256:${'0'.repeat(64)}`,
    // The digest is the store's; a claim compares the state it kept instead.
  }
}

/** A claim on an object as the scene holds it now, with what it read. */
function claimOn(construction: Construction, id: string): EvidenceBinding {
  const subject = construction.subject(id)
  if (!subject) throw new Error(`no subject ${id}`)
  return {
    subject,
    evidence: {
      observation: moment(construction, id),
      state: stateOf(subject),
    },
  }
}

const move = async (construction: Construction, id: string, x: number) => {
  const receipt = await construction.dispatch(MASS_MOVE, {
    target: { id, definition: MASS },
    args: { x, y: 0 },
    entry: 'pointer',
  })
  if (receipt.outcome !== 'accepted') throw new Error(JSON.stringify(receipt))
  return receipt
}

describe('what an annotation is about (TR-20)', () => {
  test('the subject, by identity — not the place it happens to be drawn', () => {
    const construction = scene()
    const subject = construction.subject('mass/a')!
    // The renderer's own name for an object, so a note written in one renderer
    // is the same note in another.
    expect(subjectAnchor(subject)).toBe(objectAnchor('mass/a'))
    expect(subjectAnchor(subject)).not.toContain('0')
    // A camera move rewrites where the object is drawn; what the note is about
    // is not part of that.
    const anchors = anchorStore()
    anchors.set(subjectAnchor(subject), {
      box: { x: 10, y: 20, width: 4, height: 4 },
      visible: true,
    })
    const before = placedAnchor(subject, anchors)
    anchors.set(subjectAnchor(subject), {
      box: { x: 300, y: 40, width: 2, height: 2 },
      visible: true,
    })
    anchors.commit()
    const after = placedAnchor(subject, anchors)
    expect(before?.box).toEqual({ x: 10, y: 20, width: 4, height: 4 })
    expect(after?.box).toEqual({ x: 300, y: 40, width: 2, height: 2 })
    expect(
      evaluateClaim(claimOn(construction, 'mass/a'), construction),
    ).toEqual(evaluateClaim(claimOn(construction, 'mass/a'), construction))
  })

  test('another object drawn where it was is not its subject', () => {
    const construction = scene(['mass/a', 'mass/b'])
    const subject = construction.subject('mass/a')!
    const anchors = anchorStore()
    // The replacement is drawn exactly where the first one was.
    anchors.set(objectAnchor('mass/b'), {
      box: { x: 10, y: 20, width: 4, height: 4 },
      visible: true,
    })
    expect(placedAnchor(subject, anchors)).toBeUndefined()
  })
})

describe('the evidence a state-specific claim rests on', () => {
  test('names the run, the revision and the state it read', () => {
    const construction = scene()
    const binding = claimOn(construction, 'mass/a')
    expect(bindingProblems(binding)).toEqual([])
    const verdict = evaluateClaim(binding, construction)
    expect(verdict.validity).toBe('current')
    expect(verdict.anchor).toBe('object:mass/a')
    expect(verdict.evidence?.observation.runId).toBe(
      'construction:annotated-descent',
    )
    expect(verdict.evidence?.observation.time).toBe('0')
  })

  test('is refused when the claim states a value it never read', () => {
    const construction = scene()
    const subject = construction.subject('mass/a')!
    const problems = bindingProblems({
      subject,
      derivation: {
        name: 'position',
        version: '1',
        read: (state: any) => state.position,
      },
    })
    expect(problems).toEqual([
      'a claim that reads a value must name the moment it read it',
    ])
  })

  test('is refused when the revision it read is not the one the subject names', () => {
    const construction = scene()
    const binding = claimOn(construction, 'mass/a')
    const wrong: EvidenceBinding = {
      ...binding,
      subject: {
        kind: 'object',
        object: { ...(binding.subject as any).object, revision: '7' },
      },
    }
    expect(bindingProblems(wrong)).toEqual([
      'the evidence was read at revision 0, and the subject names revision 7',
    ])
  })
})

describe('a claim whose supporting state changes', () => {
  test('follows it through the derivation it declared', async () => {
    const construction = scene()
    const binding: EvidenceBinding = {
      ...claimOn(construction, 'mass/a'),
      derivation: deriveOf('position.x', '1', (state: any) => state.position.x),
    }
    const atRest = evaluateClaim(binding, construction)
    expect(atRest.validity).toBe('current')
    expect(atRest.reading).toEqual({ value: 0, revision: '0' })
    await move(construction, 'mass/a', 3)
    const moved = evaluateClaim(binding, construction)
    expect(moved.validity).toBe('updated')
    expect(moved.reading).toEqual({ value: 3, revision: '1' })
    // The moment it was written about is kept with it.
    expect(moved.evidence?.observation.time).toBe('0')
    expect(moved.evidence?.state).toBe(binding.evidence?.state)
  })

  test('becomes explicitly historical when it declared no derivation', async () => {
    const construction = scene()
    const binding = claimOn(construction, 'mass/a')
    await move(construction, 'mass/a', 3)
    const verdict = evaluateClaim(binding, construction)
    expect(verdict.validity).toBe('historical')
    expect(verdict.because).toBe(
      'read at revision 0; the subject is at revision 1',
    )
    expect(verdict.evidence?.state).toBe(binding.evidence?.state)
    expect(verdict.reading).toBeUndefined()
  })

  test('is invalid when the assumption it was written under stops holding', async () => {
    const construction = scene()
    const binding: EvidenceBinding = {
      ...claimOn(construction, 'mass/a'),
      derivation: deriveOf('position.x', '1', (state: any) => state.position.x),
      assumption: assumptionOf(
        'it is still where it started',
        (state: any) => state.position.x === 0,
      ),
    }
    expect(evaluateClaim(binding, construction).validity).toBe('current')
    await move(construction, 'mass/a', 3)
    const verdict = evaluateClaim(binding, construction)
    expect(verdict.validity).toBe('invalid')
    expect(verdict.because).toBe(
      'it is still where it started: it held at revision 0 and no longer does',
    )
  })
})

describe('a subject that goes, and the history that stays', () => {
  test('a deleted subject is kept as history and never rebounds', async () => {
    const construction = scene(['mass/a'])
    const binding = claimOn(construction, 'mass/a')
    const deleted = await construction.dispatch(CONSTRUCTION_ACTS.delete, {
      target: { id: 'mass/a', definition: MASS },
      args: {},
      entry: 'pointer',
    })
    expect(deleted.outcome).toBe('accepted')
    // A new object, drawn in the same place, under its own identity.
    construction.instantiate({
      id: 'mass/b',
      definition: MASS,
      args: { x: 0, y: 0 },
    })
    const verdict = evaluateClaim(binding, construction)
    expect(verdict.validity).toBe('historical')
    expect(verdict.anchor).toBe('object:mass/a')
    expect(verdict.anchor).not.toBe(objectAnchor('mass/b'))
    expect(verdict.because).toBe('the subject was taken out at revision 1')
    expect(verdict.evidence?.state).toBe(binding.evidence?.state)
  })

  test('a subject nothing in the scene ever was is unresolved, not rebound', () => {
    const construction = scene(['mass/b'])
    const subject = {
      kind: 'object' as const,
      object: {
        id: 'mass/a',
        definition: MASS,
        revision: '0',
        state: {
          codec: { name: 'theorem.example/mass', version: '1' },
          value: { position: { x: 0, y: 0 } },
        },
      },
    }
    const verdict = evaluateClaim({ subject }, construction)
    expect(verdict.validity).toBe('unresolved')
    expect(verdict.anchor).toBe('object:mass/a')
  })
})

describe('a claim on one moment of a run', () => {
  test('stays about that step when the run goes on', async () => {
    const construction = scene()
    const subject = construction.subject('mass/a')!
    const step = moment(construction, 'mass/a')
    const binding: EvidenceBinding = {
      subject: { kind: 'moment', observation: step },
      evidence: { observation: step, state: stateOf(subject) },
      derivation: deriveOf('position.x', '1', (state: any) => state.position.x),
    }
    // The run continued: another step, another revision.
    await move(construction, 'mass/a', 4)
    const verdict = evaluateClaim(binding, construction)
    expect(verdict.validity).toBe('current')
    expect(verdict.reading).toEqual({ value: 0, revision: '0' })
    expect(verdict.anchor).toBe(momentAnchor(step))
    expect(verdict.because).toBeUndefined()
  })
})
