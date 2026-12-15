// SOURCING: zod (an authored table is parsed before it is used). CONTRACTS.md
// C5: "the ending is a pure function of the projected work state and the
// authored ending table". No inference, no clock, no randomness: the same
// projection and table always select the same ending.
//
// Precedence: rules are tried in the order the author wrote them; the first
// rule whose every clause holds wins. When none holds, the table's `default`
// is the ending. A rule with no clauses always holds, so anything after it is
// unreachable; that is the author's choice, not an error.
import { z } from 'zod'
import { deepFreeze, issueLines } from './bounds'
import { RUN_STATUSES, runStatuses, workMetrics } from './work-projection'
import type { VisitorWorkProjection, WorkMetrics } from './work-projection'

export const ENDING_TABLE_VERSION = 1
export const MAX_ENDING_RULES = 64

const endingId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
const count = z.int().nonnegative()
const Counts = z.strictObject({
  branches: count.optional(),
  admitted: count.optional(),
  settled: count.optional(),
  runs: count.optional(),
  artifactChanges: count.optional(),
})

/** Every clause given must hold. */
export const EndingConditionSchema = z.strictObject({
  /** Each metric is at least this. */
  atLeast: Counts.optional(),
  /** Each metric is at most this. */
  atMost: Counts.optional(),
  /** Some run currently has one of these statuses. */
  anyRunStatus: z
    .array(z.enum(RUN_STATUSES))
    .min(1)
    .max(RUN_STATUSES.length)
    .optional(),
  /** Whether an object is selected now. */
  objectSelected: z.boolean().optional(),
})

export const EndingTableSchema = z.strictObject({
  v: z.literal(ENDING_TABLE_VERSION),
  /** The ending when no rule holds. */
  default: endingId,
  rules: z
    .array(z.strictObject({ ending: endingId, when: EndingConditionSchema }))
    .max(MAX_ENDING_RULES),
})

export type EndingCondition = z.infer<typeof EndingConditionSchema>
export type EndingTable = Readonly<z.infer<typeof EndingTableSchema>>

export type ParsedEndingTable =
  | { ok: true; table: EndingTable }
  | { ok: false; issues: ReadonlyArray<string> }

export function parseEndingTable(raw: unknown): ParsedEndingTable {
  const parsed = EndingTableSchema.safeParse(raw)
  return parsed.success
    ? { ok: true, table: deepFreeze(parsed.data) }
    : { ok: false, issues: issueLines(parsed.error.issues) }
}

export interface SelectedEnding {
  ending: string
  /** The index of the rule that held, or null when the default was taken. */
  rule: number | null
}

const METRICS = [
  'branches',
  'admitted',
  'settled',
  'runs',
  'artifactChanges',
] as const

function holds(
  when: EndingCondition,
  metrics: WorkMetrics,
  work: VisitorWorkProjection,
): boolean {
  for (const metric of METRICS) {
    const least = when.atLeast?.[metric]
    if (least !== undefined && metrics[metric] < least) return false
    const most = when.atMost?.[metric]
    if (most !== undefined && metrics[metric] > most) return false
  }
  if (when.anyRunStatus) {
    const present = runStatuses(work)
    if (!when.anyRunStatus.some((status) => present.has(status))) return false
  }
  if (
    when.objectSelected !== undefined &&
    when.objectSelected !== (work.selectedObject !== null)
  ) {
    return false
  }
  return true
}

/** The ending for this work under this table. Total: it always returns a declared ending. */
export function selectEnding(
  work: VisitorWorkProjection,
  table: EndingTable,
): SelectedEnding {
  const metrics = workMetrics(work)
  const index = table.rules.findIndex((rule) => holds(rule.when, metrics, work))
  const rule = index === -1 ? undefined : table.rules[index]
  return rule
    ? { ending: rule.ending, rule: index }
    : { ending: table.default, rule: null }
}
