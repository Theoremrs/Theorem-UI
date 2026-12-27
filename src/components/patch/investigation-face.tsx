// SOURCING: coss Badge, ui Button, lucide-react icons, and pure spatial-discovery math.
// Interactive PatchNode face + BlockInspector detail panel for the Spec §4 & §10
// hidden-pin spatial investigation ("What would settle it?"). Runs 100% offline with
// Atlas disabled and supports both live server tool outputs and local evaluation.
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  EyeOff,
  HelpCircle,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react'
import { useId } from 'react'
import { Badge } from '@/components/coss/badge'
import { Button } from '@/components/ui/button'
import { uiWith } from '@/lib/patch/place'
import {
  DEFAULT_HIDDEN_PIN_CONFIG,
  HIDDEN_PIN_PRESETS_MM,
  evaluatePinReading,
  evaluateViewGeometry,
  normalizeReadingOrigin,
  readInvestigationState,
} from '@/lib/patch/spatial-discovery'
import type {
  PinDecision,
  PinReadingEvaluation,
  ReadingOrigin,
} from '@/lib/patch/spatial-discovery'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { Item, Node, OperatorSpec } from '@/lib/patch/types'
import type { ZoomTier } from '@/lib/patch/zoom'
import { cn } from '@/lib/utils'
import { useCanvasActions } from './canvas-actions'

const DECISION_BADGE: Record<
  PinDecision,
  { label: string; variant: 'success' | 'warning' | 'error' | 'secondary' }
> = {
  A: { label: 'Supports A', variant: 'success' },
  B: { label: 'Supports B', variant: 'warning' },
  both: { label: 'Ambiguous (both)', variant: 'secondary' },
  neither: { label: 'Reopen assumptions', variant: 'error' },
  visual_only: { label: 'Visual only · ineligible', variant: 'warning' },
  dependent: { label: 'Dependent · no new evidence', variant: 'warning' },
  occluded: { label: 'Occluded · open', variant: 'warning' },
  invalid: { label: 'Invalid reading', variant: 'warning' },
}

const ORIGIN_OPTIONS: ReadonlyArray<{ value: ReadingOrigin; label: string }> = [
  { value: 'independent', label: 'Independent photo (capture)' },
  { value: 'generated', label: 'Generated view (visual only)' },
  { value: 'duplicate', label: 'Same source again (duplicate crop)' },
]

function shortRecommendation(
  evaluation: PinReadingEvaluation,
  serverSummary?: string,
): string {
  if (serverSummary) return serverSummary
  if (!evaluation.visible) return 'Pin blocked; use a side drawing or keep open.'
  if (evaluation.geometry.separationGapPx > 0) {
    return 'Parallel view with registration marks; test an independent photo.'
  }
  return `Overlap ${Math.abs(evaluation.geometry.separationGapPx).toFixed(2)} px · move 120 mm right (+5.73 px gap).`
}

function shortVerdictNote(evaluation: PinReadingEvaluation): string {
  switch (evaluation.decision) {
    case 'A':
      return 'Only A (20 mm) matches within ±3 px (+25 mm clearance).'
    case 'B':
      return 'Only B (60 mm) matches within ±3 px (−15 mm protrusion).'
    case 'both':
      return 'Reading falls inside both ±3 px bands; clearance stays open.'
    case 'neither':
      return 'Outside both bands; verify datum and reopen assumptions.'
    case 'visual_only':
      return 'Generated view cannot corroborate physical depth; both stay open.'
    case 'dependent':
      return 'Duplicate crop shares lineage; seek an independent view.'
    case 'occluded':
      return 'Pin occluded; prefer dimensioned drawing or keep open.'
    case 'invalid':
      return 'Enter pixel x between 0 and 1279.99.'
  }
}

