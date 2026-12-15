// SOURCING: none — the typed reading of the dependency-watch owner's native read (rustyred api `dependencyWatch(topicId)`, `read_dependency_watch`: status, bases, committed rows with their source evidence, receipt, history) and Search Everywhere's maintained-results provider over it (SPEC-THEOREM-IDE-0.1 rev 0.4 §6, line 68: "authorized maintained results and source/evidence locations alongside existing local symbol/file results"). It keeps no index and no copy: every query reads what the owner holds now. A refusal stays a refusal: it carries a code and a reason and no rows (IDE-072), and it fails only this provider (IDE-015).
import type { EverywhereProvider, ProviderResult } from './everywhere'

/** The owner's one refusal for a denied scope, an unknown topic, a topic without a watch and a mismatched object. */
export const WATCH_NOT_IN_SCOPE = 'dependency_watch_not_in_scope'

export type WatchStatus =
  'pending' | 'current' | 'stale' | 'failed' | 'paused' | 'revoked'

/** What a watch is bound to: a workspace file opens in the Editor; anything else is named, not opened. */
export type WatchObject =
  | { kind: 'file'; workspaceId: string; path: string }
  | { kind: 'other'; refKind: string; label: string }

/** One committed row and the evidence it was computed from. */
export interface WatchRow {
  itemId: string
  sourceUrl: string
  contentHash: string
  fetchReceipt: string
  fetchedAtMs: number
  /** A filter's verdict; absent for a map. */
  kept?: boolean
  /** A map's output; absent for a filter. */
  output?: string
  /** The semantic invocation that produced the row's value. */
  producedBy: string
}

export interface WatchFailure {
  code: string
  detail: string
}

/** The receipt of the committed result, as the owner wrote it: only what it states. */
export interface WatchReceipt {
  receiptId: string
  generation?: number
  /** The run was requested explicitly (Run now), not by the scheduler. */
  explicit?: boolean
  committedAtMs?: number
  inputBasis?: string
  engine?: string
  /** `provider/model` as the host's broker resolved the catalog row. */
  model?: string
  /** The worker dispatched provider calls for this commit (false: nothing needed semantic work, or a replay). */
  dispatched?: boolean
  rows?: {
    evaluated?: number
    current?: number
    reused?: number
    computed?: number
  }
  usage?: {
    calls?: number
    promptTokens?: number
    completionTokens?: number
    providerCalls?: number
    replayed?: boolean
  }
}

export interface WatchHistoryEntry {
  id: string
  outcome: string
  generation: number
  basis: string
  recordedAtMs: number
}

export interface WatchView {
  topicId: string
  object: WatchObject
  /** `semantic_filter` or `semantic_map`. */
  operator: string
  status: WatchStatus
  liveBasis?: string
  /** Why the live basis could not be computed. */
  liveError?: WatchFailure
  committedBasis?: string
  committedAtMs?: number
  generation: number
  lastFailure?: WatchFailure
  result?: { basis: string; evaluated: number; rows: WatchRow[] }
  receipt?: WatchReceipt
  history: WatchHistoryEntry[]
}

/** One topic's read: the owner's view, or its refusal with nothing else. */
export type WatchRead =
  | { type: 'view'; view: WatchView }
  | { type: 'refused'; topicId: string; code: string; reason: string }

type Json = Record<string, unknown>
const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {}
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
const flag = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined

const STATUSES: readonly WatchStatus[] = [
  'pending',
  'current',
  'stale',
  'failed',
  'paused',
  'revoked',
]

function failureOf(value: unknown): WatchFailure | undefined {
  const raw = object(value)
  const code = text(raw.code)
  return code ? { code, detail: text(raw.detail) ?? '' } : undefined
}

/** A `ResourceRef` document (`{"kind":"file","workspaceId":..,"path":..}`) as the watch's object. */
export function watchObjectOf(value: unknown): WatchObject {
  const raw = object(value)
  const kind = text(raw.kind) ?? 'unknown'
  const workspaceId = text(raw.workspaceId)
  const path = text(raw.path)
  if (kind === 'file' && workspaceId && path)
    return { kind: 'file', workspaceId, path }
  const identity = Object.entries(raw)
    .filter(([key, v]) => key !== 'kind' && typeof v === 'string')
    .map(([, v]) => v as string)
  return { kind: 'other', refKind: kind, label: identity.join(' ') || kind }
}

