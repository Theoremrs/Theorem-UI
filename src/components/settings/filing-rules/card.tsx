// SOURCING: coss ui Badge, ui/button, the settings frame's SettingsBox and styles/confirm-action (coss AlertDialog) for delete
import { useId } from 'react'
import { Badge } from '@/components/coss/badge'
import type {
  Collection,
  FilingRule,
  FilingRuleEdit,
} from '@/components/index/contract'
import { SettingsBox } from '@/components/settings/settings-frame'
import { ConfirmAction } from '@/components/settings/styles/confirm-action'
import { Button } from '@/components/ui/button'
import { RuleDocuments } from './documents'
import { RuleEditor } from './editor'
import { SignInAgain } from './sign-in'
import {
  conditionText,
  filedText,
  folderName,
  proposerText,
  ruleName,
} from './words'
import type { Failure } from './words'

export type Action = 'turn-on' | 'pause' | 'save' | 'delete'

/**
 * What the person is doing with one rule. The page holds it, so it outlives the
 * card moving to another group.
 */
export type RuleState = {
  /** Present while the rule is being edited: what has been typed. */
  draft?: FilingRuleEdit
  busy?: Action
  notice?: string
  failure?: Failure
}

export const BUSY: Record<Action, string> = {
  'turn-on': 'Turning on…',
  pause: 'Pausing…',
  save: 'Saving…',
  delete: 'Removing…',
}

export const cardId = (ruleId: string) => `filing-rule-${ruleId}`
export const failureId = (ruleId: string) => `filing-rule-${ruleId}-failure`

export function RuleCard({
  rule,
  state,
  collections,
  collectionsFailed,
  onRetryCollections,
  onDraft,
  onClose,
  onAct,
}: {
  rule: FilingRule
  state: RuleState
  collections: Collection[] | undefined
  collectionsFailed: boolean
  onRetryCollections: () => void
  onDraft: (draft: FilingRuleEdit) => void
  onClose: () => void
  onAct: (action: Action, edit?: FilingRuleEdit) => void
}) {
  const conditions = useId()
  const missing = useId()
  const proposal = rule.state === 'pending-consent'
  const name = ruleName(rule)
  const busy = !!state.busy
  const gone = rule.destinationName === null

  return (
    <SettingsBox>
      <article
        aria-labelledby={cardId(rule.id)}
        aria-busy={busy}
        className="flex flex-col gap-2 p-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3
            id={cardId(rule.id)}
            tabIndex={-1}
            className="text-sm font-medium wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus"
          >
            {gone ? 'Folder no longer exists' : name}
          </h3>
          {rule.urgent && <Badge variant="warning">Urgent</Badge>}
        </div>

        {state.draft ? (
          <RuleEditor
            rule={rule}
            draft={state.draft}
            onDraft={onDraft}
            collections={collections}
            collectionsFailed={collectionsFailed}
            onRetryCollections={onRetryCollections}
            busy={busy}
            onSave={(edit) => onAct('save', edit)}
            onCancel={onClose}
          />
        ) : (
          <>
            <div id={conditions} className="text-sm">
              <p className="text-ink-muted">
                {rule.predicates.length === 1
                  ? 'When:'
                  : 'When all of these are true:'}
              </p>
              <ul className="list-disc pl-5 wrap-anywhere">
                {rule.predicates.map((predicate, index) => (
                  <li key={index}>{conditionText(predicate)}</li>
                ))}
              </ul>
            </div>
            <p className="text-sm text-ink-muted wrap-anywhere">
              {proposerText(rule)}.{rule.reason && ` Why: ${rule.reason}`}
            </p>
            <p className="text-sm text-ink-muted">{filedText(rule)}.</p>
            {!!rule.filedCount && (
              <RuleDocuments ruleId={rule.id} name={name} />
            )}
            {gone && rule.state !== 'active' && (
              <p id={missing} className="text-sm text-ink-muted">
                Choose another folder with Edit before turning this on.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {rule.state === 'active' ? (
                <Button
                  size="xs"
                  disabled={busy}
                  aria-label={`Pause: ${name}`}
                  aria-describedby={conditions}
                  onClick={() => onAct('pause')}
                >
                  Pause
                </Button>
              ) : (
                <Button
                  size="xs"
                  disabled={busy || gone}
                  aria-label={`Turn on: ${name}`}
                  aria-describedby={
                    gone ? `${missing} ${conditions}` : conditions
                  }
                  onClick={() => onAct('turn-on')}
                >
                  Turn on
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                aria-label={`Edit: ${name}`}
                aria-describedby={conditions}
                onClick={() => onDraft({})}
              >
                Edit
              </Button>
              <ConfirmAction
                label={proposal ? 'Turn down' : 'Delete'}
                ariaLabel={`${proposal ? 'Turn down' : 'Delete'}: ${name}`}
                title={
                  proposal ? 'Turn down this proposal?' : 'Delete this rule?'
                }
                description={
                  proposal
                    ? `The proposal to file into ${folderName(rule)} is removed, and files nothing.`
                    : 'Theorem stops filing with this rule. Documents it already filed stay where they are.'
                }
                confirmLabel={proposal ? 'Turn down' : 'Delete rule'}
                destructive
                disabled={busy}
                triggerVariant="ghost"
                onConfirm={() => onAct('delete')}
              />
            </div>
          </>
        )}

        {state.busy ? (
          <p className="text-sm text-ink-muted">{BUSY[state.busy]}</p>
        ) : (
          state.notice && (
            <p className="text-sm text-ink-muted">{state.notice}</p>
          )
        )}
        {state.failure && (
          <p
            role="alert"
            id={failureId(rule.id)}
            tabIndex={-1}
            className="text-sm text-error-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            {state.failure.text} {state.failure.signIn && <SignInAgain />}
          </p>
        )}
      </article>
    </SettingsBox>
  )
}
