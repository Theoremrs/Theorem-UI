// SOURCING: bun:test covering CDF 1.3 (C13-11, V14): Mermaid structural summaries,
// unbounded queued >4,500-char speech projection, pre-strip UTF-16 offset mapping
// across repeated phrases/emoji/tables/links/citations/code/Mermaid, audio-clock
// cue scheduling, genuine word-mark gating, speed/seek/cancel stale-event cleanup,
// non-destructive CSS Custom Highlight registration, and auto-follow suspension.

import { afterEach, describe, expect, test } from 'bun:test'
import { useAppearance } from '@/lib/appearance'
import type { Playback, PlaybackEnding, Stream } from '@/lib/sound/graph'
import { speechAdapter, useVoice } from './adapter'
import {
  clearSpeechHighlightFromDom,
  useSpeechHighlightStore,
} from './highlight-store'
import type { WordAlignmentMark } from './highlight-store'
import { describeMermaidDiagram } from './mermaid-describe'
import { buildSpokenProjection } from './projection'
import type { SpeechProvider } from './provider'
import { speakable } from './speakable'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  useSpeechHighlightStore.getState().stop()
  clearSpeechHighlightFromDom()
  useAppearance.getState().resetOverrides()
  useVoice.setState({ asked: undefined, failed: undefined, fetching: undefined })
})

describe('describeMermaidDiagram', () => {
  test('summarizes a linear flowchart structurally instead of calling it code', () => {
    const code = `flowchart LR
      A[Request] --> B[Validate]
      B --> C[Resolve]
      C --> D[Render]`
    const desc = describeMermaidDiagram(code)
    expect(desc.kind).toBe('flowchart')
    expect(desc.nodeCount).toBe(4)
    expect(desc.edgeCount).toBe(3)
    expect(desc.summary).toBe(
      'Flowchart with 4 steps and 3 connections: Request flows to Validate, then Resolve, then Render.',
    )
    expect(desc.spokenText).not.toContain('block of code')
  })

  test('summarizes sequence, state, class, ER, gantt, and pie diagrams', () => {
    const seq = describeMermaidDiagram(`sequenceDiagram
      participant U as User
      participant API as Gateway
      U->>API: Submit prompt
      API-->>U: Stream tokens`)
    expect(seq.kind).toBe('sequence')
    expect(seq.nodeCount).toBe(2)
    expect(seq.edgeCount).toBe(2)
    expect(seq.summary).toContain('User')
    expect(seq.summary).toContain('Gateway')
    expect(seq.summary).toContain('Submit prompt')

    const state = describeMermaidDiagram(`stateDiagram-v2
      [*] --> Idle
      Idle --> Running : start
      Running --> Done : complete`)
    expect(state.kind).toBe('state')
    expect(state.nodeCount).toBe(3)
    expect(state.edgeCount).toBe(3)
    expect(state.summary).toContain('Idle transitions to Running on start')

    const cls = describeMermaidDiagram(`classDiagram
      class Session
      class Store
      Session --> Store : persists`)
    expect(cls.kind).toBe('class')
    expect(cls.nodeCount).toBe(2)
    expect(cls.edgeCount).toBe(1)

    const er = describeMermaidDiagram(`erDiagram
      USER ||--o{ THREAD : owns`)
    expect(er.kind).toBe('er')
    expect(er.nodeCount).toBe(2)
    expect(er.edgeCount).toBe(1)

    const gantt = describeMermaidDiagram(`gantt
      title Release Plan
      section Core
      Build parser :a1, 2026-01-01, 2d
      Ship UI :a2, after a1, 3d`)
    expect(gantt.kind).toBe('gantt')
    expect(gantt.title).toBe('Release Plan')
    expect(gantt.nodeCount).toBe(2)

    const pie = describeMermaidDiagram(`pie title Latency Share
      "Parse" : 20
      "Render" : 80`)
    expect(pie.kind).toBe('pie')
    expect(pie.title).toBe('Latency Share')
    expect(pie.nodeCount).toBe(2)
    expect(pie.summary).toContain('Parse (20)')
  })

  test('speakable uses structural mermaid summary and respects diagramPolicy', () => {
    const md = [
      'Overview:',
      '',
      '```mermaid',
      'flowchart TD',
      '  Request --> Validate --> Resolve --> Render',
      '```',
      '',
      'Done.',
    ].join('\n')

    const explained = speakable(md)
    expect(explained).toContain(
      'Flowchart with 4 steps and 3 connections: Request flows to Validate, then Resolve, then Render.',
    )
    expect(explained).not.toContain('A block of code.')

    const skipped = speakable(md, { diagramPolicy: 'skip' })
    expect(skipped).toBe('Overview:\nDone.')
  })
})

