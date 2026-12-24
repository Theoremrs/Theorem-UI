// SOURCING: ../workbench/layout/checkpoint (the account-scoped `LocalStore` these records are persisted
// through, and `CorruptRecord`/`storageOutcome`, which say how a record this version cannot read and a
// commit that did not land are reported) and docs/plans/document-engine-v2/STAGE-3-SYNC.md "Recommended
// boundary + records". No database of its own, no React, no transport: the host hands over a store, and
// what this module adds is the record family and its shape.
//
// Three records per synced resource, all under stable ids so a write is a whole-record upsert and never a
// read-then-increment (a shared database answers a commit again when the page holding the file goes):
//   theorem-sync:head:<tenant>:<kind>:<resource>          SyncHead    - the standing, the recoverable copy
//   theorem-sync:seg:<tenant>:<kind>:<resource>:<id>      SyncSegment - one committed local batch
//   theorem-sync:refused:<tenant>:<kind>:<resource>:<at>  SyncRefused - material the server refused
// The account is not part of an id: the store stamps `accountId` into every record and checks it on read.

import { monotonicFactory } from 'ulid'
import type { Outcome } from '../workbench/environment/result'
import { CorruptRecord, storageOutcome } from '../workbench/layout/checkpoint'
import type {
  LocalStore,
  StoreWrite,
  StoredRecord,
} from '../workbench/layout/checkpoint'

/** The two payload kinds one core serves: CRDT bytes, or whole-revision bytes with a CAS receipt. */
export type SyncKind = 'crdt' | 'revisioned'

/** Which resource's records these are. `recordId` is the domain's name for it (the adapter's `recordId`). */
export interface SyncKey {
  tenant: string
  kind: SyncKind
  recordId: string
}

/**
 * What the device holds for one resource.
 * - `idle`: everything local is on the server at the recorded revision; nothing is held.
 * - `pending`: local bytes are held and not yet accepted.
 * - `inflight`: a push was recorded before it was made; its answer has not been committed.
 * - `conflicted`: the server's head was not the one the push was based on; a pull has to come first.
 * - `refused`: the server refused the held material, which is retained in a `SyncRefused` record.
 * - `uncertain`: the answer to a push was lost. The frozen key and bytes are kept, so sending them again
 *   cannot apply anything twice.
 */
export type SyncStatus =
  'idle' | 'pending' | 'inflight' | 'conflicted' | 'refused' | 'uncertain'

/** The idempotency key and the exact bytes it stands for, frozen before the first attempt. */
export interface SyncInflight {
  key: string
  /** base64: the payload a push carries. Frozen, so a retry after a lost answer sends the same bytes. */
  payload: string
  /** The head the push is based on, as the server names it. Absent when no revision is known yet. */
  expectedPosition?: string
  expectedDigest?: string
  /**
   * The last segment `payload` folds in, in the head's append order. Segments appended after it are not in
   * the frozen bytes, so accepting the push drops only the ones through here.
   */
  through?: string
  /**
   * The cursor the server holds once `payload` lands. The bytes alone do not name the state the server is
   * in afterwards, and the answer to a push has to: this is it, frozen with them and kept across a reload.
   */
  cursorAfter?: string
  /** How many parts (changes) the payload carries, and whether more are still unsent after them (`SyncPending`). */
  parts?: number
  more?: boolean
  startedAtMs: number
}

/** One entry of the head's list: the id to read the segment by, and the bytes it costs. */
export interface SyncSegmentRef {
  id: string
  bytes: number
}

export interface SyncHead {
  status: SyncStatus
  /**
   * base64 of the recoverable copy: every byte the server accepted, folded with every segment coalesced
   * since. Absent only before anything was pulled or accepted.
   */
  baseB64?: string
  /** Append order: what a push or a coalesce folds, oldest first. `segmentCount`/`segmentBytes` are this. */
  segments: SyncSegmentRef[]
  segmentCount: number
  segmentBytes: number
  /**
   * The `versionVectorBase64` of the last pull or imported snapshot: the SERVER's cursor, and the only
   * value a pull may send as `since`. Never the live session's own version vector.
   */
  acceptedCursor?: string
  /** The server's revision `baseB64` is at: a u64 decimal as a STRING, never a JS number (past 2^53). */
  revisionPosition?: string
  revisionDigest?: string
  inflight?: SyncInflight
  /**
   * Why the held material was refused, beside the `SyncRefused` record that keeps the material itself, so
   * a host can say what happened after a reload without reading anything else.
   */
  refused?: { code: string; reason: string; atMs: number; alone?: boolean }
  savedAtMs: number
}

