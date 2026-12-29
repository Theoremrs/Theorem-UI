// SOURCING: CDF 1.3 (C13-11, V14) playback-clock-driven speech highlight store,
// non-destructive CSS Custom Highlight API (`::highlight(theorem-speech)`),
// stale-event cancellation on pause/stop/seek/rate/revision, manual-scroll
// auto-follow suspension (`useSpeechAutoFollow`), and `<SpeechBackToCurrentBar />`.

import { createElement, useEffect } from 'react'
import type { FC, RefObject } from 'react'
import { create } from 'zustand'
import { useAppearance } from '@/lib/appearance'
import type { SpokenCue, SpokenSegment } from './projection'

export type SpeechHighlightStatus = 'idle' | 'speaking' | 'paused'
export type SpeechEmphasis = 'sentence' | 'word' | 'subtle' | 'none'

export interface WordAlignmentMark {
  /** Start offset in segment spoken text (UTF-16 code units). */
  spokenStart: number
  /** End offset in segment spoken text (UTF-16 code units). */
  spokenEnd: number
  /** Start time in seconds relative to segment start (at 1.0x speed). */
  startSec: number
  /** End time in seconds relative to segment start (at 1.0x speed). */
  endSec: number
}

export interface SpeechPlaybackClock {
  /** Monotonic audio playback clock in seconds (e.g. `AudioContext.currentTime`). */
  nowSec: () => number
}

export interface CueTimelineEntry {
  cue: SpokenCue
  /** Audio-timeline start in seconds relative to segment start (at 1.0x speed). */
  startSec: number
  /** Audio-timeline end in seconds relative to segment start (at 1.0x speed). */
  endSec: number
}

export interface SpeechSessionCallbacks {
  onRateChange?: (rate: number) => void
  onSeek?: (
    segmentIndex: number,
    cueIndex: number,
    startAudioSec?: number,
  ) => void
  onPause?: () => void
  onResume?: () => void
  onStop?: () => void
}

const DEFAULT_CHARS_PER_SEC = 15
const MIN_PLAYBACK_RATE = 0.75
const MAX_PLAYBACK_RATE = 2.0
const HIGHLIGHT_NAME = 'theorem-speech'

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1
  return Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate))
}

function defaultNowSec(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now() / 1000
  }
  return Date.now() / 1000
}

function currentEmphasis(): SpeechEmphasis {
  try {
    return useAppearance.getState().appearance.readingAloud.emphasis
  } catch {
    return 'sentence'
  }
}

function currentAutoFollowConfig(): {
  follow: boolean
  marginPx: number
  reducedMotion: boolean
} {
  try {
    const state = useAppearance.getState()
    return {
      follow: state.appearance.readingAloud.follow,
      marginPx: state.appearance.readingAloud.autoFollowMarginPx,
      reducedMotion: state.appearance.motion !== 'system'
        ? true
        : typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    }
  } catch {
    return { follow: true, marginPx: 96, reducedMotion: false }
  }
}

// ---------------------------------------------------------------------------
// Non-destructive DOM Highlight (CSS Custom Highlight API + active block attr)
// NEVER calls window.getSelection().removeAllRanges() or modifies selection.
// ---------------------------------------------------------------------------

let activeBlockElement: HTMLElement | null = null
let activeHighlightRange: Range | null = null
let registeredScrollContainer: HTMLElement | null = null
let programmaticScrollUntilMs = 0

function clearActiveBlockAttribute() {
  if (activeBlockElement) {
    activeBlockElement.removeAttribute('data-speech-active-block')
    activeBlockElement.removeAttribute('data-spoken-active')
    activeBlockElement.removeAttribute('data-speech-emphasis')
    activeBlockElement = null
  }
}

