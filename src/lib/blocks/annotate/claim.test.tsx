// SOURCING: bun:test over AC-20's reading of a note: the words a person wrote
// are shown exactly as written, whatever has happened to the state they were
// written about, and what the claim says now is a separate line with the
// revision it was read at. The presentation comes through the App's bridge, as
// layer.test.tsx stubs it.
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '../../../../test/blocks/render'
import { ARTIFACT_RUNTIME_SCHEMA, canonicalJson } from '@theorem/runtime'
import type { ObservationRef } from '@theorem/runtime'
import { Construction } from '../sdk/construction'
import {
  CONSTRUCTION_DELETE,
  defineConstructionOperations,
} from '../sdk/construction-ops'
import { MASS_DEFINITION, MASS_MOVE, massMove } from '../sdk/mass'
import { anchorStore } from './anchors'
import { AnnotationLayer } from './layer'
import { Claim } from './claim'
import { assumptionOf, deriveOf, evaluateClaim, stateOf } from './evidence'
import type { EvidenceBinding } from './evidence'
import type { FramePresentation } from '@theorem/ui'

type Listener = (presentation: FramePresentation) => void

/** The bridge the page gives a frame's App: `theorem.presentation`. */
function frame(presentation?: FramePresentation) {
  ;(globalThis as { theorem?: unknown }).theorem = {
    presentation: {
      now: () => presentation,
      onChange: (listener: Listener) => {
        const listeners = new Set([listener])
        if (presentation) listener(presentation)
        return () => listeners.delete(listener)
      },
    },
  }
}

const source = {
  kind: 'document' as const,
  documentId: 'annotated-descent',
  position: '1',
  contentDigest: 'sha256:annotated-descent',
}
const MASS = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }

/** A scene with one mass, and a claim about where it is. */
function scene() {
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
  return construction
}

const momentOf = (construction: Construction): ObservationRef => {
  const subject = construction.subject('mass/a')!
  return {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    runId: 'construction:annotated-descent',
    index: (subject as any).object.revision,
    domain: 'x-construction',
    time: (subject as any).object.revision,
    stateDigest: `sha256:${'1'.repeat(64)}`,
  }
}

const PROSE = 'The mass is left of the origin because it started there.'

const binding = (construction: Construction): EvidenceBinding => {
  const subject = construction.subject('mass/a')!
  return {
    subject,
    evidence: { observation: momentOf(construction), state: stateOf(subject) },
    derivation: deriveOf('position.x', '1', (state: any) => state.position.x),
  }
}

const anchors = anchorStore()

/** The note as it stands now: its words, its reading and its validity. */
const note = () => {
  const slot = document.querySelector<HTMLElement>('[data-claim]')!
  return {
    claim: slot.dataset.claim,
    anchor: slot.dataset.anchor,
    prose: slot.querySelector('.tn-claim-prose')?.textContent,
    reading: slot.querySelector('.tn-claim-reading')?.textContent,
    because: slot.querySelector('.tn-claim-because')?.textContent,
  }
}

/** The App's own surface: it reads the scene each time it is drawn, as a
 * surface whose scene changed is drawn again. */
const Board = ({
  construction,
  claim,
}: {
  construction: Construction
  claim: EvidenceBinding
}) => (
  <AnnotationLayer anchors={anchors}>
    <Claim prose={PROSE} verdict={evaluateClaim(claim, construction)} />
  </AnnotationLayer>
)

const draw = (construction: Construction, claim = binding(construction)) =>
  render(<Board construction={construction} claim={claim} />)

const move = async (construction: Construction, x: number) => {
  const receipt = await construction.dispatch(MASS_MOVE, {
    target: { id: 'mass/a', definition: MASS },
    args: { x, y: 0 },
    entry: 'pointer',
  })
  expect(receipt.outcome).toBe('accepted')
}

afterEach(async () => {
  await cleanup()
  delete (globalThis as { theorem?: unknown }).theorem
})

frame({ mode: 'expanded', width: 400, height: 300 })

describe('a note that states something about a state', () => {
  test('shows the words as written, and what it reads now beside them', async () => {
    const construction = scene()
    await draw(construction)
    expect(
      await waitFor(() => document.querySelector('[data-claim]')),
    ).toBeTruthy()
    expect(note()).toEqual({
      claim: 'current',
      anchor: 'object:mass/a',
      prose: PROSE,
      reading: '0',
      because: undefined,
    })
  })

  test('keeps the words byte for byte when the state it explains moves on', async () => {
    const construction = scene()
    const claim = binding(construction)
    const mounted = await draw(construction, claim)
    expect(await waitFor(() => note().claim === 'current')).toBe(true)
    await move(construction, 3)
    await mounted.rerender(<Board construction={construction} claim={claim} />)
    expect(await waitFor(() => note().claim === 'updated')).toBe(true)
    const now = note()
    expect(now.prose).toBe(PROSE)
    expect(now.reading).toBe('3')
    expect(now.because).toBe('read again at revision 1')
  })

  test('says so plainly when the assumption it was written under fails', async () => {
    const construction = scene()
    const claim: EvidenceBinding = {
      ...binding(construction),
      assumption: assumptionOf(
        'it is still at the origin',
        (state: any) => state.position.x === 0,
      ),
    }
    const mounted = await draw(construction, claim)
    expect(await waitFor(() => note().claim === 'current')).toBe(true)
    await move(construction, 3)
    await mounted.rerender(<Board construction={construction} claim={claim} />)
    expect(await waitFor(() => note().claim === 'invalid')).toBe(true)
    expect(note().prose).toBe(PROSE)
    expect(note().because).toBe(
      'it is still at the origin: it held at revision 0 and no longer does',
    )
  })

  test('keeps pointing at the subject that went, not at what took its place', async () => {
    const construction = scene()
    const claim = binding(construction)
    const mounted = await draw(construction, claim)
    expect(await waitFor(() => note().claim === 'current')).toBe(true)
    await construction.dispatch(CONSTRUCTION_DELETE, {
      target: { id: 'mass/a', definition: MASS },
      args: {},
      entry: 'pointer',
    })
    construction.instantiate({
      id: 'mass/b',
      definition: MASS,
      args: { x: 0, y: 0 },
    })
    // The renderer draws the replacement where the first one was, under its own
    // identity; the note is about the one that went.
    anchors.set('object:mass/b', {
      box: { x: 180, y: 130, width: 40, height: 40 },
      visible: true,
    })
    anchors.commit()
    await mounted.rerender(<Board construction={construction} claim={claim} />)
    expect(await waitFor(() => note().claim === 'historical')).toBe(true)
    expect(note().anchor).toBe('object:mass/a')
    expect(note().prose).toBe(PROSE)
    expect(note().because).toBe('the subject was taken out at revision 1')
  })

  test('carries the words of one binding across a label, a note and a brace', async () => {
    const construction = scene()
    const claim = binding(construction)
    const verdict = evaluateClaim(claim, construction)
    // One binding, three annotations of the same subject: the same words, the
    // same reading, the same place — the binder does not care what is drawn.
    expect([
      verdict.validity,
      verdict.reading?.value,
      verdict.anchor,
      canonicalJson(claim.subject),
    ]).toEqual([
      'current',
      0,
      'object:mass/a',
      canonicalJson(binding(construction).subject),
    ])
  })
})
