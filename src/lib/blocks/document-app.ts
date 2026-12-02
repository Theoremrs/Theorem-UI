// SOURCING: loro-crdt through StateReplica (state collections) and the existing sandbox bridge; no library models an App document's bridge host
// Adapt the existing sandbox bridge to one revisioned Documents SDK owner.
import { useEffect, useState } from 'react'
import {
  AppRevisionConflictError,
  AppSourceRefusalError,
  documentConflictRevision,
  documentProblemCode,
  isDocumentOwnerRefusal,
  isDocumentRevisionConflict,
} from '../theorem/apps'
import type { AppDocument, AppSnapshot } from '../theorem/apps'
import { describeError } from '../theorem/client'
import type { Theorem } from '../theorem/client'
import { appArtifacts } from '../theorem/app-artifacts'
import { appCompute } from '../theorem/app-compute'
import { traceRecording } from '../theorem/app-traces'
import { contentDigest } from '../theorem/note-canonical'
import { BridgeDenied } from './bridge'
import type { AppDatabases, BridgeHost, StateCollections } from './bridge'
import { editCommitted } from './artifact-runtime/context'
import type {
  ActorRef,
  EditAndSelectionReceipt,
  ReconciliationPolicy,
} from './artifact-runtime/context'
import { fenceEdit, OwnerConflict, OwnerRefusal } from './artifact-runtime/edit-fence'
import type { EditOwner } from './artifact-runtime/edit-fence'
import type { FeedPage, OwnerFeed } from './artifact-runtime/owner-feed'
import { DOCUMENT_OBJECT_TYPE, sourceLocation } from './artifact-runtime/session'
import type { ReferenceLocation, ReferenceResource } from './artifact-runtime/types'
import { StateReplica } from './state'

/** An App's declared state collection lives in its document under this key. */
const stateKey = (name: string) => `app-state:${name}`

function collections(
  replica: StateReplica,
  saved: () => Promise<void>,
): StateCollections {
  return {
    snapshot: (name) => replica.snapshot(stateKey(name)),
    set: async (name, id, value) => {
      replica.set(stateKey(name), id, value)
      await saved()
    },
    delete: async (name, id) => {
      replica.delete(stateKey(name), id)
      await saved()
    },
    subscribe: (name, listener) => replica.subscribe(stateKey(name), listener),
  }
}

export function documentAppState(app: AppDocument) {
  const replica = new StateReplica({
    load: async () => (await app.load()).canonical,
    push: (update) => app.pushState(update),
    subscribe: (onUpdate) =>
      app.subscribe(() => {
        const snapshot = app.getSnapshot()
        if (snapshot) onUpdate(snapshot.canonical)
      }),
  })
  return {
    state: collections(replica, () => app.flush()),
    ready: replica.ready,
    dispose: () => replica.dispose(),
  }
}

/**
 * An App document's state as a view holds it while mounted: the replica,
 * once it has read the document, or why it could not. Every view of one
 * document reads and saves the same collections through its one owner.
 */
export function useDocumentReplica(app: AppDocument | undefined): {
  state?: ReturnType<typeof documentAppState>
  error?: string
} {
  const [held, setHeld] = useState<{
    app: AppDocument
    state?: ReturnType<typeof documentAppState>
    error?: string
  }>()
  useEffect(() => {
    if (!app) return
    let active = true
    const replica = documentAppState(app)
    void replica.ready.then(
      () => {
        if (active) setHeld({ app, state: replica })
      },
      (failure: unknown) => {
        if (active) setHeld({ app, error: describeError(failure, 'document') })
      },
    )
    return () => {
      active = false
      replica.dispose()
    }
  }, [app])
  // A replica read for another document is not this one's.
  return held && held.app === app ? held : {}
}

/**
 * State for a pinned revision shown outside its live document: it starts from
 * `seed` (the saved document, when the revision is still current) and keeps
 * changes in this frame only. Nothing reaches the App's document.
 */
export function pinnedAppState(seed: Uint8Array | null) {
  const replica = new StateReplica({
    load: async () => seed,
    push: async () => {},
    subscribe: () => () => {},
  })
  return {
    state: collections(replica, async () => {}),
    ready: replica.ready,
    dispose: () => replica.dispose(),
  }
}

/**
 * The host for a pinned revision: its own source, no writes, no agent runs.
 * `db`, when given, is the App's databases opened for reading only.
 */
