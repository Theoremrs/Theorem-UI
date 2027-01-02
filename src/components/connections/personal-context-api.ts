// SOURCING: @theoremharness/sdk files client for note reads; its passthrough
// (lib/theorem/passthrough) for the personal context, held conflict and
// revision routes the vendored SDK has no client for. Every such call is in
// this module, for a regenerated SDK client to replace.
import { TheoremError } from '@theoremharness/sdk'
import { fromBase64 } from '@/lib/blocks/state'
import {
  bootstrap,
  describeError,
  sessionPageChanged,
  theorem,
} from '@/lib/theorem/client'
import type { Theorem } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'

export const PERSONAL_SCHEMA = 'theorem-personal-context/1'
const FILES_SCHEMA = 'theorem-files/1'
const PERSONAL_ROOT = '/api/files/v1/personal-context/profiles/personal'

/** Every read is cached for one person, so another never sees it. */
export const personalKeys = (owner: string) => ({
  profile: ['personal-context', owner, 'personal'] as const,
  notes: ['personal-context', owner, 'selectable-notes'] as const,
  conflicts: ['personal-context', owner, 'conflicts'] as const,
  content: (path: string) =>
    ['personal-context', owner, 'content', path] as const,
  revisions: (documentId: string) =>
    ['personal-context', owner, 'revisions', documentId] as const,
  revision: (documentId: string, position: number) =>
    ['personal-context', owner, 'revision', documentId, position] as const,
})

/** A `personKey` as the engine writes one: `sha256:` and 64 lowercase hex. */
const PERSON_KEY = /^sha256:[0-9a-f]{64}$/

/**
 * Who a session belongs to, as one comparable string. `principalId` names the
 * credential, so a token refresh changes it; `personKey` names the person and is
 * used when the engine sends it. A `personKey` of any other shape counts as not
 * sent: a constant or an empty value could be the same for two people. The two
 * kinds are tagged, so one can never equal the other.
 */
export function ownerOf({
  tenantId = '',
  principalId = '',
  personKey,
}: Partial<Pick<Theorem.Bootstrap, 'tenantId' | 'principalId'>> & {
  personKey?: unknown
}) {
  return JSON.stringify(
    typeof personKey === 'string' && PERSON_KEY.test(personKey)
      ? [tenantId, 'person', personKey]
      : [tenantId, 'principal', principalId],
  )
}

/** A write that never left this browser. */
export class NotSent extends Error {}

export class AccountChanged extends NotSent {
  constructor(message = 'Your sign-in changed, so nothing was sent.') {
    super(message)
  }
}

export type Profile = {
  revision: number
  documentIds: string[]
  /** Not edited here. A save sends them back unchanged. */
  goalIds?: string[]
  spaceIds?: string[]
  /** Set from the CLI. A save that omits it removes it. */
  window?: { updatedFromMs?: number; updatedBeforeMs?: number }
}

export type ProfileState =
  | { available: true; profile: Profile | null }
  | { available: false; why: 'unserved' | 'refused' }

export type NoteEntry = {
  path: string
  document: { documentId: string; documentKind: string }
  readOnly?: boolean
}

export const unchecked = (error: unknown) =>
  new NotSent(
    statusOf(error) === 401
      ? 'You are signed out, so nothing was sent. Sign in again.'
      : 'Theorem could not check who is signed in, so nothing was sent. Try again.',
  )

const noAnswerArrived = (error: unknown) =>
  error instanceof TypeError ||
  (error instanceof TheoremError && error.statusCode === undefined) ||
  (error instanceof DOMException && error.name === 'AbortError')

/**
 * One read for the person the screen was built for. The server answers whoever
 * the browser's cookie names, and no answer here says who that was, so who is
 * signed in is asked once the answer is in. An answer that cannot be shown to be
 * this person's is thrown away before it can be cached or shown. A switch and a
 * switch back within one read would not be seen.
 */
export async function readFor<T>(
  owner: string,
  read: () => Promise<T>,
): Promise<T> {
  if (sessionPageChanged()) throw new AccountChanged()
  const confirm = async () => {
    if (sessionPageChanged()) throw new AccountChanged()
    // Asked past the shared cache, which other work in the app relies on.
    const session = await theorem().session.bootstrap(
      {},
      { timeoutInSeconds: 30, maxRetries: 0 },
    )
    if (sessionPageChanged()) throw new AccountChanged()
    if (ownerOf(session) === owner) return
    // Ask the shared client to verify the switch and retire this page.
    void bootstrap(true).catch(() => undefined)
    throw new AccountChanged(
      'Your sign-in changed, so that answer was discarded.',
    )
  }
  const answer = await read().catch(async (error: unknown) => {
    if (noAnswerArrived(error)) throw error
    try {
      await confirm()
    } catch (checkError) {
      if (checkError instanceof AccountChanged) throw checkError
    }
    throw error
  })
  await confirm()
  return answer
}

