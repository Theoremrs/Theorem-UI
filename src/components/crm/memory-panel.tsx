// SOURCING: the Index's working pane (components/index/index-surface): which panel a memory item opens (./belief-panel, ./discovery-panel, sources/source-panel)
import type { ReactNode } from 'react'
import {
  ASK_ITEM_PREFIX,
  BELIEF_ITEM_PREFIX,
  SOURCE_ITEM_PREFIX,
} from '@/components/index/programs'
import { SourcePanel } from '@/components/sources/source-panel'
import { BeliefPanel } from './belief-panel'
import { DiscoveryPanel } from './discovery-panel'

/** The panel for a belief, a source or a question; nothing for any other item. */
export function memoryPanel(
  item: string,
  onClose: () => void,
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
        onClose={onClose}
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
  const question = after(ASK_ITEM_PREFIX)
  if (question)
    return (
      <DiscoveryPanel
        key={item}
        question={question}
        onClose={onClose}
        className={className}
      />
    )
  return null
}
