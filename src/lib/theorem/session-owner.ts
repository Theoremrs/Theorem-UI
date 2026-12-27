// SOURCING: the client's own session bootstrap and owner subscription
// (lib/theorem/client), shared across owner-scoped views so account switches
// drop the earlier person's cached queries consistently.
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  bootstrap,
  currentSessionOwner,
  isSignedOut,
  ownerOf,
  SessionOwnerChangedError,
  subscribeSessionOwner,
  theorem,
  validPersonKey,
} from './client'
import type { OwnerIdentity } from './client'

export { ownerOf } from './client'
export type { OwnerIdentity } from './client'

export type CurrentSessionOwner = {
  owner: string
  tenantId: string
  principalId: string
  personKey?: string
}

/**
 * One read for the person the screen was built for. Checks who is signed in
 * before and after the read past the shared bootstrap cache so an answer for
 * another account is neither dispatched nor cached.
 */
export async function readForOwner<T>(
  owner: string,
  read: () => Promise<T>,
  onMismatch: () => Error = () =>
    new SessionOwnerChangedError('The signed-in account changed.'),
): Promise<T> {
  const confirm = async () => {
    const session = await theorem().session.bootstrap(
      {},
      { timeoutInSeconds: 30, maxRetries: 0 },
    )
    if (ownerOf(session) === owner) return
    // Tells the screen, which moves to whoever is signed in now.
    void bootstrap(true).catch(() => undefined)
    throw onMismatch()
  }
  await confirm()
  const answer = await read().catch(async (error: unknown) => {
    await confirm()
    throw error
  })
  await confirm()
  return answer
}

/**
 * Who is signed in, asked again when the window is returned to: another tab may
 * have signed someone else in. A check that fails for any reason but a sign-out
 * keeps the last answer; every read and write asks again for itself. What was
 * cached under `cacheRoots` for a person who is no longer signed in is dropped.
 */
export function useSessionOwner(cacheRoots: ReadonlyArray<string> = []) {
  const [session, setSession] = useState<CurrentSessionOwner>()
  const [error, setError] = useState<unknown>()
  const [switched, setSwitched] = useState(false)
  const owner = session?.owner
  const seen = useRef<string>(undefined)
  const checking = useRef(false)
  const adopt = useCallback((nextSession: OwnerIdentity) => {
    const next = ownerOf(nextSession)
    if (seen.current !== undefined && seen.current !== next) setSwitched(true)
    seen.current = next
    setSession({
      owner: next,
      tenantId: nextSession.tenantId ?? '',
      principalId: nextSession.principalId ?? '',
      personKey: validPersonKey(nextSession.personKey),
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
  const check = useCallback(() => {
    checking.current = true
    return (
      bootstrap(true)
        // A newer check may have replaced this one; its answer is the one kept.
        .then(() => bootstrap())
        .then(
          (next) => adopt(next as OwnerIdentity),
          (failure: unknown) => {
            if (seen.current !== undefined && !isSignedOut(failure)) return
            setSession(undefined)
            setError(failure)
          },
        )
        .finally(() => {
          checking.current = false
        })
    )
  }, [adopt])
  useEffect(() => {
    // Asked first, so the subscription cannot hand back an earlier answer.
    void check()
    const unsubscribe = subscribeSessionOwner((next) => {
      if (next) {
        adopt(next)
        return
      }
      // A 401 anywhere clears the shared owner; re-verify once without looping.
      if (
        !checking.current &&
        held.current !== undefined &&
        currentSessionOwner() === null
      ) {
        void check()
      }
    })
    const returned = () => {
      if (document.visibilityState !== 'hidden') void check()
    }
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) void check()
    }
    window.addEventListener('focus', returned)
    document.addEventListener('visibilitychange', returned)
    window.addEventListener('pageshow', shown)
    return () => {
      unsubscribe()
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
      window.removeEventListener('pageshow', shown)
    }
  }, [adopt, check])
  return { owner, session, error, switched, retry: check }
}
