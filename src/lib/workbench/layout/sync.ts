// SOURCING: the sync core's domain seam (`src/lib/sync`'s `SyncDomainAdapter`, `SyncRefusal` and the
// `revisioned` kind) and docs/plans/document-engine-v2/STAGE-3-SYNC.md "Domain adapter seam (TR-S10)"
// with "§8 D3" (the workbench layout is the second consumer); the wire from `@theoremharness/sdk`
// (`client.workbench.get/save`) and Theorem's `theorem_workbench.rs`, whose precondition is
// `If-Match` = the exact revision (`stale_workbench_revision` as a 409) over an opaque JSON record; the
// session's operation headers from `../environment/environment`. Never MCP.
//
// One workbench layout record as the core's `revisioned` payload kind: a whole document written against
// the revision it was edited from, with a CAS receipt. There is no CRDT here and none is needed - this
// is the same core the notes surface uses, through a second domain adapter, not a second queue.
//
// Two rules shape this file, and both follow from the route having no idempotent replay (the
// `Idempotency-Key` header is required and validated, but the handler stores no receipt):
// 1. A push names the frozen payload's OWN base revision as `If-Match`. A `revisioned` precondition
//    belongs to the intent - the revision the person edited from - and not to the head this device last
//    recorded, which a refused or abandoned save can leave behind the account.
// 2. A 409 is never classified `conflict`. The core answers a conflict by pulling the head, folding and
//    retrying under a new key, which for a whole document means writing over whoever won. The head is
//    read back instead: bytes that already landed are an accepted replay, anything else is a refused
//    divergence that keeps the person's document on the device and sends nothing.

import type { Theorem, TheoremClient } from '@theoremharness/sdk'
import type {
  SyncDomainAdapter,
  SyncPull,
  SyncPullInput,
  SyncPushInput,
  SyncPushResult,
  SyncRefusal,
  SyncRefusalClass,
  SyncRevision,
  SyncScope,
} from '@/lib/sync'
import type { OperationHeaders } from '../environment/environment'
import { codeOf, statusOf } from '../environment/result'
import { reason as readableReason } from '../environment/workspace-recovery'
import type { LayoutDocument, LayoutRecord } from './layout'

/** The record's schema as the backend checks it (theorem_workbench.rs `WORKBENCH_SCHEMA`). */
export const WORKBENCH_SCHEMA = 'theoremweb.workspace/1'

/**
 * What one save asks the account to hold: a whole document, and the revision it was edited from. The
 * base revision is part of the intent because it is the save's precondition - nothing else can name it.
 */
export interface LayoutIntent {
  baseRevision: number
  document: LayoutDocument
}

/** The calls this adapter makes of a Theorem client; `LayoutClient` satisfies it. */
export type LayoutRoutes = Pick<TheoremClient['workbench'], 'get' | 'save'>

/**
 * One payload of this domain, base64: the exact bytes a push carries, and the whole state a pull
 * delivers. An intent names the revision it was edited from; a copy of what the account holds does not.
 */
interface LayoutPayload {
  baseRevision?: number
  document: LayoutDocument
}

/** A named error of this transport's own: one no server sent, so no status code is attached. */
export function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

const toBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

const fromBase64 = (value: string): string => {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new TextDecoder().decode(bytes)
}

/**
 * The bytes one payload stands for. Field order is fixed, so the same intent always encodes to the same
 * bytes: a retry sends what was frozen rather than a re-serialisation of it.
 */