/** An append-only local batch, not yet folded into `baseB64`. */
export interface SyncSegment {
  /**
   * Stable, and chosen by the writer rather than read from the device, so writing the same batch twice (a
   * shared database answers a commit again) leaves one segment. Sortable: later batches sort later.
   */
  id: string
  /** base64 of the committed batch. */
  payload: string
  /** The payload's size, so a coalesce threshold is decided without decoding it. */
  bytes: number
  atMs: number
}

/** Material the server refused, kept whole so an owner can decide what becomes of it (D8). */
export interface SyncRefused {
  code: string
  reason: string
  atMs: number
  inflight: SyncInflight
}

const LABEL = {
  head: 'TheoremSyncHead',
  segment: 'TheoremSyncSegment',
  refused: 'TheoremSyncRefused',
} as const

/** Every label the sync records are kept under: what carrying an account's records to a new store reads out. */
export const RECORD_LABELS: readonly string[] = Object.values(LABEL)

/** Node ids. Free of `/` and of `_rr_`/`ownership` keys, beside the account the store stamps. */
export const headId = ({ tenant, kind, recordId }: SyncKey) =>
  `theorem-sync:head:${tenant}:${kind}:${recordId}`

export const segmentId = ({ tenant, kind, recordId }: SyncKey, id: string) =>
  `theorem-sync:seg:${tenant}:${kind}:${recordId}:${id}`

export const refusedId = ({ tenant, kind, recordId }: SyncKey, atMs: number) =>
  `theorem-sync:refused:${tenant}:${kind}:${recordId}:${atMs}`

/** The prefix every segment of one resource shares: what a scan matches to find them (queue index). */
export const segmentPrefix = ({ tenant, kind, recordId }: SyncKey) =>
  `theorem-sync:seg:${tenant}:${kind}:${recordId}:`

/**
 * A new segment id: a ULID, which sorts in the order batches were committed and is unique without reading
 * the device. `monotonicFactory` keeps two batches of the same millisecond in order.
 */
export const newSegmentId = monotonicFactory()

/** The bytes a base64 string stands for, without decoding it. */
export function base64Bytes(value: string): number {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new CorruptRecord('The payload is not base64')
  }
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  return (value.length / 4) * 3 - padding
}

/**
 * A revision position as the server names it: a u64, carried as a decimal STRING. The SDK returns a BigInt
 * past 2^53 (`apps.ts:170` coerced it with `Number()` and threw on the serializing side), so a bigint is
 * converted here and a number is accepted only while it is a safe integer.
 */
export function positionOf(value: unknown): string {
  if (typeof value === 'string' && /^\d+$/.test(value)) return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return String(value)
  }
  throw new CorruptRecord(
    'The revision position is not a u64 this client can carry exactly',
  )
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const text = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || value === '') {
    throw new CorruptRecord(what)
  }
  return value
}

const optionalText = (value: unknown, what: string): string | undefined =>
  value === undefined ? undefined : text(value, what)

const count = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new CorruptRecord(what)
  }
  return value
}

