// SOURCING: the platform's Notification API for the desktop notification D12 names, the reminders lib (notes-index/tasks: the route and the Files events feed), ui/button; the field values are the record's own. NP-TASK-06
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { fieldControl } from '@/components/pages/resource-field'
import type { FieldSpec, RecordRow } from '@/components/records/contract'
import { describeError } from '@/lib/theorem/client'
import {
  cancelReminder,
  createReminder,
  followReminders,
  remindersKey,
  useObjectReminders,
} from '@/lib/theorem/notes-index/tasks'
import type { Reminder, ReminderDue } from '@/lib/theorem/notes-index/tasks'
import { cn } from '@/lib/utils'

const LEADS = [
  { label: 'At the time', minutes: 0 },
  { label: '10 minutes before', minutes: 10 },
  { label: '1 hour before', minutes: 60 },
  { label: '1 day before', minutes: 1440 },
] as const

/** The moment a date or date-time value falls on; a bare day is nine in the morning. */
export function momentOf(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value) return undefined
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T09:00:00`)
    : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** The properties of a record a reminder can be set on: dates and times that hold a value. */
export const remindable = (fields: readonly FieldSpec[], row: RecordRow) =>
  fields.filter(
    (f) =>
      (f.field_type.kind === 'timestamp' || f.field_type.kind === 'date') &&
      momentOf(row.values[f.key]),
  )

/** Sets, and cancels, a reminder on one date-time property of one object. */
export function ReminderControl({
  objectId,
  field,
  label,
  value,
}: {
  objectId: string
  field: string
  label: string
  value: unknown
}) {
  const [lead, setLead] = useState<number>(0)
  const queryClient = useQueryClient()
  const existing = useObjectReminders(objectId).data
  const set = existing?.find((r) => r.field === field)
  const setSet = (next: Reminder | undefined) =>
    queryClient.setQueryData<Reminder[]>(remindersKey(objectId), (all = []) => [
      ...all.filter((r) => r.field !== field),
      ...(next ? [next] : []),
    ])
  const [error, setError] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const moment = momentOf(value)
  if (!moment) return null
  const at = new Date(moment.getTime() - lead * 60_000)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-ink-muted">{label}</span>
      {set ? (
        <>
          <span className="tabular-nums">
            {new Date(set.at).toLocaleString()}
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await cancelReminder(set.id)
                setSet(undefined)
              })
            }
          >
            Cancel reminder
          </Button>
        </>
      ) : (
        <>
          <select
            aria-label={`Remind for ${label}`}
            className={cn(fieldControl, 'w-40')}
            value={lead}
            onChange={(e) => setLead(Number(e.target.value))}
          >
            {LEADS.map((l) => (
              <option key={l.minutes} value={l.minutes}>
                {l.label}
              </option>
            ))}
          </select>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (
                  typeof Notification !== 'undefined' &&
                  Notification.permission === 'default'
                )
                  void Notification.requestPermission()
                setSet(
                  await createReminder({
                    object_id: objectId,
                    field,
                    at: at.toISOString(),
                  }),
                )
              })
            }
          >
            Remind me
          </Button>
        </>
      )}
      {error != null && (
        <span role="alert" className="text-xs wrap-anywhere text-error-ink">
          {describeError(error)}
        </span>
      )}
    </div>
  )
}

/**
 * Shows a desktop notification for each `reminder.due` that arrives on the
 * Files events feed while the app is open. Mounted once, with the daily host.
 */
export function useReminderNotices(show: (due: ReminderDue) => void = notify) {
  useEffect(() => {
    const stop = new AbortController()
    void followReminders(show, stop.signal)
    return () => stop.abort()
  }, [show])
}

function notify(due: ReminderDue) {
  if (typeof Notification === 'undefined') return
  if (Notification.permission !== 'granted') return
  new Notification('Reminder', {
    body: due.field ? `${due.field}: ${due.at}` : due.at,
    tag: `${due.object_id}:${due.field}`,
  })
}
