// SOURCING: the client's own session bootstrap and owner subscription
// (lib/theorem/client), shared across owner-scoped views so account switches
// drop the earlier person's cached queries consistently.
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  bootstrap,
  isSignedOut,
  ownerOf,
  subscribeSessionOwner,
} from './client'
import type { OwnerIdentity } from './client'

export { ownerOf } from './client'
export type { OwnerIdentity } from './client'

/** Valid `personKey` format (`sha256:` + 64 lowercase hex). */
const PERSON_KEY = /^sha256:[0-9a-f]{64}$/

export type CurrentSessionOwner = {
  owner: string
  tenantId: string
  principalId: string
  personKey?: string
}

/**
 * Who is signed in, asked again when the window is returned to: another tab may
 * have signed someone else in. A check that fails for any reason but a sign-out
 * keeps the last answer; every read and write asks again for itself. What was
 * cached under `cacheRoots` for a person who is no longer signed in is dropped.
 */
export function useSessionOwner(cacheRoots: ReadonlyArray<string> = []) {
  const [owner, setOwner] = useState<string>()
  const [session, setSession] = useState<CurrentSessionOwner>()
  const [error, setError] = useState<unknown>()
  const [switched, setSwitched] = useState(false)
  const seen = useRef<string>(undefined)
  const adopt = useCallback((nextSession: OwnerIdentity) => {
    const next = ownerOf(nextSession)
    if (seen.current !== undefined && seen.current !== next) setSwitched(true)
    seen.current = next
    setOwner(next)
    setSession({
      owner: next,
      tenantId: nextSession.tenantId ?? '',
      principalId: nextSession.principalId ?? '',
      personKey:
        typeof nextSession.personKey === 'string' &&
        PERSON_KEY.test(nextSession.personKey)
          ? nextSession.personKey
          : undefined,
    })
    setError(undefined)
  }, [])
  // Runs after the earlier person's screen is gone, so nothing asks for it again.
  const client = useQueryClient()
  const held = useRef<string>(undefined)
  const rootsRef = useRef(cacheRoots)
  useEffect(() => {
    rootsRef.current = cacheRoots
  }, [cacheRoots])
  useEffect(() => {
    if (held.current !== undefined && held.current !== owner) {
      for (const root of rootsRef.current) {
        client.removeQueries({ queryKey: [root, held.current] })
      }
    }
    held.current = owner
  }, [client, owner])
  const check = useCallback(
    () =>
      bootstrap(true)
        // A newer check may have replaced this one; its answer is the one kept.
        .then(() => bootstrap())
        .then(
          (next) => adopt(next as OwnerIdentity),
          (failure: unknown) => {
            if (seen.current !== undefined && !isSignedOut(failure)) return
            setOwner(undefined)
            setSession(undefined)
            setError(failure)
          },
        ),
    [adopt],
  )
  useEffect(() => {
    // Asked first, so the subscription cannot hand back an earlier answer.
    void check()
    const unsubscribe = subscribeSessionOwner((next) => {
      if (next) adopt(next)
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
  return { owner, session, error, switched, retry: check }
}
