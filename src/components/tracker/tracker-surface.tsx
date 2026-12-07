// Early Tracker application over public object/metric/assessment contracts
// (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0 W-06, W-09, W-10, W-11, W-12, W-13;
// CAN-048, AC-25, AC-27, AC-28, AC-30, AC-31).
//
// Assembled from passive objects, shared metric renderers (bar/ring/number/history),
// and protected dual assessments with ZERO required ProgramDefinition.
// Uses native `<progress>` and `<dialog>` semantics per Modern Web Guidance.
import { useId, useRef, useState } from 'react'

export type TrackerCallerRole =
  | 'implementer'
  | 'conformance_assessor'
  | 'acceptance_assessor'
  | 'rubric_admin'

export type MetricPresentation = 'bar' | 'ring' | 'number' | 'history'

export type TrackerMetricViewModel = {
  metricId: string
  title: string
  value: number
  max?: number
  unit: string
  sourceMode: 'manual' | 'calculated' | 'assessed'
  protected: boolean
  /** Absent when live; populated when displaying a pinned historical revision (AC-25). */
  pinnedRevision?: string
  inputTarget?: string
  rationale?: string
  history?: Array<{ value: number; recordedBy: string; recordedAt: string; rationale?: string }>
}

export type TrackerAssessmentSummary = {
  featureId: string
  title: string
  activeSpecRevision: string
  activeRubricRevision: number
  candidateRevision: string
  conformancePercent: number | null
  conformanceStatus: 'unassessed' | 'passed' | 'failed' | 'stale' | 'superseded'
  conformanceAssessor?: string
  acceptancePercent: number | null
  acceptanceStatus: 'unassessed' | 'passed' | 'failed' | 'stale' | 'superseded'
  acceptanceAssessor?: string
  featureComplete: boolean
  nextRoute?: string
  pendingClaims: Array<{
    claimId: string
    submittedBy: string
    candidateRevision: string
    summary: string
  }>
  externalObservations: Array<{
    observationId: string
    provider: string
    repository: string
    eventKind: string
    commitSha?: string
    reviewRequested: boolean
  }>
  handoffPacket?: {
    packetId: string
    assignmentId: string
    priorCandidateRevision?: string
    unresolvedGaps: string[]
    priorDecisions: string[]
  }
}

export type MetricViewProps = {
  metric: TrackerMetricViewModel
  presentation?: MetricPresentation
  surface?: 'page' | 'canvas' | 'thread' | 'app'
  /** Omit outer card chrome when already inside a single-container surface. */
  bare?: boolean
}

/**
 * Shared metric renderer usable across pages, canvases, threads, and apps (B-09, W-13, AC-25).
 * Changing presentation affects rendering only; never creates a second metric store.
 */
