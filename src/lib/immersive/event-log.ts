// SOURCING: bridge.ts ImmersiveEventSource (what a frame's `immersive.watch`
// subscribes to) and host-events.ts (the adapter that seals each envelope).
// The page's one log of the envelopes its adapter produced, for the frames that
// show them. A frame that connects late, or a new frame after a reload of the
// stage, reads the log from its start: the projector in the frame folds the
// same envelopes in the same order to the same visitor work. Nothing here
// produces an envelope, and no envelope ever becomes a request.
import type { ImmersiveEventSource } from '@/lib/blocks/bridge'
import type { ImmersiveEvent } from './events'

/** The most envelopes one page keeps; older ones fall out of a late frame's view. */
export const MAX_LOGGED_EVENTS = 2048

export interface ImmersiveEventLog {
  /** What the bridge lends a frame: the log's workspace and a subscription that starts at the log's beginning. */
  readonly source: ImmersiveEventSource
  /** Appends envelopes the adapter sealed, in its order, and tells every subscriber. */
  append: (events: ReadonlyArray<ImmersiveEvent>) => void
  /** How many envelopes are kept now. */
  size: () => number
}

export function createImmersiveEventLog(workspace: string): ImmersiveEventLog {
  const kept: Array<ImmersiveEvent> = []
  const listeners = new Set<(event: unknown) => void>()
  return {
    source: {
      workspace,
      subscribe: (listener) => {
        for (const event of kept) listener(event)
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    append: (events) => {
      for (const event of events) {
        if (event.workspace !== workspace) continue
        kept.push(event)
        if (kept.length > MAX_LOGGED_EVENTS) kept.shift()
        for (const listener of listeners) listener(event)
      }
    },
    size: () => kept.length,
  }
}
