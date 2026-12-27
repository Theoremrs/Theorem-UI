// SOURCING: SPEC §6.2 open Discovery inquiry over lib/theorem/memory, asked from the Index's own search field and answered in its side panel (./side-panel); @tanstack/react-query; the ported Twenty Tag
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError, hasStatus } from '@/lib/theorem/client'
import { runDiscoveryQuery } from '@/lib/theorem/memory'
import type {
  DiscoveryDependentIssue,
  DiscoveryQueryResponse,
} from '@/lib/theorem/memory'
import { EvidenceSourceLink } from './evidence-source'
import { formatDay } from './belief-model'
import { predicateWords } from './belief-panel'
import { useMemoryNavigate } from './navigation'
import { NEW_EXPLORATION, useExplorations } from './exploration-store'
import { SidePanel } from './side-panel'
import { Chip } from './twenty/chip'
import { Tag } from './twenty/tag'
import type { TagTone } from './twenty/tag'

const DEPENDENT_OUTCOME_LABEL: Record<
  DiscoveryDependentIssue['outcomeWithoutScope'],
  { label: string; tone: TagTone }
> = {
  lost_support: { label: 'Lost support', tone: 'error' },
  unchanged: { label: 'Unchanged', tone: 'neutral' },
  newly_unresolved: { label: 'Newly unresolved', tone: 'ochre' },
}

const DISCOVERY_KIND_LABEL: Record<DiscoveryQueryResponse['kind'], string> = {
  direct_evidence: 'Direct evidence',
  conjecture: 'A guess',
  abstain: 'Not enough evidence',
  comparison: 'Comparison',
  dependency_audit: 'What depends on this',
}

function DependentIssuesList({
  issues,
}: {
  issues: readonly DiscoveryDependentIssue[] | undefined
}) {
  const { openBelief } = useMemoryNavigate()
  if (!issues?.length) return null
  return (
    <div className="flex flex-col gap-1 border-t border-separator pt-2">
      <p className="font-medium text-ink">What rests on this</p>
      <ul className="flex flex-col gap-1">
        {issues.map((dep) => {
          const meta = DEPENDENT_OUTCOME_LABEL[dep.outcomeWithoutScope]
          return (
            <li
              key={dep.issueKey}
              className="flex flex-wrap items-center gap-2 text-ink-muted"
            >
              <button
                type="button"
                onClick={() => openBelief(dep.issueKey)}
                className="rounded-sm font-medium text-ink underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-focus"
              >
                {predicateWords(dep.predicate)}
              </button>
              <Tag tone={meta.tone}>{meta.label}</Tag>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** The answer's sources as chips; choosing one shows what it said. */
function Citations({
  citations,
}: {
  citations: DiscoveryQueryResponse['citations']
}) {
  const [openId, setOpenId] = useState<string>()
  const open = citations.find((c) => c.evidenceId === openId)
  if (!citations.length) return null
  return (
    <>
      <ul aria-label="Sources" className="flex flex-wrap gap-1.5">
        {citations.map((c, index) => (
          <li key={c.evidenceId} className="max-w-full">
            <button
              type="button"
              aria-expanded={c.evidenceId === openId}
              onClick={() =>
                setOpenId((prev) =>
                  prev === c.evidenceId ? undefined : c.evidenceId,
                )
              }
              // The chip names the source; what was said is behind it.
              className="max-w-full rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-focus"
            >
              <Chip
                variant="outline"
                endElement={
                  c.occurredAt && (
                    <span className="shrink-0 text-ink-muted tabular-nums">
                      {formatDay(c.occurredAt)}
                    </span>
                  )
                }
              >
                {c.source?.label ?? `Source ${index + 1}`}
              </Chip>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <blockquote className="border-s-2 border-separator ps-2 text-ink">
          “{open.quote}”
          {open.source && (
            <span className="block text-ink-muted">
              <EvidenceSourceLink source={open.source} />
            </span>
          )}
        </blockquote>
      )}
    </>
  )
}

function DiscoveryResultView({ result }: { result: DiscoveryQueryResponse }) {
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Tag variant="outline">{DISCOVERY_KIND_LABEL[result.kind]}</Tag>
        {result.coveredInterval && (
          <span className="text-ink-muted tabular-nums">
            Covered: {formatDay(result.coveredInterval.start)} –{' '}
            {formatDay(result.coveredInterval.end)}
          </span>
        )}
      </div>
      <p className="text-[13px] leading-5 text-ink">{result.answer}</p>
      {result.missingContexts.length > 0 && (
        <p className="text-ink-muted">
          Not covered: {result.missingContexts.join(', ')}
        </p>
      )}
      <Citations citations={result.citations} />
      {result.counterexamples.length > 0 && (
        <div className="text-ink-muted">
          <span className="font-medium text-ink">Counterexamples: </span>
          {result.counterexamples.join(' · ')}
        </div>
      )}
      {result.rivalExplanations.length > 0 && (
        <p className="text-ink-muted">
          Other explanations: {result.rivalExplanations.join(' · ')}
        </p>
      )}
      {result.suggestedExperiment && (
        <p className="text-ink">
          Something to try: {result.suggestedExperiment}
        </p>
      )}
      <DependentIssuesList issues={result.dependentIssues} />
    </div>
  )
}

export function DiscoveryPanel({
  explorationId,
  projectId,
  onClose,
  className,
}: {
  explorationId: string
  projectId?: string
  onClose: () => void
  className?: string
}) {
  const { question, temporary, result } = useExplorations(
    (state) => state.byId[explorationId] ?? NEW_EXPLORATION,
  )
  const change = (patch: Partial<typeof NEW_EXPLORATION>) =>
    useExplorations.getState().update(explorationId, patch)
  const query = useMutation({
    mutationFn: () =>
      runDiscoveryQuery({
        question: question.trim(),
        projectId,
        temporaryExploration: temporary,
      }),
    onSuccess: (answer) => change({ result: answer }),
  })
  return (
    <SidePanel
      item="ask"
      kind="Your history"
      label="Ask about your history"
      onClose={onClose}
      className={className}
    >
      <div className="flex flex-col gap-3 px-4 py-4 text-xs">
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (question.trim()) query.mutate()
          }}
        >
          <Input
            size="sm"
            placeholder="e.g. Which assumptions about me depend on one project?"
            aria-label="Discovery question"
            data-autofocus={question ? undefined : true}
            className="min-w-56 flex-1"
            value={question}
            onChange={(e) => change({ question: e.target.value })}
          />
          <Button
            size="sm"
            type="submit"
            disabled={!question.trim() || query.isPending}
          >
            {query.isPending ? 'Checking…' : 'Ask'}
          </Button>
        </form>
        <label className="flex items-center gap-2 text-ink-muted">
          <Checkbox
            checked={temporary}
            onCheckedChange={(v) => change({ temporary: v === true })}
          />
          Keep this temporary: nothing is saved from it
        </label>
        {result && <DiscoveryResultView result={result} />}
        {query.error && (
          <p role="alert" className="text-error-ink">
            {/* The server's detail here is its model call's error. */}
            {hasStatus(query.error, 503)
              ? 'Theorem could not answer this just now. Your question is kept, so you can ask again.'
              : describeError(query.error)}
          </p>
        )}
      </div>
    </SidePanel>
  )
}
