// SOURCING: zustand store bridging Xanadu side-investigation discussions with Dockview's adaptive split layout (`dock.tsx`).
import { create } from 'zustand'

export type WorkspaceAttentionMode =
  | 'conversation_led'
  | 'balanced'
  | 'instrument_led'
  | 'compare'

export type XanaduDiscussionDockRequest = {
  discussionThreadId: string
  parentThreadId?: string
  projectId?: string
  title?: string
  seedBlockId?: string
}

export type XanaduDockBinding = {
  openDiscussionBeside: (request: XanaduDiscussionDockRequest) => void
  closeDiscussion: (discussionThreadId: string) => void
  setAttentionMode?: (
    mode: WorkspaceAttentionMode,
    activeViewId?: string,
  ) => void
}

type XanaduDockState = {
  dock?: XanaduDockBinding
  attentionMode: WorkspaceAttentionMode
  openDiscussions: Readonly<Record<string, XanaduDiscussionDockRequest>>
  openDiscussionBeside: (request: XanaduDiscussionDockRequest) => boolean
  closeDiscussion: (discussionThreadId: string) => void
  setAttentionMode: (
    mode: WorkspaceAttentionMode,
    activeViewId?: string,
  ) => void
  recordOpened: (request: XanaduDiscussionDockRequest) => void
  recordClosed: (discussionThreadId: string) => void
  reset: () => void
}

export const useXanaduDock = create<XanaduDockState>()((set, get) => ({
  dock: undefined,
  attentionMode: 'balanced',
  openDiscussions: {},
  openDiscussionBeside: (request) => {
    const { dock } = get()
    if (!dock) return false
    set((s) => ({
      openDiscussions: {
        ...s.openDiscussions,
        [request.discussionThreadId]: request,
      },
    }))
    dock.openDiscussionBeside(request)
    return true
  },
  closeDiscussion: (discussionThreadId) => {
    const { dock } = get()
    set((s) => {
      if (!(discussionThreadId in s.openDiscussions)) return s
      const { [discussionThreadId]: _, ...rest } = s.openDiscussions
      return { openDiscussions: rest }
    })
    dock?.closeDiscussion(discussionThreadId)
  },
  setAttentionMode: (mode, activeViewId) => {
    set({ attentionMode: mode })
    get().dock?.setAttentionMode?.(mode, activeViewId)
  },
  recordOpened: (request) =>
    set((s) => ({
      openDiscussions: {
        ...s.openDiscussions,
        [request.discussionThreadId]: request,
      },
    })),
  recordClosed: (discussionThreadId) =>
    set((s) => {
      if (!(discussionThreadId in s.openDiscussions)) return s
      const { [discussionThreadId]: _, ...rest } = s.openDiscussions
      return { openDiscussions: rest }
    }),
  reset: () =>
    set({ dock: undefined, attentionMode: 'balanced', openDiscussions: {} }),
}))