export function SharedMetricView({
  metric,
  presentation = 'bar',
  surface = 'app',
  bare = false,
}: MetricViewProps) {
  const max = metric.max ?? 100
  const pct = Math.max(0, Math.min(max, metric.value))
  const labelText = `${metric.title}: ${pct}${metric.unit === 'percent' ? '%' : ` ${metric.unit}`}`

  return (
    <div
      data-slot="shared-metric-view"
      data-metric-id={metric.metricId}
      data-presentation={presentation}
      data-surface={surface}
      data-source-mode={metric.sourceMode}
      data-pinned={metric.pinnedRevision ? 'true' : 'false'}
      className={bare ? 'text-xs' : 'rounded-lg border border-border p-3 text-xs'}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-medium">{metric.title}</span>
        <span className="flex items-center gap-1.5 text-[11px] opacity-75">
          <span>{metric.sourceMode}</span>
          {metric.pinnedRevision ? (
            <span className="rounded bg-muted/70 px-1.5 py-0.5">
              pinned {metric.pinnedRevision}
            </span>
          ) : (
            <span className="rounded bg-muted/70 px-1.5 py-0.5">live</span>
          )}
        </span>
      </div>

      {presentation === 'bar' && (
        <div className="flex items-center gap-2">
          <progress
            value={pct}
            max={max}
            aria-label={metric.title}
            aria-valuetext={labelText}
            className="h-2.5 flex-1 overflow-clip rounded-full"
          />
          <span aria-hidden="true" className="tabular-nums font-semibold">
            {pct}
            {metric.unit === 'percent' ? '%' : ` ${metric.unit}`}
          </span>
        </div>
      )}

      {presentation === 'ring' && (
        <div className="relative grid h-20 w-20 place-items-center">
          <progress
            value={pct}
            max={max}
            aria-label={metric.title}
            aria-valuetext={labelText}
            className="sr-only"
          />
          <div
            aria-hidden="true"
            className="progress-ring h-20 w-20 rounded-full"
            style={{
              background: `conic-gradient(var(--color-success, #22c55e) ${Math.round((pct / max) * 360)}deg, color-mix(in srgb, currentColor 14%, transparent) 0deg)`,
              WebkitMask: 'radial-gradient(farthest-side, transparent calc(100% - 7px), #000 calc(100% - 6px))',
              mask: 'radial-gradient(farthest-side, transparent calc(100% - 7px), #000 calc(100% - 6px))',
            }}
          />
          <span aria-hidden="true" className="absolute text-sm font-semibold tabular-nums">
            {pct}
            {metric.unit === 'percent' ? '%' : ''}
          </span>
        </div>
      )}

      {presentation === 'number' && (
        <p className="text-lg font-semibold tabular-nums">
          {pct}
          {metric.unit === 'percent' ? '%' : ` ${metric.unit}`}
        </p>
      )}

      {presentation === 'history' && (
        <ul className="space-y-1">
          {(metric.history ?? []).map((entry, idx) => (
            <li key={`${entry.recordedAt}-${idx}`} className="flex justify-between gap-2">
              <span className="tabular-nums font-medium">
                {entry.value}
                {metric.unit === 'percent' ? '%' : ` ${metric.unit}`}
              </span>
              <span className="opacity-75">
                {entry.recordedBy} · {entry.recordedAt}
              </span>
            </li>
          ))}
        </ul>
      )}

      {metric.inputTarget && (
        <p className="mt-1 text-[11px] opacity-70">Input: {metric.inputTarget}</p>
      )}
      {metric.rationale && (
        <p className="mt-1 text-[11px] opacity-80">{metric.rationale}</p>
      )}
    </div>
  )
}

export type TrackerSurfaceProps = {
  installationId: string
  callerRole: TrackerCallerRole
  callerPrincipal: string
  assessment: TrackerAssessmentSummary
  calculatedMetrics?: readonly TrackerMetricViewModel[]
  onSubmitClaim?: (payload: { summary: string }) => void
  onPublishAssessment?: (payload: {
    kind: 'specification_conformance' | 'feature_acceptance'
    percent: number
    rationale: string
  }) => void
  onStartFreshAttempt?: () => void
}

/**
 * Tracker app surface enforcing W-10 visual & action boundaries:
 * - Official bars are read-only for implementing principals.
 * - Implementers can submit attributed claims/evidence without advancing official bars.
 * - Conformance and Feature Acceptance are rendered as separate native `<progress>` bars.
 */
