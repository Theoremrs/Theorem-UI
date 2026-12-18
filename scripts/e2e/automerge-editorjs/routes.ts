// SOURCING: the `/api/documents/v2` wire contract in `theorem-surface-contracts::document`
// (`CreateDocumentRequest`, `DocumentWriteBody`, `DocumentSnapshotBody::Inline` tagged `placement`,
// `DocumentSessionTransaction`, `DocumentUpdates`, `DocumentSnapshot`), the write admission of
// `rustyred-thg-server` (`Authorization: Bearer`, `X-CSRF-Token` from `GET /api/chat/v1/bootstrap`,
// `Idempotency-Key` equal to the body's key, `If-Match` equal to `expectedRevision.position`) and the
// structural `DocumentRoutes` of `src/lib/sync/document-transport.ts`.
//
// The typed routes over plain `fetch`, for the two peers of the mounted page proof: the browser (same
// origin, its token added by the harness proxy) and the agent (Node, its own token). Never MCP.

import type { DocumentRoutes } from '../../../src/lib/sync/document-transport'

export const SCHEMA = 'theorem-document/2'

export interface HttpError extends Error {
  statusCode: number
  body: unknown
}

const json = (value: unknown) =>
  JSON.stringify(value, (_key, inner) => (typeof inner === 'bigint' ? Number(inner) : inner))

export function documentClient(base: string, headers: Record<string, string> = {}) {
  async function call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...extra,
      },
      body: body === undefined ? undefined : json(body),
    })
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = text === '' ? undefined : JSON.parse(text)
    } catch {
      parsed = text
    }
    if (!response.ok) {
      throw Object.assign(new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 400)}`), {
        statusCode: response.status,
        body: parsed,
      }) as HttpError
    }
    return parsed as any
  }

  const csrf = async (): Promise<string> => (await call('GET', '/api/chat/v1/bootstrap')).csrfToken

  const routes: DocumentRoutes = {
    updates: (request) =>
      call(
        'GET',
        `/api/documents/v2/documents/${encodeURIComponent(request.documentId)}/updates?schema=${encodeURIComponent(request.schema)}&since=${encodeURIComponent(request.since)}`,
      ),
    snapshot: (request) =>
      call(
        'GET',
        `/api/documents/v2/documents/${encodeURIComponent(request.documentId)}/snapshot?schema=${encodeURIComponent(request.schema)}`,
      ),
    transact: (request) => {
      const r = request as unknown as Record<string, unknown>
      return call(
        'POST',
        `/api/documents/v2/documents/${encodeURIComponent(String(r.documentIdPath))}/transactions`,
        {
          schema: r.schema,
          documentId: r.documentId,
          expectedRevision: r.expectedRevision,
          idempotencyKey: r.idempotencyKey,
          updatesBase64: r.updatesBase64,
        },
        {
          'If-Match': String(r['If-Match']),
          'X-CSRF-Token': String(r['X-CSRF-Token']),
          'Idempotency-Key': String(r['Idempotency-Key']),
        },
      )
    },
  }

  /** Create a document from canonical bytes (a page's whole history, founding change first). */
  async function create(title: string, canonical: Uint8Array, digest: string) {
    const key = crypto.randomUUID()
    return call(
      'POST',
      '/api/documents/v2/documents',
      {
        schema: SCHEMA,
        idempotencyKey: key,
        body: {
          title,
          documentKind: 'authored',
          canonical: {
            placement: 'inline',
            bytesBase64: toBase64(canonical),
            size: canonical.length,
            digest,
          },
          markdownProjection: '',
        },
      },
      { 'X-CSRF-Token': await csrf(), 'Idempotency-Key': key },
    )
  }

  async function block(documentId: string, blockId: string) {
    return call(
      'GET',
      `/api/documents/v2/documents/${encodeURIComponent(documentId)}/blocks/${encodeURIComponent(blockId)}?schema=${SCHEMA}`,
    )
  }

  /** The block registration this server admits pages against (`DocumentBlocks`). */
  async function registration() {
    return call('GET', `/api/documents/v2/blocks?schema=${SCHEMA}`)
  }

  return { call, csrf, routes, create, block, registration }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0))
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  return `sha256:${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
