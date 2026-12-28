// SOURCING: bun:test
import { describe, expect, test } from 'bun:test'
import {
  approvalFingerprint,
  argsPresentation,
  awaitsDecision,
  canGrantChoice,
  choicesOf,
  displayField,
  displaySummary,
  outcomeOf,
  readApproval,
  toneOf,
} from './approval'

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

  test('spells out hidden and direction-changing characters while keeping ordinary text unchanged', () => {
    const ordinary = readApproval(
      artifact({
        approvalId: 'a1',
        toolCallId: 't1',
        toolName: 'run_shell',
        summary: 'Run unit tests in mobile',
        risk: 'low',
        options: [{ optionId: 'o1', kind: 'allow_once', name: 'Allow once' }],
      }),
    )!
    expect(displaySummary(ordinary.summary)).toBe('Run unit tests in mobile')
    expect(displayField(ordinary.toolName)).toBe('run_shell')
    expect(choicesOf(ordinary)[0]!.label).toBe('Allow once')

    const word = 'x'.repeat(40)
    expect(displaySummary(`Run ${word}\u200B${word}\u200Bx`)).toBe(`Run ${word}${word}x`)

    const hidden = readApproval(
      artifact({
        approvalId: 'a2',
        toolCallId: 't2',
        toolName: 'run\u202Eshell',
        summary: 'Copy\u00A0file\u200Bname.txt',
        risk: 'low',
        status: 'failed',
        approved: true,
        reason: 'Blocked\u202Ereason',
        options: [{ optionId: 'o1', kind: 'allow_once', name: 'Allow\u200Bonce' }],
      }),
    )!
    expect(displaySummary(hidden.summary)).toBe('Copy⟨U+00A0⟩file⟨U+200B⟩name.txt')
    expect(displayField(hidden.toolName)).toBe('run⟨U+202E⟩shell')
    expect(choicesOf(hidden)[0]!.label).toBe('Allow⟨U+200B⟩once')
    expect(outcomeOf(hidden)).toBe('Blocked⟨U+202E⟩reason')
  })

  test('keeps short arguments whole, flags long arguments past 8 lines or 600 drawn chars, and holds Allow until full text is reachable and settled', () => {
    const shortArgs = '{"cmd":"ls -la"}'
    const short = argsPresentation(shortArgs)
    expect(short.truncated).toBe(false)
    expect(short.preview).toBe(shortArgs)
    expect(short.hiddenNote).toBeUndefined()
    expect(
      canGrantChoice({
        waiting: true,
        truncated: short.truncated,
        expanded: true,
        settled: false,
        sending: false,
      }),
    ).toBe(false)
    expect(
      canGrantChoice({
        waiting: true,
        truncated: short.truncated,
        expanded: true,
        settled: true,
        sending: false,
      }),
    ).toBe(true)

    const longLines = Array.from(
      { length: 12 },
      (_, i) => `line ${i + 1}${i === 11 ? ' \u202Esecret' : ''}`,
    ).join('\n')
    const long = argsPresentation(longLines)
    expect(long.truncated).toBe(true)
    expect(long.totalLines).toBe(12)
    expect(long.shownLines).toBe(8)
    expect(long.hiddenNote).toContain('Showing 8 of 12 lines')
    const fullText = long.blocks.map((block) => block.parts.map((part) => part.text).join('')).join('\n')
    expect(fullText).toContain('line 12 ⟨U+202E⟩secret')

    // Allow stays off until expanded AND settled; refusing is gated separately in the card.
    expect(
      canGrantChoice({ waiting: true, truncated: true, expanded: false, settled: true, sending: false }),
    ).toBe(false)
    expect(
      canGrantChoice({ waiting: true, truncated: true, expanded: true, settled: false, sending: false }),
    ).toBe(false)
    expect(
      canGrantChoice({ waiting: true, truncated: true, expanded: true, settled: true, sending: false }),
    ).toBe(true)

    // A single line that expands past 600 drawn characters via hidden characters is also marked truncated.
    const expandedLine = '\u200B\u200C'.repeat(100)
    const expandedArgs = argsPresentation(expandedLine)
    expect(expandedArgs.truncated).toBe(true)
    expect(expandedArgs.preview).toContain('⟨U+200B⟩')
    expect(expandedArgs.preview.endsWith('…')).toBe(true)

    // Changing argsText changes the fingerprint so expansion and settle re-arm.
    const a = readApproval(artifact({ approvalId: 'a', toolCallId: 't', summary: 'Run' }))!
    expect(approvalFingerprint(a, 'first')).not.toBe(approvalFingerprint(a, 'second'))
  })
})
