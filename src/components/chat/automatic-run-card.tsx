// SOURCING: @assistant-ui/react DataMessagePartComponent, ApprovalCard (components/assistant-ui/elements/approval-card, single-use AllowedOnce / Deny without AlwaysAllow per AIW-S02), CollapsibleRoot (components/assistant-ui/elements/collapsible-root), Button (components/ui/button), lib/theorem/automatic-runs (useRunWorkflow, useAutomaticRunControls, readAutomaticRunView)
import type { DataMessagePartComponent } from '@assistant-ui/react'
import { useState } from 'react'
import type { FC } from 'react'
import { ApprovalCard } from '@/components/assistant-ui/elements/approval-card'
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from '@/components/assistant-ui/elements/collapsible-root'
import { liveEnter } from '@/components/assistant-ui/elements/surfaces'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  isTerminalAutomaticPhase,
  readAutomaticRunView,
  useAutomaticRunControls,
  useRunWorkflow,
} from '@/lib/theorem/automatic-runs'
import type {
  AutomaticActiveEscalation,
  AutomaticFinishSummary,
  AutomaticRunView,
} from '@/lib/theorem/automatic-runs'
import { cn } from '@/lib/utils'

export const AUTOMATIC_RUN_PART = 'theorem-automatic_run'

const PHASE_LABELS: Readonly<Record<string, string>> = {
  admitted: 'Admitted',
  planning: 'Planning',
  plan_locked: 'Plan locked',
  executing: 'Executing',
  verifying: 'Verifying',
  reviewing: 'Reviewing',
  finishing: 'Finishing',
  escalated: 'Waiting for decision',
  paused: 'Paused (interactive)',
  wrapping_up: 'Wrapping up',
  cancelling: 'Stop requested',
  accepted: 'Accepted',
  closed_incomplete: 'Closed incomplete',
  cancelled: 'Cancelled',
  failed: 'Failed',
}

function formatMicrounits(microunits: number | undefined): string {
  if (microunits === undefined || !Number.isFinite(microunits)) return '—'
  const dollars = microunits / 1_000_000
  if (dollars === 0) return '$0.00'
  return dollars < 0.01 ? '<$0.01' : `$${dollars.toFixed(2)}`
}

function formatFindings(view: AutomaticRunView): string {
  const f = view.open_findings_by_severity
  if (!f) return '—'
  return `${f.blocker} blocker · ${f.major} major · ${f.minor} minor · ${f.nit} nit`
}

function formatObligations(view: AutomaticRunView): string {
  const ob = view.obligations
  if (!ob) return '—'
  return `${ob.discharged} / ${ob.total}`
}

function formatRound(view: AutomaticRunView): string {
  if (!view.max_correction_rounds || view.max_correction_rounds <= 0) return '—'
  return `${view.round} / ${view.max_correction_rounds}`
}

function formatRemainingLimits(view: AutomaticRunView): string {
  const b = view.budget_remaining
  const tokens =
    b?.output_tokens_remaining !== undefined
      ? `${b.output_tokens_remaining.toLocaleString()} tokens`
      : '— tokens'
  const cost =
    b?.cost_microunits_remaining !== undefined
      ? formatMicrounits(b.cost_microunits_remaining)
      : '— cost'
  const steps =
    b?.steps_remaining !== undefined ? `${b.steps_remaining} steps` : '— steps'
  const escRemaining = Math.max(0, view.max_escalations - view.escalations_used)
  return `${tokens} · ${cost} · ${steps} · ${escRemaining}/${view.max_escalations} escalations`
}

function formatLastReceipt(view: AutomaticRunView): string {
  const r = view.last_receipt
  if (!r) return '—'
  const summary = r.summary?.trim() ? ` — ${r.summary.trim()}` : ''
  return `${r.kind} (round ${r.round})${summary}`
}

