// SOURCING: @tanstack/react-query over lib/theorem/memory: the server's memory settings, one read shared by every place that shows them
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getMemorySettings, putMemorySettings } from './memory'

export const MEMORY_SETTINGS_KEY = ['theorem', 'memory', 'settings'] as const

export const useMemorySettings = () =>
  useQuery({ queryKey: MEMORY_SETTINGS_KEY, queryFn: getMemorySettings, retry: false })

/** Pending until the server's own answer has been read back. */
export function useSetModelsDisabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (generativeModelsDisabled: boolean) =>
      putMemorySettings({ generativeModelsDisabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MEMORY_SETTINGS_KEY }),
  })
}
