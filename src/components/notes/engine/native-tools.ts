// SOURCING: the generated SDK's `client.documents.projection`
// (`@theoremharness/sdk` alpha.18; `theorem-surface-contracts::projection`) and
// the app's one client (`lib/theorem/client`). This is the tool seam's native
// binding: the tool draws what this returns, and no component fetches.
//
// The seam exists so the tool can be mounted over a stand-in in a component
// test and over the generated client in the app. Adding a fetch here instead of
// calling the SDK would be a second client for one route (native-first), so
// there is none.
import { DOCUMENT_SCHEMA } from '@theorem/document-engine'
import { theorem } from '@/lib/theorem/client'
import type { NoteProjectionHost } from './projection'

/**
 * The note's projection read, over the native route the SDK generated.
 *
 * `revision` is asked on every read rather than captured when the editor
 * mounts: a commit or a remote pull moves the revision the source block is read
 * at, and a projection drawn after it must name the new one. `open` is the
 * render chain the substrate checks for cycles; the SDK takes it as the
 * comma-separated `documentId@revision` text the route parses.
 */
export function nativeProjectionHost(options: {
  readonly documentId: string
  readonly revision: () => string | undefined
  /** The note's accepted-revision events (`NoteEngineDocument.onCommitted`). */
  readonly subscribe?: (listener: () => void) => () => void
}): NoteProjectionHost {
  return {
    documentId: options.documentId,
    revision: options.revision,
    ...(options.subscribe === undefined
      ? {}
      : { subscribe: options.subscribe }),
    async read(request) {
      return await theorem().documents.projection({
        documentId: request.documentId,
        blockId: request.blockId,
        schema: DOCUMENT_SCHEMA,
        ...(request.revision === undefined
          ? {}
          : { revision: request.revision }),
        ...(request.open === undefined || request.open.length === 0
          ? {}
          : { open: request.open.join(',') }),
      })
    },
  }
}
