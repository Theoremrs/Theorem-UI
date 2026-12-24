// SOURCING: coss ui Input and Textarea, ui/button and the platform select (objects/views/controls) for one rule's fields
import { Input } from '@/components/coss/input'
import { Textarea } from '@/components/coss/textarea'
import type {
  Collection,
  FilingRule,
  FilingRuleEdit,
  FilingRulePredicate,
} from '@/components/index/contract'
import { Pick } from '@/components/objects/views/controls'
import { Button } from '@/components/ui/button'
import { useEffect, useRef, useState } from 'react'
import { SOURCES, TEXT_CONDITIONS, conditionText, textOf } from './words'

/** The server's limit on the conditions of one rule. */
const MOST_CONDITIONS = 8

const BLANK: Record<string, FilingRulePredicate> = {
  source: { kind: 'source', source: 'mail' },
  path_prefix: { kind: 'path_prefix', path_prefix: '' },
  mime_class: { kind: 'mime_class', mime_class: '' },
  subject_contains: { kind: 'subject_contains', subject_contains: '' },
  mailbox_id: { kind: 'mailbox_id', mailbox_id: '' },
}

const addressesOf = (addresses: string[]) =>
  addresses.map((address) => address.trim()).filter(Boolean)

/**
 * What the person changed from the rule as it is now, and nothing else: a field
 * they left alone keeps whatever the server holds, even after it was read again.
 */
export function changesTo(rule: FilingRule, draft: FilingRuleEdit) {
  const edit: FilingRuleEdit = {}
  if (draft.destination !== undefined && draft.destination !== rule.destination)
    edit.destination = draft.destination
  if (draft.predicates) {
    const predicates = draft.predicates.map((predicate) =>
      predicate.kind === 'sender_entity'
        ? { ...predicate, addresses: addressesOf(predicate.addresses) }
        : predicate,
    )
    if (JSON.stringify(predicates) !== JSON.stringify(rule.predicates))
      edit.predicates = predicates
  }
  if (draft.urgent !== undefined && draft.urgent !== rule.urgent)
    edit.urgent = draft.urgent
  if (draft.reason !== undefined && draft.reason !== (rule.reason ?? ''))
    edit.reason = draft.reason
  return edit
}

const blank = (predicate: FilingRulePredicate) =>
  predicate.kind in TEXT_CONDITIONS && !textOf(predicate).trim()

const STATES: Record<FilingRule['state'], string> = {
  'pending-consent': 'Waiting for you',
  active: 'On',
  paused: 'Paused',
}

/** The rule as the server now holds it, beside a draft made before it changed. */
function CurrentValues({ rule }: { rule: FilingRule }) {
  return (
    <ul aria-label="The rule now" className="list-disc pl-5 wrap-anywhere">
      <li>
        Folder:{' '}
        {rule.destinationName === null ? (
          'one that no longer exists'
        ) : (
          <bdi>{rule.destinationName}</bdi>
        )}
      </li>
      <li>Conditions: {rule.predicates.map(conditionText).join('; ')}</li>
      <li>Urgent: {rule.urgent ? 'yes' : 'no'}</li>
      <li>
        Why:{' '}
        {rule.reason ? (
          <>
            “<bdi>{rule.reason}</bdi>”
          </>
        ) : (
          'nothing written'
        )}
      </li>
      <li>State: {STATES[rule.state]}</li>
    </ul>
  )
}