export function clearSpeechHighlightFromDom(): void {
  activeHighlightRange = null
  clearActiveBlockAttribute()
  if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
    try {
      const highlights = (CSS as unknown as { highlights?: Map<string, unknown> })
        .highlights
      highlights?.delete(HIGHLIGHT_NAME)
    } catch {
      // Highlight API unavailable in this environment.
    }
  }
}

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replace(/["\\]/g, '\\$&')
}

function findTargetContainer(targetId: string): HTMLElement | null {
  if (typeof document === 'undefined' || !targetId) return null
  const escaped = escapeAttrValue(targetId)
  const selectors = [
    `[data-appearance-id="${escaped}:prose"]`,
    `[data-speech-target-id="${escaped}"]`,
    `[data-message-id="${escaped}"]`,
    `[data-thing-id="${escaped}"]`,
  ]
  for (const selector of selectors) {
    const el = document.querySelector<HTMLElement>(selector)
    if (el) return el
  }
  return null
}

function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function countPriorOccurrences(
  segments: SpokenSegment[],
  cue: SpokenCue,
  needle: string,
): number {
  if (!needle) return 0
  let count = 0
  const list =
    cue.kind === 'word'
      ? segments.flatMap((s) => s.wordCues)
      : segments.flatMap((s) => s.cues)
  for (const candidate of list) {
    if (candidate.cueIndex === cue.cueIndex && candidate.kind === cue.kind) break
    if (normalizeForMatch(candidate.spokenText) === needle) {
      count++
    }
  }
  return count
}

function countPriorBlockKind(
  segments: SpokenSegment[],
  cue: SpokenCue,
): number {
  let count = 0
  for (const seg of segments) {
    for (const candidate of seg.cues) {
      if (candidate.cueIndex === cue.cueIndex) return count
      if (candidate.blockKind === cue.blockKind) count++
    }
  }
  return count
}

function isSkippedHighlightContainer(node: Node): boolean {
  let el: HTMLElement | null =
    node.nodeType === 1 ? (node as HTMLElement) : node.parentElement
  while (el) {
    if (
      el.tagName === 'SVG' ||
      el.tagName === 'SCRIPT' ||
      el.tagName === 'STYLE' ||
      el.getAttribute('aria-hidden') === 'true' ||
      el.dataset?.['slot'] === 'mermaid-source'
    ) {
      return true
    }
    el = el.parentElement
  }
  return false
}

function findDomRangeForCue(
  container: HTMLElement,
  segments: SpokenSegment[],
  cue: SpokenCue,
): { range: Range | null; block: HTMLElement | null } {
  if (cue.blockKind === 'mermaid') {
    const diagrams = container.querySelectorAll<HTMLElement>(
      '[data-mermaid-diagram]',
    )
    const occurrence = countPriorBlockKind(segments, cue)
    const block = diagrams[occurrence] ?? diagrams[0] ?? container
    return { range: null, block }
  }

  if (cue.blockKind === 'code') {
    const blocks = container.querySelectorAll<HTMLElement>(
      'pre, [data-slot="code-file"]',
    )
    const occurrence = countPriorBlockKind(segments, cue)
    const block = blocks[occurrence] ?? blocks[0] ?? container
    return { range: null, block }
  }

  // Use Markdown source intervals before considering legacy, unannotated DOM.
  const runs = container.querySelectorAll<HTMLElement>(
    '[data-speech-start][data-speech-end]',
  )
  if (runs.length) {
    const overlapping = Array.from(runs).filter(
      (run) =>
        Number(run.dataset.speechStart) < cue.sourceEnd &&
        Number(run.dataset.speechEnd) > cue.sourceStart,
    )
    const first = overlapping[0]
    const last = overlapping.at(-1)
    if (first?.firstChild?.nodeType === 3 && last?.firstChild?.nodeType === 3) {
      const range = document.createRange()
      const offset = (run: HTMLElement, pos: number) =>
        Math.min(
          run.firstChild?.textContent?.length ?? 0,
          Math.max(0, pos - Number(run.dataset.speechStart)),
        )
      range.setStart(first.firstChild, offset(first, cue.sourceStart))
      range.setEnd(last.firstChild, offset(last, cue.sourceEnd))
      if (!range.collapsed)
        return {
          range,
          block: first.closest<HTMLElement>('p,li,h1,h2,h3,h4,h5,h6') ?? first,
        }
    }
    return { range: null, block: first ?? container }
  }

  // Collect visible text nodes along with collapsed character offsets.
  if (typeof document.createTreeWalker !== 'function') {
    return { range: null, block: container }
  }

  const walker = document.createTreeWalker(
    container,
    4 /* NodeFilter.SHOW_TEXT */,
  )
  const textNodes: Array<{
    node: Text
    flatStart: number
    flatEnd: number
    offsets: number[]
  }> = []
  let flat = ''
  let prevWasSpace = true
  let prevBlock: Element | null = null

  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const textNode = current as Text
    if (isSkippedHighlightContainer(textNode)) continue
    const raw = textNode.data
    if (!raw) continue
    const currentBlock =
      textNode.parentElement?.closest(
        'p, li, h1, h2, h3, h4, h5, h6, blockquote, tr, td, th, div, pre',
      ) ?? null
    if (prevBlock && currentBlock !== prevBlock && !prevWasSpace) {
      flat += ' '
      prevWasSpace = true
    }
    prevBlock = currentBlock
    const flatStart = flat.length
    const offsets: number[] = []
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i] ?? ''
      if (/\s/.test(ch)) {
        if (!prevWasSpace) {
          flat += ' '
          offsets.push(i)
          prevWasSpace = true
        }
      } else {
        flat += ch
        offsets.push(i)
        prevWasSpace = false
      }
    }
    if (flat.length > flatStart) {
      textNodes.push({
        node: textNode,
        flatStart,
        flatEnd: flat.length,
        offsets,
      })
    }
  }

  const needle = normalizeForMatch(cue.spokenText)
  if (!needle) return { range: null, block: container }

  const priorCount = countPriorOccurrences(segments, cue, needle)
  let matchIdx = -1
  let searchFrom = 0
  for (let seen = 0; seen <= priorCount; seen++) {
    const found = flat.indexOf(needle, searchFrom)
    if (found === -1) break
    matchIdx = found
    searchFrom = found + Math.max(1, needle.length)
  }

  // Fallback: try matching without trailing synthesized period (headings/list items)
  // or without spoken URL / footnote substitutions (`a link`, `[1]`).
  let matchLen = needle.length
  if (matchIdx === -1) {
    const candidates = [
      needle.endsWith('.') ? needle.slice(0, -1) : '',
      needle
        .replace(/\ba link\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim(),
      needle.split(/\s+/).slice(0, 6).join(' '),
    ].filter((cand) => cand.length >= 3)

    for (const cand of candidates) {
      searchFrom = 0
      const candPrior = countPriorOccurrences(segments, cue, cand)
      for (let seen = 0; seen <= candPrior; seen++) {
        const found = flat.indexOf(cand, searchFrom)
        if (found === -1) break
        matchIdx = found
        matchLen = cand.length
        searchFrom = found + Math.max(1, cand.length)
      }
      if (matchIdx !== -1) break
    }
  }

  if (matchIdx === -1) {
    return { range: null, block: container }
  }

  const flatEndTarget = matchIdx + matchLen - 1
  let startEntry: { node: Text; offset: number } | null = null
  let endEntry: { node: Text; offset: number } | null = null

  for (const entry of textNodes) {
    if (
      !startEntry &&
      matchIdx >= entry.flatStart &&
      matchIdx < entry.flatEnd
    ) {
      const localOffset = entry.offsets[matchIdx - entry.flatStart] ?? 0
      startEntry = { node: entry.node, offset: localOffset }
    }
    if (flatEndTarget >= entry.flatStart && flatEndTarget < entry.flatEnd) {
      const localOffset = entry.offsets[flatEndTarget - entry.flatStart] ?? 0
      endEntry = {
        node: entry.node,
        offset: Math.min(entry.node.data.length, localOffset + 1),
      }
      break
    }
  }

  if (!startEntry || !endEntry) {
    return { range: null, block: container }
  }

  try {
    const range = document.createRange()
    range.setStart(startEntry.node, startEntry.offset)
    range.setEnd(endEntry.node, endEntry.offset)
    const parentEl = startEntry.node.parentElement
    const block =
      parentEl?.closest<HTMLElement>(
        'p, li, h1, h2, h3, h4, h5, h6, blockquote, tr, [data-mermaid-diagram], pre',
      ) ?? container
    return { range, block }
  } catch {
    return { range: null, block: container }
  }
}

