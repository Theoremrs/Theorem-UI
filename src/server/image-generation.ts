// SOURCING: none — native server-side image generation endpoint that authenticates
// through Theorem's session/bearer layer, verifies tenant write authority against
// rustyred-thg-server BEFORE calling any paid provider, invokes OpenAI Images API
// with server-side credentials only, and persists the native output bytes and
// immutable ResultRef durably to /api/apps/v1/artifacts/{blobs,results}.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import {
  canonicalJson,
  digestBytes,
  resultRef,
} from '@/lib/blocks/artifact-runtime'
import type { Digest, ResultRef } from '@/lib/blocks/artifact-runtime'
import { MAX_BLOB_BYTES, base64Of } from '@/lib/theorem/artifact-store'
import type { SessionCookies } from './theorem-auth'
import { resolveTheoremBearer } from './theorem-proxy'

const OPENAI_IMAGES_ENDPOINT = 'https://api.openai.com/v1/images/generations'
const ALLOWED_MODELS = new Set([
  'gpt-image-2',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
  'gpt-image-1',
  'gpt-image-1-mini',
  'dall-e-3',
])
const ALLOWED_SIZES = new Set(['1024x1024', '1536x1024', '1024x1536'])
const ALLOWED_QUALITIES = new Set(['low', 'medium', 'high'])
const ALLOWED_FORMATS = new Set(['webp', 'png', 'jpeg'])

export interface ImageGenerationRequestBody {
  prompt: string
  model?: string
  size?: string
  quality?: string
  outputFormat?: string
  outputCompression?: number
}

export interface ProviderReceipt {
  provider: 'openai'
  endpoint: string
  model: string
  requestId: string
  size: string
  quality: string
  outputFormat: string
  bytes: number
  contentDigest: Digest
  usage: Record<string, unknown> | null
  revisedPrompt: string | null
  latencyMs: number
  invocationNumber: number
  budgetMax: number
  capturedAt: string
}

export interface ImageGenerationResponse {
  resultRef: ResultRef
  inputDigest: Digest
  providerReceipt: ProviderReceipt
  cached: boolean
}

export interface ImageGenerationLedgerEntry {
  inputDigest: Digest
  response: Omit<ImageGenerationResponse, 'cached'>
}

export interface ImageGenerationLedger {
  invocationCount: number
  byKey: Map<string, ImageGenerationLedgerEntry>
}

export function createImageGenerationLedger(): ImageGenerationLedger {
  return {
    invocationCount: 0,
    byKey: new Map(),
  }
}

const defaultLedger = createImageGenerationLedger()

export interface ImageGenerationDeps {
  fetchImpl?: typeof fetch
  resolveBearer?: (cookies?: SessionCookies) => Promise<string | Response>
  readApiKey?: () => string | null
  apiBase?: () => string | undefined
  budgetMax?: () => number
  ledger?: ImageGenerationLedger
  now?: () => Date
}

function problem(
  status: number,
  code: string,
  title: string,
  detail: string,
  extra?: Record<string, unknown>,
): Response {
  return Response.json(
    {
      type: 'about:blank',
      title,
      status,
      code,
      detail,
      ...extra,
    },
    { status, headers: { 'content-type': 'application/problem+json' } },
  )
}

function readOpenAiKeyFromEnvOrFile(): string | null {
  const fromEnv = process.env.OPENAI_API_KEY?.trim()
  if (fromEnv) return fromEnv
  const filePath = join(homedir(), '.theorem', 'provider-keys.env')
  if (!existsSync(filePath)) return null
  try {
    const parsed = parseEnv(readFileSync(filePath, 'utf8'))
    const fromFile = parsed.OPENAI_API_KEY?.trim()
    return fromFile || null
  } catch {
    return null
  }
}

function configuredBudgetMax(): number {
  const raw = process.env.THEOREM_IMAGE_GEN_MAX_CALLS?.trim()
  if (!raw) return 10
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < 0) return 10
  return parsed
}

function mediaTypeFor(format: string): string {
  if (format === 'png') return 'image/png'
  if (format === 'jpeg') return 'image/jpeg'
  return 'image/webp'
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = Buffer.from(base64, 'base64')
  return new Uint8Array(binary.buffer, binary.byteOffset, binary.byteLength)
}