function encode(payload: LayoutPayload): string {
  return toBase64(
    JSON.stringify({
      ...(payload.baseRevision !== undefined
        ? { baseRevision: payload.baseRevision }
        : {}),
      document: {
        current: payload.document.current,
        namedLayouts: payload.document.namedLayouts,
      },
    }),
  )
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

function decode(payload: string): LayoutPayload {
  let parsed: unknown
  try {
    parsed = JSON.parse(fromBase64(payload))
  } catch {
    throw codedError(
      'layout_unreadable',
      'The kept layout is not readable JSON',
    )
  }
  if (!isObject(parsed) || !isObject(parsed.document)) {
    throw codedError('layout_unreadable', 'The kept layout is not a record')
  }
  const { baseRevision, document } = parsed as {
    baseRevision?: unknown
    document: { current?: unknown; namedLayouts?: unknown }
  }
  const namedLayouts = document.namedLayouts ?? {}
  if (!isObject(namedLayouts)) {
    throw codedError(
      'layout_unreadable',
      'The kept layout does not carry its named layouts as an object',
    )
  }
  if (
    baseRevision !== undefined &&
    (typeof baseRevision !== 'number' ||
      !Number.isSafeInteger(baseRevision) ||
      baseRevision < 0)
  ) {
    throw codedError(
      'layout_unreadable',
      'The kept layout does not name the revision it was edited from',
    )
  }
  return {
    ...(baseRevision !== undefined ? { baseRevision } : {}),
    document: { current: document.current, namedLayouts },
  }
}

/** Two records of the same document, whatever order the wire wrote their keys in. */
function sameDocument(left: LayoutDocument, right: LayoutDocument): boolean {
  return sameValue(left, right)
}

function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false
    if (left.length !== right.length) return false
    return left.every((entry, index) => sameValue(entry, right[index]))
  }
  if (!isObject(left) || !isObject(right)) return false
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => key in right && sameValue(left[key], right[key]))
}

/** A document's content fingerprint: the digest that names what a revision holds. */
async function digestOf(document: LayoutDocument): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify({
      current: document.current,
      namedLayouts: document.namedLayouts,
    }),
  )
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * The server's revision, as the seam carries it: a u64 decimal position and a digest naming what that
 * revision holds. The workbench route names revisions by number and keeps no content digest, so the
 * digest here is this device's own fingerprint of the document the revision was answered with.
 */
async function revisionOf(
  position: number,
  document: LayoutDocument,
): Promise<SyncRevision> {
  return { position, digest: await digestOf(document) }
}

const documentOf = (record: Theorem.WorkbenchRecord): LayoutDocument => ({
  current: record.current,
  namedLayouts: record.namedLayouts ?? {},
})

/**
 * What a refusal was, which decides what the core records. Nothing here is ever `conflict`: a head this
 * push did not name is decided in `push` by reading the head back, and is either an accepted replay or
 * material this device keeps.
 */
const CODES: Record<string, SyncRefusalClass> = {
  layout_conflict: 'refused',
  layout_unreadable: 'refused',
  layout_unconfirmed: 'uncertain',
  // No session to send with yet is not a refusal of the material: the bytes stay frozen and a later
  // cycle sends them once the session answers.
  environment_unavailable: 'retry',
  account_changed: 'refused',
  workbench_not_found: 'refused',
  workbench_payload_too_large: 'refused',
  workbench_revision_required: 'refused',
  invalid_workbench_revision: 'refused',
  invalid_workbench_payload: 'refused',
  invalid_workspace_id: 'refused',
}

export interface RevisionedLayoutOptions {
  scope: SyncScope
  /** The resource these records are for: the workspace whose record it is. */
  recordId: string
  workspaceId: string
  /** The typed native routes: `theorem().workbench`, never MCP. */
  routes: LayoutRoutes
  /**
   * The session's operation headers for one push. The CSRF token is taken from them; the idempotency
   * key is the frozen one this push already carries.
   */
  headers: (requestId: string) => OperationHeaders
}

/** The workbench record as the core's payload kind, plus the intent this device is trying to write. */
export interface RevisionedLayout extends SyncDomainAdapter<LayoutRecord> {
  /** Freezes one save's intent as the exact bytes the next push carries. Answers those bytes. */
  hold: (intent: LayoutIntent) => string
  /** The intent this device holds, once one was frozen or restored from its own records. */
  held: () => LayoutIntent | undefined
  /** The bytes of the intent a push would carry now, or nothing when none is held. */
  frozen: () => string | undefined
  /**
   * The newest bytes the core folded into the recovered copy: the state the last accepted answer was
   * recorded from. A save compares its own frozen bytes with this before claiming the revision, so a
   * revision another writer advanced is never reported as this document's.
   */
  accepted: () => string | undefined
}

