// SOURCING: @tanstack/react-query (a project's imports at /api/chat/v1/projects/:id/imports, through lib/theorem/passthrough; refetch while any import is still running), TheoremClient.fetch for the existing project uploads route that files go through
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { TheoremError } from '@theoremharness/sdk'
import { hasStatus, isSignedOut, mutate, theorem } from './client'
import { isNotServed, theoremJson } from './passthrough'

export type ImportStatus =
  'queued' | 'extracting' | 'indexing' | 'ready' | 'failed'

/**
 * What the import's statements did to the person's UserModel. Theorem's policy
 * decides: `applied` values were written, `held` ones are kept as evidence
 * without changing the model (dated, tentative, scoped, or set elsewhere),
 * and `rejected` ones were not the person's own explicit statements.
 */
export type ImportUserModel = {
  state: 'pending' | 'applied' | 'skipped' | 'failed'
  applied: number
  held: number
  rejected: number
}
export type ImportRecord = {
  importId: string
  projectId: string
  kind: 'url' | 'text' | 'upload'
  title: string
  origin?: string
  status: ImportStatus
  /** `message` or `detail` is for the person, `technicalDetail` for whoever fixes it. */
  error?: {
    code: string
    message?: string
    detail?: string
    technicalDetail?: string
  }
  documentId?: string
  chunks?: number
  characters?: number
  provider?: string
  userModel?: ImportUserModel
  createdAtMs: number
  updatedAtMs: number
}

/**
 * Why chats cannot search what was imported right now. The list leaves it out
 * while they can, and so does a Theorem that does not report it.
 */
export type RecallUnavailable = 'not_set_up' | 'starting' | 'failed'
export type ImportList = {
  items: ImportRecord[]
  recallUnavailable?: RecallUnavailable
}

export type ImportRefusalKind =
  'signed-out' | 'forbidden' | 'no-project' | 'not-served'

/**
 * A terminal refusal returned as query data so it replaces any cached
 * `ImportList` in the query cache itself (sign-out, forbidden, or missing).
 */
export type ImportRefusal = {
  refusal: ImportRefusalKind
  error: unknown
}

export type ImportListResult = ImportList | ImportRefusal

export const isImportRefusal = (
  value: ImportListResult | undefined,
): value is ImportRefusal => value !== undefined && 'refusal' in value

export type ImportSource =
  | { kind: 'url'; url: string }
  | { kind: 'text'; title: string; text: string }
  | { kind: 'upload'; uploadId: string }

const RUNNING: ReadonlySet<ImportStatus> = new Set([
  'queued',
  'extracting',
  'indexing',
])

export const isRunning = (record: ImportRecord) => RUNNING.has(record.status)

/** Retrievable, but Theorem is still reading it for the UserModel. */
export const isLearning = (record: ImportRecord) =>
  record.status === 'ready' && record.userModel?.state === 'pending'
/**
 * What the page warns about: search is down and something is saved for chats
 * to miss. Before anything is Ready there is nothing to warn about.
 */
export const searchNotice = (list: ImportListResult | undefined) =>
  list &&
  !isImportRefusal(list) &&
  list.items.some((record) => record.status === 'ready')
    ? list.recallUnavailable
    : undefined

const problemCode = (error: unknown) => {
  if (
    !(error instanceof TheoremError) ||
    !error.body ||
    typeof error.body !== 'object'
  )
    return undefined
  const code = (error.body as { code?: unknown }).code
  return typeof code === 'string' && code.trim() ? code.trim() : undefined
}

/**
 * Why a project's imports could not be read: a bare 404 or 405 means this
 * Theorem does not serve the route yet, while a 404 carrying a Theorem problem
 * code (such as `chat_resource_not_found`) means the project itself is missing.
 */
export function importsUnavailable(
  error: unknown,
): 'not-served' | 'no-project' | undefined {
  if (!isNotServed(error)) return undefined
  return error instanceof TheoremError &&
    error.statusCode === 404 &&
    problemCode(error) !== undefined
    ? 'no-project'
    : 'not-served'
}

export function importRefusal(error: unknown): ImportRefusal | undefined {
  if (isSignedOut(error)) return { refusal: 'signed-out', error }
  if (hasStatus(error, 403)) return { refusal: 'forbidden', error }
  const unavailable = importsUnavailable(error)
  if (unavailable) return { refusal: unavailable, error }
  return undefined
}

/**
 * Refusals that will not recover on their own and must replace any cached list
 * from an earlier session or project: signed out, forbidden, or missing.
 */
export const isTerminalImportError = (error: unknown) =>
  importRefusal(error) !== undefined

const TRANSIENT_POLL_MS = 30_000
const MAX_TRANSIENT_POLLS = 5
const PROJECTS_KEY = ['theorem', 'projects'] as const

const pollBaseline = new WeakMap<
  object,
  { dataUpdateCount: number; errorUpdateCount: number }
>()

