// SOURCING: SPEC-THEOREM-MEMORY-AND-DISCOVERY-1.0 §4, §6, §9 & api-contract.md §1, §3, §4 — pure domain presentation models for epistemic badges, calibration-only percentages, seven distinct dates, activity feed filtering/grouping, forget truthfulness, and fork isolation
import { TheoremError } from '@theoremharness/sdk'
import { describeError } from '@/lib/theorem/client'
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
  'Full erasure removes stored copies and derivatives; without retaining a minimal suppression marker, a brand-new future import could re-introduce the same statement.'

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
  push('Used by', dates.usedAt)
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
    label: 'Strict isolation',
    variant: 'success',
    detail:
      'Excluded evidence, aliases, summaries, caches, and re-acquisition tools are isolated from this fork.',
  },
  limited: {
    label: 'Limited isolation',
    variant: 'warning',
    detail:
      'Some inseparable or untraceable material prevents full strict isolation.',
  },
  declined: {
    label: 'Declined',
    variant: 'error',
    detail:
      'Strict comparison was declined because excluded material could not be isolated cleanly.',
  },
}

export function describeIsolationMode(
  mode: ForkIsolationMode,
  untraceableReasons: readonly string[] = [],
): IsolationBadgeMeta & { readonly reasons: readonly string[] } {
  return { ...ISOLATION_META[mode], reasons: untraceableReasons }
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
  return value === null ? null : nonEmpty(value)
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
    category: raw.category as ActivityCategory,
    summary: nonEmpty(raw.summary)!,
    priorValue: raw.priorValue,
    nextValue: raw.nextValue,
    validFrom: nonEmpty(raw.validFrom),
    validTo: readValidTo(raw.validTo),
    recordedAt: nonEmpty(raw.recordedAt)!,
    occurredAt: nonEmpty(raw.occurredAt),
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

/** The answer to a refused decision, in words a person would use. */
export function describeDecisionError(error: unknown): string {
  if (error instanceof TheoremError && error.statusCode === 409) {
    return 'This changed since you opened it. Close it, open it again and try again.'
  }
  return describeError(error)
}

const DISPATCH_REFUSALS: Readonly<Record<string, string>> = {
  draft_basis_stale:
    'This draft used an older value, so it was not marked as sent. Update the draft first.',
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

const pad = (n: number) => String(n).padStart(2, '0')

/** An ISO timestamp as the value of a datetime-local input, in the person's time zone. */
export function isoToLocalInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The value of a datetime-local input as an ISO timestamp; empty when it is not a time. */
export function localInputToIso(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

/** Names the time the inspector is showing, so a past answer is never mistaken for today's. */
export function describeCutoff(validOn: string, knownAt: string): string {
  const parts: string[] = []
  if (validOn) parts.push(`Applying on ${validOn}`)
  if (knownAt) parts.push(`As known on ${new Date(knownAt).toLocaleString()}`)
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
    premise.speaker && known !== 'your note' ? `, said by ${premise.speaker}` : ''
  return `From ${named}${on}${by}.`
}
