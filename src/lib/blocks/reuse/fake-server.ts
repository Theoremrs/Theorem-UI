// SOURCING: none — a test fixture. `/api/apps/v1/reuse/*` in memory at the
// fetch boundary, keeping the refusals of the engine's wire contract: missing
// blobs, stale bases, forks onto existing ids, ownership, stale epochs,
// revisions and state, and invocation-key replay.
import { digestBytes, digestOf } from '@/lib/blocks/artifact-runtime/digest'
import { createBlockReuseClient, setBlockReuseClientOverride } from './client'
import type { BlockInstance, BlockPlacement, BlockRevision } from './types'

type Body = Record<string, any>

export class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
    message = code.replace(/_/g, ' '),
  ) {
    super(message)
  }
}

export function fakeReuseServer(principal = 'alice') {
  const blobs = new Map<string, string>()
  const definitions = new Map<
    string,
    { owner: string; revisions: BlockRevision[] }
  >()
  const instances = new Map<string, BlockInstance>()
  const placements = new Map<string, BlockPlacement>()
  const receipts = new Map<string, { inputsDigest: string; receipt: Body }>()
  const requests: string[] = []
  const state = {
    principal,
    /** Runs before an invocation is checked: what happened meanwhile. */
    beforeRecord: undefined as undefined | (() => void),
  }

  const head = (definitionId: string) =>
    definitions.get(definitionId)?.revisions.at(-1)
  const withEffective = (instance: BlockInstance) => ({
    instance,
    effectiveRevisionId:
      instance.revisionPin.followPolicy === 'compatible'
        ? head(instance.definitionId)!.revisionId
        : instance.revisionPin.revisionId,
  })
  const own = (instanceId: string) => {
    const instance = instances.get(instanceId)
    if (instance?.owner !== state.principal)
      throw new Refusal('reuse_instance_not_found', 404)
    return instance
  }

  async function commit(revision: Body, expectedBaseRevision?: string) {
    for (const digest of revision.artifactDigests ?? [])
      if (!blobs.has(digest)) throw new Refusal('artifact_blob_missing')
    const source = revision.implementation?.sourceDigest
    if (source && !blobs.has(source)) throw new Refusal('artifact_blob_missing')
    const existing = definitions.get(revision.definitionId)
    if (existing && existing.owner !== state.principal)
      throw new Refusal('permission_denied', 403)
    if (
      existing &&
      head(revision.definitionId)!.revisionId !== expectedBaseRevision
    )
      throw new Refusal(
        'stale_basis_conflict',
        409,
        'Someone changed this block since it was read.',
      )
    const version = (existing?.revisions.length ?? 0) + 1
    const committed = {
      slotsSchema: [],
      settingsSchema: [],
      operations: [],
      ports: [],
      members: [],
      interiorWires: [],
      artifactDigests: [],
      defaults: {},
      ...revision,
      version,
      revisionId: `rev-${version}-${(await digestOf(revision)).slice(7, 19)}`,
      lineageRootId: revision.lineageRootId || revision.definitionId,
    } as unknown as BlockRevision
    definitions.set(revision.definitionId, {
      owner: state.principal,
      revisions: [...(existing?.revisions ?? []), committed],
    })
    return { revision: committed }
  }

  async function revisions(params: URLSearchParams, body?: Body) {
    if (!body) {
      const id = params.get('definitionId')
      if (!id)
        return {
          definitions: [...definitions]
            .filter(([, held]) => held.owner === state.principal)
            .map(([definitionId, held]) => {
              const latest = held.revisions.at(-1)!
              return {
                definitionId,
                revisionId: latest.revisionId,
                version: latest.version,
                kind: latest.kind,
                executable: latest.executable,
                operations: latest.operations.map((op) => op.name),
              }
            }),
        }
      const held = definitions.get(id)
      if (!held) throw new Refusal('reuse_revision_not_found', 404)
      const wanted = params.get('revisionId')
      if (!wanted) return { head: head(id), revisions: held.revisions }
      const revision = held.revisions.find((r) => r.revisionId === wanted)
      if (!revision) throw new Refusal('reuse_revision_not_found', 404)
      return { revision }
    }
    if (body.action === 'stage_blob') {
      const bytes = new TextEncoder().encode(body.text)
      const digest = await digestBytes(bytes)
      blobs.set(digest, body.text)
      return { digest, bytes: bytes.length }
    }
    if (body.action === 'commit')
      return commit(body.revision, body.expectedBaseRevision)
    if (body.action === 'fork') {
      if (definitions.has(body.newDefinitionId))
        throw new Refusal(
          'reuse_definition_conflict',
          409,
          'A block with that name already exists.',
        )
      const source = head(body.sourceDefinitionId)!
      return commit({
        ...source,
        definitionId: body.newDefinitionId,
        lineageRootId: source.lineageRootId,
      })
    }
    throw new Refusal('unknown_action')
  }

  function instanceRoute(params: URLSearchParams, body?: Body) {
    if (!body) {
      const id = params.get('instanceId')
      if (id) return withEffective(own(id))
      return {
        instances: [...instances.values()]
          .filter((instance) => instance.owner === state.principal)
          .map((instance) => withEffective(instance).instance),
      }
    }
    if (body.action === 'create') {
      if (instances.has(body.instanceId))
        throw new Refusal('reuse_instance_conflict', 409)
      const latest = head(body.definitionId)
      if (!latest) throw new Refusal('reuse_revision_not_found', 404)
      const instance: BlockInstance = {
        instanceId: body.instanceId,
        definitionId: body.definitionId,
        revisionPin: {
          definitionId: body.definitionId,
          revisionId: body.revisionId ?? latest.revisionId,
          followPolicy: body.followPolicy,
        },
        settingsOverrides: body.settingsOverrides,
        filledSlots: body.filledSlots,
        stateSnapshot: body.initialState,
        activationEpoch: 1,
        owner: state.principal,
        effectiveRevisionId: undefined as unknown as string,
      }
      instances.set(instance.instanceId, instance)
      return withEffective(instance)
    }
    if (body.action === 'update') {
      const held = own(body.instanceId)
      const next: BlockInstance = {
        ...held,
        settingsOverrides: body.settingsOverrides ?? held.settingsOverrides,
        filledSlots: body.filledSlots ?? held.filledSlots,
        activationEpoch: held.activationEpoch + (body.advanceEpoch ? 1 : 0),
      }
      instances.set(next.instanceId, next)
      return withEffective(next)
    }
    throw new Refusal('unknown_action')
  }

  function placementRoute(params: URLSearchParams, body?: Body) {
    if (!body)
      return {
        placements: [...placements.values()].filter(
          (p) => p.instanceId === params.get('instanceId'),
        ),
      }
    if (body.action === 'create') {
      own(body.instanceId)
      const held = placements.get(body.placementId)
      if (held && held.instanceId !== body.instanceId)
        throw new Refusal('reuse_placement_conflict', 409)
      const { action: _action, ...rest } = body
      const placement = { ...rest, hidden: false } as BlockPlacement
      placements.set(body.placementId, placement)
      return { placement }
    }
    if (!placements.has(body.placementId))
      throw new Refusal('reuse_placement_not_found', 404)
    if (body.action === 'remove') {
      placements.delete(body.placementId)
      return { removed: { placementId: body.placementId } }
    }
    throw new Refusal('unknown_action')
  }

  async function invoke(body: Body) {
    state.beforeRecord?.()
    const held = own(body.instanceId)
    const seen = receipts.get(body.invocationKey)
    if (seen) {
      if (seen.inputsDigest !== body.inputsDigest)
        throw new Refusal('invocation_key_reused', 409)
      return {
        receipt: { ...seen.receipt, replayed: true },
        ...withEffective(held),
      }
    }
    const effective = withEffective(held).effectiveRevisionId
    if (body.expectedEpoch !== held.activationEpoch)
      throw new Refusal(
        'cancelled_or_stale_epoch',
        409,
        'This block was restarted while it ran, so the result was not kept.',
      )
    if (body.revisionId !== effective)
      throw new Refusal('stale_basis_conflict', 409, 'The block changed.')
    if (body.baseStateDigest !== (await digestOf(held.stateSnapshot)))
      throw new Refusal(
        'stale_basis_conflict',
        409,
        'This block moved on while it ran. Run it again.',
      )
    const revision = definitions
      .get(held.definitionId)!
      .revisions.find((r) => r.revisionId === effective)!
    if (!revision.operations.some((op) => op.name === body.operation))
      throw new Refusal('unknown_operation')
    const next = { ...held, stateSnapshot: body.stateSnapshot }
    instances.set(next.instanceId, next)
    const receipt = {
      invocationKey: body.invocationKey,
      operation: body.operation,
      outputs: body.outputs,
      executedBy: 'host',
    }
    receipts.set(body.invocationKey, {
      inputsDigest: body.inputsDigest,
      receipt,
    })
    return { receipt, ...withEffective(next) }
  }

  /** The engine's own run: passthrough and counter steps, as its pipelines do them. */
  function execute(body: Body) {
    const held = own(
      body.target.instanceId ??
        placements.get(body.target.placementId)?.instanceId,
    )
    const seen = receipts.get(body.invocationKey)
    if (seen) return { ...seen.receipt, replayed: true }
    const { effectiveRevisionId } = withEffective(held)
    if (body.expectedRevisionId !== effectiveRevisionId)
      throw new Refusal('stale_basis_conflict', 409, 'The block changed.')
    if (body.expectedEpoch !== held.activationEpoch)
      throw new Refusal('cancelled_or_stale_epoch', 409)
    const { implementation } = definitions
      .get(held.definitionId)!
      .revisions.find((r) => r.revisionId === effectiveRevisionId)! as Body
    if (implementation.kind !== 'pipeline')
      throw new Refusal('reuse_runtime_unavailable', 503)
    const outputs: Body = {}
    const stateSnapshot: Body = { ...held.stateSnapshot }
    for (const op of implementation.ops) {
      if (op.op === 'passthrough')
        outputs[op.output_port] = body.inputs[op.input_port] ?? null
      if (op.op === 'increment_state_counter')
        outputs[op.output_port] = stateSnapshot[op.state_key] =
          (stateSnapshot[op.state_key] ?? 0) + op.delta
    }
    instances.set(held.instanceId, { ...held, stateSnapshot })
    const receipt = {
      invocationKey: body.invocationKey,
      operation: body.operation,
      outputs,
      executedBy: 'engine',
      replayed: false,
    }
    receipts.set(body.invocationKey, { inputsDigest: '', receipt })
    return receipt
  }

  async function fetchImpl(url: string, init: RequestInit = {}) {
    requests.push(`${init.method ?? 'GET'} ${url}`)
    const { pathname, searchParams } = new URL(url, 'http://app.test')
    const body = init.body ? (JSON.parse(String(init.body)) as Body) : undefined
    const route = pathname.replace('/api/apps/v1/reuse', '')
    try {
      if (route === pathname) throw new Refusal('not_a_reuse_route', 404)
      if (body && !new Headers(init.headers).get('x-csrf-token'))
        throw new Refusal('csrf_required', 403)
      let answer: unknown
      if (route === '/revisions') answer = await revisions(searchParams, body)
      else if (route === '/blobs') {
        const digest = searchParams.get('digest')!
        const text = blobs.get(digest)
        if (text === undefined) throw new Refusal('artifact_blob_missing', 404)
        answer = { digest, bytes: text.length, text }
      } else if (route === '/instances')
        answer = instanceRoute(searchParams, body)
      else if (route === '/placements')
        answer = placementRoute(searchParams, body)
      else if (route === '/invocations') answer = await invoke(body!)
      else if (route === '/execute') answer = execute(body!)
      else throw new Refusal('not_found', 404)
      return Response.json(answer)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return Response.json(
        { code: error.code, message: error.message },
        { status: error.status },
      )
    }
  }

  const client = createBlockReuseClient({
    fetchImpl,
    csrfToken: async () => 'csrf',
  })

  return {
    client,
    state,
    blobs,
    definitions,
    instances,
    placements,
    receipts,
    requests,
    head,
    /** Makes this server the page's one client. */
    install: () => setBlockReuseClientOverride(client),
  }
}
