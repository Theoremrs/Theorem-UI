// SOURCING: zod (a manifest and a public projection are parsed before use),
// lib/theorem/client (mutate: CSRF from the session bootstrap and a caller-held
// Idempotency-Key, re-bootstrapping once on 403; the SDK passthrough fetch the
// signed-in proxy answers), @theoremharness/sdk's TheoremError so callers
// handle these failures like the generated clients'. Wire shapes: CONTRACTS.md
// C2, `theorem.immersive-publication/1`, under the existing /api/publish/v1.
import { TheoremError } from '@theoremharness/sdk'
import { z } from 'zod'
import {
  issueLines,
  isRecord,
  jsonBytes,
  textBytes,
} from '@/lib/immersive/bounds'
import {
  isPublicationRevision,
  isPublicationSlug,
} from '@/lib/immersive/publication-ids'
import {
  IMMERSIVE_SURFACES_SCHEMA,
  SURFACE_KINDS,
} from '@/lib/immersive/surfaces'
import type { SurfaceGrants, SurfaceKind } from '@/lib/immersive/surfaces'
import { describeError, mutate, theorem } from './client'

export {
  isPublicationRevision,
  isPublicationSlug,
  publicationPath,
} from '@/lib/immersive/publication-ids'

export const IMMERSIVE_PUBLICATION_SCHEMA = 'theorem.immersive-publication/1'
export const ARTIFACT_RUNTIME_VERSION = 'theorem.artifact-runtime/1'
/** The operations a publication may be granted. Anything else is `publish_grant_unsupported`. */
export const PUBLICATION_OPERATIONS = ['xanadu.expand'] as const
export type PublicationOperation = (typeof PUBLICATION_OPERATIONS)[number]

export const MAX_PUBLICATION_TITLE = 200
export const MAX_PUBLICATION_DESCRIPTION = 1000
export const MAX_INITIAL_SCENE_BYTES = 8 * 1024
export const MAX_FALLBACK_BYTES = 16 * 1024
/** The most source a revision snapshots; the server refuses more (`publish_artifact_too_large`). */
export const MAX_PUBLICATION_SOURCE_BYTES = 1024 * 1024

const BASE = '/api/publish/v1'

/** C2's named failures, exactly. */
export const PUBLISH_FAILURE_CODES = [
  'publish_manifest_unsupported',
  'publish_manifest_invalid',
  'publish_grant_unsupported',
  'publish_dependency_missing',
  'publish_dependency_mismatch',
  'publish_artifact_too_large',
  'publish_slug_taken',
  'publish_activation_conflict',
  'publish_rollback_unavailable',
  'publish_revision_not_found',
] as const
export type PublishFailureCode = (typeof PUBLISH_FAILURE_CODES)[number]

export const isPublishFailureCode = (
  code: unknown,
): code is PublishFailureCode =>
  typeof code === 'string' &&
  (PUBLISH_FAILURE_CODES as ReadonlyArray<string>).includes(code)

const PUBLISH_FAILURES: Record<PublishFailureCode, string> = {
  publish_manifest_unsupported:
    'This publication names a manifest or runtime version Theorem does not support.',
  publish_manifest_invalid: 'The publication manifest is not valid.',
  publish_grant_unsupported:
    'The publication asks for a surface or operation Theorem cannot grant.',
  publish_dependency_missing:
    'The App revision this publication pins could not be found.',
  publish_dependency_mismatch:
    'The App revision this publication pins does not match its content digest.',
  publish_artifact_too_large:
    'The App source is larger than a publication may carry (1 MiB).',
  publish_slug_taken: 'Another publication already uses this address.',
  publish_activation_conflict:
    'The active version changed since it was read. Read it again before activating.',
  publish_rollback_unavailable:
    'There is no earlier version of this publication to roll back to.',
  publish_revision_not_found: 'That version of the publication does not exist.',
}

