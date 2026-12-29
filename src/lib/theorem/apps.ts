// SOURCING: @theoremharness/sdk documents (Theorem Documents v2), @automerge/automerge (the canonical page body), async-mutex (one save queue per App), zod through notebooks/forms (a saved notebook's form)
// Revision coordination over the existing Documents SDK and canonical Automerge page.
import * as A from '@automerge/automerge'
import { Mutex } from 'async-mutex'
import type { Theorem } from './client'
import { describeError, hasStatus, mutate, reportScope, theorem } from './client'
import { fromBase64, toBase64 } from '../sync/base64'
import { parseNotebookForm } from '../notebooks/forms'
import type { MarimoNotebook, ObservableNotebook } from '../notebooks/forms'
import {
  appMarkdown,
  contentDigest,
  encodeAppPage,
  readAppPage,
  reviseAppSource,
} from './note-canonical'

/** An OpenUI program as it is saved: the program and the library it was written against. */
export type OpenUIPublication = {
  form: 'openui'
  title: string
  library: { id: string; version: string }
  program: string
}

/** A portable AFM or Pages source-bound anywidget publication. */
export type AnywidgetPublication = {
  form: 'anywidget'
  title: string
  mediaType:
    | 'application/vnd.anywidget.afm+json'
    | 'application/vnd.nteract.anywidget.v2+json'
  spec: Record<string, unknown>
}

/** A Pages source-bound ES module view publication. */
export type ModuleViewPublication = {
  form: 'module-view'
  title: string
  mediaType: 'application/vnd.nteract.module-view.v1+json'
  spec: Record<string, unknown>
}

export interface DocumentHeadEvent {
  schema: string
  documentId: string
  revision: { position: number; contentDigest: string }
  retired: boolean
  operation: string
}

export interface DocumentEventSourceLike {
  readyState?: number
  addEventListener: (
    type: string,
    listener: (event: MessageEvent) => void,
  ) => void
  removeEventListener: (
    type: string,
    listener: (event: MessageEvent) => void,
  ) => void
  close: () => void
}

/**
 * What a saved App revision holds, read as its form: an HTML App's page, or
 * another form's publication exactly as write_app took it.
 */
export type SavedPublication =
  | { form: 'html-app'; title: string; html: string }
  | ObservableNotebook
  | MarimoNotebook
  | OpenUIPublication
  | AnywidgetPublication
  | ModuleViewPublication

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isOpenUI = (value: unknown): value is OpenUIPublication => {
  const v = value as Partial<OpenUIPublication> | null
  return (
    v?.form === 'openui' &&
    typeof v.title === 'string' &&
    typeof v.program === 'string' &&
    typeof v.library?.id === 'string' &&
    typeof v.library.version === 'string'
  )
}

const isAnywidget = (value: unknown): value is AnywidgetPublication => {
  const v = value as Partial<AnywidgetPublication> | null
  return (
    v?.form === 'anywidget' &&
    typeof v.title === 'string' &&
    (v.mediaType === 'application/vnd.anywidget.afm+json' ||
      v.mediaType === 'application/vnd.nteract.anywidget.v2+json') &&
    isPlainObject(v.spec)
  )
}

const isModuleView = (value: unknown): value is ModuleViewPublication => {
  const v = value as Partial<ModuleViewPublication> | null
  return (
    v?.form === 'module-view' &&
    typeof v.title === 'string' &&
    v.mediaType === 'application/vnd.nteract.module-view.v1+json' &&
    isPlainObject(v.spec)
  )
}

/**
 * A saved source read as the form its block names. Another form's source is
 * its publication as JSON (conversation_apps.rs canonical_source); one this
 * build cannot read says why instead of being shown as something it is not.
 */