export function applySpeechHighlightToDom(
  targetId: string | null,
  segments: SpokenSegment[],
  cue: SpokenCue | null,
  emphasis: SpeechEmphasis,
): void {
  if (!targetId || !cue || emphasis === 'none') {
    clearSpeechHighlightFromDom()
    return
  }

  const container = findTargetContainer(targetId)
  if (!container) {
    clearSpeechHighlightFromDom()
    return
  }

  const { range, block } = findDomRangeForCue(container, segments, cue)
  activeHighlightRange = range

  if (activeBlockElement !== block) {
    clearActiveBlockAttribute()
    if (block) {
      block.setAttribute('data-speech-active-block', '')
      block.setAttribute('data-spoken-active', '')
      block.setAttribute('data-speech-emphasis', emphasis)
      activeBlockElement = block
    }
  } else if (block) {
    block.setAttribute('data-speech-emphasis', emphasis)
  }

  if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
    try {
      const highlights = (CSS as unknown as {
        highlights?: Map<string, unknown>
      }).highlights
      const HighlightCtor = (
        globalThis as unknown as {
          Highlight?: new (...ranges: AbstractRange[]) => unknown
        }
      ).Highlight
      if (highlights && HighlightCtor && range) {
        highlights.set(HIGHLIGHT_NAME, new HighlightCtor(range))
      } else {
        highlights?.delete(HIGHLIGHT_NAME)
      }
    } catch {
      // Custom Highlight API unsupported in current runtime.
    }
  }
}

export function scrollActiveSpeechCueIntoView(
  scrollContainer: HTMLElement | null,
  marginPx: number,
  smooth: boolean,
): boolean {
  if (!scrollContainer) return false
  const rect =
    activeHighlightRange?.getBoundingClientRect() ??
    activeBlockElement?.getBoundingClientRect() ??
    null
  if (!rect || (rect.width === 0 && rect.height === 0)) return false

  const containerRect = scrollContainer.getBoundingClientRect()
  const safeMargin = Math.max(0, Math.min(marginPx, containerRect.height / 3))
  const topBound = containerRect.top + safeMargin
  const bottomBound = containerRect.bottom - safeMargin

  if (rect.top >= topBound && rect.bottom <= bottomBound) {
    return false
  }

  const targetScrollTop =
    scrollContainer.scrollTop +
    (rect.top - containerRect.top) -
    safeMargin

  programmaticScrollUntilMs = Date.now() + 350
  if (typeof scrollContainer.scrollTo === 'function') {
    scrollContainer.scrollTo({
      top: Math.max(0, targetScrollTop),
      behavior: smooth ? 'smooth' : 'auto',
    })
  } else {
    scrollContainer.scrollTop = Math.max(0, targetScrollTop)
  }
  return true
}

