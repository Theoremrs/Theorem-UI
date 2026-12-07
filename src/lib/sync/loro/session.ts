// SOURCING: packages/loro-editorjs/src/session.ts (the B1 session's sync half, which this maps 1:1 to:
// `exportUpdate(from?)`, `importRemote(bytes)`, `versionVector()` and the public `doc` the whole-state export
// is taken from), loro-crdt 1.19.1 (`VersionVector.encode`/`decode`/`toJSON`, `ImportStatus`,
// `LoroDoc.fromSnapshot`) and docs/plans/document-engine-v2/STAGE-3-SYNC.md "The two sharpest traps" and
// "Undo/origin rule".
//
// Nothing here reaches a server or a store. These are the four answers a Loro document gives about itself,
// the base64 form the wire speaks, and the two cursor conversions that keep `since` server-derived: the
// cursor of a snapshot's own bytes, and the cursor the server holds once a delta exported from one lands.

import { LoroDoc, VersionVector } from 'loro-crdt/base64'
import type { ImportStatus } from 'loro-crdt/base64'

/**
 * The sync half of a Loro session (`LoroEditorSession`), stated structurally so this seam needs no build
 * dependency on the editor binding: a document, its incremental export, its import, and its version vector.
 */
export interface LoroSyncSession {
  /** The live document: the whole-state export a recoverable copy is folded from. */
  readonly doc: LoroDoc
  /** Incremental bytes from a version vector - every local op when there is none. */
  exportUpdate: (from?: VersionVector) => Uint8Array
  /**
   * Takes bytes another owner produced into the document. Not an authored edit: it runs no outbound path,
   * writes no local commit, and is echo-free, which is why inbound bytes are applied only through here.
   */
  importRemote: (bytes: Uint8Array) => ImportStatus
  /** The live version vector: for diagnostics, never for a pull's `since`. */
  versionVector: () => VersionVector
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0))
}

/** The version vector a cursor names. */
export const cursorVector = (cursor: string): VersionVector =>
  VersionVector.decode(fromBase64(cursor))

/**
 * The cursor the server holds for exactly these bytes: the version vector of a snapshot's own ops. A
 * snapshot is read into a document of its own, so the answer is the state's version vector and never the
 * live session's - which after a local edit names ops the server does not have.
 */
export function snapshotCursor(bytes: Uint8Array): string {
  return toBase64(LoroDoc.fromSnapshot(bytes).version().encode())
}

/** Whether an import left ops the document cannot apply yet: history it does not have. */
export const isPending = (status: ImportStatus): boolean =>
  status.pending !== null && status.pending.size > 0
