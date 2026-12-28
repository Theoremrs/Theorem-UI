import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import { AssignmentHandoffPanel } from './assignment-handoff-panel'

afterEach(() => cleanup())

function setInputValue(el: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

const SAMPLE_ASSIGNMENT = {
  assignmentId: 'assign-42',
  featureId: 'feat-canvas',
  featureTitle: 'Multi-Canvas Governance',
  specRevision: 'spec-rev-3',
  rubricRevision: 2,
  readyForReview: false,
  handoffPacket: {
    packetId: 'pkt-1',
    priorCandidateRevision: 'sha-old',
    unresolvedGaps: ['Add archive restore button'],
    priorDecisions: ['Keep Editor.js settled'],
  },
  attempts: [
    {
      attemptId: 'att-1',
      runId: 'run-1',
      continuationId: 'cont-1',
      candidateRevision: 'sha-old',
      status: 'parked' as const,
      activationCount: 1,
      settledEffectIds: ['eff-1'],
    },
  ],
}

describe('AssignmentHandoffPanel (W-09, W-10, W-12, AC-31)', () => {
  test('separates fresh attempt from same-run resume and withholds official review controls from implementers', async () => {
    const events: string[] = []
    const { container } = await render(
      <AssignmentHandoffPanel
        assignment={SAMPLE_ASSIGNMENT}
        callerRole="implementer"
        onSubmitClaim={(s) => events.push(`claim:${s}`)}
        onMarkReadyForReview={() => events.push('ready')}
        onStartFreshAttempt={(rev, pkt) => events.push(`fresh:${rev}:${pkt ?? ''}`)}
        onResumeSameRun={(attId) => events.push(`resume:${attId}`)}
        onRecordConformanceReview={() => events.push('conformance')}
        onRecordAcceptanceDecision={() => events.push('acceptance')}
      />,
    )

    expect(buttonNamed(container, 'Record conformance review')).toBeUndefined()
    expect(buttonNamed(container, 'Record human acceptance')).toBeUndefined()

    await click(buttonNamed(container, 'Resume same run')!)
    const revInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Next candidate revision"]',
    )!
    await act(async () => {
      setInputValue(revInput, 'sha-new')
    })
    await act(async () => {
      revInput.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await click(buttonNamed(container, 'Mark ready for review')!)

    expect(events).toEqual(['resume:att-1', 'fresh:sha-new:pkt-1', 'ready'])
  })

  test('exposes official acceptance decision only to acceptance assessors', async () => {
    const accepted: Array<[number, string]> = []
    const { container } = await render(
      <AssignmentHandoffPanel
        assignment={SAMPLE_ASSIGNMENT}
        callerRole="acceptance_assessor"
        onSubmitClaim={() => {}}
        onMarkReadyForReview={() => {}}
        onStartFreshAttempt={() => {}}
        onResumeSameRun={() => {}}
        onRecordConformanceReview={() => {}}
        onRecordAcceptanceDecision={(pct, rationale) => {
          accepted.push([pct, rationale])
        }}
      />,
    )

    expect(buttonNamed(container, 'Record conformance review')).toBeUndefined()
    const scoreInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Official score percent"]',
    )!
    const rationaleInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Official review rationale"]',
    )!
    await act(async () => {
      setInputValue(scoreInput, '95')
      setInputValue(rationaleInput, 'Verified UX flow')
    })
    await click(buttonNamed(container, 'Record human acceptance')!)
    expect(accepted).toEqual([[95, 'Verified UX flow']])
  })
})
