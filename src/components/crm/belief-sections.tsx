// SOURCING: SPEC §4, §6.1, §10 the panel's Why, History and Used in: what a belief rests on, what it was, and what used it; @tanstack/react-query over lib/theorem/memory; the ported Twenty Tag and SkeletonLine
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { describeError, hasStatus, theorem } from '@/lib/theorem/client'
import { organizationKey } from '@/lib/theorem/organization'
import type { OrganizationRead } from '@/lib/theorem/organization'
import { isUntitledTitle } from '@/lib/theorem/thread-title'
import { getBeliefHistory } from '@/lib/theorem/memory'
import type {
  BeliefActivityEntry,
  BeliefAssessmentView,
  BeliefContradiction,
  BeliefHistoryParams,
  BeliefJustification,
  BeliefUse,
} from '@/lib/theorem/memory'
import {
  describeSpeaker, describeMove, extractBeliefDates, formatDay } from './belief-model'
import { EpistemicStatusBadge } from './belief-status'
import { EvidenceSourceLink, SOURCE_LINK } from './evidence-source'
import { DraftRow, useSentDrafts } from './stale-drafts'
import type { DraftRecord } from './stale-drafts'
import { Link } from '@tanstack/react-router'
import { DetailsRow } from './twenty/details-row'
import { SkeletonLine } from './twenty/skeleton-line'
import { Tag } from './twenty/tag'

const JUSTIFICATION_WORDS: Record<BeliefJustification['status'], string> = {
  active: 'Supporting notes',
  undercut: 'Weakened',
  missing_premise: 'Missing a piece',
}

const CONTRADICTION_WORDS: Record<BeliefContradiction['kind'], string> = {
  contradicts: 'Says otherwise',
  undercuts: 'Weakens it',
  tension: 'Pulls the other way',
}

const USE_WORDS: Record<BeliefUse['targetKind'], string> = {
  draft: 'Draft',
  response: 'Response',
  task: 'Task',
  procedure: 'Procedure',
  tool: 'Tool',
}

