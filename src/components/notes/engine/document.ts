// SOURCING: `@theorem/document-engine`'s `TheoremDocumentSession` (Documents v2:
// `documents.get` head, `documents.snapshot` bootstrap, `documents.transact`
// commit of incremental Loro bytes, `documents.blocks` registration), the app's
// SDK client and CSRF bootstrap (lib/theorem/client), and the note save status
// the Notes surface already shows (lib/theorem/notes).
//
// One open document per note, kept while a pane is showing it. Opening reads the
// head and its snapshot once; navigating away and back reuses the same session,
// so a pane's note does not re-bootstrap ("cached opening"). The last pane to
// let go disposes it.
//
// Saving is a debounced `transact` of the bytes this peer authored, never a
// whole snapshot and never Markdown: the note's Markdown projection is the
// authority's to derive from the blocks it now holds.
import {
  DOCUMENT_SCHEMA,
  TheoremDocumentSession,
} from '@theorem/document-engine'
import type {
  BlockRegistration,
  TheoremDocumentsTransport,
} from '@theorem/document-engine'
import { bootstrap, hasStatus, theorem } from '@/lib/theorem/client'
import { useNoteStatus } from '@/lib/theorem/notes'
import type { SaveStatus } from '@/lib/theorem/notes'

/** How long an edit waits for the next one before it is committed. */
export const COMMIT_DELAY_MS = 800

/** What a document session needs from its surroundings. */
export interface EngineDocumentDeps {
  /** The Documents v2 routes; `theorem().documents` in the app. */
  readonly transport: TheoremDocumentsTransport
  /** The effective block registration: one read per app session. */
  readonly registration: () => Promise<BlockRegistration>
  /** A CSRF token, asked for per commit because it expires. */
  readonly csrfToken: () => Promise<string>
  /** Reports the note's save status where the Notes surface shows it. */
  readonly status?: (documentId: string, status: SaveStatus) => void
  /** Called once a commit is accepted, with the note's new head. */
  readonly onCommitted?: (documentId: string) => void
}

/**
 * A note's document, open over Documents v2 and edited through the binding.
 *
 * `retain()` returns the release: while any pane holds the document it stays
 * open, and the last release disposes it.
 */
export class NoteEngineDocument {
  readonly documentId: string
  readonly session: TheoremDocumentSession

  private readonly deps: EngineDocumentDeps
  private holders = 0
  private readonly committed = new Set<(documentId: string) => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private chain: Promise<void> = Promise.resolve()
  private disposed = false

  private constructor(
    documentId: string,
    session: TheoremDocumentSession,
    deps: EngineDocumentDeps,
  ) {
    this.documentId = documentId
    this.session = session
    this.deps = deps
  }

  static async open(
    documentId: string,
    deps: EngineDocumentDeps,
  ): Promise<NoteEngineDocument> {
    const registration = await deps.registration()
    const session = await TheoremDocumentSession.open({
      transport: deps.transport,
      registration,
      documentId,
      csrfToken: deps.csrfToken,
    })
    return new NoteEngineDocument(documentId, session, deps)
  }

  /**
   * Hear about an accepted commit.
   *
   * The note's projection and title are the authority's to recompute, so a view
   * that shows them re-reads the note once its blocks are in.
   */
  onCommitted(listener: (documentId: string) => void): () => void {
    this.committed.add(listener)
    return () => {
      this.committed.delete(listener)
    }
  }

  /** Keep the document open; the return lets go of it. */
  retain(): () => void {
    this.holders += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.holders -= 1
      if (this.holders > 0) return
      // The document's authored work is saved before it closes, and it closes
      // only once the authority has the bytes (or refused them).
      openDocuments.delete(this.documentId)
      void this.flush().finally(() => this.dispose())
    }
  }

  /** The document has authored work the authority has not accepted. */
  get dirty(): boolean {
    return this.session.pending() > 0
  }

  /** An edit happened: commit it once the typing settles. */
  schedule(): void {
    if (this.disposed) return
    this.deps.status?.(this.documentId, 'pending')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), COMMIT_DELAY_MS)
  }

  /** Commit now, and resolve once the authority has the bytes (or refused). */
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    this.chain = this.chain.then(() => this.commitNow())
    return this.chain
  }

  private async commitNow(): Promise<void> {
    if (this.disposed) return
    if (!this.dirty) return
    this.deps.status?.(this.documentId, 'saving')
    try {
      await this.session.commit(crypto.randomUUID())
      this.deps.status?.(this.documentId, 'saved')
      this.deps.onCommitted?.(this.documentId)
      for (const listener of this.committed) listener(this.documentId)
    } catch (error) {
      // A stale head is a conflict a person resolves; anything else is a
      // failure to retry. The bytes stay in the session either way, so the work
      // is not lost by a refusal.
      this.deps.status?.(
        this.documentId,
        hasStatus(error, 409, 412) ? 'conflict' : 'error',
      )
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.timer)
    this.session.dispose()
  }
}

/** The documents open in this app session, by note. */
const openDocuments = new Map<string, Promise<NoteEngineDocument>>()

/** The registration, read once per app session: it is the roster, not the note. */
let registrationRead: Promise<BlockRegistration> | undefined

/** The app's own dependencies: the SDK's document routes and CSRF bootstrap. */
function appDeps(): EngineDocumentDeps {
  return {
    transport: theorem().documents,
    registration: async () => {
      registrationRead ??= theorem()
        .documents.blocks({ schema: DOCUMENT_SCHEMA })
        .catch((error: unknown) => {
          registrationRead = undefined
          throw error
        })
      return registrationRead
    },
    csrfToken: async () => (await bootstrap()).csrfToken,
    // The same status the Markdown editor's saves report, so the note's chip and
    // its conflict banner speak for this editor too.
    status: (documentId, status) =>
      useNoteStatus.getState().set(documentId, status),
  }
}

/**
 * The open document for `documentId`, opened on first use and reused after.
 *
 * A failed open is not remembered: the next pane to ask tries again.
 */
export function openEngineDocument(
  documentId: string,
  deps: EngineDocumentDeps = appDeps(),
): Promise<NoteEngineDocument> {
  const held = openDocuments.get(documentId)
  if (held !== undefined) return held
  const opening = NoteEngineDocument.open(documentId, deps).catch(
    (error: unknown) => {
      openDocuments.delete(documentId)
      throw error
    },
  )
  openDocuments.set(documentId, opening)
  return opening
}

/** Forget every open document (tests, and a signed-out app). */
export async function closeEngineDocuments(): Promise<void> {
  const held = [...openDocuments.values()]
  openDocuments.clear()
  registrationRead = undefined
  for (const document of held) (await document.catch(() => null))?.dispose()
}