function parseBody(raw: unknown):
  | {
      ok: true
      value: {
        prompt: string
        model: string
        size: string
        quality: string
        outputFormat: string
        outputCompression: number
      }
    }
  | { ok: false; detail: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, detail: 'Request body must be a JSON object.' }
  }
  const obj = raw as Record<string, unknown>
  const prompt = typeof obj.prompt === 'string' ? obj.prompt.trim() : ''
  if (!prompt || prompt.length > 2000) {
    return {
      ok: false,
      detail: 'prompt must be a non-empty string of at most 2000 characters.',
    }
  }
  const model =
    typeof obj.model === 'string' && obj.model.trim()
      ? obj.model.trim()
      : 'gpt-image-2'
  if (!ALLOWED_MODELS.has(model)) {
    return {
      ok: false,
      detail: `Unsupported image model "${model}". Allowed: ${[...ALLOWED_MODELS].join(', ')}.`,
    }
  }
  const size =
    typeof obj.size === 'string' && obj.size.trim()
      ? obj.size.trim()
      : '1024x1024'
  if (!ALLOWED_SIZES.has(size)) {
    return {
      ok: false,
      detail: `Unsupported image size "${size}". Allowed: ${[...ALLOWED_SIZES].join(', ')}.`,
    }
  }
  const quality =
    typeof obj.quality === 'string' && obj.quality.trim()
      ? obj.quality.trim()
      : 'medium'
  if (!ALLOWED_QUALITIES.has(quality)) {
    return {
      ok: false,
      detail: `Unsupported image quality "${quality}". Allowed: ${[...ALLOWED_QUALITIES].join(', ')}.`,
    }
  }
  const outputFormat =
    typeof obj.outputFormat === 'string' && obj.outputFormat.trim()
      ? obj.outputFormat.trim().toLowerCase()
      : 'webp'
  if (!ALLOWED_FORMATS.has(outputFormat)) {
    return {
      ok: false,
      detail: `Unsupported outputFormat "${outputFormat}". Allowed: ${[...ALLOWED_FORMATS].join(', ')}.`,
    }
  }
  const rawCompression =
    typeof obj.outputCompression === 'number' ? obj.outputCompression : 85
  const outputCompression = Math.min(100, Math.max(40, Math.round(rawCompression)))
  return {
    ok: true,
    value: { prompt, model, size, quality, outputFormat, outputCompression },
  }
}

export async function handleImageGenerationStatus(
  _request: Request,
  deps: ImageGenerationDeps = {},
): Promise<Response> {
  const resolveBearer = deps.resolveBearer ?? resolveTheoremBearer
  const token = await resolveBearer()
  if (token instanceof Response) return token

  const readApiKey = deps.readApiKey ?? readOpenAiKeyFromEnvOrFile
  const budgetMax = (deps.budgetMax ?? configuredBudgetMax)()
  const ledger = deps.ledger ?? defaultLedger
  return Response.json({
    configured: Boolean(readApiKey()),
    provider: 'openai',
    invocationCount: ledger.invocationCount,
    budgetMax,
    budgetRemaining: Math.max(0, budgetMax - ledger.invocationCount),
  })
}