export function readPublication(
  form: string,
  source: string,
  title: string,
): { publication: SavedPublication } | { unreadable: string } {
  if (form === 'html-app')
    return { publication: { form: 'html-app', title, html: source } }
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch (error) {
    return {
      unreadable: `The saved ${form} source is not a publication: ${(error as Error).message}`,
    }
  }
  if (form === 'observable' || form === 'marimo') {
    const notebook = parseNotebookForm(value)
    return notebook?.form === form
      ? { publication: notebook }
      : {
          unreadable: `The saved source is not a ${form} notebook this version of Theorem reads.`,
        }
  }
  if (form === 'openui')
    return isOpenUI(value)
      ? { publication: value }
      : { unreadable: 'The saved source is not an OpenUI program.' }
  if (form === 'anywidget')
    return isAnywidget(value)
      ? { publication: value }
      : { unreadable: 'The saved source is not an anywidget publication.' }
  if (form === 'module-view')
    return isModuleView(value)
      ? { publication: value }
      : { unreadable: 'The saved source is not a module-view publication.' }
  return { unreadable: `This version of Theorem does not read form ${form}.` }
}

/** The snapshot fields a source read as its form fills: one of them, and the other cleared. */
function sourceAs(form: string, source: string, title: string) {
  const read = readPublication(form, source, title)
  return 'publication' in read
    ? { publication: read.publication, unreadable: undefined }
    : { publication: undefined, unreadable: read.unreadable }
}

export interface AppDocuments {
  get: (
    request: Theorem.GetDocumentsRequest,
  ) => Promise<Theorem.DocumentSnapshot>
  snapshot: (
    request: Theorem.SnapshotDocumentsRequest,
  ) => Promise<Theorem.DocumentSnapshot>
  revise: (
    request: Theorem.ReviseDocumentRequest,
  ) => Promise<Theorem.DocumentCommitReceipt>
}

export type AppSnapshot = {
  documentId: string
  title: string
  /** The saved source text: an HTML App's page, another form's publication as JSON. */
  html: string
  /** The form the source is in, as its block names it. */
  form: SavedPublication['form'] | (string & {})
  /** The source read as its form, or undefined when this build cannot read it. */
  publication?: SavedPublication
  /** Why `publication` is undefined. */
  unreadable?: string
  /** The page's Markdown projection, as the server last wrote it. */
  markdownProjection: string
  canonical: Uint8Array
  revision: Theorem.DocumentRevision
  saveError?: string
  pendingState?: boolean
}

export class AppDocument {
  constructor(
    readonly documentId: string,
    private readonly suppliedApi?: AppDocuments,
    private readonly change: typeof mutate = mutate,
    private readonly suppliedEventSource?: (
      url: string,
    ) => DocumentEventSourceLike | null,
  ) {}

  private readonly scope = reportScope()
  private replacement?: AppDocument

  isCurrentAccount() {
    return this.scope !== null && this.scope === reportScope()
  }

  /** A new account must read its own snapshot and start with no pending edits. */
  forCurrentAccount(): AppDocument {
    if (this.scope === reportScope()) return this
    if (!this.replacement || this.replacement.scope !== reportScope())
      this.replacement = new AppDocument(
        this.documentId, this.suppliedApi, this.change, this.suppliedEventSource,
      )
    return this.replacement
  }

  private get api(): AppDocuments {
    return this.suppliedApi ?? theorem().documents
  }

  private current: AppSnapshot | null = null
  private readonly listeners = new Set<() => void>()
  private readonly lock = new Mutex()
  private readonly pending: Uint8Array[] = []
  private headWatchers = 0
  private readonly headErrorListeners = new Set<(error: unknown) => void>()
  private headStreamCleanup: (() => void) | null = null

  hasPendingState = (): boolean => this.pending.length > 0