/**
 * One write for the person the screen was built for. Who is signed in is asked
 * again before every attempt, so neither a switch made in another tab nor the
 * resend after a 403 can send one person's body as another. `key` repeats an
 * earlier write's idempotency key, so the server replays it.
 */
async function change<T>(
  owner: string,
  path: string,
  method: string,
  body: unknown,
  key: string = crypto.randomUUID(),
): Promise<T> {
  const attempt = async () => {
    const session = await bootstrap(true).catch((error: unknown) => {
      throw unchecked(error)
    })
    if (ownerOf(session) !== owner) throw new AccountChanged()
    return theoremJson<T>(path, {
      method,
      body,
      headers: { 'X-CSRF-Token': session.csrfToken, 'Idempotency-Key': key },
    })
  }
  try {
    return await attempt()
  } catch (error) {
    // The token lives in server memory, so a 403 is tried once more.
    if (statusOf(error) !== 403) throw error
    return attempt()
  }
}

const problemCode = (error: TheoremError) =>
  error.body && typeof error.body === 'object'
    ? (error.body as { code?: unknown }).code
    : undefined

/**
 * A server that has the route says which thing is missing in a problem body; a
 * server that predates it answers a bare 404 or 405. Only the first means the
 * person has no selection yet.
 */
const isMissing = (error: unknown) =>
  error instanceof TheoremError &&
  error.statusCode === 404 &&
  problemCode(error) === 'not_found'

export const isUnserved = (error: unknown) =>
  error instanceof TheoremError &&
  (error.statusCode === 405 || (error.statusCode === 404 && !isMissing(error)))

export const statusOf = (error: unknown) =>
  error instanceof TheoremError ? error.statusCode : undefined

/**
 * What to tell a person about a failure. The server's own words are shown only
 * for a refusal (4xx); a fault of the server's shows fixed wording and the
 * reference number.
 */
export function explain(
  error: unknown,
  service: 'Files' | 'document' = 'Files',
): string {
  const status = statusOf(error)
  if (status !== undefined && status < 500) return describeError(error, service)
  if (status !== undefined) {
    const body = (error as TheoremError).body as
      { correlationId?: unknown } | undefined
    const reference = body?.correlationId
    const said = 'Theorem could not complete this just now. Try again shortly.'
    return typeof reference === 'string' && reference
      ? `${said} Reference: ${reference}`
      : said
  }
  // A failed or unreadable request. Anything else was worded in this module.
  if (
    error instanceof TheoremError ||
    error instanceof TypeError ||
    error instanceof SyntaxError
  )
    return 'Theorem could not be reached. Check your connection and try again.'
  return error instanceof Error ? error.message : String(error)
}

const isProfile = (value: unknown): value is Profile =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as Profile).revision === 'number' &&
  Array.isArray((value as Profile).documentIds)

/**
 * The saved selection, or why there is none to show. A server without these
 * routes and a sign-in the server will not serve are answers, not failures:
 * asking again would not change them.
 */
export const readProfile = (owner: string) => readFor(owner, profileState)

async function profileState(): Promise<ProfileState> {
  const unserved = { available: false, why: 'unserved' } as const
  try {
    const profile = await theoremJson<unknown>(PERSONAL_ROOT)
    // A server that answers unknown paths with a page is not serving this one.
    return isProfile(profile) ? { available: true, profile } : unserved
  } catch (error) {
    if (isMissing(error)) return { available: true, profile: null }
    if (isUnserved(error) || error instanceof SyntaxError) return unserved
    if (statusOf(error) === 403) return { available: false, why: 'refused' }
    throw error
  }
}

export type Selection = {
  schema: string
  expectedRevision: number | null
  documentIds: string[]
  goalIds: string[]
  spaceIds: string[]
  window?: Profile['window']
}

export const saveSelection = (
  owner: string,
  selection: Selection,
  key: string,
) => change<Profile>(owner, PERSONAL_ROOT, 'PUT', selection, key)

export type SelectionPreview = {
  documents: Array<{ path: string; revision: { position: number } }>
}

