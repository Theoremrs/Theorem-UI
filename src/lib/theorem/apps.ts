// SOURCING: @theoremharness/sdk documents (Theorem Documents v2), loro-crdt (the canonical body), async-mutex (one save queue per App), zod through notebooks/forms (a saved notebook's form)
// Revision coordination over the existing Documents SDK and canonical Loro body.
import { TheoremError } from '@theoremharness/sdk'
import type { Theorem } from './client'
import { Mutex } from 'async-mutex'
import { LoroDoc } from 'loro-crdt/base64'
import { describeError, hasStatus, mutate, theorem } from './client'
import { fromBase64, toBase64 } from '../blocks/state'
import { parseNotebookForm } from '../notebooks/forms'
import type { MarimoNotebook, ObservableNotebook } from '../notebooks/forms'
import {
  contentDigest,
  encodeNote,
  isEditableNote,
  noteAttribute,
  noteMarkdown,
  reviseNote,
} from './note-canonical'

/**
 * The source block's attribute naming a saved artifact's form, as the server
 * writes it (conversation_apps.rs FORM_ATTR). A block without it is an HTML
 * App, so every App saved before other forms reads as it did.
 */
const FORM_ATTR = 'artifactForm'

/** An OpenUI program as it is saved: the program and the library it was written against. */
export type OpenUIPublication = {
  form: 'openui'
  title: string
  library: { id: string; version: string }
  program: string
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
  /** The projection search and text readers see, kept as the writer of the source set it. */
  markdownProjection: string
  canonical: Uint8Array
  revision: Theorem.DocumentRevision
  saveError?: string
  pendingState?: boolean
}

export interface SaveSourceOptions {
  /** Caller-owned operation key preserved across retries and 403 CSRF refresh. */
  idempotencyKey?: string
  /** The base snapshot inspected by the caller for `revision`, when already held. */
  base?: AppSnapshot
}

/**
 * Thrown before any write is sent when the caller requested a revision that was
 * never loaded and the current owner head is already at a different revision.
 */
export class AppRevisionConflictError extends Error {
  constructor(
    readonly currentRevision: Theorem.DocumentRevision,
    message = 'This App changed since you started editing. Reload its current source before saving.',
  ) {
    super(message)
    this.name = 'AppRevisionConflictError'
  }
}

/** Definite refusal before mutation when the saved App is not an HTML page. */
export class AppSourceRefusalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AppSourceRefusalError'
  }
}

function documentProblemBody(
  error: unknown,
): Record<string, unknown> | undefined {
  if (!(error instanceof TheoremError)) return undefined
  return error.body && typeof error.body === 'object'
    ? (error.body as Record<string, unknown>)
    : undefined
}

/** The `DocumentProblem.code` from a structured Documents API refusal, if any. */
export function documentProblemCode(error: unknown): string | undefined {
  const code = documentProblemBody(error)?.code
  return typeof code === 'string' && code.trim() ? code.trim() : undefined
}

/** The `DocumentProblem.currentRevision` from a revision-conflict refusal, if valid. */
export function documentConflictRevision(
  error: unknown,
): Theorem.DocumentRevision | undefined {
  const revision = documentProblemBody(error)?.currentRevision
  if (!revision || typeof revision !== 'object') return undefined
  const { position, contentDigest: digest } = revision as Record<string, unknown>
  if (
    (typeof position === 'number' || typeof position === 'bigint') &&
    typeof digest === 'string' &&
    digest.length > 0
  ) {
    return { position, contentDigest: digest }
  }
  return undefined
}

/**
 * True ONLY for a definite owner stale-revision refusal (409/412 revision
 * conflict, never 409 idempotency_conflict, 409 agent_source_read_only, 5xx,
 * or transport errors).
 */
export function isDocumentRevisionConflict(error: unknown): boolean {
  if (error instanceof AppRevisionConflictError) return true
  if (!hasStatus(error, 409, 412)) return false
  const code = documentProblemCode(error)
  if (code !== undefined) {
    return code === 'revision_conflict' || code === 'document_revision_conflict'
  }
  const body = (error as TheoremError).body
  return body === undefined || (typeof body === 'object' && body !== null)
}

/**
 * True ONLY for a definite owner refusal (permission 403, invalid request 400/422,
 * missing 404, too large 413, or structured non-revision 409/412 such as
 * `idempotency_conflict` / `agent_source_read_only`). Never true for 5xx or
 * transport errors.
 */
export function isDocumentOwnerRefusal(error: unknown): boolean {
  if (error instanceof AppSourceRefusalError) return true
  if (hasStatus(error, 400, 403, 404, 413, 422)) return true
  if (hasStatus(error, 409, 412) && !isDocumentRevisionConflict(error)) {
    return documentProblemCode(error) !== undefined
  }
  return false
}

const sameRevision = (
  a: Theorem.DocumentRevision,
  b: Theorem.DocumentRevision,
): boolean =>
  String(a.position) === String(b.position) &&
  a.contentDigest === b.contentDigest

const revisionKey = (revision: Theorem.DocumentRevision): string =>
  `${String(revision.position)}:${revision.contentDigest}`

