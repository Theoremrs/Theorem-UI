// SOURCING: @assistant-ui/react's ActionBarPrimitive.Speak and StopSpeaking (the message's own speech state decides which shows), as its Thread examples lay them out; lib/speech/adapter for how far a fetch of the voice has come; lib/speech/highlight-store and lib/appearance for CDF 1.3 (C13-11) playback rate controls and stale-highlight cleanup on stop or message revision.
import { useEffect, useRef } from 'react'
import { ActionBarPrimitive, AuiIf, useAuiState } from '@assistant-ui/react'
import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button'
import { Icon } from '@/components/icons'
import { useAppearance } from '@/lib/appearance'
import { useVoice } from '@/lib/speech/adapter'
import { useSpeechHighlightStore } from '@/lib/speech/highlight-store'

const SPEED_PRESETS = [0.75, 1, 1.25, 1.5, 2] as const

/** What the stop button says while the voice is not yet heard: fetching it, with how far, or getting ready. */
function waitingWords(
  fetching: { loaded: number; total: number | undefined } | undefined,
) {
  if (!fetching) return 'Getting ready to read'
  if (!fetching.total) return 'Fetching the voice'
  return `Fetching the voice, ${Math.round((100 * fetching.loaded) / fetching.total)}%`
}

function nextSpeedPreset(current: number): number {
  const idx = SPEED_PRESETS.findIndex((preset) => preset > current + 0.01)
  return SPEED_PRESETS[idx === -1 ? 0 : idx] ?? 1
}

function formatSpeed(speed: number): string {
  const rounded = Math.round(speed * 100) / 100
  return `${rounded}×`
}

/**
 * Reads a reply aloud, and stops reading it. It is the person's to press:
 * nothing is read unasked. Where the thread has no voice it does not show;
 * where the voice fails, it says so beside the button.
 */
export function ReadAloud() {
  const can = useAuiState((s) => s.thread.capabilities.speech)
  const starting = useAuiState(
    (s) => s.message.speech?.status.type === 'starting',
  )
  const speaking = useAuiState((s) => s.message.speech != null)
  const id = useAuiState((s) => s.message.id)
  const textSignature = useAuiState((s) =>
    s.message.parts
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n'),
  )
  const fetching = useVoice((voice) => voice.fetching)
  const failed = useVoice((voice) => voice.failed === id)
  const speed = useAppearance((s) => s.appearance.readingAloud.speed)
  const setOverrides = useAppearance((s) => s.setOverrides)

  const prevTextRef = useRef(textSignature)
  useEffect(() => {
    if (prevTextRef.current !== textSignature) {
      prevTextRef.current = textSignature
      const store = useSpeechHighlightStore.getState()
      if (store.activeTargetId === id && store.status !== 'idle') {
        store.invalidateRevision(id)
      }
    }
  }, [id, textSignature])

  if (!can) return null

  const cycleSpeed = () => {
    const next = nextSpeedPreset(speed)
    setOverrides({ readingAloud: { speed: next } })
    useSpeechHighlightStore.getState().setPlaybackRate(next)
  }

  return (
    <>
      <AuiIf condition={(s) => s.message.speech == null}>
        <ActionBarPrimitive.Speak
          onClick={() => useVoice.setState({ asked: id })}
          render={<TooltipIconButton tooltip="Read aloud" />}
        >
          <Icon.ReadAloud />
        </ActionBarPrimitive.Speak>
      </AuiIf>
      <AuiIf condition={(s) => s.message.speech != null}>
        <ActionBarPrimitive.StopSpeaking
          onClick={() => useSpeechHighlightStore.getState().stop()}
          render={
            <TooltipIconButton
              tooltip={starting ? waitingWords(fetching) : 'Stop reading'}
              aria-busy={starting || undefined}
              className={starting ? 'animate-pulse' : undefined}
            />
          }
        >
          <Icon.Stop />
        </ActionBarPrimitive.StopSpeaking>
      </AuiIf>
      {speaking ? (
        <button
          type="button"
          data-slot="read-aloud-speed"
          aria-label={`Reading speed ${formatSpeed(speed)}, click to change`}
          onClick={cycleSpeed}
          className="text-muted-foreground hover:text-foreground hover:bg-accent cursor-pointer rounded px-1.5 py-0.5 text-xs font-medium tabular-nums transition"
        >
          {formatSpeed(speed)}
        </button>
      ) : null}
      {failed ? (
        <span
          role="alert"
          className="text-muted-foreground self-center px-1 text-xs"
        >
          This could not be read aloud.
        </span>
      ) : null}
    </>
  )
}
