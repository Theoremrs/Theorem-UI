// SOURCING: Adapted from pingdotgg/t3code@3a40544ee3050019bbe0fb4b2be0c5e6321580fd (MIT License,
// apps/web/src/components/settings/SidebarRowLayoutRow.tsx) for SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 §7.2–7.3,
// implemented over native HTML <dialog> + pointer-captured midpoint drag & keyboard reordering per
// Modern Web Guidance (dialog, drag-and-drop, typography).
import { QueryClientContext } from '@tanstack/react-query'
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import {
  AlignLeft,
  Bot,
  CircleDot,
  CircleGauge,
  Clock,
  Cpu,
  Folder,
  Gauge,
  GitBranch,
  GripVertical,
  Laptop,
  Layers,
  Monitor,
  Plus,
  Shuffle,
  Sparkles,
  SquareDashed,
  SquareTerminal,
  Type,
  X,
} from 'lucide-react'
import { ComposableThreadRowContent } from '@/components/organize/thread-row-bands'
import type { ThreadRowBandData } from '@/components/organize/thread-row-bands'
import { shortCatalogModelLabel } from '@/components/organize/thread-hover-card'
import { Button } from '@/components/ui/button'
import type { ModelList } from '@/lib/theorem/models'
import {
  organizationKey,
  primaryProjectId,
} from '@/lib/theorem/organization'
import type { OrganizationRead } from '@/lib/theorem/organization'
import { useSidebarPrefs } from '@/lib/theorem/sidebar-prefs'
import {
  agentModelRef,
  agentVendor,
  catalogModelForAgent,
  contextPercent,
  programName,
} from '@/lib/theorem/thread-agent'
import {
  SIDEBAR_ROW_ITEMS,
  SIDEBAR_ROW_LINES,
  formatRelativeThreadAge,
  insertSidebarRowSpacer,
  moveSidebarRowToken,
  setSidebarRowSameHeight,
  setSidebarRowTokenForm,
  sidebarRowItem,
  sidebarRowLaneTakes,
} from '@/lib/theorem/thread-row-layout'
import type {
  SidebarRowFieldId,
  SidebarRowItemForm,
  SidebarRowItemId,
  SidebarRowLine,
  SidebarRowToken,
} from '@/lib/theorem/thread-row-layout'
import { cn } from '@/lib/utils'

const LANE_LABELS: Record<SidebarRowLine, string> = {
  start: 'Beside',
  top: 'Top',
  middle: 'Middle',
  bottom: 'Bottom',
  end: 'Trailing',
  hidden: 'Hidden',
}

const FORM_LABELS: Record<SidebarRowItemForm, string> = {
  truncate: 'One line',
  wrap: 'Wrap to two lines',
  wide: 'Icon and name',
  compact: 'Icon only',
  tokens: 'Tokens',
}

const FIELD_ICONS: Record<SidebarRowFieldId, typeof Type> = {
  status: CircleDot,
  model: Cpu,
  effort: Gauge,
  context: CircleGauge,
  machine: Monitor,
  program: SquareTerminal,
  summary: AlignLeft,
  title: Type,
  projectIcon: SquareDashed,
  projectName: Folder,
  environment: Laptop,
  branch: GitBranch,
  outputs: Layers,
  subagents: Bot,
  provider: Sparkles,
  time: Clock,
}