export function RuleEditor({
  rule,
  current,
  draft,
  onDraft,
  onKeep,
  onDiscard,
  collections,
  collectionsFailed,
  onRetryCollections,
  busy,
  onSave,
  onCancel,
}: {
  /** The rule the draft was made against. */
  rule: FilingRule
  /** The rule now, when it changed after the draft was begun. */
  current?: FilingRule
  draft: FilingRuleEdit
  onDraft: (draft: FilingRuleEdit) => void
  onKeep: () => void
  onDiscard: () => void
  collections: Collection[] | undefined
  collectionsFailed: boolean
  onRetryCollections: () => void
  busy: boolean
  onSave: (edit: FilingRuleEdit) => void
  onCancel: () => void
}) {
  const destination = draft.destination ?? rule.destination
  const predicates = draft.predicates ?? rule.predicates
  const changes = changesTo(rule, draft)
  const unfilled = predicates.some(blank)
  const setPredicates = (next: FilingRulePredicate[]) =>
    onDraft({ ...draft, predicates: next })
  const setPredicate = (index: number, next: FilingRulePredicate) =>
    setPredicates(predicates.map((old, at) => (at === index ? next : old)))

  // A pressed button that goes away hands its focus on.
  const fields = useRef<HTMLFieldSetElement>(null)
  const [focusOn, setFocusOn] = useState<{ selector: string }>()
  useEffect(() => {
    if (focusOn)
      fields.current?.querySelector<HTMLElement>(focusOn.selector)?.focus()
  }, [focusOn])

  return (
    <form
      aria-label="Edit filing rule"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !current && !unfilled && Object.keys(changes).length)
          onSave(changes)
      }}
    >
      {/* Off while saving, so that nothing typed then is thrown away. */}
      <fieldset
        ref={fields}
        disabled={busy}
        className="flex min-w-0 flex-col gap-3"
      >
        <div className="flex flex-col gap-1 text-sm">
          <span aria-hidden="true">Folder</span>
          <Pick
            autoFocus
            label="Folder"
            value={destination}
            onChange={(next) => onDraft({ ...draft, destination: next })}
          >
            {!collections?.some((c) => c.collectionId === destination) && (
              <option value={destination}>
                {!collections
                  ? (rule.destinationName ?? 'Folder')
                  : 'Folder no longer exists'}
              </option>
            )}
            {collections?.map((collection) => (
              <option
                key={collection.collectionId}
                value={collection.collectionId}
              >
                {collection.name}
              </option>
            ))}
          </Pick>
          {collectionsFailed && (
            <p role="alert" className="flex items-center gap-2 text-error-ink">
              Your folders could not be read.
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={onRetryCollections}
              >
                Read folders again
              </Button>
            </p>
          )}
        </div>

        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 text-sm">
            File a document when all of these are true
          </legend>
          {predicates.map((predicate, index) => {
            const name = `Condition ${index + 1}`
            return (
              <div key={index} className="flex items-end gap-2">
                <div
                  data-condition={index}
                  className="flex min-w-0 flex-1 flex-col gap-1 text-sm"
                >
                  {predicate.kind === 'source' ? (
                    <Pick
                      label={`${name}: where it came from`}
                      value={predicate.source}
                      onChange={(source) =>
                        setPredicate(index, { kind: 'source', source })
                      }
                    >
                      {!(predicate.source in SOURCES) && (
                        <option value={predicate.source}>
                          {predicate.source}
                        </option>
                      )}
                      {Object.entries(SOURCES).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </Pick>
                  ) : predicate.kind === 'sender_entity' ? (
                    <label className="flex flex-col gap-1">
                      {name}: sender addresses, separated by commas
                      <Input
                        value={predicate.addresses.join(',')}
                        onChange={(event) =>
                          setPredicate(index, {
                            ...predicate,
                            addresses: event.target.value
                              ? event.target.value.split(',')
                              : [],
                          })
                        }
                      />
                    </label>
                  ) : predicate.kind in TEXT_CONDITIONS ? (
                    <label className="flex flex-col gap-1">
                      {name}:{' '}
                      {TEXT_CONDITIONS[predicate.kind].label.toLowerCase()}
                      <Input
                        value={textOf(predicate)}
                        aria-invalid={blank(predicate) || undefined}
                        onChange={(event) =>
                          setPredicate(index, {
                            kind: predicate.kind,
                            [TEXT_CONDITIONS[predicate.kind].field]:
                              event.target.value,
                          } as FilingRulePredicate)
                        }
                      />
                    </label>
                  ) : (
                    <p>{conditionText(predicate)}</p>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${name.toLowerCase()}`}
                  disabled={predicates.length === 1}
                  onClick={() => {
                    setPredicates(predicates.filter((_, at) => at !== index))
                    const next = `[data-condition="${Math.min(index, predicates.length - 2)}"]`
                    setFocusOn({
                      selector: `${next} input, ${next} select, select[aria-label="Add a condition"]`,
                    })
                  }}
                >
                  Remove
                </Button>
              </div>
            )
          })}
          {predicates.length < MOST_CONDITIONS && (
            <Pick
              label="Add a condition"
              value=""
              onChange={(kind) => {
                const added = BLANK[kind]
                if (added) setPredicates([...predicates, added])
              }}
              className="self-start"
            >
              <option value="" disabled>
                Add a condition…
              </option>
              <option value="source">Where it came from</option>
              {Object.entries(TEXT_CONDITIONS).map(([kind, { label }]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </Pick>
          )}
        </fieldset>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.urgent ?? rule.urgent}
            onChange={(event) =>
              onDraft({ ...draft, urgent: event.target.checked })
            }
          />
          Urgent
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Why this rule exists
          <Textarea
            value={draft.reason ?? rule.reason ?? ''}
            onChange={(event) =>
              onDraft({ ...draft, reason: event.target.value })
            }
          />
        </label>

        {/* In the page before it is filled, so that it is announced. */}
        <p role="status" className="text-sm empty:sr-only">
          {current &&
            'This rule was changed somewhere else while you were editing it. Choose which to keep before saving.'}
        </p>
        {current && (
          <div className="flex flex-col gap-2 rounded-md border border-separator p-2 text-sm">
            <p className="text-ink-muted">It now says:</p>
            <CurrentValues rule={current} />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  onKeep()
                  setFocusOn({ selector: 'button[type="submit"]' })
                }}
              >
                Keep my changes
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  onDiscard()
                  setFocusOn({ selector: 'select[aria-label="Folder"]' })
                }}
              >
                Discard my changes
              </Button>
            </div>
          </div>
        )}
        {unfilled && (
          <p className="text-sm text-ink-muted">
            Fill in every condition, or remove it, before saving.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={
              busy || !!current || unfilled || !Object.keys(changes).length
            }
          >
            Save changes
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </fieldset>
    </form>
  )
}
