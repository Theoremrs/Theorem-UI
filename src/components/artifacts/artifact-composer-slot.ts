/**
 * Shared slot connecting a focused artifact stage to Theorem's existing floating
 * Liquid Glass `<Composer>` and `<ComposerFloatHost>`.
 *
 * Keeps the composer's exact original form factor, glass material, and colors:
 *  - `tools`: compact buttons appended into the composer's existing bottom tool row.
 *  - `contextBar`: optional single-line contextual selection/parameter bar anchored
 *    to the composer (moves with the composer when dragged).
 *  - `draggable`: enables moving `<ComposerFloatHost>` anywhere around the page via
 *    pointer capture or keyboard arrow keys on the dedicated handle button.
 *  - `bottomInsetPx`: height of a collapsible bottom-of-screen terminal so an
 *    unmoved composer lifts cleanly above it without obscuring it.
 */
import type { ReactNode } from 'react'
import { create } from 'zustand'

export interface ComposerDragOffset {
  readonly x: number
  readonly y: number
}

interface ArtifactComposerSlotState {
  readonly active: boolean
  readonly draggable: boolean
  readonly stageTone: 'dark' | 'light' | null
  readonly tools: ReactNode | null
  readonly contextBar: ReactNode | null
  readonly bottomInsetPx: number
  readonly dragOffset: ComposerDragOffset | null
  readonly dragging: boolean
  readonly announcement: string
  setArtifactSlot: (patch: {
    active?: boolean
    draggable?: boolean
    stageTone?: 'dark' | 'light' | null
    tools?: ReactNode | null
    contextBar?: ReactNode | null
    bottomInsetPx?: number
  }) => void
  clearArtifactSlot: () => void
  setDragOffset: (offset: ComposerDragOffset | null) => void
  setDragging: (dragging: boolean) => void
  announce: (message: string) => void
}

export const useArtifactComposerSlot = create<ArtifactComposerSlotState>((set) => ({
  active: false,
  draggable: false,
  stageTone: null,
  tools: null,
  contextBar: null,
  bottomInsetPx: 0,
  dragOffset: null,
  dragging: false,
  announcement: '',
  setArtifactSlot: (patch) => set((state) => ({ ...state, ...patch })),
  clearArtifactSlot: () =>
    set({
      active: false,
      draggable: false,
      stageTone: null,
      tools: null,
      contextBar: null,
      bottomInsetPx: 0,
      dragOffset: null,
      dragging: false,
      announcement: '',
    }),
  setDragOffset: (dragOffset) => set({ dragOffset }),
  setDragging: (dragging) => set({ dragging }),
  announce: (announcement) => set({ announcement }),
}))
