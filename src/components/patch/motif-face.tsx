// SOURCING: coss Badge, ui Button, lucide-react icons, and pure spatial-motif logic.
// Interactive PatchNode face + BlockInspector section for paired-support motif derivation,
// 600 mm settling, held-out 800 mm predictions, per-pair hard constraint checks, explicit
// @rev pinning, and rights/evidence isolation (Spec §5, AT-05).
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Lock,
  Pin,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useId, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Button } from '@/components/ui/button'
import { uiWith } from '@/lib/patch/place'
import {
  DEFAULT_MOTIF_MARGIN_MM,
  DEFAULT_MOTIF_SPACING_MM,
  MOTIF_RIGHTS_NOTICE,
  authorMotifRevision,
  derivePairedSupportHypotheses,
  filterAllowedMotifParams,
  instantiatePinnedMotif,
  predictMotifPositions,
  readLiveMotifOutput,
  settleMotifOnExample,
  validateSupportConstraints,
} from '@/lib/patch/spatial-motif'
import type {
  LiveMotifSync,
  MotifRevisionPin,
  MotifRuleKind,
  SupportPlacement,
} from '@/lib/patch/spatial-motif'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { JsonValue, Node, OperatorSpec } from '@/lib/patch/types'
import type { ZoomTier } from '@/lib/patch/zoom'
import { cn } from '@/lib/utils'
import { useCanvasActions } from './canvas-actions'

type SettlingChoice = 'unsettled' | 'margins_50_550' | 'centred_150_450'
type ChallengePreset =
  | 'valid_800'
  | 'wrong_support'
  | 'missing_bracket'
  | 'impossible_span'
  | 'single_example'

const MOTIF_UI_RIGHTS_BANNER =
  'Fresh measurements per project · Zero inherited source locators or evidence'

