// SOURCING: the ported Twenty Tag for a source's state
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

export type SourceCommand =
  | 'sync'
  | 'pause'
  | 'resume'
  | 'disconnect'
  | 'stop_using'
  | 'remove_imported_data'

/** What can still be done to a source: one being erased takes no more orders. */
export const COMMANDS: Record<SourceStatus, ReadonlySet<SourceCommand>> = {
  active: new Set(['sync', 'pause', 'disconnect', 'stop_using', 'remove_imported_data']),
  error: new Set(['sync', 'pause', 'disconnect', 'stop_using', 'remove_imported_data']),
  paused: new Set(['resume', 'disconnect', 'stop_using', 'remove_imported_data']),
  disconnected: new Set(['stop_using', 'remove_imported_data']),
  stopped: new Set(['remove_imported_data']),
  erasing: new Set(),
}

export function SourceStatusTag({ status }: { status: SourceStatus }) {
  const { label, tone } = STATUS[status]
  return <Tag tone={tone}>{label}</Tag>
}

