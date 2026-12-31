// SOURCING: Twenty's record side panel as ./side-panel draws it for the Index: the value, its state and one sentence, label and value rows (the ported Twenty DetailsRow), then Why, History and Used in as sections that open in place (coss Collapsible); ./belief-menu; the ported InlineBanner and SkeletonLine; @tanstack/react-query over lib/theorem/memory
import { useOnline } from './use-online'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import {
  Box,
  ChevronRight,
  CloudOff,
  Gauge,
  History,
  Layers,
  User,
} from 'lucide-react'
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsiblePrimitive,
} from '@/components/coss/collapsible'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError, hasStatus } from '@/lib/theorem/client'
import { explainTarget, queryBeliefs } from '@/lib/theorem/memory'
import type {
  BeliefAssessmentView,
  BeliefHistoryParams,
} from '@/lib/theorem/memory'
import { useMemorySettings } from '@/lib/theorem/memory-settings'
import { BeliefMenu } from './belief-menu'
import {
  describeScope,
  describeCutoff,
  formatConfidenceDisplay,
  formatDay,
  sourceSentence,
} from './belief-model'
import { DateRows, HistoryPanel, UsesPanel, WhyPanel } from './belief-sections'
import { EpistemicStatusBadge } from './belief-status'
import { hold, useHeld } from './held-state'
import { RecordLink } from './context-manifest-part'
import { CorrectValue, ReviewAnswer } from './review-decisions'
import { RequestQuestion } from './review-request'
import { useReviews } from './review-view'
import { SidePanel } from './side-panel'
import { DetailsRow } from './twenty/details-row'
import { InlineBanner } from './twenty/inline-banner'
import { SkeletonLine } from './twenty/skeleton-line'
import { Tag } from './twenty/tag'

