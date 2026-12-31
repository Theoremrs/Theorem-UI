// SOURCING: SPEC-THEOREM-MEMORY-AND-DISCOVERY-1.0 §4, §6, §9 & api-contract.md §1, §3, §4 — pure domain presentation models for epistemic badges, calibration-only percentages, seven distinct dates, activity feed filtering/grouping, forget truthfulness, and fork isolation
import { TheoremError } from '@theoremharness/sdk'
import { describeError } from '@/lib/theorem/client'
import { plainSummary, plainTime } from '@/lib/theorem/memory'
import type {
  ActivityCategory,
  BeliefActivityEntry,
  BeliefAssessmentView,
  BeliefDates,
  EpistemicBadge,
  ForkIsolationMode,
} from '@/lib/theorem/memory'

export type EpistemicIconKind =
  | 'user'
  | 'check'
  | 'help'
  | 'alert'
  | 'x'
  | 'dashed'
  | 'eye_off'
  | 'clock'

export interface EpistemicBadgeMeta {
  readonly label: string
  readonly variant:
    | 'info'
    | 'success'
    | 'secondary'
    | 'warning'
    | 'error'
    | 'outline'
  readonly icon: EpistemicIconKind
  readonly description: string
}

/** Epistemic status badges rendered independently of confidence, pairing hue + text + icon. */
export const EPISTEMIC_BADGE_META: Record<EpistemicBadge, EpistemicBadgeMeta> =
  {
    you_told_me: {
      label: 'You told me',
      variant: 'info',
      icon: 'user',
      description: 'Directly stated by you.',
    },
    you_confirmed: {
      label: 'You confirmed',
      variant: 'success',
      icon: 'check',
      description: 'Reviewed and confirmed by you.',
    },
    tentative: {
      label: 'Tentative',
      variant: 'secondary',
      icon: 'help',
      description: 'Proposed hypothesis awaiting review.',
    },
    disputed: {
      label: 'Disputed',
      variant: 'warning',
      icon: 'alert',
      description: 'Conflicting or undercut evidence exists.',
    },
    no_longer_supported: {
      label: 'No longer supported',
      variant: 'error',
      icon: 'x',
      description: 'Sole supporting evidence disappeared or was defeated.',
    },
    unknown: {
      label: 'Unknown',
      variant: 'outline',
      icon: 'dashed',
      description: 'No eligible evidence established a value at this cutoff.',
    },
    withheld: {
      label: 'Withheld',
      variant: 'outline',
      icon: 'eye_off',
      description: 'Kept out by your current privacy or scope permissions.',
    },
    incomplete: {
      label: 'Incomplete',
      variant: 'warning',
      icon: 'clock',
      description:
        'Evaluation truncated, cyclic, or awaiting background recomputation.',
    },
  }

export const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  learned: 'Learned',
  challenged: 'Challenged',
  corrected: 'Corrected',
  no_longer_applies: 'No longer applies',
  used: 'Used',
}

export const FORGET_EXPLANATION =
  'Forgetting removes stored copies and anything derived from them. A later import could bring the same statement back.'

export type ConfidenceDisplay =
  | {
      readonly calibrated: true
      readonly percentLabel: string
      readonly predicts: string
      readonly sampleCoverage: number
      readonly calibratedAt: string
      readonly modelVersion: string
    }
  | {
      readonly calibrated: false
      readonly level: BeliefAssessmentView['strength']['level']
      readonly independentSources: number
      readonly counterexamples: number
      readonly summary: string
      readonly recency: string
    }

/**
 * Displays a percentage ONLY when validated calibration metadata is present.
 * Otherwise surfaces evidence strength, independent source count, recency, and counterexamples.
 */
export function formatConfidenceDisplay(
  assessment: BeliefAssessmentView,
): ConfidenceDisplay {
  const cal = assessment.calibration
  if (cal) {
    return {
      calibrated: true,
      percentLabel: `${Math.round(cal.probability * 100)}%`,
      predicts: cal.predicts,
      sampleCoverage: cal.sampleCoverage,
      calibratedAt: cal.calibratedAt,
      modelVersion: cal.modelVersion,
    }
  }
  return {
    calibrated: false,
    level: assessment.strength.level,
    independentSources: assessment.strength.independentSources,
    counterexamples: assessment.strength.counterexamples,
    summary: assessment.strength.summary,
    recency: assessment.dates.lastChangedAt,
  }
}

