// SOURCING: none — the plain-language wording of a filing rule, its order on the page and what a refusal means
import { TheoremError } from '@theoremharness/sdk'
import { NotSent } from '@/components/connections/personal-context-api'
import { RulesNotServed } from '@/components/index/api'
import type {
  FilingRule,
  FilingRulePredicate,
} from '@/components/index/contract'
import { describeError, hasStatus } from '@/lib/theorem/client'

/** Proposals wait at the top, then the rules that act, then the ones set aside. */
export const GROUPS = [
  {
    state: 'pending-consent',
    title: 'Waiting for you',
    description:
      'Proposed rules. None of these files anything until you turn it on.',
  },
  { state: 'active', title: 'On', description: undefined },
  { state: 'paused', title: 'Paused', description: undefined },
] as const

export const SOURCES: Record<string, string> = {
  save: 'You saved it',
  mail: 'It came in by mail',
  'watched-file': 'It is a file in a watched folder',
  notification: 'It came from a notification',
  'dispatch-result': 'It is the result of a task you sent out',
  'agent-output': 'An agent made it',
}

/** The fields a person types, with what each is called. */
export const TEXT_CONDITIONS = {
  path_prefix: { label: 'Its path starts with', field: 'path_prefix' },
  mime_class: { label: 'Its file type is', field: 'mime_class' },
  subject_contains: {
    label: 'Its subject contains',
    field: 'subject_contains',
  },
  mailbox_id: { label: 'It is in the mailbox', field: 'mailbox_id' },
} as const

export type TextKind = keyof typeof TEXT_CONDITIONS

export const textOf = (predicate: FilingRulePredicate): string =>
  (predicate as unknown as Record<string, string>)[
    TEXT_CONDITIONS[predicate.kind as TextKind].field
  ] ?? ''

export function conditionText(predicate: FilingRulePredicate): string {
  switch (predicate.kind) {
    // Matched on the saved contact alone, so the addresses stored beside it are
    // not shown as what will match. The list of rules carries no contact name.
    case 'sender_entity':
      return 'The sender is a saved contact (name not shown)'
    case 'source':
      return SOURCES[predicate.source] ?? `It came from ${predicate.source}`
    case 'path_prefix':
    case 'mime_class':
    case 'subject_contains':
    case 'mailbox_id':
      return `${TEXT_CONDITIONS[predicate.kind].label} “${textOf(predicate)}”`
    default:
      return 'A condition this page cannot describe yet'
  }
}

export const folderName = (rule: FilingRule) =>
  rule.destinationName ?? 'a folder that no longer exists'

/** A rule's name; `folder` is apart so that it can be isolated from the words round it. */
export type RuleName = {
  before: string
  folder?: string
  after: string
  text: string
}

const named = (before: string, folder?: string, after = ''): RuleName => ({
  before,
  folder,
  after,
  text: `${before}${folder ?? ''}${after}`,
})

/**
 * A name for each rule, for headings and button labels. Rules that file into
 * the same folder are told apart by their conditions, then by a number.
 */
export function ruleNames(rules: FilingRule[]): Map<string, RuleName> {
  const plain = rules.map((rule) =>
    rule.destinationName === null
      ? named('Folder no longer exists')
      : named('File into ', rule.destinationName),
  )
  const shared = (names: RuleName[], at: number) =>
    names.filter((name) => name.text === names[at]!.text).length > 1
  const told = plain.map((name, at) =>
    shared(plain, at)
      ? named(
          name.before,
          name.folder,
          ` (${rules[at]!.predicates.map(conditionText).join('; ')})`,
        )
      : name,
  )
  return new Map(
    told.map((name, at) => {
      if (!shared(told, at)) return [rules[at]!.id, name]
      const number = told
        .slice(0, at + 1)
        .filter((other) => other.text === name.text).length
      return [
        rules[at]!.id,
        named(name.before, name.folder, `${name.after}, ${number}`),
      ]
    }),
  )
}

/** Who proposed or wrote a rule. An agent's name is added by the card. */
export function proposerText(rule: FilingRule): string {
  const actor = rule.proposedBy
  if (actor) {
    switch (actor.kind) {
      case 'human':
        return 'Proposed by a person'
      case 'agent':
        return actor.id ? 'Proposed by the agent' : 'Proposed by an agent'
      case 'external':
        return 'Proposed by a connected app'
      case 'engine':
        return 'Proposed by Theorem'
    }
  }
  return rule.provenance === 'user' ? 'Written by you' : 'Imported'
}

