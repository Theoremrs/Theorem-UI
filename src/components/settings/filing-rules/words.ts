// SOURCING: none — the plain-language wording of a filing rule, its order on the page and what a refusal means
import { TheoremError } from '@theoremharness/sdk'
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
    case 'sender_entity':
      return predicate.addresses.length
        ? `The sender is ${predicate.addresses.join(' or ')}`
        : 'The sender is one particular contact'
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

/** A short name for a rule, for headings and button labels. */
export const ruleName = (rule: FilingRule) => `File into ${folderName(rule)}`

export function proposerText(rule: FilingRule): string {
  const actor = rule.proposedBy
  if (actor) {
    switch (actor.kind) {
      case 'human':
        return 'Proposed by a person'
      case 'agent':
        return actor.id
          ? `Proposed by the agent ${actor.id}`
          : 'Proposed by an agent'
      case 'external':
        return 'Proposed by a connected app'
      case 'engine':
        return 'Proposed by Theorem'
    }
  }
  return rule.provenance === 'user' ? 'Written by you' : 'Imported'
}

export const day = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(ms)

export function filedText(rule: FilingRule): string {
  // The count covers the person's own documents, so none is not "never".
  if (!rule.filedCount) return 'No filed documents to show'
  const count = `Filed ${rule.filedCount} ${rule.filedCount === 1 ? 'document' : 'documents'}`
  return typeof rule.lastFiledAtMs === 'number'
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
  hasStatus(error, 405) ||
  (hasStatus(error, 404) && problemOf(error).code !== 'rule_not_found')

export type Failure = {
  text: string
  /** The person has to sign in again before anything can change. */
  signIn?: boolean
  /** What is on screen is out of date and was read again. */
  reread?: boolean
}

export function failureOf(error: unknown): Failure {
  const { code, detail } = problemOf(error)
  if (hasStatus(error, 401, 403))
    return {
      text: 'Nothing was changed. Sign in again, then try again.',
      signIn: true,
    }
  if (code === 'rule_version_conflict')
    return {
      text: 'Nothing was changed: this rule was changed somewhere else. Its latest version is shown now. Check it, then try again.',
      reread: true,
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
  const { detail } = problemOf(error)
  if (hasStatus(error, 401, 403))
    return {
      text: 'Nothing was moved. Sign in again, then try again.',
      signIn: true,
    }
  if (hasStatus(error, 409))
    return {
      text: 'Nothing was moved: this document was filed again meanwhile. The list has been read again.',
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
