// SOURCING: docs/plans/document-engine-v2/STAGE-3-SYNC.md "Domain adapter seam (TR-S10)" and "Foundations
// to reuse": the seam that keeps one core for two payload kinds. Nothing here talks to a server: `pull`,
// `push` and `classify` are the members an implementation fills with the typed native routes of
// `@theoremharness/sdk` (updates/transact/snapshot/get) for S2. Never MCP, never a second storage.

import type { SyncKind } from './records'

/**
 * Who the records belong to, and where they sync. The store stamps the account; these name the scope.
 * `workspaceId` is the domain's own grouping and is absent where the domain has none (a note is scoped by
 * its tenant and its own document id): no record id is built from it, so a domain does not have to invent
 * one to carry these records.
 */
export interface SyncScope {
  account: string
  tenant: string
  workspaceId?: string
}

/**
 * The server's revision a payload and a CAS are named by. `position` is a u64 that the SDK returns as a
 * `number` or, past 2^53, as a `bigint` — the declared type and the runtime contract differ, so it is
 * carried verbatim here and normalised (never `Number()`d) by the core through `positionOf`.
 */
export interface SyncRevision {
  position: string | number | bigint
  digest: string
}

export interface SyncPullInput {
  /**
   * The server's cursor from the last pull: `acceptedCursor`, never the live session's version vector.
   * Absent asks for a bootstrap, the whole snapshot.
   */
  since?: string
}

export interface SyncPull<T> {
  /** The server's `versionVectorBase64`. The only value a later pull may send as `since`. */
  cursor: string
  /**
   * base64 of the state this pull delivered — the whole snapshot for a bootstrap, the delta otherwise —
   * so the recoverable copy on the device can include it without the live session.
   */
  payload?: string
  revision?: SyncRevision
  /** The typed native value to apply to the live session. Inbound bytes are remote: `applyRemote` only. */
  remote?: T
}

export interface SyncPushInput {
  /** The idempotency key, frozen on the device before the first attempt. */
  key: string
  /** base64, frozen with the key: a retry sends the same bytes, so a duplicate delivery applies once. */
  payload: string
  /**
   * The cursor the server holds once `payload` lands, frozen with it. The payload alone does not name the
   * state the server is in afterwards: for a CRDT it is a delta, and its own version vector cannot be read
   * back from bytes whose history is missing.
   */
  cursorAfter?: string
  /** Strict head CAS: the revision the payload was folded on. Absent when the server has no head yet. */
  expected?: SyncRevision
}

/** What a push carries, and where it leaves the server's cursor. */
export interface SyncPending {
  /** base64 of the bytes a push carries. */
  payload: string
  /** base64 of the cursor the server holds once `payload` lands. */
  cursorAfter?: string
  /**
   * How many of the leading segments `payload` carries in full, when it is fewer than the ones it was given (a
   * domain that must not send some changes together, or the core asked for fewer). Absent: all of them.
   */
  covers?: number
  /** How many parts (a CRDT's changes) the payload carries: what a refused push is halved by. Absent: its segments. */
  parts?: number
  /** Parts after these are still unsent: accepting the push does not leave the record idle. */
  more?: boolean
}

export interface SyncPushResult {
  /** The server's `versionVectorBase64` after the transaction. */
  cursor: string
  revision?: SyncRevision
}

/**
 * What a failed attempt was, which decides what the core records.
 * - `conflict`: the head was not the one the payload was based on. Pull, fold, retry with a NEW key.
 * - `stale_cursor`: the server no longer holds what the pull's `since` stood for. Bootstrap.
 * - `refused`: the server refused the material; nothing was applied and it is retained.
 * - `uncertain`: the answer was lost; the frozen key may or may not have been applied. Never retried here.
 * - `retry`: the attempt never reached the server; the frozen key stays valid.
 */
export type SyncRefusalClass =
  'conflict' | 'stale_cursor' | 'refused' | 'uncertain' | 'retry'

export interface SyncRefusal {
  class: SyncRefusalClass
  /** The server's own code, when it named one. */
  code?: string
  reason: string
}

