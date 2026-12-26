// SOURCING: SPEC §4, §6.1, §10 shared Belief Inspector (What I think, Why, History, What used this, Try without) with two-time inspection controls (validOn / knownAt) and epistemic badge + calibration-only display rules
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CircleDashed,
  Clock,
  EyeOff,
  HelpCircle,
  User,
  XCircle,
} from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Input } from '@/components/coss/input'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/coss/tabs'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  explainTarget,
  getBeliefHistory,
  queryBeliefs,
} from '@/lib/theorem/memory'
import type {
  BeliefActivityEntry,
  BeliefAssessmentView,
  BeliefContradiction,
  BeliefHistoryParams,
  BeliefJustification,
  BeliefUse,
  EpistemicBadge,
} from '@/lib/theorem/memory'
import { useGenerativeModelsMode } from '@/lib/theorem/memory-session'
import { BeliefDecisionForm } from './belief-decision-form'
import {
  EPISTEMIC_BADGE_META,
  describeCutoff,
  extractBeliefDates,
  formatBeliefValue,
  formatConfidenceDisplay,
  isoToLocalInput,
  localInputToIso,
} from './belief-model'
import type { EpistemicIconKind } from './belief-model'
import { ForkCompare } from './fork-compare'
import { DocumentLink } from './made-links'

const BADGE_ICON: Record<EpistemicIconKind, typeof User> = {
  user: User,
  check: CheckCircle2,
  help: HelpCircle,
  alert: AlertTriangle,
  x: XCircle,
  dashed: CircleDashed,
  eye_off: EyeOff,
  clock: Clock,
}

export function EpistemicStatusBadge({ badge }: { badge: EpistemicBadge }) {
  const meta = EPISTEMIC_BADGE_META[badge]
  const IconComp = BADGE_ICON[meta.icon]
  return (
    <Badge variant={meta.variant} size="sm">
      <IconComp aria-hidden className="size-3" />
      {meta.label}
    </Badge>
  )
}

function ConfidenceSection({
  assessment,
}: {
  assessment: BeliefAssessmentView
}) {
  const conf = formatConfidenceDisplay(assessment)
  if (conf.calibrated) {
    return (
      <div className="rounded-md border border-separator bg-background p-2.5 text-xs">
        <p className="font-medium text-ink tabular-nums">
          Calibrated estimate: {conf.percentLabel}
        </p>
        <p className="text-ink-muted">
          Predicts: {conf.predicts} · Coverage: {conf.sampleCoverage} samples ·
          Calibrated {conf.calibratedAt} ({conf.modelVersion})
        </p>
      </div>
    )
  }
  return (
    <div className="rounded-md border border-separator bg-background p-2.5 text-xs">
      <p className="font-medium text-ink">
        Evidence strength: {conf.level} · {conf.independentSources} independent{' '}
        {conf.independentSources === 1 ? 'source' : 'sources'} ·{' '}
        {conf.counterexamples} counterexamples
      </p>
      <p className="text-ink-muted">
        {conf.summary} · Updated {conf.recency}
      </p>
    </div>
  )
}

function WhatIThinkPanel({
  assessment,
  canDecide,
}: {
  assessment: BeliefAssessmentView
  canDecide: boolean
}) {
  const dates = extractBeliefDates(assessment.dates)
  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink">
          {assessment.displayValue}
        </span>
        <EpistemicStatusBadge badge={assessment.epistemicBadge} />
        {dates.reconstructed && (
          <Badge variant="outline" size="sm">
            Reconstructed
          </Badge>
        )}
        {assessment.crmFieldRef?.stale && (
          <Badge variant="warning" size="sm">
            Stale field
          </Badge>
        )}
      </div>

      <ConfidenceSection assessment={assessment} />

      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-md border border-separator bg-background p-2.5 tabular-nums">
        {dates.rows.map((row) => (
          <div key={row.label}>
            <dt className="text-[11px] text-ink-muted">{row.label}</dt>
            <dd className="font-medium text-ink">{row.value}</dd>
          </div>
        ))}
        {dates.reportedFormedAt && (
          <div>
            <dt className="text-[11px] text-ink-muted">Reported formed</dt>
            <dd className="font-medium text-ink">{dates.reportedFormedAt}</dd>
          </div>
        )}
      </dl>

      {canDecide && <BeliefDecisionForm assessment={assessment} />}
    </div>
  )
}

const JUSTIFICATION_WORDS: Record<BeliefJustification['status'], string> = {
  active: 'Holds',
  undercut: 'Undercut',
  missing_premise: 'Missing a premise',
}