export const day = (ms: number) =>
  Number.isFinite(ms)
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(ms)
    : ''

export function filedText(rule: FilingRule): string {
  // The count covers the person's own documents, so none is not "never".
  if (!rule.filedCount) return 'No filed documents to show'
  const count = `Filed ${rule.filedCount} ${rule.filedCount === 1 ? 'document' : 'documents'}`
  return typeof rule.lastFiledAtMs === 'number' &&
    Number.isFinite(rule.lastFiledAtMs)
    ? `${count}, the last on ${day(rule.lastFiledAtMs)}`
    : count
}

export const problemOf = (error: unknown) => {
  const body =
    error instanceof TheoremError &&
    error.body &&
    typeof error.body === 'object'
      ? (error.body as Record<string, unknown>)
      : undefined
  const text = (value: unknown) =>
    typeof value === 'string' ? value : undefined
  return { code: text(body?.code), detail: text(body?.detail) }
}

/** The server has no filing rule routes, as against having no such rule. */
export const rulesNotServed = (error: unknown) =>
  error instanceof RulesNotServed ||
  hasStatus(error, 405, 501) ||
  (hasStatus(error, 404) &&
    !['rule_not_found', 'collection_not_found'].includes(
      problemOf(error).code ?? '',
    ))

export type Failure = {
  text: string
  /** The person has to sign in again before anything can change. */
  signIn?: boolean
  /** What is on screen is out of date and is to be read again. */
  reread?: boolean
  /** A folder that was offered is gone, so the folders are read again. */
  folders?: boolean
  /** The rule had moved on; what to add depends on what the reread shows. */
  conflict?: boolean
}

export function failureOf(error: unknown): Failure {
  const { code, detail } = problemOf(error)
  if (error instanceof NotSent)
    return { text: `Nothing was changed. ${error.message}` }
  if (hasStatus(error, 401, 403))
    return { text: 'Nothing was changed.', signIn: true }
  if (code === 'rule_version_conflict')
    return {
      text: 'Nothing was changed: this rule was changed somewhere else.',
      reread: true,
      conflict: true,
    }
  if (hasStatus(error, 404) && code === 'collection_not_found')
    return {
      text: 'Nothing was changed: that folder is no longer there. Choose another with Edit.',
      reread: true,
      folders: true,
    }
  if (hasStatus(error, 409))
    return {
      text: `Nothing was changed. ${detail ?? describeError(error)}`,
      reread: true,
    }
  if (hasStatus(error, 404) && code === 'rule_not_found')
    return {
      text: 'Nothing was changed: that rule is no longer there.',
      reread: true,
    }
  if (hasStatus(error, 422))
    return { text: `Nothing was changed. ${detail ?? describeError(error)}` }
  if (rulesNotServed(error))
    return {
      text: 'Filing rules are not available on this server yet.',
      reread: true,
    }
  // No answer, or a server failure: the change may or may not have been kept.
  return {
    text: `Theorem did not confirm the change. ${error instanceof TheoremError ? describeError(error) : 'Check your connection.'}`,
    reread: true,
  }
}

/** What a refused or unanswered move of a filed document means. */
export function moveFailureOf(error: unknown): Failure {
  const { code, detail } = problemOf(error)
  if (error instanceof NotSent)
    return { text: `Nothing was moved. ${error.message}` }
  if (hasStatus(error, 401, 403))
    return { text: 'Nothing was moved.', signIn: true }
  if (hasStatus(error, 404) && code === 'collection_not_found')
    return {
      text: 'Nothing was moved: that folder is no longer there.',
      folders: true,
    }
  if (hasStatus(error, 409))
    return {
      text: 'Nothing was moved: this document was filed again meanwhile. Reading the list again.',
      reread: true,
    }
  if (hasStatus(error, 404))
    return {
      text: 'Nothing was moved: that filing is no longer there.',
      reread: true,
    }
  if (hasStatus(error, 422))
    return { text: `Nothing was moved. ${detail ?? describeError(error)}` }
  return {
    text: `Theorem did not confirm the move. ${error instanceof TheoremError ? describeError(error) : 'Check your connection.'}`,
    reread: true,
  }
}
