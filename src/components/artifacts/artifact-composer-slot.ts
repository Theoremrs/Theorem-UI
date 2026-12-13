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
import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { create } from 'zustand'
import { useAppearance } from '@/lib/appearance'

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

/** What a stage's picture is, for the ink that has to be read over it. */
export type StageTone = 'dark' | 'light'

/** What an element standing over a stage wears: see {@link useStageScope}. */
export interface StageScope {
  /** `dark` over a dark stage, so the theme's `.dark` blocks match. */
  readonly className: string
  readonly attributes: {
    readonly 'data-theme-scope': StageTone
    readonly 'data-palette': string
    readonly 'data-appearance-preset': string
  }
}

/**
 * The stage scope of an element that stands over an artifact stage (the
 * floated composer, the floated navigation panel, their glass menus, the
 * stage's own chrome), or null over no declared tone.
 *
 * Glass over a stage takes its colour from the stage; what the tone decides is
 * only which of the workspace theme's two ink schemes is read over it. The
 * element is made a small root of the theme: the root's palette and preset,
 * and the class `dark` for a dark stage, so the palette's own blocks
 * (palettes.css) and the `.dark` blocks (styles.css, "A stage scope") match it
 * as they match the page. No colour is chosen here, and a scope in the page's
 * own mode restates what the page already has.
 */
export function useStageScope(tone: StageTone | null): StageScope | null {
  const palette = useAppearance((s) => s.appearance.palette)
  const preset = useAppearance((s) => s.appearance.preset)
  return useMemo(
    () =>
      tone === null
        ? null
        : {
            className: tone === 'dark' ? 'dark' : '',
            attributes: {
              'data-theme-scope': tone,
              'data-palette': palette,
              'data-appearance-preset': preset,
            },
          },
    [tone, palette, preset],
  )
}