/**
 * One payload kind, as the core needs it. The core owns records, atomic persistence, coalescing,
 * idempotency, refusal retention and status; the adapter owns everything that needs to know what the bytes
 * mean. No domain semantics leak into the core, and no CRDT appears in the `revisioned` path.
 */
export interface SyncDomainAdapter<T> {
  scope: SyncScope
  /** The resource these records are for, in the domain's own naming. */
  recordId: string
  kind: SyncKind

  /* Local: the device's own state, which the core persists but never interprets. */

  /** base64 of the whole local state: what a replaced recoverable copy is rebuilt from. */
  snapshot: () => Promise<string>
  /** Takes base64 back into the live local document. Never a commit, never a push. */
  restore: (payload: string) => Promise<void>
  /**
   * Bring a live view up to the checkpoint another tab may have recorded.
   * A CRDT can compare the accepted cursor without importing a snapshot on
   * every poll. Never a local commit or a reason to advance the cursor.
   */
  applyCheckpoint?: (base: string, cursor: string) => Promise<void>
  /**
   * The live local version vector. Kept for diagnostics and the S2 bootstrap: it is NOT a pull cursor, and
   * the core never sends it as `since`.
   */
  cursor: () => string | undefined
  /**
   * base64 of the LIVE document's bytes since a cursor: diagnostics, and the freeze of a whole-value
   * domain (`revisioned`), whose live value IS the bytes its batch stores. A CRDT must not be frozen
   * through this: its live document also holds operations no stored batch covers, and a push built from
   * it would deliver -- and then retire -- bytes the device never kept. See `delivery`.
   */
  pending: (cursor: string | undefined) => Promise<SyncPending>
  /**
   * base64 of what a push has to carry to deliver EXACTLY these stored batches: `base` folded with
   * `payloads`, oldest first, exported as the delta from `since` -- the accepted cursor, NOT the base's own
   * version vector, because a coalesce folds batches the server has not accepted yet into the base.
   * `cursorAfter` is the cursor the server holds once the delta lands. The device copy's own bytes, never
   * the live document's.
   *
   * Required of a `crdt` domain: its live document and its stored batches are different things, and a
   * freeze has to cover what the push will retire.
   */
  delivery?: (
    base: string | undefined,
    payloads: string[],
    since: string | undefined,
    /** At most this many parts (`SyncPending.parts`, else payloads) in the push: the core takes a refused push apart. */
    limit?: number,
  ) => Promise<SyncPending>
  /**
   * Folds payloads into one recoverable base (oldest first). This is what coalescing and pull-to-head mean
   * in the domain's terms: `base` alone when nothing is held, and the segments in commit order after it.
   */
  fold: (base: string | undefined, payloads: string[]) => Promise<string>

  /* Remote: the typed native routes. */

  pull: (input: SyncPullInput) => Promise<SyncPull<T>>
  push: (input: SyncPushInput) => Promise<SyncPushResult>
  /** A cursor read can be repaired by bootstrapping; a refused edit need not be retryable. */
  classify: (error: unknown, direction?: 'pull' | 'push') => SyncRefusal
  /** Applies an inbound pull to the live document. Remote by transport definition: never re-enters push. */
  applyRemote: (update: T) => Promise<void>
}

/** The wire half of an adapter: what an SDK-backed transport implements, and what a test double fakes. */
export type SyncTransport<T> = Pick<
  SyncDomainAdapter<T>,
  'pull' | 'push' | 'classify'
>

/**
 * An adapter that takes its remote half from a transport. S2 supplies the SDK one; tests supply an
 * in-memory one. The seam is one source of truth for `pull`/`push`/`classify`, so two implementations of
 * the same three calls cannot drift.
 */
export function withTransport<T>(
  local: Omit<SyncDomainAdapter<T>, 'pull' | 'push' | 'classify'>,
  transport: SyncTransport<T>,
): SyncDomainAdapter<T> {
  return {
    ...local,
    pull: (input) => transport.pull(input),
    push: (input) => transport.push(input),
    classify: (error, direction) => transport.classify(error, direction),
  }
}
