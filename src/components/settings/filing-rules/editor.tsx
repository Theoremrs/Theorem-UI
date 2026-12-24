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

export function RuleEditor({
  rule,
  draft,
  onDraft,
  collections,
  collectionsFailed,
  onRetryCollections,
  busy,
  onSave,
  onCancel,
}: {
  rule: FilingRule
  draft: FilingRuleEdit
  onDraft: (draft: FilingRuleEdit) => void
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

  return (
    <form
      aria-label="Edit filing rule"
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !unfilled && Object.keys(changes).length) onSave(changes)
      }}
    >
      <div className="flex flex-col gap-1 text-sm">
        <span aria-hidden="true">Folder</span>
        <Pick
          autoFocus
          label="Folder"
          value={destination}
          disabled={!collections}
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

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm">
          File a document when all of these are true
        </legend>
        {predicates.map((predicate, index) => {
          const name = `Condition ${index + 1}`
          return (
            <div key={index} className="flex items-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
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
                onClick={() =>
                  setPredicates(predicates.filter((_, at) => at !== index))
                }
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

      {unfilled && (
        <p className="text-sm text-ink-muted">
          Fill in every condition, or remove it, before saving.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={busy || unfilled || !Object.keys(changes).length}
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
    </form>
  )
}
