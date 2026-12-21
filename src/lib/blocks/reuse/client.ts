// SOURCING: Typed native HTTP client for `/api/apps/v1/*` Gate Reuse endpoints
// matching `carbon-reuse-contract.md` §2.5. Never routes through `/mcp` and
// requires zero model/LLM access.
import { bootstrap } from '@/lib/theorem/client'
import { ReuseRefusalError } from './types'
import type {
  BlockDefinitionRevision,
  BlockInstanceRecord,
  BlockPlacementRecord,
  CompositionMergeResult,
  HeadlessExecutionResult,
  MergeableCompositionDoc,
  ProgramAdmissionInput,
  ProgramAdmissionRecord,
  PromotionAuthority,
  PromotionImpact,
  ReuseRefusalCode,
} from './types'

export interface BlockReuseClientOptions {
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
  readonly getHeaders?: () =>
    | Promise<Record<string, string>>
    | Record<string, string>
}

export interface BlockReuseClient {
  saveComposition(
    composition: Record<string, unknown>,
  ): Promise<Record<string, unknown>>
  getComposition(compositionId: string): Promise<Record<string, unknown>>
  runComposition(
    request: Record<string, unknown>,
  ): Promise<Record<string, unknown>>
  getCompositionRun(
    compositionId: string,
    runKey: string,
  ): Promise<Record<string, unknown>>

  admitProgram(input: ProgramAdmissionInput): Promise<ProgramAdmissionRecord>
  commitRevision(
    revision: Record<string, unknown>,
  ): Promise<{ revision: BlockDefinitionRevision; catalogRoot?: string }>
  getRevision(params: {
    definitionId: string
    revisionId?: string
  }): Promise<BlockDefinitionRevision>
  forkRevision(input: {
    sourceDefinitionId: string
    sourceRevisionId: string
    newDefinitionId: string
    owner?: string
  }): Promise<BlockDefinitionRevision>

  upsertInstance(
    input: Record<string, unknown>,
  ): Promise<{ instance: BlockInstanceRecord }>
  promoteOverrides(input: {
    definitionId: string
    instanceId: string
    settingKeys: ReadonlyArray<string>
    authority: PromotionAuthority
    previewOnly?: boolean
  }): Promise<{ impact: PromotionImpact; revision?: BlockDefinitionRevision }>
  mutatePlacement(
    input: Record<string, unknown>,
  ): Promise<{ placement?: BlockPlacementRecord; removed?: boolean }>

  executeHeadless(
    input: Record<string, unknown>,
  ): Promise<HeadlessExecutionResult>
  rebuildProjections(): Promise<{
    projectedAtRoot: string
    projectedAtSeq: number
  }>
  mergeCompositions(input: {
    base: MergeableCompositionDoc
    left: MergeableCompositionDoc
    right: MergeableCompositionDoc
  }): Promise<CompositionMergeResult>
}

async function defaultHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
  }
  try {
    const info = await bootstrap()
    if (info?.csrfToken) {
      headers['x-theorem-csrf'] = info.csrfToken
    }
  } catch {
    // Offline or test environments may run without bootstrap CSRF.
  }
  return headers
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  options: BlockReuseClientOptions,
): Promise<T> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch
  const extraHeaders = options.getHeaders
    ? await options.getHeaders()
    : await defaultHeaders()
  const response = await fetchFn(url, {
    ...init,
    headers: {
      ...extraHeaders,
      ...(init.headers as Record<string, string> | undefined),
    },
  })
  const text = await response.text()
  const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  if (!response.ok) {
    const code = (
      typeof parsed.code === 'string'
        ? parsed.code
        : response.status === 409
          ? 'stale_basis_conflict'
          : response.status === 403
            ? 'permission_denied'
            : 'invalid_composition'
    ) as ReuseRefusalCode
    const message =
      typeof parsed.message === 'string'
        ? parsed.message
        : `HTTP ${response.status} calling ${url}`
    throw new ReuseRefusalError(code, message, {
      status: response.status,
      ...parsed,
    })
  }
  return parsed as T
}

export function createBlockReuseClient(
  options: BlockReuseClientOptions = {},
): BlockReuseClient {
  const base = (options.baseUrl ?? '/api/apps/v1').replace(/\/$/, '')

  return {
    saveComposition: (composition) =>
      requestJson(
        `${base}/compositions`,
        { method: 'POST', body: JSON.stringify(composition) },
        options,
      ),
    getComposition: (compositionId) =>
      requestJson(
        `${base}/compositions?composition_id=${encodeURIComponent(compositionId)}`,
        { method: 'GET' },
        options,
      ),
    runComposition: (request) =>
      requestJson(
        `${base}/compositions/run`,
        { method: 'POST', body: JSON.stringify(request) },
        options,
      ),
    getCompositionRun: (compositionId, runKey) =>
      requestJson(
        `${base}/compositions/runs?composition_id=${encodeURIComponent(compositionId)}&run_key=${encodeURIComponent(runKey)}`,
        { method: 'GET' },
        options,
      ),
    admitProgram: (input) =>
      requestJson(
        `${base}/reuse/admit`,
        { method: 'POST', body: JSON.stringify(input) },
        options,
      ),
    commitRevision: (revision) =>
      requestJson(
        `${base}/reuse/revisions`,
        { method: 'POST', body: JSON.stringify(revision) },
        options,
      ),
    getRevision: ({ definitionId, revisionId }) => {
      const qs = new URLSearchParams({ definitionId })
      if (revisionId) qs.set('revisionId', revisionId)
      return requestJson(
        `${base}/reuse/revisions?${qs.toString()}`,
        { method: 'GET' },
        options,
      )
    },
    forkRevision: (input) =>
      requestJson(
        `${base}/reuse/revisions`,
        { method: 'POST', body: JSON.stringify({ action: 'fork', ...input }) },
        options,
      ),
    upsertInstance: (input) =>
      requestJson(
        `${base}/reuse/instances`,
        { method: 'POST', body: JSON.stringify(input) },
        options,
      ),
    promoteOverrides: (input) =>
      requestJson(
        `${base}/reuse/instances`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'promote', ...input }),
        },
        options,
      ),
    mutatePlacement: (input) =>
      requestJson(
        `${base}/reuse/placements`,
        { method: 'POST', body: JSON.stringify(input) },
        options,
      ),
    executeHeadless: (input) =>
      requestJson(
        `${base}/reuse/execute`,
        { method: 'POST', body: JSON.stringify(input) },
        options,
      ),
    rebuildProjections: () =>
      requestJson(
        `${base}/reuse/projections/rebuild`,
        { method: 'POST', body: JSON.stringify({}) },
        options,
      ),
    mergeCompositions: (input) =>
      requestJson(
        `${base}/reuse/merge`,
        { method: 'POST', body: JSON.stringify(input) },
        options,
      ),
  }
}

let reuseClientOverride: BlockReuseClient | undefined

export function setBlockReuseClientOverride(
  client: BlockReuseClient | undefined,
): void {
  reuseClientOverride = client
}

export function getBlockReuseClient(): BlockReuseClient {
  return reuseClientOverride ?? createBlockReuseClient()
}
