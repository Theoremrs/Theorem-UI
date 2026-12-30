// SOURCING: the client's own session bootstrap and owner subscription
// (lib/theorem/client), which the canvas already re-reads on return.
import { useQueryClient } from '@tanstack/react-query'
import { createContext, useReducer, useContext, useEffect, useRef } from 'react'
import {
  refreshSessionOwner,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import { ownerOf } from './personal-context-api'

export const OwnerContext = createContext('')

/** The signed-in person the surrounding screen belongs to. */
export const useOwner = () => useContext(OwnerContext)

const PERSONAL_CACHE_ROOTS: ReadonlyArray<string> = ['personal-context']

interface OwnerState {
  suspended?: boolean
  owner?: string
  last?: string
  error?: unknown
  switched: boolean
}

type OwnerEvent =
  | { kind: 'verified'; owner: string }
  | { kind: 'suspend' }
  | { kind: 'temporary'; error: unknown }
  | { kind: 'hidden'; error?: unknown }

export function ownerTransition(
  state: OwnerState,
  event: OwnerEvent,
): OwnerState {
  if (event.kind === 'verified') {
    const { owner } = event
    return {
      owner,
      last: owner,
      switched:
        state.switched || (state.last !== undefined && state.last !== owner),
    }
  }
  if (event.kind === 'suspend')
    return { ...state, suspended: true, error: undefined }
  if (event.kind === 'temporary' && state.suspended)
    return { ...state, error: event.error }
  if (event.kind === 'temporary' && state.owner !== undefined) return state
  return { ...state, owner: undefined, error: event.error }
}

// Only the client publishes the winning check, including checks started
// elsewhere. Never apply an individual promise's potentially stale answer.
const check = () => refreshSessionOwner().catch(() => undefined)

export function useSessionOwner(cacheRoots = PERSONAL_CACHE_ROOTS) {
  const [{ owner, suspended, error, switched }, dispatch] = useReducer(
    ownerTransition,
    {
      switched: false,
    },
  )
  // Runs after the earlier person's screen is gone, so nothing asks for it again.
  const client = useQueryClient()
  const held = useRef<string>(undefined)
  useEffect(() => {
    if (held.current !== undefined && held.current !== owner)
      for (const root of cacheRoots)
        client.removeQueries({ queryKey: [root, held.current] })
    held.current = owner
  }, [client, owner, cacheRoots])
  useEffect(() => {
    void check()
    const unsubscribe = subscribeSessionOwner((next, unverified, issue) => {
      if (next) dispatch({ kind: 'verified', owner: ownerOf(next) })
      else if (issue === 'pagehide') dispatch({ kind: 'suspend' })
      else if (unverified && issue)
        dispatch({ kind: 'temporary', error: issue.error })
      else
        dispatch({
          kind: 'hidden',
          error: issue?.error ?? new Error('Could not verify your sign-in.'),
        })
    })
    const returned = () => {
      if (document.visibilityState !== 'hidden') void check()
    }
    window.addEventListener('focus', returned)
    document.addEventListener('visibilitychange', returned)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
    }
  }, [])
  const tenantId = owner ? (JSON.parse(owner) as [string])[0] : undefined
  return {
    owner: suspended ? undefined : owner,
    retainedOwner: owner,
    tenantId,
    error,
    switched,
    retry: check,
  }
}