/** Magnified ±3 px acceptance-band strip using semantic CSS variables (zero raw hex). */
function AcceptanceBandStrip({
  evaluation,
  compact = false,
}: {
  evaluation: PinReadingEvaluation
  compact?: boolean
}) {
  const { geometry, pixelX, visible } = evaluation
  const { uA, uB, midpointPx } = geometry
  const allowance = DEFAULT_HIDDEN_PIN_CONFIG.allowancePx
  const toX = (v: number) => 205 + (v - midpointPx) * 14
  const valid =
    Number.isFinite(pixelX) &&
    pixelX >= 0 &&
    pixelX < DEFAULT_HIDDEN_PIN_CONFIG.imageWidthPx
  const readingX = toX(pixelX)
  const ticks = [-10, -5, 0, 5, 10]
  const h = compact ? 84 : 104
  const yA = compact ? 20 : 25
  const yB = compact ? 48 : 59
  const tickBottom = compact ? 62 : 74
  const tickLabelY = compact ? 78 : 94

  return (
    <svg
      viewBox={`0 0 410 ${h}`}
      role="img"
      aria-label={`Predicted acceptance intervals: A at ${uA.toFixed(2)} px, B at ${uB.toFixed(2)} px, plus or minus ${allowance} px`}
      className="block w-full rounded-md border border-separator bg-sheet text-ink-muted"
    >
      <title>
        Predicted horizontal pin centre acceptance intervals in pixels
      </title>
      {ticks.map((offset) => {
        const val = midpointPx + offset
        const x = toX(val)
        return (
          <g key={offset}>
            <line
              x1={x}
              y1={8}
              x2={x}
              y2={tickBottom}
              stroke="currentColor"
              strokeOpacity={0.3}
              strokeDasharray="2 3"
            />
            <text
              x={x}
              y={tickLabelY}
              textAnchor="middle"
              fill="currentColor"
              className="text-xs tabular-nums"
            >
              {val.toFixed(1)}
            </text>
          </g>
        )
      })}

      {/* Hypothesis A band */}
      <g className="text-primary">
        <text x={8} y={yA + 4} fill="currentColor" className="text-xs font-semibold">
          A
        </text>
        <rect
          x={toX(uA - allowance)}
          y={yA - 8}
          width={allowance * 2 * 14}
          height={16}
          rx={4}
          fill="currentColor"
          fillOpacity={0.2}
          stroke="currentColor"
          strokeWidth={1.5}
        />
        <circle cx={toX(uA)} cy={yA} r={3.5} fill="currentColor" />
      </g>

      {/* Hypothesis B band */}
      <g className="text-warning-foreground">
        <text x={8} y={yB + 4} fill="currentColor" className="text-xs font-semibold">
          B
        </text>
        <rect
          x={toX(uB - allowance)}
          y={yB - 8}
          width={allowance * 2 * 14}
          height={16}
          rx={4}
          fill="currentColor"
          fillOpacity={0.2}
          stroke="currentColor"
          strokeWidth={1.5}
        />
        <circle cx={toX(uB)} cy={yB} r={3.5} fill="currentColor" />
      </g>

      {/* Measured pixel marker */}
      {valid && visible && (
        <g className="text-ink">
          {readingX >= 28 && readingX <= 390 ? (
            <>
              <line
                x1={readingX}
                y1={4}
                x2={readingX}
                y2={tickBottom + 2}
                stroke="currentColor"
                strokeWidth={1.8}
              />
              <polygon
                points={`${readingX - 4},3 ${readingX + 4},3 ${readingX},9`}
                fill="currentColor"
              />
            </>
          ) : (
            <text
              x={readingX < 28 ? 30 : 382}
              y={compact ? 38 : 45}
              fill="currentColor"
              className="text-xs font-semibold"
            >
              {readingX < 28 ? '←' : '→'}
            </text>
          )}
        </g>
      )}
    </svg>
  )
}

