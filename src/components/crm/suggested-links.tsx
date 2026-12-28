// SOURCING: DESIGN.md §10's Index ("Suggested links are a facet of the Index, where several can be confirmed or rejected at once") and §9's Suggested state; the CRM table's page header (./crm-table, 44 px); the record chip and mark (./cells) and the suggested chip (./suggested-link); coss ui Checkbox; the app's Button; ./suggestions for the list and the decisions
import { useMemo, useState } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import type { ObjectType } from '@/components/records/contract'
import { fieldByKey, recordTitle } from '@/components/records/model'
import { Button } from '@/components/ui/button'
import { VisibleText } from '@/components/ui/visible-text'
import { describeError, isSignedOut, withoutCode } from '@/lib/theorem/client'
import { visibleText } from '@/lib/theorem/visible-text'
import { RecordChip } from './cells'
import { CrmBoundary, useCrmScope } from './context'
import { useCrmNavigate } from './navigation'
import { RefusedDecisionLine, SuggestedLink } from './suggested-link'
import {
  useDecideSuggestion,
  useRefusedDecisions,
  useSuggestions,
} from './suggestions'
import type { Decision, RelationSuggestion } from './suggestions'

const detail = 'max-w-sm text-xs leading-5 text-ink-muted'

/**
 * Every link Theorem has suggested and the person has not decided, where
 * several can be confirmed or rejected at once. It is a place to visit, not a
 * queue that asks: there is no count and nothing announces a new guess.
 */
export function SuggestedLinks() {
  return (
    <CrmBoundary>
      <SuggestedLinksInside />
    </CrmBoundary>
  )
}