/** The human-readable reason for a named publish failure. */
export function describePublishFailure(code: PublishFailureCode): string {
  return PUBLISH_FAILURES[code]
}

// ---------------------------------------------------------------------------
// The manifest (author input)
// ---------------------------------------------------------------------------

const codePoints = (text: string) => [...text].length

const DIGEST = /^sha256:[0-9a-f]{64}$/
const POSITION = /^(0|[1-9][0-9]{0,19})$/

const runtimeSchema = z.strictObject({
  artifactRuntime: z.literal(ARTIFACT_RUNTIME_VERSION),
  surfaces: z.literal(IMMERSIVE_SURFACES_SCHEMA),
})

const grantsSchema = z.strictObject({
  surfaces: z
    .array(z.enum(SURFACE_KINDS))
    .max(SURFACE_KINDS.length)
    .refine((kinds) => new Set(kinds).size === kinds.length, {
      message: 'a surface kind is granted twice',
    }),
  operations: z
    .array(z.enum(PUBLICATION_OPERATIONS))
    .max(PUBLICATION_OPERATIONS.length)
    .refine((operations) => new Set(operations).size === operations.length, {
      message: 'an operation is granted twice',
    })
    .optional(),
})

const initialSceneSchema = z
  .json()
  .refine(
    (scene) => (jsonBytes(scene) ?? Infinity) <= MAX_INITIAL_SCENE_BYTES,
    {
      message: `initialScene is at most ${MAX_INITIAL_SCENE_BYTES} bytes of JSON`,
    },
  )

const fallbackSchema = z.strictObject({
  text: z.string().refine((text) => textBytes(text) <= MAX_FALLBACK_BYTES, {
    message: `fallback.text is at most ${MAX_FALLBACK_BYTES} bytes`,
  }),
})

const titleSchema = z
  .string()
  .trim()
  .min(1)
  .refine((title) => codePoints(title) <= MAX_PUBLICATION_TITLE, {
    message: `title is at most ${MAX_PUBLICATION_TITLE} characters`,
  })

const descriptionSchema = z
  .string()
  .refine(
    (description) => codePoints(description) <= MAX_PUBLICATION_DESCRIPTION,
    {
      message: `description is at most ${MAX_PUBLICATION_DESCRIPTION} characters`,
    },
  )

/** The manifest an author sends to stage a revision (C2). Unknown keys are invalid. */
export const ImmersiveManifestSchema = z.strictObject({
  schema: z.literal(IMMERSIVE_PUBLICATION_SCHEMA),
  title: titleSchema,
  description: descriptionSchema,
  artifact: z.strictObject({
    documentId: z.string().min(1).max(256),
    position: z.string().regex(POSITION, 'position is a decimal string'),
    contentDigest: z.string().regex(DIGEST, 'contentDigest is sha256:<64 hex>'),
  }),
  runtime: runtimeSchema,
  grants: grantsSchema,
  initialScene: initialSceneSchema,
  fallback: fallbackSchema,
  entry: z.strictObject({ guided: z.boolean() }),
})
export type ImmersiveManifest = z.infer<typeof ImmersiveManifestSchema>

/** What an author's manifest is, before anything is sent. */
export type ManifestVerdict =
  | { ok: true; manifest: ImmersiveManifest }
  | {
      ok: false
      code:
        | 'publish_manifest_unsupported'
        | 'publish_manifest_invalid'
        | 'publish_grant_unsupported'
      issues: Array<string>
    }

/**
 * Checks a manifest as the server will, so an author hears the same named
 * failure before staging. The order is the contract's: an unknown schema or
 * runtime version is `unsupported`, an unknown surface kind or operation is a
 * `grant` failure, and every other shape problem is `invalid`.
 */
