import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** Whether file panels show their links aside. */
export const useLinksAside = create<{ open: boolean; toggle: () => void }>()(
  persist(
    (set) => ({
      open: false,
      toggle: () => set((s) => ({ open: !s.open })),
    }),
    {
      name: 'theorem-links-aside',
      partialize: ({ open }) => ({ open }),
    },
  ),
)
