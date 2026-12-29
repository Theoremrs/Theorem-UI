import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  answerSearch,
  explainSearch,
  verifySearch,
} from '@/lib/theorem/rustyweb-replay'
import type {
  ReplayPreference,
  ReplayResult,
  VerifiedExcerpt,
} from '@/lib/theorem/rustyweb-replay'
import { safeSource } from './search-results'
import type { SearchResult } from './search-results'
import { replayIssue } from './search-text'
import { useReplayAction } from './use-replay-action'

type RunAccess = { runId: string; onAccessLost: () => void }
type Explanation = ReplayResult<'explain'>

function explanationOf(info: Explanation) {
  switch (info.reason) {
    case 'displayed':
      return info.position
        ? `Original result position: ${info.position}.`
        : 'This source appeared in the original results.'
    case 'below_display_cutoff':
      return 'The search found this source below the display cutoff.'
    case 'outside_scope':
      return 'The search scope excluded this location.'
    case 'unresolved':
      return 'This run could not verify the required source details.'
    case 'verification_budget_exhausted':
      return 'Verification ended before this source could be checked.'
    case 'no_observation':
      return 'This run has no recorded observation for that source.'
  }
}

function ActionMessage({
  error,
  pending,
}: {
  error?: string
  pending: boolean
}) {
  if (!pending && !error) return null
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {pending ? 'Checking this run…' : replayIssue(error!)}
    </p>
  )
}

function Quotation({ quote }: { quote: VerifiedExcerpt }) {
  return (
    <div className="grid gap-1 border-s-2 border-border ps-3">
      <blockquote className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">
        {quote.excerpt}
      </blockquote>
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        Snapshot {quote.snapshot_id} · bytes {quote.span.byte_start}–
        {quote.span.byte_end}
      </p>
    </div>
  )
}

export function SourceReplay({
  row,
  runId,
  onAccessLost,
  catalog,
  onPrefer,
}: RunAccess & {
  row: SearchResult
  catalog: ReadonlySet<string>
  onPrefer: (domain: string) => void
}) {
  const proof = useReplayAction<ReplayResult<'verify'>>(onAccessLost)
  const explanation = useReplayAction<Explanation>(onAccessLost)
  const current =
    proof.data && 'current_page' in proof.data
      ? safeSource(proof.data.current_page)
      : undefined
  return (
    <div className="mt-3 grid gap-3">
      <div className="flex flex-wrap gap-1">
        {catalog.has('verify') && row.snapshot && (
          <Button
            type="button"
            variant="outline"
            disabled={proof.pending}
            onClick={() =>
              void proof.request((signal) =>
                verifySearch(runId, row.id, signal),
              )
            }
          >
            Open original passage
          </Button>
        )}
        {catalog.has('explain') && (
          <Button
            type="button"
            variant="ghost"
            disabled={explanation.pending}
            onClick={() =>
              void explanation.request((signal) =>
                explainSearch(runId, { resource_key: row.id }, signal),
              )
            }
          >
            Why this result?
          </Button>
        )}
        {catalog.has('rerank') && row.domain && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => onPrefer(row.domain!)}
          >
            Prefer this domain
          </Button>
        )}
      </div>
      <ActionMessage error={proof.error} pending={proof.pending} />
      {proof.data?.status === 'verified' && (
        <div
          className="grid gap-2"
          aria-label="Original captured passage"
          role="region"
        >
          <p className="font-medium">Original captured passage</p>
          <Quotation quote={proof.data.original} />
          {proof.data.current_change === 'different_retained_revision' && (
            <p>A newer saved revision differs from this snapshot.</p>
          )}
        </div>
      )}
      {proof.data?.status === 'unverified_lead' && (
        <p role="status">This source has no verified captured passage.</p>
      )}
      {proof.data?.status === 'evidence_unavailable' && (
        <p role="status">The original passage is unavailable.</p>
      )}
      {current && (
        <a
          className="w-fit text-link underline underline-offset-2"
          href={current.href}
          rel="noreferrer"
        >
          Open current page
        </a>
      )}
      <ActionMessage error={explanation.error} pending={explanation.pending} />
      {explanation.data && (
        <p role="status">{explanationOf(explanation.data)}</p>
      )}
    </div>
  )
}

export function MissingSource({
  runId,
  onAccessLost,
  onApply,
}: RunAccess & {
  onApply?: (preferences: ReplayPreference[]) => void
}) {
  const field = useId()
  const [value, setValue] = useState('')
  const explanation = useReplayAction<Explanation>(onAccessLost)
  const suggestion = explanation.data?.suggested_change
  return (
    <details className="min-w-0 text-sm">
      <summary className="w-full cursor-pointer rounded-sm py-2 max-sm:min-h-11 max-sm:leading-7 focus-visible:outline-2 focus-visible:outline-ring">
        Check a missing source
      </summary>
      <form
        className="mt-1 grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          const asked = value.trim()
          if (!asked || explanation.pending) return
          const url = safeSource(asked)
          const target = url ? { url: url.href } : { domain: asked }
          void explanation.request((signal) =>
            explainSearch(runId, target, signal),
          )
        }}
      >
        <label htmlFor={field} className="font-medium">
          Source URL or domain
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={field}
            value={value}
            onChange={(event) => setValue(event.currentTarget.value)}
            className="min-w-28 flex-1"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={!value.trim() || explanation.pending}
          >
            Check this run
          </Button>
        </div>
        <ActionMessage
          error={explanation.error}
          pending={explanation.pending}
        />
        {explanation.data && (
          <div className="grid gap-2" role="status">
            <p>{explanationOf(explanation.data)}</p>
            {explanation.data.coverage?.provider_failed && (
              <p>Some providers could not finish this run.</p>
            )}
            {explanation.data.coverage?.provider_budget_limited && (
              <p>The run reached its provider limits.</p>
            )}
            {explanation.data.tested_preferences?.length ? (
              <p>
                Tested {explanation.data.tested_preferences.length} ranking
                preferences.
              </p>
            ) : null}
            {onApply && suggestion && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onApply(suggestion.prefer)}
                >
                  Apply tested preference
                </Button>
              </div>
            )}
          </div>
        )}
      </form>
    </details>
  )
}

export function SearchAnswer({ runId, onAccessLost }: RunAccess) {
  const answer = useReplayAction<ReplayResult<'answer'>>(onAccessLost)
  return (
    <section aria-label="Answer" className="grid gap-4 text-sm">
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={answer.pending}
          onClick={() =>
            void answer.request((signal) => answerSearch(runId, signal))
          }
        >
          Request answer
        </Button>
      </div>
      <ActionMessage error={answer.error} pending={answer.pending} />
      {answer.data && (
        <div className="grid gap-3">
          <p role="status">
            {answer.data.status === 'insufficient_evidence'
              ? 'There is not enough verified evidence to answer from this run.'
              : answer.data.status === 'models_off'
                ? 'Models were off for this run. You can read the verified passages below.'
                : 'Answer generation is unavailable on this server.'}
          </p>
          {answer.data.excerpts.map((quote) => (
            <Quotation key={quote.evidence_id} quote={quote} />
          ))}
        </div>
      )}
    </section>
  )
}