// ---------------------------------------------------------------------------
// Audio-clock cue timeline & scheduler internals
// ---------------------------------------------------------------------------

interface SchedulerRuntime {
  clock: SpeechPlaybackClock
  /** Audio-clock wall reference (seconds) when current segment/rate/resume began. */
  clockAnchorSec: number
  /** Elapsed segment audio seconds (at 1.0x audio time) accumulated prior to `clockAnchorSec`. */
  baseAudioSec: number
  /** Known or estimated total audio duration (1.0x seconds) per segment index. */
  segmentDurations: Map<number, number>
  /** Genuine provider word alignment marks per segment index, if supplied. */
  segmentWordMarks: Map<number, WordAlignmentMark[]>
  /** Current computed timeline for `activeSegmentIndex`. */
  timeline: CueTimelineEntry[]
  /** Pending boundary timer handle. */
  timerId: ReturnType<typeof setTimeout> | null
  /** Monotonic token cancelling all stale scheduled callbacks. */
  scheduleToken: number
  /** Active playback session callbacks (rate change, seek, pause/resume/stop). */
  callbacks: SpeechSessionCallbacks
}

const runtime: SchedulerRuntime = {
  clock: { nowSec: defaultNowSec },
  clockAnchorSec: 0,
  baseAudioSec: 0,
  segmentDurations: new Map(),
  segmentWordMarks: new Map(),
  timeline: [],
  timerId: null,
  scheduleToken: 0,
  callbacks: {},
}

function cancelScheduledTimer(): void {
  runtime.scheduleToken++
  if (runtime.timerId !== null) {
    clearTimeout(runtime.timerId)
    runtime.timerId = null
  }
}

function estimateSegmentDurationSec(segment: SpokenSegment): number {
  return Math.max(0.25, segment.text.length / DEFAULT_CHARS_PER_SEC)
}

function buildSegmentTimeline(
  segment: SpokenSegment,
  durationSec: number,
  emphasis: SpeechEmphasis,
  hasGenuineWordMarks: boolean,
  wordMarks: WordAlignmentMark[] | undefined,
): CueTimelineEntry[] {
  // C13-11 / V14: ONLY emit word-level cues when the provider supplied genuine
  // word alignment marks AND the user chose 'word' emphasis.
  if (
    hasGenuineWordMarks &&
    emphasis === 'word' &&
    wordMarks &&
    wordMarks.length > 0 &&
    segment.wordCues.length > 0
  ) {
    const entries: CueTimelineEntry[] = []
    for (const mark of wordMarks) {
      const absStart = segment.spokenStart + mark.spokenStart
      const matched =
        segment.wordCues.find(
          (wc) => wc.spokenStart <= absStart && absStart < wc.spokenEnd,
        ) ??
        segment.wordCues.find((wc) => wc.spokenStart >= absStart) ??
        segment.wordCues[segment.wordCues.length - 1]
      if (matched) {
        entries.push({
          cue: matched,
          startSec: Math.max(0, mark.startSec),
          endSec: Math.max(mark.startSec, mark.endSec),
        })
      }
    }
    if (entries.length > 0) return entries
  }

  // Default: sentence / phrase cues distributed proportionally across segment audio duration.
  const cues = segment.cues
  if (cues.length === 0) return []
  const weights = cues.map((c) => Math.max(1, c.spokenText.length))
  const totalWeight = weights.reduce((sum, w) => sum + w, 0)
  const safeDuration = Math.max(0.1, durationSec)

  const entries: CueTimelineEntry[] = []
  let cursorSec = 0
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    if (!cue) continue
    const share = ((weights[i] ?? 1) / totalWeight) * safeDuration
    const endSec = i === cues.length - 1 ? safeDuration : cursorSec + share
    entries.push({
      cue,
      startSec: cursorSec,
      endSec,
    })
    cursorSec = endSec
  }
  return entries
}

function currentElapsedAudioSec(status: SpeechHighlightStatus, playbackRate: number): number {
  if (status !== 'speaking') return runtime.baseAudioSec
  const deltaWallSec = Math.max(0, runtime.clock.nowSec() - runtime.clockAnchorSec)
  return runtime.baseAudioSec + deltaWallSec * playbackRate
}

function findEntryAtAudioSec(
  timeline: CueTimelineEntry[],
  audioSec: number,
): { entry: CueTimelineEntry; index: number } | null {
  if (timeline.length === 0) return null
  for (let i = 0; i < timeline.length; i++) {
    const entry = timeline[i]
    if (!entry) continue
    if (audioSec < entry.endSec || i === timeline.length - 1) {
      return { entry, index: i }
    }
  }
  const last = timeline[timeline.length - 1]
  return last ? { entry: last, index: timeline.length - 1 } : null
}