  getSnapshot = (): AppSnapshot | null => this.isCurrentAccount() ? this.current : null
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Opens a reference-counted authenticated SSE stream on
   * `/api/documents/v2/documents/:id/events?schema=theorem-document/2` so remote
   * revisions and retirements push invalidations directly without blind polling.
   */
  watchHead = (onError?: (error: unknown) => void): (() => void) => {
    if (onError) this.headErrorListeners.add(onError)
    this.headWatchers += 1
    if (this.headWatchers === 1) {
      const url = `/api/documents/v2/documents/${encodeURIComponent(this.documentId)}/events?schema=theorem-document/2`
      const open =
        this.suppliedEventSource ??
        ((target: string): DocumentEventSourceLike | null =>
          typeof EventSource !== 'undefined' ? new EventSource(target) : null)
      const stream = open(url)
      if (stream) {
        const reload = () => {
          void this.load().catch((failure: unknown) => {
            for (const notify of this.headErrorListeners) notify(failure)
          })
        }
        const onHead = (event: MessageEvent) => {
          try {
            const payload = JSON.parse(String(event.data)) as DocumentHeadEvent
            const rev = this.current?.revision
            if (
              !rev ||
              payload.retired ||
              String(payload.revision.position) !== String(rev.position) ||
              payload.revision.contentDigest !== rev.contentDigest
            ) {
              reload()
            }
          } catch {
            reload()
          }
        }
        const onResync = () => {
          reload()
        }
        const onStreamError = () => {
          // readyState 2 === EventSource.CLOSED (e.g. HTTP 401/403/404 revocation/deletion).
          // Transient reconnects (readyState 0 === CONNECTING) recover via the server's initial snapshot frame.
          if (stream.readyState === 2) {
            reload()
          }
        }
        stream.addEventListener('document.head', onHead)
        stream.addEventListener('document.resync', onResync)
        stream.addEventListener('error', onStreamError)
        this.headStreamCleanup = () => {
          stream.removeEventListener('document.head', onHead)
          stream.removeEventListener('document.resync', onResync)
          stream.removeEventListener('error', onStreamError)
          stream.close()
        }
      }
    }
    let active = true
    return () => {
      if (!active) return
      active = false
      if (onError) this.headErrorListeners.delete(onError)
      this.headWatchers = Math.max(0, this.headWatchers - 1)
      if (this.headWatchers === 0) {
        this.headStreamCleanup?.()
        this.headStreamCleanup = null
      }
    }
  }

  private publish(snapshot: AppSnapshot): AppSnapshot {
    this.current = { ...snapshot, pendingState: this.hasPendingState() }
    for (const listener of this.listeners) listener()
    return this.current
  }

  private async read(): Promise<AppSnapshot> {
    let snapshot = await this.api.get({
      documentId: this.documentId,
      schema: 'theorem-document/2',
    })
    if (snapshot.canonical.placement !== 'inline') {
      snapshot = await this.api.snapshot({
        documentId: this.documentId,
        schema: 'theorem-document/2',
        expectedPosition: snapshot.summary.revision.position,
        expectedDigest: snapshot.summary.revision.contentDigest,
      })
    }
    if (
      snapshot.summary.documentKind !== 'theorem.app' ||
      snapshot.summary.readOnly
    )
      throw new Error('This document is not an editable App')
    if (snapshot.canonical.placement !== 'inline')
      throw new Error('The App source could not be loaded')
    const canonical = fromBase64(snapshot.canonical.bytesBase64)
    if (
      (await contentDigest(canonical)) !==
      snapshot.summary.revision.contentDigest
    )
      throw new Error('The App source does not match its saved revision')
    const app = readAppPage(canonical)
    if (!app) throw new Error('This App uses an unsupported document layout')
    const { source, form } = app
    return {
      documentId: this.documentId,
      title: snapshot.summary.title,
      canonical,
      html: source,
      form,
      ...sourceAs(form, source, snapshot.summary.title),
      markdownProjection: snapshot.markdownProjection,
      revision: snapshot.summary.revision,
    }
  }

  load(): Promise<AppSnapshot> {
    return this.lock.runExclusive(async () =>
      this.publish({
        ...(await this.read()),
        saveError: this.current?.saveError,
      }),
    )
  }

  private async write(base: AppSnapshot, canonical: Uint8Array): Promise<void> {
    const app = readAppPage(canonical)
    if (!app) throw new Error('The App source layout changed')
    const source = app.source
    const body = {
      title: base.title,
      documentKind: 'theorem.app',
      // Empty asks Theorem to project the page itself: a source edit changes
      // the code block, so the projection the writer last saw is stale.
      markdownProjection: '',
      canonical: {
        placement: 'inline' as const,
        bytesBase64: toBase64(canonical),
        size: canonical.length,
        digest: await contentDigest(canonical),
      },
    }
    const receipt = await this.change((headers) => {
      if (!this.isCurrentAccount()) throw new Error('The App account changed.')
      return this.api.revise({
        ...headers,
        'If-Match': String(base.revision.position),
        documentIdPath: this.documentId,
        documentId: this.documentId,
        schema: 'theorem-document/2',
        idempotencyKey: headers['Idempotency-Key'],
        expectedRevision: base.revision,
        body,
      })
    })
    this.publish({
      ...base,
      html: source,
      form: app.form,
      ...sourceAs(app.form, source, base.title),
      markdownProjection: appMarkdown(app.form, source),
      canonical,
      revision: receipt.document.revision,
      saveError: undefined,
    })
  }