function rowOf(value: unknown): WatchRow | undefined {
  const raw = object(value)
  const itemId = text(raw.item_id)
  const sourceUrl = text(raw.source_url)
  if (!itemId || !sourceUrl) return undefined
  const kept = flag(raw.kept)
  const output = text(raw.output)
  return {
    itemId,
    sourceUrl,
    contentHash: text(raw.content_hash) ?? '',
    fetchReceipt: text(raw.fetch_receipt) ?? '',
    fetchedAtMs: count(raw.fetched_at_ms) ?? 0,
    ...(kept !== undefined ? { kept } : {}),
    ...(output !== undefined ? { output } : {}),
    producedBy: text(raw.produced_by) ?? '',
  }
}

function receiptOf(value: unknown): WatchReceipt | undefined {
  const raw = object(value)
  const receiptId = text(raw.receipt_id)
  if (!receiptId) return undefined
  const basis = object(raw.input_basis)
  const engine = object(basis.engine)
  const worker = object(raw.worker)
  const model = object(worker.model)
  const usage = object(worker.usage)
  const rows = object(raw.rows)
  const engineName =
    text(engine.backend) && text(engine.revision)
      ? `${engine.backend as string}@${(engine.revision as string).slice(0, 12)}`
      : undefined
  return {
    receiptId,
    ...(count(raw.generation) !== undefined
      ? { generation: count(raw.generation) }
      : {}),
    ...(flag(raw.explicit) !== undefined
      ? { explicit: flag(raw.explicit) }
      : {}),
    ...(count(raw.committed_at_ms) !== undefined
      ? { committedAtMs: count(raw.committed_at_ms) }
      : {}),
    ...(text(basis.fingerprint) ? { inputBasis: text(basis.fingerprint) } : {}),
    ...(engineName ? { engine: engineName } : {}),
    ...(text(model.resolved) ? { model: text(model.resolved) } : {}),
    ...(flag(worker.dispatched) !== undefined
      ? { dispatched: flag(worker.dispatched) }
      : {}),
    rows: {
      evaluated: count(rows.evaluated),
      current: count(rows.current),
      reused: count(rows.reused),
      computed: count(rows.computed),
    },
    usage: {
      calls: count(usage.calls),
      promptTokens: count(usage.prompt_tokens),
      completionTokens: count(usage.completion_tokens),
      providerCalls: count(usage.provider_calls_dispatched),
      replayed: flag(usage.replayed_from_attempt_store),
    },
  }
}

/** The owner's `DependencyWatchView` JSON, typed; throws when it is not one. */
export function parseWatchView(value: unknown): WatchView {
  const raw = object(value)
  const topicId = text(raw.topic_id)
  const status = text(raw.status) as WatchStatus | undefined
  if (!topicId || !status || !STATUSES.includes(status))
    throw new Error('The dependency watch read is not a watch view')
  const state = object(raw.state)
  const result = raw.result == null ? undefined : object(raw.result)
  const liveError = failureOf(raw.live_error)
  const lastFailure = failureOf(state.last_failure)
  const receipt = receiptOf(raw.receipt)
  return {
    topicId,
    object: watchObjectOf(raw.object_ref),
    operator: text(raw.operator) ?? '',
    status,
    ...(text(raw.live_basis) ? { liveBasis: text(raw.live_basis) } : {}),
    ...(liveError ? { liveError } : {}),
    ...(text(state.committed_basis)
      ? { committedBasis: text(state.committed_basis) }
      : {}),
    ...(count(state.committed_at_ms) !== undefined
      ? { committedAtMs: count(state.committed_at_ms) }
      : {}),
    generation: count(state.generation) ?? 0,
    ...(lastFailure ? { lastFailure } : {}),
    ...(result
      ? {
          result: {
            basis: text(result.basis) ?? '',
            evaluated: count(result.evaluated) ?? 0,
            rows: (Array.isArray(result.rows) ? result.rows : [])
              .map(rowOf)
              .filter((row): row is WatchRow => row !== undefined),
          },
        }
      : {}),
    ...(receipt ? { receipt } : {}),
    history: (Array.isArray(raw.history) ? raw.history : []).map((entry) => {
      const h = object(entry)
      return {
        id: text(h.id) ?? '',
        outcome: text(h.outcome) ?? '',
        generation: count(h.generation) ?? 0,
        basis: text(h.basis) ?? '',
        recordedAtMs: count(h.recorded_at_ms) ?? 0,
      }
    }),
  }
}

/** Whether the committed result answers the current inputs; anything else is shown as not current. */
export const isFresh = (view: WatchView) => view.status === 'current'

/** The words a reader sees for a watch's freshness: what the owner reports, never a guess. */
export function freshnessOf(view: WatchView): string {
  switch (view.status) {
    case 'current':
      return 'Current: the committed result answers the current inputs'
    case 'stale':
      return 'Stale: the inputs changed after this result was committed'
    case 'pending':
      return 'Pending: a run for the current inputs is in flight'
    case 'failed':
      return `Failed for the current inputs${view.lastFailure ? `: ${view.lastFailure.code}` : ''}`
    case 'paused':
      return 'Paused: the topic admits no work'
    case 'revoked':
      return 'Revoked: the standing grant expired or was withdrawn'
  }
}