export function validateManifest(input: unknown): ManifestVerdict {
  if (!isRecord(input))
    return {
      ok: false,
      code: 'publish_manifest_invalid',
      issues: ['the manifest is not a JSON object'],
    }
  if (input.schema !== IMMERSIVE_PUBLICATION_SCHEMA)
    return {
      ok: false,
      code: 'publish_manifest_unsupported',
      issues: [
        `schema ${JSON.stringify(input.schema)} is not ${IMMERSIVE_PUBLICATION_SCHEMA}`,
      ],
    }
  const runtime = input.runtime
  if (isRecord(runtime)) {
    const unsupported: Array<string> = []
    if (
      'artifactRuntime' in runtime &&
      runtime.artifactRuntime !== ARTIFACT_RUNTIME_VERSION
    )
      unsupported.push(
        `runtime.artifactRuntime ${JSON.stringify(runtime.artifactRuntime)} is not ${ARTIFACT_RUNTIME_VERSION}`,
      )
    if ('surfaces' in runtime && runtime.surfaces !== IMMERSIVE_SURFACES_SCHEMA)
      unsupported.push(
        `runtime.surfaces ${JSON.stringify(runtime.surfaces)} is not ${IMMERSIVE_SURFACES_SCHEMA}`,
      )
    if (unsupported.length)
      return {
        ok: false,
        code: 'publish_manifest_unsupported',
        issues: unsupported,
      }
  }
  const grants = input.grants
  if (isRecord(grants)) {
    const unknown: Array<string> = []
    if (Array.isArray(grants.surfaces))
      for (const kind of grants.surfaces)
        if (!(SURFACE_KINDS as ReadonlyArray<unknown>).includes(kind))
          unknown.push(
            `grants.surfaces: ${JSON.stringify(kind)} is not a surface kind`,
          )
    if (Array.isArray(grants.operations))
      for (const operation of grants.operations)
        if (
          !(PUBLICATION_OPERATIONS as ReadonlyArray<unknown>).includes(
            operation,
          )
        )
          unknown.push(
            `grants.operations: ${JSON.stringify(operation)} is not an operation a publication may be granted`,
          )
    if (unknown.length)
      return { ok: false, code: 'publish_grant_unsupported', issues: unknown }
  }
  const parsed = ImmersiveManifestSchema.safeParse(input)
  if (!parsed.success)
    return {
      ok: false,
      code: 'publish_manifest_invalid',
      issues: issueLines(parsed.error.issues),
    }
  return { ok: true, manifest: parsed.data }
}

// ---------------------------------------------------------------------------
// The public projection
// ---------------------------------------------------------------------------

/**
 * The public projection of one revision (C2). Parsed, not trusted: unknown keys
 * are stripped, so nothing the server should not have sent (a document id, a
 * tenant, a position) is carried on into a page or an exported package.
 * Runtime versions and grants are read as text here and checked by the page,
 * so a newer server's projection shows its fallback instead of failing to load.
 */
export const PublicProjectionSchema = z.object({
  schema: z.string().min(1).max(200),
  slug: z.string().refine(isPublicationSlug, 'slug is not a publication slug'),
  revision: z
    .string()
    .refine(isPublicationRevision, 'revision is not a revision'),
  title: z.string().max(4 * MAX_PUBLICATION_TITLE),
  description: z.string().max(4 * MAX_PUBLICATION_DESCRIPTION),
  runtime: z.object({
    artifactRuntime: z.string().max(200),
    surfaces: z.string().max(200),
  }),
  grants: z.object({
    surfaces: z.array(z.string().max(64)).max(64),
    operations: z.array(z.string().max(128)).max(64).optional(),
  }),
  initialScene: z.json().optional(),
  fallback: z.object({ text: z.string() }),
  entry: z.object({ guided: z.boolean() }),
  artifact: z.object({
    contentDigest: z.string().max(200),
    /** `sha256:` of `source` itself; the stage runs only bytes that match it. */
    sourceDigest: z.string().regex(DIGEST, 'sourceDigest is sha256:<64 hex>'),
    source: z.string(),
  }),
})
export type PublicProjection = z.infer<typeof PublicProjectionSchema>

