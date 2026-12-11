// SOURCING: Adapted from pingdotgg/t3code@3a40544ee3050019bbe0fb4b2be0c5e6321580fd (MIT License,
// apps/web/src/components/ProjectMonogram.tsx and SidebarProjectFolderHeader.tsx) for
// SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 §7.2 (N-04). Uses perceptual OKLab tinting over Theorem's palette.
import { SquareDashed } from 'lucide-react'
import {
  deriveProjectIdentity,
  projectIconColorClassName,
} from '@/lib/theorem/thread-row-layout'
import type { ProjectIconColor } from '@/lib/theorem/thread-row-layout'
import type { ThreadEntry } from '@/lib/theorem/organization'
import { cn } from '@/lib/utils'

const monogramSegmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
})

export function ProjectMonogram({
  name,
  monogram: explicitMonogram,
  color: explicitColor,
  className,
}: {
  readonly name: string
  readonly monogram?: string
  readonly color?: ProjectIconColor
  readonly className?: string
}) {
  const derived = deriveProjectIdentity(name)
  const text = explicitMonogram ?? derived.monogram
  const color = explicitColor ?? derived.color
  const graphemeCount = Array.from(monogramSegmenter.segment(text)).length

  return (
    <span
      aria-hidden="true"
      data-slot="project-monogram"
      data-monogram={text}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center',
        className,
      )}
    >
      <svg
        viewBox="0 0 16 16"
        className={cn(
          'size-full overflow-hidden rounded-[25%] font-mono select-none',
          projectIconColorClassName(color),
        )}
        style={{
          backgroundColor:
            'color-mix(in oklab, currentColor 16%, transparent)',
        }}
      >
        <text
          x="8"
          y="10.85"
          textAnchor="middle"
          fill="currentColor"
          className="font-mono"
          fontSize="8.25"
          fontWeight="700"
          textLength={graphemeCount === 1 ? 6 : 11.5}
          lengthAdjust="spacingAndGlyphs"
          textRendering="geometricPrecision"
        >
          {text}
        </text>
      </svg>
    </span>
  )
}

export function NoProjectMonogram({ className }: { readonly className?: string }) {
  return (
    <SquareDashed
      aria-hidden="true"
      data-slot="no-project-monogram"
      className={cn('text-ink-faint size-4 shrink-0', className)}
      strokeWidth={1.75}
    />
  )
}

export type ProjectAggregateTone =
  | 'failed'
  | 'attention'
  | 'working'
  | 'ready'
  | null

export function resolveProjectAggregateTone(
  threads: readonly ThreadEntry[],
  outputCount = 0,
): ProjectAggregateTone {
  let hasAttention = false
  let hasWorking = false
  for (const thread of threads) {
    if (thread.attention.reasons.some((r) => r.kind === 'failed')) {
      return 'failed'
    }
    if (thread.attention.reasons.length > 0) {
      hasAttention = true
    }
    if (thread.attention.running) {
      hasWorking = true
    }
  }
  if (hasAttention) return 'attention'
  if (hasWorking) return 'working'
  if (outputCount > 0) return 'ready'
  return null
}

const TONE_DOT_CLASS: Record<Exclude<ProjectAggregateTone, null>, string> = {
  failed: 'bg-error-ink',
  attention: 'bg-ochre',
  working: 'bg-link',
  ready: 'bg-teal',
}

const TONE_LABEL: Record<Exclude<ProjectAggregateTone, null>, string> = {
  failed: 'has failed session',
  attention: 'needs attention',
  working: 'session running',
  ready: 'outputs available',
}

export function ProjectStatusDot({
  tone,
}: {
  readonly tone: ProjectAggregateTone
}) {
  if (!tone) return null
  return (
    <span
      data-slot="project-status-dot"
      data-tone={tone}
      className="inline-flex size-4 shrink-0 items-center justify-center"
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 rounded-full', TONE_DOT_CLASS[tone])}
      />
      <span className="sr-only">, {TONE_LABEL[tone]}</span>
    </span>
  )
}
