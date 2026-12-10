// SOURCING: none — Layer 1 & Layer 2 live provisional artifact creation stage
// and non-blocking live-stage refinement HUD over `StreamingArtifactDraft`
// telemetry (`tool_progress`).
//
// Follows Theorem's full-bleed workspace stage grammar (`WorkspaceSurface`
// behind floating Liquid Glass navigation and composer) and Modern Web Guidance:
// - Standard cross-browser React state updates over SSE (no volatile HTML streaming setters)
// - Native `<progress>` for ongoing activity and a single debounced `polite` status
//   element for milestone transitions (no token-by-token live-region spam)
// - Static by default under `prefers-reduced-motion: reduce`, opt-in subtle motion
//   under `@media (prefers-reduced-motion: no-preference)`, zero >3 Hz flash, and
//   `forced-colors` border fidelity.
import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { refreshLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { Icon } from '@/components/icons'
import { cn } from '@/lib/utils'
import { useArtifactComposerSlot } from './artifact-composer-slot'
import type { StreamingArtifactDraft } from './artifact-runtime'

const STACK_LABELS: Record<string, string> = {
  'procedural-3d': 'PlayCanvas 3D · Procedural',
  'scenery-2d': 'Scenery 2D · Direct Manipulation',
  'compute-luma': 'WebGPU Compute · Luma 10',
  canvas: 'Interactive Canvas',
  'html-app': 'Interactive App',
}

const MILESTONE_STEPS = [
  {
    id: 'shell',
    label: 'Stage & palette',
    detail: 'Workspace framing, atmosphere & surface tone',
  },
  {
    id: 'geometry',
    label: 'Spatial geometry & subjects',
    detail: 'Terrain, structural forms & primary subjects',
  },
  {
    id: 'simulation',
    label: 'Dynamics, lighting & fields',
    detail: 'Coupled behavior, illumination & field evolution',
  },
  {
    id: 'interaction',
    label: 'Direct manipulation & probes',
    detail: 'Subject handles, measurements & live controls',
  },
] as const

function formatKilobytes(bytes: number): string {
  if (bytes <= 0) return '0.0 KB'
  return `${(bytes / 1024).toFixed(1)} KB`
}

export function resolveDraftStageTone(
  draft: Pick<StreamingArtifactDraft, 'stageTone' | 'backgroundColor' | 'stack'>,
): 'dark' | 'light' {
  if (draft.stageTone === 'dark' || draft.stageTone === 'light') {
    return draft.stageTone
  }
  if (draft.stack === 'procedural-3d' || draft.stack === 'compute-luma') {
    return 'dark'
  }
  if (typeof document !== 'undefined') {
    return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  }
  return 'dark'
}

function inferTitleFromPreview(preview: string | undefined): string | undefined {
  if (!preview) return undefined
  const m = /(?:title|label)\s*:\s*['"]([^'"\n]{3,72})['"]/.exec(preview)
  const candidate = m?.[1]?.trim()
  return candidate && !/^(time|geometry|semantic|reset|play|pause)$/i.test(candidate)
    ? candidate
    : undefined
}

/**
 * Layer 1 full-bleed Provisional Creation Stage: mounts inside `<dialog data-runtime-stage>`
 * over the full `.sheet` rectangle (extending behind both the floating Liquid Glass
 * sidebar and floating Liquid Glass composer, matching expanded runtime geometry)
 * within seconds of `write_app` starting.
 */
export function ProvisionalCreationStage({
  draft,
  workspace,
}: {
  draft: StreamingArtifactDraft
  workspace: HTMLElement
}) {
  const tone = useMemo(() => resolveDraftStageTone(draft), [draft])
  const isDark = tone === 'dark'
  const [sourceOpen, setSourceOpen] = useState(false)
  const [stageBox, setStageBox] = useState<{
    left: number
    top: number
    width: number
    height: number
    borderRadius: string
  } | null>(null)

  useLayoutEffect(() => {
    const measure = () => {
      const sheet = workspace.closest<HTMLElement>('.sheet')
      const wsRect = workspace.getBoundingClientRect()
      const sheetRect = sheet ? sheet.getBoundingClientRect() : null
      const left = sheetRect
        ? Math.min(sheetRect.left, wsRect.left)
        : wsRect.left
      const right = sheetRect
        ? Math.max(sheetRect.right, wsRect.right)
        : wsRect.right
      const top = wsRect.top
      const height = wsRect.height
      const width = Math.max(0, right - left)
      const borderRadius = sheet ? getComputedStyle(sheet).borderRadius : ''
      setStageBox((prev) =>
        prev &&
        prev.left === left &&
        prev.top === top &&
        prev.width === width &&
        prev.height === height &&
        prev.borderRadius === borderRadius
          ? prev
          : { left, top, width, height, borderRadius },
      )
    }
    measure()
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(workspace)
    const sheet = workspace.closest<HTMLElement>('.sheet')
    if (sheet) observer?.observe(sheet)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [workspace])

  const backdropColor =
    draft.backgroundColor || (isDark ? '#09131f' : '#eef2f6')

  useEffect(() => {
    useArtifactComposerSlot.getState().setArtifactSlot({
      active: true,
      stageTone: isDark ? 'dark' : 'light',
    })
    refreshLiquidGlass()
    return () => {
      // Only clear if no expanded runtime has already claimed the slot.
      const current = useArtifactComposerSlot.getState()
      if (!current.draggable && current.contextBar === null) {
        current.clearArtifactSlot()
      }
    }
  }, [isDark, backdropColor])

  const reached = useMemo(
    () => new Set(draft.milestones),
    [draft.milestones],
  )
  const activeMilestoneIndex = useMemo(() => {
    let last = -1
    for (let i = 0; i < MILESTONE_STEPS.length; i += 1) {
      if (reached.has(MILESTONE_STEPS[i]!.id)) last = i
    }
    return last
  }, [reached])

  const title =
    draft.title?.trim() ||
    inferTitleFromPreview(draft.sourcePreview) ||
    'Constructing interactive artifact'
  const stackLabel =
    (draft.stack && STACK_LABELS[draft.stack]) ?? 'Interactive Artifact'
  const phaseText = draft.streaming
    ? 'Provisional · Streaming construction'
    : 'Provisional · Validating & mounting stage'

  const politeAnnouncement = useMemo(() => {
    const activeStep =
      activeMilestoneIndex >= 0
        ? MILESTONE_STEPS[activeMilestoneIndex]?.label
        : undefined
    if (!draft.streaming) return `${title}: validating and mounting interactive stage.`
    return activeStep
      ? `${title}: assembling ${activeStep}.`
      : `Streaming ${title}.`
  }, [title, draft.streaming, activeMilestoneIndex])

  return (
    <section
      aria-label={`${title} — provisional creation stage`}
      data-slot="artifact-provisional-stage"
      data-stage-tone={tone}
      data-streaming={draft.streaming ? 'true' : 'false'}
      data-stack={draft.stack ?? 'unknown'}
      className={cn(
        'pointer-events-auto fixed flex min-h-0 flex-col justify-center overflow-y-auto transition-colors duration-300',
        isDark ? 'text-slate-100' : 'text-slate-900',
      )}
      style={{
        left: stageBox ? `${stageBox.left}px` : 0,
        top: stageBox ? `${stageBox.top}px` : 0,
        width: stageBox && stageBox.width > 0 ? `${stageBox.width}px` : '100%',
        height: stageBox && stageBox.height > 0 ? `${stageBox.height}px` : '100%',
        borderRadius: stageBox?.borderRadius || undefined,
        backgroundColor: backdropColor,
        backgroundImage: isDark
          ? 'radial-gradient(110% 85% at 58% 38%, rgba(56, 189, 248, 0.12) 0%, rgba(15, 23, 42, 0.22) 52%, rgba(2, 6, 23, 0.56) 100%)'
          : 'radial-gradient(110% 85% at 58% 38%, rgba(255, 255, 255, 0.62) 0%, rgba(226, 232, 240, 0.24) 56%, rgba(148, 163, 184, 0.22) 100%)',
        paddingTop: '56px',
        paddingBottom: '132px',
        paddingLeft: 'max(24px, calc(var(--artifact-sidebar-inline-size, 0px) + 28px))',
        paddingRight: '24px',
      }}
    >
      {/* Polite milestone-level live region (debounced by milestone transitions, never per-token). */}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {politeAnnouncement}
      </span>

      <div
        data-slot="artifact-provisional-card"
        className={cn(
          'mx-auto flex w-full max-w-xl flex-col gap-4 rounded-2xl border p-5 shadow-2xl backdrop-blur-md forced-colors:border-[CanvasText]',
          isDark
            ? 'border-white/14 bg-slate-950/62 text-slate-100 shadow-black/50'
            : 'border-slate-900/12 bg-white/76 text-slate-900 shadow-slate-900/10',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            data-slot="artifact-provisional-badge"
            className={cn(
              'inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium',
              isDark
                ? 'border-sky-300/25 bg-sky-400/12 text-sky-200'
                : 'border-sky-700/20 bg-sky-600/10 text-sky-900',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-2 rounded-full motion-safe:animate-pulse',
                isDark ? 'bg-sky-300' : 'bg-sky-600',
              )}
            />
            {phaseText}
          </span>
          <span
            className={cn(
              'rounded-md border px-2 py-0.5 text-[11px] font-medium',
              isDark
                ? 'border-white/12 bg-white/6 text-slate-300'
                : 'border-slate-900/10 bg-slate-900/5 text-slate-600',
            )}
          >
            {stackLabel}
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <h2 className="truncate font-heading text-lg font-semibold tracking-tight">
            {title}
          </h2>
          <p
            className={cn(
              'text-xs',
              isDark ? 'text-slate-300/85' : 'text-slate-600',
            )}
          >
            {draft.streaming
              ? 'Assembling live scene modules and verifying runtime contracts before mounting.'
              : 'Source received — running build, type, and visual checks.'}
          </p>
        </div>

        {/* 4-stage structural milestone progression */}
        <ol
          aria-label="Artifact construction stages"
          className="grid grid-cols-1 gap-2 sm:grid-cols-2"
        >
          {MILESTONE_STEPS.map((step, index) => {
            const done =
              !draft.streaming
                ? reached.has(step.id) || index <= activeMilestoneIndex
                : index < activeMilestoneIndex
            const current =
              draft.streaming &&
              (index === activeMilestoneIndex ||
                (activeMilestoneIndex === -1 && index === 0))
            const activeOrReached = reached.has(step.id) || done || current
            return (
              <li
                key={step.id}
                data-milestone={step.id}
                data-state={done ? 'done' : current ? 'active' : 'pending'}
                className={cn(
                  'flex items-start gap-2.5 rounded-xl border px-3 py-2 text-xs transition-colors duration-200',
                  activeOrReached
                    ? isDark
                      ? 'border-white/16 bg-white/[0.06]'
                      : 'border-slate-900/14 bg-slate-900/[0.04]'
                    : isDark
                      ? 'border-white/7 bg-white/[0.02] opacity-60'
                      : 'border-slate-900/7 bg-slate-900/[0.015] opacity-60',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold',
                    done
                      ? isDark
                        ? 'border-emerald-300/40 bg-emerald-400/20 text-emerald-200'
                        : 'border-emerald-700/30 bg-emerald-600/15 text-emerald-800'
                      : current
                        ? isDark
                          ? 'border-sky-300/50 bg-sky-400/20 text-sky-200'
                          : 'border-sky-700/40 bg-sky-600/15 text-sky-900'
                        : isDark
                          ? 'border-white/15 text-slate-400'
                          : 'border-slate-900/20 text-slate-500',
                  )}
                >
                  {done ? '✓' : index + 1}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-medium">{step.label}</span>
                  <span
                    className={cn(
                      'line-clamp-1 text-[11px]',
                      isDark ? 'text-slate-400' : 'text-slate-500',
                    )}
                  >
                    {step.detail}
                  </span>
                </span>
              </li>
            )
          })}
        </ol>

        {/* Semantic progress bar & streamed byte/line/module telemetry */}
        <div className="flex flex-col gap-2">
          <progress
            aria-label={`${title} construction progress`}
            className="h-1.5 w-full overflow-hidden rounded-full accent-sky-400 motion-reduce:animate-none"
          />
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums',
              isDark ? 'text-slate-300' : 'text-slate-600',
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {draft.modules.map((mod) => (
                <span
                  key={mod.path}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px]',
                    isDark
                      ? 'border-white/12 bg-white/5 text-slate-200'
                      : 'border-slate-900/12 bg-slate-900/5 text-slate-700',
                  )}
                >
                  <Icon.Code aria-hidden className="size-3 opacity-75" />
                  {mod.path}
                </span>
              ))}
              {draft.backgroundColor && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 font-mono text-[11px]',
                    isDark
                      ? 'border-white/12 bg-white/5 text-slate-300'
                      : 'border-slate-900/12 bg-slate-900/5 text-slate-700',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="size-2.5 rounded-full border border-white/30"
                    style={{ backgroundColor: draft.backgroundColor }}
                  />
                  {draft.backgroundColor}
                </span>
              )}
            </div>
            <span>
              {formatKilobytes(draft.bytesStreamed)}
              {draft.linesStreamed > 0 ? ` · ${draft.linesStreamed} lines` : ''}
            </span>
          </div>
        </div>

        {/* Collapsible live source tail disclosure */}
        {draft.sourcePreview && (
          <details
            open={sourceOpen}
            onToggle={(e) => setSourceOpen(e.currentTarget.open)}
            className={cn(
              'overflow-hidden rounded-xl border text-xs',
              isDark
                ? 'border-white/10 bg-black/35'
                : 'border-slate-900/10 bg-slate-950/[0.04]',
            )}
          >
            <summary
              className={cn(
                'flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-2 font-medium outline-none focus-visible:ring-2 focus-visible:ring-sky-400',
                isDark
                  ? 'text-slate-300 hover:text-white'
                  : 'text-slate-700 hover:text-slate-950',
              )}
            >
              <span>Live source stream</span>
              <span
                className={cn(
                  'font-mono text-[11px]',
                  isDark ? 'text-slate-400' : 'text-slate-500',
                )}
              >
                {sourceOpen ? 'Hide' : 'Inspect'}
              </span>
            </summary>
            <pre
              data-slot="artifact-provisional-source"
              className={cn(
                'max-h-44 overflow-auto border-t px-3 py-2.5 font-mono text-[11px] leading-relaxed',
                isDark
                  ? 'border-white/10 text-slate-200'
                  : 'border-slate-900/10 text-slate-800',
              )}
            >
              <code>{draft.sourcePreview}</code>
            </pre>
          </details>
        )}
      </div>
    </section>
  )
}

