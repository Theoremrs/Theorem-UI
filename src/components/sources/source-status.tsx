// SOURCING: the ported Twenty Tag for a source's state; @tanstack/react-query onlineManager
import { onlineManager } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { Tag } from '@/components/crm/twenty/tag'
import type { TagTone } from '@/components/crm/twenty/tag'
import type { SourceStatus } from '@/lib/theorem/memory'

const STATUS: Record<SourceStatus, { label: string; tone: TagTone }> = {
  active: { label: 'Active', tone: 'teal' },
  paused: { label: 'Paused', tone: 'ochre' },
  disconnected: { label: 'Disconnected', tone: 'neutral' },
  stopped: { label: 'Stopped', tone: 'ochre' },
  erasing: { label: 'Erasing', tone: 'ochre' },
  error: { label: 'Needs attention', tone: 'error' },
}

/** A source that is paused, cut off or being erased has nothing left to read. */
export const CAN_SYNC: ReadonlySet<SourceStatus> = new Set(['active', 'error'])

export function SourceStatusTag({ status }: { status: SourceStatus }) {
  const { label, tone } = STATUS[status]
  return <Tag tone={tone}>{label}</Tag>
}

/** An offline tab keeps the last answer it had; say that is what it is. */
export const useOnline = () =>
  useSyncExternalStore(
    (changed) => onlineManager.subscribe(changed),
    () => onlineManager.isOnline(),
  )
