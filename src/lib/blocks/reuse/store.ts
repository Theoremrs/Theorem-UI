// SOURCING: Zustand, for the one piece of page state reuse has: the block just
// extracted, which Customize reads and the "Place on a page" offer shows. The
// catalog itself is the server's.
import { create } from 'zustand'
import { getBlockReuseClient } from './client'
import { extractBlock } from './extract'
import type { ExtractInput } from './extract'
import { onBlockOwnerChange } from './owner'
import type { BlockRevision } from './types'

interface BlockReuseStoreState {
  lastExtracted: BlockRevision | null
  extractCustomizeBundle: (input: ExtractInput) => Promise<BlockRevision>
  dismissExtracted: () => void
  reset: () => void
}

export const useBlockReuseStore = create<BlockReuseStoreState>()((set) => ({
  lastExtracted: null,
  extractCustomizeBundle: async (input) => {
    const revision = await extractBlock(getBlockReuseClient(), input)
    set({ lastExtracted: revision })
    return revision
  },
  dismissExtracted: () => set({ lastExtracted: null }),
  reset: () => set({ lastExtracted: null }),
}))

// The offer belongs to the person who extracted the block.
onBlockOwnerChange(() => useBlockReuseStore.getState().reset())