export const previewSelection = (
  owner: string,
  profileRevision: number | undefined,
) =>
  change<SelectionPreview>(owner, PERSONAL_ROOT + '/previews', 'POST', {
    schema: PERSONAL_SCHEMA,
    profileRevision,
  })

export type Candidate = {
  schema: string
  profileRevision: number
  reviewKey: string
  archive: string
  changes?: unknown
}

export type NoteConflict = { path: string; detail: string }

export type NoteReview = {
  digest: string
  preview?: Array<{
    oldPath: string | null
    newPath: string | null
    basePosition: number | null
    before: string | null
    after: string | null
  }>
  plan: {
    edits: string[]
    creations: string[]
    deletions: string[]
    renames: Record<string, string>
    conflicts: NoteConflict[]
  }
}

export type Application = {
  changed: number
  created: number
  renamed: number
  quarantined: unknown[]
  conflicts: NoteConflict[]
}

export const reviewProposal = (owner: string, candidate: Candidate) =>
  change<NoteReview>(owner, PERSONAL_ROOT + '/reviews', 'POST', candidate)

/** Applies only what the review with this digest showed. */
export const applyProposal = (
  owner: string,
  candidate: Candidate,
  reviewedDigest: string,
) =>
  change<Application>(owner, PERSONAL_ROOT + '/applications', 'POST', {
    ...candidate,
    reviewedDigest,
  })

export const listNotes = (owner: string) => readFor(owner, authoredNotes)

async function authoredNotes(): Promise<NoteEntry[]> {
  const result = await theoremJson<{
    entries: Array<NoteEntry | { path: string; document?: undefined }>
  }>('/api/files/v1/entries?schema=theorem-files%2F1')
  return result.entries.filter(
    (entry): entry is NoteEntry => entry.document?.documentKind === 'authored',
  )
}

/**
 * Settings reads notes and never writes them: a change reaches a note only
 * through the review, which is bound to the digest of what was shown.
 */
export type NoteContent = { text: string; documentId?: string }

/** The note as Theorem holds it now, or null when nothing is at the path. */
export const readNote = (owner: string, path: string) =>
  readFor(owner, () => noteAt(path))

async function noteAt(path: string): Promise<NoteContent | null> {
  try {
    const content = await theorem().files.read({ schema: FILES_SCHEMA, path })
    return {
      text:
        content.encoding === 'utf8'
          ? content.data
          : new TextDecoder().decode(fromBase64(content.data)),
      documentId: content.entry.document?.documentId,
    }
  } catch (error) {
    if (statusOf(error) === 404) return null
    throw error
  }
}

export type ConflictReason =
  | 'canonical_changed'
  | 'canonical_moved'
  | 'identity'
  | 'path_taken'
  | 'not_markdown'

export type HeldConflict = {
  id: string
  path: string
  documentId?: string
  reason: ConflictReason
  detail: string
  /** The incoming text the server kept, when it was readable Markdown. */
  text?: string
}

export type ConflictList = {
  conflicts: HeldConflict[]
  /** Held edits attached to no person: a count only, never listed. */
  heldWithoutPerson: number
}

export const listConflicts = (owner: string) => readFor(owner, heldConflicts)

async function heldConflicts(): Promise<ConflictList> {
  const result = await theoremJson<{
    conflicts: HeldConflict[]
    heldWithoutPerson?: number
  }>('/api/files/v1/archive/conflicts?schema=theorem-files%2F1')
  return {
    conflicts: result.conflicts,
    heldWithoutPerson: result.heldWithoutPerson ?? 0,
  }
}

export const closeConflict = (owner: string, id: string) =>
  change<unknown>(
    owner,
    `/api/files/v1/archive/conflicts/${encodeURIComponent(id)}/resolution?schema=theorem-files%2F1`,
    'POST',
    undefined,
  )

export type RevisionEntry = {
  revision: number
  at?: number | null
  author: { kind: 'person' | 'agent'; id: string }
  summary: string
}

const documentRoute = (documentId: string) =>
  `/api/documents/v2/documents/${encodeURIComponent(documentId)}/revisions`

export const listRevisions = (owner: string, documentId: string) =>
  readFor(owner, async () => {
    const result = await theoremJson<{ revisions: RevisionEntry[] }>(
      `${documentRoute(documentId)}?schema=theorem-document%2F2`,
    )
    return result.revisions
  })

export const readRevision = (
  owner: string,
  documentId: string,
  position: number,
) =>
  readFor(owner, async () => {
    const result = await theoremJson<{ markdown: string }>(
      `${documentRoute(documentId)}/${position}?schema=theorem-document%2F2`,
    )
    return result.markdown
  })