describe('buildSpokenProjection (C13-11 / V14)', () => {
  const repeatedPhrase = 'Verify the final checksum carefully.'
  const lateUniqueEnding =
    'Final paragraph after five thousand characters: every queued segment reached the loudspeaker cleanly.'

  function buildRichLongMarkdown(): string {
    const filler = Array.from({ length: 28 }, (_, i) =>
      `Paragraph ${i + 1} explains step ${i + 1} with **bold emphasis**, \`inline_token_${i + 1}\`, a [reference link](https://example.com/doc/${i + 1})[^${i + 1}], and emoji markers 🚀✨ to validate UTF-16 offset tracking across long replies.`,
    ).join('\n\n')

    return [
      '# Architecture Overview',
      '',
      `Opening note with emoji 🚀 and surrogate family 👨‍👩‍👧‍👦. ${repeatedPhrase}`,
      '',
      '| Stage | Budget | Status |',
      '| --- | ---: | :---: |',
      '| Parse | 12ms | **Pass** |',
      '| Render | 24ms | `Ready` |',
      '',
      '```mermaid',
      'flowchart LR',
      '  A[Request] --> B[Validate]',
      '  B --> C[Resolve]',
      '  C --> D[Render]',
      '```',
      '',
      '```ts',
      'export function sum(a: number, b: number) {',
      '  return a + b',
      '}',
      '```',
      '',
      filler,
      '',
      `Late confirmation. ${repeatedPhrase} ${lateUniqueEnding}`,
      '',
      '[^1]: Reference note ignored in speech.',
    ].join('\n')
  }

  test('projects a >4,500-char rich reply completely without truncation and keeps exact pre-strip UTF-16 offsets', () => {
    const markdown = buildRichLongMarkdown()
    expect(markdown.length).toBeGreaterThan(4_500)

    const projection = buildSpokenProjection(markdown)
    // Preserves source untouched
    expect(projection.sourceMarkdown).toBe(markdown)
    // Never truncates at 4,000 chars
    expect(projection.totalSpokenChars).toBeGreaterThan(4_000)
    expect(projection.segments.length).toBeGreaterThanOrEqual(5)
    expect(projection.fullSpokenText).toContain(lateUniqueEnding)

    // Final segment holds the final paragraph
    const lastSegment = projection.segments[projection.segments.length - 1]!
    expect(lastSegment.text).toContain(lateUniqueEnding)

    // Bounded segment sizes
    for (const segment of projection.segments) {
      expect(segment.text.length).toBeLessThanOrEqual(900)
      expect(
        projection.fullSpokenText.slice(segment.spokenStart, segment.spokenEnd),
      ).toBe(segment.text)
      expect(segment.cues.length).toBeGreaterThan(0)
    }

    // Mermaid diagram is structurally explained, not "A block of code"
    expect(projection.fullSpokenText).toContain(
      'Flowchart with 4 steps and 3 connections: Request flows to Validate, then Resolve, then Render.',
    )
    expect(projection.fullSpokenText).not.toContain('A block of code.')

    // Code block summarized with language + line count
    expect(projection.fullSpokenText).toContain('A ts code block with 3 lines.')

    // Table pipes & delimiter rules stripped cleanly
    expect(projection.fullSpokenText).not.toContain('| --- |')
    expect(projection.fullSpokenText).toContain('Stage, Budget, Status.')
    expect(projection.fullSpokenText).toContain('Parse, 12ms, Pass.')

    // Exact pre-strip UTF-16 offset invariants for every single cue
    let prevSourceStart = -1
    for (const cue of projection.cues) {
      expect(markdown.slice(cue.sourceStart, cue.sourceEnd)).toBe(
        cue.visibleText,
      )
      expect(
        projection.fullSpokenText.slice(cue.spokenStart, cue.spokenEnd),
      ).toBe(cue.spokenText)
      const parentSeg = projection.segments[cue.segmentIndex]!
      expect(
        parentSeg.text.slice(
          cue.spokenStart - parentSeg.spokenStart,
          cue.spokenEnd - parentSeg.spokenStart,
        ),
      ).toBe(cue.spokenText)
      // Strictly non-decreasing source offsets
      expect(cue.sourceStart).toBeGreaterThanOrEqual(prevSourceStart)
      prevSourceStart = cue.sourceStart
    }

    // Repeated identical phrases map to distinct, exact UTF-16 offsets in sourceMarkdown
    const repeatedCues = projection.cues.filter(
      (c) => c.spokenText === repeatedPhrase,
    )
    expect(repeatedCues.length).toBe(2)
    const firstExpectedIdx = markdown.indexOf(repeatedPhrase)
    const secondExpectedIdx = markdown.indexOf(
      repeatedPhrase,
      firstExpectedIdx + 1,
    )
    expect(repeatedCues[0]!.sourceStart).toBe(firstExpectedIdx)
    expect(repeatedCues[0]!.sourceEnd).toBe(
      firstExpectedIdx + repeatedPhrase.length,
    )
    expect(repeatedCues[1]!.sourceStart).toBe(secondExpectedIdx)
    expect(repeatedCues[1]!.sourceEnd).toBe(
      secondExpectedIdx + repeatedPhrase.length,
    )
    expect(repeatedCues[1]!.sourceStart).toBeGreaterThan(4_000)

    // Verify emoji surrogate pair offsets remain intact
    const emojiCue = projection.cues.find((c) => c.spokenText.includes('👨‍👩‍👧‍👦'))!
    expect(emojiCue).toBeDefined()
    expect(markdown.slice(emojiCue.sourceStart, emojiCue.sourceEnd)).toContain(
      '🚀',
    )
    expect(markdown.slice(emojiCue.sourceStart, emojiCue.sourceEnd)).toContain(
      '👨‍👩‍👧‍👦',
    )
  })

  test('respects diagramPolicy=skip and codePolicy=read', () => {
    const md = [
      'Before.',
      '',
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      '```py',
      'x = 42',
      'print(x)',
      '```',
      '',
      'After.',
    ].join('\n')

    const proj = buildSpokenProjection(md, {
      diagramPolicy: 'skip',
      codePolicy: 'read',
    })
    expect(proj.fullSpokenText).not.toContain('Flowchart')
    expect(proj.fullSpokenText).not.toContain('code block')
    expect(proj.fullSpokenText).toContain('x = 42')
    expect(proj.fullSpokenText).toContain('print(x)')
  })
})