  private failed(error: unknown): never {
    if (this.current)
      this.publish({
        ...this.current,
        saveError: describeError(error, 'document'),
      })
    throw error
  }

  async saveSource(
    html: string,
    revision: Theorem.DocumentRevision,
  ): Promise<void> {
    return this.lock.runExclusive(async () => {
      try {
        const base = await this.read()
        if (base.form !== 'html-app')
          throw new Error(
            `This App is saved as ${base.form}; its source is revised as that form, not as a page.`,
          )
        if (
          String(base.revision.position) !== String(revision.position) ||
          base.revision.contentDigest !== revision.contentDigest
        )
          throw new Error(
            'This App changed since you started editing. Reload its current source before saving.',
          )
        await this.write(base, reviseAppSource(base.canonical, html))
      } catch (error) {
        this.failed(error)
      }
    })
  }

  async pushState(update: Uint8Array): Promise<void> {
    this.pending.push(update.slice())
    if (this.current) this.publish(this.current)
    await this.flush()
  }

  flush(): Promise<void> {
    return this.lock.runExclusive(async () => {
      if (!this.pending.length) return
      const batch = this.pending.slice()
      for (let attempt = 0; ; attempt++) {
        try {
          const base = await this.read()
          let doc = A.load(base.canonical)
          for (const update of batch) doc = A.loadIncremental(doc, update)
          await this.write(base, A.save(doc))
          this.pending.splice(0, batch.length)
          this.publish(this.current!)
          return
        } catch (error) {
          if (hasStatus(error, 409, 412) && attempt < 2) continue
          this.failed(error)
        }
      }
    })
  }
}

// Every view and source action shares the same save queue and revision owner.
const documents = new Map<string, AppDocument>()
let owner: { api?: AppDocuments; change?: typeof mutate } = {}

/**
 * Where this page's Apps are read and saved, when not through the page's own
 * session: the App host a native app embeds (routes/app-host.tsx) reaches
 * Theorem through that app's sign-in. Set once, before any App is opened.
 */
export function ownAppDocumentsThrough(
  api: AppDocuments,
  change: typeof mutate,
) {
  owner = { api, change }
}

export function appDocumentFor(id: string): AppDocument {
  let app = documents.get(id)?.forCurrentAccount()
  if (!app) {
    app = new AppDocument(id, owner.api, owner.change)
    documents.set(id, app)
  }
  return app
}

/**
 * Writes a new App document holding `html`, laid out as every App is: one
 * code block of source whose `language` is `html-app`, with its appState map
 * founded. It opens wherever an App opens, and the agent reads and revises it
 * like any other.
 */
export async function createAppDocument(
  title: string,
  html: string,
): Promise<{ documentId: string; revision: Theorem.DocumentRevision }> {
  // A page with one code block (the source) and its appState map founded, as
  // the server's own App writer lays one out.
  const scope = reportScope()
  const canonical = encodeAppPage(html, 'html-app')
  const digest = await contentDigest(canonical)
  const { document } = await mutate((headers) => {
    if (scope === null || scope !== reportScope()) throw new Error('The App account changed.')
    return theorem().documents.create({
      ...headers,
      schema: 'theorem-document/2',
      idempotencyKey: headers['Idempotency-Key'],
      body: {
        title,
        documentKind: 'theorem.app',
        // The server projects the code block; an empty projection asks it to.
        markdownProjection: '',
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(canonical),
          size: canonical.length,
          digest,
        },
      },
    })
  })
  return { documentId: document.documentId, revision: document.revision }
}