function inflightOf(value: unknown): SyncInflight {
  if (
    !isObject(value) ||
    typeof value.payload !== 'string' ||
    typeof value.startedAtMs !== 'number'
  ) {
    throw new CorruptRecord(
      'The held push is not in the shape this version writes',
    )
  }
  const position = optionalText(
    value.expectedPosition,
    'The held push has no readable expected position',
  )
  const digest = optionalText(
    value.expectedDigest,
    'The held push has no readable expected digest',
  )
  const through = optionalText(
    value.through,
    'The held push has no readable segment',
  )
  const cursorAfter = optionalText(
    value.cursorAfter,
    'The held push has no readable cursor',
  )
  if ((position === undefined) !== (digest === undefined)) {
    throw new CorruptRecord('The held push has half an expected revision')
  }
  return {
    key: text(value.key, 'The held push has no key'),
    payload: value.payload,
    ...(position !== undefined ? { expectedPosition: position } : {}),
    ...(digest !== undefined ? { expectedDigest: digest } : {}),
    ...(through !== undefined ? { through } : {}),
    ...(cursorAfter !== undefined ? { cursorAfter } : {}),
    ...(typeof value.parts === 'number' && Number.isInteger(value.parts) && value.parts > 0 ? { parts: value.parts } : {}),
    ...(value.more === true ? { more: true } : {}),
    startedAtMs: value.startedAtMs,
  }
}

const STATUSES: ReadonlySet<string> = new Set<SyncStatus>([
  'idle',
  'pending',
  'inflight',
  'conflicted',
  'refused',
  'uncertain',
])

function segmentsOf(value: unknown): SyncSegmentRef[] {
  if (!Array.isArray(value)) {
    throw new CorruptRecord('The head has no segment list')
  }
  const seen = new Set<string>()
  return value.map((entry): SyncSegmentRef => {
    if (!isObject(entry)) {
      throw new CorruptRecord(
        'A segment of the head is not in the shape this version writes',
      )
    }
    const id = text(entry.id, 'A segment of the head has no id')
    if (seen.has(id)) throw new CorruptRecord('The head lists a segment twice')
    seen.add(id)
    return {
      id,
      bytes: count(entry.bytes, 'A segment of the head has no size'),
    }
  })
}

/** The properties a head node carries: `segments` and `inflight` as JSON, because a property is a scalar. */
export function encodeHead(head: SyncHead): StoredRecord {
  return {
    status: head.status,
    segments: JSON.stringify(head.segments),
    segmentCount: head.segmentCount,
    segmentBytes: head.segmentBytes,
    savedAtMs: head.savedAtMs,
    ...(head.baseB64 !== undefined ? { baseB64: head.baseB64 } : {}),
    ...(head.acceptedCursor !== undefined
      ? { acceptedCursor: head.acceptedCursor }
      : {}),
    ...(head.revisionPosition !== undefined
      ? { revisionPosition: head.revisionPosition }
      : {}),
    ...(head.revisionDigest !== undefined
      ? { revisionDigest: head.revisionDigest }
      : {}),
    ...(head.inflight !== undefined
      ? { inflight: JSON.stringify(head.inflight) }
      : {}),
    ...(head.refused !== undefined
      ? { refused: JSON.stringify(head.refused) }
      : {}),
  }
}

/**
 * Reads a head back, refusing anything this version did not write. `segmentCount`/`segmentBytes` are
 * derived from the list on every write; a head whose counts disagree with its list was not committed
 * whole, and is reported rather than patched.
 */
export function decodeHead(properties: StoredRecord): SyncHead {
  const status = properties.status
  if (typeof status !== 'string' || !STATUSES.has(status)) {
    throw new CorruptRecord('The head is not in the shape this version writes')
  }
  let listed: unknown
  let inflight: unknown
  let refused: unknown
  try {
    listed = JSON.parse(String(properties.segments))
    inflight =
      properties.inflight === undefined
        ? undefined
        : JSON.parse(String(properties.inflight))
    refused =
      properties.refused === undefined
        ? undefined
        : JSON.parse(String(properties.refused))
  } catch {
    throw new CorruptRecord('The head is not readable JSON')
  }
  const segments = segmentsOf(listed)
  const bytes = segments.reduce((sum, segment) => sum + segment.bytes, 0)
  if (
    segments.length !==
      count(properties.segmentCount, 'The head has no segment count') ||
    bytes !== count(properties.segmentBytes, 'The head has no segment size')
  ) {
    throw new CorruptRecord(
      'The head does not agree with the segments it lists',
    )
  }
  return {
    status: status as SyncStatus,
    segments,
    segmentCount: segments.length,
    segmentBytes: bytes,
    savedAtMs: count(properties.savedAtMs, 'The head has no saved time'),
    ...(properties.baseB64 !== undefined
      ? { baseB64: text(properties.baseB64, 'The head has no readable base') }
      : {}),
    ...(properties.acceptedCursor !== undefined
      ? {
          acceptedCursor: text(
            properties.acceptedCursor,
            'The head has no readable cursor',
          ),
        }
      : {}),
    ...(properties.revisionPosition !== undefined
      ? {
          revisionPosition: text(
            properties.revisionPosition,
            'The head has no readable revision position',
          ),
        }
      : {}),
    ...(properties.revisionDigest !== undefined
      ? {
          revisionDigest: text(
            properties.revisionDigest,
            'The head has no readable revision digest',
          ),
        }
      : {}),
    ...(inflight !== undefined ? { inflight: inflightOf(inflight) } : {}),
    ...(refused !== undefined ? { refused: refusedOf(refused) } : {}),
  }
}