export interface BeliefDateRow {
  readonly label: string
  readonly value: string
}

export function extractBeliefDates(dates: BeliefDates): {
  readonly rows: BeliefDateRow[]
  readonly reconstructed: boolean
  readonly reconstructedAt?: string
  readonly reportedFormedAt?: string
} {
  const rows: BeliefDateRow[] = []
  const push = (label: string, value: string | null | undefined) => {
    if (value) rows.push({ label, value })
  }
  push('First proposed', dates.firstProposedAt)
  push('Accepted', dates.acceptedAt)
  if (
    dates.firstEverAcceptedAt &&
    dates.firstEverAcceptedAt !== dates.acceptedAt
  ) {
    push('First-ever accepted', dates.firstEverAcceptedAt)
  }
  push(
    'Applies from',
    dates.validFrom && dates.validTo
      ? `${dates.validFrom} to ${dates.validTo}`
      : dates.validFrom,
  )
  push('Last changed', dates.lastChangedAt)
  push('Last used', dates.usedAt)
  return {
    rows,
    reconstructed: Boolean(dates.reconstructedAt),
    reconstructedAt: dates.reconstructedAt,
    reportedFormedAt: dates.reportedFormedAt,
  }
}

export interface ActivityIssueGroup {
  readonly issueKey: string
  readonly entries: BeliefActivityEntry[]
}

export function filterAndGroupActivity(
  entries: readonly BeliefActivityEntry[],
  filter: ActivityCategory | 'all',
  groupBy: 'chronological' | 'issue',
): {
  readonly chronological: BeliefActivityEntry[]
  readonly groups: ActivityIssueGroup[]
} {
  const visible =
    filter === 'all'
      ? [...entries]
      : entries.filter((entry) => entry.category === filter)
  if (groupBy === 'chronological') {
    return { chronological: visible, groups: [] }
  }
  const byIssue = new Map<string, BeliefActivityEntry[]>()
  for (const entry of visible) {
    const list = byIssue.get(entry.issueKey) ?? []
    list.push(entry)
    byIssue.set(entry.issueKey, list)
  }
  const groups = [...byIssue.entries()].map(([issueKey, list]) => ({
    issueKey,
    entries: list,
  }))
  return { chronological: visible, groups }
}

export function formatStaleDraftAlert(
  staleDraftIds: readonly string[],
): string | undefined {
  if (!staleDraftIds.length) return undefined
  return staleDraftIds.length === 1
    ? '1 unsent draft needs review'
    : `${staleDraftIds.length} unsent drafts need review`
}

export interface IsolationBadgeMeta {
  readonly label: string
  readonly variant: 'success' | 'warning' | 'error'
  readonly detail: string
}

const ISOLATION_META: Record<ForkIsolationMode, IsolationBadgeMeta> = {
  strict: {
    label: 'Fully left out',
    variant: 'success',
    detail: 'What you left out is kept out of this comparison.',
  },
  limited: {
    label: 'Partly left out',
    variant: 'warning',
    detail: 'Some material cannot be separated, so part of it stays in.',
  },
  declined: {
    label: 'Cannot compare',
    variant: 'error',
    detail: 'What you want left out cannot be cleanly separated.',
  },
}

export function describeIsolationMode(
  mode: ForkIsolationMode,
  untraceableReasons: readonly string[] = [],
): IsolationBadgeMeta & { readonly reasons: readonly string[] } {
  return { ...ISOLATION_META[mode], reasons: untraceableReasons }
}

