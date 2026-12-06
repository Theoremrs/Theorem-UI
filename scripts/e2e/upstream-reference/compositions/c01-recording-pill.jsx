// SOURCING: harness code, not upstream source. Ledger row C01's attributed file (VoiceInputPill.tsx) exports the
// capsule and the waveform but not what upstream puts in the capsule while recording; that is RecordingStatus in
// apps/web/src/components/chat/ComposerSpeechButton.tsx at the same pin (blob 3ccb77642e39d1d7d80fc911342afeed826cdabd),
// whose status row, dot, elapsed time and waveform slot are re-stated here by class so the reference shows the
// pill as upstream draws it. Its cancel and finish buttons (that file's Button, ShortcutTooltip) are left out:
// Theorem's stop control sits outside the capsule (src/components/chat/composer.tsx). The level feed is the one
// our story uses (src/stories/level-feed.ts), so both pages see the same samples in the same commits.
import { useLevelFeed } from '../../../../src/stories/level-feed.ts'

const formatElapsed = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

export default function compose({ VoiceInputPill, VoiceWaveform }) {
  return function RecordingPill({ seconds, levels }) {
    const level = useLevelFeed(levels)
    return (
      <VoiceInputPill>
        <div
          className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden"
          role="status"
          aria-live="off"
        >
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-destructive"
          />
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatElapsed(seconds)}
          </span>
          <div className="me-1.5 flex w-16 min-w-0 shrink grow">
            <VoiceWaveform level={level} />
          </div>
        </div>
      </VoiceInputPill>
    )
  }
}