/** A field key or predicate in words: `due_on` is "Due on". */
export const predicateWords = (predicate: string) => {
  // `style:` files a predicate; it is not part of its name.
  const spaced = predicate.replace(/^style:/, '').replaceAll('_', ' ')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** A belief's predicate by the server's name for it, else in words. */
export const predicateName = (of: { predicate: string; predicateLabel?: string }) =>
  of.predicateLabel || predicateWords(of.predicate)

/** What a past day is read with: what was known by then, or all of it. */
type Reading = 'then' | 'now'

const READINGS: ReadonlyArray<[Reading, string]> = [
  ['then', 'What Theorem knew then'],
  ['now', 'What it knows now'],
]

/** What the person has open in the panel. */
interface Open {
  day: string
  reading: Reading
  sections: readonly string[]
  /** The history entry the panel was opened from. */
  receiptId?: string
  /** Transient confirmation after marking a draft sent in this panel's present view; carries no link or use data. */
  draftSent?: boolean
}

const CLOSED: Open = { day: '', reading: 'then', sections: [] }

/** The key the panel's open state is held under. */
export const beliefHeldKey = (issueKey: string) => `belief:${issueKey}`

/** Has the panel open on the history entry a Timeline event names. */
export const openOnReceipt = (issueKey: string, receiptId: string) =>
  hold<Open>(beliefHeldKey(issueKey), {
    ...CLOSED,
    sections: ['History'],
    receiptId,
  })

/** The whole of the chosen local day, read as asked. */
const cutoffFor = (day: string, reading: Reading): BeliefHistoryParams => {
  if (!day) return {}
  if (reading === 'now') return { validOn: day }
  return {
    validOn: day,
    knownAt: new Date(`${day}T23:59:59.999`).toISOString(),
  }
}

function Section({
  title,
  open,
  onOpenChange,
  children,
}: {
  title: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  return (
    <Collapsible
      className="border-t border-separator"
      open={open}
      onOpenChange={onOpenChange}
    >
      <CollapsiblePrimitive.Trigger className="group flex w-full items-center gap-1.5 px-4 py-2.5 text-[13px] font-medium text-ink outline-none hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus">
        <ChevronRight
          aria-hidden
          className="size-3.5 text-ink-muted group-data-panel-open:rotate-90"
        />
        {title}
      </CollapsiblePrimitive.Trigger>
      <CollapsiblePanel>
        <div className="flex flex-col gap-3 px-4 pt-1 pb-4">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  )
}

function Strength({ assessment }: { assessment: BeliefAssessmentView }) {
  const conf = formatConfidenceDisplay(assessment)
  return conf.calibrated ? (
    <span className="tabular-nums">
      Calibrated estimate: {conf.percentLabel} · Predicts: {conf.predicts} ·
      Coverage: {conf.sampleCoverage} samples · Calibrated {conf.calibratedAt} (
      {conf.modelVersion})
    </span>
  ) : (
    <span>
      {conf.level}, {conf.independentSources} independent{' '}
      {conf.independentSources === 1 ? 'source' : 'sources'},{' '}
      {conf.counterexamples}{' '}
      {conf.counterexamples === 1 ? 'counterexample' : 'counterexamples'}
    </span>
  )
}

/** The value, its state, where it came from, and its rows. */
function Value({ assessment }: { assessment: BeliefAssessmentView }) {
  const ref = assessment.crmFieldRef
  if (assessment.epistemicBadge === 'withheld')
    return (
      <div className="flex flex-col items-start gap-2 px-4 pt-4 pb-3">
        <EpistemicStatusBadge badge="withheld" />
        <p className="text-[13px] text-ink-muted">
          Kept out by your current privacy or scope permissions.
        </p>
      </div>
    )
  return (
    <div className="flex flex-col gap-2 px-4 pt-4 pb-3">
      <h2 className="text-lg font-medium text-ink">
        {assessment.displayValue}
      </h2>
      <div className="flex flex-wrap items-center gap-1.5">
        <EpistemicStatusBadge badge={assessment.epistemicBadge} />
        {assessment.dates.reconstructedAt && (
          <Tag variant="outline">Reconstructed</Tag>
        )}
        {ref?.stale && (
          <Tag tone="ochre">
            Out of date since {formatDay(assessment.dates.lastChangedAt)}
          </Tag>
        )}
      </div>
      <p className="text-[13px] text-ink-muted">{sourceSentence(assessment)}</p>
      <dl className="flex flex-col">
        {ref && (
          <DetailsRow label="About" startIcon={<User />}>
            <RecordLink
              type={undefined}
              typeName={ref.objectType}
              recordId={ref.recordId}
            >
              {`Open ${ref.objectType.toLowerCase()}`}
            </RecordLink>
          </DetailsRow>
        )}
        <DetailsRow label="Scope" startIcon={<Layers />}>
          {describeScope(assessment.scope)}
        </DetailsRow>
        {assessment.dates.validFrom && (
          <DetailsRow label="Applies since" startIcon={<Box />}>
            {formatDay(assessment.dates.validFrom)}
          </DetailsRow>
        )}
        <DetailsRow label="Changed" startIcon={<History />}>
          {formatDay(assessment.dates.lastChangedAt)}
        </DetailsRow>
        <DetailsRow label="Evidence" startIcon={<Gauge />}>
          <Strength assessment={assessment} />
        </DetailsRow>
      </dl>
    </div>
  )
}

function AwaitingProcessor() {
  const settings = useMemorySettings().data
  const pending = settings?.pendingAnalyses ?? []
  if (!settings?.generativeModelsDisabled || !pending.length) return null
  return (
    <p className="px-4 pb-2 text-xs text-ochre-ink">
      Waiting for a model:{' '}
      {pending.map((analysis) => analysis.label).join(' · ')}
    </p>
  )
}

/** What a read of an issue's beliefs is asked by: its record field, else what it is about. */
const askedBy = (now: BeliefAssessmentView) =>
  now.crmFieldRef
    ? { recordId: now.crmFieldRef.recordId, field: now.crmFieldRef.field }
    : { subject: now.subjectId, predicate: now.predicate }

/** The belief as it stood at the end of the chosen day. */
function useAsOf(
  issueKey: string,
  { day, reading }: Open,
  now: BeliefAssessmentView | undefined,
) {
  const cutoff = cutoffFor(day, reading)
  const then = useQuery({
    queryKey: ['theorem', 'memory', 'as-of', issueKey, cutoff],
    queryFn: () => queryBeliefs({ ...askedBy(now!), ...cutoff }),
    enabled: Boolean(day && now),
    retry: false,
  })
  return { then, cutoff }
}

/** Every value accepted for the issue now, besides the one shown. */
function useAlsoHeld(now: BeliefAssessmentView | undefined, day: string) {
  const held = useQuery({
    queryKey: ['theorem', 'memory', 'held', now?.issueKey],
    queryFn: () => queryBeliefs(askedBy(now!)),
    enabled: Boolean(!day && now),
    retry: false,
  })
  return (
    held.data?.beliefs?.filter(
      (belief) =>
        belief.issueKey === now?.issueKey &&
        belief.assessmentId !== now.assessmentId,
    ) ?? []
  )
}

/** A day's answer, never replaced by today's; every value held is shown. */
function readThen(issueKey: string, then: ReturnType<typeof useAsOf>['then']) {
  const [shown, ...others] =
    then.data?.beliefs.filter((belief) => belief.issueKey === issueKey) ?? []
  return { shown, others, error: then.error, loading: then.isPending }
}

function usePanelBelief(issueKey: string, asked: Open) {
  const { day } = asked
  const explained = useQuery({
    queryKey: ['theorem', 'memory', 'explain', issueKey],
    queryFn: () => explainTarget(issueKey),
    retry: false,
  })
  const reviews = useReviews()
  const question = reviews.data?.find((item) => item.issueKey === issueKey)
  // The question carries the belief too, for when the explanation is not here yet.
  const now = explained.data?.issueKey
    ? explained.data
    : question?.currentAssessment
  const { then, cutoff } = useAsOf(issueKey, asked, now)
  const alsoHeld = useAlsoHeld(now, day)
  const read = day
    ? readThen(issueKey, then)
    : {
        shown: now,
        others: alsoHeld,
        error: explained.error,
        loading: !now && explained.isPending,
      }
  const retry = () => void (day ? then.refetch() : explained.refetch())
  // Whether no question is open is only known once the questions have been read.
  const asking = reviews.isPending
  return { now, question, asking, cutoff, retry, ...read }
}

type PanelBelief = ReturnType<typeof usePanelBelief>

function PanelNotices({
  day,
  cutoff,
  error,
  onNow,
  onRetry,
}: {
  day: string
  cutoff: BeliefHistoryParams
  error: unknown
  onNow: () => void
  onRetry: () => void
}) {
  const online = useOnline()
  return (
    <div className="flex flex-col gap-2 px-4 pt-3 empty:hidden">
      {!online && (
        <InlineBanner icon={<CloudOff />} tone="attention">
          You are offline. Showing what was read last.
        </InlineBanner>
      )}
      {day && (
        <InlineBanner
          icon={<History />}
          action={
            <Button size="xs" variant="outline" onClick={onNow}>
              Back to now
            </Button>
          }
        >
          {describeCutoff(cutoff.validOn!, cutoff.knownAt)}
        </InlineBanner>
      )}
      {Boolean(error) && (
        <InlineBanner
          tone="error"
          action={
            <Button data-retry size="xs" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          }
        >
          {/* A belief's key has bars in it, and says nothing to a person. */}
          {hasStatus(error, 404) && describeError(error).includes('|')
            ? 'That belief is no longer here.'
            : `Could not load this belief: ${describeError(error)}`}
        </InlineBanner>
      )}
    </div>
  )
}

/** The further values held for the same thing, each with what it rests on. */
function OtherValues({
  shown,
  others,
  day,
}: {
  shown: BeliefAssessmentView
  others: readonly BeliefAssessmentView[]
  day: string
}) {
  if (!others.length) return null
  return (
    <div className="flex flex-col gap-1.5 px-4 pb-3">
      {/* A past day is read only, so nothing there is about to change. */}
      {!day && (
        <p className="text-xs text-ink-muted">
          A change here affects {shown.displayValue}.
        </p>
      )}
      <ul aria-label="Other values held" className="flex flex-col gap-1.5">
        {others.map((other) => (
          <li key={other.assessmentId} className="flex flex-col">
            <span className="text-[13px] text-ink">
              Also {other.displayValue}
            </span>
            <span className="text-xs text-ink-muted">
              {sourceSentence(other)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The value, or why there is none to show yet. */
function Shown({ belief, day }: { belief: PanelBelief; day: string }) {
  const { shown, others, loading, error } = belief
  if (shown)
    return (
      <>
        <Value assessment={shown} />
        <OtherValues shown={shown} others={others} day={day} />
      </>
    )
  if (loading)
    return (
      <div className="px-4 py-4">
        <SkeletonLine label="Loading belief" />
      </div>
    )
  if (!day || error) return null
  return (
    <div role="status" className="flex flex-col items-start gap-2 px-4 py-4">
      <EpistemicStatusBadge badge="unknown" />
      <p className="text-[13px] text-ink">
        Unknown on {formatDay(day)}: no belief existed yet.
      </p>
    </div>
  )
}

function OpenQuestion({ item }: { item: PanelBelief['question'] }) {
  if (!item) return null
  const meta = [
    item.evidenceSummary,
    item.optional
      ? 'Optional · nothing waiting on this yet'
      : item.whyNow
        ? `Why now: ${item.whyNow}`
        : undefined,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="flex flex-col gap-2 border-t border-separator px-4 py-3">
      <p className="text-[13px] font-medium text-ink">{item.prompt}</p>
      {meta && (
        <p className="text-xs wrap-anywhere text-ink-muted">{meta}</p>
      )}
      {item.request ? (
        <RequestQuestion key={item.currentAssessment.revision} item={item} />
      ) : (
        <ReviewAnswer key={item.currentAssessment.revision} item={item} />
      )}
    </div>
  )
}

function Sections({
  issueKey,
  belief,
  asked,
  onChange,
}: {
  issueKey: string
  belief: PanelBelief
  asked: Open
  onChange: (next: Partial<Open>) => void
}) {
  const { shown, cutoff } = belief
  const section = (title: string) => ({
    title,
    open: asked.sections.includes(title),
    onOpenChange: (open: boolean) =>
      onChange({
        sections: open
          ? [...asked.sections, title]
          : asked.sections.filter((other) => other !== title),
      }),
  })
  return (
    <>
      <Section {...section('Why')}>
        {shown ? (
          <WhyPanel assessment={shown} />
        ) : (
          <p className="text-xs text-ink-muted">Nothing to rest on then.</p>
        )}
      </Section>
      <Section {...section('History')}>
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          As of
          <Input
            size="sm"
            type="date"
            aria-label="As of"
            className="w-40"
            value={asked.day}
            onChange={(e) => onChange({ day: e.target.value })}
          />
        </label>
        {asked.day && (
          <div
            role="group"
            aria-label="Read that day with"
            className="flex flex-wrap gap-1"
          >
            {READINGS.map(([reading, label]) => (
              <Button
                key={reading}
                size="xs"
                variant={asked.reading === reading ? 'secondary' : 'ghost'}
                aria-pressed={asked.reading === reading}
                onClick={() => onChange({ reading })}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
        {shown && <DateRows assessment={shown} />}
        <HistoryPanel
          issueKey={issueKey}
          cutoff={cutoff}
          focus={asked.receiptId}
        />
      </Section>
      <Section {...section('Used in')}>
        <UsesPanel
          uses={shown?.uses ?? []}
          record={shown?.crmFieldRef ?? undefined}
          sentConfirmed={!asked.day && Boolean(asked.draftSent)}
          onDraftSent={
            !asked.day ? () => onChange({ draftSent: true }) : undefined
          }
        />
      </Section>
    </>
  )
}

export function BeliefPanel({
  issueKey,
  onClose,
  className,
}: {
  issueKey: string
  onClose: () => void
  className?: string
}) {
  const [asked, setAsked] = useHeld(beliefHeldKey(issueKey), CLOSED)
  const router = useRouter()
  useEffect(() => {
    const atMount = router.state.location.href
    return () => {
      // Viewport reflow remounts the panel at the same URL; navigating away
      // clears the transient sent confirmation so returning shows server state only.
      queueMicrotask(() => {
        if (router.state.location.href !== atMount) {
          setAsked((current) =>
            current.draftSent ? { ...current, draftSent: undefined } : current,
          )
        }
      })
    }
  }, [issueKey, router, setAsked])
  const change = (next: Partial<Open>) =>
    setAsked((current) => ({
      ...current,
      ...next,
      ...('day' in next ? { draftSent: undefined } : {}),
    }))
  const { day } = asked
  const belief = usePanelBelief(issueKey, asked)
  const { now, question, cutoff, error } = belief
  const kind = now ? predicateName(now) : 'Belief'
  // A past day is read only: nothing is answered or changed from it.
  const present = !day
  return (
    <SidePanel
      item={`belief:${issueKey}`}
      kind={kind}
      label={`Belief: ${kind}`}
      onClose={onClose}
      className={className}
      actions={now && present && <BeliefMenu assessment={now} />}
    >
      <PanelNotices
        day={day}
        cutoff={cutoff}
        error={error}
        onNow={() => change({ day: '' })}
        onRetry={belief.retry}
      />
      <Shown belief={belief} day={day} />
      <AwaitingProcessor />
      <OpenQuestion item={present ? question : undefined} />
      {present && now && !question && !belief.asking && !now.crmFieldRef && (
        <CorrectValue key={now.issueKey} assessment={now} />
      )}
      {now && (
        <Sections
          issueKey={issueKey}
          belief={belief}
          asked={asked}
          onChange={change}
        />
      )}
    </SidePanel>
  )
}
