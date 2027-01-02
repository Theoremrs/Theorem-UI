// SOURCING: coss ui Badge, ui/button, the settings frame's SettingsBox and styles/confirm-action (coss AlertDialog) for delete
import { useId, useState } from 'react'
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
import { RuleEditor, changesTo, withoutUnchanged } from './editor'
import { AfterRefusal } from './sign-in'
import { conditionText, filedText, folderName, proposerText } from './words'
import type { Failure, RuleName } from './words'

export type Action = 'turn-on' | 'pause' | 'save' | 'delete'

/**
 * What the person is doing with one rule. The page holds it, so it outlives the
 * card moving to another group.
 */
export type RuleState = {
  /** Present while the rule is being edited: what has been typed. */
  draft?: FilingRuleEdit
  /** The rule the draft was made against. */
  base?: FilingRule
  busy?: Action
  /** What was done, said only while the rule is at the version it left. */
  notice?: { text: string; version: number }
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

const Named = ({ name }: { name: RuleName }) => (
  <>
    {name.before}
    {name.folder !== undefined && <bdi>{name.folder}</bdi>}
    {name.after}
  </>
)

export function RuleCard({
  rule,
  name,
  state,
  collections,
  collectionsFailed,
  onRetryCollections,
  onEdit,
  onDraft,
  onClose,
  onAct,
}: {
  rule: FilingRule
  name: RuleName
  state: RuleState
  collections: Collection[] | undefined
  collectionsFailed: boolean
  onRetryCollections: () => void
  onEdit: () => void
  onDraft: (draft: FilingRuleEdit, base: FilingRule) => void
  onClose: () => void
  onAct: (action: Action, edit?: FilingRuleEdit, version?: number) => void
}) {
  const conditions = useId()
  const missing = useId()
  const [confirmVersion, setConfirmVersion] = useState<number>()
  const proposal = rule.state === 'pending-consent'
  const busy = !!state.busy
  const gone = rule.destinationName === null
  const base = state.base ?? rule
  // The rule changed under something the person has typed, so both are shown.
  const movedOn =
    !!state.draft &&
    base.version !== rule.version &&
    Object.keys(changesTo(base, state.draft)).length > 0
  const editing = movedOn ? base : rule
  const proposer = rule.proposedBy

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
            <Named name={name} />
          </h3>
          {rule.urgent && <Badge variant="warning">Urgent</Badge>}
        </div>

        {state.draft ? (
          <RuleEditor
            rule={editing}
            current={movedOn ? rule : undefined}
            draft={state.draft}
            onDraft={(draft) =>
              onDraft(withoutUnchanged(editing, draft), editing)
            }
            onKeep={() => onDraft(withoutUnchanged(rule, state.draft!), rule)}
            onDiscard={() => onDraft({}, rule)}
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
              {proposerText(rule)}
              {proposer?.kind === 'agent' && proposer.id && (
                <>
                  {' '}
                  <bdi>{proposer.id}</bdi>
                </>
              )}
              .
              {rule.reason && (
                <>
                  {' '}
                  Why: “<bdi>{rule.reason}</bdi>”
                </>
              )}
            </p>
            <p className="text-sm text-ink-muted">{filedText(rule)}.</p>
            {!!rule.filedCount && (
              <RuleDocuments ruleId={rule.id} name={name.text} />
            )}
            {gone && (
              <p id={missing} className="text-sm">
                {rule.state === 'active'
                  ? 'It files nothing while its folder is gone. Choose another with Edit.'
                  : 'Choose another folder with Edit before turning this on.'}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {rule.state === 'active' ? (
                <Button
                  size="xs"
                  disabled={busy}
                  aria-label={`Pause: ${name.text}`}
                  aria-describedby={
                    gone ? `${missing} ${conditions}` : conditions
                  }
                  onClick={() => onAct('pause')}
                >
                  Pause
                </Button>
              ) : (
                <Button
                  size="xs"
                  disabled={busy || gone}
                  aria-label={`Turn on: ${name.text}`}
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
                aria-label={`Edit: ${name.text}`}
                aria-describedby={conditions}
                onClick={onEdit}
              >
                Edit
              </Button>
              <ConfirmAction
                label={proposal ? 'Turn down' : 'Delete'}
                ariaLabel={`${proposal ? 'Turn down' : 'Delete'}: ${name.text}`}
                title={
                  proposal ? 'Turn down this proposal?' : 'Delete this rule?'
                }
                description={
                  proposal ? (
                    <>
                      The proposal to file into <bdi>{folderName(rule)}</bdi> is
                      removed, and files nothing.
                    </>
                  ) : (
                    'Theorem stops filing with this rule. Documents it already filed stay where they are.'
                  )
                }
                confirmLabel={proposal ? 'Turn down' : 'Delete rule'}
                destructive
                disabled={busy}
                triggerVariant="ghost"
                onOpenChange={(open) =>
                  setConfirmVersion(open ? rule.version : undefined)
                }
                onConfirm={() =>
                  onAct('delete', undefined, confirmVersion ?? rule.version)
                }
              />
            </div>
          </>
        )}

        {state.busy ? (
          <p className="text-sm text-ink-muted">{BUSY[state.busy]}</p>
        ) : (
          state.notice?.version === rule.version && (
            <p className="text-sm text-ink-muted">{state.notice.text}</p>
          )
        )}
        {state.failure && (
          <p
            role="alert"
            id={failureId(rule.id)}
            tabIndex={-1}
            className="text-sm text-error-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            {state.failure.text} {state.failure.signIn && <AfterRefusal />}
          </p>
        )}
      </article>
    </SettingsBox>
  )
}
