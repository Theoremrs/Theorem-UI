// SOURCING: @assistant-ui/react's SpeechSynthesisAdapter (speak(text) gives an utterance with a status, cancel and subscribe; the runtime's speak and stopSpeaking, and ActionBarPrimitive.Speak, drive it) over this app's provider seam (./provider) and the page's one sound graph (lib/sound/graph), which is what makes the reply audible to Theo's meter. Extended for CDF 1.3 (C13-11, V14) with complete queued >4,000-char playback, playbackRate support, seek/cancel cleanup, and playback-clock highlight tracking via ./highlight-store.
import type { SpeechSynthesisAdapter } from '@assistant-ui/react'
import { create } from 'zustand'
import { useAppearance } from '@/lib/appearance'
import { theSound } from '@/lib/sound/graph'
import type { Playback, Stream } from '@/lib/sound/graph'
import { useSpeechHighlightStore } from './highlight-store'
import type {
  SpeechPlaybackClock,
  WordAlignmentMark,
} from './highlight-store'
import { phonon } from './phonon'
import { buildSpokenProjection } from './projection'
import type { SpokenProjectionOptions } from './projection'
import type { Fetching, SpeechProvider, SpeechStream } from './provider'

/** What the page shows of its voice: who speaks, how far a fetch of the voice has come, and which reply it could not read. */
export const useVoice = create<{
  provider: SpeechProvider
  fetching: Fetching | undefined
  /** The reply whose Read aloud was pressed, until the reading that press asked for begins. */
  asked: string | undefined
  /** The reply that could not be read aloud, until something is read again. */
  failed: string | undefined
}>(() => ({
  provider: phonon,
  fetching: undefined,
  asked: undefined,
  failed: undefined,
}))

type Status = SpeechSynthesisAdapter.Status

/** What makes the audio heard. */
export type Sound = {
  play: (stream: Stream, options: { signal: AbortSignal }) => Playback
  /** Makes it ready to sound, while the press that asked is still being handled. */
  wake?: () => void
  /** Optional monotonic audio playback clock in seconds (defaults to scheduled audio time). */
  clock?: SpeechPlaybackClock
}

/** The page's sound graph. */
export const pageSound: Sound = {
  play: (stream, options) => theSound().play(stream, options),
  wake: () => theSound().wake(),
}

/** Whoever is speaking now, by the way to stop them. */
let speaker: (() => void) | undefined

/**
 * Takes the page's one voice: whoever had it is stopped. Returns the way to
 * give it back, which does nothing once someone else has taken it.
 */
export function claimVoice(stop: () => void): () => void {
  const previous = speaker
  speaker = stop
  if (previous && previous !== stop) previous()
  return () => {
    if (speaker === stop) speaker = undefined
  }
}

function readReadingAloudSettings(): {
  speed: number
  emphasis: 'sentence' | 'word' | 'subtle' | 'none'
  diagramPolicy: 'explain' | 'skip'
  codePolicy: 'summarize' | 'read'
} {
  try {
    const ra = useAppearance.getState().appearance.readingAloud
    return {
      speed: ra.speed,
      emphasis: ra.emphasis,
      diagramPolicy: ra.diagramPolicy,
      codePolicy: ra.codePolicy,
    }
  } catch {
    return {
      speed: 1,
      emphasis: 'sentence',
      diagramPolicy: 'explain',
      codePolicy: 'summarize',
    }
  }
}

function effectiveSampleRate(baseSampleRate: number, rate: number): number {
  if (rate === 1 || !Number.isFinite(rate)) return baseSampleRate
  const scaled = Math.round(baseSampleRate * rate)
  return Math.min(96_000, Math.max(8_000, scaled))
}

export interface SpeechAdapterOptions {
  /** Overrides projection options (e.g. `maxSegmentChars`) for callers or tests. */
  projection?: SpokenProjectionOptions
}

/**
 * Reads a reply aloud with whichever provider the page has, through the
 * page's sound graph. Replies of any length (> 4,000 chars) are queued into
 * bounded segments and played sequentially to the final paragraph, while
 * updating `useSpeechHighlightStore` from the playback clock.
 */
