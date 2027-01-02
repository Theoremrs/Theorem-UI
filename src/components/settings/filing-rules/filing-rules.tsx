// SOURCING: @tanstack/react-query mutation over components/index/api, coss ui Empty, ui/button and ui/skeleton in the settings frame's sections
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/coss/empty'
import { OwnerContext } from '@/components/connections/personal-context-owner'
import { asOwner } from '@/components/index/account'
import * as api from '@/components/index/api'
import type {
  FilingRule,
  FilingRuleEdit,
  FilingRuleList,
} from '@/components/index/contract'
import {
  filingRulesKey,
  useCollections,
  useFilingOwner,
  useFilingRules,
} from '@/components/index/queries'
import { SettingsSection } from '@/components/settings/settings-frame'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { describeError, hasStatus } from '@/lib/theorem/client'
import type { MutationGuard } from '@/lib/theorem/client'
import { useSignInConfigured } from '@/lib/theorem/sign-in'
import { BUSY, RuleCard, cardId, failureId } from './card'
import type { Action, RuleState } from './card'
import { SignInAgain } from './sign-in'
import {
  GROUPS,
  failureOf,
  problemOf,
  ruleNames,
  rulesNotServed,
} from './words'

type Change = { rule: FilingRule; action: Action; edit?: FilingRuleEdit }

const DONE: Record<Action, string> = {
  'turn-on': 'Turned on.',
  pause: 'Paused.',
  save: 'Changes saved.',
  delete: 'Removed.',
}

/** The rule as the server now holds it, or nothing when it was removed. */
async function write(
  { rule, action, edit }: Change,
  guard: MutationGuard,
): Promise<FilingRule | undefined> {
  switch (action) {
    case 'turn-on':
      return api.turnOnFilingRule(rule.id, rule.version, guard)
    case 'pause':
      return api.pauseFilingRule(rule.id, rule.version, guard)
    case 'save':
      return api.changeFilingRule(rule.id, rule.version, edit!, guard)
    case 'delete':
      await api.deleteFilingRule(rule.id, rule.version, guard)
      return undefined
  }
}