export function pinnedAppHost(
  html: string,
  documentId: string,
  state: StateCollections,
  db?: AppDatabases,
): BridgeHost {
  const source = new TextEncoder().encode(html)
  return {
    state,
    db,
    recording: traceRecording,
    compute: appCompute(),
    client: {
      async read(path) {
        if (path !== 'index.html')
          throw new BridgeDenied('This App contains only index.html.')
        return { bytes: source, hash: await contentDigest(source) }
      },
      async tree() {
        return [
          {
            id: documentId,
            path: 'index.html',
            kind: 'file' as const,
            size: source.length,
            mtimeMs: 0,
          },
        ]
      },
      async write() {
        throw new BridgeDenied(
          'This is a saved revision of the App. Open the App to change its source.',
        )
      },
    },
    run: async () => {
      throw new BridgeDenied(
        'Agent blocks are not available inside a conversation App. Ask in the conversation to start work.',
      )
    },
  }
}

// ── Edits to an App's source, decided by its native owner (IMP-COR-013) ──────
//
// The App's page is one region of its document. An edit to it, from a person
// at the editor or from the sandbox's `files.write`, is proposed against the
// revision the editor inspected and decided by the document's owner; the
// receipt says whether it was applied, reconciled or refused.
//
// State collections are CRDT updates that merge, so two writers do not
// conflict and a newer revision another state write made is no reason to
// refuse one (IMP-COR-017). What a sandbox's state write is made against is
// the page its frame renders: `fencedAppState` holds each write to the page
// the host's snapshot read, and refuses it, before the replica or the owner
// sees it, when the document's page has since changed.

/** The one region of an App's document a source edit replaces. */
const APP_SOURCE_REGION = { kind: 'region', id: 'source' } as const

/** The documents feed the owner publishes change events on. */
const DOCUMENTS_FEED = 'documents:theorem-document/2'

/** What the App sandbox is when the owner attributes a write it made. */
const APP_SANDBOX_ACTOR: ActorRef = { id: 'app-sandbox', origin: 'theorem-ui.app-bridge' }

/** An App source replacement: the whole page. */
export interface AppEdit {
  html: string
}

const documentResource = (documentId: string): ReferenceResource => ({
  kind: 'graph-object',
  objectId: documentId,
  objectType: DOCUMENT_OBJECT_TYPE,
})

/** A document revision as the pinned native location the edit contract speaks. */
export const appRevision = (
  documentId: string,
  revision: Theorem.DocumentRevision,
): ReferenceLocation =>
  sourceLocation({
    kind: 'document',
    documentId,
    position: String(revision.position),
    contentDigest: revision.contentDigest,
  })

const sourceDigest = (html: string) => contentDigest(new TextEncoder().encode(html))

/** The App's source at a revision, with the digest of `html`: what an editor read when it read the page. */
export async function appSourceRegion(
  documentId: string,
  revision: Theorem.DocumentRevision,
  html: string,
): Promise<ReferenceLocation> {
  return {
    ...appRevision(documentId, revision),
    anchor: APP_SOURCE_REGION,
    contentDigest: await sourceDigest(html),
  }
}

/**
 * One App document as the edit fence's owner. Its head and regions are read
 * from the Documents owner (a read, not the host's cached snapshot); a commit
 * is `saveSource` against the exact revision it is given, so nothing here
 * substitutes a newer one. ONLY a definite owner stale-revision refusal maps to
 * `OwnerConflict` and ONLY a definite owner refusal (e.g. 403 permission,
 * 409 idempotency_conflict, non-html-app form) maps to `OwnerRefusal`; an
 * uncertain failure (a 5xx, timeout, or dropped connection) is thrown as it
 * came without probing head to fabricate a conflict or commit.
 */