/**
 * Layer 2 non-blocking live-stage refinement pill: floats quietly inside the
 * stage's top chrome row (`z-30`, above the running `<iframe>` and measured by
 * `--artifact-host-chrome-inline-size`) while a Stage-1 `provisional` scene is
 * being enriched or `patch_app` streams new layers onto the running world.
 */
export function LiveStageRefinementHud({
  draft,
  provisionalStage,
  stageTone,
}: {
  draft?: StreamingArtifactDraft
  provisionalStage: boolean
  stageTone: 'dark' | 'light' | null
}) {
  if (!draft && !provisionalStage) return null
  const isDark =
    stageTone === 'dark' || (stageTone === null && draft?.stageTone === 'dark')
  const latestMilestone = draft?.milestones.at(-1)
  const milestoneText = latestMilestone
    ? MILESTONE_STEPS.find((m) => m.id === latestMilestone)?.label
    : undefined
  const label = draft
    ? draft.streaming
      ? `Refining live stage${milestoneText ? ` · ${milestoneText}` : ''} (${formatKilobytes(draft.bytesStreamed)})`
      : 'Validating & swapping updated stage…'
    : 'Provisional stage · Refining simulation…'

  return (
    <div
      data-slot="artifact-live-refinement-hud"
      data-runtime-exclusion=""
      role="status"
      aria-live="polite"
      className={cn(
        'pointer-events-auto inline-flex h-8 items-center gap-2 rounded-full border px-3 text-xs font-medium shadow-lg backdrop-blur-md forced-colors:border-[CanvasText]',
        isDark
          ? 'border-sky-300/25 bg-slate-950/78 text-sky-100 shadow-black/45'
          : 'border-slate-900/14 bg-white/86 text-slate-800 shadow-slate-900/10',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-2 rounded-full motion-safe:animate-pulse',
          isDark ? 'bg-sky-300' : 'bg-sky-600',
        )}
      />
      <span className="tabular-nums">{label}</span>
    </div>
  )
}