export function TrackerSurface({
  installationId,
  callerRole,
  callerPrincipal,
  assessment,
  calculatedMetrics = [],
  onSubmitClaim,
  onPublishAssessment,
  onStartFreshAttempt,
}: TrackerSurfaceProps) {
  const [presentation, setPresentation] = useState<MetricPresentation>('bar')
  const [claimSummary, setClaimSummary] = useState('')
  const [assessPercent, setAssessPercent] = useState(80)
  const [assessRationale, setAssessRationale] = useState('')
  const [assessKind, setAssessKind] = useState<'specification_conformance' | 'feature_acceptance'>(
    'feature_acceptance',
  )
  const [liveStatus, setLiveStatus] = useState('')
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const dialogTitleId = useId()

  const canPublishConformance =
    callerRole === 'conformance_assessor' && Boolean(onPublishAssessment)
  const canPublishAcceptance =
    callerRole === 'acceptance_assessor' && Boolean(onPublishAssessment)

  const openAssessDialog = (kind: 'specification_conformance' | 'feature_acceptance') => {
    setAssessKind(kind)
    const el = dialogRef.current
    if (el && typeof el.showModal === 'function') {
      el.showModal()
    }
  }

  return (
    <article
      data-slot="tracker-app-surface"
      data-installation-id={installationId}
      data-feature-id={assessment.featureId}
      data-caller-role={callerRole}
      className="space-y-4 rounded-lg border border-border p-4 text-sm"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h2 className="text-base font-semibold">{assessment.title}</h2>
          <p className="text-xs opacity-75">
            Spec {assessment.activeSpecRevision} · Rubric v{assessment.activeRubricRevision} ·
            Candidate {assessment.candidateRevision}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="flex items-center gap-1">
            <span>View:</span>
            <select
              aria-label="Metric presentation"
              value={presentation}
              onChange={(e) => setPresentation(e.target.value as MetricPresentation)}
              className="rounded bg-muted/70 px-1.5 py-0.5"
            >
              <option value="bar">Bar</option>
              <option value="ring">Ring</option>
              <option value="number">Number</option>
              <option value="history">History</option>
            </select>
          </label>
          <span
            data-slot="feature-completion-badge"
            className="rounded bg-muted px-2 py-0.5 font-medium"
          >
            {assessment.featureComplete ? 'Accepted & Complete' : 'In Progress'}
          </span>
        </div>
      </header>

      {/* Two separately governed official progress metrics (W-10) */}
      <section aria-label="Official assessments" className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <SharedMetricView
            bare
            presentation={presentation}
            metric={{
              metricId: `${assessment.featureId}:conformance`,
              title: 'Specification Conformance',
              value: assessment.conformancePercent ?? 0,
              unit: 'percent',
              sourceMode: 'assessed',
              protected: true,
              rationale: `Status: ${assessment.conformanceStatus}${assessment.conformanceAssessor ? ` (${assessment.conformanceAssessor})` : ''}`,
            }}
          />
          {canPublishConformance && (
            <button
              type="button"
              onClick={() => openAssessDialog('specification_conformance')}
              className="rounded bg-muted px-2.5 py-1 text-xs hover:bg-hover"
            >
              Publish official conformance
            </button>
          )}
        </div>

        <div className="space-y-2">
          <SharedMetricView
            bare
            presentation={presentation}
            metric={{
              metricId: `${assessment.featureId}:acceptance`,
              title: 'Feature Acceptance',
              value: assessment.acceptancePercent ?? 0,
              unit: 'percent',
              sourceMode: 'assessed',
              protected: true,
              rationale: `Status: ${assessment.acceptanceStatus}${assessment.acceptanceAssessor ? ` (${assessment.acceptanceAssessor})` : ''}`,
            }}
          />
          {canPublishAcceptance && (
            <button
              type="button"
              onClick={() => openAssessDialog('feature_acceptance')}
              className="rounded bg-muted px-2.5 py-1 text-xs hover:bg-hover"
            >
              Publish feature acceptance
            </button>
          )}
        </div>
      </section>

      {assessment.conformancePercent === 100 && !assessment.featureComplete && (
        <div
          role="note"
          data-slot="conformance-without-acceptance-notice"
          className="border-l-2 border-amber-400/60 bg-amber-500/[0.06] px-3 py-2 text-xs"
        >
          100% specification conformance does not complete the feature while Feature Acceptance is
          unresolved. Recommended next transition:{' '}
          <strong>{assessment.nextRoute ?? 'design_or_spec_revision'}</strong>.
        </div>
      )}

      {calculatedMetrics.length > 0 && (
        <section
          aria-label="Calculated and manual metrics"
          className="grid gap-4 border-t border-border pt-3 md:grid-cols-2"
        >
          {calculatedMetrics.map((m) => (
            <SharedMetricView key={m.metricId} bare metric={m} presentation={presentation} />
          ))}
        </section>
      )}

      {/* Implementer claim submission — explicitly separated from official assessment bars */}
      {callerRole === 'implementer' && onSubmitClaim && (
        <form
          className="space-y-2 border-t border-border pt-3 text-xs"
          onSubmit={(e) => {
            e.preventDefault()
            if (!claimSummary.trim()) return
            onSubmitClaim({ summary: claimSummary.trim() })
            setClaimSummary('')
            setLiveStatus('Submitted implementer claim; official assessments remain unchanged')
          }}
        >
          <p className="font-medium">
            Submit implementer completion claim ({callerPrincipal})
          </p>
          <p className="opacity-75">
            Claims and linked evidence stay pending review and never change official conformance or
            acceptance bars.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Claim summary"
              value={claimSummary}
              onChange={(e) => setClaimSummary(e.target.value)}
              placeholder="Summarize implemented changes and evidence..."
              className="flex-1 rounded bg-muted/60 px-2.5 py-1.5 focus:outline-1 focus:outline-ring"
            />
            <button
              type="submit"
              className="shrink-0 rounded bg-muted px-2.5 py-1.5 font-medium hover:bg-hover"
            >
              Submit claim
            </button>
          </div>
        </form>
      )}

      {/* External GitHub observations (W-11 / AC-31) */}
      <section
        aria-label="External observations"
        className="space-y-1.5 border-t border-border pt-3 text-xs"
      >
        <h3 className="font-medium">
          External observations ({assessment.externalObservations.length})
        </h3>
        <p className="opacity-70">
          Repository deliveries create linked evidence and review opportunities only; they never
          auto-advance official bars.
        </p>
        <ul className="divide-y divide-border">
          {assessment.externalObservations.map((obs) => (
            <li key={obs.observationId} className="py-1.5 first:pt-0 last:pb-0">
              <strong>{obs.provider}</strong> · {obs.repository} · {obs.eventKind}
              {obs.commitSha ? ` @ ${obs.commitSha}` : ''}
              {obs.reviewRequested ? ' · review requested' : ''}
            </li>
          ))}
        </ul>
      </section>

      {assessment.handoffPacket && (
        <section
          aria-label="Fresh attempt handoff packet"
          className="space-y-1.5 border-t border-border pt-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-medium">
              Handoff packet {assessment.handoffPacket.packetId} (assignment{' '}
              {assessment.handoffPacket.assignmentId})
            </h3>
            {onStartFreshAttempt && (
              <button
                type="button"
                onClick={onStartFreshAttempt}
                className="rounded bg-muted px-2 py-0.5 hover:bg-hover"
              >
                Start fresh attempt
              </button>
            )}
          </div>
          <p className="opacity-75">
            Unresolved gaps: {assessment.handoffPacket.unresolvedGaps.join('; ') || 'None'}
          </p>
        </section>
      )}

      <p role="status" className="sr-only">
        {liveStatus}
      </p>

      {/* Native modal <dialog> per Modern Web Guidance (no redundant role="dialog" or aria-modal) */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        className="rounded-lg border p-4 text-xs backdrop:bg-black/40"
      >
        <h1 id={dialogTitleId} className="mb-2 text-sm font-semibold">
          Publish{' '}
          {assessKind === 'specification_conformance'
            ? 'Specification Conformance'
            : 'Feature Acceptance'}
        </h1>
        <form
          method="dialog"
          className="space-y-2"
          onSubmit={() => {
            onPublishAssessment?.({
              kind: assessKind,
              percent: assessPercent,
              rationale: assessRationale,
            })
            setLiveStatus(`Published official ${assessKind} assessment`)
          }}
        >
          <label className="block">
            <span>Percent (0–100)</span>
            <input
              type="number"
              min={0}
              max={100}
              value={assessPercent}
              onChange={(e) => setAssessPercent(Number(e.target.value))}
              className="mt-1 block w-full rounded border bg-transparent px-2 py-1"
            />
          </label>
          <label className="block">
            <span>Rationale</span>
            <textarea
              value={assessRationale}
              onChange={(e) => setAssessRationale(e.target.value)}
              className="mt-1 block w-full rounded border bg-transparent px-2 py-1"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded border px-2.5 py-1"
            >
              Cancel
            </button>
            <button type="submit" className="rounded border px-2.5 py-1 font-medium">
              Publish
            </button>
          </div>
        </form>
      </dialog>
    </article>
  )
}
