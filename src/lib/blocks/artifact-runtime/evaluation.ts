// SOURCING: none: fidelity claims and independent evaluations (the
// general-creation addendum, section 3 and work package G2). A criterion
// fixes its cases and expected outcomes and has its own identity; a candidate
// is a subject; an evaluator is a named, versioned piece of code. A receipt
// binds the three, so feedback can be applied and the candidate judged
// against the same criterion as the original, and an improvement is counted
// only against an unchanged criterion. A changed goal is a criterion
// revision that names the criterion it revises. A receipt also keeps the
// criterion's version, the evaluator's version and a digest of the inputs the
// candidate was run on, and two receipts are compared only when all of them
// agree (IMP-COR-019: an evaluation is evidence only beside the evidence it
// can be compared with).
import { resultRef } from './context'
import type { ResultRef, SubjectRef, Versioned } from './context'
import { canonicalJson, digestOf, isDigest } from './digest'
import { isPinnedLocation, readReferenceLocation } from './session'
import { ARTIFACT_RUNTIME_SCHEMA } from './types'
import type {
  ArtifactSourceRef,
  BuildRef,
  Digest,
  ReferenceLocation,
} from './types'

/** A numeric allowance, declared with the case before any candidate is run. */
export interface Tolerance {
  absolute?: number
  relative?: number
}

/** One check: an input and the outcome the criterion expects for it. */
export interface CriterionCase {
  name: string
  input: unknown
  expected: unknown
  tolerance?: Tolerance
}

/**
 * What a candidate is judged against. `establishes` is what passing every
 * case supports; `doesNotEstablish` is what it does not, however well the
 * candidate does (a solver that matches an analytic case says nothing yet
 * about a real plate). Its id is the digest of the rest, so a criterion with
 * a different expected value is a different criterion.
 */
export interface Criterion {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  name: string
  version: string
  establishes: Array<string>
  doesNotEstablish: Array<string>
  assumptions: Array<string>
  cases: Array<CriterionCase>
  /** A goal changed on purpose: the criterion this replaces, and why. */
  revises?: { criterion: Digest; reason: string }
}

/** The code that ran the cases: named, versioned, and where it is written. */
export interface Evaluator extends Versioned {
  name: string
  source: ArtifactSourceRef
  build?: BuildRef['id']
}

export type CaseStatus = 'pass' | 'fail' | 'error'

export interface CaseOutcome {
  name: string
  status: CaseStatus
  actual?: unknown
  detail?: string
}

/**
 * One evaluation of one candidate against one criterion by one evaluator.
 * `establishes` is the criterion's only when every case passed; whatever the
 * criterion does not establish is carried in `notEstablished` either way.
 *
 * Three things are kept so the evaluation can be compared later without the
 * criterion in hand: the `evaluator`'s version (on the evaluator), the
 * criterion's version, and a digest of the inputs the candidate was run on.
 */
export interface EvaluationReceipt {
  schema: typeof ARTIFACT_RUNTIME_SCHEMA
  id: Digest
  candidate: SubjectRef
  criterion: Digest
  /** The version of the criterion that was run. Its id fixes the version too; the receipt names it so a reader sees which version was judged. */
  criterionVersion: string
  /** The digest of what the candidate was run on: every case's name and input, in order. Receipts with the same digest ran on inputs that can be compared. */
  inputs: Digest
  evaluator: Evaluator
  cases: Array<CaseOutcome>
  passed: number
  failed: number
  establishes: Array<string>
  notEstablished: Array<string>
  /** The pinned native revision the candidate was judged at, when the evaluator was told it. Present only when given, so a receipt made without it keeps the id it always had. */
  at?: ReferenceLocation
  /** The perception observations this evaluation read, by id. A domain check that read the render it is meant to complement is not independent of it. */
  perception?: Array<Digest>
}

/** What an evaluation records about where its candidate was judged and what it looked at. */
export interface EvaluationJudged {
  at?: ReferenceLocation
  perception?: ReadonlyArray<Digest>
}

/**
 * A receipt kept before versions and inputs were recorded on it. It stays a
 * valid receipt and can be read, but it is compared with nothing: what it was
 * run on and by which version is unknown, and is not guessed.
 */
export type LegacyEvaluationReceipt = Omit<
  EvaluationReceipt,
  'criterionVersion' | 'inputs'
> &
  Partial<Pick<EvaluationReceipt, 'criterionVersion' | 'inputs'>>

/** What names an evaluator when receipts are compared: its name, the schema and version it declares and the build it ran from. Where it is written is not part of it; a new version is the declared change. */
export interface EvaluatorIdentity extends Versioned {
  name: string
  build?: BuildRef['id']
}

/** What a receipt is stored as, when it is kept as a result. */
export const EVALUATION_REPRESENTATION: Versioned = {
  schema: 'theorem.evaluation-receipt',
  version: '1',
}