const Unavailable = ({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) => (
  <Empty className="rounded-lg border border-separator">
    <EmptyTitle>{title}</EmptyTitle>
    {children && <EmptyDescription>{children}</EmptyDescription>}
  </Empty>
)

const Reading = () => (
  <div role="status">
    <span className="sr-only">Reading your filing rules…</span>
    <Skeleton className="h-28 w-full rounded-lg" />
  </div>
)

/** A read that was refused, or failed for another reason. */
function NotRead({
  error,
  signIn,
  onRetry,
}: {
  error: unknown
  signIn: boolean
  onRetry: () => void
}) {
  if (hasStatus(error, 401, 403))
    return signIn ? (
      <Unavailable title="Sign in again to see your filing rules">
        <SignInAgain />
      </Unavailable>
    ) : (
      <Unavailable title="Theorem refused to show your filing rules">
        This deployment has no sign-in. Ask whoever runs it to check its access.
      </Unavailable>
    )
  return (
    <Unavailable title="Theorem did not read your filing rules">
      {describeError(error)}{' '}
      <Button size="sm" variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </Unavailable>
  )
}

/** The person's filing rules. `linked` is the rule a link asked for. */
export function FilingRules({ linked }: { linked?: string }) {
  const session = useFilingOwner()
  const signIn = useSignInConfigured()
  const { owner } = session

  return (
    <OwnerContext.Provider value={owner ?? ''}>
      <div className="flex flex-col gap-4">
        <p role="status" className="text-sm text-ink-muted empty:sr-only">
          {owner &&
            session.switched &&
            'Your sign-in changed. These are the filing rules of the account signed in now.'}
        </p>
        {owner ? (
          <Rules key={owner} owner={owner} linked={linked} />
        ) : session.error ? (
          <NotRead
            error={session.error}
            signIn={signIn}
            onRetry={() => void session.retry()}
          />
        ) : (
          <Reading />
        )}
      </div>
    </OwnerContext.Provider>
  )
}

/** One account's rules; it is made anew when the account changes. */
function Rules({ owner, linked }: { owner: string; linked?: string }) {
  const client = useQueryClient()
  const signIn = useSignInConfigured()
  const rules = useFilingRules(owner)
  const collections = useCollections(owner)
  const rulesKey = [...filingRulesKey, owner]
  const [states, setStates] = useState<Record<string, RuleState>>({})
  // Said aloud as it changes; a card can move to another group and take focus with it.
  const [status, setStatus] = useState<{
    text: string
    /** The rule it is about, at the version it was said of. */
    about?: { id: string; version: number }
  }>({ text: '' })
  // A failure whose card is no longer on the page.
  const [orphaned, setOrphaned] = useState('')
  // A new object each time, so the same place can be asked for twice.
  const [focus, setFocus] = useState<{
    id?: string
    selector?: string
    ruleId: string
  }>()
  const patch = (ruleId: string, next: Partial<RuleState>) =>
    setStates((all) => ({ ...all, [ruleId]: { ...all[ruleId], ...next } }))

  const change = useMutation({
    mutationFn: (input: Change) =>
      asOwner(owner, (guard) => write(input, guard)),
    onSuccess: async (saved, { rule, action }) => {
      // A read already under way could answer with the rule as it was.
      await client.cancelQueries({ queryKey: rulesKey })
      // Named as the card was, or is now, so two rules in one folder differ.
      const before = client.getQueryData<FilingRuleList>(rulesKey)
      client.setQueryData<FilingRuleList>(
        rulesKey,
        (list) =>
          list && {
            ...list,
            rules: saved
              ? list.rules.map((old) => (old.id === rule.id ? saved : old))
              : list.rules.filter((old) => old.id !== rule.id),
          },
      )
      setStates((all) => ({
        ...all,
        [rule.id]: saved
          ? { notice: { text: DONE[action], version: saved.version } }
          : {},
      }))
      const listed = (saved
        ? client.getQueryData<FilingRuleList>(rulesKey)
        : before
      )?.rules ?? [saved || rule]
      setStatus({
        text: `${DONE[action]} ${ruleNames(listed).get(rule.id)?.text}.`,
        about: saved && { id: rule.id, version: saved.version },
      })
      setFocus({
        id: saved ? cardId(rule.id) : 'filing-rules-status',
        ruleId: rule.id,
      })
    },
    onError: async (error, { rule, action }) => {
      let failure = failureOf(error)
      if (failure.folders) void collections.refetch()
      if (failure.reread) {
        try {
          await client.refetchQueries(
            { queryKey: rulesKey },
            { throwOnError: true },
          )
          if (failure.conflict) {
            const now = client
              .getQueryData<FilingRuleList>(rulesKey)
              ?.rules.find((old) => old.id === rule.id)
            // Only a version that was read is said to be shown.
            failure = {
              ...failure,
              text: `${failure.text} ${
                !now
                  ? 'It is no longer there.'
                  : now.version === rule.version
                    ? 'Try again.'
                    : action === 'save'
                      ? 'Its current values are shown beside your changes.'
                      : 'Its latest version is shown now. Check it, then try again.'
              }`,
            }
          }
        } catch {
          failure = {
            ...failure,
            text: `${failure.text} Its latest version could not be read, so reload this page before trying again.`,
          }
        }
      }
      setStatus({ text: '' })
      const list = client.getQueryData<FilingRuleList>(rulesKey)
      if (list && !list.rules.some((old) => old.id === rule.id)) {
        setOrphaned(failure.text)
        setStates((all) => ({ ...all, [rule.id]: {} }))
        setFocus({ id: 'filing-rules-failure', ruleId: rule.id })
        return
      }
      patch(rule.id, { busy: undefined, failure })
      setFocus({ id: failureId(rule.id), ruleId: rule.id })
    },
  })

  const act = (rule: FilingRule, action: Action, edit?: FilingRuleEdit) => {
    patch(rule.id, { busy: action, notice: undefined, failure: undefined })
    setStatus({ text: BUSY[action] })
    setOrphaned('')
    change.mutate({ rule, action, edit })
  }

  // The button that was pressed is gone or was disabled, so focus is put on the
  // answer, unless the person has since gone to work somewhere else.
  useEffect(() => {
    if (!focus) return
    const at = document.activeElement
    const card = document
      .getElementById(cardId(focus.ruleId))
      ?.closest('article')
    if (!at || at === document.body || card?.contains(at)) {
      const target = focus.selector
        ? card?.querySelector<HTMLElement>(focus.selector)
        : focus.id
          ? document.getElementById(focus.id)
          : null
      target?.focus()
    }
  }, [focus])

  const loaded = !!rules.data
  useEffect(() => {
    if (!linked || !loaded) return
    const heading = document.getElementById(cardId(linked))
    heading?.focus()
    heading?.scrollIntoView({ block: 'start' })
  }, [linked, loaded])

  if (rulesNotServed(rules.error))
    return (
      <Unavailable title="Filing rules are not available on this server yet">
        Nothing to set here until they are.
      </Unavailable>
    )
  if (hasStatus(rules.error, 401, 403))
    return (
      <NotRead
        error={rules.error}
        signIn={signIn}
        onRetry={() => void rules.refetch()}
      />
    )
  if (problemOf(rules.error).code === 'rule_not_found')
    return signIn ? (
      <Unavailable title="This sign-in cannot see filing rules">
        They belong to the person who signed in. <SignInAgain />
      </Unavailable>
    ) : (
      <Unavailable title="Filing rules belong to a signed-in person">
        This deployment has no sign-in, so there are none to show.
      </Unavailable>
    )
  if (rules.isPending) return <Reading />
  if (!rules.data)
    return (
      <NotRead
        error={rules.error}
        signIn={signIn}
        onRetry={() => void rules.refetch()}
      />
    )
  if (!Array.isArray(rules.data.rules))
    return (
      <Unavailable title="Filing rules are not available on this server yet">
        Nothing to set here until they are.
      </Unavailable>
    )

  const { rules: all, unreadable = [] } = rules.data
  const names = ruleNames(all)
  const { about } = status
  // What was said of a rule is not left standing once the rule has moved on.
  const stale =
    !!about &&
    !all.some((r) => r.id === about.id && r.version === about.version)
  // An editor goes with its card, so the reason is said.
  const editedGone = Object.entries(states).some(
    ([id, state]) =>
      state.draft && !state.busy && !all.some((rule) => rule.id === id),
  )
  return (
    <div className="flex flex-col gap-6">
      <p
        id="filing-rules-status"
        role="status"
        tabIndex={-1}
        className="text-sm text-ink-muted empty:sr-only"
      >
        {stale ? '' : status.text}
      </p>
      {editedGone && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-error-ink"
        >
          A rule you were editing is no longer there, so your changes to it
          cannot be saved.
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              setStates((current) =>
                Object.fromEntries(
                  Object.entries(current).filter(
                    ([id, item]) =>
                      !item.draft ||
                      item.busy ||
                      all.some((rule) => rule.id === id),
                  ),
                ),
              )
            }
          >
            Dismiss
          </Button>
        </p>
      )}
      {orphaned && (
        <p
          id="filing-rules-failure"
          role="alert"
          tabIndex={-1}
          className="text-sm text-error-ink"
        >
          {orphaned}
        </p>
      )}
      {rules.error && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-error-ink"
        >
          This list may be out of date: it could not be read again.{' '}
          {describeError(rules.error)}
          <Button
            size="xs"
            variant="outline"
            onClick={() => void rules.refetch()}
          >
            Try again
          </Button>
        </p>
      )}
      {linked && !all.some((rule) => rule.id === linked) && (
        <p role="status" className="text-sm text-ink-muted">
          The rule you followed a link to is no longer here.
        </p>
      )}
      {!all.length && !unreadable.length && (
        <Unavailable title="No filing rules">
          A rule an agent proposes waits here until you turn it on.
        </Unavailable>
      )}
      {GROUPS.map((group) => {
        const inGroup = all.filter((rule) => rule.state === group.state)
        if (!inGroup.length) return null
        return (
          <SettingsSection
            key={group.state}
            title={group.title}
            description={group.description}
          >
            <div className="flex flex-col gap-3">
              {inGroup.map((rule) => (
                <RuleCard
                  key={rule.id}
                  rule={rule}
                  name={names.get(rule.id)!}
                  state={states[rule.id] ?? {}}
                  collections={collections.data}
                  collectionsFailed={!collections.data && !!collections.error}
                  onRetryCollections={() => void collections.refetch()}
                  onEdit={() => {
                    patch(rule.id, {
                      draft: {},
                      base: rule,
                      notice: undefined,
                    })
                    setFocus({
                      selector: 'select[aria-label="Folder"]',
                      ruleId: rule.id,
                    })
                  }}
                  onDraft={(draft, base) =>
                    patch(rule.id, { draft, base, notice: undefined })
                  }
                  onClose={() => {
                    patch(rule.id, {
                      draft: undefined,
                      base: undefined,
                      failure: undefined,
                    })
                    setFocus({ id: cardId(rule.id), ruleId: rule.id })
                  }}
                  onAct={(action, edit, version) =>
                    act(
                      version === undefined ? rule : { ...rule, version },
                      action,
                      edit,
                    )
                  }
                />
              ))}
            </div>
          </SettingsSection>
        )
      })}
      {!!unreadable.length && (
        <SettingsSection
          title="Could not be read"
          description={
            unreadable.length === 1
              ? '1 stored rule is withheld and files nothing.'
              : `${unreadable.length} stored rules are withheld and file nothing.`
          }
        >
          <ul className="list-disc pl-5 text-sm wrap-anywhere">
            {unreadable.map((why, index) => (
              <li key={index}>{why}</li>
            ))}
          </ul>
        </SettingsSection>
      )}
    </div>
  )
}
