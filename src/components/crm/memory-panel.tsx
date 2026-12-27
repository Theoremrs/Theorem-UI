// SOURCING: the Index's working pane (components/index/index-surface): which panel a memory item opens (./belief-panel, ./discovery-panel, sources/source-panel)
import type { ReactNode } from 'react'
import {
  ASK_ITEM_PREFIX,
  BELIEF_ITEM_PREFIX,
  SOURCE_ITEM_PREFIX,
} from '@/components/index/programs'
import { SourcePanel } from '@/components/sources/source-panel'
import { BeliefPanel, beliefHeldKey } from './belief-panel'
import { DiscoveryPanel } from './discovery-panel'
import { useExplorations } from './exploration-store'
import { release } from './held-state'
import { takePreviewBehind } from './navigation'

/** Whether the id names a belief, a source or a question. */
export const isMemoryItem = (item: string) =>
  [BELIEF_ITEM_PREFIX, SOURCE_ITEM_PREFIX, ASK_ITEM_PREFIX].some((prefix) =>
    item.startsWith(prefix),
  )

/** The panel for a belief, a source or a question; nothing for any other item. */
export function memoryPanel(
  item: string,
  onClose: () => void,
  onOpen: (item: string) => void,
  className?: string,
): ReactNode {
  const after = (prefix: string) =>
    item.startsWith(prefix) ? item.slice(prefix.length) : undefined
  const belief = after(BELIEF_ITEM_PREFIX)
  if (belief)
    return (
      <BeliefPanel
        key={item}
        issueKey={belief}
        onClose={() => {
          release(beliefHeldKey(belief))
          const behind = takePreviewBehind()
          if (behind) onOpen(behind)
          else onClose()
        }}
        className={className}
      />
    )
  const source = after(SOURCE_ITEM_PREFIX)
  if (source)
    return (
      <SourcePanel
        key={item}
        connectionId={source}
        onClose={onClose}
        className={className}
      />
    )
  const exploration = after(ASK_ITEM_PREFIX)
  if (exploration)
    return (
      <DiscoveryPanel
        key={item}
        explorationId={exploration}
        onClose={() => {
          useExplorations.getState().forget(exploration)
          onClose()
        }}
        className={className}
      />
    )
  return null
}
