// SOURCING: the typed client of Theorem's `/api/apps/v1/reuse/*` routes,
// through this app's server proxy (routes/api/apps/v1/$.ts), with the session
// CSRF token from lib/theorem/client. It decides nothing: authority, bases,
// epochs and idempotency are the server's.
import { bootstrap } from '@/lib/theorem/client'
import { ReuseRefusalError } from './types'
import type {
  BlockInstance,
  BlockPlacement,
  BlockRevision,
  DefinitionSummary,
  FollowPolicy,
  InvocationReceipt,
} from './types'

export interface BlockReuseClientOptions {
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
  readonly csrfToken?: (force: boolean) => Promise<string | undefined>
}

export interface ExecuteRequest {
  readonly target:
    | { readonly targetKind: 'instance'; readonly instanceId: string }
    | { readonly targetKind: 'placement'; readonly placementId: string }
  readonly operation: string
  readonly invocationKey: string
  readonly expectedRevisionId: string
  readonly expectedEpoch: number
  readonly inputs: Readonly<Record<string, unknown>>
}

export interface InvocationRecord {
  readonly instanceId: string
  readonly placementId?: string
  readonly operation: string
  readonly invocationKey: string
  readonly expectedEpoch: number
  readonly revisionId: string
  readonly inputsDigest: string
  readonly outputs: Readonly<Record<string, unknown>>
  readonly stateSnapshot: Readonly<Record<string, unknown>>
  readonly baseStateDigest: string
}

const BASE = '/api/apps/v1/reuse'

const changed = new Set<() => void>()

/** Called after every write this page makes, so cached reads refresh. */
export function onBlocksChanged(listener: () => void): () => void {
  changed.add(listener)
  return () => {
    changed.delete(listener)
  }
}

const query = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params))
    if (value !== undefined) search.set(key, value)
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** `effectiveRevisionId` is read inside the instance record or beside it. */
function instanceOf(body: Record<string, unknown>): BlockInstance {
  const record = (body.instance ?? body) as Omit<
    BlockInstance,
    'effectiveRevisionId'
  > & { effectiveRevisionId?: string }
  const effective =
    record.effectiveRevisionId ??
    (body.effectiveRevisionId as string | undefined) ??
    record.revisionPin.revisionId
  return { ...record, effectiveRevisionId: effective }
}

