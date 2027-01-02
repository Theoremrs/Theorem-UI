// SOURCING: zustand, as ./exploration-store: what a person has open, held above the Index's desktop and phone layouts, in memory only
import { useCallback } from 'react'
import { create } from 'zustand'
import { subscribeOwnerChange } from '@/lib/theorem/client'

const useHeldStore = create<{ held: Readonly<Record<string, unknown>> }>(() => ({
  held: {},
}))

type Next<T> = T | ((current: T) => T)

/** `useState` that outlives the component, so a change of width loses nothing. */
export function useHeld<T>(key: string, initial: T) {
  const stored = useHeldStore((state) => state.held[key]) as T | undefined
  const set = useCallback(
    (next: Next<T>) =>
      useHeldStore.setState(({ held }) => {
        const current = key in held ? (held[key] as T) : initial
        const value =
          typeof next === 'function' ? (next as (c: T) => T)(current) : next
        return { held: { ...held, [key]: value } }
      }),
    // `initial` is only read before the first write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )
  return [stored === undefined ? initial : stored, set] as const
}

/** Sets what a component elsewhere will open with. */
export const hold = <T,>(key: string, value: T) =>
  useHeldStore.setState(({ held }) => ({ held: { ...held, [key]: value } }))

/** What is held, for an action that is not drawing anything. */
export const peek = <T,>(key: string) =>
  useHeldStore.getState().held[key] as T | undefined

/** What has been closed, or thrown away, is not brought back. */
export const release = (...keys: string[]) =>
  useHeldStore.setState(({ held }) => ({
    held: Object.fromEntries(
      Object.entries(held).filter(([key]) => !keys.includes(key)),
    ),
  }))

/** Releases everything held under a name, such as one finished form. */
export const releaseUnder = (prefix: string) =>
  useHeldStore.setState(({ held }) => ({
    held: Object.fromEntries(
      Object.entries(held).filter(([key]) => !key.startsWith(prefix)),
    ),
  }))

export const releaseAll = () => useHeldStore.setState({ held: {} })

// One person's open work is not the next one's.
queueMicrotask(() => subscribeOwnerChange(() => releaseAll()))
