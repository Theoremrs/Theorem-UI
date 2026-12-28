// SOURCING: the client's own session bootstrap and owner subscription
// (lib/theorem/client), which the canvas already re-reads on return.
import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  bootstrap,
  isSignedOut,
  isCurrentBootstrap,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import { ownerOf } from './personal-context-api'

export const OwnerContext = createContext('')

/** The signed-in person the surrounding screen belongs to. */
export const useOwner = () => useContext(OwnerContext)

const PERSONAL_CACHE_ROOTS: ReadonlyArray<string> = ['personal-context']

/**
 * Who is signed in, asked again when the window is returned to: another tab may
 * have signed someone else in. A check that fails for any reason but a sign-out
 * keeps the last answer; every read and write asks again for itself. What was
 * cached for a person who is no longer signed in is dropped.
 */
export function useSessionOwner(cacheRoots = PERSONAL_CACHE_ROOTS) {
  const [owner, setOwner] = useState<string>()
  const [error, setError] = useState<unknown>()
  const [switched, setSwitched] = useState(false)
  const seen = useRef<string>(undefined)
  const adopt = useCallback((next: string) => {
    if (seen.current !== undefined && seen.current !== next) setSwitched(true)
    seen.current = next
    setOwner(next)
    setError(undefined)
  }, [])
  // Runs after the earlier person's screen is gone, so nothing asks for it again.
  const client = useQueryClient()
  const held = useRef<string>(undefined)
  useEffect(() => {
    if (held.current !== undefined && held.current !== owner)
      for (const root of cacheRoots)
        client.removeQueries({ queryKey: [root, held.current] })
    held.current = owner
  }, [client, owner, cacheRoots])
  const check = useCallback(
    () =>
      bootstrap(true)
        // A newer check may have replaced this one; its answer is the one kept.
        .then(
          (session) => {
            if (isCurrentBootstrap(session)) adopt(ownerOf(session))
          },
          (failure: unknown) => {
            if (seen.current !== undefined && !isSignedOut(failure)) return
            setOwner(undefined)
            setError(failure)
          },
        ),
    [adopt],
  )
  useEffect(() => {
    // Asked first, so the subscription cannot hand back an earlier answer.
    void check()
    const hide = () => setOwner(undefined)
    window.addEventListener('pagehide', hide)
    const unsubscribe = subscribeSessionOwner((next, unverified) => {
      if (next) adopt(ownerOf(next))
      else if (!unverified) hide()
    })
    const returned = () => {
      if (document.visibilityState !== 'hidden') void check()
    }
    window.addEventListener('focus', returned)
    document.addEventListener('visibilitychange', returned)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
    }
  }, [adopt, check])
  const tenantId = owner ? (JSON.parse(owner) as [string])[0] : undefined
  return { owner, tenantId, error, switched, retry: check }
}
