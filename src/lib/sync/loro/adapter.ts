// SOURCING: ../adapter.ts (the `SyncDomainAdapter` seam and `withTransport`, which composes this local half
// with ./transport's `pull`/`push`/`classify`), ./session.ts (the B1 session's sync half and the cursor
// conversions), loro-crdt 1.19.1 (`LoroDoc`, `VersionVector`, `ImportStatus`) and
// docs/plans/document-engine-v2/STAGE-3-SYNC.md "Domain adapter seam", "The two sharpest traps" and "Undo/
// origin rule".
//
// One CRDT document as the core's payload kind: `snapshot`/`restore`/`cursor`/`pending`/`fold` over the
// live session, and the remote half from the SDK transport. Two rules shape it:
// - The push payload is `exportUpdate(acceptedCursor)` (one coalesced connected delta). It is what goes on
//   the wire, not this device's recoverable copy: the core folds the segments a push covered into the base.
// - Inbound bytes are remote by transport definition, so they are applied only through `importRemote` - an
//   import, never a local commit or a transaction, so undo cannot revert them as a keystroke.

import { LoroDoc } from 'loro-crdt/base64'
import type { SyncDomainAdapter, SyncScope } from '../adapter'
import { withTransport } from '../adapter'
import { codedError } from './transport'
import type { DocumentTransport } from './transport'
import { cursorVector, fromBase64, isPending, toBase64 } from './session'
import type { LoroSyncSession } from './session'

export interface LoroAdapterOptions {
  scope: SyncScope
  /** The resource these records are for: the document's id. */
  recordId: string
  /** The live document this adapter reads and applies to. */
  session: LoroSyncSession
}

/**
 * A Loro document as the sync core's payload kind (`crdt`), composed with the SDK transport through
 * `withTransport`: one source of truth for the three remote members, and a local half that only knows what
 * the bytes mean.
 */
export function createLoroAdapter(
  options: LoroAdapterOptions,
  transport: DocumentTransport,
): SyncDomainAdapter<Uint8Array> {
  const { session } = options
  const restore = async (payload: string) => {
    const status = session.importRemote(fromBase64(payload))
    if (isPending(status)) {
      throw codedError(
        'history_pending',
        'The kept copy does not hold the whole history its document needs',
      )
    }
  }

  return withTransport(
    {
      scope: options.scope,
      recordId: options.recordId,
      kind: 'crdt',

      /** The whole live state: the base a replaced recoverable copy is rebuilt from. */
      snapshot: async () => toBase64(session.doc.export({ mode: 'snapshot' })),

      /** Puts kept bytes back into the live document. Not a commit, and never a push. */
      restore,

      applyCheckpoint: async (base, cursor) => {
        // A tab can be behind what its device already accepted through another
        // tab. The server has no newer delta for that cursor; join the device's
        // copy first, under the inbound origin, so the live view catches up too.
        if ((session.versionVector().compare(cursorVector(cursor)) ?? -1) < 0)
          await restore(base)
      },

      /** The live version vector: what a host can show, and never a pull's `since`. */
      cursor: () => toBase64(session.versionVector().encode()),

      /**
       * The LIVE document's bytes since a cursor. Diagnostics, and not a freeze: the live document can hold
       * operations this device never stored, so a push built from it would deliver bytes no batch covers.
       * `delivery` is what the core freezes a push from.
       */
      pending: async (cursor) => {
        if (cursor === undefined) {
          return {
            payload: toBase64(session.exportUpdate()),
            cursorAfter: toBase64(session.versionVector().encode()),
          }
        }
        const from = cursorVector(cursor)
        // Exporting from a cursor this document does not hold would leave the delta short of the ops it
        // was exported past: say so instead of sending a push that cannot speak for the head it names.
        if ((session.versionVector().compare(from) ?? -1) < 0) {
          throw codedError(
            'document_behind_cursor',
            'The open document is behind the state its sync head records; restore it before pushing',
          )
        }
        return {
          payload: toBase64(session.exportUpdate(from)),
          cursorAfter: toBase64(session.versionVector().encode()),
        }
      },

      /**
       * Exactly the stored batches as one delta: the base folded with the segments a freeze names, exported
       * from the base's own version vector. This is the bytes a push carries -- never the live document's,
       * which can hold operations no batch of this device kept. The freeze cannot outrun its own retire set
       * because the two are made from the same bytes.
       */
      delivery: async (base, payloads, since) => {
        const copy =
          base === undefined
            ? new LoroDoc()
            : LoroDoc.fromSnapshot(fromBase64(base))
        for (const payload of payloads) {
          const bytes = fromBase64(payload)
          if (bytes.length === 0) continue
          // A batch that cannot be placed is a batch whose dependency this
          // device does not hold (an earlier commit that was never stored).
          // Sending the rest would deliver a delta the server refuses and then
          // retire batches nobody could read: say so instead.
          if (isPending(copy.import(bytes))) {
            throw codedError(
              'pending_dependency',
              'A stored batch depends on operations this device does not hold',
            )
          }
        }
        // What the server does not hold: everything in the copy since the cursor
        // it last named. Not the copy's own version vector, because a coalesce
        // folds batches the server has not accepted yet into the base.
        if (since === undefined) {
          return {
            payload: toBase64(copy.export({ mode: 'update' })),
            cursorAfter: toBase64(copy.version().encode()),
          }
        }
        const from = cursorVector(since)
        if ((copy.version().compare(from) ?? -1) < 0) {
          throw codedError(
            'document_behind_cursor',
            'The stored copy is behind the cursor its head records; restore it before pushing',
          )
        }
        return {
          payload: toBase64(copy.export({ mode: 'update', from })),
          cursorAfter: toBase64(copy.version().encode()),
        }
      },

      /**
       * Payloads folded oldest first into the whole state, on a document of their own: the recoverable copy
       * the core keeps is always a state, whatever the wire carried (a bootstrap's snapshot, a pull's delta).
       */
      fold: async (base, payloads) => {
        const doc =
          base === undefined
            ? new LoroDoc()
            : LoroDoc.fromSnapshot(fromBase64(base))
        for (const payload of payloads) {
          const bytes = fromBase64(payload)
          if (bytes.length === 0) continue
          // The copy is a state: a batch that cannot be placed leaves a gap the
          // copy would hide, and a hidden gap is a batch that would be retired
          // as if it had been folded.
          if (isPending(doc.import(bytes))) {
            throw codedError(
              'pending_dependency',
              'The kept bytes depend on operations this device does not hold',
            )
          }
        }
        return toBase64(doc.export({ mode: 'snapshot' }))
      },

      /**
       * An inbound pull, applied to the live document. A delta whose history this document lacks is not a
       * state it can hold: the whole head is read instead (the bootstrap), and only a document that is still
       * waiting for history afterwards is reported rather than half-applied.
       */
      applyRemote: async (update) => {
        const status = session.importRemote(update)
        if (!isPending(status)) return
        const whole = await transport.bootstrap()
        if (whole.remote === undefined) {
          throw codedError(
            'bootstrap_unavailable',
            'The document has no state to read, so its history could not be completed',
          )
        }
        if (isPending(session.importRemote(whole.remote))) {
          throw codedError(
            'history_pending',
            'This document is missing history the server no longer holds; deciding what its local ops become is a product decision (D8)',
          )
        }
      },
    },
    transport,
  )
}
