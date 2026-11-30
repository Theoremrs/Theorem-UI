// SOURCING: the app's Calendar (data-table/ui/calendar, a shadcn wrapper of react-day-picker) for the month, @tanstack/react-query over the SDK's files().entries and files().backlinks for what a month and a day hold, date-fns for the day arithmetic. The day list is this pane's own: Capacities' day view (docs.capacities.io/reference/dates-and-daily-notes), a day's note, what was edited that day, and what refers to the day.
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Calendar } from '@/components/data-table/ui/calendar'
import { useOpenObject } from '@/components/objects/object-actions'
import { theorem } from '@/lib/theorem/client'
import { dayKey } from '@/lib/theorem/notes-index/periodic'
import {
  dailyNotes,
  dayOfPath,
  editedOn,
  longDay,
  markedDays,
  nameOfPath,
} from './calendar-model'
import { useOpenPeriodic } from './use-periodic'

const SCHEMA = 'theorem-files/1'

const row =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-(--notes-row) focus-visible:outline-2 focus-visible:outline-focus'

/**
 * The calendar tool: a month with the days that have a daily note marked, and
 * under it the chosen day's note, the notes edited that day, and the notes
 * that refer to the day. Choosing a day opens its note, making it first.
 */
export function CalendarPane({
  openDay,
  openNote,
  today = new Date(),
}: {
  openDay: (date: Date) => void
  openNote: (documentId: string) => void
  /** The day the month opens on. */
  today?: Date
}) {
  const [month, setMonth] = useState(today)
  const [chosen, setChosen] = useState(today)
  const day = dayKey(chosen)
  const entries = useQuery({
    queryKey: ['theorem', 'notes', 'calendar'],
    queryFn: async () =>
      (await theorem().files.entries({ schema: SCHEMA })).entries,
    staleTime: 10_000,
  })
  const all = entries.data ?? []
  const days = dailyNotes(all)
  const dayNote = days.get(day)
  const references = useQuery({
    queryKey: ['theorem', 'notes', 'calendar', 'references', dayNote?.path],
    enabled: dayNote !== undefined,
    queryFn: async () =>
      (
        await theorem().files.backlinks({
          schema: SCHEMA,
          path: dayNote!.path,
        })
      ).links,
  })
  const edited = editedOn(all, day)
  const refs = (references.data ?? []).filter(
    (link) => dayOfPath(link.from) === undefined,
  )
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <Calendar
        mode="single"
        selected={chosen}
        month={month}
        onMonthChange={setMonth}
        onDayClick={(date) => {
          setChosen(date)
          openDay(date)
        }}
        modifiers={{ hasNote: markedDays(days) }}
        modifiersClassNames={{
          hasNote:
            '[&_button]:font-semibold [&_button]:underline [&_button]:decoration-2 [&_button]:underline-offset-4',
        }}
        className="mx-auto"
      />
      <section aria-label={longDay(day)} className="px-3 pb-4">
        <h3 className="px-2 pb-1 text-xs font-medium text-ink-faint">
          {longDay(day)}
        </h3>
        <ul>
          {dayNote?.document && (
            <li>
              <button
                type="button"
                className={row}
                onClick={() => openNote(dayNote.document!.documentId)}
              >
                {nameOfPath(dayNote.path)}
              </button>
            </li>
          )}
          {edited.map(
            (entry) =>
              entry.document && (
                <li key={entry.path}>
                  <button
                    type="button"
                    className={row}
                    onClick={() => openNote(entry.document!.documentId)}
                  >
                    {nameOfPath(entry.path)}
                  </button>
                </li>
              ),
          )}
        </ul>
        {refs.length > 0 && (
          <>
            <h4 className="px-2 pt-3 pb-1 text-xs font-medium text-ink-faint">
              References
            </h4>
            <ul aria-label="References">
              {refs.map((link) => {
                const documentId = all.find((e) => e.path === link.from)
                  ?.document?.documentId
                return (
                  <li key={`${link.from}:${link.line}`}>
                    <button
                      type="button"
                      className={row}
                      disabled={!documentId}
                      onClick={() => documentId && openNote(documentId)}
                    >
                      {nameOfPath(link.from)}
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>
    </div>
  )
}

/** The calendar as a tool pane: days open through Theorem, notes through the workspace. */
export function CalendarTool() {
  const openPeriodic = useOpenPeriodic()
  const openObject = useOpenObject()
  return (
    <CalendarPane
      openDay={(date) => void openPeriodic('day', date)}
      openNote={(documentId) => openObject(documentId)}
    />
  )
}