export function createBlockReuseClient(options: BlockReuseClientOptions = {}) {
  const csrf =
    options.csrfToken ??
    (async (force: boolean) => (await bootstrap(force)).csrfToken)

  async function send<T>(path: string, body?: unknown): Promise<T> {
    const fetchImpl =
      options.fetchImpl ??
      ((input: string, init?: RequestInit) => fetch(input, init))
    const key = body === undefined ? undefined : crypto.randomUUID()
    const attempt = async (force: boolean) => {
      const headers: Record<string, string> = { accept: 'application/json' }
      if (key) {
        headers['content-type'] = 'application/json'
        headers['idempotency-key'] = key
        const token = await csrf(force)
        if (token) headers['x-csrf-token'] = token
      }
      const response = await fetchImpl(`${BASE}${path}`, {
        method: key ? 'POST' : 'GET',
        headers,
        ...(key ? { body: JSON.stringify(body) } : {}),
      })
      const text = await response.text()
      let parsed: Record<string, unknown> = {}
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
      } catch {
        // A proxy or gateway page is not the engine's answer.
      }
      return { response, parsed }
    }
    let { response, parsed } = await attempt(false)
    // An expired CSRF token: once, with the same idempotency key. A refusal
    // the engine named is an answer, not a session problem.
    if (key && response.status === 403 && typeof parsed.code !== 'string')
      ({ response, parsed } = await attempt(true))
    if (!response.ok) {
      const code =
        typeof parsed.code === 'string'
          ? parsed.code
          : `http_${response.status}`
      const message =
        typeof parsed.message === 'string'
          ? parsed.message
          : `The server refused the request (${response.status}).`
      throw new ReuseRefusalError(code, message, {
        ...parsed,
        status: response.status,
      })
    }
    return parsed as T
  }

  async function write<T>(path: string, body: unknown): Promise<T> {
    const result = await send<T>(path, body)
    for (const listener of changed) listener()
    return result
  }

  async function pages<T>(path: string, field: string): Promise<T[]> {
    const all: T[] = []
    let cursor: string | undefined
    do {
      const page = await send<Record<string, unknown>>(
        `${path}${query({ cursor })}`,
      )
      all.push(...((page[field] as T[] | undefined) ?? []))
      cursor = (page.nextCursor as string | undefined) || undefined
    } while (cursor)
    return all
  }

  return {
    listDefinitions: () =>
      pages<DefinitionSummary>('/revisions', 'definitions'),

    /** The head and history of a definition; undefined when there is none. */
    async findDefinition(definitionId: string) {
      try {
        return await send<{
          head: BlockRevision
          revisions: BlockRevision[]
        }>(`/revisions${query({ definitionId })}`)
      } catch (error) {
        if (error instanceof ReuseRefusalError && error.details.status === 404)
          return undefined
        throw error
      }
    },

    async getRevision(definitionId: string, revisionId: string) {
      const body = await send<{ revision: BlockRevision }>(
        `/revisions${query({ definitionId, revisionId })}`,
      )
      return body.revision
    },

    getBlob: (digest: string) =>
      send<{ digest: string; text?: string }>(`/blobs${query({ digest })}`),

    stageBlob: (text: string) =>
      write<{ digest: string }>('/revisions', { action: 'stage_blob', text }),

    /**
     * `expectedBaseRevision` is the head this revision replaces; leave it out
     * only for a definition that does not exist yet.
     */
    async commit(
      revision: Record<string, unknown>,
      expectedBaseRevision?: string,
    ) {
      const body = await write<{ revision: BlockRevision }>('/revisions', {
        action: 'commit',
        revision,
        ...(expectedBaseRevision ? { expectedBaseRevision } : {}),
      })
      return body.revision
    },

    async fork(input: {
      sourceDefinitionId: string
      sourceRevisionId?: string
      newDefinitionId: string
    }) {
      const body = await write<{ revision: BlockRevision }>('/revisions', {
        action: 'fork',
        ...input,
      })
      return body.revision
    },

    async listInstances() {
      const records = await pages<Record<string, unknown>>(
        '/instances',
        'instances',
      )
      return records.map(instanceOf)
    },

    async getInstance(instanceId: string) {
      return instanceOf(await send(`/instances${query({ instanceId })}`))
    },

    async createInstance(input: {
      instanceId: string
      definitionId: string
      revisionId?: string
      followPolicy?: FollowPolicy
      settingsOverrides?: Record<string, unknown>
    }) {
      return instanceOf(
        await write('/instances', {
          action: 'create',
          followPolicy: 'compatible',
          settingsOverrides: {},
          filledSlots: {},
          initialState: {},
          ...input,
        }),
      )
    },

    async updateInstance(input: {
      instanceId: string
      settingsOverrides?: Record<string, unknown>
      filledSlots?: Record<string, { childInstanceId: string }>
      advanceEpoch?: boolean
    }) {
      return instanceOf(
        await write('/instances', { action: 'update', ...input }),
      )
    },

    previewPromotion: (input: {
      definitionId: string
      instanceId: string
      settingKeys: ReadonlyArray<string>
    }) =>
      send<{ preview: unknown }>('/instances', {
        action: 'preview_promotion',
        ...input,
      }),

    promote: (input: {
      definitionId: string
      instanceId: string
      settingKeys: ReadonlyArray<string>
    }) =>
      write<{ impact: unknown; revision?: BlockRevision }>('/instances', {
        action: 'promote',
        ...input,
      }),

    async listPlacements(instanceId: string) {
      const body = await send<{ placements?: BlockPlacement[] }>(
        `/placements${query({ instanceId })}`,
      )
      return body.placements ?? []
    },

    createPlacement: (input: {
      placementId: string
      instanceId: string
      parentId: string
      slotId: string
      order?: number
    }) =>
      write<{ placement: BlockPlacement }>('/placements', {
        action: 'create',
        order: 0,
        ...input,
      }),

    movePlacement: (input: {
      placementId: string
      parentId: string
      slotId: string
      order?: number
    }) =>
      write<{ placement: BlockPlacement }>('/placements', {
        action: 'move',
        order: 0,
        ...input,
      }),

    removePlacement: (placementId: string) =>
      write<{ removed: unknown }>('/placements', {
        action: 'remove',
        placementId,
      }),

    async recordInvocation(record: InvocationRecord) {
      const body = await write<{
        receipt: InvocationReceipt
        instance: Record<string, unknown>
      }>('/invocations', record)
      return {
        receipt: body.receipt,
        instance: instanceOf(body),
      }
    },

    admit: (program: Record<string, unknown>) =>
      write<Record<string, unknown>>('/admit', program),

    /** Runs what the engine can run itself; a function written in JS is refused. */
    execute: (request: ExecuteRequest) =>
      write<InvocationReceipt>('/execute', request),

    rebuildProjections: () =>
      write<Record<string, unknown>>('/projections/rebuild', {}),

    merge: (input: { base: unknown; left: unknown; right: unknown }) =>
      send<Record<string, unknown>>('/merge', input),
  }
}

export type BlockReuseClient = ReturnType<typeof createBlockReuseClient>

let shared: BlockReuseClient | undefined

export const getBlockReuseClient = (): BlockReuseClient =>
  (shared ??= createBlockReuseClient())

export function setBlockReuseClientOverride(client?: BlockReuseClient): void {
  shared = client
}
