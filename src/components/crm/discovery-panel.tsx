// SOURCING: SPEC §6.2 open Discovery inquiry over lib/theorem/memory, asked from the Index's own search field and answered in its side panel (./side-panel); @tanstack/react-query; the ported Twenty Tag
import { useMutation } from '@tanstack/react-query'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { runDiscoveryQuery } from '@/lib/theorem/memory'
import type {
  DiscoveryDependentIssue,
  DiscoveryQueryResponse,
} from '@/lib/theorem/memory'
import { formatDay } from './belief-model'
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
  conjecture: 'Conjecture',
  abstain: 'Not enough evidence',
  comparison: 'Comparison',
  dependency_audit: 'What depends on this',
}

function DependentIssuesList({
  issues,
}: {
  issues: readonly DiscoveryDependentIssue[] | undefined
}) {
  if (!issues?.length) return null
  return (
    <div className="flex flex-col gap-1 border-t border-separator pt-2">
      <p className="font-medium text-ink">Dependent conclusions</p>
      <ul className="flex flex-col gap-1">
        {issues.map((dep) => {
          const meta = DEPENDENT_OUTCOME_LABEL[dep.outcomeWithoutScope]
          return (
            <li
              key={dep.issueKey}
              className="flex flex-wrap items-center gap-2 text-ink-muted"
            >
              <span className="font-medium text-ink">{dep.predicate}</span>
              <Tag tone={meta.tone}>{meta.label}</Tag>
            </li>
          )
        })}
      </ul>
    </div>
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
          Missing contexts: {result.missingContexts.join(', ')}
        </p>
      )}
      {result.citations.length > 0 && (
        <ul aria-label="Sources" className="flex flex-wrap gap-1.5">
          {result.citations.map((c) => (
            <li key={c.evidenceId} className="max-w-full">
              <Chip
                variant="outline"
                title={c.quote}
                endElement={
                  c.occurredAt && (
                    <span className="shrink-0 text-ink-muted tabular-nums">
                      {formatDay(c.occurredAt)}
                    </span>
                  )
                }
              >
                “{c.quote}”
              </Chip>
            </li>
          ))}
        </ul>
      )}
      {result.counterexamples.length > 0 && (
        <div className="text-ink-muted">
          <span className="font-medium text-ink">Counterexamples: </span>
          {result.counterexamples.join(' · ')}
        </div>
      )}
      {result.rivalExplanations.length > 0 && (
        <p className="text-ink-muted">
          Rival explanations: {result.rivalExplanations.join(' · ')}
        </p>
      )}
      {result.suggestedExperiment && (
        <p className="text-ink">
          Reversible experiment: {result.suggestedExperiment}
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
      kind="Your history"
      label="Open discovery inquiry"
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
          Keep this exploration temporary (do not store insight automatically)
        </label>
        {result && <DiscoveryResultView result={result} />}
        {query.error && (
          <p role="alert" className="text-error-ink">
            {describeError(query.error)}
          </p>
        )}
      </div>
    </SidePanel>
  )
}
