// SOURCING: the Documents v2 wire's `DocumentRevision` (position: number |
// bigint, contentDigest: string) and the server's revision precondition
// (`expected_revision` in rustyred-thg-server/src/theorem_chat.rs: a u64 carried
// as the `If-Match` header, compared for equality against the body's position).
//
// Why this module exists at all: a revision position is a u64, and JavaScript's
// number cannot hold every u64. `Number(position)` -- which the App document's
// loader did (src/lib/theorem/apps.ts:170) -- is not a conversion, it is a silent
// corruption for any position past 2^53. So a position is CARRIED, never computed:
// the value received is the value sent back. Number-only callers can explicitly
// request a safe conversion; document transport carries the full u64.

/** A revision position exactly as the wire delivered it. */
export type RevisionPosition = number | bigint

/** Why the engine refused an operation it could not perform honestly. */
export type DocumentEngineRefusalCode =
  | 'revision-position-unsafe'
  | 'snapshot-not-inline'
  | 'snapshot-revision-mismatch'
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

/** Keep an exact wire position, rejecting invalid or already-rounded inputs. */
export function checkedPosition(position: RevisionPosition): RevisionPosition {
  const valid =
    typeof position === 'bigint'
      ? position >= 0n && position <= 0xffff_ffff_ffff_ffffn
      : Number.isSafeInteger(position) && position >= 0
  if (valid) return position
  throw new DocumentEngineRefusal(
    'revision-position-unsafe',
    `revision position ${String(position)} is not an exact unsigned 64-bit integer`,
  )
}

/**
 * A position for number-only consumers, or a refusal. Prefer preserving the
 * original wire value at boundaries that accept bigint.
 */
export function exactPosition(position: RevisionPosition): number {
  const exact = checkedPosition(position)
  if (typeof exact === 'number') return exact
  if (exact <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(exact)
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
  return String(checkedPosition(position))
}
