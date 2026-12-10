// SOURCING: none: a fake of the backend's durable artifact routes
// (rustyred-thg-server theorem_apps_artifacts_api.rs) that keeps their rules:
// bytes before records, chunks in order from index 0, immutable runs, CSRF and
// an Idempotency-Key on writes, exact resolution. For bun:test only.
import { digestBytes } from '../../src/lib/blocks/artifact-runtime'
import {
  ARTIFACT_SOURCE_HEAD_SCHEMA,
  MAX_BLOB_BYTES,
  artifactStore,
  base64Of,
  bytesOf,
} from '../../src/lib/theorem/artifact-store'
import type {
  ArtifactSourceHead,
  ArtifactSourceHeadUpdate,
  EventSourceLike,
  TraceChunk,
} from '../../src/lib/theorem/artifact-store'

export function backend(
  options: { staleToken?: boolean; pageChunks?: number } = {},
) {
  const blobs = new Map<string, Uint8Array>()
  const chunks: Array<TraceChunk> = []
  const runs = new Map<string, string>()
  const results = new Map<string, string>()
  const sourceHeads = new Map<string, ArtifactSourceHead>()
  const headListeners = new Map<
    string,
    Set<{ type: string; listener: (event: MessageEvent) => void }>
  >()
  const log: Array<string> = []
  let token = options.staleToken ? 'old' : 'current'
  const refuse = (status: number, code: string) =>
    new Response(JSON.stringify({ code, message: code }), { status })
  const ok = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200 })

  const emitHeadEvent = (head: ArtifactSourceHead) => {
    const eventType = head.retired
      ? 'source_head.retired'
      : 'source_head.updated'
    const subs = headListeners.get(head.headId)
    if (!subs) return
    const payload = JSON.stringify(head)
    for (const sub of [...subs]) {
      if (sub.type === eventType) {
        sub.listener({ data: payload } as MessageEvent)
      }
    }
  }

  const eventSource = (input: string): EventSourceLike => {
    const url = new URL(input, 'https://theorem.test')
    const headId = url.searchParams.get('head_id') ?? ''
    let set = headListeners.get(headId)
    if (!set) {
      set = new Set()
      headListeners.set(headId, set)
    }
    const owned: Array<{ type: string; listener: (event: MessageEvent) => void }> =
      []
    return {
      addEventListener(type, listener) {
        const entry = { type, listener }
        owned.push(entry)
        set.add(entry)
      },
      removeEventListener(type, listener) {
        for (const entry of set) {
          if (entry.type === type && entry.listener === listener) {
            set.delete(entry)
          }
        }
      },
      close() {
        for (const entry of owned) set.delete(entry)
      },
    }
  }

  const request = async (input: string, init: RequestInit) => {
    const url = new URL(input, 'https://theorem.test')
    const prefix = '/api/apps/v1/artifacts/'
    const route = url.pathname.startsWith(prefix)
      ? url.pathname.slice(prefix.length)
      : url.pathname.split('/').at(-1)!
    const method = init.method ?? 'GET'
    const headers = (init.headers ?? {}) as Record<string, string>
    if (
      (method === 'POST' || method === 'PUT') &&
      route !== 'resolve'
    ) {
      if (headers['X-CSRF-Token'] !== 'current')
        return refuse(403, 'csrf_refused')
      if (!headers['Idempotency-Key'])
        return refuse(400, 'idempotency_key_missing')
    }
    log.push(`${method} ${route}`)

    if (`${method} ${route}` === 'POST blobs/raw') {
      const rawBody = init.body
      const bytes =
        rawBody instanceof Uint8Array
          ? new Uint8Array(rawBody)
          : rawBody instanceof ArrayBuffer
            ? new Uint8Array(rawBody)
            : typeof rawBody === 'string'
              ? new TextEncoder().encode(rawBody)
              : new Uint8Array()
      if (bytes.length === 0 || bytes.length > MAX_BLOB_BYTES)
        return refuse(400, 'artifact_blob_invalid')
      const digest = await digestBytes(bytes)
      const expected = headers['X-Theorem-Blob-Sha256']
      if (expected && expected !== digest)
        return refuse(400, 'artifact_blob_digest_mismatch')
      blobs.set(digest, bytes)
      return ok({ digest, bytes: String(bytes.length) })
    }

    if (`${method} ${route}` === 'GET blobs/raw') {
      const digest = url.searchParams.get('digest')!
      const bytes = blobs.get(digest)
      if (!bytes) return refuse(404, 'artifact_blob_not_found')
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(bytes.byteLength),
          'X-Theorem-Blob-Sha256': digest,
        },
      })
    }

    const body =
      typeof init.body === 'string' && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {}

    switch (`${method} ${route}`) {
      case 'POST blobs': {
        const bytes = bytesOf(body.base64 as string)
        if (bytes.length === 0 || bytes.length > MAX_BLOB_BYTES)
          return refuse(400, 'artifact_blob_invalid')
        const digest = await digestBytes(bytes)
        blobs.set(digest, bytes)
        return ok({ digest, bytes: String(bytes.length) })
      }
      case 'GET blobs': {
        const bytes = blobs.get(url.searchParams.get('digest')!)
        return bytes
          ? ok({ base64: base64Of(bytes) })
          : refuse(404, 'artifact_blob_not_found')
      }
      case 'GET source-heads': {
        const head = sourceHeads.get(url.searchParams.get('head_id')!)
        return head
          ? ok(head)
          : refuse(404, 'artifact_source_head_not_found')
      }
      case 'PUT source-heads': {
        const update = body as unknown as ArtifactSourceHeadUpdate
        if (update.target.kind === 'blob') {
          if (!blobs.has(update.target.digest))
            return refuse(400, 'artifact_blob_missing')
        } else {
          const held = results.get(update.target.resultId)
          if (!held || !blobs.has(update.target.contentDigest))
            return refuse(400, 'artifact_result_missing')
        }
        const existing = sourceHeads.get(update.headId)
        if (existing) {
          if (update.expectedRevision !== existing.revision)
            return refuse(409, 'artifact_source_head_conflict')
        } else if (
          update.expectedRevision !== undefined &&
          update.expectedRevision !== '0'
        ) {
          return refuse(409, 'artifact_source_head_conflict')
        }
        const nextRevision = existing ? String(Number(existing.revision) + 1) : '1'
        const saved: ArtifactSourceHead = {
          schema: ARTIFACT_SOURCE_HEAD_SCHEMA,
          headId: update.headId,
          revision: nextRevision,
          target: update.target,
          mediaType: update.mediaType,
          ...(update.runId !== undefined && { runId: update.runId }),
          updatedBy: 'test-principal',
          updatedAtMs: String(Date.now()),
          retired: Boolean(update.retired),
        }
        sourceHeads.set(update.headId, saved)
        emitHeadEvent(saved)
        return ok(saved)
      }
      case 'POST runs': {
        const text = JSON.stringify(body)
        if (runs.has(body.id as string) && runs.get(body.id as string) !== text)
          return refuse(409, 'apps_immutable_conflict')
        runs.set(body.id as string, text)
        return ok(body)
      }
      case 'GET runs': {
        // Bounded pages, as the backend answers (MAX_RUN_PAGE_CHUNKS).
        const runId = url.searchParams.get('run_id')!
        const held = runs.get(runId)
        if (!held) return refuse(404, 'artifact_run_not_found')
        const own = chunks.filter((stored) => stored.runId === runId)
        const from = Number(url.searchParams.get('from_sequence') ?? 0)
        const size = options.pageChunks ?? 64
        const next = from + size < own.length ? String(from + size) : undefined
        return ok({
          run: JSON.parse(held),
          chunks: own.slice(from, from + size),
          checkpoints: [],
          ...(next !== undefined && { next_sequence: next }),
        })
      }
      case 'POST chunks': {
        const chunk = body as unknown as TraceChunk
        if (!runs.has(chunk.runId)) return refuse(400, 'artifact_chunk_invalid')
        if (!blobs.has(chunk.blob)) return refuse(400, 'artifact_blob_missing')
        const own = chunks.filter((stored) => stored.runId === chunk.runId)
        const expected =
          own.length === 0
            ? 0
            : Number(own.at(-1)!.observations.at(-1)!.index) + 1
        if (
          Number(chunk.sequence) !== own.length ||
          Number(chunk.observations[0]!.index) !== expected
        )
          return refuse(400, 'artifact_chunk_out_of_order')
        chunks.push(chunk)
        return ok({ appended: 'appended' })
      }
      case 'POST results': {
        if (!blobs.has(body.content as string))
          return refuse(400, 'artifact_blob_missing')
        results.set(body.id as string, JSON.stringify(body))
        return ok(body)
      }
      case 'GET results': {
        const held = results.get(url.searchParams.get('result_id')!)
        return held
          ? ok(JSON.parse(held))
          : refuse(404, 'artifact_result_not_found')
      }
      case 'POST resolve': {
        const subject = body.subject as Record<string, any> | undefined
        if (subject?.kind === 'result')
          return ok(
            results.get(subject.result.id) === JSON.stringify(subject.result)
              ? { status: 'available', subject }
              : { status: 'unavailable', subject, reason: 'not-stored' },
          )
        if (subject?.kind === 'moment') {
          const at = subject.observation
          const held = chunks.flatMap((chunk) =>
            chunk.runId === at.runId ? chunk.observations : [],
          )[Number(at.index)]
          return ok(
            held?.stateDigest === at.stateDigest
              ? { status: 'available', subject }
              : { status: 'unavailable', subject, reason: 'moment-not-held' },
          )
        }
        return refuse(400, 'artifact_subject_invalid')
      }
      default:
        return refuse(404, 'route_not_found')
    }
  }
  return {
    blobs,
    chunks,
    runs,
    sourceHeads,
    eventSource,
    log,
    store: artifactStore({
      request,
      eventSource,
      csrf: async (fresh) => {
        if (fresh) token = 'current'
        return token
      },
    }),
  }
}
