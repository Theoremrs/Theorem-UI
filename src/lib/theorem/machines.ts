// SOURCING: @tanstack/react-query over /api/chat/v1/machines through lib/theorem/passthrough.
// Machines are generic, capability-advertising compute endpoints registered by the user;
// optional tokens are sealed with AES-256-GCM on the server and never returned to the browser.
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { programKeys } from '@/lib/program/api'
import { mutate } from './client'
import { theoremJson } from './passthrough'

export type ComputeMachine = {
  id: string
  name: string
  url: string
  hasToken: boolean
  last4?: string | null
  capabilities: Array<string>
  status: string
  updatedAtMs?: number | null
}

export type SaveMachineInput = {
  name?: string
  url: string
  token?: string
}

type MachineListResponse = {
  machines: Array<ComputeMachine>
  storable: boolean
}

export const machinesKey = ['theorem', 'machines'] as const

export const machinesQuery = queryOptions({
  queryKey: machinesKey,
  queryFn: async () =>
    (await theoremJson<MachineListResponse>('/api/chat/v1/machines')).machines,
})

/** Every compute machine this person has registered with Theorem. */
export const useMachines = () => useQuery(machinesQuery)

/** Add, update, or remove a generic compute machine. */
export function useMachineMutations() {
  const queryClient = useQueryClient()
  const settle = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: machinesKey }),
      queryClient.invalidateQueries({ queryKey: programKeys.catalog() }),
    ])

  const add = useMutation({
    mutationFn: (input: SaveMachineInput) =>
      mutate((headers) =>
        theoremJson<ComputeMachine>('/api/chat/v1/machines', {
          method: 'POST',
          headers,
          body: {
            ...(input.name?.trim() ? { name: input.name.trim() } : {}),
            url: input.url.trim(),
            ...(input.token?.trim() ? { token: input.token.trim() } : {}),
          },
        }),
      ),
    onSettled: settle,
  })

  const update = useMutation({
    mutationFn: ({ id, ...input }: SaveMachineInput & { id: string }) =>
      mutate((headers) =>
        theoremJson<ComputeMachine>(
          `/api/chat/v1/machines/${encodeURIComponent(id)}`,
          {
            method: 'PUT',
            headers,
            body: {
              ...(input.name?.trim() ? { name: input.name.trim() } : {}),
              url: input.url.trim(),
              ...(input.token?.trim() ? { token: input.token.trim() } : {}),
            },
          },
        ),
      ),
    onSettled: settle,
  })

  const remove = useMutation({
    mutationFn: (id: string) =>
      mutate((headers) =>
        theoremJson<void>(`/api/chat/v1/machines/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers,
        }),
      ),
    onSettled: settle,
  })

  return { add, update, remove }
}