// ---------------------------------------------------------------------------
// Public Zustand Store
// ---------------------------------------------------------------------------

export interface SpeechHighlightState {
  activeTargetId: string | null
  revision: number
  status: SpeechHighlightStatus
  playbackRate: number
  segments: SpokenSegment[]
  activeSegmentIndex: number
  activeCue: SpokenCue | null
  hasGenuineWordMarks: boolean
  autoFollowSuspended: boolean
  emphasis: SpeechEmphasis

  /** Starts a new speech highlight session for a target message/document. */
  startSession: (options: {
    targetId: string | null
    segments: SpokenSegment[]
    playbackRate?: number
    hasGenuineWordMarks?: boolean
    emphasis?: SpeechEmphasis
    clock?: SpeechPlaybackClock
    callbacks?: SpeechSessionCallbacks
  }) => number

  /** Activates a queued segment as its audio begins playing. */
  activateSegment: (
    segmentIndex: number,
    options?: {
      durationSec?: number
      wordMarks?: WordAlignmentMark[]
      startAudioSec?: number
    },
  ) => void

  /** Refines a segment's true audio duration (from decoded/streamed PCM) and optional genuine word marks. */
  reportSegmentAudio: (
    segmentIndex: number,
    durationSec: number,
    wordMarks?: WordAlignmentMark[],
  ) => void

  /** Synchronizes `activeCue` against the current audio playback clock and schedules the next transition. */
  syncClock: () => void

  /** Pauses cue progression on the audio clock and cancels pending timers. */
  pause: () => void

  /** Resumes cue progression from the exact paused audio position. */
  resume: () => void

  /** Stops playback tracking, cancels all stale timers, and clears DOM highlights. */
  stop: (expectedRevision?: number) => void

  /** Updates playback rate cleanly, snapping audio progress and rescheduling without drift. */
  setPlaybackRate: (rate: number) => void

  /** Updates visual emphasis immediately (`'none'`, `'subtle'`, `'sentence'`, `'word'`). */
  setEmphasis: (emphasis: SpeechEmphasis) => void

  /** Seeks immediately to a specific global cue index, cancelling any stale scheduled timers. */
  seekToCue: (cueIndex: number) => void

  /** Cancels tracking if the underlying message revision changes mid-playback. */
  invalidateRevision: (targetId?: string) => void

  /** Suspends viewport auto-follow on manual scroll while audio continues uninterrupted. */
  suspendAutoFollow: () => void

  /** Resumes auto-follow ("Back to current") and smoothly scrolls the active cue into view. */
  resumeAutoFollow: (scrollContainer?: HTMLElement | null) => void

  /** Returns the current computed timeline for the active segment (useful for diagnostics/tests). */
  getActiveTimeline: () => readonly CueTimelineEntry[]
}

