// SOURCING: the page editor's own saved layout. Removing a block module removes
// its placement, and only that, once the removal is saved: leaving the page or
// discarding the draft removes nothing.
import { useEffect, useRef } from 'react'
import { getBlockReuseClient } from '@/lib/blocks/reuse/client'
import {
  releasePlacement,
  removedBlockModules,
} from '@/lib/blocks/reuse/placements'
import type { LayoutData } from '@/lib/modules/contract'

export function useReleaseRemovedBlocks(path: string, saved: LayoutData) {
  const before = useRef({ path, saved })
  useEffect(() => {
    const previous = before.current
    before.current = { path, saved }
    if (previous.path !== path || previous.saved === saved) return
    for (const { module, instanceId } of removedBlockModules(
      previous.saved,
      saved,
    ))
      void releasePlacement(
        getBlockReuseClient(),
        instanceId,
        path,
        module,
      ).catch((error: unknown) => {
        // The page saved; a placement left behind shows nothing and is
        // replaced if the module comes back.
        console.warn('A removed block module kept its placement.', error)
      })
  }, [path, saved])
}