/**
 * One workbench layout record as a `revisioned` domain: a whole document, its base revision, and the
 * CAS that refuses a head this device did not read. The local half owns what the bytes mean (the
 * document, its base revision, the fold) and the remote half the typed routes; the core owns the
 * records, the frozen key, the retry and the retention.
 */
export function createRevisionedLayout(
  options: RevisionedLayoutOptions,
): RevisionedLayout {
  const { workspaceId, routes } = options
  /** The intent a push would carry: set by `hold` from a save, or by `restore` after a reload. */
  let held: LayoutIntent | undefined
  /** The document the account last answered with, for the copies a host may read between pushes. */
  let known: LayoutDocument | undefined
  /** The newest bytes folded into the recovered copy: what the last accepted answer was recorded from. */
  let accepted: string | undefined
  let cursor: string | undefined

  /** The record as the account holds it, or nothing when it holds none. */
  async function read(): Promise<
    { record: Theorem.WorkbenchRecord; document: LayoutDocument } | undefined
  > {
    try {
      const record = await routes.get({ workspaceId })
      return { record, document: documentOf(record) }
    } catch (error) {
      // No record yet is not a failure: revision 0 is a record nobody has written.
      if (statusOf(error) === 404 && codeOf(error) === 'workbench_not_found') {
        return undefined
      }
      throw error
    }
  }

  async function pull(_input: SyncPullInput): Promise<SyncPull<LayoutRecord>> {
    // The route serves the whole record, never a delta: `since` changes nothing, and a pull is always
    // the record as it stands now.
    const current = await read()
    if (current === undefined) {
      const document: LayoutDocument = { current: null, namedLayouts: {} }
      cursor = '0'
      known = document
      return {
        cursor: '0',
        payload: encode({ document }),
        revision: await revisionOf(0, document),
      }
    }
    const { record, document } = current
    cursor = String(record.revision)
    known = document
    return {
      cursor: cursor,
      payload: encode({ document }),
      revision: await revisionOf(record.revision, document),
    }
  }

  async function push(input: SyncPushInput): Promise<SyncPushResult> {
    const intent = decode(input.payload)
    if (intent.baseRevision === undefined) {
      throw codedError(
        'layout_unreadable',
        'The frozen push does not name the revision it was edited from',
      )
    }
    const baseRevision = intent.baseRevision
    const headers = options.headers(input.key)
    if (!headers['X-CSRF-Token']) {
      throw codedError(
        'environment_unavailable',
        'There is no signed-in session to save with',
      )
    }
    let saved: Theorem.WorkbenchRecord
    try {
      saved = await routes.save(
        {
          'X-CSRF-Token': headers['X-CSRF-Token'],
          'Idempotency-Key': input.key,
          'If-Match': String(baseRevision),
          workspaceIdPath: workspaceId,
          body: {
            workspaceId,
            revision: baseRevision,
            schema: WORKBENCH_SCHEMA,
            current: intent.document.current,
            namedLayouts: intent.document.namedLayouts,
          },
        },
        // The core is the only retry there is: a second request from inside the SDK would be a second
        // attempt the device never froze, and its answer could not be recorded.
        { maxRetries: 0 },
      )
    } catch (error) {
      if (![409, 412].includes(statusOf(error) ?? 0)) throw error
      return await decided(intent, baseRevision, error)
    }
    known = intent.document
    cursor = String(saved.revision)
    return {
      cursor: cursor,
      revision: await revisionOf(saved.revision, intent.document),
    }
  }

  /**
   * What a 409 means, read from the record rather than guessed: the frozen bytes already landed (this
   * device is replaying a save whose answer was lost), or someone else moved the head (a divergence this
   * device must not overwrite). A head that cannot be read leaves the frozen bytes where they are.
   */
  async function decided(
    intent: LayoutPayload,
    baseRevision: number,
    error: unknown,
  ): Promise<SyncPushResult> {
    let current: Awaited<ReturnType<typeof read>>
    try {
      current = await read()
    } catch (readError) {
      throw codedError(
        'layout_unconfirmed',
        `The save could not be confirmed: ${readableReason(readError)}`,
      )
    }
    // Someone else's document at the next revision is a divergence, not this device's replay.
    if (
      current === undefined ||
      current.record.revision !== baseRevision + 1 ||
      !sameDocument(current.document, intent.document)
    ) {
      throw codedError('layout_conflict', readableReason(error))
    }
    known = current.document
    cursor = String(current.record.revision)
    return {
      cursor: cursor,
      revision: await revisionOf(current.record.revision, current.document),
    }
  }

  function classify(error: unknown): SyncRefusal {
    const code = codeOf(error) ?? ownCode(error)
    const reason = readableReason(error)
    const as = (klass: SyncRefusalClass, named = code): SyncRefusal => ({
      class: klass,
      ...(named !== undefined ? { code: named } : {}),
      reason,
    })
    const named = code === undefined ? undefined : CODES[code]
    if (named !== undefined) return as(named)
    const status = statusOf(error)
    if (status === 401) return as('refused', 'signed_out')
    if (status === 403) return as('refused', 'forbidden')
    // A head this device did not name is never retried blind: `push` decides a 409 by reading the head,
    // so one that reaches here is a divergence to keep rather than an overwrite to attempt.
    if (status === 409 || status === 412) return as('refused', 'conflict')
    if (status === 428) return as('refused', 'revision_required')
    if (status === 400 || status === 404 || status === 413 || status === 422) {
      return as('refused')
    }
    if (status === 429) return as('retry')
    // A 5xx, a timeout, or no answer at all: the bytes may be on the account already, so the frozen key
    // and bytes are sent again rather than replaced by a new delivery.
    return as('uncertain')
  }

  return {
    scope: options.scope,
    recordId: options.recordId,
    kind: 'revisioned',

    /** The whole local state: the intent this device would push, or the copy of the account's record. */
    snapshot: async () => {
      if (held !== undefined) return encode(held)
      if (known !== undefined) return encode({ document: known })
      throw codedError(
        'layout_unreadable',
        'This device holds no layout to take a copy of',
      )
    },

    /**
     * Takes held bytes back into the intent. A payload that names a base revision is a save this device
     * never got an answer for, and is what the next push carries; a copy of the account's record is only
     * what the account holds and is not pushed anywhere.
     */
    restore: async (payload) => {
      const restored = decode(payload)
      if (restored.baseRevision === undefined) {
        known = restored.document
        // A copy of the account's record says what it holds, not that anything of this device's was
        // accepted: a later save has to earn its own revision.
        accepted = undefined
        return
      }
      held = {
        baseRevision: restored.baseRevision,
        document: restored.document,
      }
      known = restored.document
    },

    /** The account's revision as this device last read it, and never a pull's `since` for a delta. */
    cursor: () => cursor,

    /**
     * The exact bytes a push carries: the frozen intent, unchanged since `hold` encoded it. No
     * `cursorAfter`: a revisioned push is answered with the revision it landed at, and that is the cursor.
     */
    pending: async () => {
      if (held === undefined) {
        throw codedError(
          'layout_unreadable',
          'This device holds no layout save to send',
        )
      }
      return { payload: encode(held) }
    },

    /**
     * Whole documents folded oldest first: the last one is the whole state, so a fold is a replacement,
     * not a merge. Later payloads win because they are what this device decided after them.
     */
    fold: async (base, payloads) => {
      const last = payloads.at(-1)
      if (last !== undefined) {
        accepted = last
        return last
      }
      if (base !== undefined) return base
      throw codedError(
        'layout_unreadable',
        'There is nothing to fold into a copy of this layout',
      )
    },

    /**
     * A revisioned document is restored by its owner's own load, which is where the arrangement is
     * rebuilt; the core has no arrangement to apply one to. This is unreachable through `classify`,
     * which never leaves a head for a pull to answer, and says so rather than pretending to apply.
     */
    applyRemote: async () => {
      throw codedError(
        'layout_owner_applies',
        'A saved layout is restored by the workbench load, not by the sync core',
      )
    },

    pull,
    push,
    classify,

    hold(intent) {
      held = intent
      known = intent.document
      return encode(intent)
    },
    held: () => held,
    frozen: () => (held !== undefined ? encode(held) : undefined),
    accepted: () => accepted,
  }
}

/** The code this module attached to its own error, when the server sent none. */
function ownCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | undefined)?.code
  return typeof code === 'string' && code ? code : undefined
}