export const useSpeechHighlightStore = create<SpeechHighlightState>((set, get) => {
  const scheduleNextTransition = (expectedRevision: number) => {
    cancelScheduledTimer()
    const state = get()
    if (
      state.status !== 'speaking' ||
      state.revision !== expectedRevision ||
      runtime.timeline.length === 0
    ) {
      return
    }

    const audioSec = currentElapsedAudioSec(state.status, state.playbackRate)
    const found = findEntryAtAudioSec(runtime.timeline, audioSec)
    if (!found) return

    const { entry, index } = found
    if (
      state.activeCue?.cueIndex !== entry.cue.cueIndex ||
      state.activeCue?.kind !== entry.cue.kind
    ) {
      set({ activeCue: entry.cue })
      applySpeechHighlightToDom(
        state.activeTargetId,
        state.segments,
        entry.cue,
        state.emphasis,
      )
    }

    const nextEntry = runtime.timeline[index + 1]
    if (!nextEntry) return

    const remainingAudioSec = Math.max(0, nextEntry.startSec - audioSec)
    const waitMs = Math.max(
      10,
      Math.ceil((remainingAudioSec / Math.max(MIN_PLAYBACK_RATE, state.playbackRate)) * 1000),
    )

    const token = runtime.scheduleToken
    runtime.timerId = setTimeout(() => {
      if (token !== runtime.scheduleToken) return
      const current = get()
      if (current.revision !== expectedRevision || current.status !== 'speaking') {
        return
      }
      current.syncClock()
    }, waitMs)
  }

  const rebuildActiveTimeline = () => {
    const state = get()
    const segment = state.segments[state.activeSegmentIndex]
    if (!segment) {
      runtime.timeline = []
      return
    }
    const duration =
      runtime.segmentDurations.get(segment.segmentIndex) ??
      estimateSegmentDurationSec(segment)
    const wordMarks = runtime.segmentWordMarks.get(segment.segmentIndex)
    runtime.timeline = buildSegmentTimeline(
      segment,
      duration,
      state.emphasis,
      state.hasGenuineWordMarks,
      wordMarks,
    )
  }

  return {
    activeTargetId: null,
    revision: 0,
    status: 'idle',
    playbackRate: 1,
    segments: [],
    activeSegmentIndex: 0,
    activeCue: null,
    hasGenuineWordMarks: false,
    autoFollowSuspended: false,
    emphasis: currentEmphasis(),

    startSession({
      targetId,
      segments,
      playbackRate,
      hasGenuineWordMarks = false,
      emphasis,
      clock,
      callbacks,
    }) {
      cancelScheduledTimer()
      clearSpeechHighlightFromDom()

      const nextRevision = get().revision + 1
      const rate = clampRate(
        playbackRate ??
          (() => {
            try {
              return useAppearance.getState().appearance.readingAloud.speed
            } catch {
              return 1
            }
          })(),
      )
      const resolvedEmphasis = emphasis ?? currentEmphasis()

      runtime.clock = clock ?? { nowSec: defaultNowSec }
      runtime.clockAnchorSec = runtime.clock.nowSec()
      runtime.baseAudioSec = 0
      runtime.segmentDurations.clear()
      runtime.segmentWordMarks.clear()
      runtime.timeline = []
      runtime.callbacks = callbacks ?? {}

      const firstSegment = segments[0]
      const initialCue =
        firstSegment && resolvedEmphasis === 'word' && hasGenuineWordMarks
          ? firstSegment.wordCues[0] ?? firstSegment.cues[0] ?? null
          : firstSegment?.cues[0] ?? null

      set({
        activeTargetId: targetId,
        revision: nextRevision,
        status: segments.length > 0 ? 'speaking' : 'idle',
        playbackRate: rate,
        segments,
        activeSegmentIndex: 0,
        activeCue: initialCue,
        hasGenuineWordMarks,
        autoFollowSuspended: false,
        emphasis: resolvedEmphasis,
      })

      if (firstSegment) {
        rebuildActiveTimeline()
        applySpeechHighlightToDom(targetId, segments, initialCue, resolvedEmphasis)
        scheduleNextTransition(nextRevision)
      }

      return nextRevision
    },

    activateSegment(segmentIndex, options) {
      const state = get()
      if (state.status === 'idle') return
      const segment = state.segments[segmentIndex]
      if (!segment) return

      cancelScheduledTimer()

      if (options?.durationSec !== undefined && options.durationSec > 0) {
        runtime.segmentDurations.set(segmentIndex, options.durationSec)
      }
      if (options?.wordMarks && options.wordMarks.length > 0) {
        runtime.segmentWordMarks.set(segmentIndex, options.wordMarks)
        if (!state.hasGenuineWordMarks) {
          set({ hasGenuineWordMarks: true })
        }
      }

      runtime.baseAudioSec = Math.max(0, options?.startAudioSec ?? 0)
      runtime.clockAnchorSec = runtime.clock.nowSec()

      set({ activeSegmentIndex: segmentIndex })
      rebuildActiveTimeline()

      const updated = get()
      const found = findEntryAtAudioSec(runtime.timeline, runtime.baseAudioSec)
      const cue = found?.entry.cue ?? segment.cues[0] ?? null
      set({ activeCue: cue })
      applySpeechHighlightToDom(
        updated.activeTargetId,
        updated.segments,
        cue,
        updated.emphasis,
      )
      if (updated.status === 'speaking') {
        scheduleNextTransition(updated.revision)
      }
    },

    reportSegmentAudio(segmentIndex, durationSec, wordMarks) {
      const state = get()
      if (state.status === 'idle') return
      if (durationSec > 0) {
        runtime.segmentDurations.set(segmentIndex, durationSec)
      }
      let nextHasMarks = state.hasGenuineWordMarks
      if (wordMarks && wordMarks.length > 0) {
        runtime.segmentWordMarks.set(segmentIndex, wordMarks)
        nextHasMarks = true
        if (!state.hasGenuineWordMarks) {
          set({ hasGenuineWordMarks: true })
        }
      }
      if (segmentIndex !== state.activeSegmentIndex) return
      const segment = state.segments[segmentIndex]
      if (!segment) return

      runtime.timeline = buildSegmentTimeline(
        segment,
        durationSec > 0 ? durationSec : estimateSegmentDurationSec(segment),
        state.emphasis,
        nextHasMarks,
        runtime.segmentWordMarks.get(segmentIndex),
      )
      if (state.status === 'speaking') {
        scheduleNextTransition(state.revision)
      }
    },

    syncClock() {
      const state = get()
      if (state.status !== 'speaking') return
      scheduleNextTransition(state.revision)
    },

    pause() {
      const state = get()
      if (state.status !== 'speaking') return
      runtime.baseAudioSec = currentElapsedAudioSec(
        state.status,
        state.playbackRate,
      )
      cancelScheduledTimer()
      set({ status: 'paused' })
      runtime.callbacks.onPause?.()
    },

    resume() {
      const state = get()
      if (state.status !== 'paused') return
      runtime.clockAnchorSec = runtime.clock.nowSec()
      set({ status: 'speaking' })
      runtime.callbacks.onResume?.()
      scheduleNextTransition(state.revision)
    },

    stop(expectedRevision) {
      const state = get()
      if (expectedRevision !== undefined && state.revision !== expectedRevision) {
        return
      }
      cancelScheduledTimer()
      clearSpeechHighlightFromDom()
      const onStop = runtime.callbacks.onStop
      runtime.callbacks = {}
      runtime.timeline = []
      runtime.baseAudioSec = 0
      runtime.segmentDurations.clear()
      runtime.segmentWordMarks.clear()
      set({
        activeTargetId: null,
        revision: state.revision + 1,
        status: 'idle',
        segments: [],
        activeSegmentIndex: 0,
        activeCue: null,
        hasGenuineWordMarks: false,
        autoFollowSuspended: false,
      })
      onStop?.()
    },

    setPlaybackRate(rate) {
      const nextRate = clampRate(rate)
      const state = get()
      if (state.status === 'speaking') {
        runtime.baseAudioSec = currentElapsedAudioSec(
          state.status,
          state.playbackRate,
        )
        runtime.clockAnchorSec = runtime.clock.nowSec()
      }
      cancelScheduledTimer()
      set({ playbackRate: nextRate })
      runtime.callbacks.onRateChange?.(nextRate)
      if (state.status === 'speaking') {
        scheduleNextTransition(state.revision)
      }
    },

    setEmphasis(emphasis) {
      const state = get()
      set({ emphasis })
      if (state.status === 'idle') return
      cancelScheduledTimer()
      rebuildActiveTimeline()
      const audioSec = currentElapsedAudioSec(state.status, state.playbackRate)
      const found = findEntryAtAudioSec(runtime.timeline, audioSec)
      const cue = found?.entry.cue ?? state.activeCue
      set({ activeCue: cue })
      applySpeechHighlightToDom(
        state.activeTargetId,
        state.segments,
        cue,
        emphasis,
      )
      if (state.status === 'speaking') {
        scheduleNextTransition(state.revision)
      }
    },

    seekToCue(cueIndex) {
      const state = get()
      if (state.status === 'idle') return

      let targetSegment: SpokenSegment | undefined
      let targetCue: SpokenCue | undefined
      for (const seg of state.segments) {
        const found = seg.cues.find((c) => c.cueIndex === cueIndex)
        if (found) {
          targetSegment = seg
          targetCue = found
          break
        }
      }
      if (!targetSegment || !targetCue) return

      cancelScheduledTimer()
      // Keep `state.revision` tied to the utterance session (`cancelScheduledTimer` already
      // increments `runtime.scheduleToken` to cancel pending timers) so `adapter.ts`'s
      // `stop(sessionRevision)` always cleans up highlights when playback finishes or cancels.
      set({
        activeSegmentIndex: targetSegment.segmentIndex,
        activeCue: targetCue,
      })
      rebuildActiveTimeline()

      const matchedEntry = runtime.timeline.find(
        (e) =>
          e.cue.cueIndex === targetCue.cueIndex ||
          (e.cue.spokenStart >= targetCue.spokenStart &&
            e.cue.spokenStart < targetCue.spokenEnd),
      )
      const startSec = matchedEntry?.startSec ?? 0
      runtime.baseAudioSec = startSec
      runtime.clockAnchorSec = runtime.clock.nowSec()

      applySpeechHighlightToDom(
        state.activeTargetId,
        state.segments,
        matchedEntry?.cue ?? targetCue,
        state.emphasis,
      )
      runtime.callbacks.onSeek?.(
        targetSegment.segmentIndex,
        targetCue.cueIndex,
        startSec,
      )

      if (get().status === 'speaking') {
        scheduleNextTransition(state.revision)
      }
    },

    invalidateRevision(targetId) {
      const state = get()
      if (state.status === 'idle') return
      if (targetId !== undefined && state.activeTargetId !== targetId) return
      state.stop()
    },

    suspendAutoFollow() {
      const state = get()
      if (state.status !== 'speaking' || state.autoFollowSuspended) return
      set({ autoFollowSuspended: true })
    },

    resumeAutoFollow(scrollContainer) {
      set({ autoFollowSuspended: false })
      const { marginPx, reducedMotion } = currentAutoFollowConfig()
      const container = scrollContainer ?? registeredScrollContainer
      scrollActiveSpeechCueIntoView(container, marginPx, !reducedMotion)
    },

    getActiveTimeline() {
      return runtime.timeline
    },
  }
})