const withId = async <T extends object>(
  body: T,
): Promise<T & { id: Digest }> => {
  const owned = structuredClone(body)
  return { ...owned, id: await digestOf(owned) }
}

/** A criterion with its id computed from everything it fixes; an `id` or `schema` given is replaced. */
export function criterion(
  given: Omit<Criterion, 'id' | 'schema'> & { id?: unknown; schema?: unknown },
): Promise<Criterion> {
  const { id: _id, schema: _schema, ...body } = given
  const names = new Set<string>()
  for (const item of body.cases) {
    if (names.has(item.name))
      throw new Error(`The case "${item.name}" is named twice`)
    names.add(item.name)
    canonicalJson(item.expected)
  }
  return withId({ schema: ARTIFACT_RUNTIME_SCHEMA, ...body })
}

/** Whether a criterion's id is the digest of the rest of it. */
export async function criterionIdHolds(given: Criterion): Promise<boolean> {
  const { id, ...rest } = given
  return (await digestOf(rest)) === id
}

/** A plain JSON object: compared key by key. Dates, Maps and the like are compared by canonical form. */
const plain = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Whether `actual` matches `expected`: numbers within the case's tolerance,
 * arrays and objects element by element with the same keys, anything else by
 * its canonical JSON.
 */
export function matches(
  actual: unknown,
  expected: unknown,
  tolerance: Tolerance = {},
): boolean {
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (!Number.isFinite(actual)) return false
    const allowed = Math.max(
      tolerance.absolute ?? 0,
      (tolerance.relative ?? 0) * Math.abs(expected),
    )
    return Math.abs(actual - expected) <= allowed
  }
  if (Array.isArray(expected))
    return (
      Array.isArray(actual) &&
      actual.length === expected.length &&
      expected.every((item, index) => matches(actual[index], item, tolerance))
    )
  if (plain(expected)) {
    if (!plain(actual)) return false
    const want = Object.keys(expected).sort()
    const have = Object.keys(actual).sort()
    return (
      canonicalJson(want) === canonicalJson(have) &&
      want.every((key) => matches(actual[key], expected[key], tolerance))
    )
  }
  try {
    return canonicalJson(actual) === canonicalJson(expected)
  } catch {
    return false
  }
}

/**
 * Runs every case of `against` on the candidate through `run` and keeps
 * what happened. The expected values are the criterion's: `run` is given a
 * case's input only, so a candidate cannot supply its own expectation.
 */
