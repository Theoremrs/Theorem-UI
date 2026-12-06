// SOURCING: date-fns (the day an mtime falls on, a day's key), the periodic client's day keys (lib/theorem/notes-index/periodic); Files entries come from the SDK's files().entries
import { format } from 'date-fns'
import { dayKey, dayOf } from '@/lib/theorem/notes-index/periodic'
import type { Theorem } from '@/lib/theorem/client'

type Entry = Pick<Theorem.FilesEntry, 'path' | 'mtimeMs' | 'document' | 'kind'>

const DAILY = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/

/** The day a daily note's path names (`Daily/2026-11-12.md`), if it names one. */
export const dayOfPath = (path: string) => DAILY.exec(path)?.[1]

/** What a month shows: the days that have a note, by day key. */
export function dailyNotes<T extends Entry>(entries: readonly T[]) {
  const days = new Map<string, T>()
  for (const entry of entries) {
    const day = dayOfPath(entry.path)
    if (day && entry.kind === 'file') days.set(day, entry)
  }
  return days
}

/** The notes written or changed on a day: what a day's list shows besides its own note. */
export function editedOn<T extends Entry>(entries: readonly T[], day: string) {
  return entries
    .filter(
      (entry) =>
        entry.kind === 'file' &&
        entry.path.endsWith('.md') &&
        !dayOfPath(entry.path) &&
        dayKey(new Date(Number(entry.mtimeMs))) === day,
    )
    .sort((a, b) => Number(b.mtimeMs) - Number(a.mtimeMs))
}

/** A note's path as its name: `Projects/Plan.md` is `Plan`. */
export const nameOfPath = (path: string) =>
  (path.split('/').pop() ?? path).replace(/\.md$/, '')

/** The dates that have a note, as local dates, for the month's marked days. */
export const markedDays = (days: ReadonlyMap<string, unknown>) =>
  [...days.keys()].map(dayOf)

export const longDay = (day: string) => format(dayOf(day), 'EEEE, MMMM d')