// Keep emphasis & speed synchronized with `useAppearance` changes live.
if (typeof window !== 'undefined') {
  useAppearance.subscribe((next, prev) => {
    const nextRa = next.appearance.readingAloud
    const prevRa = prev.appearance.readingAloud
    if (nextRa.emphasis !== prevRa.emphasis) {
      useSpeechHighlightStore.getState().setEmphasis(nextRa.emphasis)
    }
    if (nextRa.speed !== prevRa.speed) {
      useSpeechHighlightStore.getState().setPlaybackRate(nextRa.speed)
    }
  })
}

// ---------------------------------------------------------------------------
// Auto-follow hook & ready-to-mount `<SpeechBackToCurrentBar />`
// ---------------------------------------------------------------------------

const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
])

/**
 * Connects a scrollable thread viewport to speech auto-follow.
 * - Smoothly keeps the active spoken cue in view within `autoFollowMarginPx`.
 * - Manual user wheel, touch, or keyboard scroll suspends auto-follow while
 *   audio continues uninterrupted, surfacing `<SpeechBackToCurrentBar />`.
 */
export function useSpeechAutoFollow(
  scrollContainerRef: RefObject<HTMLElement | null>,
): void {
  const status = useSpeechHighlightStore((s) => s.status)
  const activeCue = useSpeechHighlightStore((s) => s.activeCue)
  const autoFollowSuspended = useSpeechHighlightStore(
    (s) => s.autoFollowSuspended,
  )
  const follow = useAppearance((s) => s.appearance.readingAloud.follow)
  const marginPx = useAppearance(
    (s) => s.appearance.readingAloud.autoFollowMarginPx,
  )
  const motion = useAppearance((s) => s.appearance.motion)

  // Register container and listen for manual user scroll interruption.
  useEffect(() => {
    const container = scrollContainerRef.current
    registeredScrollContainer = container
    if (!container) return

    const onManualIntent = () => {
      if (Date.now() < programmaticScrollUntilMs) return
      const st = useSpeechHighlightStore.getState()
      if (st.status === 'speaking' && !st.autoFollowSuspended) {
        st.suspendAutoFollow()
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(event.key)) return
      onManualIntent()
    }

    const onPointerDown = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect()
      const onVerticalScrollbar =
        container.offsetWidth > container.clientWidth &&
        event.clientX - rect.left >= container.clientWidth
      const onHorizontalScrollbar =
        container.offsetHeight > container.clientHeight &&
        event.clientY - rect.top >= container.clientHeight
      if (onVerticalScrollbar || onHorizontalScrollbar) {
        onManualIntent()
      }
    }

    container.addEventListener('wheel', onManualIntent, { passive: true })
    container.addEventListener('touchmove', onManualIntent, { passive: true })
    container.addEventListener('pointerdown', onPointerDown, { passive: true })
    container.addEventListener('keydown', onKeyDown)

    return () => {
      container.removeEventListener('wheel', onManualIntent)
      container.removeEventListener('touchmove', onManualIntent)
      container.removeEventListener('pointerdown', onPointerDown)
      container.removeEventListener('keydown', onKeyDown)
      if (registeredScrollContainer === container) {
        registeredScrollContainer = null
      }
    }
  }, [scrollContainerRef])

  // Follow active cue when speaking and not manually suspended.
  useEffect(() => {
    if (status !== 'speaking' || !follow || autoFollowSuspended || !activeCue) {
      return
    }
    const container = scrollContainerRef.current
    if (!container) return
    const reduced =
      motion !== 'system' ||
      (typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    scrollActiveSpeechCueIntoView(container, marginPx, !reduced)
  }, [
    status,
    activeCue,
    follow,
    autoFollowSuspended,
    marginPx,
    motion,
    scrollContainerRef,
  ])
}

