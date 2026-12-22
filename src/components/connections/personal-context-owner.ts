// SOURCING: the client's own session bootstrap and owner subscription
// (lib/theorem/client), which the canvas already re-reads on return.
import { createContext, useCallback, useContext, useEffect } from 'react'
import { useRef, useState } from 'react'
import {
  bootstrap,
  isSignedOut,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import { ownerOf } from './personal-context-api'

export const OwnerContext = createContext('')

/** The signed-in person the surrounding screen belongs to. */
export const useOwner = () => useContext(OwnerContext)

/**
 * Who is signed in, asked again when the window is returned to: another tab may
 * have signed someone else in. A check that fails for any reason but a sign-out
 * keeps the last answer, and every write asks again for itself.
 */
export function useSessionOwner() {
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
  const check = useCallback(
    () =>
      bootstrap(true)
        // A newer check may have replaced this one; its answer is the one kept.
        .then(() => bootstrap())
        .then(
          (session) => adopt(ownerOf(session)),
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
    const unsubscribe = subscribeSessionOwner((next) => {
      if (next) adopt(ownerOf(next))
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
  }, [adopt, check])
  return { owner, error, switched, retry: check }
}
