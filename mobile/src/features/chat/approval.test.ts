// SOURCING: bun:test
import { describe, expect, test } from 'bun:test'
import { visibleTextBlocks, visibleTextSegments } from '../../../../src/lib/theorem/visible-text'
import {
  ARGS_PREVIEW_CHARS,
  ARGS_PREVIEW_LINES,
  approvalFingerprint,
  argsPresentation,
  awaitsDecision,
  canGrantChoice,
  choicesOf,
  disabledGrantHint,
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

  test('orders known option kinds, keeps unknown ones last, and gates every option not known to be a refusal', () => {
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
    expect(choicesOf(approval).map((choice) => [choice.label, choice.grants, choice.primary])).toEqual([
      ['Once', true, true],
      ['Reject', false, false],
      ['Later', true, false],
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

  test('keeps short arguments whole, flags long arguments past 8 lines or 600 drawn chars, and holds Allow with VoiceOver hints until full text is reachable and settled', () => {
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
      disabledGrantHint({
        waiting: true,
        truncated: short.truncated,
        expanded: true,
        settled: false,
        sending: false,
      }),
    ).toContain('Wait a moment')
    expect(
      canGrantChoice({
        waiting: true,
        truncated: short.truncated,
        expanded: true,
        settled: true,
        sending: false,
      }),
    ).toBe(true)
    expect(
      disabledGrantHint({
        waiting: true,
        truncated: short.truncated,
        expanded: true,
        settled: true,
        sending: false,
      }),
    ).toBeUndefined()

    const longLines = Array.from(
      { length: 12 },
      (_, i) => `line ${i + 1}${i === 11 ? ' \u202Esecret' : ''}`,
    ).join('\n')
    const long = argsPresentation(longLines)
    expect(long.truncated).toBe(true)
    expect(long.totalLines).toBe(12)
    expect(long.shownLines).toBe(8)
    expect(long.hiddenNote).toContain('Showing 8 of 12 lines')
    // Full blocks are computed lazily on open and contain the trailing hidden character.
    const fullText = visibleTextBlocks(longLines)
      .map((block) => block.parts.map((part) => part.text).join(''))
      .join('\n')
    expect(fullText).toContain('line 12 ⟨U+202E⟩secret')

    expect(
      canGrantChoice({ waiting: true, truncated: true, expanded: false, settled: true, sending: false }),
    ).toBe(false)
    expect(
      disabledGrantHint({ waiting: true, truncated: true, expanded: false, settled: true, sending: false }),
    ).toContain('Show the full arguments')
    expect(
      canGrantChoice({ waiting: true, truncated: true, expanded: true, settled: false, sending: false }),
    ).toBe(false)
    expect(
      canGrantChoice({ waiting: true, truncated: true, expanded: true, settled: true, sending: false }),
    ).toBe(true)

    const approval = readApproval(artifact({ approvalId: 'a', toolCallId: 't', summary: 'Run' }))!
    expect(approvalFingerprint(approval, shortArgs)).not.toBe(approvalFingerprint(approval, longLines))
  })

  test('preview builds from spelled-out text, never invents or splits marks, and never cuts inside an emoji even without Intl.Segmenter', () => {
    const savedSegmenter = Intl.Segmenter
    try {
      // Simulate Hermes where Intl.Segmenter is absent.
      ;(Intl as unknown as { Segmenter?: unknown }).Segmenter = undefined

      // Coalesced hidden run draws in 13 chars and is not falsely marked truncated.
      const repeatedHidden = '\u200B'.repeat(100)
      const coalesced = argsPresentation(repeatedHidden)
      expect(coalesced.truncated).toBe(false)
      expect(coalesced.preview).toBe('⟨U+200B ×100⟩')

      // Alternating hidden chars never split a ⟨U+XXXX⟩ mark in the preview.
      const altHidden = '\u200B\u200C'.repeat(200)
      const alt = argsPresentation(altHidden)
      expect(alt.truncated).toBe(true)
      expect(alt.preview.endsWith('…')).toBe(true)
      const body = alt.preview.slice(0, -1)
      expect(body.length).toBeLessThanOrEqual(600)
      expect(body.endsWith('⟩')).toBe(true)
      expect((body.match(/⟨/g) ?? []).length).toBe((body.match(/⟩/g) ?? []).length)

      // Cutting near a ZWJ family emoji never splits it or fabricates a ⟨U+200D⟩ mark.
      const zwj = `${'a'.repeat(595)}👨‍👩‍👧‍👦`
      const zwjPres = argsPresentation(zwj)
      expect(zwjPres.truncated).toBe(true)
      expect(zwjPres.preview).toBe(`${'a'.repeat(595)}…`)
      expect(zwjPres.preview).not.toContain('⟨U+200D⟩')

      // Combining mark, keycap, and variation selector clusters stay intact across the cut boundary.
      const combining = `${'a'.repeat(599)}e\u0301`
      expect(argsPresentation(combining).preview).toBe(`${'a'.repeat(599)}…`)

      const keycap = `${'a'.repeat(599)}1\uFE0F\u20E3`
      expect(argsPresentation(keycap).preview).toBe(`${'a'.repeat(599)}…`)

      const sun = `${'a'.repeat(599)}\u2600\uFE0F`
      expect(argsPresentation(sun).preview).toBe(`${'a'.repeat(599)}…`)
    } finally {
      ;(Intl as unknown as { Segmenter?: unknown }).Segmenter = savedSegmenter
    }
  })

  test('matches unbounded visibleTextSegments + Intl.Segmenter across adversarial and fixed-seed random inputs (with and without Intl.Segmenter)', () => {
    const realSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    const reference = (argsText: string) => {
      if (!argsText) return { truncated: false, preview: '' }
      const lines = argsText.split('\n')
      const headRaw = lines.slice(0, ARGS_PREVIEW_LINES).join('\n')
      const parts = visibleTextSegments(headRaw)
      let out = ''
      let drawn = 0
      let cut = false
      for (const part of parts) {
        if (part.kind === 'code') {
          if (drawn > 0 && drawn + part.text.length > ARGS_PREVIEW_CHARS) {
            cut = true
            break
          }
          out += part.text
          drawn += part.text.length
          continue
        }
        if (drawn + part.text.length <= ARGS_PREVIEW_CHARS) {
          out += part.text
          drawn += part.text.length
          continue
        }
        for (const entry of realSegmenter.segment(part.text)) {
          if (drawn > 0 && drawn + entry.segment.length > ARGS_PREVIEW_CHARS) {
            cut = true
            break
          }
          if (drawn === 0 && entry.segment.length > ARGS_PREVIEW_CHARS) {
            cut = true
            break
          }
          out += entry.segment
          drawn += entry.segment.length
        }
        if (cut) break
      }
      const truncated = lines.length > ARGS_PREVIEW_LINES || cut
      return { truncated, preview: truncated ? `${out}…` : out }
    }

    const adversarial = [
      'еежж'.repeat(34),
      'ее '.repeat(70),
      '…… '.repeat(70),
      '🎉🎉 '.repeat(70),
      'ééa'.repeat(70),
      '—— '.repeat(70),
      'ああ '.repeat(70),
      `${'ее '.repeat(60)}abc🇺🇸XYZ`,
      `${'a'.repeat(598)}🇺🇸XYZ`,
      `${'a'.repeat(599)}🇺🇸XYZ`,
      `${'a'.repeat(594)}👨‍👩‍👧‍👦XYZ`,
      `${'a'.repeat(598)}👨‍👩XYZ`,
      `${'a'.repeat(598)}ب\u200CبXYZ`,
      `${'a'.repeat(599)}ب\u200CبXYZ`,
      `${'a'.repeat(599)}1\uFE0F\u20E3XYZ`,
      `${'a'.repeat(599)}🏴󠁧󠁢󠁥󠁮󠁧󠁿XYZ`,
      '\u200B'.repeat(100),
      '\u200B\u200C'.repeat(200),
      `a${'\u0301'.repeat(650)}`,
    ]
    const atoms = [
      'a',
      'bb',
      'ее',
      '🎉',
      '🇺🇸',
      '👨‍👩‍👧‍👦',
      '👨‍👩',
      'ب\u200Cب',
      'e\u0301',
      '1\uFE0F\u20E3',
      '\u2600\uFE0F',
      '\u200B',
      '\u200C',
      '\u202E',
      '\n',
      ' ',
    ]

    const savedSegmenter = Intl.Segmenter
    try {
      for (const hermes of [false, true]) {
        ;(Intl as unknown as { Segmenter?: unknown }).Segmenter = hermes ? undefined : savedSegmenter
        let seed = 0x20261228
        const nextRand = () => {
          seed = (seed * 1664525 + 1013904223) >>> 0
          return seed / 4294967296
        }
        for (const sample of adversarial) {
          const got = argsPresentation(sample)
          const ref = reference(sample)
          expect(got.truncated).toBe(ref.truncated)
          expect(got.preview).toBe(ref.preview)
        }
        for (let t = 0; t < 200; t += 1) {
          const count = 5 + Math.floor(nextRand() * 350)
          let sample = ''
          for (let k = 0; k < count; k += 1) {
            sample += atoms[Math.floor(nextRand() * atoms.length)]!
          }
          const got = argsPresentation(sample)
          const ref = reference(sample)
          expect(got.truncated).toBe(ref.truncated)
          expect(got.preview).toBe(ref.preview)
        }
      }
    } finally {
      ;(Intl as unknown as { Segmenter?: unknown }).Segmenter = savedSegmenter
    }
  })
})