/**
 * What the result can and cannot claim, from what the owner states. A semantic verdict carries no
 * confidence score, so none is shown; the counts are the receipt's.
 */
export function limitsOf(view: WatchView): string[] {
  const out: string[] = []
  const verb =
    view.operator === 'semantic_map'
      ? 'model outputs'
      : 'model verdicts (kept or not)'
  out.push(
    `These are ${verb}: they carry no confidence score, and they are suggestions, not diagnostics.`,
  )
  const rows = view.receipt?.rows
  if (rows?.evaluated !== undefined)
    out.push(
      `${rows.evaluated} source${rows.evaluated === 1 ? '' : 's'} evaluated; ${rows.computed ?? 0} computed in this run, ${rows.reused ?? 0} reused from the previous result.`,
    )
  if (view.receipt?.model) out.push(`Model: ${view.receipt.model}.`)
  if (view.liveError)
    out.push(`The live basis could not be computed: ${view.liveError.code}.`)
  return out
}

export interface MaintainedProviderOptions {
  id?: string
  /** The owner's watches the caller may read, read at query time (cancelled with the query). */
  read: (signal: AbortSignal) => Promise<WatchRead[]>
}

const short = (value: string, n = 12) => value.slice(0, n)

function hostOf(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
  } catch {
    return url
  }
}

function rank(haystack: string[], query: string): number {
  const needle = query.trim().toLowerCase()
  let best = 0
  for (const hay of haystack) {
    const lower = hay.toLowerCase()
    if (lower === needle) best = Math.max(best, 100)
    else if (lower.startsWith(needle)) best = Math.max(best, 60)
    else if (lower.includes(needle)) best = Math.max(best, 40)
  }
  return best
}

/**
 * Search Everywhere's maintained results: each watch bound to a workspace file is one result that opens
 * that file, and each of its committed rows is one result whose target is its source evidence. A refused
 * read contributes nothing; when every read is refused the provider fails with the refusal, so the picker
 * shows it in this provider's group only.
 */
export function maintainedProvider(
  options: MaintainedProviderOptions,
): EverywhereProvider {
  return {
    id: options.id ?? 'maintained',
    category: 'Maintained',
    async search({ query, limit, signal }) {
      const reads = await options.read(signal)
      if (signal.aborted) return { results: [] }
      const views = reads.flatMap((read) =>
        read.type === 'view' ? [read.view] : [],
      )
      const refused = reads.find((read) => read.type === 'refused')
      if (views.length === 0 && refused?.type === 'refused')
        throw new Error(`Refused: ${refused.code}`)
      const results: ProviderResult[] = []
      for (const view of views) {
        const rows = view.result?.rows ?? []
        const stale = isFresh(view) ? '' : ` · ${view.status}`
        const objectWords =
          view.object.kind === 'file' ? view.object.path : view.object.label
        const watchScore = rank([view.topicId, objectWords], query)
        if (view.object.kind === 'file' && watchScore > 0) {
          results.push({
            key: `watch:${view.topicId}`,
            kind: 'maintained',
            title: `${view.object.path}: ${view.topicId}`,
            detail: `${rows.length} maintained row${rows.length === 1 ? '' : 's'}${stale}`,
            score: watchScore,
            target: {
              type: 'resource',
              workspaceId: view.object.workspaceId,
              resourceId: view.object.path,
              path: view.object.path,
            },
          })
        }
        for (const row of rows) {
          const verdict =
            row.output ??
            (row.kept === undefined ? '' : row.kept ? 'Kept' : 'Not kept')
          const score = Math.max(
            rank(
              [row.output ?? '', row.sourceUrl, hostOf(row.sourceUrl)],
              query,
            ),
            watchScore > 0 ? watchScore - 10 : 0,
          )
          if (score === 0) continue
          results.push({
            key: `watch:${view.topicId}:${row.itemId}`,
            kind: 'evidence',
            title: `${hostOf(row.sourceUrl)}${verdict ? `: ${verdict}` : ''}`,
            detail: `Evidence for ${view.topicId} · receipt ${short(row.fetchReceipt)}${stale}`,
            score,
            target: {
              type: 'source',
              url: row.sourceUrl,
              fetchReceipt: row.fetchReceipt,
              contentHash: row.contentHash,
              fetchedAtMs: row.fetchedAtMs,
            },
          })
        }
      }
      results.sort((a, b) => b.score - a.score)
      return {
        results: results.slice(0, limit),
        partial: results.length > limit,
      }
    },
  }
}
