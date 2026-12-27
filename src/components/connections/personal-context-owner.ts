// SOURCING: shared session owner hook (lib/theorem/session-owner), bound to
// Personal Context's own cache root.
import { createContext, useContext } from 'react'
import { useSessionOwner as useSharedSessionOwner } from '@/lib/theorem/session-owner'

export const OwnerContext = createContext('')

/** The signed-in person the surrounding screen belongs to. */
export const useOwner = () => useContext(OwnerContext)

const PERSONAL_CONTEXT_CACHE_ROOTS = ['personal-context'] as const

export function useSessionOwner() {
  return useSharedSessionOwner(PERSONAL_CONTEXT_CACHE_ROOTS)
}
