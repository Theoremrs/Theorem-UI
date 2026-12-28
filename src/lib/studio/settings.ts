// SOURCING: zustand's persist, as the app's other choices kept on a device are.
// Each part of Studio is its own switch. Turning one off takes away its way in
// and nothing else: what was saved stays where its owner keeps it.
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const STUDIO_PARTS = ['graph', 'pages', 'canvas', 'native'] as const
export type StudioPart = (typeof STUDIO_PARTS)[number]

export const STUDIO_PART_WORDS: Record<StudioPart, { label: string; about: string }> = {
  graph: {
    label: 'Interfaces on graphs',
    about: 'Adds an Interface tab beside a graph, to give its inputs and results a panel.',
  },
  pages: {
    label: 'Interfaces on pages',
    about: 'Lets an interface be placed on a page. Interfaces already on pages keep working.',
  },
  canvas: {
    label: 'Design canvas',
    about: 'Opens an interface in the drawing editor. It is loaded only when you open it.',
  },
  native: {
    label: 'Artwork controls',
    about: 'Lets an interface change a Graphene document. Each change is previewed, then saved as a new revision.',
  },
}

interface StudioSettings {
  on: Readonly<Record<StudioPart, boolean>>
  set: (part: StudioPart, on: boolean) => void
}

export const useStudioSettings = create<StudioSettings>()(
  persist(
    (set) => ({
      on: { graph: false, pages: false, canvas: false, native: false },
      set: (part, on) => set((s) => ({ on: { ...s.on, [part]: on } })),
    }),
    { name: 'theorem.studio.settings', partialize: ({ on }) => ({ on }) },
  ),
)

export const useStudioPart = (part: StudioPart) => useStudioSettings((s) => s.on[part])
