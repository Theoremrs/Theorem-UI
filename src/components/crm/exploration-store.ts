// SOURCING: zustand, as lib/theorem/memory-session holds Incognito: the open questions about one's history, in memory only
import { create } from 'zustand'
import { subscribeSessionOwner } from '@/lib/theorem/client'
import type { DiscoveryQueryResponse } from '@/lib/theorem/memory'

/** A question about the person's own history, and what came back. */
export interface Exploration {
  question: string
  /** Whether Theorem may keep what it concluded. */
  temporary: boolean
  result?: DiscoveryQueryResponse
}

export const NEW_EXPLORATION: Exploration = { question: '', temporary: true }

/**
 * The words of a question never go into a URL, history or browser storage: the
 * Index opens one by an id that means nothing, and it lives here until closed.
 */
export const useExplorations = create<{
  byId: Readonly<Record<string, Exploration>>
  start: (question: string) => string
  update: (id: string, patch: Partial<Exploration>) => void
  forget: (id: string) => void
}>()((set) => ({
  byId: {},
  start(question) {
    const id = crypto.randomUUID()
    set(({ byId }) => ({ byId: { ...byId, [id]: { ...NEW_EXPLORATION, question } } }))
    return id
  },
  update: (id, patch) =>
    set(({ byId }) => ({
      byId: { ...byId, [id]: { ...(byId[id] ?? NEW_EXPLORATION), ...patch } },
    })),
  forget: (id) =>
    set(({ byId }) => {
      const { [id]: _closed, ...rest } = byId
      return { byId: rest }
    }),
}))

// One person's questions are not the next one's.
queueMicrotask(() =>
  subscribeSessionOwner((owner) => {
    if (!owner) useExplorations.setState({ byId: {} })
  }),
)
