// SOURCING: the client's own session bootstrap and passthrough
// (lib/theorem/client, lib/theorem/passthrough) for the harness generation
// routes, which the vendored SDK has no client for. Every call to them is in
// this module, for a generated client to replace.
import { TheoremError } from '@theoremharness/sdk'
import { bootstrap, describeError } from '@/lib/theorem/client'
import type { Theorem } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'

const ROOT = '/api/generations/v1'
const COMPONENT = 'turn-instructions'
export const INSTRUCTIONS_MAX_BYTES = 16 * 1024

export type Identity = {
  harness_id: string
  current_generation_ordinal: number
  current_adopted_composition_digest: string
}

export type AdoptionKind =
  | { kind: 'genesis_enrollment' | 'owner_activation' }
  | { kind: 'restoration'; restored_from_ordinal: number }

export type Generation = {
  ordinal: number
  adopted_composition_digest: string
  adoption_kind: AdoptionKind
  adopted_at_unix_ms: number
}

type Composition = {
  components: Record<string, { implementation?: unknown }>
}

type Detail = {
  identity: Identity
  active_composition: Composition | null
  /** Why the server would refuse a turn on the active generation. */
  unavailable?: string
}

type Lineage = {
  generations: Generation[]
  compositions_by_digest: Record<string, Composition>
}

export type HarnessState =
  | { kind: 'unserved' }
  | { kind: 'person' }
  | { kind: 'absent' }
  | {
      kind: 'enrolled'
      identity: Identity
      /** Null when the server cannot give the active generation's text. */
      active: string | null
      unavailable: boolean
      /** Newest first. */
      history: Array<Generation & { instructions: string | null }>
    }

/** Who a session belongs to, as one comparable string. */
export const ownerOf = (
  session: Partial<Pick<Theorem.Bootstrap, 'tenantId' | 'principalId'>>,
) => JSON.stringify([session.tenantId ?? '', session.principalId ?? ''])

/**
 * The key unsaved text is held under. `ownerOf` names one sign-in and changes
 * when that sign-in is renewed; a harness id stays the same for one person in
 * one tenant and deployment. A session that carries a stable person key would
 * be used here.
 */
export const heldUnder = (identity: Identity) => identity.harness_id

/** Every read is cached for one view of one sign-in, so another never sees it. */
export const HARNESS_QUERIES = 'harness-generations'
export const harnessKey = (view: string) => [HARNESS_QUERIES, view] as const

/**
 * What one screen of this page may show. A sign-in that names no person cannot
 * show that it is still the same one, so each return to the window starts anew.
 */
export function viewOf(owner: string, returns: number) {
  const [, principal] = JSON.parse(owner) as [string, string]
  return principal ? owner : `${owner}#${returns}`
}

/**
 * The server refuses a request that names one person and arrives signed in as
 * another. This holds for a resend the transport makes on its own, too.
 */
function expecting(owner: string): Record<string, string> {
  const [tenant, principal] = JSON.parse(owner) as [string, string]
  return tenant && principal
    ? {
        'X-Theorem-Expected-Tenant': tenant,
        'X-Theorem-Expected-Principal': principal,
      }
    : {}
}

export class AccountChanged extends Error {
  constructor(
    message = 'The signed-in account changed, so nothing was saved.',
  ) {
    super(message)
  }
}

/**
 * Asks again who is signed in and refuses to go on for anyone but `owner`. A
 * newer check may replace this one, so the newest answer is the one compared.
 */
async function sessionOf(owner: string, refusal?: string) {
  await bootstrap(true)
  const session = await bootstrap()
  if (ownerOf(session) !== owner) throw new AccountChanged(refusal)
  return session
}

export const statusOf = (error: unknown) =>
  error instanceof TheoremError ? error.statusCode : undefined

export const codeOf = (error: unknown) =>
  error instanceof TheoremError && error.body && typeof error.body === 'object'
    ? (error.body as { code?: unknown }).code
    : undefined

/** The server may have acted: it failed, or its answer never arrived. */
export const unconfirmed = (error: unknown) => {
  if (error instanceof AccountChanged) return false
  const status = statusOf(error)
  return status === undefined || status < 400 || status >= 500
}

/** The change that was asked, and whether instructions were on. */
export type Refused = { kind: Change['kind']; on: boolean }

/** Room for new instructions runs out before room to restore does. */
function noRoom(refused: Refused | undefined) {
  return [
    refused?.kind === 'restore'
      ? 'This history has no room to restore an earlier generation, so nothing was changed.'
      : 'This history has no room for new instructions, so nothing was changed. You may still be able to restore an earlier generation.',
    ...(refused?.on ? ['You can still turn your instructions off.'] : []),
  ].join(' ')
}

/**
 * What to tell a person about a failure. The server's own words are shown only
 * for a refusal (4xx); anything else gets fixed wording, with the reference
 * number when the server sent one.
 */
export function explain(error: unknown, refused?: Refused): string {
  if (error instanceof AccountChanged) return error.message
  switch (codeOf(error)) {
    case 'harness_person_required':
      return 'Harness generations need a sign-in that identifies you as a person.'
    case 'product_identity_changed':
      return 'The signed-in account changed, so the request was refused.'
    case 'harness_generation_not_found':
      return 'Theorem no longer has that record. Reload this page.'
    case 'harness_generation_history_full':
      return noRoom(refused)
  }
  const status = statusOf(error)
  if (status === 401) return 'Sign in to continue.'
  if (status !== undefined && status >= 400 && status < 500)
    return describeError(error)
  if (status !== undefined && status >= 500) {
    const body = (error as TheoremError).body as
      { correlationId?: unknown } | undefined
    const reference = body?.correlationId
    const said = 'Theorem could not complete this just now.'
    return typeof reference === 'string' && reference
      ? `${said} Reference: ${reference}`
      : said
  }
  return 'Theorem could not be reached. Check your connection.'
}

