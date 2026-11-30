// SOURCING: @tanstack/react-query (server state, optimistic switches) over the @theoremharness/sdk connections client (through lib/theorem/client) with client.mutate (the CSRF and idempotency headers every Theorem mutation carries); the wire types are copied from the Work items and Connections contract, section B
//
// Every request goes through `connectionsApi` below, which calls the SDK's
// Connections client; the hooks and every caller read the contract types here.
// Only the chat connectors' completion route still goes through the SDK's
// passthrough, until the SDK has a client for it.
//
// These are typed routes on Theorem's own API. Theorem speaks MCP to an
// external server on the person's behalf and holds its credentials, so the
// browser never sends a request to /mcp and never sees a stored secret.
import {
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { mutate, theorem } from './client'
import { theoremJson } from './passthrough'
import { catalogKey } from './catalog'
import { installationKeys } from './skill-installations'

export type ConnectionStatus =
  'connected' | 'disconnected' | 'needs_auth' | 'error'

export type Health = {
  state: 'ok' | 'degraded' | 'failing' | 'unknown'
  checkedAt?: string
  detail?: string
}

export type Connection = {
  /** "github", "google_gmail", "mcp:<id>", ... */
  id: string
  kind: 'github' | 'google' | 'mcp'
  label: string
  status: ConnectionStatus
  /** Whether the agent may use it. */
  enabled: boolean
  account?: { label: string; avatarUrl?: string }
  health: Health
  lastEventAt?: string
}

export type DeliveryState =
  'received' | 'processing' | 'processed' | 'failed' | 'skipped'

export type GithubRepository = {
  id: number
  fullName: string
  private: boolean
  tracked: boolean
}

export type GithubInstallation = {
  id: number
  account: string
  repositorySelection: 'all' | 'selected'
  repos: GithubRepository[]
}

export type GithubConnection = Connection & {
  installations: GithubInstallation[]
  /** The Theorem GitHub App's installation page, when the deployment names it. */
  installUrl?: string
  availableActions: {
    name: string
    title: string
    effect: 'read' | 'write'
    granted: boolean
  }[]
  subscribedEvents: string[]
  webhook: {
    configured: boolean
    url?: string
    lastDeliveryAt?: string
    counts: {
      received: number
      processed: number
      pending: number
      failed: number
    }
  }
  lastEvent?: {
    event: string
    action?: string
    repo?: string
    receivedAt: string
    state: DeliveryState
  }
}

export type GithubDelivery = {
  id: string
  event: string
  action?: string
  repo?: string
  receivedAt: string
  state: DeliveryState
  attempts: number
  error?: string
  outcomes: { consumer: string; state: DeliveryState; detail?: string }[]
}

export type ToolEffect = 'read' | 'write' | 'unknown'

export type McpTool = {
  name: string
  title?: string
  description?: string
  effect: ToolEffect
  enabled: boolean
}

export type McpAuthType = 'none' | 'bearer' | 'oauth'

export type McpServer = Connection & {
  kind: 'mcp'
  transport: 'http' | 'stdio'
  /** http */
  url?: string
  /** stdio, only where a local runtime is connected */
  command?: string
  args?: string[]
  /** Secrets are never returned. */
  auth: { type: McpAuthType; configured: boolean }
  tools: McpTool[]
  /** The server declared more tools than Theorem keeps; absent before the first discovery. */
  toolsTruncated?: boolean
  /** The skills the server serves through Skills over MCP (SEP-2640);
   * absent before the first discovery, empty when it declares none. */
  skills?: {
    uri: string
    name: string
    description: string
    dynamic: boolean
  }[]
  discoveredAt?: string
}

export type ConnectionList = {
  connections: Connection[]
  stdioAvailable: boolean
}

export type NewMcpServer = {
  label: string
  transport: 'http' | 'stdio'
  url?: string
  command?: string
  args?: string[]
  auth?: { type: McpAuthType; token?: string }
}

export type McpServerPatch = {
  label?: string
  enabled?: boolean
  auth?: { type: McpAuthType; token?: string }
  tools?: { name: string; enabled: boolean }[]
}

export type McpTestResult = {
  ok: boolean
  latencyMs?: number
  toolCount?: number
  error?: string
}

export type ToolGroup = {
  connectionId: string
  label: string
  kind: string
  /** The connection is switched on in Settings. */
  enabled: boolean
  tools: {
    name: string
    title?: string
    description?: string
    effect: ToolEffect
  }[]
}

export type DeliveryPage = { deliveries: GithubDelivery[]; nextCursor?: string }

/**
 * The SDK answers with the server's JSON as sent, so a field its types lag
 * behind on still arrives: `installUrl` on the GitHub connection and `skills`
 * on an MCP server are in the contract and not yet in the SDK's types. The
 * contract types above stay the shape callers read; this is the one cast.
 */
const wire = <T>(response: unknown) => response as T

/** Every Connections request, one method per route in section B of the contract. */
export const connectionsApi = {
  list: async () => wire<ConnectionList>(await theorem().connections.list()),
  github: async () =>
    wire<GithubConnection>(await theorem().connections.github.get()),
  connectGithub: (returnTo: string) =>
    mutate((headers) =>
      theorem().connections.github.connect({ ...headers, returnTo }),
    ),
  disconnectGithub: () =>
    mutate((headers) => theorem().connections.github.disconnect(headers)),
  setGithubEnabled: (enabled: boolean) =>
    mutate(async (headers) =>
      wire<GithubConnection>(
        await theorem().connections.github.update({ ...headers, enabled }),
      ),
    ),
  saveRepositories: (tracked: string[]) =>
    mutate(async (headers) =>
      wire<GithubConnection>(
        await theorem().connections.github.track({ ...headers, tracked }),
      ),
    ),
  deliveries: async (params: { state?: DeliveryState; cursor?: string } = {}) =>
    wire<DeliveryPage>(
      await theorem().connections.github.deliveries({
        state: params.state || undefined,
        cursor: params.cursor || undefined,
      }),
    ),
  retryDelivery: (id: string) =>
    mutate(async (headers) =>
      wire<GithubDelivery>(
        await theorem().connections.github.retryDelivery({ ...headers, id }),
      ),
    ),
  mcpServers: async () =>
    wire<{ servers: McpServer[] }>(await theorem().connections.mcp.list()),
  mcpServer: async (id: string) =>
    wire<McpServer>(await theorem().connections.mcp.get({ id })),
  addMcpServer: (server: NewMcpServer) =>
    mutate(async (headers) =>
      wire<McpServer>(
        await theorem().connections.mcp.create({ ...headers, ...server }),
      ),
    ),
  updateMcpServer: (id: string, patch: McpServerPatch) =>
    mutate(async (headers) =>
      wire<McpServer>(
        await theorem().connections.mcp.update({ ...headers, id, ...patch }),
      ),
    ),
  removeMcpServer: (id: string) =>
    mutate((headers) => theorem().connections.mcp.delete({ ...headers, id })),
  testMcpServer: (id: string) =>
    mutate(async (headers) =>
      wire<McpTestResult>(
        await theorem().connections.mcp.test({ ...headers, id }),
      ),
    ),
  connectMcpServer: (id: string, returnTo: string) =>
    mutate((headers) =>
      theorem().connections.mcp.connect({ ...headers, id, returnTo }),
    ),
  /**
   * Finishes a sign-in from the signed-in app. Theorem trades the provider's
   * answer for access only here, where it can see who is asking; the token is
   * the one it put on the address this browser was returned to. A tool
   * server ("mcp:<id>") and an account Theorem connects itself ("github",
   * "google_gmail", ...) finish on their own routes.
   */
  completeSignIn: async (connector: string, completion: string) => {
    if (connector.startsWith('mcp:'))
      return mutate((headers) =>
        theorem().connections.mcp.oauthComplete({ ...headers, completion }),
      )
    // The chat connectors' completion route has no SDK client yet.
    await mutate((headers) =>
      theoremJson<unknown>(
        `/api/chat/v1/connectors/${encodeURIComponent(connector)}/complete`,
        { method: 'POST', headers, body: { completion } },
      ),
    )
    return { connector }
  },
  tools: async (q?: string) =>
    wire<{ groups: ToolGroup[] }>(
      await theorem().connections.tools({ q: q || undefined }),
    ),
}

const base = ['theorem', 'connections'] as const
export const connectionKeys = {
  all: base,
  list: [...base, 'list'] as const,
  github: [...base, 'github'] as const,
  deliveries: (state: DeliveryState | undefined) =>
    [...base, 'github', 'deliveries', state ?? 'all'] as const,
  mcp: [...base, 'mcp'] as const,
  tools: [...base, 'tools'] as const,
}

export const connectionsQuery = queryOptions({
  queryKey: connectionKeys.list,
  queryFn: connectionsApi.list,
})

/** Everything connected, and whether a local runtime can run stdio servers. */
export const useConnections = () => useQuery(connectionsQuery)

/** GitHub in full. Pass `enabled: false` while GitHub is not connected. */
export const useGithub = (enabled: boolean) =>
  useQuery({
    queryKey: connectionKeys.github,
    queryFn: connectionsApi.github,
    enabled,
  })

/** GitHub's webhook deliveries, newest first, a page at a time. */
export const useGithubDeliveries = (
  state: DeliveryState | undefined,
  enabled: boolean,
) =>
  useInfiniteQuery({
    queryKey: connectionKeys.deliveries(state),
    queryFn: ({ pageParam }) =>
      connectionsApi.deliveries({ state, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
  })

export const useMcpServers = () =>
  useQuery({
    queryKey: connectionKeys.mcp,
    queryFn: async () => (await connectionsApi.mcpServers()).servers,
  })

/** What the composer lists: every connection's tools, grouped by connection. */
export const connectionToolsQuery = queryOptions({
  queryKey: connectionKeys.tools,
  queryFn: async () => (await connectionsApi.tools()).groups,
  staleTime: 30_000,
})

export const useConnectionTools = () => useQuery(connectionToolsQuery)

/**
 * Applies a change to a cached value before the server has answered, and
 * returns the way back for when it refuses. The caller invalidates once the
 * request settles, so the page ends on what the server holds.
 */
async function optimistic<T>(
  client: QueryClient,
  key: QueryKey,
  change: (current: T) => T,
) {
  await client.cancelQueries({ queryKey: key, exact: true })
  const previous = client.getQueryData<T>(key)
  if (previous !== undefined) client.setQueryData<T>(key, change(previous))
  return { restore: () => client.setQueryData<T>(key, previous) }
}

type Rollback = { restore: () => void } | undefined
const rollback = (_error: Error, _vars: unknown, context: Rollback) =>
  context?.restore()

const withServer = (servers: McpServer[], next: McpServer) =>
  servers.map((server) => (server.id === next.id ? next : server))

/** GitHub's writes. The agent switch is optimistic and rolls back on a refusal. */
export function useGithubMutations() {
  const client = useQueryClient()
  const settle = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: connectionKeys.all }),
      client.invalidateQueries({ queryKey: catalogKey }),
      client.invalidateQueries({ queryKey: installationKeys }),
    ])
  const remember = (next: GithubConnection) =>
    client.setQueryData(connectionKeys.github, next)

  const connect = useMutation({
    mutationFn: connectionsApi.connectGithub,
  })
  const disconnect = useMutation({
    mutationFn: connectionsApi.disconnectGithub,
    onSettled: settle,
  })
  const setEnabled = useMutation({
    mutationFn: connectionsApi.setGithubEnabled,
    onMutate: (enabled) =>
      optimistic<GithubConnection>(client, connectionKeys.github, (github) => ({
        ...github,
        enabled,
      })),
    onSuccess: remember,
    onError: rollback,
    onSettled: settle,
  })
  const saveRepositories = useMutation({
    mutationFn: connectionsApi.saveRepositories,
    onSuccess: remember,
    onSettled: settle,
  })
  const retryDelivery = useMutation({
    mutationFn: connectionsApi.retryDelivery,
    onSettled: () =>
      client.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[1] === 'connections' && queryKey[3] === 'deliveries',
      }),
  })
  return { connect, disconnect, setEnabled, saveRepositories, retryDelivery }
}