export function WhyPanel({ assessment }: { assessment: BeliefAssessmentView }) {
  const [expanded, setExpanded] = useState(false)
  const visibleJustifications: readonly BeliefJustification[] = expanded
    ? assessment.justifications
    : assessment.justifications.slice(0, 1)

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {visibleJustifications.map((just) => (
        <div
          key={just.id}
          className="flex flex-col gap-1.5 border-b border-separator pb-2.5"
        >
          <span className="self-start">
            <Tag tone={just.status === 'active' ? 'teal' : 'ochre'}>
              {JUSTIFICATION_WORDS[just.status]}
            </Tag>
          </span>
          <ul className="flex flex-col gap-1.5">
            {just.premises.map((p) => (
              <li
                key={p.evidenceId}
                className="border-s-2 border-separator ps-2 text-ink-muted"
              >
                {p.quote && <p className="text-ink">“{p.quote}”</p>}
                <p>
                  <span className="first-letter:uppercase">
                    {describeSpeaker(p.speaker)}
                  </span>{' '}
                  ·{' '}
                  {p.source ? (
                    <EvidenceSourceLink source={p.source} />
                  ) : (
                    p.sourceRef
                  )}
                  {p.occurredAt ? ` · ${formatDay(p.occurredAt)}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {assessment.contradictions.length > 0 && (
        <div>
          <p className="font-medium text-ochre-ink">
            What points the other way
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
            ? 'Show less'
            : assessment.justifications.length === 2
              ? 'Show both sources'
              : `Show all ${assessment.justifications.length} sources`}
        </Button>
      )}
    </div>
  )
}

const USED_AT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

const usedAt = (iso: string) => {
  const time = Date.parse(iso)
  return Number.isNaN(time) ? iso : USED_AT.format(time)
}

/** How many uses are drawn, and so read, at a time. */
const USES_PAGE = 10

/**
 * The titles of the chats behind the uses on screen: from the thread list
 * already read where it has them, else read one by one. `gone` names those
 * that no longer exist or are not the person's to read.
 */
function useChats(uses: readonly BeliefUse[]) {
  const listed = new Map(
    (useQueryClient().getQueryData<OrganizationRead>(organizationKey)?.threads ?? []).map(
      (thread) => [thread.threadId, thread.title],
    ),
  )
  const ids = [...new Set(uses.flatMap((use) => use.threadId ?? []))]
  const unlisted = ids.filter((id) => !listed.has(id))
  const read = useQueries({
    queries: unlisted.map((threadId) => ({
      queryKey: ['theorem', 'memory', 'use-thread', threadId],
      queryFn: () => theorem().chat.threads.get({ threadId }),
      retry: false,
    })),
  })
  const titles = new Map<string, string>()
  const gone = new Set<string>()
  for (const id of ids) {
    const answer = read[unlisted.indexOf(id)]
    const title = listed.get(id) ?? answer?.data?.thread?.title
    if (title && !isUntitledTitle(title)) titles.set(id, title)
    if (answer?.error && hasStatus(answer.error, 403, 404)) gone.add(id)
  }
  return { titles, gone }
}

export function UsesPanel({
  uses,
  record,
  sentConfirmed = false,
  onDraftSent,
}: {
  uses: readonly BeliefUse[]
  /** The record the belief is bound to, so a new draft starts from it. */
  record?: DraftRecord
  /** Transient confirmation when a draft marked sent here disappears on refetch; carries no link or details. */
  sentConfirmed?: boolean
  onDraftSent?: () => void
}) {
  const [count, setCount] = useState(USES_PAGE)
  const sentDrafts = useSentDrafts()
  const shown = uses.slice(0, count)
  const { titles, gone } = useChats(shown)
  const hasVisibleSentDraft = shown.some(
    (use) =>
      use.targetKind === 'draft' &&
      (Boolean(use.sent) || sentDrafts.has(use.targetId)),
  )
  const showTransientSent = sentConfirmed && !hasVisibleSentDraft
  if (!uses.length) {
    return showTransientSent ? (
      <p role="status" className="text-xs text-ink-muted">
        Marked as sent
      </p>
    ) : (
      <p className="text-xs text-ink-muted">Nothing has used this yet.</p>
    )
  }
  // What a link is called: the chat and the time, numbered where two read alike.
  const about = shown.map((use) =>
    [titles.get(use.threadId ?? ''), usedAt(use.usedAt)].filter(Boolean).join(', '),
  )
  const named = about.map((words, index) =>
    about.filter((other) => other === words).length > 1
      ? `${words}, use ${about.slice(0, index + 1).filter((other) => other === words).length}`
      : words,
  )
  return (
    <div className="flex flex-col gap-2 text-xs">
      {showTransientSent && (
        <p role="status" className="text-ink-muted">
          Marked as sent
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {shown.map((use, index) => (
          <li
            key={use.useId}
            className="flex flex-col gap-1 border-b border-separator pb-2 last:border-b-0"
          >
            <div className="flex items-center justify-between gap-2">
              {use.targetKind === 'draft' ? (
                <DraftRow
                  draftId={use.targetId}
                  stale={use.stale}
                  sent={use.sent}
                  record={record}
                  onSent={onDraftSent}
                  named={use.title ?? 'this draft'}
                  label={use.title ? `Open draft: ${use.title}` : 'Open draft'}
                />
              ) : (
                <span className="font-medium text-ink">
                  {USE_WORDS[use.targetKind]}
                </span>
              )}
              {use.stale && use.targetKind !== 'draft' && (
                <Tag tone="ochre">Used an earlier version</Tag>
              )}
            </div>
            {use.threadId && titles.has(use.threadId) && (
              <p className="truncate text-ink">{titles.get(use.threadId)}</p>
            )}
            <p className="text-ink-muted">{use.summary}</p>
            {use.threadId && gone.has(use.threadId) && (
              <p className="text-ink-muted">This chat is no longer available.</p>
            )}
            {(use.threadId || use.runId) && (
              <p className="flex gap-3">
                {use.threadId && !gone.has(use.threadId) && (
                  <Link
                    to="/c/$threadId"
                    params={{ threadId: use.threadId }}
                    aria-label={`Open the chat: ${named[index]}`}
                    className={SOURCE_LINK}
                  >
                    Open the chat
                  </Link>
                )}
                {use.runId && (
                  <Link
                    to="/settings/observe/runs/$runId"
                    params={{ runId: use.runId }}
                    aria-label={`Open the run: ${named[index]}`}
                    className={SOURCE_LINK}
                  >
                    Open the run
                  </Link>
                )}
              </p>
            )}
            <span className="text-[11px] text-ink-faint tabular-nums">
              Used {usedAt(use.usedAt)} · version {use.revisionUsed} of this
              belief
              {use.targetRevision !== undefined &&
                ` · draft version ${use.targetRevision}`}
            </span>
          </li>
        ))}
        {uses.length > shown.length && (
          <li>
            <Button size="xs" variant="outline" onClick={() => setCount(count + USES_PAGE)}>
              Show {Math.min(USES_PAGE, uses.length - shown.length)} more
            </Button>
          </li>
        )}
      </ul>
    </div>
  )
}

function ReceiptLine({
  receipt,
  focused,
}: {
  receipt: BeliefActivityEntry
  /** The panel was opened from this entry. */
  focused: boolean
}) {
  const changed =
    receipt.priorValue !== undefined || receipt.nextValue !== undefined
  return (
    <li
      aria-current={focused || undefined}
      className="flex flex-col gap-0.5 border-b border-separator pb-2 last:border-b-0 aria-current:rounded-md aria-current:bg-selected aria-current:px-2 aria-current:py-1.5"
    >
      <span className="font-medium text-ink">{receipt.summary}</span>
      {changed && (
        <span className="text-ink-muted">
          {describeMove(receipt.priorValue, receipt.nextValue)}
        </span>
      )}
      <span className="text-[11px] text-ink-faint tabular-nums">
        {formatDay(receipt.recordedAt)}
      </span>
    </li>
  )
}

export function HistoryPanel({
  issueKey,
  cutoff,
  focus,
}: {
  issueKey: string
  cutoff: BeliefHistoryParams
  focus?: string
}) {
  const historyQuery = useQuery({
    queryKey: ['theorem', 'memory', 'belief-history', issueKey, cutoff],
    queryFn: () => getBeliefHistory(issueKey, cutoff),
    retry: false,
  })
  if (historyQuery.isPending)
    return <SkeletonLine label="Loading belief history" />
  if (historyQuery.error) {
    return (
      <div className="flex flex-col items-start gap-1.5">
        <p role="alert" className="text-xs text-error-ink">
          Could not load belief history: {describeError(historyQuery.error)}
        </p>
        <Button
          data-retry
          size="xs"
          variant="outline"
          onClick={() => void historyQuery.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  }
  const { episodes, receipts } = historyQuery.data
  if (!episodes.length && !receipts.length) {
    return <p className="text-xs text-ink-muted">No earlier values.</p>
  }
  return (
    <div className="flex flex-col gap-2 text-xs">
      <ol className="flex flex-col gap-2">
        {episodes.map((ep) => (
          <li
            key={ep.assessmentId}
            className="flex flex-col gap-1 border-b border-separator pb-2"
          >
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink">{ep.displayValue}</span>
              <EpistemicStatusBadge badge={ep.epistemicBadge} />
            </div>
            <p className="text-ink-muted tabular-nums">
              Applies from{' '}
              {ep.dates.validFrom ? formatDay(ep.dates.validFrom) : 'unknown'} ·
              Last changed {formatDay(ep.dates.lastChangedAt)}
            </p>
          </li>
        ))}
      </ol>
      {receipts.length > 0 && (
        <ol className="flex flex-col gap-2">
          {receipts.map((receipt) => (
            <ReceiptLine
              key={receipt.receiptId}
              receipt={receipt}
              focused={receipt.receiptId === focus}
            />
          ))}
        </ol>
      )}
    </div>
  )
}

/** The dates a belief has been through, each under its own name. */
export function DateRows({ assessment }: { assessment: BeliefAssessmentView }) {
  const dates = extractBeliefDates(assessment.dates)
  const rows = [
    ...dates.rows,
    ...(dates.reportedFormedAt
      ? [{ label: 'Reported formed', value: dates.reportedFormedAt }]
      : []),
  ]
  return (
    <dl className="flex flex-col">
      {rows.map((row) => (
        <DetailsRow key={row.label} label={row.label}>
          <span className="tabular-nums">
            {row.value.split(' to ').map(formatDay).join(' to ')}
          </span>
        </DetailsRow>
      ))}
    </dl>
  )
}
