// SOURCING: ui/textarea (the class editor's own text control), the class editor's checkbox row style, lib/theorem/notes-index/ai (the setting's shape and who filled a value, read from the record's saved changes as the record page reads them), crm/model actorName
import { actorName } from '@/components/crm/model'
import type { FieldSpec } from '@/components/records/contract'
import { Textarea } from '@/components/ui/textarea'
import {
  agentFillsOf,
  useFilledBy,
  withAgentFills,
} from '@/lib/theorem/notes-index/ai'

/** A field's "the agent fills this" switch, and its instructions when it is on. */
export function AgentFillsControl({
  field,
  onChange,
}: {
  field: FieldSpec
  onChange: (field: FieldSpec) => void
}) {
  const fills = agentFillsOf(field)
  return (
    <span className="flex items-center gap-2">
      <label className="flex items-center gap-1 text-xs text-ink-muted">
        <input
          type="checkbox"
          checked={!!fills}
          onChange={(event) =>
            onChange(
              withAgentFills(
                field,
                event.target.checked
                  ? { instructions: fills?.instructions ?? '' }
                  : undefined,
              ),
            )
          }
        />
        Agent fills
      </label>
      {fills && (
        <Textarea
          rows={1}
          value={fills.instructions}
          aria-label={`Instructions for ${field.label}`}
          onChange={(event) =>
            onChange(
              withAgentFills(field, { instructions: event.target.value }),
            )
          }
          className="min-h-7 w-56 text-xs"
        />
      )}
    </span>
  )
}

/**
 * Who filled a field's value, beside the value: shown for a field the agent
 * fills, from the actor on the record's last change to it.
 */
export function FilledByMark({
  recordId,
  field,
}: {
  recordId: string
  field: FieldSpec
}) {
  const fills = !!agentFillsOf(field)
  const filled = useFilledBy(recordId, field.key, fills)
  if (!fills || !filled.data) return null
  return (
    <span
      data-filled-by={filled.data.agent ? 'agent' : 'person'}
      className="shrink-0 ps-2 text-xs text-ink-faint"
    >
      {filled.data.agent ? 'Filled by the agent' : actorName(filled.data.actor)}
    </span>
  )
}
