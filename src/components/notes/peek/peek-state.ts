// SOURCING: zustand (what the peek shows, set by link hover, a key or a long press and read by the layer that draws it)
import { create } from 'zustand'

export type PeekTarget = { documentId: string; fragment?: string }

type Peek = {
  /** The hover card: a read-only look at the target, beside the link. */
  card: (PeekTarget & { anchor: HTMLElement }) | undefined
  /** The editable modal, and the link focus returns to when it closes. */
  modal: (PeekTarget & { returnTo?: HTMLElement }) | undefined
  showCard: (target: PeekTarget, anchor: HTMLElement) => void
  hideCard: () => void
  openModal: (target: PeekTarget, returnTo?: HTMLElement) => void
  closeModal: () => void
}

export const usePeek = create<Peek>()((set, get) => ({
  card: undefined,
  modal: undefined,
  showCard: (target, anchor) => set({ card: { ...target, anchor } }),
  hideCard: () => set({ card: undefined }),
  openModal: (target, returnTo) =>
    set({ card: undefined, modal: { ...target, returnTo } }),
  closeModal: () => {
    const returnTo = get().modal?.returnTo
    set({ modal: undefined })
    // Esc returns focus to the link the peek came from.
    if (returnTo?.isConnected) queueMicrotask(() => returnTo.focus())
  },
}))

let hideTimer: ReturnType<typeof setTimeout> | undefined
/** The pointer is on the card: it stays. */
export const keepCard = () => clearTimeout(hideTimer)
/** The pointer left the link or the card: the card goes unless it comes back. */
export const releaseCard = () => {
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => usePeek.getState().hideCard(), 200)
}
