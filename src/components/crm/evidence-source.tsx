// SOURCING: @tanstack/react-router Link for a source's chat; useMemoryNavigate (./navigation) for its source connection
import { Link } from '@tanstack/react-router'
import type { EvidenceSource } from '@/lib/theorem/memory'
import { useMemoryNavigate } from './navigation'

export const SOURCE_LINK =
  'rounded-sm font-medium text-ink underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-focus'

/**
 * A way to where evidence came from: its chat, else its source connection.
 * With neither, its name alone.
 */
export function EvidenceSourceLink({ source }: { source: EvidenceSource }) {
  const { openSource } = useMemoryNavigate()
  const { threadId, connectionId, label } = source
  if (threadId)
    return (
      <Link to="/c/$threadId" params={{ threadId }} className={SOURCE_LINK}>
        {label}
      </Link>
    )
  if (connectionId)
    return (
      <button
        type="button"
        className={SOURCE_LINK}
        onClick={() => openSource(connectionId)}
      >
        {label}
      </button>
    )
  return <span>{label}</span>
}