export interface SpeechBackToCurrentBarProps {
  className?: string
  scrollContainerRef?: RefObject<HTMLElement | null>
}

/**
 * Floating "Back to current" pill shown when manual scrolling has suspended
 * speech auto-follow while audio playback continues uninterrupted.
 */
export const SpeechBackToCurrentBar: FC<SpeechBackToCurrentBarProps> = ({
  className,
  scrollContainerRef,
}) => {
  const status = useSpeechHighlightStore((s) => s.status)
  const autoFollowSuspended = useSpeechHighlightStore(
    (s) => s.autoFollowSuspended,
  )
  const resumeAutoFollow = useSpeechHighlightStore((s) => s.resumeAutoFollow)
  const follow = useAppearance((s) => s.appearance.readingAloud.follow)

  if (status !== 'speaking' || !autoFollowSuspended || !follow) {
    return null
  }

  return createElement(
    'div',
    {
      'data-slot': 'speech-back-to-current-bar',
      role: 'region',
      'aria-label': 'Reading aloud navigation',
      className:
        className ??
        'pointer-events-none sticky bottom-3 z-20 mx-auto flex justify-center py-1',
    },
    createElement(
      'button',
      {
        type: 'button',
        'data-slot': 'speech-back-to-current',
        'aria-label': 'Back to current spoken passage',
        onClick: () => resumeAutoFollow(scrollContainerRef?.current),
        className:
          'pointer-events-auto border-border bg-popover text-foreground hover:bg-accent inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium shadow-sm transition',
      },
      'Back to current',
    ),
  )
}