export async function handleImageGeneration(
  request: Request,
  deps: ImageGenerationDeps = {},
): Promise<Response> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const resolveBearer = deps.resolveBearer ?? resolveTheoremBearer
  const readApiKey = deps.readApiKey ?? readOpenAiKeyFromEnvOrFile
  const apiBase = (deps.apiBase ?? (() => process.env.THEOREM_API_URL))()
  const budgetMax = (deps.budgetMax ?? configuredBudgetMax)()
  const ledger = deps.ledger ?? defaultLedger
  const now = deps.now ?? (() => new Date())

  if (!apiBase) {
    return problem(
      503,
      'theorem_unconfigured',
      'Theorem backend is not configured',
      'Set THEOREM_API_URL before invoking durable image generation.',
    )
  }

  const token = await resolveBearer()
  if (token instanceof Response) return token

  const csrfToken = request.headers.get('x-csrf-token')?.trim() ?? ''
  if (!csrfToken) {
    return problem(
      403,
      'csrf_token_missing',
      'CSRF token is required',
      'Provide X-CSRF-Token from /api/chat/v1/bootstrap.',
    )
  }

  const idempotencyKey = request.headers.get('idempotency-key')?.trim() ?? ''
  if (!idempotencyKey || idempotencyKey.length > 128) {
    return problem(
      400,
      'idempotency_key_required',
      'Idempotency-Key is required',
      'Provide a non-empty Idempotency-Key header (<= 128 chars) for image generation.',
    )
  }

  let parsedRaw: unknown
  try {
    parsedRaw = await request.json()
  } catch {
    return problem(
      400,
      'image_generation_invalid_json',
      'Invalid JSON body',
      'Expected a JSON object containing prompt and optional generation settings.',
    )
  }
  const parsed = parseBody(parsedRaw)
  if (!parsed.ok) {
    return problem(
      400,
      'image_generation_invalid_request',
      'Invalid image generation request',
      parsed.detail,
    )
  }
  const spec = parsed.value

  const manifestPayload = {
    schema: 'theorem.image-generation-request/1',
    provider: 'openai',
    model: spec.model,
    prompt: spec.prompt,
    size: spec.size,
    quality: spec.quality,
    outputFormat: spec.outputFormat,
    outputCompression:
      spec.outputFormat === 'png' ? null : spec.outputCompression,
  }
  const manifestBytes = new TextEncoder().encode(canonicalJson(manifestPayload))
  const expectedInputDigest = await digestBytes(manifestBytes)

  // Scope the idempotency cache by a hash of the caller's bearer token so two
  // principals can never collide on a shared Idempotency-Key.
  const principalKey = await digestBytes(new TextEncoder().encode(token))
  const cacheKey = `${principalKey}:${idempotencyKey}`
  const existing = ledger.byKey.get(cacheKey)
  if (existing) {
    if (existing.inputDigest !== expectedInputDigest) {
      return problem(
        409,
        'image_generation_idempotency_conflict',
        'Idempotency key reused with different parameters',
        'The same Idempotency-Key was already used for a different image generation request.',
      )
    }
    return Response.json({
      ...existing.response,
      cached: true,
    } satisfies ImageGenerationResponse)
  }

  const artifactUrl = (path: string) => {
    const target = new URL(apiBase)
    target.pathname = `/api/apps/v1/artifacts/${path}`
    target.search = ''
    return target.toString()
  }

  // Authority preflight + durable input manifest persistence BEFORE calling OpenAI.
  // Any 401/403 (missing write scope, bad CSRF, denied principal) stops here at $0 spend.
  const manifestRes = await fetchImpl(artifactUrl('blobs'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'X-CSRF-Token': csrfToken,
      'Idempotency-Key': `${idempotencyKey}:manifest`,
    },
    body: JSON.stringify({ base64: base64Of(manifestBytes) }),
  })
  if (!manifestRes.ok) {
    const detail = await manifestRes.text().catch(() => '')
    return problem(
      manifestRes.status,
      'artifact_write_authority_refused',
      'Theorem artifact write authority refused generation',
      detail.trim() || `Backend returned HTTP ${manifestRes.status} before provider invocation.`,
    )
  }
  const storedManifest = (await manifestRes.json()) as {
    digest: Digest
    bytes: string
  }
  const inputDigest = storedManifest.digest

  // Enforce server-side provider call budget BEFORE making a paid call.
  if (ledger.invocationCount >= budgetMax) {
    return problem(
      429,
      'image_generation_budget_exhausted',
      'Image generation provider budget exhausted',
      `Configured provider budget (${budgetMax} invocation${budgetMax === 1 ? '' : 's'}) has been reached.`,
      { budgetMax, invocationCount: ledger.invocationCount },
    )
  }

  const openAiKey = readApiKey()
  if (!openAiKey) {
    return problem(
      503,
      'image_provider_unconfigured',
      'Image provider credentials are not configured',
      'Configure OPENAI_API_KEY on the server or in ~/.theorem/provider-keys.env.',
    )
  }

  // Build OpenAI Images API payload (server-side credentials only).
  const openAiBody: Record<string, unknown> = {
    model: spec.model,
    prompt: spec.prompt,
    n: 1,
    size: spec.size,
  }
  if (spec.model === 'dall-e-3') {
    openAiBody.response_format = 'b64_json'
    openAiBody.quality = spec.quality === 'high' ? 'hd' : 'standard'
  } else {
    openAiBody.quality = spec.quality
    openAiBody.output_format = spec.outputFormat
    if (spec.outputFormat !== 'png') {
      openAiBody.output_compression = spec.outputCompression
    }
  }

  const startedAt = Date.now()
  let providerRes: Response
  try {
    providerRes = await fetchImpl(OPENAI_IMAGES_ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${openAiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(openAiBody),
    })
  } catch (error) {
    return problem(
      502,
      'image_provider_unreachable',
      'Image provider request failed',
      error instanceof Error ? error.message : String(error),
    )
  }
  const latencyMs = Date.now() - startedAt
  const requestId =
    providerRes.headers.get('x-request-id')?.trim() ||
    providerRes.headers.get('openai-request-id')?.trim() ||
    'unavailable'

  if (!providerRes.ok) {
    const providerErrorText = await providerRes.text().catch(() => '')
    return problem(
      502,
      'image_provider_error',
      'Image provider rejected the request',
      `OpenAI returned HTTP ${providerRes.status} (request ${requestId}): ${providerErrorText.slice(0, 400)}`,
    )
  }

  const providerJson = (await providerRes.json()) as {
    data?: Array<{ b64_json?: string; revised_prompt?: string }>
    usage?: Record<string, unknown>
  }
  const firstItem = providerJson.data?.[0]
  if (!firstItem?.b64_json) {
    return problem(
      502,
      'image_provider_missing_bytes',
      'Image provider returned no image bytes',
      `OpenAI response (request ${requestId}) did not include data[0].b64_json.`,
    )
  }

  const imageBytes = decodeBase64Bytes(firstItem.b64_json)
  if (imageBytes.length === 0 || imageBytes.length > MAX_BLOB_BYTES) {
    return problem(
      502,
      'image_bytes_out_of_bounds',
      'Generated image exceeds durable blob limit',
      `Generated image is ${imageBytes.length} bytes; durable store accepts 1..${MAX_BLOB_BYTES} bytes.`,
    )
  }

  // Record the real paid invocation right after the provider succeeds.
  ledger.invocationCount += 1
  const invocationNumber = ledger.invocationCount

  // Persist native output bytes durably in rustyred-thg-server.
  const imageBlobRes = await fetchImpl(artifactUrl('blobs'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'X-CSRF-Token': csrfToken,
      'Idempotency-Key': `${idempotencyKey}:image`,
    },
    body: JSON.stringify({ base64: base64Of(imageBytes) }),
  })
  if (!imageBlobRes.ok) {
    const detail = await imageBlobRes.text().catch(() => '')
    return problem(
      imageBlobRes.status,
      'artifact_image_persist_failed',
      'Failed to persist generated image bytes',
      detail.trim() || `Backend returned HTTP ${imageBlobRes.status}.`,
    )
  }
  const storedBlob = (await imageBlobRes.json()) as {
    digest: Digest
    bytes: string
  }

  const capturedAt = now().toISOString()
  const actualFormat = spec.model === 'dall-e-3' ? 'png' : spec.outputFormat
  const canonicalResult = await resultRef({
    content: storedBlob.digest,
    bytes: storedBlob.bytes,
    mediaType: mediaTypeFor(actualFormat),
    provenance: {
      kind: 'captured',
      capturedAt,
      from: {
        system: 'openai-images',
        version: spec.model,
        locator: OPENAI_IMAGES_ENDPOINT,
      },
      producer: {
        provider: 'openai',
        model: spec.model,
        requestId,
        inputDigest,
        size: spec.size,
        quality: spec.quality,
        outputFormat: actualFormat,
      },
      unknowns: ['producer-build', 'provider-weights'],
    },
  })

  // Persist immutable ResultRef in rustyred-thg-server.
  const resultRes = await fetchImpl(artifactUrl('results'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'X-CSRF-Token': csrfToken,
      'Idempotency-Key': `${idempotencyKey}:result`,
    },
    body: JSON.stringify(canonicalResult),
  })
  if (!resultRes.ok) {
    const detail = await resultRes.text().catch(() => '')
    return problem(
      resultRes.status,
      'artifact_result_persist_failed',
      'Failed to persist generated image ResultRef',
      detail.trim() || `Backend returned HTTP ${resultRes.status}.`,
    )
  }
  const persistedResult = (await resultRes.json()) as ResultRef

  const payload: Omit<ImageGenerationResponse, 'cached'> = {
    resultRef: persistedResult,
    inputDigest,
    providerReceipt: {
      provider: 'openai',
      endpoint: OPENAI_IMAGES_ENDPOINT,
      model: spec.model,
      requestId,
      size: spec.size,
      quality: spec.quality,
      outputFormat: actualFormat,
      bytes: imageBytes.length,
      contentDigest: storedBlob.digest,
      usage: providerJson.usage ?? null,
      revisedPrompt: firstItem.revised_prompt ?? null,
      latencyMs,
      invocationNumber,
      budgetMax,
      capturedAt,
    },
  }
  ledger.byKey.set(cacheKey, {
    inputDigest: expectedInputDigest,
    response: payload,
  })

  return Response.json({
    ...payload,
    cached: false,
  } satisfies ImageGenerationResponse)
}