export function appDocumentOwner(
  app: AppDocument,
  inspected?: AppSnapshot,
): EditOwner<AppEdit> {
  const document = documentResource(app.documentId)
  return {
    document,
    async head() {
      return appRevision(app.documentId, (await app.load()).revision)
    },
    async regions(locations) {
      const head = await app.load()
      const source = await sourceDigest(head.html)
      return locations.map((location) =>
        location.anchor === undefined
          ? head.revision.contentDigest
          : location.anchor.kind === APP_SOURCE_REGION.kind && location.anchor.id === APP_SOURCE_REGION.id
            ? source
            : undefined,
      )
    },
    // A document's revision position is the position of its change event
    // (theorem-doc-store, product.rs): the feed after it holds what followed.
    cursorAt: (revision) => ({ feed: DOCUMENTS_FEED, after: String(revision.revision) }),
    async commit(edit, expected, actor, options) {
      if (typeof expected.contentDigest !== 'string')
        throw new Error('An App edit is expected against a revision that states its content digest')
      const expectedRevision: Theorem.DocumentRevision = {
        position: typeof expected.revision === 'string' ? BigInt(expected.revision) : expected.revision!,
        contentDigest: expected.contentDigest,
      }
      let receipt: Theorem.DocumentCommitReceipt
      try {
        receipt = await app.saveSource(edit.html, expectedRevision, {
          ...(options?.idempotencyKey !== undefined && {
            idempotencyKey: options.idempotencyKey,
          }),
          ...(inspected && { base: inspected }),
        })
      } catch (error) {
        if (error instanceof AppRevisionConflictError)
          throw new OwnerConflict(appRevision(app.documentId, error.currentRevision))
        if (isDocumentRevisionConflict(error)) {
          const current = documentConflictRevision(error)
          throw new OwnerConflict(
            current ? appRevision(app.documentId, current) : undefined,
            describeError(error, 'document'),
          )
        }
        if (error instanceof AppSourceRefusalError)
          throw new OwnerRefusal(error.message)
        if (isDocumentOwnerRefusal(error))
          throw new OwnerRefusal(
            describeError(error, 'document'),
            documentProblemCode(error),
          )
        throw error
      }
      const revision = appRevision(app.documentId, receipt.document.revision)
      const changed = [await appSourceRegion(app.documentId, receipt.document.revision, edit.html)]
      return {
        revision,
        changed,
        event: {
          feed: DOCUMENTS_FEED,
          sequence: String(receipt.document.revision.position),
          actor,
          document,
          revision,
          operation: 'revise',
          changed,
        },
      }
    },
  }
}

/**
 * Proposes a new source for an App, against the snapshot an editor inspected,
 * and returns what the owner decided. `reconcile` says whether a source edit
 * made against an older revision may land on a newer one when the source
 * itself is what the editor read (a state write in between moved the
 * revision, not the page); the default is that it may not.
 */
export async function editAppSource(
  app: AppDocument,
  inspected: AppSnapshot,
  html: string,
  options: {
    actor: ActorRef
    reconcile?: ReconciliationPolicy
    idempotencyKey?: string
  },
): Promise<EditAndSelectionReceipt> {
  const reconcile = options.reconcile ?? 'none'
  return fenceEdit(appDocumentOwner(app, inspected), {
    actor: options.actor,
    edit: { html },
    expectedRevision: appRevision(app.documentId, inspected.revision),
    reconcile,
    reads: [await appSourceRegion(app.documentId, inspected.revision, inspected.html)],
    ...(options.idempotencyKey !== undefined && {
      idempotencyKey: options.idempotencyKey,
    }),
  })
}

/** A source edit the owner did not commit; the receipt says why, and what moved. */
export class AppEditRefused extends Error {
  constructor(readonly receipt: EditAndSelectionReceipt) {
    super(
      receipt.disposition.kind === 'rejected'
        ? receipt.disposition.refusal.detail
        : 'The App source was not written',
    )
    this.name = 'AppEditRefused'
  }
}

/**
 * A state write the fence refused: its frame renders a page the document no
 * longer holds. Nothing reached the replica or the owner, so the document is
 * exactly as it was. The write is not kept: a frame built from the current
 * page starts from the document's state and makes it again.
 */
export class AppStateRefused extends Error {
  constructor(
    /** The page the frame renders: the source region of the revision its host was built from. */
    readonly read: ReferenceLocation,
    /** The same region at the document's head when the write was refused. */
    readonly now: ReferenceLocation,
  ) {
    super(
      'This App changed since the page in this view loaded, so the change was not saved. Reload the App to continue.',
    )
    this.name = 'AppStateRefused'
  }
}

/**
 * `state` with every write held to the page `snapshot` read. The head is read
 * from the owner for each write, not taken from the host's cached snapshot; a
 * head whose page is not the one read refuses the write with `AppStateRefused`
 * before the replica changes. A head that only moved (another state write, a
 * save of the same page) is not a conflict: state merges. A head that cannot
 * be read is thrown as it came, never read as agreement.
 *
 * The check and the save are two owner reads, not one: `AppDocument.flush`
 * re-reads the head to merge at it, so a page change landing between them is
 * saved over. Closing that takes the owner's save to carry the page it expects.
 */