/** Whether this page can run a projection, and what it lacks when it cannot. */
export function runtimeSupport(projection: PublicProjection): {
  supported: boolean
  missing: Array<string>
} {
  const missing: Array<string> = []
  if (projection.schema !== IMMERSIVE_PUBLICATION_SCHEMA)
    missing.push(projection.schema)
  if (projection.runtime.artifactRuntime !== ARTIFACT_RUNTIME_VERSION)
    missing.push(projection.runtime.artifactRuntime)
  if (projection.runtime.surfaces !== IMMERSIVE_SURFACES_SCHEMA)
    missing.push(projection.runtime.surfaces)
  if (!projection.artifact.source.trim()) missing.push('an artifact source')
  return { supported: missing.length === 0, missing }
}

/**
 * The grants a surface broker may hold for a projection: only kinds and
 * operations this host knows. An unknown one is not granted, never guessed at.
 */
export function brokerGrants(projection: PublicProjection): SurfaceGrants {
  return {
    surfaces: projection.grants.surfaces.filter((kind): kind is SurfaceKind =>
      (SURFACE_KINDS as ReadonlyArray<string>).includes(kind),
    ),
    operations: (projection.grants.operations ?? []).filter(
      (operation): operation is PublicationOperation =>
        (PUBLICATION_OPERATIONS as ReadonlyArray<string>).includes(operation),
    ),
  }
}

/** Where the public projection is read: the active revision, or one pinned revision. */
export function publicProjectionPath(slug: string, revision?: string): string {
  const base = `${BASE}/public/immersive/${encodeURIComponent(slug)}`
  return revision === undefined
    ? base
    : `${base}/revisions/${encodeURIComponent(revision)}`
}

/** A public read, as a page shows it. */
export type PublicRead =
  | { state: 'ready'; projection: PublicProjection }
  /** No publication at this address, or no such revision of it. */
  | { state: 'missing' }
  | { state: 'failed'; reason: string }

/** What a public read's answer means; one rule for the server render and the browser. */
export function publicReadOf(status: number, body: unknown): PublicRead {
  if (status === 404) return { state: 'missing' }
  if (status < 200 || status >= 300) {
    const code =
      isRecord(body) && typeof body.code === 'string' ? body.code : undefined
    return {
      state: 'failed',
      reason:
        code === 'publish_revision_not_found'
          ? describePublishFailure(code)
          : `Theorem answered ${status}${code ? ` (${code})` : ''}.`,
    }
  }
  const parsed = PublicProjectionSchema.safeParse(body)
  if (!parsed.success)
    return {
      state: 'failed',
      reason: `Theorem's answer is not a publication: ${issueLines(parsed.error.issues).join('; ')}`,
    }
  return { state: 'ready', projection: parsed.data }
}

/**
 * The active revision read in the browser, signed out: no cookie is sent (the
 * same-origin proxy would drop one anyway), nothing of the signed-in app runs.
 */