const MIXED_SUMMARY_OMITTED = /^omitted mixed summary\b/i
const FORK_EDIT_DROPPED = /^fork edit\b.*no longer applies/i

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`

/**
 * Plain-language notice for SPEC §9.1 incomplete fork coverage.
 * Never echoes raw server reason strings, which may carry internal IDs or error details.
 */
export function describeIncompleteCoverage(
  reasons: readonly string[] | undefined,
): string | undefined {
  const items = (reasons ?? [])
    .filter((reason): reason is string => typeof reason === 'string')
    .map((reason) => reason.trim())
    .filter(Boolean)
  if (!items.length) return undefined

  let mixedSummaries = 0
  let droppedEdits = 0
  let other = 0
  for (const reason of items) {
    if (MIXED_SUMMARY_OMITTED.test(reason)) mixedSummaries += 1
    else if (FORK_EDIT_DROPPED.test(reason)) droppedEdits += 1
    else other += 1
  }

  const parts: string[] = []
  if (mixedSummaries > 0) {
    parts.push(
      `${plural(mixedSummaries, 'mixed summary', 'mixed summaries')} could not be separated and ${mixedSummaries === 1 ? 'was' : 'were'} left out`,
    )
  }
  if (droppedEdits > 0) {
    parts.push(
      `${plural(droppedEdits, 'earlier comparison edit', 'earlier comparison edits')} no longer applied`,
    )
  }
  if (other > 0) {
    parts.push(
      parts.length > 0
        ? `${plural(other, 'other item', 'other items')} could not be included`
        : `${plural(other, 'item', 'items')} could not be included in this view`,
    )
  }
  return `Incomplete coverage: ${parts.join('; ')}.`
}

const VALID_CATEGORIES = new Set<ActivityCategory>([
  'learned',
  'challenged',
  'corrected',
  'no_longer_applies',
  'used',
])

const isObj = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((x): x is string => typeof x === 'string')
    : []
}

function readValidTo(value: unknown): string | null | undefined {
  return value === null ? null : readTime(value)
}

const readTime = (value: unknown): string | undefined => {
  const text = nonEmpty(value)
  return text && plainTime(text)
}

function unwrapPayload(data: unknown): Record<string, unknown> {
  const outer = isObj(data) ? data : {}
  return isObj(outer.payload) ? outer.payload : outer
}

function hasRequiredChangeFields(raw: Record<string, unknown>): boolean {
  const category = raw.category as ActivityCategory
  return (
    Boolean(
      nonEmpty(raw.receiptId) &&
        nonEmpty(raw.issueKey) &&
        nonEmpty(raw.summary) &&
        nonEmpty(raw.recordedAt),
    ) && VALID_CATEGORIES.has(category)
  )
}

/** Decodes `theorem.belief_change.v1` from `theorem-belief_change` data parts. */
export function decodeBeliefChangePart(
  data: unknown,
): BeliefActivityEntry | undefined {
  const raw = unwrapPayload(data)
  if (!hasRequiredChangeFields(raw)) return undefined
  return {
    receiptId: nonEmpty(raw.receiptId)!,
    issueKey: nonEmpty(raw.issueKey)!,
    holder: nonEmpty(raw.holder) ?? 'theorem',
    subjectId: nonEmpty(raw.subjectId) ?? '',
    predicate: nonEmpty(raw.predicate) ?? '',
    predicateLabel: nonEmpty(raw.predicateLabel),
    ...(raw.effectiveAssumed === true ? { effectiveAssumed: true } : {}),
    category: raw.category as ActivityCategory,
    summary: plainSummary(nonEmpty(raw.summary)!),
    priorValue: raw.priorValue,
    nextValue: raw.nextValue,
    validFrom: readTime(raw.validFrom),
    validTo: readValidTo(raw.validTo),
    recordedAt: readTime(raw.recordedAt)!,
    occurredAt: readTime(raw.occurredAt),
    recordRef: nonEmpty(raw.recordRef),
    staleDraftIds: stringArray(raw.staleDraftIds),
    affectedCount:
      typeof raw.affectedCount === 'number' ? raw.affectedCount : 0,
  }
}

/** A belief value as a person reads it. */
export function formatBeliefValue(value: unknown): string {
  if (value === null || value === undefined) return 'nothing'
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** A change of value; one set for the first time is just the value. */
export const describeMove = (from: unknown, to: unknown) =>
  from === null || from === undefined
    ? formatBeliefValue(to)
    : `${formatBeliefValue(from)} → ${formatBeliefValue(to)}`

/** The answer to a refused decision, in words a person would use. */
export function describeDecisionError(error: unknown): string {
  const status = error instanceof TheoremError ? error.statusCode : undefined
  if (status === 409)
    return 'This changed since you read it. Refresh to see it now.'
  if (status === 403 || status === 422)
    return `${describeError(error)}. Nothing was saved.`
  return describeError(error)
}

const DISPATCH_REFUSALS: Readonly<Record<string, string>> = {
  draft_basis_stale:
    'This draft used an older value, so it was not marked as sent.',
  draft_grant_revoked:
    'Access this draft relied on was withdrawn, so it was not marked as sent.',
  draft_not_found: 'This draft no longer exists.',
}

/** Why a draft could not be marked as sent, in words a person would use. */
export function describeDispatchError(error: unknown): string {
  const body = error instanceof TheoremError ? error.body : undefined
  const code = (body as { code?: unknown } | undefined)?.code
  return DISPATCH_REFUSALS[String(code)] ?? describeError(error)
}

/** What a draft count means after a decision. */
export function describeDraftsAffected(draftCount: number): string {
  if (draftCount === 0) return 'Saved.'
  return draftCount === 1
    ? 'Saved. 1 unsent draft used the old value.'
    : `Saved. ${draftCount} unsent drafts used the old value.`
}


/** Names the time the inspector is showing, so a past answer is never mistaken for today's. */
export function describeCutoff(validOn: string, knownAt?: string): string {
  const parts: string[] = []
  if (validOn) parts.push(`Applying on ${validOn}`)
  parts.push(
    knownAt
      ? `As known on ${new Date(knownAt).toLocaleString()}`
      : 'What Theorem knows now',
  )
  return parts.join(' · ')
}

const DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

/** A server date or time in words; what cannot be read as one is kept as sent. */
export function formatDay(value: string): string {
  const at = Date.parse(value)
  return Number.isNaN(at) ? value : DAY.format(at)
}

/**
 * What is said beside a field whose value Theorem is not sure of. A value the
 * person stated or confirmed, and nothing has overtaken, says nothing.
 */
export function fieldMark(assessment: BeliefAssessmentView): string | null {
  const since = formatDay(assessment.dates.lastChangedAt)
  if (assessment.crmFieldRef?.stale) return `Out of date since ${since}`
  switch (assessment.epistemicBadge) {
    case 'you_told_me':
    case 'you_confirmed':
      return null
    case 'tentative':
      return 'Inferred'
    case 'no_longer_supported':
      return `Out of date since ${since}`
    default:
      return EPISTEMIC_BADGE_META[assessment.epistemicBadge].label
  }
}

const SOURCE_KINDS: Record<string, string> = {
  chat: 'a chat',
  note: 'your note',
  mail: 'an email',
  draft: 'a draft',
  session: 'a coding session',
}

/** The server names the signed-in person by their account key. */
export const describeSpeaker = (speaker: string): string =>
  speaker.startsWith('identity:') ? 'you' : speaker

const SCOPE_WORDS: Readonly<Record<string, string>> = {
  standing: 'Always',
  conversation: 'One conversation',
  turn: 'One answer',
}

/** How far a belief reaches, in words; a place it names is already one. */
export const describeScope = (scope: string): string =>
  SCOPE_WORDS[scope] ?? scope

/** One sentence saying where the value came from. */
export function sourceSentence(assessment: BeliefAssessmentView): string {
  const premise = assessment.justifications[0]?.premises[0]
  if (!premise) return assessment.strength.summary
  const ref = premise.sourceRef
  const known = SOURCE_KINDS[ref.split(':')[0]!]
  // A reference a server already put in words is used as it is.
  const named = known ?? (ref.includes(' ') ? ref : 'a source')
  const on =
    premise.occurredAt && !named.includes(' on ')
      ? ` on ${formatDay(premise.occurredAt)}`
      : ''
  const by =
    premise.speaker && known !== 'your note'
      ? `, said by ${describeSpeaker(premise.speaker)}`
      : ''
  return `From ${named}${on}${by}.`
}
