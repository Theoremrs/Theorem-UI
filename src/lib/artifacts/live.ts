// SOURCING: zustand (which live artifact sessions the person started in this page session) and
// lib/dependencies (a live session shown as what the artifact depends on). ART-01: opening a
// retained result never starts compute; a live interactive artifact runs when the turn producing
// it does, or when the person starts it, and says so while it does not.
import { createContext, useContext } from 'react'
import { create } from 'zustand'
import type { Dependency } from '@/lib/dependencies/dependency'

type Started = { ids: ReadonlySet<string> }

/** The live sessions started in this page session, by artifact part; a remount keeps them running. */
export const useStartedLive = create<Started>(() => ({ ids: new Set() }))

export function markLiveStarted(id: string, running: boolean) {
  useStartedLive.setState(({ ids }) => {
    if (ids.has(id) === running) return { ids }
    const next = new Set(ids)
    if (running) next.add(id)
    else next.delete(id)
    return { ids: next }
  })
}

/**
 * How a live artifact may start where it is drawn. `autostart` is true only
 * where the person's own action already asked for it: the turn producing it,
 * or a start earlier in this page session. Everywhere else it waits.
 */
export type LiveStart = {
  autostart: boolean
  onRunningChange?: (running: boolean) => void
}

/** Nothing starts by default: a surface that does not say otherwise waits for the person. */
export const LiveStartContext = createContext<LiveStart>({ autostart: false })

export const useLiveStart = () => useContext(LiveStartContext)

/** Where an artifact answer starts: its producing turn, or the person's earlier start. */
export function liveStartFor(
  id: string,
  producing: boolean,
  started: boolean,
): LiveStart {
  return {
    autostart: producing || started,
    onRunningChange: (running) => markLiveStarted(id, running),
  }
}

/** A live session as a dependency of what needs it: never available until it runs. */
export function liveSessionDependency(
  running: boolean,
  label = 'Live session',
  action = 'Run',
): Dependency {
  return running
    ? { id: 'live-session', label, status: 'available', detail: 'Running.' }
    : {
        id: 'live-session',
        label,
        status: 'unavailable',
        detail: `Not started. ${action} starts it; opening this never does.`,
      }
}
