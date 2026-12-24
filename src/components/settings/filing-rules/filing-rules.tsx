// SOURCING: @tanstack/react-query mutation over components/index/api, coss ui Empty, ui/button and ui/skeleton in the settings frame's sections
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Empty, EmptyDescription, EmptyTitle } from '@/components/coss/empty'
import * as api from '@/components/index/api'
import type {
  FilingRule,
  FilingRuleEdit,
  FilingRuleList,
} from '@/components/index/contract'
import {
  filingRulesKey,
  useCollections,
  useFilingRules,
} from '@/components/index/queries'
import { SettingsSection } from '@/components/settings/settings-frame'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { describeError, hasStatus } from '@/lib/theorem/client'
import { BUSY, RuleCard, cardId, failureId } from './card'
import type { Action, RuleState } from './card'
import { SignInAgain } from './sign-in'
import {
  GROUPS,
  failureOf,
  folderName,
  problemOf,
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
async function write({
  rule,
  action,
  edit,
}: Change): Promise<FilingRule | undefined> {
  switch (action) {
    case 'turn-on':
      return api.turnOnFilingRule(rule.id, rule.version)
    case 'pause':
      return api.pauseFilingRule(rule.id, rule.version)
    case 'save':
      return api.changeFilingRule(rule.id, rule.version, edit!)
    case 'delete':
      await api.deleteFilingRule(rule.id, rule.version)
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

/** The person's filing rules. `linked` is the rule a link asked for. */
export function FilingRules({ linked }: { linked?: string }) {
  const client = useQueryClient()
  const rules = useFilingRules()
  const collections = useCollections()
  const [states, setStates] = useState<Record<string, RuleState>>({})
  // Said aloud as it changes; a card can move to another group and take focus with it.
  const [status, setStatus] = useState('')
  // A failure whose card is no longer on the page.
  const [orphaned, setOrphaned] = useState('')
  // A new object each time, so the same place can be asked for twice.
  const [focus, setFocus] = useState<{ id: string }>()
  const patch = (ruleId: string, next: Partial<RuleState>) =>
    setStates((all) => ({ ...all, [ruleId]: { ...all[ruleId], ...next } }))

  const change = useMutation({
    mutationFn: write,
    onSuccess: async (saved, { rule, action }) => {
      // A read already under way could answer with the rule as it was.
      await client.cancelQueries({ queryKey: filingRulesKey })
      client.setQueryData<FilingRuleList>(
        filingRulesKey,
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
        [rule.id]: { notice: DONE[action] },
      }))
      setStatus(`${DONE[action]} File into ${folderName(saved || rule)}.`)
      setFocus({ id: saved ? cardId(rule.id) : 'filing-rules-status' })
    },
    onError: async (error, { rule }) => {
      let failure = failureOf(error)
      if (failure.reread) {
        try {
          await client.refetchQueries(
            { queryKey: filingRulesKey },
            { throwOnError: true },
          )
        } catch {
          failure = {
            ...failure,
            text: `${failure.text} Its latest version could not be read, so reload this page before trying again.`,
          }
        }
      }
      setStatus('')
      const list = client.getQueryData<FilingRuleList>(filingRulesKey)
      if (list && !list.rules.some((old) => old.id === rule.id)) {
        setOrphaned(failure.text)
        setStates((all) => ({ ...all, [rule.id]: {} }))
        setFocus({ id: 'filing-rules-failure' })
        return
      }
      patch(rule.id, { busy: undefined, failure })
      setFocus({ id: failureId(rule.id) })
    },
  })

  const act = (rule: FilingRule, action: Action, edit?: FilingRuleEdit) => {
    patch(rule.id, { busy: action, notice: undefined, failure: undefined })
    setStatus(BUSY[action])
    setOrphaned('')
    change.mutate({ rule, action, edit })
  }

  // The button that was pressed is gone or was disabled, so focus is put on the answer.
  useEffect(() => {
    if (focus) document.getElementById(focus.id)?.focus()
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
      <Unavailable title="Sign in again to see your filing rules">
        <SignInAgain />
      </Unavailable>
    )
  if (problemOf(rules.error).code === 'rule_not_found')
    return (
      <Unavailable title="This sign-in cannot see filing rules">
        They belong to the person who signed in. <SignInAgain />
      </Unavailable>
    )
  if (rules.isPending)
    return (
      <div role="status">
        <span className="sr-only">Reading your filing rules…</span>
        <Skeleton className="h-28 w-full rounded-lg" />
      </div>
    )
  if (!rules.data)
    return (
      <Unavailable title="Theorem did not read your filing rules">
        {describeError(rules.error)}{' '}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void rules.refetch()}
        >
          Try again
        </Button>
      </Unavailable>
    )

  const { rules: all, unreadable = [] } = rules.data
  return (
    <div className="flex flex-col gap-6">
      <p
        id="filing-rules-status"
        role="status"
        tabIndex={-1}
        className="text-sm text-ink-muted empty:sr-only"
      >
        {status}
      </p>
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
                  state={states[rule.id] ?? {}}
                  collections={collections.data}
                  collectionsFailed={!collections.data && !!collections.error}
                  onRetryCollections={() => void collections.refetch()}
                  onDraft={(draft) =>
                    patch(rule.id, { draft, notice: undefined })
                  }
                  onClose={() => {
                    patch(rule.id, { draft: undefined, failure: undefined })
                    setFocus({ id: cardId(rule.id) })
                  }}
                  onAct={(action, edit) => act(rule, action, edit)}
                />
              ))}
            </div>
          </SettingsSection>
        )
      })}
      {!!unreadable.length && (
        <SettingsSection
          title="Could not be read"
          description="These stored rules file nothing."
        >
          <ul className="list-disc pl-5 text-sm wrap-anywhere">
            {unreadable.map((why) => (
              <li key={why}>{why}</li>
            ))}
          </ul>
        </SettingsSection>
      )}
    </div>
  )
}
