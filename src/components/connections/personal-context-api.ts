// SOURCING: @theoremharness/sdk files client for note reads and conditional
// writes; its passthrough (lib/theorem/passthrough) for the personal context,
// conflict and revision routes the vendored SDK has no client for.
import { TheoremError } from '@theoremharness/sdk'
import { fromBase64 } from '@/lib/blocks/state'
import { mutate, theorem } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'

export const PERSONAL_SCHEMA = 'theorem-personal-context/1'
export const FILES_SCHEMA = 'theorem-files/1'
export const DOCUMENT_SCHEMA = 'theorem-document/2'
export const PERSONAL_ROOT = '/api/files/v1/personal-context/profiles/personal'

export const personalKeys = {
  profile: ['personal-context', 'personal'] as const,
  notes: ['personal-context', 'selectable-notes'] as const,
  github: (revision: number) =>
    ['personal-context', 'github-status', revision] as const,
  conflicts: ['personal-context', 'conflicts'] as const,
  content: (path: string) => ['personal-context', 'content', path] as const,
  revisions: (documentId: string) =>
    ['personal-context', 'revisions', documentId] as const,
  revision: (documentId: string, position: number) =>
    ['personal-context', 'revision', documentId, position] as const,
}

export type Profile = {
  revision: number
  documentIds: string[]
  goalIds: string[]
  spaceIds: string[]
  parent?: { profileId: string; revision: number }
}

export type NoteEntry = {
  path: string
  document: { documentId: string; documentKind: string }
}

export const change = <T>(path: string, method: string, body: unknown) =>
  mutate((headers) => theoremJson<T>(path, { method, body, headers }))

const problemCode = (error: TheoremError) =>
  error.body && typeof error.body === 'object'
    ? (error.body as { code?: unknown }).code
    : undefined

/**
 * A server that has the route says which thing is missing in a problem body; a
 * server that predates it answers a bare 404 or 405. Only the first means the
 * person has no selection yet.
 */
export const isMissing = (error: unknown) =>
  error instanceof TheoremError &&
  error.statusCode === 404 &&
  problemCode(error) === 'not_found'

export const isUnserved = (error: unknown) =>
  error instanceof TheoremError &&
  (error.statusCode === 405 || (error.statusCode === 404 && !isMissing(error)))

export const statusOf = (error: unknown) =>
  error instanceof TheoremError ? error.statusCode : undefined

export async function listNotes(): Promise<NoteEntry[]> {
  const result = await theoremJson<{
    entries: Array<NoteEntry | { path: string; document?: undefined }>
  }>('/api/files/v1/entries?schema=theorem-files%2F1')
  return result.entries.filter(
    (entry): entry is NoteEntry => entry.document?.documentKind === 'authored',
  )
}

export type NoteContent = {
  text: string
  hash: string
  documentId?: string
  readOnly: boolean
}

/** The note as Theorem holds it now, or null when nothing is at the path. */
export async function readNote(path: string): Promise<NoteContent | null> {
  try {
    const content = await theorem().files.read({ schema: FILES_SCHEMA, path })
    return {
      text:
        content.encoding === 'utf8'
          ? content.data
          : new TextDecoder().decode(fromBase64(content.data)),
      hash: content.contentHash,
      documentId: content.entry.document?.documentId,
      readOnly: content.entry.readOnly,
    }
  } catch (error) {
    if (statusOf(error) === 404) return null
    throw error
  }
}

/**
 * Replace a note's text on the condition that it is still the text shown. The
 * Files owner may merge a disjoint newer change and says so in `merged`.
 */
export const replaceNote = (path: string, text: string, hash: string) =>
  mutate((headers) =>
    theorem().files.write({
      ...headers,
      'If-Match': hash,
      schema: FILES_SCHEMA,
      path,
      encoding: 'utf8',
      data: text,
    }),
  )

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
  /** The incoming text the owner kept, when it was readable Markdown. */
  text?: string
}

export const listConflicts = async () =>
  (
    await theoremJson<{ conflicts: HeldConflict[] }>(
      '/api/files/v1/archive/conflicts?schema=theorem-files%2F1',
    )
  ).conflicts

export const closeConflict = (id: string) =>
  change<unknown>(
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

export const listRevisions = async (documentId: string) =>
  (
    await theoremJson<{ revisions: RevisionEntry[] }>(
      `${documentRoute(documentId)}?schema=theorem-document%2F2`,
    )
  ).revisions

export const readRevision = async (documentId: string, position: number) =>
  (
    await theoremJson<{ markdown: string }>(
      `${documentRoute(documentId)}/${position}?schema=theorem-document%2F2`,
    )
  ).markdown

export type Destination = {
  fullName: string
  repositoryId: number
  branch: string
  head: string
}

export type RemoteChange = {
  kind: 'edited' | 'added' | 'deleted' | 'moved' | 'unsupported'
  path: string
  localPath?: string
  from?: string
  localFrom?: string
  recordView?: boolean
  reason?: string
  beforeDigest?: string
  afterDigest?: string
  markdown?: string
}

export type RemoteResult = {
  status: string
  head?: string
  committed?: boolean
  destination?: Destination
  previewDigest?: string
  retention?: string
  files?: Record<string, string>
  changes?: RemoteChange[]
}

export type RemoteOperation =
  | { type: 'create'; repository: string }
  | { type: 'preview'; repository: string; branch: string }
  | {
      type: 'connect'
      repository: string
      branch: string
      repositoryId: number
      previewDigest: string
    }
  | { type: 'status' | 'sync' | 'pull' | 'disconnect' }
  | { type: 'accept_remote_base'; expectedHead: string }

export const github = (profileRevision: number, operation: RemoteOperation) =>
  change<RemoteResult>(PERSONAL_ROOT + '/github', 'POST', {
    schema: PERSONAL_SCHEMA,
    profileRevision,
    operation,
  })

export async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}
