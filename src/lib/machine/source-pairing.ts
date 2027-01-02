// Platinum authorizes this page's origin at the local node. Only this page's
// memory holds the resulting source credential.
import { useSyncExternalStore } from 'react'
import { bootstrap, subscribeOwnerChange } from '@/lib/theorem/client'
import { readTheoremJson } from '@/lib/theorem/passthrough'

export interface PairedNode {
  readonly id: string
  readonly url: string
}

interface SourceLease {
  target: PairedNode
  credential: string
  expires: number
}

const PAIRING = '/api/memory/v1/sources/pairing'
let lease: SourceLease | undefined
let stopWatching: (() => void) | undefined
let generation = 0
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const update = (next: SourceLease | undefined) => {
  lease = next
  for (const listen of listeners) listen()
}

export const pairedSourceNode = () => lease?.target
export const useSourcePairing = () =>
  useSyncExternalStore(subscribe, pairedSourceNode, () => undefined)

export function localSourceAddress(address: string): string | undefined {
  try {
    const url = new URL(address.trim())
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !['localhost', '[::1]'].includes(url.hostname) &&
        !/^127(?:\.\d{1,3}){3}$/.test(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/'
    ) return undefined
    return url.origin
  } catch {
    return undefined
  }
}

const localRequest = (
  address: string,
  path: string,
  init: RequestInit,
) => window.fetch(address + path, {
  ...init,
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
  cache: 'no-store',
  signal: init.signal ?? AbortSignal.timeout(30_000),
})

async function close(active: SourceLease) {
  await readTheoremJson<void>(await localRequest(active.target.url, `${PAIRING}/current`, {
    method: 'DELETE',
    headers: { 'X-Theorem-Source-Pairing': active.credential },
  }))
}

/** Drop the local secret immediately even if the node cannot acknowledge. */
export async function disconnectSourcePairing(): Promise<void> {
  generation++
  const active = lease
  stopWatching?.()
  stopWatching = undefined
  update(undefined)
  if (active) await close(active)
}

export async function pairSourceNode(address: string, code: string): Promise<PairedNode> {
  const url = localSourceAddress(address)
  const value = code.trim()
  if (!url || !/^[a-f0-9]{64}$/.test(value)) {
    throw new Error('Enter the local node address and a fresh code from Platinum.')
  }
  await bootstrap()
  const attempt = ++generation
  const unwatch = subscribeOwnerChange(() => {
    void disconnectSourcePairing().catch(() => undefined)
  })
  try {
    const result = await readTheoremJson<{
      id: string
      credential: string
      expiresInSeconds: number
    }>(await localRequest(url, `${PAIRING}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: value }),
    }))
    if (!result.id || !/^[a-f0-9]{64}$/.test(result.credential) ||
      !Number.isFinite(result.expiresInSeconds) || result.expiresInSeconds <= 0) {
      throw new Error('The local node did not return a Sources pairing.')
    }
    const next = {
      target: { id: result.id, url },
      credential: result.credential,
      expires: Date.now() + result.expiresInSeconds * 1_000,
    }
    if (attempt !== generation) {
      void close(next).catch(() => undefined)
      throw new Error('The signed-in session changed. Get a new code from Platinum.')
    }
    if (lease) void close(lease).catch(() => undefined)
    stopWatching?.()
    const leave = () => void disconnectSourcePairing().catch(() => undefined)
    window.addEventListener('pagehide', leave, { once: true })
    stopWatching = () => {
      unwatch()
      window.removeEventListener('pagehide', leave)
    }
    update(next)
    return next.target
  } catch (error) {
    unwatch()
    throw error
  }
}

export async function pairedSourceJson<T>(
  target: PairedNode,
  path: string,
  init: RequestInit,
): Promise<T> {
  const active = lease
  if (!active || active.target.id !== target.id || active.target.url !== target.url ||
    Date.now() >= active.expires) {
    throw new Error('The local Sources pairing ended. Get a new code from Platinum.')
  }
  const requestUrl = new URL(path, target.url)
  const sourceRoute = /^\/api\/memory\/v1\/(?:sources(?:\/|$)|runs\/[^/]+\/events$)/
  if (requestUrl.origin !== target.url || !sourceRoute.test(requestUrl.pathname)) {
    throw new Error('This route is outside paired Sources.')
  }
  const headers = new Headers(init.headers)
  headers.set('X-Theorem-Source-Pairing', active.credential)
  const answer = await readTheoremJson<T>(await localRequest(target.url, path, { ...init, headers }))
  if (active !== lease) throw new Error('The local Sources pairing ended.')
  return answer
}
