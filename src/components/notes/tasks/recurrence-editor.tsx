// SOURCING: the repo's own field control classes (pages/resource-field fieldControl) on native select and input, ui/button for the toggles; the rule's parts and the log's shape are the contract's (recurrence RRULE, occurrences, skip_occurrence). NP-TASK-05
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { fieldControl } from '@/components/pages/resource-field'
import type { ObjectType } from '@/components/records/contract'
import { describeError } from '@/lib/theorem/client'
import {
  useCompleteTask,
  useSkipOccurrence,
} from '@/lib/theorem/notes-index/tasks'
import type { Occurrence, TaskView } from '@/lib/theorem/notes-index/tasks'
import { cn } from '@/lib/utils'
import {
  buildRule,
  defaultRecurrence,
  describeRule,
  FREQUENCIES,
  parseRule,
  WEEKDAYS,
} from './recurrence'
import type { Frequency, Recurrence } from './recurrence'

const FREQUENCY_LABEL: Record<Frequency, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  YEARLY: 'Yearly',
}

/**
 * Edits a task's repeat rule. `value` is the stored RRULE string, `onChange`
 * gets the new one, or undefined when the repeat is removed. A rule with
 * parts this editor does not model is shown as it is, to be replaced or removed.
 */
export function RecurrenceEditor({
  value,
  onChange,
}: {
  value?: string
  onChange: (rule: string | undefined) => void
}) {
  const parsed = value ? parseRule(value) : undefined
  const [draft, setDraft] = useState<Recurrence | undefined>(parsed)
  const set = (patch: Partial<Recurrence>) => {
    const next = { ...(draft ?? defaultRecurrence()), ...patch }
    setDraft(next)
    onChange(buildRule(next))
  }
  if (value && !parsed)
    return (
      <div className="flex items-center gap-2 text-sm">
        <code className="min-w-0 flex-1 truncate">{value}</code>
        <Button size="xs" variant="ghost" onClick={() => onChange(undefined)}>
          Remove repeat
        </Button>
      </div>
    )
  if (!draft)
    return (
      <Button
        size="xs"
        variant="ghost"
        className="self-start"
        onClick={() => set({})}
      >
        Repeat
      </Button>
    )
  return (
    <div className="flex flex-col gap-2" aria-label="Repeat">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Frequency"
          className={cn(fieldControl, 'w-28')}
          value={draft.freq}
          onChange={(e) => set({ freq: e.target.value as Frequency })}
        >
          {FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABEL[f]}
            </option>
          ))}
        </select>
        <input
          type="number"
          min={1}
          aria-label="Every"
          className={cn(fieldControl, 'w-16')}
          value={draft.interval}
          onChange={(e) =>
            set({ interval: Math.max(1, Number(e.target.value) || 1) })
          }
        />
        <select
          aria-label="Ends"
          className={cn(fieldControl, 'w-28')}
          value={draft.until ? 'until' : draft.count ? 'count' : 'never'}
          onChange={(e) =>
            set({
              until: e.target.value === 'until' ? '' : undefined,
              count: e.target.value === 'count' ? 10 : undefined,
            })
          }
        >
          <option value="never">Never ends</option>
          <option value="until">Ends on</option>
          <option value="count">Ends after</option>
        </select>
        {draft.until !== undefined && (
          <input
            type="date"
            aria-label="Ends on"
            className={cn(fieldControl, 'w-36')}
            value={draft.until}
            onChange={(e) => set({ until: e.target.value || undefined })}
          />
        )}
        {draft.count !== undefined && (
          <input
            type="number"
            min={1}
            aria-label="Occurrences"
            className={cn(fieldControl, 'w-16')}
            value={draft.count}
            onChange={(e) =>
              set({ count: Math.max(1, Number(e.target.value) || 1) })
            }
          />
        )}
      </div>
      {draft.freq === 'WEEKLY' && (
        <div role="group" aria-label="On" className="flex gap-1">
          {WEEKDAYS.map((day) => (
            <Button
              key={day}
              size="xs"
              variant={draft.days.includes(day) ? 'secondary' : 'ghost'}
              aria-pressed={draft.days.includes(day)}
              onClick={() =>
                set({
                  days: draft.days.includes(day)
                    ? draft.days.filter((d) => d !== day)
                    : [...draft.days, day],
                })
              }
            >
              {day[0]}
              {day[1]!.toLowerCase()}
            </Button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 text-xs text-ink-muted">
        <span>{describeRule(draft)}</span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setDraft(undefined)
            onChange(undefined)
          }}
        >
          Remove repeat
        </Button>
      </div>
    </div>
  )
}

const OUTCOME: Record<Occurrence['outcome'], string> = {
  done: 'Done',
  skipped: 'Skipped',
  excused: 'Excused',
}

/** What a recurring task has been through, newest first, with the current one's verbs. */
export function OccurrenceLog({
  task,
  type,
}: {
  task: TaskView
  type: ObjectType
}) {
  const complete = useCompleteTask(type)
  const skip = useSkipOccurrence(type)
  const error = complete.error ?? skip.error
  return (
    <section aria-label="Occurrences" className="flex flex-col gap-1.5">
      {task.date && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-ink-muted">Next {task.date}</span>
          <Button
            size="xs"
            variant="ghost"
            disabled={complete.isPending}
            onClick={() => complete.mutate({ id: task.id })}
          >
            Complete
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={skip.isPending}
            onClick={() => skip.mutate({ id: task.id, outcome: 'skipped' })}
          >
            Skip
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={skip.isPending}
            onClick={() => skip.mutate({ id: task.id, outcome: 'excused' })}
          >
            Excuse
          </Button>
        </div>
      )}
      <ul aria-label="Occurrence log" className="flex flex-col text-sm">
        {[...task.occurrences].reverse().map((o, i) => (
          <li key={`${o.date}:${i}`} className="flex gap-2 py-0.5">
            <span className="tabular-nums">{o.date}</span>
            <span className="text-ink-muted">{OUTCOME[o.outcome]}</span>
          </li>
        ))}
      </ul>
      {error != null && (
        <p role="alert" className="text-sm wrap-anywhere text-error-ink">
          {describeError(error)}
        </p>
      )}
    </section>
  )
}
