// SOURCING: zustand store linking active interactive instruments (`theorem.app` / views) to their originating Xanadu passage provenance and latest environment observation.
import { create } from 'zustand'
import { subscribeReportOwnerChange } from './client'
import type { SandboxObservation } from '@/lib/blocks/sandbox/protocol'
import type { ResourceLocationRecord } from './xanadu'

export type InstrumentLinkEntry = {
  threadId: string
  appDocumentId: string
  artifactId?: string
  blockId?: string
  placementId?: string
  derivedFrom?: ResourceLocationRecord
  latestObservation?: SandboxObservation
  updatedAtMs: number
}

export type PendingInstrumentProvenance = {
  threadId: string
  blockId?: string
  revisionId?: string
  messageId?: string
  placementId?: string
  placementRevision?: number
  derivedFrom: ResourceLocationRecord
  createdAtMs: number
}

export type LayoutProposalEntry = {
  threadId: string
  artifactId: string
  documentId?: string
  title: string
}

const linkKey = (threadId: string, appDocumentId: string) =>
  `${threadId}::${appDocumentId}`

type XanaduInstrumentLinksState = {
  links: Readonly<Record<string, InstrumentLinkEntry>>
  pendingByThread: Readonly<Record<string, PendingInstrumentProvenance>>
  layoutProposalByThread: Readonly<Record<string, LayoutProposalEntry>>
  bindInstrument: (
    threadId: string,
    appDocumentId: string,
    binding: {
      artifactId?: string
      blockId?: string
      placementId?: string
      derivedFrom?: ResourceLocationRecord
    },
  ) => void
  setLatestObservation: (
    threadId: string,
    appDocumentId: string,
    observation: SandboxObservation,
  ) => void
  getLink: (
    threadId: string,
    appDocumentId: string,
  ) => InstrumentLinkEntry | undefined
  findForDocument: (
    appDocumentId: string,
    threadId?: string,
  ) => InstrumentLinkEntry | undefined
  findForBlock: (
    threadId: string,
    blockId: string,
  ) => InstrumentLinkEntry | undefined
  setPendingProvenance: (
    threadId: string,
    provenance: Omit<PendingInstrumentProvenance, 'createdAtMs'>,
  ) => void
  getPendingProvenance: (
    threadId: string,
  ) => PendingInstrumentProvenance | undefined
  clearPendingProvenance: (threadId: string) => void
  setLayoutProposal: (
    threadId: string,
    proposal: Omit<LayoutProposalEntry, 'threadId'>,
  ) => void
  clearLayoutProposal: (threadId: string) => void
  reset: () => void
}

export const useXanaduInstrumentLinks = create<XanaduInstrumentLinksState>()(
  (set, get) => ({
    links: {},
    pendingByThread: {},
    layoutProposalByThread: {},
    bindInstrument: (threadId, appDocumentId, binding) => {
      const key = linkKey(threadId, appDocumentId)
      set((s) => {
        const prev = s.links[key]
        const next: InstrumentLinkEntry = {
          threadId,
          appDocumentId,
          artifactId: binding.artifactId ?? prev?.artifactId,
          blockId: binding.blockId ?? prev?.blockId,
          placementId: binding.placementId ?? prev?.placementId,
          derivedFrom: binding.derivedFrom ?? prev?.derivedFrom,
          latestObservation: prev?.latestObservation,
          updatedAtMs: Date.now(),
        }
        return { links: { ...s.links, [key]: next } }
      })
    },
    setLatestObservation: (threadId, appDocumentId, observation) => {
      const key = linkKey(threadId, appDocumentId)
      set((s) => {
        const prev = s.links[key]
        return {
          links: {
            ...s.links,
            [key]: {
              threadId,
              appDocumentId,
              artifactId: prev?.artifactId,
              blockId: prev?.blockId,
              placementId: prev?.placementId,
              derivedFrom: prev?.derivedFrom,
              latestObservation: observation,
              updatedAtMs: Date.now(),
            },
          },
        }
      })
    },
    getLink: (threadId, appDocumentId) =>
      get().links[linkKey(threadId, appDocumentId)],
    findForDocument: (appDocumentId, threadId) => {
      const { links } = get()
      if (threadId) {
        const exact = links[linkKey(threadId, appDocumentId)]
        if (exact) return exact
      }
      return Object.values(links).find(
        (entry) =>
          entry.appDocumentId === appDocumentId ||
          entry.artifactId === appDocumentId,
      )
    },
    findForBlock: (threadId, blockId) =>
      Object.values(get().links).find(
        (entry) => entry.threadId === threadId && entry.blockId === blockId,
      ),
    setPendingProvenance: (threadId, provenance) =>
      set((s) => ({
        pendingByThread: {
          ...s.pendingByThread,
          [threadId]: { ...provenance, createdAtMs: Date.now() },
        },
      })),
    getPendingProvenance: (threadId) => get().pendingByThread[threadId],
    clearPendingProvenance: (threadId) =>
      set((s) => {
        if (!(threadId in s.pendingByThread)) return s
        const { [threadId]: _, ...rest } = s.pendingByThread
        return { pendingByThread: rest }
      }),
    setLayoutProposal: (threadId, proposal) =>
      set((s) => ({
        layoutProposalByThread: {
          ...s.layoutProposalByThread,
          [threadId]: { threadId, ...proposal },
        },
      })),
    clearLayoutProposal: (threadId) =>
      set((s) => {
        if (!(threadId in s.layoutProposalByThread)) return s
        const { [threadId]: _, ...rest } = s.layoutProposalByThread
        return { layoutProposalByThread: rest }
      }),
    reset: () =>
      set({ links: {}, pendingByThread: {}, layoutProposalByThread: {} }),
  }),
)

// Observations outlive individual App views. Keep the links, clear their reports.
subscribeReportOwnerChange(() => {
  useXanaduInstrumentLinks.setState(({ links }) => ({
    links: Object.fromEntries(
      Object.entries(links).map(([key, link]) => [
        key,
        link.latestObservation
          ? { ...link, latestObservation: undefined }
          : link,
      ]),
    ),
  }))
})