export function fencedAppState(
  app: AppDocument,
  snapshot: AppSnapshot,
  state: StateCollections,
): StateCollections {
  let page: Promise<ReferenceLocation> | undefined
  const fence = async () => {
    page ??= appSourceRegion(app.documentId, snapshot.revision, snapshot.html)
    const read = await page
    const head = await app.load()
    const now = await appSourceRegion(app.documentId, head.revision, head.html)
    if (now.contentDigest !== read.contentDigest) throw new AppStateRefused(read, now)
  }
  return {
    snapshot: state.snapshot,
    subscribe: state.subscribe,
    set: async (name, key, value) => {
      await fence()
      await state.set(name, key, value)
    },
    delete: async (name, key) => {
      await fence()
      await state.delete(name, key)
    },
  }
}

/**
 * The owner's feed of document changes as the follower reads it: the SDK's
 * `changes`, page by page, each event with who made it and the revision it
 * made. `nextPosition` is present exactly when the owner has more.
 */
export function documentOwnerFeed(documents: {
  changes: (request: Theorem.ChangesDocumentsRequest) => Promise<Theorem.DocumentChangePage>
}): OwnerFeed {
  return {
    feed: DOCUMENTS_FEED,
    async read(after, limit): Promise<FeedPage> {
      const afterPosition = Number(after)
      if (!Number.isSafeInteger(afterPosition)) throw new RangeError(`${after} is not a position the feed can resume from`)
      const page = await documents.changes({ schema: 'theorem-document/2', afterPosition, limit })
      return {
        events: page.events.map((event) => {
          const revision = appRevision(event.documentId, event.revision)
          return {
            feed: DOCUMENTS_FEED,
            sequence: String(event.position),
            actor: { id: event.actorId, origin: event.originSurface },
            document: documentResource(event.documentId),
            revision,
            operation: event.operation,
            changed: [revision],
          }
        }),
        more: page.nextPosition !== undefined,
      }
    },
  }
}

/** What an App's source edits are attributed to, and who is told what the owner decided about each. */
export interface DocumentAppEdits {
  actor?: ActorRef
  onReceipt?: (receipt: EditAndSelectionReceipt) => void
  /** Optional caller-owned idempotency key (or supplier) forwarded to source saves. */
  idempotencyKey?: string | (() => string)
}

export function documentAppHost(
  app: AppDocument,
  snapshot: AppSnapshot,
  state: StateCollections,
  db?: AppDatabases,
  edits: DocumentAppEdits = {},
): BridgeHost {
  const source = new TextEncoder().encode(snapshot.html)
  const artifacts = appArtifacts(snapshot)
  const onlySource = (path: string) => {
    if (path !== 'index.html')
      throw new Error(
        'This App contains only index.html; use declared state collections for saved data.',
      )
  }
  return {
    state: fencedAppState(app, snapshot, state),
    db,
    recording: traceRecording,
    compute: appCompute(),
    artifacts,
    client: {
      async read(path) {
        onlySource(path)
        return { bytes: source, hash: await contentDigest(source) }
      },
      async tree() {
        return [
          {
            id: app.documentId,
            path: 'index.html',
            kind: 'file' as const,
            size: source.length,
            mtimeMs: 0,
          },
        ]
      },
      async write(path, data) {
        onlySource(path)
        const html =
          typeof data === 'string' ? data : new TextDecoder().decode(data)
        const idempotencyKey =
          typeof edits.idempotencyKey === 'function'
            ? edits.idempotencyKey()
            : edits.idempotencyKey
        // The App read this snapshot's page and nothing else of the document, so its
        // edit lands on a newer revision only when the page is still what it read.
        const receipt = await editAppSource(app, snapshot, html, {
          actor: edits.actor ?? APP_SANDBOX_ACTOR,
          reconcile: 'read_set_untouched',
          ...(idempotencyKey !== undefined && { idempotencyKey }),
        })
        edits.onReceipt?.(receipt)
        if (!editCommitted(receipt)) throw new AppEditRefused(receipt)
        return { hash: await sourceDigest(html) }
      },
    },
    run: async () => {
      throw new Error(
        'Agent blocks are not available inside a conversation App. Ask in the conversation to start work.',
      )
    },
  }
}
