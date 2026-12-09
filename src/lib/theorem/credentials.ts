// SOURCING: @tanstack/react-query (the person's provider keys at /api/chat/v1/credentials, through lib/theorem/passthrough; Theorem stores and verifies them, the UI never sees one back)
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { mutate } from './client'
import { modelListQuery } from './models'
import { theoremJson } from './passthrough'

export type Credential = {
  provider: string
  name: string
  kind?: 'api_key' | 'endpoint'
  configured: boolean
  /** `personal` is the person's own key; `deployment` is the operator's. */
  source: 'personal' | 'deployment' | null
  last4?: string | null
  endpointUrl?: string | null
  updatedAtMs?: number | null
  verified?: boolean
}

export type SaveCredentialInput =
  | string
  | {
      apiKey?: string
      endpointUrl?: string
    }

const credentialsKey = ['theorem', 'credentials'] as const

export const credentialsQuery = queryOptions({
  queryKey: credentialsKey,
  queryFn: async () =>
    (await theoremJson<{ credentials: Credential[] }>('/api/chat/v1/credentials'))
      .credentials,
})

/** One row per provider Theorem can reach with a key, OpenRouter first. */
export const useCredentials = () => useQuery(credentialsQuery)

/**
 * Saves a key or verified GPU worker endpoint (Theorem checks it with the
 * provider first) or removes the person's own. Either can change which models
 * or pipelines the person can run, so the picker's list is read again too.
 */
export function useCredentialMutations(provider: string) {
  const queryClient = useQueryClient()
  const settle = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: credentialsKey }),
      queryClient.invalidateQueries({ queryKey: modelListQuery.queryKey }),
    ])
  const path = `/api/chat/v1/credentials/${encodeURIComponent(provider)}`
  const save = useMutation({
    mutationFn: (input: SaveCredentialInput) => {
      const body =
        typeof input === 'string'
          ? { apiKey: input }
          : {
              ...(input.endpointUrl !== undefined
                ? { endpointUrl: input.endpointUrl }
                : {}),
              ...(input.apiKey !== undefined && input.apiKey.length > 0
                ? { apiKey: input.apiKey }
                : {}),
            }
      return mutate((headers) =>
        theoremJson<Credential>(path, { method: 'PUT', headers, body }),
      )
    },
    onSettled: settle,
  })
  const remove = useMutation({
    mutationFn: () =>
      mutate((headers) => theoremJson<void>(path, { method: 'DELETE', headers })),
    onSettled: settle,
  })
  return { save, remove }
}
