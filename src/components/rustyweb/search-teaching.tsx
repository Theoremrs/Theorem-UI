import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { parsePreference, teachSearch } from '@/lib/theorem/rustyweb-teaching'
import type {
  TeachingReply,
  TeachingSelection,
} from '@/lib/theorem/rustyweb-teaching'
import type { SearchResult } from './search-results'
import { replayIssue } from './search-text'
import { useReplayAction } from './use-replay-action'

const groups = [
  ['examples', 'Good matches'],
  ['counterexamples', 'Poor matches'],
  ['challenge_examples', 'Test good matches'],
  ['challenge_counterexamples', 'Test poor matches'],
] as const

export function SearchTeaching({
  rows,
  runId,
  onAccessLost,
  onApply,
  onReset,
}: {
  rows: SearchResult[]
  runId: string
  onAccessLost: () => void
  onApply: (revision: number) => void
  onReset: () => void
}) {
  const id = useId()
  const [selection, setSelection] = useState<TeachingSelection>({
    examples: [],
    counterexamples: [],
    challenge_examples: [],
    challenge_counterexamples: [],
  })
  const [revision, setRevision] = useState<number | null>(null)
  const [importing, setImporting] = useState(false)
  const [portable, setPortable] = useState('')
  const action = useReplayAction<TeachingReply>(onAccessLost)
  const reply = action.data
  const proposal = reply && 'proposal_id' in reply ? reply : undefined
  const method =
    reply && 'method' in reply ? JSON.stringify(reply.method, null, 2) : ''
  if (rows.length < groups.length && !revision) return null

  function send(change: Parameters<typeof teachSearch>[1]) {
    return action.request(async (signal) => {
      const answer = await teachSearch(runId, change, signal)
      signal.throwIfAborted()
      if ('revision' in answer) setRevision(answer.revision)
      if ('active_revision' in answer) {
        setRevision(answer.active_revision)
        onReset()
      }
      if ('status' in answer) {
        setRevision(null)
        onReset()
      }
      return answer
    })
  }

  return (
    <details className="min-w-0 text-sm">
      <summary className="w-full cursor-pointer rounded-sm py-2 max-sm:min-h-11 max-sm:leading-7 focus-visible:outline-2 focus-visible:outline-ring">
        Teach a ranking preference
      </summary>
      <div className="grid min-w-0 gap-4 pt-1">
        <form
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            if (
              action.pending ||
              groups.some(([key]) => !selection[key].length)
            )
              return
            void action.request(async (signal) =>
              teachSearch(
                runId,
                {
                  action: 'propose',
                  examples: selection,
                  import:
                    importing && portable.trim()
                      ? parsePreference(portable)
                      : undefined,
                },
                signal,
              ),
            )
          }}
        >
          <p className="text-muted-foreground">
            Use different results for examples and tests. This preference
            applies to this run.
          </p>
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            {groups.map(([key, label]) => {
              const used = new Set(
                groups.flatMap(([other]) =>
                  other === key ? [] : selection[other],
                ),
              )
              return (
                <div key={key} className="grid min-w-0 gap-1">
                  <label htmlFor={id + key} className="font-medium">
                    {label}
                  </label>
                  <select
                    id={id + key}
                    multiple
                    size={3}
                    value={selection[key]}
                    className="w-full min-w-0 rounded-lg border border-input bg-background p-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onChange={(event) => {
                      setSelection({
                        ...selection,
                        [key]: [...event.currentTarget.selectedOptions].map(
                          ({ value }) => value,
                        ),
                      })
                      action.clear()
                    }}
                  >
                    {rows.map((row) => (
                      <option
                        key={row.id}
                        value={row.id}
                        disabled={used.has(row.id)}
                      >
                        {row.title}
                      </option>
                    ))}
                  </select>
                </div>
              )
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={
                action.pending || groups.some(([key]) => !selection[key].length)
              }
            >
              Preview preference
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-expanded={importing}
              aria-controls={`${id}-import`}
              onClick={() => setImporting(!importing)}
            >
              Import portable preference
            </Button>
          </div>
          <div id={`${id}-import`} hidden={!importing}>
            <label className="grid gap-1" htmlFor={`${id}-method`}>
              Portable preference
              <textarea
                id={`${id}-method`}
                rows={3}
                className="w-full rounded-lg border border-input bg-background p-2 font-mono"
                value={portable}
                onChange={(event) => {
                  setPortable(event.currentTarget.value)
                  action.clear()
                }}
              />
            </label>
          </div>
        </form>
        {(action.pending || action.error) && (
          <p role="status">
            {action.pending ? 'Checking this run…' : replayIssue(action.error!)}
          </p>
        )}
        {proposal && (
          <ol className="grid gap-3">
            {proposal.alternatives.map((alternative, index) => (
              <li
                key={index}
                className="grid gap-2 rounded-lg border border-border p-3"
              >
                <p className="font-medium [overflow-wrap:anywhere]">
                  Prefer{' '}
                  {'domain' in alternative.prefer
                    ? alternative.prefer.domain
                    : 'documentKind' in alternative.prefer
                      ? alternative.prefer.documentKind
                      : alternative.prefer.sourceClass}
                </p>
                <p>
                  {alternative.examples_match
                    ? 'Fits your examples.'
                    : 'Does not fit every example.'}{' '}
                  {alternative.challenge_passed
                    ? 'Passes the test.'
                    : 'Does not pass every test.'}
                </p>
                {alternative.unknown_challenge > 0 && (
                  <p>
                    Missing source details for {alternative.unknown_challenge}{' '}
                    test results.
                  </p>
                )}
                <ol
                  aria-label="Preview of the new order"
                  className="list-decimal ps-5"
                >
                  {alternative.preview.hits.slice(0, 5).map((hit) => (
                    <li key={hit.resource_key}>{hit.title}</li>
                  ))}
                </ol>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void send({
                        action: 'approve',
                        proposal_id: proposal.proposal_id,
                        alternative: index,
                      })
                    }
                  >
                    Approve preference
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        )}
        {revision !== null && (
          <div className="grid gap-2">
            <p role="status">Approved preference, revision {revision}.</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={action.pending}
                onClick={() => onApply(revision)}
              >
                Apply to results
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={action.pending}
                onClick={() => void send({ action: 'undo', revision })}
              >
                Undo
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={action.pending}
                onClick={() => void send({ action: 'export', revision })}
              >
                Export portable preference
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={action.pending}
                onClick={() => void send({ action: 'forget' })}
              >
                Forget preferences
              </Button>
            </div>
          </div>
        )}
        {method && (
          <label className="grid gap-1">
            Portable preference
            <textarea
              className="w-full rounded-lg border border-input bg-background p-2 font-mono"
              readOnly
              value={method}
              rows={5}
            />
          </label>
        )}
      </div>
    </details>
  )
}
