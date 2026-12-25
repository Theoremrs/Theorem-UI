// SOURCING: bun:test
import { describe, expect, test } from 'bun:test'
import { awaitsDecision, choicesOf, outcomeOf, readApproval, toneOf } from './approval'

const artifact = (approval: Record<string, unknown>) => ({ theoremApproval: approval })

describe('approval snapshot', () => {
  test('needs an approval and tool call id', () => {
    expect(readApproval(undefined)).toBeUndefined()
    expect(readApproval(artifact({ approvalId: 'a' }))).toBeUndefined()
    expect(readApproval(artifact({ approvalId: 'a', toolCallId: 't' }))?.status).toBe('pending')
  })

  test('awaits a decision only while undecided and open', () => {
    const open = readApproval(artifact({ approvalId: 'a', toolCallId: 't', status: 'requires_action' }))!
    const decided = readApproval(
      artifact({ approvalId: 'a', toolCallId: 't', status: 'requires_action', approved: true }),
    )!
    const closed = readApproval(artifact({ approvalId: 'a', toolCallId: 't', status: 'expired' }))!
    expect(awaitsDecision(open)).toBe(true)
    expect(awaitsDecision(decided)).toBe(false)
    expect(awaitsDecision(closed)).toBe(false)
    expect(outcomeOf(decided)).toBe('Allowed')
    expect(outcomeOf(closed)).toBe('Not answered')
  })

  test('draws only an approval that stood as success', () => {
    const settled = (status: string, approved?: boolean) => {
      const approval = readApproval(artifact({ approvalId: 'a', toolCallId: 't', status, approved }))!
      return [outcomeOf(approval), toneOf(approval)]
    }
    expect(settled('complete', true)).toEqual(['Allowed', 'success'])
    expect(settled('complete', false)).toEqual(['Denied', 'neutral'])
    expect(settled('failed', false)).toEqual(['Denied', 'neutral'])
    expect(settled('failed', true)).toEqual(['Failed', 'error'])
    expect(settled('incomplete')).toEqual(['Not answered', 'neutral'])
  })

  test('shows the reason the server gives for a request that did not stand', () => {
    const shown = (status: string, approved: boolean | undefined, reason: string) =>
      outcomeOf(readApproval(artifact({ approvalId: 'a', toolCallId: 't', status, approved, reason }))!)
    const replaced = 'A newer request replaced this one.'
    const unwritten = 'Approved, but the file was not written: it changed after review.'
    expect(shown('incomplete', undefined, replaced)).toBe(replaced)
    expect(shown('failed', true, unwritten)).toBe(unwritten)
    // A decision that stood or was refused is said in its own word.
    expect(shown('complete', true, replaced)).toBe('Allowed')
    expect(shown('complete', false, replaced)).toBe('Denied')
  })

  test('offers allow and deny when the request names no options', () => {
    const approval = readApproval(artifact({ approvalId: 'a', toolCallId: 't' }))!
    expect(choicesOf(approval).map((choice) => choice.choice)).toEqual([
      { decision: 'allow' },
      { decision: 'deny' },
    ])
  })

  test('orders known option kinds and keeps unknown ones last', () => {
    const approval = readApproval(
      artifact({
        approvalId: 'a',
        toolCallId: 't',
        options: [
          { optionId: 'x', kind: 'future_kind', name: 'Later' },
          { optionId: 'r', kind: 'reject_once', name: 'Reject' },
          { optionId: 'o', kind: 'allow_once', name: 'Once' },
          { optionId: 'bad' },
        ],
      }),
    )!
    expect(choicesOf(approval).map((choice) => [choice.label, choice.grants])).toEqual([
      ['Once', true],
      ['Reject', false],
      ['Later', false],
    ])
  })
})