export async function evaluate(
  givenCriterion: Criterion,
  givenCandidate: SubjectRef,
  givenEvaluator: Evaluator,
  run: (input: unknown, name: string) => unknown,
  givenJudged: EvaluationJudged = {},
): Promise<EvaluationReceipt> {
  // Owned copies, taken before the first wait: a caller changing its objects
  // while a case runs changes neither what is checked nor what is named.
  const against = structuredClone(givenCriterion)
  const candidate = structuredClone(givenCandidate)
  const evaluator = structuredClone(givenEvaluator)
  const judged = structuredClone(givenJudged)
  const at =
    judged.at === undefined ? undefined : readReferenceLocation(judged.at)
  if (judged.at !== undefined && !(at && isPinnedLocation(at)))
    throw new Error('The revision an evaluation judged is a pinned location')
  const perception =
    judged.perception === undefined ? undefined : [...judged.perception]
  if (
    perception &&
    (perception.some((id) => !isDigest(id)) ||
      new Set(perception).size !== perception.length)
  )
    throw new Error('The observations an evaluation read are distinct digests')
  if (!(await criterionIdHolds(against)))
    throw new Error(`The criterion ${against.name} does not match its id`)
  const cases: Array<CaseOutcome> = []
  for (const item of against.cases) {
    try {
      const actual = structuredClone<unknown>(
        await run(structuredClone(item.input), item.name),
      )
      // A value the receipt cannot hold (NaN, Infinity, a function) is an
      // error of this case, not of the whole evaluation.
      canonicalJson(actual)
      const pass = matches(actual, item.expected, item.tolerance)
      cases.push({ name: item.name, status: pass ? 'pass' : 'fail', actual })
    } catch (error) {
      cases.push({
        name: item.name,
        status: 'error',
        detail: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const passed = cases.filter((item) => item.status === 'pass').length
  return withId({
    schema: ARTIFACT_RUNTIME_SCHEMA,
    candidate,
    criterion: against.id,
    criterionVersion: against.version,
    inputs: await digestOf(
      against.cases.map(({ name, input }) => ({ name, input })),
    ),
    evaluator,
    cases,
    passed,
    failed: cases.length - passed,
    establishes: passed === cases.length ? [...against.establishes] : [],
    notEstablished: [...against.doesNotEstablish],
    ...(at ? { at } : {}),
    ...(perception ? { perception } : {}),
  })
}

/**
 * What changed between an evaluation before feedback and one after. Two
 * receipts are compared only when they were judged against the same
 * criterion at the same version, by the same evaluator version, on the same
 * inputs: a candidate judged against a criterion with other expected values
 * has not improved against the original, an explicit revision is reported as
 * a revision, and a result from another evaluator version or other inputs
 * says nothing about the first. A receipt that predates these records is
 * reported as missing them rather than assumed to agree.
 */
export type Comparison =
  | {
      comparable: true
      fixed: Array<string>
      broken: Array<string>
      unchanged: Array<string>
      improved: boolean
    }
  | { comparable: false; reason: 'criterion-changed' }
  | { comparable: false; reason: 'criterion-revised'; why: string }
  | {
      comparable: false
      reason: 'criterion-version-changed'
      before: string
      after: string
    }
  | {
      comparable: false
      reason: 'evaluator-changed'
      before: EvaluatorIdentity
      after: EvaluatorIdentity
    }
  | { comparable: false; reason: 'inputs-changed' }
  | {
      comparable: false
      reason: 'evidence-missing'
      /** Which receipts carry no criterion version or inputs. */
      missing: Array<'before' | 'after'>
    }

const evaluatorIdentity = (given: Evaluator): EvaluatorIdentity => ({
  name: given.name,
  schema: given.schema,
  version: given.version,
  ...(given.build && { build: given.build }),
})

const recordedOf = (receipt: LegacyEvaluationReceipt) =>
  receipt.criterionVersion !== undefined && receipt.inputs !== undefined
    ? { criterionVersion: receipt.criterionVersion, inputs: receipt.inputs }
    : undefined

export function compareEvaluations(
  before: LegacyEvaluationReceipt,
  after: LegacyEvaluationReceipt,
  revision?: Criterion,
): Comparison {
  if (before.criterion !== after.criterion) {
    if (
      revision?.id === after.criterion &&
      revision.revises?.criterion === before.criterion
    )
      return {
        comparable: false,
        reason: 'criterion-revised',
        why: revision.revises.reason,
      }
    return { comparable: false, reason: 'criterion-changed' }
  }
  const earlier = recordedOf(before)
  const later = recordedOf(after)
  if (!earlier || !later) {
    const missing: Array<'before' | 'after'> = []
    if (!earlier) missing.push('before')
    if (!later) missing.push('after')
    return { comparable: false, reason: 'evidence-missing', missing }
  }
  if (earlier.criterionVersion !== later.criterionVersion)
    return {
      comparable: false,
      reason: 'criterion-version-changed',
      before: earlier.criterionVersion,
      after: later.criterionVersion,
    }
  const evaluatorBefore = evaluatorIdentity(before.evaluator)
  const evaluatorAfter = evaluatorIdentity(after.evaluator)
  if (canonicalJson(evaluatorBefore) !== canonicalJson(evaluatorAfter))
    return {
      comparable: false,
      reason: 'evaluator-changed',
      before: evaluatorBefore,
      after: evaluatorAfter,
    }
  if (earlier.inputs !== later.inputs)
    return { comparable: false, reason: 'inputs-changed' }
  const was = new Map(before.cases.map((item) => [item.name, item.status]))
  const fixed: Array<string> = []
  const broken: Array<string> = []
  const unchanged: Array<string> = []
  for (const item of after.cases) {
    const previous = was.get(item.name)
    if (previous !== 'pass' && item.status === 'pass') fixed.push(item.name)
    else if (previous === 'pass' && item.status !== 'pass')
      broken.push(item.name)
    else unchanged.push(item.name)
  }
  return {
    comparable: true,
    fixed,
    broken,
    unchanged,
    improved: broken.length === 0 && fixed.length > 0,
  }
}

/**
 * A receipt as a result, so it is kept and resolved like any other: its
 * content is the receipt, and its provenance names the evaluator, the
 * criterion and the candidate it was computed from.
 */
export async function evaluationResult(
  givenReceipt: EvaluationReceipt,
): Promise<{ result: ResultRef; bytes: Uint8Array }> {
  // One owned copy: a caller editing its receipt while this waits cannot make
  // the saved bytes and the provenance describe different receipts.
  const receipt = structuredClone(givenReceipt)
  const bytes = new TextEncoder().encode(canonicalJson(receipt))
  const result = await resultRef({
    content: await digestOf(receipt),
    bytes: String(bytes.length),
    mediaType: 'application/json',
    representation: EVALUATION_REPRESENTATION,
    provenance: {
      kind: 'computed',
      source: receipt.evaluator.source,
      ...(receipt.evaluator.build && { build: receipt.evaluator.build }),
      operation: {
        name: receipt.evaluator.name,
        schema: receipt.evaluator.schema,
        version: receipt.evaluator.version,
      },
      inputs: {
        criterion: receipt.criterion,
        candidate: await digestOf(receipt.candidate),
      },
    },
    reproducibility: 'recorded',
  })
  return { result, bytes }
}