const sourceIntentKey = (
  revision: Theorem.DocumentRevision,
  html: string,
): string => `${revisionKey(revision)}\0${html}`

function rememberBounded<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  max = 32,
): void {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  while (map.size > max) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
}

type PreparedDocumentWrite = {
  idempotencyKey: string
  expectedRevision: Theorem.DocumentRevision
  html: string
  title: string
  form: AppSnapshot['form']
  markdownProjection: string
  canonical: Uint8Array
  body: Theorem.ReviseDocumentRequest['body']
  committed: boolean
}

export class AppDocument {
  constructor(
    readonly documentId: string,
    private readonly suppliedApi?: AppDocuments,
    private readonly change: typeof mutate = mutate,
  ) {}

  private get api(): AppDocuments {
    return this.suppliedApi ?? theorem().documents
  }

  private current: AppSnapshot | null = null
  private readonly listeners = new Set<() => void>()
  private readonly lock = new Mutex()
  private readonly pending: Uint8Array[] = []
  private readonly snapshotsByRevision = new Map<string, AppSnapshot>()
  private readonly preparedByKey = new Map<string, PreparedDocumentWrite>()
  private readonly unresolvedSources = new Map<string, PreparedDocumentWrite>()
  private unresolvedState:
    | { batch: Uint8Array[]; prepared: PreparedDocumentWrite }
    | undefined

  hasPendingState = (): boolean => this.pending.length > 0

  getSnapshot = (): AppSnapshot | null => this.current
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private rememberSnapshot(snapshot: AppSnapshot): void {
    rememberBounded(
      this.snapshotsByRevision,
      revisionKey(snapshot.revision),
      snapshot,
    )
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
        expectedPosition: Number(snapshot.summary.revision.position),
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
    if (!isEditableNote(canonical))
      throw new Error('This App uses an unsupported document layout')
    const source = noteMarkdown(canonical)!
    const form = noteAttribute(canonical, FORM_ATTR) ?? 'html-app'
    const loaded: AppSnapshot = {
      documentId: this.documentId,
      title: snapshot.summary.title,
      canonical,
      html: source,
      form,
      ...sourceAs(form, source, snapshot.summary.title),
      markdownProjection: snapshot.markdownProjection,
      revision: snapshot.summary.revision,
    }
    this.rememberSnapshot(loaded)
    return loaded
  }

  load(): Promise<AppSnapshot> {
    return this.lock.runExclusive(async () =>
      this.publish({
        ...(await this.read()),
        saveError: this.current?.saveError,
      }),
    )
  }

  private async prepareWrite(
    base: AppSnapshot,
    canonical: Uint8Array,
    idempotencyKey: string,
  ): Promise<PreparedDocumentWrite> {
    const html = noteMarkdown(canonical)
    if (html === undefined) throw new Error('The App source layout changed')
    const body: Theorem.ReviseDocumentRequest['body'] = {
      title: base.title,
      documentKind: 'theorem.app',
      // An HTML App's page is its projection. Another form's projection is
      // the one its writer made of the publication, and saving state keeps it.
      markdownProjection:
        base.form === 'html-app' ? html : base.markdownProjection,
      canonical: {
        placement: 'inline' as const,
        bytesBase64: toBase64(canonical),
        size: canonical.length,
        digest: await contentDigest(canonical),
      },
    }
    return {
      idempotencyKey,
      expectedRevision: {
        position: base.revision.position,
        contentDigest: base.revision.contentDigest,
      },
      html,
      title: base.title,
      form: base.form,
      markdownProjection: body.markdownProjection,
      canonical,
      body,
      committed: false,
    }
  }

