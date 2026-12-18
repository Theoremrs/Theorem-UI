// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/components/chat/VoiceInputPill.tsx (MIT License, Copyright (c) 2026
// T3 Tools Inc.; see docs/plans/theorem-code-1.0/LICENSE-T3CODE and LEDGER.md row C01).
// Visual waveform/capsule presentation only (SPEC-THEOREM-CODE-1.0 CODE-10, D06):
// driven by Theorem's existing useMicLevel / dictation.ts and assistant-ui composer
// dictation state; OpenRouter STT routing, auth, permissions, and draft insertion
// remain untouched.
import { useAuiState } from '@assistant-ui/react'
import { useMediaQuery } from '@base-ui/react/unstable-use-media-query'
import { memo, useEffect, useRef, useState } from 'react'
import type { ComponentProps } from 'react'
import { ShimmerLabel } from '@/components/assistant-ui/elements/surfaces'
import { useMicLevel } from '@/lib/speech/dictation'
import { cn } from '@/lib/utils'

const WAVEFORM_BAR_COUNT = 24
const WAVEFORM_BAR_IDS = Array.from({ length: WAVEFORM_BAR_COUNT }, (_, i) =>
  String(i),
)
const WAVEFORM_REST_SCALE = 0.2

/** Scrolling 24-bar level waveform matching T3's compact capsule treatment. */
const VoiceWaveform = memo(function VoiceWaveform({
  level,
  tick,
  recording,
}: {
  level: number
  tick: number
  recording: boolean
}) {
  const prefersReducedMotion = useMediaQuery(
    '(prefers-reduced-motion: reduce)',
    { noSsr: true },
  )
  const barsRef = useRef<Array<HTMLSpanElement | null>>([])
  const levelsRef = useRef<number[]>(Array<number>(WAVEFORM_BAR_COUNT).fill(0))

  useEffect(() => {
    const levels = levelsRef.current
    levels.copyWithin(0, 1)
    // When browser recognition provides no level signal, hold a gentle ambient
    // cadence so listening remains visibly distinct from silence.
    const drive = !recording
      ? 0
      : level > 0
        ? level
        : 0.22 + 0.12 * Math.sin(tick * 0.8)
    levels[levels.length - 1] = Math.max(0, Math.min(1, drive))
    barsRef.current.forEach((bar, index) => {
      if (!bar) return
      const sample = levels[index] ?? 0
      bar.style.opacity = String(recording ? 0.3 + sample * 0.6 : 0.25)
      const scale = prefersReducedMotion
        ? recording
          ? 0.45
          : WAVEFORM_REST_SCALE
        : Math.max(WAVEFORM_REST_SCALE, sample)
      bar.style.transform = `scaleY(${scale})`
    })
  }, [prefersReducedMotion, level, tick, recording])

  return (
    <div
      data-slot="voice-waveform"
      aria-hidden="true"
      className="flex h-4 min-w-16 flex-1 items-center justify-end gap-0.5 overflow-hidden"
    >
      {WAVEFORM_BAR_IDS.map((id, index) => (
        <span
          key={id}
          ref={(node) => {
            barsRef.current[index] = node
          }}
          className="h-full w-0.5 shrink-0 origin-center rounded-full bg-ink opacity-35 transition-[transform,opacity] duration-100 ease-out motion-reduce:transition-none"
          style={{
            transform: `scaleY(${prefersReducedMotion ? 0.45 : WAVEFORM_REST_SCALE})`,
          }}
        />
      ))}
    </div>
  )
})

/** Elapsed listening time, ticking while the microphone is actively capturing. */
function useElapsed(active: boolean): { seconds: number; tick: number } {
  const [elapsed, setElapsed] = useState({ active: false, ms: 0 })
  useEffect(() => {
    if (!active) return
    const started = Date.now()
    const timer = setInterval(
      () =>
        setElapsed({
          active: true,
          ms: Date.now() - started,
        }),
      150,
    )
    return () => clearInterval(timer)
  }, [active])
  const ms = active && elapsed.active ? elapsed.ms : 0
  return { seconds: Math.floor(ms / 1000), tick: ms / 150 }
}

export function ComposerVoice(props: ComponentProps<'div'>) {
  const dictation = useAuiState((state) => state.composer.dictation)
  const level = useMicLevel((state) => state.level)
  const capturing = useMicLevel((state) => state.capturing)
  // Waveform and timer show only while the microphone is live. Once stopped,
  // show the transcribing shimmer until the transcript settles.
  const recording = dictation?.status.type === 'running' && capturing
  const { seconds, tick } = useElapsed(recording)
  if (dictation == null) return null
  return (
    <ComposerVoicePill
      recording={recording}
      level={level}
      tick={tick}
      seconds={seconds}
      {...props}
    />
  )
}

/**
 * The capsule itself, from plain values: what ComposerVoice draws from the composer's dictation state and the
 * microphone level. Exported for the translation story (ledger row C01), which feeds it fixture levels.
 */
export function ComposerVoicePill({
  recording,
  level,
  tick,
  seconds,
  className,
  ...props
}: ComponentProps<'div'> & {
  recording: boolean
  level: number
  tick: number
  seconds: number
}) {
  const minutes = Math.floor(seconds / 60)
  const rest = String(seconds % 60).padStart(2, '0')

  return (
    <div
      data-slot="composer-voice"
      data-recording={recording || undefined}
      className={cn(
        'flex min-h-9 min-w-0 items-center gap-2 rounded-full bg-raised/80 px-3 py-1 ring-1 ring-inset ring-separator',
        className,
      )}
      {...props}
    >
      {recording && (
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 animate-pulse rounded-full bg-focus motion-reduce:animate-none"
        />
      )}
      <VoiceWaveform level={level} tick={tick} recording={recording} />
      {recording ? (
        <span className="shrink-0 text-xs text-ink-muted tabular-nums">
          {minutes}:{rest}
        </span>
      ) : (
        <ShimmerLabel className="relative shrink-0 text-xs text-ink-muted">
          Transcribing
        </ShimmerLabel>
      )}
      <span className="sr-only" role="status">
        {recording ? 'Listening' : 'Transcribing your voice'}
      </span>
    </div>
  )
}