export async function readPublicProjection(
  slug: string,
  revision?: string,
  fetcher: (url: string, init: RequestInit) => Promise<Response> = (
    url,
    init,
  ) => window.fetch(url, init),
): Promise<PublicRead> {
  if (!isPublicationSlug(slug)) return { state: 'missing' }
  if (revision !== undefined && !isPublicationRevision(revision))
    return { state: 'missing' }
  try {
    const response = await fetcher(
      new URL(
        publicProjectionPath(slug, revision),
        window.location.origin,
      ).toString(),
      { headers: { Accept: 'application/json' }, credentials: 'omit' },
    )
    return publicReadOf(response.status, await readBody(response))
  } catch (error) {
    return {
      state: 'failed',
      reason: `Theorem could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

/**
 * What a visitor bound to `loaded` is offered when the active revision is read
 * again: the newer revision to open by an explicit action, or nothing. The page
 * never swaps it in on its own.
 */
export function revisionOffer(
  loaded: string,
  active: PublicRead,
): string | null {
  return active.state === 'ready' && active.projection.revision !== loaded
    ? active.projection.revision
    : null
}

// ---------------------------------------------------------------------------
// Owner routes (signed in: tenant write, CSRF and idempotency)
// ---------------------------------------------------------------------------

/** The slug's active pointer; `previous` is what a rollback returns to. */
export type ActivePointer = { active: string | null; previous: string | null }

export type StagedRevision = {
  revision: string
  /** Same content was staged before, so this is that revision again. */
  reused: boolean
}

export type OwnerView = {
  slug: string
  pointer: ActivePointer
  /** Staged revisions, as the owner view lists them. */
  revisions: Array<{ revision: string } & Record<string, unknown>>
}

/** A C2 refusal (or another problem Theorem answered with) from an owner route. */
export class ImmersivePublicationError extends TheoremError {
  constructor(
    readonly code: PublishFailureCode | (string & {}) | undefined,
    statusCode: number,
    body: unknown,
    /** For `publish_activation_conflict`: the active revision Theorem observed. */
    readonly observed?: string | null,
  ) {
    const reason = isPublishFailureCode(code)
      ? describePublishFailure(code)
      : code === undefined && (statusCode === 404 || statusCode === 405)
        ? 'This Theorem does not offer immersive publication yet.'
        : describeError(new TheoremError({ statusCode, body }))
    super({ message: reason, statusCode, body })
    this.reason = reason
  }
  /** Why, for a person: the error's message also carries the status and body. */
  readonly reason: string
}

const text = (value: unknown) =>
  typeof value === 'string' && value ? value : undefined

const textOrNull = (value: unknown): string | null | undefined =>
  value === null ? null : text(value)

async function readBody(response: Response): Promise<unknown> {
  const raw = await response.text().catch(() => '')
  try {
    return raw ? (JSON.parse(raw) as unknown) : undefined
  } catch {
    // An intermediary can answer without a Theorem problem.
    return undefined
  }
}

/**
 * The observed active revision a conflict names. C2 says the 409 carries "the
 * observed value" without naming the field, so the plain spellings are read.
 */
function observedOf(body: unknown): string | null | undefined {
  if (!isRecord(body)) return undefined
  for (const key of ['observed', 'observedActive', 'active'] as const) {
    const value = textOrNull(body[key])
    if (value !== undefined) return value
  }
  return isRecord(body.pointer) ? textOrNull(body.pointer.active) : undefined
}

/** The failure an owner route's refusal means. */
export function publishFailureOf(
  status: number,
  body: unknown,
): ImmersivePublicationError {
  const code = isRecord(body) ? text(body.code) : undefined
  return new ImmersivePublicationError(
    code,
    status,
    body,
    code === 'publish_activation_conflict' ? observedOf(body) : undefined,
  )
}

/** A pointer as an owner route answers it: at the top level or under `pointer`. */
function pointerOf(body: unknown): ActivePointer {
  const held = isRecord(body) && isRecord(body.pointer) ? body.pointer : body
  if (!isRecord(held)) return { active: null, previous: null }
  return {
    active: textOrNull(held.active) ?? null,
    previous: textOrNull(held.previous) ?? null,
  }
}

const ownerPath = (slug: string, action?: string) => {
  if (!isPublicationSlug(slug))
    throw new ImmersivePublicationError('publish_manifest_invalid', 422, {
      code: 'publish_manifest_invalid',
      detail: `"${slug}" is not a publication slug`,
    })
  return `${BASE}/immersive/${encodeURIComponent(slug)}${action ? `/${action}` : ''}`
}

async function ownerFetch(
  path: string,
  init: { method: string; body?: unknown; headers?: Record<string, string> },
): Promise<{ status: number; body: unknown }> {
  const response = await theorem().fetch(
    new URL(path, window.location.origin).toString(),
    {
      method: init.method,
      headers: {
        Accept: 'application/json',
        ...(init.body === undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    },
  )
  return { status: response.status, body: await readBody(response) }
}

/** One owner write: CSRF and the caller's key, refreshed once on a stale token. */
async function ownerWrite(
  path: string,
  body: unknown,
  idempotencyKey?: string,
): Promise<unknown> {
  return mutate(
    async (headers) => {
      const answer = await ownerFetch(path, {
        method: 'POST',
        body,
        headers: { ...headers },
      })
      if (answer.status >= 200 && answer.status < 300) return answer.body
      // A 403 (a stale CSRF token) is thrown as a TheoremError 403, which
      // mutate refreshes and retries once under the same key.
      throw publishFailureOf(answer.status, answer.body)
    },
    idempotencyKey ? { idempotencyKey } : {},
  )
}

/**
 * Stages a revision of `slug` from `manifest`: the server reads the pinned App
 * revision, checks its digest and snapshots its source. The same content is
 * the same revision. Nothing about what is active changes.
 */
export async function stageImmersiveRevision(
  slug: string,
  manifest: ImmersiveManifest,
  options: { idempotencyKey?: string } = {},
): Promise<StagedRevision> {
  const verdict = validateManifest(manifest)
  if (!verdict.ok)
    throw new ImmersivePublicationError(verdict.code, 422, {
      code: verdict.code,
      detail: verdict.issues.join('; '),
    })
  const body = await ownerWrite(
    ownerPath(slug, 'revisions'),
    verdict.manifest,
    options.idempotencyKey,
  )
  const record = isRecord(body) && isRecord(body.record) ? body.record : body
  const revision = isRecord(record) ? text(record.revision) : undefined
  if (!revision)
    throw new Error(
      'Theorem staged the revision but its answer did not name the revision.',
    )
  const receipt = isRecord(body) && isRecord(body.receipt) ? body.receipt : body
  return {
    revision,
    reused: isRecord(receipt) && receipt.reused === true,
  }
}

/**
 * Moves the slug's active pointer from `expectedActive` (null: nothing active
 * yet) to `revision`. A pointer that moved meanwhile is refused with
 * `publish_activation_conflict`, naming what Theorem observed.
 */
export async function activateImmersiveRevision(
  slug: string,
  change: { revision: string; expectedActive: string | null },
  options: { idempotencyKey?: string } = {},
): Promise<ActivePointer> {
  return pointerOf(
    await ownerWrite(
      ownerPath(slug, 'activate'),
      { revision: change.revision, expectedActive: change.expectedActive },
      options.idempotencyKey,
    ),
  )
}

/** Moves the pointer back to its `previous`; refused when there is none. */
export async function rollbackImmersiveRevision(
  slug: string,
  change: { expectedActive: string | null },
  options: { idempotencyKey?: string } = {},
): Promise<ActivePointer> {
  return pointerOf(
    await ownerWrite(
      ownerPath(slug, 'rollback'),
      { expectedActive: change.expectedActive },
      options.idempotencyKey,
    ),
  )
}

/** The owner's view of a slug: its pointer and the revisions staged under it. */
export async function readImmersiveOwnerView(slug: string): Promise<OwnerView> {
  const answer = await ownerFetch(ownerPath(slug), { method: 'GET' })
  if (answer.status < 200 || answer.status >= 300)
    throw publishFailureOf(answer.status, answer.body)
  const body = isRecord(answer.body) ? answer.body : {}
  const revisions = Array.isArray(body.revisions) ? body.revisions : []
  return {
    slug: text(body.slug) ?? slug,
    pointer: pointerOf(body),
    revisions: revisions.flatMap((entry: unknown) => {
      if (typeof entry === 'string') return [{ revision: entry }]
      if (isRecord(entry) && text(entry.revision))
        return [{ ...entry, revision: entry.revision as string }]
      return []
    }),
  }
}