function consecutiveErrors(query: {
  state: { dataUpdateCount?: number; errorUpdateCount?: number }
}): number {
  const dataCount = query.state.dataUpdateCount ?? 0
  const errorCount = query.state.errorUpdateCount ?? 1
  const baseline = pollBaseline.get(query)
  if (baseline && baseline.dataUpdateCount === dataCount) {
    return Math.max(1, errorCount - baseline.errorUpdateCount)
  }
  return errorCount
}

const importsKey = (projectId: string) =>
  ['theorem', 'imports', projectId] as const
const importsPath = (projectId: string) =>
  `/api/chat/v1/projects/${encodeURIComponent(projectId)}/imports`

export const importsQuery = (projectId: string) =>
  queryOptions({
    queryKey: importsKey(projectId),
    queryFn: async ({ client }): Promise<ImportListResult> => {
      const startedAt = Date.now()
      try {
        return await theoremJson<ImportList>(importsPath(projectId))
      } catch (error) {
        const refusal = importRefusal(error)
        if (!refusal) throw error
        if (refusal.refusal === 'signed-out') {
          // Mark the projects list stale without firing a signed-out fetch,
          // so another account signing in discovers its own project on return.
          void client.invalidateQueries({
            queryKey: PROJECTS_KEY,
            refetchType: 'none',
          })
        } else if (
          refusal.refusal === 'no-project' &&
          client.isFetching({ queryKey: PROJECTS_KEY }) === 0 &&
          (client.getQueryState(PROJECTS_KEY)?.dataUpdatedAt ?? 0) < startedAt
        ) {
          void client.invalidateQueries(
            {
              queryKey: PROJECTS_KEY,
              refetchType: 'active',
            },
            { cancelRefetch: false },
          )
        }
        return refusal
      }
    },
    retry: (count, error) => !isTerminalImportError(error) && count < 2,
    // Poll while Theorem is still extracting, indexing or reading something,
    // and more slowly while the search notice shows, so it can leave.
    // Transient failures back off to a slow bounded poll so the page can
    // recover; signed-out, forbidden or missing refusals stop immediately.
    refetchInterval: (query) => {
      const { data, error, dataUpdateCount, errorUpdateCount } = query.state
      if (error) {
        if (isTerminalImportError(error)) return false
        return consecutiveErrors(query) <= MAX_TRANSIENT_POLLS
          ? TRANSIENT_POLL_MS
          : false
      }
      pollBaseline.set(query, {
        dataUpdateCount: Number.isFinite(dataUpdateCount) ? dataUpdateCount : 0,
        errorUpdateCount: Number.isFinite(errorUpdateCount)
          ? errorUpdateCount
          : 0,
      })
      if (!data || isImportRefusal(data)) return false
      if (data.items.some((r) => isRunning(r) || isLearning(r))) return 2000
      return searchNotice(data) ? 10_000 : false
    },
  })

export function useImports(projectId: string | undefined) {
  return useQuery({ ...importsQuery(projectId ?? ''), enabled: !!projectId })
}

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

const base64Url = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/**
 * Sends a file's bytes to the project's uploads route, the same intake chat
 * attachments use, and returns its upload id for an `upload` import.
 */
export async function uploadFile(
  projectId: string,
  file: File,
): Promise<{ uploadId: string; sha256: string }> {
  const digest = hex(
    await crypto.subtle.digest('SHA-256', await file.arrayBuffer()),
  )
  return mutate(async (headers) => {
    const response = await theorem().fetch(
      `/api/chat/v1/projects/${encodeURIComponent(projectId)}/uploads`,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': file.type || 'application/octet-stream',
          'x-file-name-b64': base64Url(file.name),
          'x-file-size': String(file.size),
          'x-content-sha256': digest,
        },
        body: file,
      },
    )
    // The uploads route answers `{ record: ChatUpload }`.
    const body = (await response.json().catch(() => undefined)) as
      { record?: { uploadId?: string } } | undefined
    const uploadId = body?.record?.uploadId
    if (!response.ok || !uploadId)
      throw new TheoremError({
        message: `Upload of ${file.name} answered ${response.status}`,
        statusCode: response.status,
        body,
      })
    return { uploadId, sha256: digest }
  })
}

export function useImportMutations(projectId: string | undefined) {
  const queryClient = useQueryClient()
  const settle = () =>
    projectId &&
    queryClient.invalidateQueries({ queryKey: importsKey(projectId) })
  const start = useMutation({
    mutationFn: (source: ImportSource) =>
      mutate((headers) =>
        theoremJson<{ import: ImportRecord }>(importsPath(projectId!), {
          method: 'POST',
          headers,
          body: { source },
        }),
      ),
    onSettled: settle,
  })
  const startFile = useMutation({
    mutationFn: async (file: File) => {
      const { uploadId } = await uploadFile(projectId!, file)
      return start.mutateAsync({ kind: 'upload', uploadId })
    },
  })
  const remove = useMutation({
    mutationFn: (importId: string) =>
      mutate((headers) =>
        theoremJson<void>(
          `${importsPath(projectId!)}/${encodeURIComponent(importId)}`,
          {
            method: 'DELETE',
            headers,
          },
        ),
      ),
    onSettled: settle,
  })
  return { start, startFile, remove }
}
