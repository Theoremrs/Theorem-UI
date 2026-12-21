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
  stageBlob(input: {
    text?: string
    bytesBase64?: string
  }): Promise<{ digest: string; bytes: number }>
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
      headers['x-csrf-token'] = info.csrfToken
    }
  } catch {
    // Offline or test environments may run without bootstrap CSRF.
  }
  return headers
}

function makeIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `reuse-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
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
  const callerHeaders = (init.headers as Record<string, string> | undefined) ?? {}
  const mergedHeaders: Record<string, string> = {
    ...extraHeaders,
    ...callerHeaders,
  }
  const method = (init.method ?? 'GET').toUpperCase()
  const hasIdempotencyKey = Object.keys(mergedHeaders).some(
    (k) => k.toLowerCase() === 'idempotency-key',
  )
  if (method !== 'GET' && method !== 'HEAD' && !hasIdempotencyKey) {
    mergedHeaders['idempotency-key'] = makeIdempotencyKey()
  }
  const response = await fetchFn(url, {
    ...init,
    headers: mergedHeaders,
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
    stageBlob: async (input) => {
      const res = await requestJson<Record<string, unknown>>(
        `${base}/reuse/revisions`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'stage_blob', ...input }),
        },
        options,
      )
      return {
        digest: String(res.digest ?? ''),
        bytes: Number(res.bytes ?? res.byteLength ?? 0),
      }
    },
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
    commitRevision: (revision) => {
      const payload =
        typeof revision.action === 'string'
          ? revision
          : 'revision' in revision
            ? { action: 'commit', ...revision }
            : { action: 'commit', revision }
      return requestJson(
        `${base}/reuse/revisions`,
        { method: 'POST', body: JSON.stringify(payload) },
        options,
      )
    },
    getRevision: async ({ definitionId, revisionId }) => {
      const qs = new URLSearchParams({ definitionId })
      if (revisionId) qs.set('revisionId', revisionId)
      const res = await requestJson<Record<string, unknown>>(
        `${base}/reuse/revisions?${qs.toString()}`,
        { method: 'GET' },
        options,
      )
      return (res.revision ?? res.head ?? res) as BlockDefinitionRevision
    },
    forkRevision: async (input) => {
      const res = await requestJson<Record<string, unknown>>(
        `${base}/reuse/revisions`,
        { method: 'POST', body: JSON.stringify({ action: 'fork', ...input }) },
        options,
      )
      return (res.revision ?? res) as BlockDefinitionRevision
    },
    upsertInstance: async (input) => {
      const payload =
        typeof input.action === 'string'
          ? input
          : 'definitionId' in input || 'definition_id' in input
            ? { action: 'create', ...input }
            : { action: 'update', ...input }
      const res = await requestJson<Record<string, unknown>>(
        `${base}/reuse/instances`,
        { method: 'POST', body: JSON.stringify(payload) },
        options,
      )
      return {
        instance: (res.instance ?? res) as BlockInstanceRecord,
      }
    },
    promoteOverrides: async (input) => {
      const res = await requestJson<Record<string, unknown>>(
        `${base}/reuse/instances`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'promote', ...input }),
        },
        options,
      )
      const promotion = res.promotion as
        | { preview?: unknown; newRevision?: unknown }
        | undefined
      const impact = (res.impact ??
        res.preview ??
        promotion?.preview) as PromotionImpact
      const revision = (res.revision ?? promotion?.newRevision) as
        | BlockDefinitionRevision
        | undefined
      return revision ? { impact, revision } : { impact }
    },
    mutatePlacement: async (input) => {
      const payload =
        typeof input.action === 'string'
          ? input
          : { action: 'create', ...input }
      const res = await requestJson<Record<string, unknown>>(
        `${base}/reuse/placements`,
        { method: 'POST', body: JSON.stringify(payload) },
        options,
      )
      return {
        ...(res.placement
          ? { placement: res.placement as BlockPlacementRecord }
          : {}),
        ...(res.removed !== undefined
          ? { removed: Boolean(res.removed) }
          : {}),
      }
    },
    executeHeadless: (input) => {
      const payload =
        'target' in input
          ? input
          : 'definitionId' in input && 'revisionId' in input
            ? {
                target: {
                  targetKind: 'revision_pin',
                  definitionId: input.definitionId,
                  revisionId: input.revisionId,
                },
                operation:
                  typeof input.operation === 'string' ? input.operation : 'run',
                ...input,
              }
            : input
      return requestJson(
        `${base}/reuse/execute`,
        { method: 'POST', body: JSON.stringify(payload) },
        options,
      )
    },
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