const PREVIEW_VARIANTS: ReadonlyArray<ReadonlyArray<ThreadRowBandData>> = [
  [
    {
      title: 'Semantic UI 1.1 — readable source previews and glass optics',
      projectName: 'Theorem-UI',
      machine: { kind: 'local', name: 'Laptop' },
      outputsLabel: 'PR · 214',
      branchLabel: 'Design',
      subagentsLabel: '+2',
      providerVendor: 'google',
      modelLabel: 'Gemini 2.5 Pro',
      effortLabel: 'high',
      contextPercent: 38,
      pinned: true,
      status: { kind: 'working', label: 'Working 4m' },
      ageLabel: '4m',
    },
    {
      title: 'Unify Spaces and Canvas Experience',
      projectName: 'Theorem',
      machine: { kind: 'local', name: 'Studio Mac' },
      providerVendor: 'anthropic',
      modelLabel: 'Opus 5.6',
      effortLabel: 'max',
      contextPercent: 42,
      isActive: true,
      status: { kind: 'input', label: 'Input' },
      ageLabel: '18m',
    },
    {
      title: 'Reduce Rust Compile Times on Mini',
      projectName: 'Theorem',
      machine: { kind: 'hosted', name: 'theorem-dev' },
      outputsLabel: 'Review · 2',
      branchLabel: 'Coding',
      providerVendor: 'anthropic',
      modelLabel: 'Sonnet 5.6',
      contextPercent: 86,
      unread: true,
      status: { kind: 'done', label: 'Done' },
      ageLabel: '36m',
    },
    {
      title: 'Upgrade the artifact host safe-area contract',
      projectName: 'Platinum',
      machine: { kind: 'local', name: 'Studio Mac' },
      providerVendor: 'openai',
      modelLabel: 'GPT-5',
      effortLabel: 'medium',
      contextPercent: 61,
      status: { kind: 'approval', label: 'Approval' },
      ageLabel: '1h',
    },
    {
      title: 'Quick question about perceptual OKLab palettes',
    },
  ],
  [
    {
      title: 'Xanadu 1.0 — collaborative block provenance & transclusion',
      projectName: 'Theorem',
      machine: { kind: 'local', name: 'Laptop' },
      outputsLabel: 'Outputs · 5',
      branchLabel: 'Architecture',
      subagentsLabel: 'after SDK',
      providerVendor: 'anthropic',
      modelLabel: 'Opus 5.6',
      effortLabel: 'high',
      contextPercent: 57,
      pinned: true,
      isActive: true,
      status: { kind: 'working', label: 'Working 1h 20m' },
      ageLabel: '1h',
    },
    {
      title: 'Calibrate PlayCanvas coastal-reef under matte glass',
      projectName: 'Theorem-UI',
      machine: { kind: 'local', name: 'Laptop' },
      branchLabel: 'Research',
      providerVendor: 'google',
      modelLabel: 'Gemini 2.5 Pro',
      contextPercent: 12,
      unread: true,
      status: { kind: 'done', label: 'Done' },
      ageLabel: '12m',
    },
    {
      title: 'Tract boundaries and civic atlas tile indexing',
      projectName: 'Our Civic Atlas',
      outputsLabel: 'Review',
      providerVendor: 'openai',
      modelLabel: 'GPT-5',
      effortLabel: 'low',
      contextPercent: 24,
      status: { kind: 'input', label: 'Input' },
      ageLabel: '3h',
    },
    {
      title: 'Scratch notes on category theory',
    },
  ],
]

type DropSpot = { line: SidebarRowLine; index: number }

function findDropSpot(
  lanesRoot: HTMLElement,
  draggedKey: string,
  tokenId: SidebarRowItemId,
  clientX: number,
  clientY: number,
): DropSpot | null {
  const laneEls = Array.from(
    lanesRoot.querySelectorAll<HTMLElement>('[data-layout-line]'),
  )
  const laneEl = laneEls.find((el) => {
    const r = el.getBoundingClientRect()
    return clientY >= r.top - 6 && clientY <= r.bottom + 6
  })
  if (!laneEl) return null
  const line = laneEl.dataset.layoutLine as SidebarRowLine
  if (!sidebarRowLaneTakes(line, tokenId)) return null

  const chips = Array.from(
    laneEl.querySelectorAll<HTMLElement>('[data-layout-key]'),
  ).filter((chip) => chip.dataset.layoutKey !== draggedKey)

  let index = 0
  for (const chip of chips) {
    const r = chip.getBoundingClientRect()
    if (
      r.bottom < clientY ||
      (r.top <= clientY && r.left + r.width / 2 < clientX)
    ) {
      index += 1
    }
  }
  return { line, index }
}

const SKETCH_ROWS = [
  { key: 'full', lines: [true, true, true] },
  { key: 'title-only', lines: [false, true, false] },
  { key: 'no-last-line', lines: [true, true, false] },
] as const
const SKETCH_WIDTHS = ['w-3/5', 'w-full', 'w-4/5'] as const