export function MotifPanel({
  initialSettling = 'unsettled',
  initialRevision = 'rev1',
  compact = false,
  liveSync,
  onPersistState,
}: {
  initialSettling?: SettlingChoice
  initialRevision?: string
  compact?: boolean
  liveSync?: LiveMotifSync
  onPersistState?: (patch: Record<string, JsonValue>) => void
}) {
  const spanId = useId()
  const [settling, setSettling] = useState<SettlingChoice>(initialSettling)
  const [challenge, setChallenge] = useState<ChallengePreset>('valid_800')
  const [testSpanMm, setTestSpanMm] = useState<number>(800)
  const [overriddenFingerprint, setOverriddenFingerprint] = useState<
    string | undefined
  >(undefined)
  const [pinState, setPinState] = useState<MotifRevisionPin>(() => ({
    motifId: 'paired-supports',
    revision: initialRevision,
    rule: 'fixed_margin',
    parameterMm: DEFAULT_MOTIF_MARGIN_MM,
    promoted: false,
    rightsNotice: MOTIF_RIGHTS_NOTICE,
    pinnedInstances: [
      {
        instanceId: 'inst-alpha',
        projectId: 'project-rail-a',
        pinnedRevision: initialRevision,
        spanMm: 800,
      },
    ],
  }))

  const derived = derivePairedSupportHypotheses(400, [50, 350])
  const settled =
    settling === 'unsettled'
      ? undefined
      : settleMotifOnExample({
          hypotheses: derived.hypotheses,
          spanMm: 600,
          observedPositionsMm:
            settling === 'margins_50_550' ? [50, 550] : [150, 450],
        })

  const activeRule: MotifRuleKind =
    settled?.settledRule === 'fixed_spacing_centred'
      ? 'fixed_spacing_centred'
      : 'fixed_margin'
  const activeParamMm =
    activeRule === 'fixed_margin'
      ? DEFAULT_MOTIF_MARGIN_MM
      : DEFAULT_MOTIF_SPACING_MM

  const predictedTest = predictMotifPositions(
    activeRule,
    testSpanMm,
    activeParamMm,
  )

  const effectiveSpan = challenge === 'impossible_span' ? 80 : testSpanMm
  const effectivePred = predictMotifPositions(
    activeRule,
    effectiveSpan,
    activeParamMm,
  )
  const placements: Array<SupportPlacement> =
    challenge === 'wrong_support'
      ? [
          { id: 'support_left', positionMm: effectivePred[0], bracketPresent: true },
          {
            id: 'support_right',
            positionMm: effectivePred[1] - 40,
            bracketPresent: true,
          },
        ]
      : challenge === 'missing_bracket'
        ? [
            { id: 'support_left', positionMm: effectivePred[0], bracketPresent: true },
            { id: 'support_right', positionMm: effectivePred[1], bracketPresent: false },
          ]
        : [
            { id: 'support_left', positionMm: effectivePred[0], bracketPresent: true },
            { id: 'support_right', positionMm: effectivePred[1], bracketPresent: true },
          ]

  const evaluation = validateSupportConstraints({
    spanMm: effectiveSpan,
    rule: activeRule,
    parameterMm: activeParamMm,
    placements,
    singleExampleOnly: settling === 'unsettled' || challenge === 'single_example',
  })

  const activeLiveSync =
    liveSync && liveSync.fingerprint !== overriddenFingerprint
      ? liveSync
      : undefined
  const displayedPrediction =
    activeLiveSync?.predictedPositionsMm ?? predictedTest
  const displayedChecks =
    activeLiveSync && activeLiveSync.violations.length > 0
      ? activeLiveSync.violations
      : evaluation.checks

  const markUserEdited = () => {
    if (liveSync) setOverriddenFingerprint(liveSync.fingerprint)
  }

  const handleSettle = (choice: SettlingChoice) => {
    markUserEdited()
    setSettling(choice)
    onPersistState?.({
      settling: choice,
      rule:
        choice === 'centred_150_450'
          ? 'fixed_spacing_centred'
          : choice === 'margins_50_550'
            ? 'fixed_margin'
            : 'ambiguous',
    })
  }

  const handleAuthorNextRev = () => {
    markUserEdited()
    const num = Number(pinState.revision.replace(/^rev/, '')) || 1
    const nextRev = `rev${num + 1}`
    const updated = authorMotifRevision(pinState, {
      revision: nextRev,
      rule: activeRule,
      parameterMm: activeParamMm,
    })
    setPinState(updated)
    onPersistState?.({ revision: nextRev })
  }

  const handleInstantiateInNewProject = () => {
    markUserEdited()
    const idx = pinState.pinnedInstances.length + 1
    const res = instantiatePinnedMotif({
      pin: pinState,
      instanceId: `inst-${idx}`,
      projectId: `project-rail-${idx}`,
      freshSpanMm: testSpanMm,
    })
    setPinState(res.pin)
  }

  return (
    <div
      data-slot="motif-panel"
      className={cn(
        'nodrag nowheel flex w-full min-w-0 max-w-full flex-col text-xs text-ink break-words',
        compact ? 'gap-1.5' : 'gap-2.5',
      )}
    >
      {/* Header + revision pin */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink">
          <Pin aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
          <span className="truncate">Paired-support motif</span>
        </span>
        <div className="flex flex-wrap items-center gap-1">
          {activeLiveSync && (
            <Badge
              size="sm"
              variant={activeLiveSync.valid === false ? 'warning' : 'success'}
              data-slot="motif-live-badge"
              className="text-xs"
            >
              Live · synced
            </Badge>
          )}
          <Badge
            size="sm"
            variant="secondary"
            className="max-w-full truncate font-mono text-xs"
          >
            {pinState.motifId}@{pinState.revision}
          </Badge>
        </div>
      </div>

      {/* Concise rights & evidence-isolation banner */}
      <div
        data-slot="motif-rights-banner"
        className="flex items-start gap-2 rounded-md border border-separator bg-sheet px-2.5 py-2 text-xs leading-snug text-ink-muted"
      >
        <Lock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink" />
        <span>{MOTIF_UI_RIGHTS_BANNER}</span>
      </div>

      {/* 400 mm example -> competing rules -> 600 mm settling -> 800 mm held-out */}
      <div className="overflow-x-auto rounded-md border border-separator bg-sheet">
        <table className="w-full border-collapse text-xs tabular-nums">
          <caption className="sr-only">
            Competing paired-support motif rules across 400 mm, 600 mm, and 800 mm rail spans
          </caption>
          <thead>
            <tr className="border-b border-separator text-ink-muted">
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Rule
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                400 mm
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                600 mm
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                800 mm
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {(settled?.hypotheses ?? derived.hypotheses).map((hyp) => (
              <tr key={hyp.id} className="border-b border-separator last:border-b-0">
                <th scope="row" className="px-2 py-1.5 text-left font-medium text-ink">
                  {hyp.label}
                </th>
                <td className="px-2 py-1.5 text-right font-mono">
                  {hyp.predictions.span400[0]} / {hyp.predictions.span400[1]}
                </td>
                <td className="px-2 py-1.5 text-right font-mono">
                  {hyp.predictions.span600[0]} / {hyp.predictions.span600[1]}
                </td>
                <td className="px-2 py-1.5 text-right font-mono">
                  {hyp.predictions.span800[0]} / {hyp.predictions.span800[1]}
                </td>
                <td className="px-2 py-1.5 text-right">
                  <Badge
                    size="sm"
                    variant={
                      hyp.status === 'supported'
                        ? 'success'
                        : hyp.status === 'rejected'
                          ? 'error'
                          : 'secondary'
                    }
                    className="text-xs"
                  >
                    {hyp.status}
                  </Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 600 mm settling measurement selector */}
      <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2">
        <p className="text-xs font-medium text-ink">
          600 mm support measurement
        </p>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="xs"
            variant={settling === 'unsettled' ? 'default' : 'outline'}
            aria-pressed={settling === 'unsettled'}
            className="min-h-9 px-2.5 text-xs"
            onClick={() => handleSettle('unsettled')}
          >
            Only 400 mm (ambiguous)
          </Button>
          <Button
            type="button"
            size="xs"
            variant={settling === 'margins_50_550' ? 'default' : 'outline'}
            aria-pressed={settling === 'margins_50_550'}
            className="min-h-9 px-2.5 text-xs tabular-nums"
            onClick={() => handleSettle('margins_50_550')}
          >
            600 mm → 50 / 550 mm
          </Button>
          <Button
            type="button"
            size="xs"
            variant={settling === 'centred_150_450' ? 'default' : 'outline'}
            aria-pressed={settling === 'centred_150_450'}
            className="min-h-9 px-2.5 text-xs tabular-nums"
            onClick={() => handleSettle('centred_150_450')}
          >
            600 mm → 150 / 450 mm
          </Button>
        </div>
        <p className="font-mono text-xs text-ink-muted tabular-nums">
          Held-out {testSpanMm} mm prediction: {displayedPrediction[0]} /{' '}
          {displayedPrediction[1]} mm
          {settling === 'unsettled' && !activeLiveSync
            ? ' (rule underconstrained)'
            : ''}
        </p>
      </div>

      {/* Counterexample & hard constraint challenge */}
      <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={spanId} className="text-xs font-medium text-ink">
            Challenge &amp; hard constraint checks
          </label>
          <input
            id={spanId}
            type="number"
            min={50}
            max={4000}
            step={50}
            value={testSpanMm}
            onChange={(event) => {
              const next = event.currentTarget.valueAsNumber
              if (Number.isFinite(next) && next > 0) {
                markUserEdited()
                setTestSpanMm(next)
                onPersistState?.({ span_mm: next })
              }
            }}
            className="min-h-9 w-24 rounded-md border border-separator bg-raised px-2 font-mono text-xs text-ink tabular-nums"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {(
            [
              ['valid_800', 'Valid layout'],
              ['wrong_support', 'Wrong support'],
              ['missing_bracket', 'Missing bracket'],
              ['impossible_span', 'Impossible span'],
              ['single_example', 'Single-example ambiguity'],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              size="xs"
              variant={challenge === id ? 'default' : 'outline'}
              aria-pressed={challenge === id}
              className="min-h-9 px-2 text-xs"
              onClick={() => {
                markUserEdited()
                setChallenge(id)
              }}
            >
              {label}
            </Button>
          ))}
        </div>

        <ul
          aria-label="Hard constraint checks"
          className="flex flex-col gap-1 pt-1"
        >
          {displayedChecks.map((check) => (
            <li
              key={check.id}
              className="flex items-start gap-1.5 rounded-sm bg-raised px-2 py-1 text-xs"
            >
              {check.passed ? (
                <CheckCircle2
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-success-foreground"
                />
              ) : check.severity === 'hard' ? (
                <XCircle
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-destructive"
                />
              ) : (
                <AlertTriangle
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
                />
              )}
              <span className="flex-1 leading-snug text-ink">{check.message}</span>
              <Badge
                size="sm"
                variant={
                  check.passed
                    ? 'success'
                    : check.severity === 'hard'
                      ? 'error'
                      : 'warning'
                }
                className="shrink-0 text-xs"
              >
                {check.passed ? 'Pass' : check.severity === 'hard' ? 'Fail' : 'Open'}
              </Badge>
            </li>
          ))}
        </ul>
      </div>

      {/* Explicit revision pinning & fresh project reuse */}
      <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-sheet p-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-ink">
            <ShieldCheck aria-hidden="true" className="size-3.5 text-ink-muted" />
            Pinned project copies ({pinState.pinnedInstances.length})
          </span>
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="min-h-9 gap-1 px-2 text-xs"
              onClick={handleAuthorNextRev}
            >
              <GitBranch aria-hidden="true" className="size-3" />
              Author next revision
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="min-h-9 gap-1 px-2 text-xs"
              onClick={handleInstantiateInNewProject}
            >
              Add project copy
            </Button>
          </div>
        </div>
        <ul aria-label="Pinned project copies" className="flex flex-col gap-1">
          {pinState.pinnedInstances.map((inst) => (
            <li
              key={inst.instanceId}
              className="flex items-center justify-between gap-2 rounded-sm bg-raised px-2 py-1 font-mono text-xs tabular-nums"
            >
              <span className="truncate text-ink">
                {inst.projectId} · {inst.spanMm} mm
              </span>
              <Badge size="sm" variant="secondary" className="text-xs">
                @{inst.pinnedRevision}
              </Badge>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/** Interactive PatchNode face for `spatial.motif` / `tool:motif_derive` / `tool:motif_evaluate`. */
export function MotifFace({
  node,
  spec,
  zoomTier = 'working',
}: {
  node: Node
  spec: OperatorSpec
  zoomTier?: ZoomTier
}) {
  const store = usePatchStore()
  const actions = useCanvasActions()
  const status = usePatch((state) => state.view?.status[node.id])
  const liveSync = readLiveMotifOutput({
    outputs: status?.outputs,
    freshness: status?.freshness,
  })
  const revision =
    typeof node.params?.revision === 'string' && node.params.revision
      ? node.params.revision
      : 'rev1'
  const settling =
    node.params?.settling === 'margins_50_550' ||
    node.params?.settling === 'centred_150_450'
      ? node.params.settling
      : 'unsettled'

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
        data-slot="motif-face"
        className="nodrag nowheel td-part flex items-center justify-between gap-2 px-3 py-2 text-xs text-ink-muted"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate">Paired supports</span>
          <Badge size="sm" variant="secondary" className="font-mono text-xs">
            @{revision}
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
      data-slot="motif-face"
      className="nodrag nowheel td-part max-h-[min(33rem,calc(100dvh-10rem))] w-full min-w-0 max-w-[min(20rem,calc(100vw-2.5rem))] overflow-y-auto overscroll-contain px-2.5 py-2"
    >
      <MotifPanel
        compact
        initialSettling={settling}
        initialRevision={revision}
        liveSync={liveSync}
        onPersistState={(patch) => {
          const allowed = filterAllowedMotifParams(patch, spec)
          const edits = Object.entries(allowed).map(([name, value]) => ({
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