/** The instructions a composition holds, or null when it is something else. */
function instructionsOf(composition: Composition | null | undefined) {
  if (!composition?.components) return null
  const names = Object.keys(composition.components)
  if (!names.length) return ''
  const held = composition.components[COMPONENT]?.implementation as
    { instructions?: unknown } | undefined
  return names.length === 1 && typeof held?.instructions === 'string'
    ? held.instructions
    : null
}

/** A server without these routes answers 404 or 405, or not with this JSON. */
class Unserved extends Error {}

/**
 * The person's harness, or why there is none to show. Who is signed in is asked
 * again after reading and before the answer is kept: a read made after another
 * tab signed someone else in is answered with their cookie.
 */
export async function readHarness(owner: string): Promise<HarnessState> {
  const state = await answered(owner)
  await sessionOf(owner, 'The signed-in account changed.')
  return state
}

/**
 * A server without these routes and a sign-in that is not a person's are
 * answers, not failures.
 */
async function answered(owner: string): Promise<HarnessState> {
  const headers = expecting(owner)
  const read = <T>(path: string) =>
    theoremJson<T>(ROOT + path, { headers }).catch(async (error: unknown) => {
      // Publishes the new owner, which clears what was read for this one.
      if (codeOf(error) === 'product_identity_changed') await bootstrap(true)
      throw error
    })
  let id: string
  try {
    const list = await read<{ harnesses?: Identity[] } | undefined>(
      '/harnesses',
    )
    if (!Array.isArray(list?.harnesses)) throw new Unserved()
    if (!list.harnesses.length) return { kind: 'absent' }
    id = encodeURIComponent(list.harnesses[0]!.harness_id)
  } catch (error) {
    if (codeOf(error) === 'harness_person_required') return { kind: 'person' }
    const status = statusOf(error)
    if (
      error instanceof Unserved ||
      error instanceof SyntaxError ||
      status === 405 ||
      (status === 404 && codeOf(error) !== 'harness_generation_not_found')
    )
      return { kind: 'unserved' }
    throw error
  }
  const [detail, lineage] = await Promise.all([
    read<Detail>(`/harnesses/${id}`),
    read<Lineage>(`/harnesses/${id}/lineage`),
  ])
  const unavailable = !!detail.unavailable || !detail.active_composition
  return {
    kind: 'enrolled',
    identity: detail.identity,
    active: instructionsOf(detail.active_composition),
    unavailable,
    history: lineage.generations
      .map((generation) => ({
        ...generation,
        instructions: instructionsOf(
          lineage.compositions_by_digest[generation.adopted_composition_digest],
        ),
      }))
      .reverse(),
  }
}

/** The active generation a change was decided against. */
export type Incumbent = { ordinal: number; digest: string }

export type Change =
  | { kind: 'enroll' }
  /** Saves a generation with no instructions. Never refused for space. */
  | { kind: 'off'; base: Incumbent }
  | { kind: 'save'; base: Incumbent; instructions: string }
  | { kind: 'restore'; base: Incumbent; from: number; digest: string }

function request(change: Change, id: string) {
  if (change.kind === 'enroll') return { path: '/enroll', body: undefined }
  const incumbent = {
    expected_incumbent_ordinal: change.base.ordinal,
    expected_incumbent_digest: change.base.digest,
  }
  const harness = `/harnesses/${encodeURIComponent(id)}`
  return change.kind === 'restore'
    ? {
        path: `${harness}/restore`,
        body: {
          ...incumbent,
          restored_from_ordinal: change.from,
          target_composition_digest: change.digest,
        },
      }
    : {
        path: `${harness}/activate`,
        body: {
          ...incumbent,
          instructions: change.kind === 'off' ? '' : change.instructions,
        },
      }
}

/**
 * Sends one change for the person the screen was built for, and answers with
 * the ordinal of the generation the server recorded. `keys` remembers each
 * request's idempotency key, so asking for the same change again after a lost
 * reply is answered from the first time and is not applied twice. Who is signed
 * in is asked again before every attempt. `sent` is told when a request leaves,
 * and told again when it was refused without being acted on.
 */
export async function sendChange(
  owner: string,
  change: Change,
  harnessId: string,
  keys: Map<string, string>,
  sent: (left: boolean) => void,
): Promise<number> {
  const { path, body } = request(change, harnessId)
  const signature = JSON.stringify([path, body])
  const key = keys.get(signature) ?? crypto.randomUUID()
  keys.set(signature, key)
  const attempt = async () => {
    const session = await sessionOf(owner)
    sent(true)
    return theoremJson<{ generation?: { ordinal?: unknown } } | undefined>(
      ROOT + path,
      {
        method: 'POST',
        body: body && { authorization_id: key, ...body },
        headers: {
          ...expecting(owner),
          'X-CSRF-Token': session.csrfToken,
          'Idempotency-Key': key,
        },
      },
    )
  }
  const result = await attempt().catch((error: unknown) => {
    // The token lives in server memory, so a refused one is asked for again.
    const code = codeOf(error)
    if (code !== 'csrf_token_refused' && code !== 'csrf_token_required')
      throw error
    sent(false)
    return attempt()
  })
  const ordinal = result?.generation?.ordinal
  // Nothing is reported as done that the server did not say it recorded.
  if (typeof ordinal !== 'number') throw new SyntaxError('Unreadable reply')
  return ordinal
}
