// SOURCING: none — localStorage holds, per signed-in account, only the id of the comparison made for each subject (lib/theorem/client says whose); everything else about it is read from the server
import { useEffect, useSyncExternalStore } from 'react'
import { bootstrap, subscribeSessionOwner } from '@/lib/theorem/client'

const PREFIX = 'theorem.kept-forks:'

/** Undefined until the session says who this is; null for nobody. */
let owner: string | null | undefined
let version = 0
const listeners = new Set<() => void>()
const changed = () => {
  version += 1
  for (const listener of listeners) listener()
}

queueMicrotask(() =>
  subscribeSessionOwner((session) => {
    owner = session ? `${session.tenantId}:${session.principalId}` : null
    changed()
  }),
)

function read(): Record<string, string> {
  if (!owner) return {}
  try {
    return JSON.parse(
      window.localStorage.getItem(PREFIX + owner) ?? '{}',
    ) as Record<string, string>
  } catch {
    return {}
  }
}

function write(kept: Record<string, string>) {
  if (!owner) return
  try {
    window.localStorage.setItem(PREFIX + owner, JSON.stringify(kept))
  } catch {
    // Storage may be unavailable; the comparison is then this page's only.
  }
  changed()
}

export const keepFork = (subject: string, forkId: string) =>
  write({ ...read(), [subject]: forkId })

/** Discarded, expired or gone: it is not offered again. */
export function forgetKeptFork(forkId: string) {
  const kept = read()
  const rest = Object.fromEntries(
    Object.entries(kept).filter(([, id]) => id !== forkId),
  )
  if (Object.keys(rest).length !== Object.keys(kept).length) write(rest)
}

/** The comparison kept for a subject by whoever is signed in. */
export function useKeptFork(subject: string) {
  useEffect(() => {
    void bootstrap().catch(() => undefined)
  }, [])
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => version,
  )
  return { known: owner !== undefined, forkId: read()[subject] }
}