describe('queued >4,500-char playback, speed & seek in speechAdapter', () => {
  test('queues and speaks all segments of a >4,500-char reply through to the final paragraph', async () => {
    const asked: string[] = []
    const seenRates: Array<number | undefined> = []
    const playedSampleRates: number[] = []

    const speaker: SpeechProvider = {
      id: 'queued-test',
      name: 'Queued Test Voice',
      keyed: false,
      speak: async (text, { playbackRate }) => {
        asked.push(text)
        seenRates.push(playbackRate)
        async function* blocks() {
          yield new Float32Array(240).fill(0.1)
        }
        return { sampleRate: 24_000, blocks: blocks() }
      },
    }

    const sound = {
      play: (stream: Stream, options: { signal: AbortSignal }): Playback => {
        playedSampleRates.push(stream.sampleRate)
        let settle: (ending: PlaybackEnding) => void = () => {}
        const done = new Promise<PlaybackEnding>((resolve) => {
          settle = resolve
        })
        options.signal.addEventListener('abort', () => settle('cancelled'))
        void (async () => {
          for await (const _block of stream.blocks) {
            if (options.signal.aborted) return
          }
          settle('finished')
        })()
        return { done, started: () => true, cancel: () => settle('cancelled') }
      },
    }

    useAppearance.getState().setOverrides({ readingAloud: { speed: 1.5 } })
    useVoice.setState({ asked: 'long-msg-1' })

    const paragraphs = Array.from(
      { length: 40 },
      (_, i) =>
        `Section ${i + 1}: This paragraph contributes enough length to exceed the old four thousand character limit safely and deterministically.`,
    )
    const finalSentence = 'Reached the very end of the five thousand character reply.'
    const fullReply = `${paragraphs.join('\n\n')}\n\n${finalSentence}`
    expect(fullReply.length).toBeGreaterThan(4_500)

    const adapter = speechAdapter(() => speaker, sound, {
      projection: { maxSegmentChars: 900 },
    })
    const utterance = adapter.speak(fullReply)

    const finished = new Promise<string>((resolve) => {
      utterance.subscribe(() => {
        if (utterance.status.type === 'ended') {
          resolve(utterance.status.reason)
        }
      })
    })

    expect(await finished).toBe('finished')
    expect(asked.length).toBeGreaterThanOrEqual(4)
    expect(asked.join('\n')).toContain(finalSentence)
    expect(seenRates.every((r) => r === 1.5)).toBe(true)
    expect(playedSampleRates.every((sr) => sr === 36_000)).toBe(true)
    // Highlight store cleaned up after completion
    expect(useSpeechHighlightStore.getState().status).toBe('idle')
  })

  test('seekToCue cancels the active segment and jumps cleanly to the target segment', async () => {
    const asked: string[] = []
    let releaseSeg0: (() => void) | undefined

    const speaker: SpeechProvider = {
      id: 'seek-test',
      name: 'Seek Test',
      keyed: false,
      speak: async (text, { signal }) => {
        asked.push(text)
        const idx = asked.length - 1
        async function* blocks() {
          yield new Float32Array(120).fill(0.1)
          if (idx === 0) {
            await new Promise<void>((resolve) => {
              releaseSeg0 = resolve
              signal.addEventListener('abort', () => resolve(), { once: true })
            })
          }
        }
        return { sampleRate: 24_000, blocks: blocks() }
      },
    }

    const sound = {
      play: (stream: Stream, options: { signal: AbortSignal }): Playback => {
        let settle: (ending: PlaybackEnding) => void = () => {}
        const done = new Promise<PlaybackEnding>((resolve) => {
          settle = resolve
        })
        options.signal.addEventListener('abort', () => settle('cancelled'))
        void (async () => {
          for await (const _block of stream.blocks) {
            if (options.signal.aborted) return
          }
          if (!options.signal.aborted) settle('finished')
        })()
        return { done, started: () => true, cancel: () => settle('cancelled') }
      },
    }

    const longText = [
      'First segment text that sits at the beginning of the reply and fills segment zero completely enough.',
      'Second segment text that should be skipped when seeking directly to segment two.',
      'Third segment text at the end that we jump straight into on seek.',
    ].join('\n\n')

    const adapter = speechAdapter(() => speaker, sound, {
      projection: { maxSegmentChars: 110 },
    })
    const utterance = adapter.speak(longText)
    await tick()
    await tick()

    const store = useSpeechHighlightStore.getState()
    expect(store.segments.length).toBe(3)
    const targetCue = store.segments[2]!.cues[0]!

    // Seek directly to segment 2 while segment 0 is still active
    store.seekToCue(targetCue.cueIndex)
    releaseSeg0?.()

    const doneReason = await new Promise<string>((resolve) => {
      if (utterance.status.type === 'ended') {
        resolve(utterance.status.reason)
        return
      }
      utterance.subscribe(() => {
        if (utterance.status.type === 'ended') {
          resolve(utterance.status.reason)
        }
      })
    })

    expect(doneReason).toBe('finished')
    // Highlight store MUST clean up back to idle even after an in-session seek!
    expect(useSpeechHighlightStore.getState().status).toBe('idle')
    // Segment 0 was started, segment 1 was skipped, segment 2 was played!
    expect(asked[0]).toContain('First segment')
    expect(asked[1]).toContain('Third segment')
    expect(asked.some((s) => s.includes('Second segment'))).toBe(false)
  })
})

