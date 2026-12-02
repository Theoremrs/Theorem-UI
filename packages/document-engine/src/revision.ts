// SOURCING: the Documents v2 wire's `DocumentRevision` (position: number |
// bigint, contentDigest: string) and the server's revision precondition
// (`expected_revision` in rustyred-thg-server/src/theorem_chat.rs: a u64 carried
// as the `If-Match` header, compared for equality against the body's position).
//
// Why this module exists at all: a revision position is a u64, and JavaScript's
// number cannot hold every u64. `Number(position)` -- which the App document's
// loader did (src/lib/theorem/apps.ts:170) -- is not a conversion, it is a silent
// corruption for any position past 2^53. So a position is CARRIED, never computed:
// the value received is the value sent back, and the one place a number is
// unavoidable (a query parameter typed as `number`) refuses instead of rounding.

/** A revision position exactly as the wire delivered it. */
export type RevisionPosition = number | bigint

/** Why the engine refused an operation it could not perform honestly. */
export type DocumentEngineRefusalCode =
  | 'revision-position-unsafe'
  | 'snapshot-not-inline'
  | 'snapshot-digest-mismatch'
  | 'no-local-updates'
  | 'document-id-mismatch'

/** A refusal a caller can act on: nothing was written. */
export class DocumentEngineRefusal extends Error {
  readonly code: DocumentEngineRefusalCode

  constructor(code: DocumentEngineRefusalCode, message: string) {
    super(message)
    this.name = 'DocumentEngineRefusal'
    this.code = code
  }
}

/**
 * A position as the `number` a query parameter is typed as, or a refusal.
 *
 * This is the one boundary where the wire's `number | bigint` meets an API that
 * only accepts a number, so it is the one place the value can be lost. It is not
 * rounded, clamped or cast: a position this runtime cannot hold exactly is
 * refused by name, and the caller has to take it up with the owner that types the
 * parameter (TR-S03).
 */
export function exactPosition(position: RevisionPosition): number {
  if (typeof position === 'number') {
    if (Number.isSafeInteger(position) && position >= 0) return position
    throw new DocumentEngineRefusal(
      'revision-position-unsafe',
      `revision position ${String(position)} is not a safe integer; refusing to coerce it`,
    )
  }
  if (position <= BigInt(Number.MAX_SAFE_INTEGER) && position >= 0n)
    return Number(position)
  throw new DocumentEngineRefusal(
    'revision-position-unsafe',
    `revision position ${position.toString()} is past 2^53; refusing to coerce it`,
  )
}

/**
 * A position as the decimal text the `If-Match` header carries.
 *
 * Exact for every u64: a bigint renders its own digits, so the header states the
 * position even when this runtime cannot hold it as a number.
 */
export function positionHeader(position: RevisionPosition): string {
  return typeof position === 'number' ? String(position) : position.toString()
}