function HeightSketch({ same }: { readonly same: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="bg-hover ring-separator flex w-20 shrink-0 flex-col gap-1 rounded-md p-1.5 ring-1 ring-inset"
    >
      {SKETCH_ROWS.map(({ key, lines }) => (
        <span
          key={key}
          className="bg-raised ring-separator/70 flex flex-col gap-1 rounded-sm px-2 py-1 ring-1"
        >
          {lines.map((present, idx) =>
            present || same ? (
              <span
                key={idx}
                className={cn(
                  'h-1 rounded-full',
                  SKETCH_WIDTHS[idx],
                  present
                    ? idx === 1
                      ? 'bg-ink/75'
                      : 'bg-ink-muted/45'
                    : 'bg-transparent',
                )}
              />
            ) : null,
          )}
        </span>
      ))}
    </span>
  )
}

export function SidebarRowLayoutDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}) {
  const titleId = useId()
  const descId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lanesRef = useRef<HTMLDivElement>(null)
  const pressedOutsideRef = useRef(false)

  const layout = useSidebarPrefs((s) => s.rowLayout)
  const density = useSidebarPrefs((s) => s.density)
  const titleWeight = useSidebarPrefs((s) => s.titleWeight)
  const letterSpacing = useSidebarPrefs((s) => s.letterSpacing)
  const contextThresholds = useSidebarPrefs((s) => s.contextThresholds)
  const machineLabels = useSidebarPrefs((s) => s.machineLabels)
  const setRowLayout = useSidebarPrefs((s) => s.setRowLayout)
  const resetRowLayout = useSidebarPrefs((s) => s.resetRowLayout)
  const setContextThresholds = useSidebarPrefs((s) => s.setContextThresholds)
  const setMachineLabels = useSidebarPrefs((s) => s.setMachineLabels)
  const queryClient = useContext(QueryClientContext)

  const [sampleIdx, setSampleIdx] = useState(0)
  const [selectedPreviewIdx, setSelectedPreviewIdx] = useState(1)
  const [announcement, setAnnouncement] = useState('')
  const [dragState, setDragState] = useState<{
    key: string
    id: SidebarRowItemId
    pointerId: number
    spot: DropSpot | null
  } | null>(null)

  // Prefer the person's actual live threads when available in the query cache;
  // Randomize cycles through live threads and built-in fallback variants.
  const liveSamples = useMemo<ReadonlyArray<ThreadRowBandData> | null>(() => {
    const org = queryClient?.getQueryData<OrganizationRead>(organizationKey)
    if (!org || org.threads.length === 0) return null
    const catalog = queryClient?.getQueryData<ModelList>([
      'theorem',
      'models',
    ])?.models
    const projects = new Map(
      org.projects
        .filter((p) => !p.isInbox)
        .map((p) => [p.projectId, p.title]),
    )
    const now =
      queryClient?.getQueryState(organizationKey)?.dataUpdatedAt ||
      org.threads.reduce(
        (max, t) =>
          Math.max(max, t.lastMessageAtMs ?? t.updatedAtMs ?? t.createdAtMs),
        0,
      )
    return org.threads.slice(0, 5).map((thread): ThreadRowBandData => {
      const { agent } = thread
      const catalogEntry = catalogModelForAgent(agent, catalog)
      const modelRef = agentModelRef(agent, catalogEntry)
      const resolvedWindow =
        agent?.context?.window ?? catalogEntry?.contextLength
      const [reason] = thread.attention.reasons
      const status =
        reason?.kind === 'failed'
          ? { kind: 'failed' as const, label: 'Failed' }
          : reason?.kind === 'approval'
            ? { kind: 'approval' as const, label: 'Approval' }
            : reason?.kind === 'review' || reason?.kind === 'pending_turn'
              ? {
                  kind: 'input' as const,
                  label: reason.kind === 'review' ? 'Input' : 'Waiting',
                }
              : thread.attention.running
                ? { kind: 'working' as const, label: 'Working' }
                : null
      return {
        title: thread.title || 'New chat',
        projectName: projects.get(primaryProjectId(thread)),
        providerVendor: agentVendor(agent, catalogEntry),
        modelLabel:
          modelRef && shortCatalogModelLabel(modelRef, catalogEntry?.name),
        effortLabel: agent?.effort,
        contextPercent: contextPercent(agent, resolvedWindow),
        contextTokens: agent?.context?.tokens,
        contextWindow: resolvedWindow,
        programLabel: agent?.runtime ? programName(agent.runtime) : undefined,
        machine: agent?.machine,
        summary: thread.summary?.text,
        status,
        ageLabel: formatRelativeThreadAge(
          thread.lastMessageAtMs ?? thread.updatedAtMs ?? thread.createdAtMs,
          now,
        ),
      }
    })
  }, [queryClient])

  const allPreviewVariants = useMemo(
    () =>
      liveSamples ? [liveSamples, ...PREVIEW_VARIANTS] : PREVIEW_VARIANTS,
    [liveSamples],
  )

  const samples = useMemo(
    () => allPreviewVariants[sampleIdx % allPreviewVariants.length]!,
    [allPreviewVariants, sampleIdx],
  )

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          try {
            dialog.showModal()
          } catch {
            dialog.setAttribute('open', '')
          }
        } else {
          dialog.setAttribute('open', '')
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [open])

  const fixedHeight = layout.keepLines.length > 0
  const setFixedHeight = (same: boolean) => {
    setRowLayout((current) => setSidebarRowSameHeight(current, same))
    setAnnouncement(
      same ? 'Row height set to Same height.' : 'Row height set to Fit each thread.',
    )
  }

  const focusChipHandle = (key: string) => {
    requestAnimationFrame(() => {
      lanesRef.current
        ?.querySelector<HTMLButtonElement>(
          `[data-layout-key="${key}"] button[data-slot="chip-handle"]`,
        )
        ?.focus({ preventScroll: true })
    })
  }

  const handleChipKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    line: SidebarRowLine,
    index: number,
    token: SidebarRowToken,
  ) => {
    const lineIdx = SIDEBAR_ROW_LINES.indexOf(line)
    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault()
      setRowLayout((cur) => moveSidebarRowToken(cur, token.key, line, index - 1))
      setAnnouncement(
        `Moved ${tokenLabel(token)} left in ${LANE_LABELS[line]}.`,
      )
      focusChipHandle(token.key)
    } else if (event.key === 'ArrowRight' && index < layout[line].length - 1) {
      event.preventDefault()
      setRowLayout((cur) => moveSidebarRowToken(cur, token.key, line, index + 1))
      setAnnouncement(
        `Moved ${tokenLabel(token)} right in ${LANE_LABELS[line]}.`,
      )
      focusChipHandle(token.key)
    } else if (event.key === 'ArrowUp' && lineIdx > 0) {
      const targetLine = SIDEBAR_ROW_LINES[lineIdx - 1]!
      if (
        !sidebarRowLaneTakes(targetLine, token.id) ||
        (targetLine === 'start' && token.id === 'spacer')
      )
        return
      event.preventDefault()
      setRowLayout((cur) =>
        moveSidebarRowToken(cur, token.key, targetLine, cur[targetLine].length),
      )
      setAnnouncement(
        `Moved ${tokenLabel(token)} to ${LANE_LABELS[targetLine]} row.`,
      )
      focusChipHandle(token.key)
    } else if (
      event.key === 'ArrowDown' &&
      lineIdx < SIDEBAR_ROW_LINES.length - 1
    ) {
      let targetLine = SIDEBAR_ROW_LINES[lineIdx + 1]!
      if (targetLine === 'end' && token.id === 'spacer') {
        targetLine = 'hidden'
      }
      if (!sidebarRowLaneTakes(targetLine, token.id)) return
      event.preventDefault()
      setRowLayout((cur) =>
        moveSidebarRowToken(cur, token.key, targetLine, cur[targetLine].length),
      )
      setAnnouncement(
        targetLine === 'hidden' && token.id === 'spacer'
          ? 'Removed spacer.'
          : `Moved ${tokenLabel(token)} to ${LANE_LABELS[targetLine]} row.`,
      )
      if (!(targetLine === 'hidden' && token.id === 'spacer')) {
        focusChipHandle(token.key)
      }
    } else if (
      (event.key === 'Backspace' || event.key === 'Delete') &&
      token.id === 'spacer'
    ) {
      event.preventDefault()
      setRowLayout((cur) => moveSidebarRowToken(cur, token.key, 'hidden', 0))
      setAnnouncement('Removed spacer.')
    }
  }

  const startChipPointerDrag = (
    event: ReactPointerEvent<HTMLButtonElement>,
    token: SidebarRowToken,
  ) => {
    if (!event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragState({
      key: token.key,
      id: token.id,
      pointerId: event.pointerId,
      spot: null,
    })
  }

  const moveChipPointerDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return
    const root = lanesRef.current
    if (!root) return
    const spot = findDropSpot(
      root,
      dragState.key,
      dragState.id,
      event.clientX,
      event.clientY,
    )
    setDragState((prev) => (prev ? { ...prev, spot } : null))
  }

  const endChipPointerDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return
    const finalSpot = dragState.spot
    const movedKey = dragState.key
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDragState(null)
    if (finalSpot) {
      setRowLayout((cur) =>
        moveSidebarRowToken(cur, movedKey, finalSpot.line, finalSpot.index),
      )
      focusChipHandle(movedKey)
    }
  }

  if (!open) return null

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      onClose={() => onOpenChange(false)}
      onPointerDown={(event) => {
        const dialog = dialogRef.current
        if (!dialog) return
        const r = dialog.getBoundingClientRect()
        pressedOutsideRef.current =
          event.clientX < r.left ||
          event.clientX > r.right ||
          event.clientY < r.top ||
          event.clientY > r.bottom
      }}
      onPointerUp={(event) => {
        const dialog = dialogRef.current
        if (!dialog || !pressedOutsideRef.current) return
        const r = dialog.getBoundingClientRect()
        const releasedOutside =
          event.clientX < r.left ||
          event.clientX > r.right ||
          event.clientY < r.top ||
          event.clientY > r.bottom
        pressedOutsideRef.current = false
        if (releasedOutside) onOpenChange(false)
      }}
      data-slot="sidebar-row-layout-dialog"
      className="bg-popover text-ink border-separator m-auto max-h-[min(90dvh,52rem)] w-[min(94vw,42rem)] overflow-y-auto overscroll-contain rounded-2xl border p-0 shadow-2xl backdrop:bg-black/45 backdrop:overscroll-contain"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <div className="flex flex-col gap-5 p-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 id={titleId} className="text-lg leading-6 font-semibold">
              Sidebar thread rows
            </h1>
            <p id={descId} className="text-ink-muted text-sm">
              Choose what each thread row shows, and where.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={() => onOpenChange(false)}
            className="text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-focus -mt-1 -me-1 flex size-8 items-center justify-center rounded-lg outline-none focus-visible:outline-2"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        {/* Live Interactive Preview */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-muted text-xs font-medium">Preview</span>
            <button
              type="button"
              onClick={() => setSampleIdx((n) => n + 1)}
              className="text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-focus inline-flex min-h-7 items-center gap-1.5 rounded-md px-2 py-1 text-xs outline-none focus-visible:outline-2"
            >
              <Shuffle aria-hidden="true" className="size-3.5" />
              Randomize
            </button>
          </div>
          <div className="bg-hover/45 border-separator/80 flex justify-center rounded-xl border p-4">
            <ul
              aria-label="Sample thread rows"
              className="bg-sheet ring-separator/80 flex w-full max-w-[21.5rem] flex-col gap-1 rounded-xl p-2 shadow-sm ring-1"
            >
              {samples.map((sample, idx) => {
                const active = idx === selectedPreviewIdx
                return (
                  <li key={sample.title}>
                    <button
                      type="button"
                      onClick={() => setSelectedPreviewIdx(idx)}
                      className={cn(
                        'flex w-full rounded-md px-2.5 py-2 text-start outline-none transition-colors focus-visible:outline-2 focus-visible:outline-focus',
                        active
                          ? 'bg-selected/85 ring-separator/60 ring-1 ring-inset'
                          : 'hover:bg-hover',
                      )}
                    >
                      <ComposableThreadRowContent
                        variant="card"
                        layout={layout}
                        density={density}
                        titleWeight={titleWeight}
                        letterSpacing={letterSpacing}
                        contextThresholds={contextThresholds}
                        machineLabels={machineLabels}
                        data={{ ...sample, isActive: active }}
                      />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        </section>

        {/* Composable Lanes: Top / Middle / Bottom / Hidden */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-muted text-xs font-medium">
              Layout · drag items or use arrow keys to move them
            </span>
            <button
              type="button"
              data-slot="add-row-spacer"
              onClick={() => {
                setRowLayout((cur) => insertSidebarRowSpacer(cur))
                setAnnouncement('Added spacer to Top row.')
              }}
              className="text-ink hover:bg-hover focus-visible:outline-focus inline-flex min-h-7 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium outline-none focus-visible:outline-2"
            >
              <Plus aria-hidden="true" className="size-3.5" />
              Spacer
            </button>
          </div>

          <div ref={lanesRef} className="flex flex-col gap-2">
            {SIDEBAR_ROW_LINES.map((line) => (
              <LayoutLane
                key={line}
                line={line}
                tokens={layout[line]}
                dropIndex={
                  dragState?.spot?.line === line ? dragState.spot.index : null
                }
                draggingKey={dragState?.key ?? null}
                onKeyDown={handleChipKeyDown}
                onPointerDown={startChipPointerDrag}
                onPointerMove={moveChipPointerDrag}
                onPointerUp={endChipPointerDrag}
                onFormChange={(key, form) =>
                  setRowLayout((cur) => setSidebarRowTokenForm(cur, key, form))
                }
                onRemoveSpacer={(key) => {
                  setRowLayout((cur) =>
                    moveSidebarRowToken(cur, key, 'hidden', 0),
                  )
                  setAnnouncement('Removed spacer.')
                }}
              />
            ))}
          </div>

          <p className="text-ink-muted text-xs leading-relaxed">
            Marks can stand beside the lines; trailing items sit at the right
            edge. A thread that waits on you says so in place of its last reply.
            With both the status and the last reply hidden, the status stays at
            the end of the top line.
          </p>
        </section>

        {/* Context color thresholds & fallback machine labels */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="border-separator/80 flex flex-col gap-2 rounded-xl border p-3">
            <span className="text-ink-muted text-xs font-medium">
              Context color thresholds
            </span>
            <div className="flex items-center gap-3 text-xs">
              <label className="flex items-center gap-1.5">
                <span className="text-ochre-ink font-medium">Warm</span>
                <input
                  type="number"
                  min={1}
                  max={98}
                  aria-label="Context warm threshold percent"
                  value={contextThresholds.warn}
                  onChange={(e) =>
                    setContextThresholds({ warn: Number(e.target.value) })
                  }
                  className="border-separator bg-raised text-ink focus-visible:outline-focus w-14 rounded-md border px-1.5 py-0.5 tabular-nums outline-none focus-visible:outline-2"
                />
                <span className="text-ink-muted">%</span>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-error-ink font-medium">Critical</span>
                <input
                  type="number"
                  min={2}
                  max={100}
                  aria-label="Context critical threshold percent"
                  value={contextThresholds.critical}
                  onChange={(e) =>
                    setContextThresholds({ critical: Number(e.target.value) })
                  }
                  className="border-separator bg-raised text-ink focus-visible:outline-focus w-14 rounded-md border px-1.5 py-0.5 tabular-nums outline-none focus-visible:outline-2"
                />
                <span className="text-ink-muted">%</span>
              </label>
            </div>
          </div>

          <div className="border-separator/80 flex flex-col gap-2 rounded-xl border p-3">
            <span className="text-ink-muted text-xs font-medium">
              Unnamed machine labels
            </span>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">Local</span>
                <input
                  type="text"
                  aria-label="Unnamed local machine label"
                  placeholder="This computer"
                  value={machineLabels.local ?? ''}
                  onChange={(e) =>
                    setMachineLabels({
                      ...machineLabels,
                      local: e.target.value,
                    })
                  }
                  className="border-separator bg-raised text-ink focus-visible:outline-focus rounded-md border px-2 py-0.5 outline-none focus-visible:outline-2"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">Hosted</span>
                <input
                  type="text"
                  aria-label="Unnamed hosted machine label"
                  placeholder="Theorem cloud"
                  value={machineLabels.hosted ?? ''}
                  onChange={(e) =>
                    setMachineLabels({
                      ...machineLabels,
                      hosted: e.target.value,
                    })
                  }
                  className="border-separator bg-raised text-ink focus-visible:outline-focus rounded-md border px-2 py-0.5 outline-none focus-visible:outline-2"
                />
              </label>
            </div>
          </div>
        </section>

        {/* Row Height Policy: Fit each thread vs Same height */}
        <section className="flex flex-col gap-2">
          <span
            id={`${titleId}-row-height`}
            className="text-ink-muted text-xs font-medium"
          >
            Row height
          </span>
          <div
            role="radiogroup"
            aria-labelledby={`${titleId}-row-height`}
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            {(['fit', 'same'] as const).map((choice) => {
              const checked = (choice === 'same') === fixedHeight
              return (
                <label
                  key={choice}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm transition-colors',
                    checked
                      ? 'border-focus/70 bg-selected/45 font-medium'
                      : 'border-separator hover:bg-hover/40',
                  )}
                >
                  <HeightSketch same={choice === 'same'} />
                  <input
                    type="radio"
                    name="sidebar-row-height"
                    value={choice}
                    checked={checked}
                    onChange={() => setFixedHeight(choice === 'same')}
                    className="accent-redwood size-4 shrink-0"
                  />
                  <span>
                    {choice === 'same' ? 'Same height' : 'Fit each thread'}
                  </span>
                </label>
              )
            })}
          </div>
        </section>

        {/* Footer */}
        <div className="border-separator/70 flex items-center justify-end gap-2 border-t pt-4">
          <Button
            type="button"
            variant="ghost"
            data-slot="reset-row-layout"
            onClick={() => {
              resetRowLayout()
              setAnnouncement('Reset thread row layout to defaults.')
            }}
          >
            Reset
          </Button>
          <Button
            type="button"
            autoFocus
            onClick={() => onOpenChange(false)}
          >
            Done
          </Button>
        </div>
      </div>
    </dialog>
  )
}

function tokenLabel(token: SidebarRowToken): string {
  return token.id === 'spacer'
    ? 'spacer'
    : SIDEBAR_ROW_ITEMS[token.id].label
}

function LayoutLane({
  line,
  tokens,
  dropIndex,
  draggingKey,
  onKeyDown,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onFormChange,
  onRemoveSpacer,
}: {
  readonly line: SidebarRowLine
  readonly tokens: readonly SidebarRowToken[]
  readonly dropIndex: number | null
  readonly draggingKey: string | null
  readonly onKeyDown: (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    line: SidebarRowLine,
    index: number,
    token: SidebarRowToken,
  ) => void
  readonly onPointerDown: (
    event: ReactPointerEvent<HTMLButtonElement>,
    token: SidebarRowToken,
  ) => void
  readonly onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
  readonly onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
  readonly onFormChange: (key: string, form: SidebarRowItemForm) => void
  readonly onRemoveSpacer: (key: string) => void
}) {
  const isHiddenLane = line === 'hidden'
  return (
    <div className="grid grid-cols-[3.75rem_minmax(0,1fr)] items-center gap-2">
      <span className="text-ink-muted text-xs">{LANE_LABELS[line]}</span>
      <div
        data-layout-line={line}
        className={cn(
          'flex min-h-10 flex-wrap items-center gap-1.5 rounded-xl px-2 py-1.5',
          isHiddenLane
            ? 'border-separator border border-dashed bg-transparent'
            : 'bg-hover/35 ring-separator/60 ring-1 ring-inset',
        )}
      >
        {tokens.length === 0 && dropIndex === null ? (
          <span className="text-ink-faint px-1 text-xs">
            {isHiddenLane ? 'Drop items here to hide them' : 'Empty'}
          </span>
        ) : null}
        {tokens.map((token, idx) => (
          <div key={token.key} className="contents">
            {dropIndex === idx ? (
              <span
                aria-hidden="true"
                className="bg-focus -mx-0.5 h-5 w-0.5 shrink-0 rounded-full"
              />
            ) : null}
            <TokenChip
              token={token}
              line={line}
              index={idx}
              isDragging={draggingKey === token.key}
              onKeyDown={onKeyDown}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onFormChange={onFormChange}
              onRemoveSpacer={onRemoveSpacer}
            />
          </div>
        ))}
        {dropIndex !== null && dropIndex >= tokens.length ? (
          <span
            aria-hidden="true"
            className="bg-focus -mx-0.5 h-5 w-0.5 shrink-0 rounded-full"
          />
        ) : null}
      </div>
    </div>
  )
}

function TokenChip({
  token,
  line,
  index,
  isDragging,
  onKeyDown,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onFormChange,
  onRemoveSpacer,
}: {
  readonly token: SidebarRowToken
  readonly line: SidebarRowLine
  readonly index: number
  readonly isDragging: boolean
  readonly onKeyDown: (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    line: SidebarRowLine,
    index: number,
    token: SidebarRowToken,
  ) => void
  readonly onPointerDown: (
    event: ReactPointerEvent<HTMLButtonElement>,
    token: SidebarRowToken,
  ) => void
  readonly onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
  readonly onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
  readonly onFormChange: (key: string, form: SidebarRowItemForm) => void
  readonly onRemoveSpacer: (key: string) => void
}) {
  if (token.id === 'spacer') {
    return (
      <div
        data-layout-key={token.key}
        className={cn(
          'border-separator text-ink-muted flex min-h-7 min-w-12 flex-1 basis-12 items-center justify-between gap-0.5 rounded-lg border border-dashed px-1.5 py-0.5 text-xs',
          isDragging && 'opacity-50',
        )}
      >
        <button
          type="button"
          data-slot="chip-handle"
          aria-label={`Move spacer in ${LANE_LABELS[line]} row`}
          onKeyDown={(e) => onKeyDown(e, line, index, token)}
          onPointerDown={(e) => onPointerDown(e, token)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="focus-visible:outline-focus flex flex-1 cursor-grab touch-none items-center justify-center py-0.5 outline-none select-none focus-visible:outline-2 active:cursor-grabbing"
        >
          space
        </button>
        <button
          type="button"
          aria-label="Remove spacer"
          onClick={() => onRemoveSpacer(token.key)}
          className="text-ink-faint hover:text-ink focus-visible:outline-focus flex size-5 items-center justify-center rounded outline-none focus-visible:outline-2"
        >
          <X aria-hidden="true" className="size-3" />
        </button>
      </div>
    )
  }

  const spec = sidebarRowItem(token.id)
  const Mark = FIELD_ICONS[token.id]
  return (
    <div
      data-layout-key={token.key}
      className={cn(
        'bg-raised ring-separator text-ink inline-flex min-h-7 max-w-full shrink-0 items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs shadow-2xs ring-1',
        isDragging && 'scale-[1.02] opacity-70 shadow-md',
      )}
    >
      <button
        type="button"
        data-slot="chip-handle"
        aria-label={`Move ${spec.label} (currently in ${LANE_LABELS[line]} row)`}
        onKeyDown={(e) => onKeyDown(e, line, index, token)}
        onPointerDown={(e) => onPointerDown(e, token)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="focus-visible:outline-focus inline-flex min-w-0 cursor-grab touch-none items-center gap-1.5 rounded py-0.5 outline-none select-none focus-visible:outline-2 active:cursor-grabbing"
      >
        <GripVertical
          aria-hidden="true"
          className="text-ink-faint size-3 shrink-0"
        />
        <Mark
          aria-hidden="true"
          className="text-ink-muted size-3.5 shrink-0"
        />
        <span className="truncate font-medium">{spec.label}</span>
      </button>
      {spec.forms && line !== 'start' ? (
        <select
          aria-label={`${spec.label} display style`}
          value={token.form ?? spec.defaultForm ?? undefined}
          onChange={(e) =>
            onFormChange(token.key, e.target.value as SidebarRowItemForm)
          }
          className="text-ink-muted hover:text-ink focus-visible:outline-focus cursor-pointer rounded bg-transparent py-0.5 ps-1 pe-0.5 text-xs outline-none focus-visible:outline-2"
        >
          {spec.forms.map((form) => (
            <option key={form} value={form}>
              {spec.formLabels?.[form] ?? FORM_LABELS[form]}
            </option>
          ))}
        </select>
      ) : null}
    </div>
  )
}