function deriveActiveEscalation(
  view: AutomaticRunView,
): AutomaticActiveEscalation | undefined {
  if (view.phase !== 'escalated') return undefined
  if (view.active_escalation) return view.active_escalation
  const detail = view.phase_detail
  const reqId =
    typeof detail?.request_id === 'string' ? detail.request_id : undefined
  if (!reqId) return undefined
  return {
    request_id: reqId,
    cause: typeof detail?.cause === 'string' ? detail.cause : 'escalation_required',
    summary:
      typeof detail?.summary === 'string'
        ? detail.summary
        : 'Automatic run paused on an out-of-envelope or ambiguous decision',
    command: typeof detail?.command === 'string' ? detail.command : undefined,
  }
}

const LIGHT_LABELS: Record<AutomaticFinishSummary['light'], string> = {
  green: 'Green (verified)',
  yellow: 'Yellow (qualified)',
  red: 'Red (blocked or failed)',
}

const FinishReportSection: FC<{ report: AutomaticFinishSummary }> = ({
  report,
}) => {
  const qualifiers: string[] = []
  if (report.self_verified) qualifiers.push('self-verified')
  if (report.unverified) qualifiers.push('unverified')
  const heading = qualifiers.length
    ? `${LIGHT_LABELS[report.light]} · ${qualifiers.join(', ')}`
    : LIGHT_LABELS[report.light]

  const renderList = (items: string[]) =>
    items.length > 0 ? items.join(', ') : '—'

  return (
    <section
      data-slot="automatic-finish-report"
      className="flex flex-col gap-2 border-t border-separator px-4 py-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink-faint">Outcome report</span>
        <span
          data-status-light={report.light}
          className={cn(
            'font-medium',
            report.light === 'red' ? 'text-error-ink' : 'text-ink',
          )}
        >
          {heading}
        </span>
      </div>
      <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        <dt className="text-ink-muted">Final commit</dt>
        <dd className="font-mono text-ink break-all">
          {report.final_commit ?? '—'}
        </dd>
        <dt className="text-ink-muted">Source implemented</dt>
        <dd className="text-ink">{renderList(report.source_implemented)}</dd>
        <dt className="text-ink-muted">Locally tested</dt>
        <dd className="text-ink">{renderList(report.locally_tested)}</dd>
        <dt className="text-ink-muted">Integrated</dt>
        <dd className="text-ink">{renderList(report.integrated)}</dd>
        <dt className="text-ink-muted">Deployed</dt>
        <dd className="text-ink">{renderList(report.deployed)}</dd>
        <dt className="text-ink-muted">Bounds hit</dt>
        <dd className="text-ink">{renderList(report.bounds_hit)}</dd>
        <dt className="text-ink-muted">Recorded guesses</dt>
        <dd className="text-ink">{renderList(report.guesses)}</dd>
      </dl>
    </section>
  )
}