function refusedOf(value: unknown): {
  code: string
  reason: string
  atMs: number
  alone?: boolean
} {
  if (!isObject(value)) {
    throw new CorruptRecord(
      "The head's refusal is not in the shape this version writes",
    )
  }
  return {
    code: text(value.code, "The head's refusal has no code"),
    reason: text(value.reason, "The head's refusal has no reason"),
    atMs: count(value.atMs, "The head's refusal has no time"),
    ...(value.alone === true ? { alone: true } : {}),
  }
}

export function encodeSegment(segment: SyncSegment): StoredRecord {
  return {
    payload: segment.payload,
    bytes: segment.bytes,
    atMs: segment.atMs,
  }
}

export function decodeSegment(
  properties: StoredRecord,
  id: string,
): SyncSegment {
  return {
    id,
    payload: text(properties.payload, 'The segment has no readable payload'),
    bytes: count(properties.bytes, 'The segment has no size'),
    atMs: count(properties.atMs, 'The segment has no commit time'),
  }
}

export function encodeRefused(refused: SyncRefused): StoredRecord {
  return {
    code: refused.code,
    reason: refused.reason,
    atMs: refused.atMs,
    inflight: JSON.stringify(refused.inflight),
  }
}

export function decodeRefused(properties: StoredRecord): SyncRefused {
  if (typeof properties.inflight !== 'string') {
    throw new CorruptRecord(
      'The refused material is not in the shape this version writes',
    )
  }
  let held: unknown
  try {
    held = JSON.parse(properties.inflight)
  } catch {
    throw new CorruptRecord('The refused material is not readable JSON')
  }
  return {
    code: text(properties.code, 'The refused material has no code'),
    reason: text(properties.reason, 'The refused material has no reason'),
    atMs: count(properties.atMs, 'The refused material has no time'),
    inflight: inflightOf(held),
  }
}

export const headWrite = (key: SyncKey, head: SyncHead): StoreWrite => ({
  label: LABEL.head,
  id: headId(key),
  properties: encodeHead(head),
})

export const segmentWrite = (
  key: SyncKey,
  segment: SyncSegment,
): StoreWrite => ({
  label: LABEL.segment,
  id: segmentId(key, segment.id),
  properties: encodeSegment(segment),
})

export const refusedWrite = (
  key: SyncKey,
  refused: SyncRefused,
): StoreWrite => ({
  label: LABEL.refused,
  id: refusedId(key, refused.atMs),
  properties: encodeRefused(refused),
})

/** Reads one record, turning a shape this version cannot read into the refusal `storageOutcome` states. */
export async function readRecord<T>(
  store: LocalStore,
  id: string,
  read: (properties: StoredRecord) => T,
): Promise<Outcome<T | undefined>> {
  const done = await store.read(id)
  if (done.outcome !== 'accepted') return done
  if (!done.value) return { outcome: 'accepted', value: undefined }
  try {
    return { outcome: 'accepted', value: read(done.value) }
  } catch (error) {
    return storageOutcome(
      error instanceof CorruptRecord
        ? error
        : new CorruptRecord(
            'The record is not in the shape this version writes',
          ),
    )
  }
}