/** The MCP servers' writes. Switches are optimistic and roll back on a refusal. */
export function useMcpMutations() {
  const client = useQueryClient()
  const settle = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: connectionKeys.all }),
      client.invalidateQueries({ queryKey: catalogKey }),
      client.invalidateQueries({ queryKey: installationKeys }),
    ])
  const remember = (next: McpServer) => {
    client.setQueryData<McpServer[]>(connectionKeys.mcp, (servers) =>
      servers?.some((server) => server.id === next.id)
        ? withServer(servers, next)
        : [...(servers ?? []), next],
    )
  }

  const add = useMutation({
    mutationFn: connectionsApi.addMcpServer,
    onSuccess: remember,
    onSettled: settle,
  })
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: McpServerPatch }) =>
      connectionsApi.updateMcpServer(id, patch),
    onSuccess: remember,
    onSettled: settle,
  })
  const setEnabled = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      connectionsApi.updateMcpServer(id, { enabled }),
    onMutate: ({ id, enabled }) =>
      optimistic<McpServer[]>(client, connectionKeys.mcp, (servers) =>
        servers.map((server) =>
          server.id === id ? { ...server, enabled } : server,
        ),
      ),
    onSuccess: remember,
    onError: rollback,
    onSettled: settle,
  })
  const setToolEnabled = useMutation({
    mutationFn: ({
      id,
      tool,
      enabled,
    }: {
      id: string
      tool: string
      enabled: boolean
    }) =>
      connectionsApi.updateMcpServer(id, { tools: [{ name: tool, enabled }] }),
    onMutate: ({ id, tool, enabled }) =>
      optimistic<McpServer[]>(client, connectionKeys.mcp, (servers) =>
        servers.map((server) =>
          server.id === id
            ? {
                ...server,
                tools: server.tools.map((entry) =>
                  entry.name === tool ? { ...entry, enabled } : entry,
                ),
              }
            : server,
        ),
      ),
    onSuccess: remember,
    onError: rollback,
    onSettled: settle,
  })
  const remove = useMutation({
    mutationFn: connectionsApi.removeMcpServer,
    onSettled: settle,
  })
  // A test also refreshes the discovered tools, so the server is read again.
  const test = useMutation({
    mutationFn: async (id: string) => {
      const result = await connectionsApi.testMcpServer(id)
      remember(await connectionsApi.mcpServer(id))
      return result
    },
    onSettled: settle,
  })
  const connect = useMutation({
    mutationFn: ({ id, returnTo }: { id: string; returnTo: string }) =>
      connectionsApi.connectMcpServer(id, returnTo),
  })
  return { add, update, setEnabled, setToolEnabled, remove, test, connect }
}
