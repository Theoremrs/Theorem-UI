// SOURCING: date-fns (the calendar arithmetic: ISO weeks, month starts, day steps), theoremJson (lib/theorem/passthrough) for the two Files routes the SDK does not cover yet, mutate (lib/theorem/client) for CSRF and the Idempotency-Key. Contract: docs/plans/notes-port/contracts.md, "Daily, weekly and monthly notes".
import {
  addDays,
  addMonths,
  addWeeks,
  format,
  getISOWeek,
  getISOWeekYear,
  parseISO,
  setISOWeek,
  setISOWeekYear,
  startOfISOWeek,
} from 'date-fns'
import { mutate } from '@/lib/theorem/client'
import { theoremJson } from '@/lib/theorem/passthrough'

export type Period = 'day' | 'week' | 'month'

/** What `POST /periodic` answers: the note for the period, and whether this call made it. */
export type PeriodicNote = {
  path: string
  entry_id: string
  document_id: string
  created: boolean
}

const PERIODIC = '/api/files/v1/periodic'

/** A calendar day as the contract writes it, in the person's own time zone. */
export const dayKey = (date: Date) => format(date, 'yyyy-MM-dd')

/** A day key as a local date (parseISO reads a bare date as local midnight). */
export const dayOf = (key: string) => parseISO(key)

/**
 * The key a period is known by: the day, the ISO week (`2026-W48`) or the
 * month (`2026-11`). It is the Idempotency-Key's tail, so opening a period
 * twice, from two devices or two clicks, is one request to Theorem.
 */
export function periodKey(period: Period, date: Date) {
  if (period === 'day') return dayKey(date)
  if (period === 'week')
    return `${getISOWeekYear(date)}-W${String(getISOWeek(date)).padStart(2, '0')}`
  return format(date, 'yyyy-MM')
}

/**
 * Which period a note's title names, and a date inside it, when the title is
 * written in the default formats (`YYYY-MM-DD`, `YYYY-Www`, `YYYY-MM`).
 */
export function periodOfTitle(
  title: string,
): { period: Period; date: Date } | undefined {
  const text = title.trim()
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (day) {
    const date = dayOf(text)
    return Number.isNaN(date.getTime()) || dayKey(date) !== text
      ? undefined
      : { period: 'day', date }
  }
  const week = /^(\d{4})-W(\d{2})$/.exec(text)
  if (week) {
    const date = startOfISOWeek(
      setISOWeek(setISOWeekYear(new Date(2000, 5, 15), +week[1]!), +week[2]!),
    )
    return periodKey('week', date) === text
      ? { period: 'week', date }
      : undefined
  }
  const month = /^(\d{4})-(\d{2})$/.exec(text)
  if (month && +month[2]! >= 1 && +month[2]! <= 12)
    return { period: 'month', date: new Date(+month[1]!, +month[2]! - 1, 1) }
  return undefined
}

/** The period before (`-1`) or after (`1`) the one holding `date`. */
export function stepPeriod(period: Period, date: Date, by: 1 | -1) {
  if (period === 'day') return addDays(date, by)
  if (period === 'week') return addWeeks(date, by)
  return addMonths(date, by)
}

/** Opens the note for a period, which Theorem creates the first time. */
export function openPeriodic(period: Period, date: Date) {
  return mutate((headers) =>
    theoremJson<PeriodicNote>(PERIODIC, {
      method: 'POST',
      headers: {
        ...headers,
        'Idempotency-Key': `periodic:${period}:${periodKey(period, date)}`,
      },
      body: { period, date: dayKey(date) },
    }),
  )
}

/** Appends blocks to a day's note, which Theorem creates first if it is not there. */
export function appendToPeriodic(markdown: string, date: Date = new Date()) {
  return mutate((headers) =>
    theoremJson<PeriodicNote>(`${PERIODIC}/appends`, {
      method: 'POST',
      headers,
      body: { period: 'day', date: dayKey(date), markdown },
    }),
  )
}