  private async writePrepared(
    prepared: PreparedDocumentWrite,
  ): Promise<Theorem.DocumentCommitReceipt> {
    const key = prepared.idempotencyKey
    const receipt = await this.change(
      (headers) =>
        this.api.revise({
          ...headers,
          'Idempotency-Key': key,
          'If-Match': String(prepared.expectedRevision.position),
          documentIdPath: this.documentId,
          documentId: this.documentId,
          schema: 'theorem-document/2',
          idempotencyKey: key,
          expectedRevision: prepared.expectedRevision,
          body: prepared.body,
        }),
      { idempotencyKey: key },
    )
    prepared.committed = true
    const committed: AppSnapshot = {
      documentId: this.documentId,
      title: prepared.title,
      html: prepared.html,
      form: prepared.form,
      ...sourceAs(prepared.form, prepared.html, prepared.title),
      markdownProjection: prepared.markdownProjection,
      canonical: prepared.canonical,
      revision: receipt.document.revision,
      saveError: undefined,
    }
    this.rememberSnapshot(committed)
    if (
      !this.current ||
      BigInt(receipt.document.revision.position) >=
        BigInt(this.current.revision.position)
    ) {
      this.publish(committed)
    } else {
      this.publish({ ...this.current, saveError: undefined })
    }
    return receipt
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
    options?: SaveSourceOptions,
  ): Promise<Theorem.DocumentCommitReceipt> {
    return this.lock.runExclusive(async () => {
      try {
        const explicitKey =
          options?.idempotencyKey !== undefined
            ? options.idempotencyKey.trim()
            : undefined
        if (options?.idempotencyKey !== undefined && !explicitKey) {
          throw new Error('Mutation idempotency key must not be empty')
        }
        const intentKey = sourceIntentKey(revision, html)

        let prepared: PreparedDocumentWrite | undefined
        let tracksExplicitKey = false

        if (explicitKey !== undefined) {
          const prior = this.preparedByKey.get(explicitKey)
          if (
            prior &&
            prior.html === html &&
            sameRevision(prior.expectedRevision, revision)
          ) {
            prepared = prior
          } else if (!prior) {
            tracksExplicitKey = true
          }
        } else {
          prepared = this.unresolvedSources.get(intentKey)
        }

        if (!prepared) {
          const base =
            (options?.base && sameRevision(options.base.revision, revision)
              ? options.base
              : undefined) ??
            this.snapshotsByRevision.get(revisionKey(revision)) ??
            (await this.read())
          if (base.form !== 'html-app') {
            throw new AppSourceRefusalError(
              `This App is saved as ${base.form}; its source is revised as that form, not as a page.`,
            )
          }
          if (!sameRevision(base.revision, revision)) {
            throw new AppRevisionConflictError(base.revision)
          }
          const key = explicitKey ?? crypto.randomUUID()
          prepared = await this.prepareWrite(
            base,
            reviseNote(base.canonical, html),
            key,
          )
          if (explicitKey !== undefined) {
            if (tracksExplicitKey) {
              rememberBounded(this.preparedByKey, explicitKey, prepared)
            }
          } else {
            rememberBounded(this.unresolvedSources, intentKey, prepared)
            rememberBounded(this.preparedByKey, key, prepared)
          }
        }

        try {
          const receipt = await this.writePrepared(prepared)
          if (this.unresolvedSources.get(intentKey) === prepared) {
            this.unresolvedSources.delete(intentKey)
          }
          return receipt
        } catch (error) {
          const isIdempotencyConflict =
            documentProblemCode(error) === 'idempotency_conflict'
          const definiteNonCommit =
            !isIdempotencyConflict &&
            (isDocumentRevisionConflict(error) || isDocumentOwnerRefusal(error))
          if (definiteNonCommit && !prepared.committed) {
            if (this.unresolvedSources.get(intentKey) === prepared) {
              this.unresolvedSources.delete(intentKey)
            }
            if (this.preparedByKey.get(prepared.idempotencyKey) === prepared) {
              this.preparedByKey.delete(prepared.idempotencyKey)
            }
          }
          throw error
        }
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
        const reusing =
          this.unresolvedState &&
          this.unresolvedState.batch.length === batch.length &&
          this.unresolvedState.batch.every((item, index) => item === batch[index])
            ? this.unresolvedState
            : undefined
        try {
          let prepared = reusing?.prepared
          if (!prepared) {
            const base = await this.read()
            const doc = LoroDoc.fromSnapshot(base.canonical)
            for (const update of batch) doc.import(update)
            prepared = await this.prepareWrite(
              base,
              doc.export({ mode: 'snapshot' }),
              crypto.randomUUID(),
            )
            this.unresolvedState = { batch, prepared }
          }
          await this.writePrepared(prepared)
          this.unresolvedState = undefined
          this.pending.splice(0, batch.length)
          this.publish(this.current!)
          return
        } catch (error) {
          const isIdempotencyConflict =
            documentProblemCode(error) === 'idempotency_conflict'
          if (isDocumentRevisionConflict(error)) {
            this.unresolvedState = undefined
            if (attempt < 2) continue
          } else if (isDocumentOwnerRefusal(error) && !isIdempotencyConflict) {
            this.unresolvedState = undefined
          }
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
export function ownAppDocumentsThrough(api: AppDocuments, change: typeof mutate) {
  owner = { api, change }
}

export function appDocumentFor(id: string): AppDocument {
  let app = documents.get(id)
  if (!app) {
    app = new AppDocument(id, owner.api, owner.change)
    documents.set(id, app)
  }
  return app
}

/**
 * Writes a new App document holding `html`, laid out as every App is: one
 * Markdown paragraph of source in the canonical body. It opens wherever an
 * App opens, and the agent reads and revises it like any other.
 */
export async function createAppDocument(
  title: string,
  html: string,
): Promise<{ documentId: string; revision: Theorem.DocumentRevision }> {
  const canonical = encodeNote(html)
  const digest = await contentDigest(canonical)
  const { document } = await mutate((headers) =>
    theorem().documents.create({
      ...headers,
      schema: 'theorem-document/2',
      idempotencyKey: headers['Idempotency-Key'],
      body: {
        title,
        documentKind: 'theorem.app',
        markdownProjection: html,
        canonical: {
          placement: 'inline',
          bytesBase64: toBase64(canonical),
          size: canonical.length,
          digest,
        },
      },
    }),
  )
  return { documentId: document.documentId, revision: document.revision }
}