export function speechAdapter(
  provider: () => SpeechProvider = () => useVoice.getState().provider,
  /** The page's sound graph, unless a test says otherwise. */
  sound: Sound = pageSound,
  options?: SpeechAdapterOptions,
): SpeechSynthesisAdapter {
  let current: (() => void) | undefined
  return {
    speak(text) {
      current?.()
      // The runtime calls this inside the press. The voice may take seconds to come, and by then Safari would no longer let the audio start.
      sound.wake?.()
      // Whose reading this is, so a failure can be said where it was asked for.
      const { asked } = useVoice.getState()
      useVoice.setState({ asked: undefined, failed: undefined })
      const listeners = new Set<() => void>()
      const abort = new AbortController()
      let segmentAbort: AbortController | undefined
      let sessionRevision: number | undefined

      const utterance: SpeechSynthesisAdapter.Utterance = {
        status: { type: 'starting' },
        cancel: () => {
          abort.abort()
          segmentAbort?.abort()
          if (sessionRevision !== undefined) {
            useSpeechHighlightStore.getState().stop(sessionRevision)
          }
          end('cancelled')
        },
        subscribe: (callback) => {
          listeners.add(callback)
          return () => listeners.delete(callback)
        },
      }
      const set = (status: Status) => {
        if (utterance.status.type === 'ended') return
        utterance.status = status
        for (const listener of listeners) listener()
      }
      const end = (
        reason: Extract<Status, { type: 'ended' }>['reason'],
        error?: unknown,
      ) => {
        if (current === utterance.cancel) current = undefined
        if (reason === 'error' && utterance.status.type !== 'ended')
          useVoice.setState({ failed: asked })
        set({
          type: 'ended',
          reason,
          ...(error === undefined ? {} : { error }),
        })
      }
      current = utterance.cancel
      // Narration of a reply that is still arriving gives way to this.
      const release = claimVoice(utterance.cancel)

      void (async () => {
        try {
          const settings = readReadingAloudSettings()
          const projection = buildSpokenProjection(text, {
            diagramPolicy: settings.diagramPolicy,
            codePolicy: settings.codePolicy,
            ...options?.projection,
          })
          if (projection.segments.length === 0) return end('finished')

          let currentRate = settings.speed
          let pendingSeekSegment: number | null = null
          let pendingSeekStartSec = 0
          let activePlayingSegment: number | null = null
          let audioPosition = () => 0
          const activeProvider = provider()

          sessionRevision = useSpeechHighlightStore.getState().startSession({
            targetId: asked ?? null,
            segments: projection.segments,
            playbackRate: currentRate,
            hasGenuineWordMarks: Boolean(activeProvider.supportsWordMarks),
            emphasis: settings.emphasis,
            clock: sound.clock ?? { nowSec: () => audioPosition() },
            callbacks: {
              onRateChange: (nextRate) => {
                if (Math.abs(nextRate - currentRate) < 1e-3) return
                const elapsedSec =
                  useSpeechHighlightStore.getState().status === 'speaking'
                    ? (() => {
                        const timeline =
                          useSpeechHighlightStore.getState().getActiveTimeline()
                        const cue =
                          useSpeechHighlightStore.getState().activeCue
                        return (
                          timeline.find((e) => e.cue.cueIndex === cue?.cueIndex)
                            ?.startSec ?? 0
                        )
                      })()
                    : 0
                currentRate = nextRate
                if (activePlayingSegment !== null && !abort.signal.aborted) {
                  pendingSeekSegment = activePlayingSegment
                  pendingSeekStartSec = elapsedSec
                  segmentAbort?.abort()
                }
              },
              onSeek: (targetSegmentIndex, _cueIdx, startSec = 0) => {
                if (abort.signal.aborted) return
                pendingSeekSegment = targetSegmentIndex
                pendingSeekStartSec = Math.max(0, startSec)
                segmentAbort?.abort()
              },
            },
          })

          let segIndex = 0
          let runningNotified = false

          // Kick off the first segment synchronously inside the user gesture
          // before the first `await`, matching `adapter.test.ts` ordering guarantees.
          let firstSegmentAbort = new AbortController()
          segmentAbort = firstSegmentAbort
          let firstWordMarks: WordAlignmentMark[] | undefined
          let prefetchedFirst: Promise<SpeechStream> | undefined =
            activeProvider.speak(projection.segments[0]!.text, {
              signal: firstSegmentAbort.signal,
              onFetching: (fetching) => useVoice.setState({ fetching }),
              playbackRate: currentRate,
              onWordMarks: (marks) => {
                firstWordMarks = marks
                useSpeechHighlightStore
                  .getState()
                  .reportSegmentAudio(0, 0, marks)
              },
            })

          while (segIndex < projection.segments.length && !abort.signal.aborted) {
            const segment = projection.segments[segIndex]
            if (!segment) break

            const localAbort =
              prefetchedFirst !== undefined
                ? firstSegmentAbort
                : new AbortController()
            segmentAbort = localAbort

            let streamedWordMarks: WordAlignmentMark[] | undefined =
              prefetchedFirst !== undefined ? firstWordMarks : undefined
            const streamPromise =
              prefetchedFirst ??
              provider().speak(segment.text, {
                signal: localAbort.signal,
                onFetching: (fetching) => useVoice.setState({ fetching }),
                playbackRate: currentRate,
                onWordMarks: (marks) => {
                  streamedWordMarks = marks
                  useSpeechHighlightStore
                    .getState()
                    .reportSegmentAudio(segIndex, 0, marks)
                },
              })
            prefetchedFirst = undefined

            let rawStream: SpeechStream
            try {
              rawStream = await streamPromise
            } catch (err) {
              if (pendingSeekSegment !== null && !abort.signal.aborted) {
                segIndex = pendingSeekSegment
                pendingSeekSegment = null
                continue
              }
              throw err
            }

            if (abort.signal.aborted) return
            if (pendingSeekSegment !== null) {
              segIndex = pendingSeekSegment
              pendingSeekSegment = null
              continue
            }

            const effectiveMarks =
              rawStream.wordMarks && rawStream.wordMarks.length > 0
                ? [...rawStream.wordMarks]
                : streamedWordMarks

            const capturedSegIndex = segIndex
            const baseSampleRate = rawStream.sampleRate
            const skipAudioSec = Math.max(0, pendingSeekStartSec)
            pendingSeekStartSec = 0
            let skipSamplesRemaining = Math.round(skipAudioSec * baseSampleRate)
            let segSamples = 0
            let segActivated = false
            activePlayingSegment = capturedSegIndex

            async function* trackedBlocks(): AsyncGenerator<Float32Array> {
              for await (const block of rawStream.blocks) {
                if (abort.signal.aborted || localAbort.signal.aborted) return
                segSamples += block.length
                let outBlock = block
                if (skipSamplesRemaining > 0) {
                  if (block.length <= skipSamplesRemaining) {
                    skipSamplesRemaining -= block.length
                    continue
                  }
                  outBlock = block.subarray(skipSamplesRemaining)
                  skipSamplesRemaining = 0
                }
                if (!segActivated && outBlock.length > 0) {
                  segActivated = true
                  if (!runningNotified) {
                    runningNotified = true
                    set({ type: 'running' })
                  }
                  useSpeechHighlightStore
                    .getState()
                    .activateSegment(capturedSegIndex, {
                      wordMarks: effectiveMarks,
                      startAudioSec: skipAudioSec,
                    })
                }
                yield outBlock
              }
              if (segSamples > 0 && baseSampleRate > 0) {
                useSpeechHighlightStore
                  .getState()
                  .reportSegmentAudio(
                    capturedSegIndex,
                    segSamples / baseSampleRate,
                    effectiveMarks,
                  )
              }
            }

            const playback = sound.play(
              {
                sampleRate: effectiveSampleRate(baseSampleRate, currentRate),
                blocks: trackedBlocks(),
              },
              { signal: localAbort.signal },
            )
            audioPosition = playback.elapsedSec ?? (() => 0)
            const ending = await playback.done
            activePlayingSegment = null

            if (abort.signal.aborted) return end('cancelled')
            if (pendingSeekSegment !== null) {
              segIndex = pendingSeekSegment
              pendingSeekSegment = null
              continue
            }
            if (ending === 'error') {
              return end('error')
            }
            if (ending === 'cancelled') {
              return end('cancelled')
            }

            segIndex++
          }

          if (!abort.signal.aborted) {
            end('finished')
          }
        } catch (error) {
          if (abort.signal.aborted) return end('cancelled')
          console.warn('The reply could not be read aloud.', error)
          end('error', error)
        } finally {
          if (sessionRevision !== undefined) {
            useSpeechHighlightStore.getState().stop(sessionRevision)
          }
          useVoice.setState({ fetching: undefined })
          release()
        }
      })()
      return utterance
    },
  }
}