function SuggestedLinksInside() {
  const { types } = useCrmScope()
  const read = useSuggestions()
  const decide = useDecideSuggestion()
  const { openRecord } = useCrmNavigate()
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const refused = useRefusedDecisions()
  const [working, setWorking] = useState(false)
  const typeOf = useMemo(() => {
    const byId = new Map(types.map((type) => [type.object_type_id, type]))
    return (id: string | undefined) => (id ? byId.get(id) : undefined)
  }, [types])

  // Only what is on screen can be chosen: a decided link leaves the choice.
  const suggestions = read.suggestions
  const shown = new Set(suggestions.map((s) => s.requestId))
  const selected = suggestions.filter((s) => chosen.has(s.requestId))
  const all = suggestions.length > 0 && selected.length === suggestions.length

  const decideSelected = async (decision: Decision) => {
    setWorking(true)
    // One at a time, so each is decided against what the last one left.
    for (const suggestion of selected)
      try {
        await decide.mutateAsync({ suggestion, decision })
      } catch {
        // Listed below with its reason; the rest are still decided.
      }
    setChosen(new Set())
    setWorking(false)
  }

  return (
    <section
      aria-label="Suggested links"
      className="flex h-full min-w-0 flex-1 flex-col bg-background"
    >
      <header
        data-crm-region="page-header"
        className="flex h-11 shrink-0 items-center gap-2 border-b border-separator px-3"
      >
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
          Suggested links
        </h1>
        {selected.length > 0 && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={working}
              onClick={() => void decideSelected('decline')}
            >
              Reject selected
            </Button>
            <Button
              size="sm"
              disabled={working}
              onClick={() => void decideSelected('accept')}
            >
              Confirm selected
            </Button>
          </>
        )}
      </header>
      <p className="shrink-0 px-3 pt-3 text-[13px] leading-5 text-ink-muted">
        Theorem&apos;s guesses at how your records relate, read from what you
        filed. A link is not made until you confirm it, and a rejected guess
        does not come back.
      </p>
      {refused.length > 0 && (
        <section
          aria-label="Changes that are not saved"
          className="mt-2 border-y border-separator bg-error-container/40 px-3 py-1"
        >
          <ul className="divide-y divide-separator">
            {refused.map((one) => (
              <RefusedDecisionLine
                key={one.suggestion.requestId}
                refused={one}
                named
              />
            ))}
          </ul>
        </section>
      )}
      {read.error ? (
        <div role="alert" className="flex flex-col items-start gap-2 px-3 py-4">
          <p className="text-sm text-ink">
            {isSignedOut(read.error)
              ? 'Sign in to see suggested links'
              : 'Suggested links could not be read'}
          </p>
          {!isSignedOut(read.error) && (
            <>
              <p className={detail}>{withoutCode(describeError(read.error))}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void read.refetch()}
              >
                Try again
              </Button>
            </>
          )}
        </div>
      ) : read.isPending ? (
        <p role="status" className="px-3 py-4 text-sm text-ink-muted">
          Loading
        </p>
      ) : !suggestions.length ? (
        <p role="status" className="px-3 py-4 text-sm text-ink-muted">
          Nothing is waiting to be linked.
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <label className="flex h-8 items-center gap-2 px-1 text-[13px] text-ink-muted">
            <Checkbox
              checked={all}
              indeterminate={!all && selected.length > 0}
              disabled={working}
              onCheckedChange={(checked) =>
                setChosen(checked ? new Set(shown) : new Set())
              }
            />
            Select all
          </label>
          <ul
            aria-label="Suggested links"
            className="flex flex-col rounded-md border border-separator"
          >
            {suggestions.map((suggestion) => (
              <SuggestionRow
                key={suggestion.requestId}
                suggestion={suggestion}
                subjectType={typeOf(suggestion.objectTypeId)}
                targetType={typeOf(suggestion.suggested.objectTypeId)}
                checked={chosen.has(suggestion.requestId)}
                disabled={working}
                onCheck={(checked) =>
                  setChosen((before) => {
                    const next = new Set(before)
                    if (checked) next.add(suggestion.requestId)
                    else next.delete(suggestion.requestId)
                    return next
                  })
                }
                onOpen={openRecord}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function SuggestionRow({
  suggestion,
  subjectType,
  targetType,
  checked,
  disabled,
  onCheck,
  onOpen,
}: {
  suggestion: RelationSuggestion
  subjectType: ObjectType | undefined
  targetType: ObjectType | undefined
  checked: boolean
  disabled: boolean
  onCheck: (checked: boolean) => void
  onOpen: (type: ObjectType, id: string) => void
}) {
  const { recordById } = useCrmScope()
  const subject = recordById(suggestion.subjectId)
  const field = subjectType
    ? fieldByKey(subjectType, suggestion.fieldKey)
    : undefined
  const fieldLabel = field?.label ?? suggestion.fieldKey
  const subjectName =
    subject && subjectType
      ? recordTitle(subjectType, subject)
      : suggestion.subjectId
  return (
    <li className="flex items-start gap-2.5 border-b border-separator px-3 py-2 last:border-b-0">
      <Checkbox
        className="mt-1"
        checked={checked}
        disabled={disabled}
        aria-label={`Choose the suggested ${visibleText(fieldLabel)} of ${visibleText(subjectName)}`}
        onCheckedChange={(next) => onCheck(next)}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px]">
          {subject && subjectType ? (
            <RecordChip
              type={subjectType}
              record={subject}
              weight="medium"
              onOpen={() => onOpen(subjectType, subject.id)}
            />
          ) : (
            <span className="break-words text-ink-muted">
              <VisibleText text={suggestion.subjectId} />
            </span>
          )}
          <span className="text-ink-muted">
            <VisibleText text={fieldLabel} />
          </span>
          {field ? (
            <SuggestedLink
              suggestion={suggestion}
              field={field}
              target={targetType}
            />
          ) : (
            <span className="break-words text-ink-muted">
              <VisibleText
                text={suggestion.suggested.label ?? suggestion.suggested.id}
              />
            </span>
          )}
        </div>
        {suggestion.claimText && (
          <p className="min-w-0 break-words whitespace-pre-wrap text-xs leading-5 text-ink-muted">
            “<VisibleText text={suggestion.claimText} />”
          </p>
        )}
      </div>
    </li>
  )
}
