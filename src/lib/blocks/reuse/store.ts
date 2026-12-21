// SOURCING: Zustand store exposing the live durable `BlockReuseCatalog` for UI
// surfaces (`CustomizeHostBar`, `CustomizeDrawer`, `<BlockPlacementView>`) and
// public agent operations (`blocks.reuse`).
import { create } from 'zustand'
import type { CustomizeArtifactBundle } from '@/lib/customize/contracts'
import {
  BlockReuseCatalog,
  createLocalStorageReuseAdapter,
} from './catalog'
import type { BlockReuseStorageAdapter } from './catalog'
import type { BlockDefinitionRevision } from './types'

interface BlockReuseStoreState {
  catalog: BlockReuseCatalog
  version: number
  activeForTurn: boolean
  lastExtracted: BlockDefinitionRevision | null

  setActiveForTurn: (active: boolean) => void
  extractCustomizeBundle: (input: {
    readonly bundle: CustomizeArtifactBundle
    readonly definitionId?: string
    readonly settingsOverrides?: Readonly<Record<string, unknown>>
    readonly exportedOperations?: ReadonlyArray<string>
  }) => Promise<BlockDefinitionRevision>
  replaceCatalog: (storage?: BlockReuseStorageAdapter) => BlockReuseCatalog
  reset: () => void
}

function createDefaultCatalog(): BlockReuseCatalog {
  return new BlockReuseCatalog({
    storage: createLocalStorageReuseAdapter(),
  })
}

export const useBlockReuseStore = create<BlockReuseStoreState>()(
  (set, get) => ({
    catalog: createDefaultCatalog(),
    version: 0,
    activeForTurn: false,
    lastExtracted: null,

    setActiveForTurn: (active) => set({ activeForTurn: active }),

    extractCustomizeBundle: async (input) => {
      const catalog = get().catalog
      const rev = await catalog.extractFromCustomizeBundle(input)
      set((state) => ({
        version: state.version + 1,
        activeForTurn: true,
        lastExtracted: rev,
      }))
      return rev
    },

    replaceCatalog: (storage) => {
      const next = new BlockReuseCatalog(storage ? { storage } : {})
      set((state) => ({
        catalog: next,
        version: state.version + 1,
        lastExtracted: null,
      }))
      return next
    },

    reset: () => {
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.removeItem('theorem:blocks:reuse:catalog:v1')
        } catch {
          // Ignore storage errors
        }
      }
      set({
        catalog: new BlockReuseCatalog(),
        version: 0,
        activeForTurn: false,
        lastExtracted: null,
      })
    },
  }),
)