describe('useSpeechHighlightStore (playback clock, no-word-marks fallback, stale-event cleanup, DOM highlight)', () => {
  test('schedules cues from audio playback clock, freezes on pause, scales on playbackRate, and cancels stale timers on stop/revision', async () => {
    let clockSec = 10
    const clock = { nowSec: () => clockSec }

    const projection = buildSpokenProjection(
      'Sentence one is first. Sentence two is second. Sentence three is third.',
    )
    const store = useSpeechHighlightStore.getState()
    store.startSession({
      targetId: 'msg-clock',
      segments: projection.segments,
      playbackRate: 1.0,
      hasGenuineWordMarks: false,
      emphasis: 'sentence',
      clock,
    })

    // Report exact 3.0s audio duration for segment 0 (roughly 1s per equal-length sentence)
    store.reportSegmentAudio(0, 3.0)
    const timeline = useSpeechHighlightStore.getState().getActiveTimeline()
    expect(timeline.length).toBe(3)
    expect(useSpeechHighlightStore.getState().activeCue?.cueIndex).toBe(0)

    // Advance audio clock into sentence 2
    clockSec = 10 + timeline[1]!.startSec + 0.05
    useSpeechHighlightStore.getState().syncClock()
    expect(useSpeechHighlightStore.getState().activeCue?.cueIndex).toBe(1)

    // Pause freezes audio clock progression (no wall-clock drift)
    useSpeechHighlightStore.getState().pause()
    expect(useSpeechHighlightStore.getState().status).toBe('paused')
    clockSec += 20
    useSpeechHighlightStore.getState().syncClock()
    expect(useSpeechHighlightStore.getState().activeCue?.cueIndex).toBe(1)

    // Resume at 2.0x speed: remaining audio time advances at 2x wall rate
    useSpeechHighlightStore.getState().resume()
    useSpeechHighlightStore.getState().setPlaybackRate(2.0)
    expect(useSpeechHighlightStore.getState().playbackRate).toBe(2.0)

    const remainingToThird = timeline[2]!.startSec - (timeline[1]!.startSec + 0.05)
    clockSec += remainingToThird / 2.0 + 0.02
    useSpeechHighlightStore.getState().syncClock()
    expect(useSpeechHighlightStore.getState().activeCue?.cueIndex).toBe(2)

    // Revision invalidation immediately stops and clears activeCue (no stale resurrection)
    useSpeechHighlightStore.getState().invalidateRevision('msg-clock')
    expect(useSpeechHighlightStore.getState().status).toBe('idle')
    expect(useSpeechHighlightStore.getState().activeCue).toBeNull()

    clockSec += 5
    useSpeechHighlightStore.getState().syncClock()
    expect(useSpeechHighlightStore.getState().status).toBe('idle')
    expect(useSpeechHighlightStore.getState().activeCue).toBeNull()
  })

  test('never fakes word alignment when provider lacks genuine word marks; uses word cues only when genuine marks exist and emphasis=word', () => {
    const projection = buildSpokenProjection('Alpha beta gamma delta.')
    const clock = { nowSec: () => 0 }

    // Case 1: emphasis === 'word', but hasGenuineWordMarks === false -> MUST fall back to sentence cues
    useSpeechHighlightStore.getState().startSession({
      targetId: 'msg-no-marks',
      segments: projection.segments,
      hasGenuineWordMarks: false,
      emphasis: 'word',
      clock,
    })
    const fallbackTimeline = useSpeechHighlightStore
      .getState()
      .getActiveTimeline()
    expect(fallbackTimeline.length).toBe(1)
    expect(fallbackTimeline[0]!.cue.kind).toBe('sentence')
    expect(useSpeechHighlightStore.getState().activeCue?.kind).toBe('sentence')

    // Case 2: genuine provider word marks arrive + emphasis === 'word' -> uses word cues
    const genuineMarks: WordAlignmentMark[] = [
      { spokenStart: 0, spokenEnd: 5, startSec: 0, endSec: 0.3 },
      { spokenStart: 6, spokenEnd: 10, startSec: 0.3, endSec: 0.6 },
      { spokenStart: 11, spokenEnd: 16, startSec: 0.6, endSec: 0.9 },
      { spokenStart: 17, spokenEnd: 23, startSec: 0.9, endSec: 1.2 },
    ]
    useSpeechHighlightStore
      .getState()
      .reportSegmentAudio(0, 1.2, genuineMarks)

    const wordTimeline = useSpeechHighlightStore.getState().getActiveTimeline()
    expect(wordTimeline.length).toBe(4)
    expect(wordTimeline.every((e) => e.cue.kind === 'word')).toBe(true)
    expect(wordTimeline[1]!.cue.spokenText).toBe('beta')

    // Switching emphasis to 'sentence' returns to sentence cues even with marks present
    useSpeechHighlightStore.getState().setEmphasis('sentence')
    expect(
      useSpeechHighlightStore
        .getState()
        .getActiveTimeline()
        .every((e) => e.cue.kind === 'sentence'),
    ).toBe(true)
  })

  test('registers CSS Custom Highlight non-destructively without touching user text selection and disambiguates repeated DOM phrases', () => {
    const container = document.createElement('div')
    container.setAttribute('data-appearance-id', 'msg-dom:prose')
    const p1 = document.createElement('p')
    p1.textContent = 'Repeated sentence.'
    const p2 = document.createElement('p')
    p2.textContent = 'Middle sentence.'
    const p3 = document.createElement('p')
    p3.textContent = 'Repeated sentence.'
    // An unrelated identical string before the message defeats ordinal matching.
    const unrelated = document.createElement('div')
    unrelated.textContent = p1.textContent
    for (const [node, start] of [
      [p1, 0],
      [p2, 20],
      [p3, 38],
    ] as const) {
      node.dataset.speechStart = String(start)
      node.dataset.speechEnd = String(start + node.textContent!.length)
    }
    container.append(unrelated, p1, p2, p3)
    document.body.appendChild(container)

    // Mock CSS.highlights and Highlight constructor in Happy DOM
    // (Happy DOM defines globalThis.CSS as a getter returning a new object per read.)
    const mockHighlights = new Map<string, unknown>()
    const prevCssDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'CSS')
    const prevHighlightCtor = (globalThis as unknown as { Highlight?: unknown })
      .Highlight
    const escapeFn =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape.bind(CSS)
        : (v: string) => v
    Object.defineProperty(globalThis, 'CSS', {
      value: { escape: escapeFn, highlights: mockHighlights },
      configurable: true,
    })
    class FakeHighlight {
      ranges: AbstractRange[]
      constructor(...ranges: AbstractRange[]) {
        this.ranges = ranges
      }
    }
    ;(globalThis as unknown as { Highlight?: unknown }).Highlight =
      FakeHighlight

    // Spy on window.getSelection().removeAllRanges to ensure it is NEVER called
    let selectionCleared = false
    const sel = window.getSelection()
    const origRemoveAll = sel?.removeAllRanges?.bind(sel)
    if (sel) {
      sel.removeAllRanges = () => {
        selectionCleared = true
        origRemoveAll?.()
      }
    }

    try {
      const projection = buildSpokenProjection(
        'Repeated sentence.\n\nMiddle sentence.\n\nRepeated sentence.',
      )
      useSpeechHighlightStore.getState().startSession({
        targetId: 'msg-dom',
        segments: projection.segments,
        emphasis: 'sentence',
        clock: { nowSec: () => 0 },
      })

      // First occurrence highlights p1
      expect(p1.hasAttribute('data-speech-active-block')).toBe(true)
      expect(p3.hasAttribute('data-speech-active-block')).toBe(false)
      expect(mockHighlights.has('theorem-speech')).toBe(true)

      // Seeking to the 3rd cue (2nd occurrence of "Repeated sentence.") highlights p3, NOT p1!
      useSpeechHighlightStore.getState().seekToCue(2)
      expect(p1.hasAttribute('data-speech-active-block')).toBe(false)
      expect(p3.hasAttribute('data-speech-active-block')).toBe(true)

      // emphasis === 'none' removes visual highlight cleanly
      useSpeechHighlightStore.getState().setEmphasis('none')
      expect(p3.hasAttribute('data-speech-active-block')).toBe(false)
      expect(mockHighlights.has('theorem-speech')).toBe(false)

      // User DOM selection was NEVER disturbed
      expect(selectionCleared).toBe(false)

      // Manual scroll auto-follow suspension leaves speech status speaking
      useSpeechHighlightStore.getState().suspendAutoFollow()
      expect(useSpeechHighlightStore.getState().autoFollowSuspended).toBe(true)
      expect(useSpeechHighlightStore.getState().status).toBe('speaking')
      useSpeechHighlightStore.getState().resumeAutoFollow()
      expect(useSpeechHighlightStore.getState().autoFollowSuspended).toBe(false)
    } finally {
      if (sel && origRemoveAll) sel.removeAllRanges = origRemoveAll
      if (prevCssDescriptor) {
        Object.defineProperty(globalThis, 'CSS', prevCssDescriptor)
      }
      ;(globalThis as unknown as { Highlight?: unknown }).Highlight =
        prevHighlightCtor
      container.remove()
    }
  })
})