export function InvestigationPanel({
  baselineMm,
  pixelX,
  origin,
  visible,
  serverBacked,
  serverSummary,
  compact = false,
  onChange,
}: {
  baselineMm: number
  pixelX: number
  origin: ReadingOrigin
  visible: boolean
  serverBacked?: boolean
  serverSummary?: string
  compact?: boolean
  onChange: (patch: {
    baseline_mm?: number
    reading_px?: number
    origin?: ReadingOrigin
    visible?: boolean
  }) => void
}) {
  const sliderId = useId()
  const originId = useId()
  const pixelId = useId()

  const evaluation = evaluatePinReading({
    baselineMm,
    pixelX,
    origin,
    visible,
  })
  const { geometry } = evaluation
  const badge = DECISION_BADGE[evaluation.decision]

  const setBaseline = (nextBaseline: number) => {
    const clamped = Math.max(0, Math.min(120, nextBaseline))
    const nextGeom = evaluateViewGeometry(clamped, visible)
    onChange({
      baseline_mm: clamped,
      reading_px: Number(nextGeom.midpointPx.toFixed(2)),
    })
  }

  return (
    <div
      data-slot="investigation-panel"
      className={cn(
        'nodrag nowheel flex flex-col text-xs text-ink',
        compact ? 'w-full min-w-0 gap-1.5' : 'w-full min-w-0 gap-2.5',
      )}
    >
      {/* Header status & offline guarantee */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink">
          <Camera aria-hidden="true" className="size-3.5 text-ink-muted" />
          What would settle it?
        </span>
        <Badge size="sm" variant="secondary" className="text-xs">
          {serverBacked ? 'Live · synced' : 'Offline · Atlas optional'}
        </Badge>
      </div>

      {/* Camera baseline slider + presets */}
      <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={sliderId} className="text-xs font-medium text-ink">
            Camera lateral baseline
          </label>
          <output
            htmlFor={sliderId}
            data-slot="baseline-readout"
            className="font-mono text-xs font-medium text-ink tabular-nums"
          >
            {baselineMm} mm
          </output>
        </div>

        <input
          id={sliderId}
          type="range"
          min={0}
          max={120}
          step={1}
          value={baselineMm}
          aria-valuetext={`${baselineMm} millimetres lateral move`}
          onChange={(event) => setBaseline(Number(event.currentTarget.value))}
          className="min-h-9 w-full cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        />

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Camera baseline presets">
            {HIDDEN_PIN_PRESETS_MM.map((preset) => {
              const pressed = Math.round(baselineMm) === preset
              return (
                <Button
                  key={preset}
                  type="button"
                  size="xs"
                  variant={pressed ? 'default' : 'outline'}
                  aria-pressed={pressed}
                  className="min-h-9 px-2.5 text-xs tabular-nums"
                  onClick={() => setBaseline(preset)}
                >
                  {preset === 0 ? 'Front (0 mm)' : `${preset} mm`}
                </Button>
              )
            })}
          </div>

          <Button
            type="button"
            size="xs"
            variant={!visible ? 'default' : 'outline'}
            aria-pressed={!visible}
            className="min-h-9 gap-1.5 px-2.5 text-xs"
            onClick={() => onChange({ visible: !visible })}
          >
            <EyeOff aria-hidden="true" className="size-3" />
            Pin obscured
          </Button>
        </div>

        <div
          aria-live="polite"
          title={geometry.recommendation}
          className="rounded-sm border-l-2 border-focus bg-raised px-2.5 py-1.5"
        >
          <p className="text-xs font-semibold text-ink">
            {geometry.suggestion}
          </p>
          <p className="text-xs leading-snug text-ink-muted">
            {shortRecommendation(evaluation, serverSummary)}
          </p>
        </div>
      </div>

      {/* Competing hypotheses table */}
      <div className="overflow-x-auto rounded-md border border-separator bg-sheet">
        <table className="w-full border-collapse text-xs tabular-nums">
          <caption className="sr-only">
            Competing pin depth hypotheses, projected pixel coordinates, and envelope clearances
          </caption>
          <thead>
            <tr className="border-b border-separator text-ink-muted">
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Hypothesis
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Predicted u (±3 px)
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Clearance
              </th>
            </tr>
          </thead>
          <tbody>
            {geometry.hypotheses.map((hyp) => (
              <tr key={hyp.id} className="border-b border-separator last:border-b-0">
                <th scope="row" className="px-2 py-1.5 text-left font-medium text-ink">
                  {hyp.label}
                </th>
                <td className="px-2 py-1.5 text-right font-mono text-ink">
                  {hyp.projectedUPx.toFixed(2)} px
                </td>
                <td className="px-2 py-1.5 text-right font-mono text-ink">
                  {hyp.clearanceMm >= 0
                    ? `+${hyp.clearanceMm} mm (fits)`
                    : `${hyp.clearanceMm} mm (protrudes)`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Magnified ±3 px acceptance strip + worst-case separation */}
      <div className="flex flex-col gap-1">
        <AcceptanceBandStrip evaluation={evaluation} compact={compact} />
        <p
          data-slot="separation-gap"
          className="font-mono text-xs text-ink-muted tabular-nums"
        >
          Centres {geometry.centreDeltaPx.toFixed(2)} px apart ·{' '}
          {geometry.separationGapPx >= 0
            ? `+${geometry.separationGapPx.toFixed(2)} px gap`
            : `${geometry.separationGapPx.toFixed(2)} px overlap`}
        </p>
      </div>

      {/* Test a reading & source origin gate */}
      <div className="flex flex-col gap-2 rounded-md border border-separator bg-sheet p-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_6.5rem]">
          <div className="flex flex-col gap-1">
            <label htmlFor={originId} className="text-xs text-ink-muted">
              Source origin gate
            </label>
            <select
              id={originId}
              value={origin === 'synthetic' ? 'generated' : origin}
              onChange={(event) =>
                onChange({
                  origin: normalizeReadingOrigin(event.currentTarget.value),
                })
              }
              className="min-h-9 w-full rounded-md border border-separator bg-raised px-2 text-xs text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              {ORIGIN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={pixelId} className="text-xs text-ink-muted">
              Pixel x
            </label>
            <input
              id={pixelId}
              type="number"
              min={0}
              max={1279.999999}
              step="any"
              inputMode="decimal"
              value={Number.isFinite(pixelX) ? pixelX : ''}
              onChange={(event) =>
                onChange({
                  reading_px: event.currentTarget.valueAsNumber,
                })
              }
              className="min-h-9 w-full rounded-md border border-separator bg-raised px-2 font-mono text-xs text-ink tabular-nums focus-visible:outline-2 focus-visible:outline-focus"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="min-h-9 px-2.5 text-xs"
            onClick={() =>
              onChange({ reading_px: Number(geometry.uA.toFixed(2)) })
            }
          >
            Match A
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="min-h-9 px-2.5 text-xs"
            onClick={() =>
              onChange({ reading_px: Number(geometry.midpointPx.toFixed(2)) })
            }
          >
            Midpoint
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="min-h-9 px-2.5 text-xs"
            onClick={() =>
              onChange({ reading_px: Number(geometry.uB.toFixed(2)) })
            }
          >
            Match B
          </Button>
          <Button
            type="button"
            size="xs"
            variant="default"
            className="min-h-9 px-2.5 text-xs"
            onClick={() =>
              onChange({
                baseline_mm: 120,
                reading_px: 448,
                origin: 'independent',
                visible: true,
              })
            }
          >
            Try 120 mm &amp; 448 px
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-label="Reset investigation"
            className="min-h-9 gap-1 px-2 text-xs"
            onClick={() =>
              onChange({
                baseline_mm: 0,
                reading_px: 640,
                origin: 'independent',
                visible: true,
              })
            }
          >
            <RotateCcw aria-hidden="true" className="size-3" />
            Reset
          </Button>
        </div>

        {/* Verdict box with icon + badge + crisp <=15-word summary (never color-only) */}
        <div
          role="status"
          aria-live="polite"
          data-slot="investigation-verdict"
          data-decision={evaluation.decision}
          title={evaluation.explanation}
          className="flex flex-col gap-1 rounded-md border border-separator bg-raised p-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
              {evaluation.decision === 'A' ? (
                <CheckCircle2 aria-hidden="true" className="size-3.5 text-success-foreground" />
              ) : evaluation.decision === 'neither' ? (
                <ShieldAlert aria-hidden="true" className="size-3.5 text-destructive" />
              ) : evaluation.decision === 'both' ? (
                <HelpCircle aria-hidden="true" className="size-3.5 text-ink-muted" />
              ) : (
                <AlertTriangle aria-hidden="true" className="size-3.5 text-warning-foreground" />
              )}
              {evaluation.headline}
            </span>
            <Badge size="sm" variant={badge.variant} className="text-xs">
              {badge.label}
            </Badge>
          </div>
          <p className="text-xs leading-snug text-ink-muted">
            {shortVerdictNote(evaluation)}
          </p>
          <details className="text-xs text-ink-muted">
            <summary className="cursor-pointer font-medium text-ink">
              Rationale
            </summary>
            <p className="mt-1 leading-snug">{evaluation.explanation}</p>
          </details>
        </div>
      </div>
    </div>
  )
}

/** Interactive PatchNode face for `spatial.investigate` / `tool:inquiry_next_observation`. */
export function InvestigationFace({
  node,
  spec: _spec,
  zoomTier = 'working',
}: {
  node: Node
  spec: OperatorSpec
  zoomTier?: ZoomTier
}) {
  const store = usePatchStore()
  const actions = useCanvasActions()
  const status = usePatch((state) => state.view?.status[node.id])
  const outputs: Array<Item> = Object.values(status?.outputs ?? {}).flat()

  const state = readInvestigationState({
    params: node.params,
    outputs,
    freshness: status?.freshness,
  })

  const openAndFocus = () => {
    store.getState().edit(
      [
        {
          edit: 'set_ui',
          node_id: node.id,
          ui: uiWith(node, { open: true }),
        },
      ],
      { record: false },
    )
    actions?.focusNode?.(node.id)
  }

  if (zoomTier === 'distant' || zoomTier === 'overview') {
    return (
      <div
        data-slot="investigation-face"
        className="nodrag nowheel td-part flex items-center justify-between gap-2 px-3 py-2 text-xs text-ink-muted tabular-nums"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span>{state.baselineMm} mm</span>
          <Badge size="sm" variant={DECISION_BADGE[state.evaluation.decision].variant}>
            {DECISION_BADGE[state.evaluation.decision].label}
          </Badge>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {actions?.openInspector && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label="Inspect block"
              className="nodrag min-h-9 shrink-0 px-2 text-xs"
              onClick={() => actions.openInspector?.(node.id)}
            >
              Inspect
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label="Focus block"
            className="nodrag min-h-9 shrink-0 px-2.5 text-xs"
            onClick={openAndFocus}
          >
            Open
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      data-slot="investigation-face"
      className="nodrag nowheel td-part max-h-[min(33rem,calc(100dvh-10rem))] w-full min-w-0 max-w-[min(20rem,calc(100vw-2.5rem))] overflow-y-auto overscroll-contain px-2.5 py-2"
    >
      <InvestigationPanel
        compact
        baselineMm={state.baselineMm}
        pixelX={state.pixelX}
        origin={state.origin}
        visible={state.visible}
        serverBacked={state.serverBacked}
        serverSummary={state.serverSummary}
        onChange={(patch) => {
          const edits = Object.entries(patch).map(([name, value]) => ({
            edit: 'set_param' as const,
            node_id: node.id,
            name,
            value,
          }))
          if (edits.length > 0) store.getState().edit(edits)
        }}
      />
    </div>
  )
}
