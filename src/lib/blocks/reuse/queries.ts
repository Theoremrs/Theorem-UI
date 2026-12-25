// SOURCING: TanStack Query, as components/capabilities/queries.ts uses it.
// Every placement of an instance reads the same cache entry, so they agree.
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { getBlockReuseClient, onBlocksChanged } from './client'
import { blockOwner, onBlockOwnerChange } from './owner'
import { loadProgram } from './run'

const blockKeys = (owner: string) => ({
  all: ['blocks-reuse', owner] as const,
  definitions: ['blocks-reuse', owner, 'definitions'] as const,
  instances: ['blocks-reuse', owner, 'instances'] as const,
  instance: (id: string) => ['blocks-reuse', owner, 'instance', id] as const,
  /** Not read from the server: what the last run in this tab answered. */
  outputs: (id: string) => ['blocks-reuse', owner, 'outputs', id] as const,
  revision: (definitionId: string, revisionId: string) =>
    ['blocks-reuse', owner, 'revision', definitionId, revisionId] as const,
})

/**
 * The cache keys of the person signed in at this render. A call that outlives
 * the render writes back to that person's entry, not to whoever is next.
 */
export function useBlockKeys() {
  return blockKeys(
    useSyncExternalStore(onBlockOwnerChange, blockOwner, () => ''),
  )
}

/** Reads again after any write this page makes, the agent's included. */
function useFreshAfterWrites() {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      onBlocksChanged(() => {
        void queryClient.invalidateQueries({
          queryKey: blockKeys(blockOwner()).all,
        })
      }),
    [queryClient],
  )
}

export function useMyBlocks(enabled = true) {
  useFreshAfterWrites()
  const keys = useBlockKeys()
  const definitions = useQuery({
    queryKey: keys.definitions,
    queryFn: () => getBlockReuseClient().listDefinitions(),
    enabled,
    retry: false,
  })
  const instances = useQuery({
    queryKey: keys.instances,
    queryFn: () => getBlockReuseClient().listInstances(),
    enabled,
    retry: false,
  })
  return { definitions, instances }
}

export function useBlockInstance(instanceId: string) {
  useFreshAfterWrites()
  const keys = useBlockKeys()
  return useQuery({
    queryKey: keys.instance(instanceId),
    queryFn: () => getBlockReuseClient().getInstance(instanceId),
    enabled: !!instanceId,
    retry: false,
  })
}

/** What this tab last got from the instance, for every place it is shown in. */
export function useBlockOutputs(instanceId: string) {
  return useQuery<Readonly<Record<string, unknown>>>({
    queryKey: useBlockKeys().outputs(instanceId),
    queryFn: skipToken,
    staleTime: Infinity,
  }).data
}

/** A published revision never changes, so it is read once. */
export function useBlockRevision(definitionId: string, revisionId: string) {
  const keys = useBlockKeys()
  return useQuery({
    queryKey: keys.revision(definitionId, revisionId),
    queryFn: async () => {
      const client = getBlockReuseClient()
      const revision = await client.getRevision(definitionId, revisionId)
      return { revision, program: await loadProgram(client, revision) }
    },
    enabled: !!definitionId && !!revisionId,
    staleTime: Infinity,
    retry: false,
  })
}