const CONTRADICTION_WORDS: Record<BeliefContradiction['kind'], string> = {
  contradicts: 'Contradicts',
  undercuts: 'Undercuts',
  tension: 'In tension',
}

const USE_WORDS: Record<BeliefUse['targetKind'], string> = {
  draft: 'Draft',
  response: 'Response',
  task: 'Task',
  procedure: 'Procedure',
  tool: 'Tool',
}

function WhyPanel({ assessment }: { assessment: BeliefAssessmentView }) {
  const [expanded, setExpanded] = useState(false)
  const visibleJustifications: readonly BeliefJustification[] = expanded
    ? assessment.justifications
    : assessment.justifications.slice(0, 1)

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {visibleJustifications.map((just) => (
        <div
          key={just.id}
          className="flex flex-col gap-1.5 rounded-md border border-separator bg-background p-2.5"
        >
          <Badge
            variant={just.status === 'active' ? 'success' : 'warning'}
            size="sm"
            className="self-start"
          >
            {JUSTIFICATION_WORDS[just.status]}
          </Badge>
          <ul className="flex flex-col gap-1.5">
            {just.premises.map((p) => (
              <li
                key={p.evidenceId}
                className="border-s-2 border-separator ps-2 text-ink-muted"
              >
                {p.quote && <p className="text-ink">“{p.quote}”</p>}
                <p>
                  {p.speaker} · {p.sourceRef}
                  {p.occurredAt ? ` · ${p.occurredAt}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {assessment.contradictions.length > 0 && (
        <div className="rounded-md border border-separator bg-background p-2.5">
          <p className="font-medium text-ochre-ink">
            Contradictions & undercutters
          </p>
          <ul className="mt-1 flex flex-col gap-1 text-ink-muted">
            {assessment.contradictions.map((c) => (
              <li key={c.evidenceId}>
                {CONTRADICTION_WORDS[c.kind]}: {c.summary}
              </li>
            ))}
          </ul>
        </div>
      )}

      {assessment.justifications.length > 1 && (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded
            ? 'Show shortest sufficient explanation'
            : `Show all ${assessment.justifications.length} justification paths`}
        </Button>
      )}
    </div>
  )
}

function UsesPanel({ uses }: { uses: readonly BeliefUse[] }) {
  if (!uses.length) {
    return (
      <p className="text-xs text-ink-muted">
        No recorded drafts, responses, or actions have used this belief yet.
      </p>
    )
  }
  return (
    <ul className="flex flex-col gap-2 text-xs">
      {uses.map((use) => (
        <li
          key={use.useId}
          className="flex flex-col gap-1 rounded-md border border-separator bg-background p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            {use.targetKind === 'draft' ? (
              <DocumentLink
                documentId={use.targetId}
                className="font-medium text-ink underline underline-offset-2"
              >
                Open draft
              </DocumentLink>
            ) : (
              <span className="font-medium text-ink">
                {USE_WORDS[use.targetKind]}
              </span>
            )}
            {use.stale && (
              <Badge variant="warning" size="sm">
                Stale · used an earlier version
              </Badge>
            )}
          </div>
          <p className="text-ink-muted">{use.summary}</p>
          <span className="text-[11px] text-ink-faint tabular-nums">
            Used {use.usedAt}
          </span>
        </li>
      ))}
    </ul>
  )
}

function ReceiptLine({ receipt }: { receipt: BeliefActivityEntry }) {
  const changed =
    receipt.priorValue !== undefined || receipt.nextValue !== undefined
  return (
    <li className="flex flex-col gap-0.5 rounded-md border border-separator bg-background p-2.5">
      <span className="font-medium text-ink">{receipt.summary}</span>
      {changed && (
        <span className="text-ink-muted">
          {formatBeliefValue(receipt.priorValue)} →{' '}
          {formatBeliefValue(receipt.nextValue)}
        </span>
      )}
      <span className="text-[11px] text-ink-faint tabular-nums">
        {receipt.recordedAt}
      </span>
    </li>
  )
}

function HistoryPanel({
  issueKey,
  cutoff,
}: {
  issueKey: string
  cutoff: BeliefHistoryParams
}) {
  const historyQuery = useQuery({
    queryKey: ['theorem', 'memory', 'belief-history', issueKey, cutoff],
    queryFn: () => getBeliefHistory(issueKey, cutoff),
    retry: false,
  })
  if (historyQuery.isPending)
    return <p className="text-xs text-ink-muted">Loading belief history…</p>
  if (historyQuery.error) {
    return (
      <p role="alert" className="text-xs text-error-ink">
        Could not load belief history: {describeError(historyQuery.error)}
      </p>
    )
  }
  const { episodes, receipts } = historyQuery.data
  if (!episodes.length && !receipts.length) {
    return (
      <p className="text-xs text-ink-muted">
        No prior belief episodes recorded.
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2 text-xs">
      <ol className="flex flex-col gap-2">
        {episodes.map((ep) => (
          <li
            key={ep.assessmentId}
            className="flex flex-col gap-1 rounded-md border border-separator bg-background p-2.5"
          >
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink">{ep.displayValue}</span>
              <EpistemicStatusBadge badge={ep.epistemicBadge} />
            </div>
            <p className="text-ink-muted tabular-nums">
              Applies from {ep.dates.validFrom ?? 'unknown'} · Last changed{' '}
              {ep.dates.lastChangedAt}
            </p>
          </li>
        ))}
      </ol>
      {receipts.length > 0 && (
        <ol className="flex flex-col gap-2">
          {receipts.map((receipt) => (
            <ReceiptLine key={receipt.receiptId} receipt={receipt} />
          ))}
        </ol>
      )}
    </div>
  )
}

function TwoTimeControls({
  validOn,
  knownAt,
  onValidOnChange,
  onKnownAtChange,
}: {
  validOn: string
  knownAt: string
  onValidOnChange: (next: string) => void
  onKnownAtChange: (next: string) => void
}) {
  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-separator pb-2.5 text-xs">
      <label className="flex flex-col gap-1">
        <span className="flex items-center gap-1 text-[11px] text-ink-muted">
          <Calendar aria-hidden className="size-3" />
          Applies on
        </span>
        <Input
          size="sm"
          type="date"
          aria-label="Applies on"
          className="w-36"
          value={validOn}
          onChange={(e) => onValidOnChange(e.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="flex items-center gap-1 text-[11px] text-ink-muted">
          <Clock aria-hidden className="size-3" />
          Known as of
        </span>
        <Input
          size="sm"
          type="datetime-local"
          aria-label="Known as of"
          className="w-48"
          value={isoToLocalInput(knownAt)}
          onChange={(e) => onKnownAtChange(localInputToIso(e.target.value))}
        />
      </label>
      {(validOn || knownAt) && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            onValidOnChange('')
            onKnownAtChange('')
          }}
        >
          Reset to now
        </Button>
      )}
    </div>
  )
}

function InspectorTabs({
  assessment,
  cutoff,
  activeThreadKey,
}: {
  assessment: BeliefAssessmentView
  cutoff: BeliefHistoryParams
  activeThreadKey?: string
}) {
  const canDecide = !cutoff.validOn && !cutoff.knownAt
  return (
    <Tabs defaultValue="think" className="gap-2.5">
      <TabsList variant="underline">
        <TabsTab value="think">What I think</TabsTab>
        <TabsTab value="why">Why</TabsTab>
        <TabsTab value="history">History</TabsTab>
        <TabsTab value="used">What used this</TabsTab>
        <TabsTab value="fork">Try without</TabsTab>
      </TabsList>
      <TabsPanel value="think">
        <WhatIThinkPanel assessment={assessment} canDecide={canDecide} />
      </TabsPanel>
      <TabsPanel value="why">
        <WhyPanel assessment={assessment} />
      </TabsPanel>
      <TabsPanel value="history">
        <HistoryPanel issueKey={assessment.issueKey} cutoff={cutoff} />
      </TabsPanel>
      <TabsPanel value="used">
        <UsesPanel uses={assessment.uses} />
      </TabsPanel>
      <TabsPanel value="fork">
        <ForkCompare
          defaultExcludeIssueKey={assessment.issueKey}
          activeThreadKey={activeThreadKey}
        />
      </TabsPanel>
    </Tabs>
  )
}

/** What the inspector can honestly show: a cutoff answer is never replaced by today's belief. */
type InspectorView =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'unknown' }
  | { kind: 'none' }
  | { kind: 'belief'; assessment: BeliefAssessmentView }

function resolveInspectorView(
  cutoffActive: boolean,
  query: {
    isPending: boolean
    error: unknown
    data: { beliefs: BeliefAssessmentView[] } | undefined
  },
  initial: BeliefAssessmentView | undefined,
): InspectorView {
  if (query.error) return { kind: 'failed', error: query.error }
  const queried = query.data?.beliefs[0]
  if (cutoffActive) {
    if (query.isPending) return { kind: 'loading' }
    return queried ? { kind: 'belief', assessment: queried } : { kind: 'unknown' }
  }
  const assessment = queried ?? initial
  if (assessment) return { kind: 'belief', assessment }
  return query.isPending ? { kind: 'loading' } : { kind: 'none' }
}

function UnknownAtCutoff({ cutoff }: { cutoff: string }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-1.5 rounded-md border border-separator bg-background p-2.5 text-xs"
    >
      <div className="flex items-center gap-2">
        <EpistemicStatusBadge badge="unknown" />
        <span className="font-medium text-ink">
          Unknown at the selected time cutoff
        </span>
      </div>
      <p className="text-ink-muted">No eligible belief existed. {cutoff}</p>
    </div>
  )
}

function InspectorBody({
  view,
  cutoff,
  activeThreadKey,
}: {
  view: InspectorView
  cutoff: BeliefHistoryParams
  activeThreadKey?: string
}) {
  switch (view.kind) {
    case 'failed':
      return (
        <p role="alert" className="text-xs text-error-ink">
          Could not load this belief: {describeError(view.error)}
        </p>
      )
    case 'unknown':
      return (
        <UnknownAtCutoff
          cutoff={describeCutoff(cutoff.validOn ?? '', cutoff.knownAt ?? '')}
        />
      )
    case 'belief':
      return (
        <InspectorTabs
          assessment={view.assessment}
          cutoff={cutoff}
          activeThreadKey={activeThreadKey}
        />
      )
    default:
      return (
        <p className="text-xs text-ink-muted">
          {view.kind === 'loading'
            ? 'Loading belief provenance…'
            : 'No belief assessment recorded for this selection.'}
        </p>
      )
  }
}

function AwaitingProcessor() {
  const disabled = useGenerativeModelsMode((s) => s.disabled)
  const pending = useGenerativeModelsMode((s) => s.pending)
  if (!disabled || !pending.length) return null
  return (
    <p className="text-xs text-ochre-ink">
      Awaiting processor (models disabled): {pending.join(' · ')}
    </p>
  )
}

export function BeliefInspector({
  recordId,
  field,
  initialAssessment,
  defaultValidOn = '',
  defaultKnownAt = '',
  activeThreadKey,
}: {
  recordId?: string
  field?: string
  initialAssessment?: BeliefAssessmentView
  defaultValidOn?: string
  defaultKnownAt?: string
  activeThreadKey?: string
}) {
  const [validOn, setValidOn] = useState(defaultValidOn)
  const [knownAt, setKnownAt] = useState(defaultKnownAt)
  const cutoffActive = Boolean(validOn || knownAt)

  const beliefQuery = useQuery({
    queryKey: [
      'theorem',
      'memory',
      'beliefs',
      recordId,
      field,
      validOn,
      knownAt,
    ],
    queryFn: () =>
      queryBeliefs({
        recordId,
        field,
        validOn: validOn || undefined,
        knownAt: knownAt || undefined,
      }),
    enabled: Boolean(recordId || cutoffActive),
    retry: false,
  })

  const view = resolveInspectorView(cutoffActive, beliefQuery, initialAssessment)
  const cutoff: BeliefHistoryParams = {
    validOn: validOn || undefined,
    knownAt: knownAt || undefined,
  }

  return (
    <section
      aria-label="Belief inspector"
      className="flex flex-col gap-3 rounded-lg border border-separator bg-raised p-3.5"
    >
      <TwoTimeControls
        validOn={validOn}
        knownAt={knownAt}
        onValidOnChange={setValidOn}
        onKnownAtChange={setKnownAt}
      />
      {cutoffActive && (
        <p className="text-xs font-medium text-ink">
          {describeCutoff(validOn, knownAt)}
        </p>
      )}
      <AwaitingProcessor />
      <InspectorBody
        view={view}
        cutoff={cutoff}
        activeThreadKey={activeThreadKey}
      />
    </section>
  )
}

/** The inspector for one belief named by its issue, as an activity entry names it. */
export function IssueBeliefInspector({ issueKey }: { issueKey: string }) {
  const explained = useQuery({
    queryKey: ['theorem', 'memory', 'explain', issueKey],
    queryFn: () => explainTarget(issueKey),
    retry: false,
  })
  if (explained.error) {
    return (
      <p role="alert" className="text-xs text-error-ink">
        Could not load this belief: {describeError(explained.error)}
      </p>
    )
  }
  if (!explained.data) {
    return <p className="text-xs text-ink-muted">Loading belief provenance…</p>
  }
  const ref = explained.data.crmFieldRef
  return (
    <BeliefInspector
      recordId={ref?.recordId}
      field={ref?.field}
      initialAssessment={explained.data}
    />
  )
}