export const AutomaticRunCard: FC<{
  runId: string
  seed?: AutomaticRunView
  onOpenAdmitDialog?: () => void
  onRetryCreated?: (newRunId: string) => void
}> = ({ runId, seed, onOpenAdmitDialog, onRetryCreated }) => {
  const workflow = useRunWorkflow(runId, seed)
  const controls = useAutomaticRunControls(runId)
  const [stopRequestedLocal, setStopRequestedLocal] = useState(false)
  const [unavailableAction, setUnavailableAction] = useState(false)
  const [actionError, setActionError] = useState<string>()
  const [settledEscalations, setSettledEscalations] = useState<
    Record<string, 'running' | 'denied'>
  >({})

  const snapshot = workflow.data
  if (snapshot?.status === 'not-served' || unavailableAction) {
    return (
      <div
        data-slot="automatic-run-card"
        data-state="unavailable"
        className="my-3 flex w-full max-w-2xl flex-col gap-1.5 rounded-artifact border border-separator bg-artifact p-4 text-sm"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-ink">Automatic workflow</span>
          <span className="text-xs font-medium text-ink-muted">Unavailable</span>
        </div>
        <p className="text-xs text-ink-muted">
          This Theorem server does not serve Automatic workflow operations yet.
        </p>
      </div>
    )
  }

  const view = snapshot?.automatic ?? seed
  if (!view) {
    return (
      <div
        data-slot="automatic-run-card"
        data-state="interactive"
        className="my-3 flex w-full max-w-2xl items-center justify-between gap-3 rounded-artifact border border-separator bg-artifact px-4 py-3 text-sm"
      >
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-ink">Interactive workflow</span>
          <span className="text-xs text-ink-muted">
            Run automatically requires an admitted goal contract and bounds.
          </span>
        </div>
        {onOpenAdmitDialog && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-action="run-automatically"
            onClick={onOpenAdmitDialog}
          >
            Run automatically
          </Button>
        )}
      </div>
    )
  }

  const terminal = isTerminalAutomaticPhase(view.phase)
  const isCancelling =
    !terminal && (view.phase === 'cancelling' || stopRequestedLocal)
  const phaseLabel = isCancelling
    ? 'Stop requested'
    : (PHASE_LABELS[view.phase] ?? view.phase)
  const escalation = deriveActiveEscalation(view)

  const handleAction = async (
    invoke: () => Promise<{ status: 'ok' | 'not-served'; childRunId?: string }>,
    opts?: { markStop?: boolean; isRetry?: boolean },
  ) => {
    setActionError(undefined)
    if (opts?.markStop) setStopRequestedLocal(true)
    try {
      const res = await invoke()
      if (res.status === 'not-served') {
        setStopRequestedLocal(false)
        setUnavailableAction(true)
        return
      }
      if (opts?.isRetry && res.childRunId) {
        onRetryCreated?.(res.childRunId)
      }
    } catch (error) {
      if (opts?.markStop) setStopRequestedLocal(false)
      setActionError(describeError(error))
    }
  }

  return (
    <CollapsibleRoot
      defaultOpen
      data-slot="automatic-run-card"
      data-phase={isCancelling ? 'cancelling' : view.phase}
      data-workflow-mode={view.workflow_mode}
      className={cn(
        'my-3 flex w-full max-w-2xl flex-col rounded-artifact border border-separator bg-artifact',
        liveEnter,
      )}
    >
      <CollapsibleTrigger className="flex items-center gap-3 p-4 text-start">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-raised text-ink-muted">
          <Icon.Plan className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs text-ink-faint">
            {view.workflow_mode === 'automatic'
              ? 'Automatic run'
              : 'Automatic run (handed over)'}
            {view.envelope_preset ? ` · ${view.envelope_preset}` : ''}
          </span>
          <span
            data-slot="automatic-phase-label"
            className="text-sm font-medium text-ink"
          >
            {phaseLabel}
          </span>
        </span>
        <span
          data-slot="automatic-round-summary"
          className="shrink-0 font-mono text-xs tabular-nums text-ink-muted"
        >
          Round {formatRound(view)}
        </span>
      </CollapsibleTrigger>

      <CollapsibleContent>
        <section className="flex flex-col gap-2 border-t border-separator px-4 py-3 text-xs">
          <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5">
            <dt className="text-ink-muted">Phase</dt>
            <dd data-field="phase" className="text-ink">
              {phaseLabel}
            </dd>
            <dt className="text-ink-muted">Round</dt>
            <dd data-field="round" className="font-mono tabular-nums text-ink">
              {formatRound(view)}
            </dd>
            <dt className="text-ink-muted">Obligations discharged</dt>
            <dd
              data-field="obligations"
              className="font-mono tabular-nums text-ink"
            >
              {formatObligations(view)}
            </dd>
            <dt className="text-ink-muted">Open findings</dt>
            <dd data-field="findings" className="text-ink">
              {formatFindings(view)}
            </dd>
            <dt className="text-ink-muted">Remaining limits</dt>
            <dd
              data-field="remaining-limits"
              className="font-mono tabular-nums text-ink"
            >
              {formatRemainingLimits(view)}
            </dd>
            <dt className="text-ink-muted">Last receipt</dt>
            <dd data-field="last-receipt" className="text-ink">
              {formatLastReceipt(view)}
            </dd>
          </dl>
        </section>

        {escalation && (
          <section
            data-slot="automatic-escalation"
            data-request-id={escalation.request_id}
            className="border-t border-separator px-4 py-3"
          >
            <ApprovalCard
              state={settledEscalations[escalation.request_id] ?? 'request'}
              title={escalation.summary}
              subtitle={`Escalation · ${escalation.cause}`}
              command={escalation.command}
              details={[
                { label: 'Request ID', value: escalation.request_id },
                ...(escalation.proposal_digest
                  ? [{ label: 'Proposal', value: escalation.proposal_digest }]
                  : []),
              ]}
              variant={escalation.risk === 'high' ? 'destructive' : 'default'}
              icon={<Icon.Approval aria-hidden />}
              className="max-w-full"
              allowOnceLabel="Allow once"
              denyLabel="Decline & wrap up"
              onAlwaysAllow={undefined}
              onAllowOnce={() => {
                setSettledEscalations((prev) => ({
                  ...prev,
                  [escalation.request_id]: 'running',
                }))
                void handleAction(() =>
                  controls.resolveEscalation.mutateAsync({
                    requestId: escalation.request_id,
                    decision: 'allow_once',
                  }),
                )
              }}
              onDeny={() => {
                setSettledEscalations((prev) => ({
                  ...prev,
                  [escalation.request_id]: 'denied',
                }))
                void handleAction(() =>
                  controls.resolveEscalation.mutateAsync({
                    requestId: escalation.request_id,
                    decision: 'deny',
                  }),
                )
              }}
            />
          </section>
        )}

        {view.finish_report && (
          <FinishReportSection report={view.finish_report} />
        )}

        <section
          data-slot="automatic-controls"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-separator px-4 py-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            {!terminal &&
              !isCancelling &&
              view.workflow_mode === 'automatic' && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-action="take-over"
                  disabled={controls.takeOver.isPending}
                  onClick={() =>
                    void handleAction(() => controls.takeOver.mutateAsync())
                  }
                >
                  Take over
                </Button>
              )}
            {view.phase === 'paused' && !isCancelling && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-action="resume-automatically"
                disabled={controls.resume.isPending}
                onClick={() =>
                  void handleAction(() => controls.resume.mutateAsync())
                }
              >
                Resume automatically
              </Button>
            )}
            {!terminal && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-action="stop"
                disabled={isCancelling || controls.stop.isPending}
                onClick={() =>
                  void handleAction(
                    () => controls.stop.mutateAsync('Stopped from Theorem UI'),
                    { markStop: true },
                  )
                }
              >
                {isCancelling ? 'Stop requested' : 'Stop'}
              </Button>
            )}
            {terminal && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-action="retry"
                disabled={controls.retry.isPending}
                onClick={() =>
                  void handleAction(() => controls.retry.mutateAsync(), {
                    isRetry: true,
                  })
                }
              >
                Retry
              </Button>
            )}
          </div>
          {actionError && (
            <p role="alert" className="text-xs text-error-ink">
              {actionError}
            </p>
          )}
        </section>
      </CollapsibleContent>
    </CollapsibleRoot>
  )
}

export const AutomaticRunPart: DataMessagePartComponent = ({ data }) => {
  const payload =
    data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  const runId = typeof payload.runId === 'string' ? payload.runId : ''
  const seed = readAutomaticRunView(payload.automatic ?? payload)
  if (!runId && !seed) return null
  return <AutomaticRunCard runId={runId || seed!.intent_id} seed={seed} />
}
