// SOURCING: zustand persist (how each page is presented on this device). Design amendment 1.2 §3: Style changes presentation, never the class or the document's data, so it is kept beside the page rather than in it.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { PageLayout } from '@/lib/objects/classes'

export type PageWidth = 'prose' | 'wide' | 'full'
export type TextSize = 'small' | 'default' | 'large'
export type PageStyle = {
  width: PageWidth
  size: TextSize
  /** Whether the margin and its notes show beside the page (Paper reference, artboard 01). */
  margin: boolean
  /** One object's own page layout, over its class's (NP-TYPE-05); unset follows the class. */
  pageLayout?: PageLayout
}

export const DEFAULT_PAGE_STYLE: PageStyle = {
  width: 'prose',
  size: 'default',
  margin: true,
}

export const usePageStyles = create<{
  styles: Record<string, Partial<PageStyle>>
  set: (documentId: string, patch: Partial<PageStyle>) => void
}>()(
  persist(
    (set) => ({
      styles: {},
      set: (documentId, patch) =>
        set((state) => ({
          styles: {
            ...state.styles,
            [documentId]: { ...state.styles[documentId], ...patch },
          },
        })),
    }),
    { name: 'theorem-ui:page-styles' },
  ),
)

/** How `documentId` is presented here: its own choice, else the defaults. */
export function usePageStyle(documentId: string): PageStyle {
  const chosen = usePageStyles((state) => state.styles[documentId])
  return { ...DEFAULT_PAGE_STYLE, ...chosen }
}
