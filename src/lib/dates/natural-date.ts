// SOURCING: chrono-node (natural-language date parsing, given a reference instant and a UTC offset) and date-fns (formatting), with Intl for the person's IANA time zone, which neither library resolves on its own.
//
// "in 3 days at 5pm" and "next friday" become a date and time in the person's
// time zone, and a day note's title is that date in the vault's title format.
import { parse as parseText } from 'chrono-node'
import { format } from 'date-fns'

/** The person's IANA time zone, from the browser. */
export const localTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone

/** The parts of `instant` on the wall clock of `timeZone`. */
function wallParts(instant: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(instant)
      .map((part) => [part.type, Number(part.value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>
  return parts
}

/**
 * A local Date whose fields read as the wall clock of `timeZone` at `instant`,
 * so date-fns formats the person's day, not the machine's.
 */
export function wallClock(instant: Date, timeZone = localTimeZone()) {
  const p = wallParts(instant, timeZone)
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
}

/** Minutes `timeZone` is ahead of UTC at `instant`. */
export function offsetMinutes(instant: Date, timeZone = localTimeZone()) {
  const p = wallParts(instant, timeZone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round(
    (asUtc - Math.floor(instant.getTime() / 1000) * 1000) / 60_000,
  )
}

export type NaturalDate = {
  /** The words that made the date, as typed. */
  text: string
  /** The moment meant. */
  instant: Date
  /** `yyyy-MM-dd` in the person's time zone. */
  date: string
  /** `HH:mm` when the words named a time, else undefined. */
  time?: string
  /** Date and time with the zone's offset, such as `2026-12-04T17:00:00-05:00`. */
  iso: string
}

const pad = (n: number) => String(Math.abs(n)).padStart(2, '0')

/**
 * Reads the first date in `text`. Without a named time, a date means that
 * day at noon, so a zone's offset never moves it to a neighbouring day.
 */
export function parseNaturalDate(
  text: string,
  { now = new Date(), timeZone = localTimeZone() } = {},
): NaturalDate | undefined {
  const [result] = parseText(
    text,
    { instant: now, timezone: offsetMinutes(now, timeZone) },
    { forwardDate: true },
  )
  if (!result) return undefined
  const instant = result.date()
  const wall = wallClock(instant, timeZone)
  const timed = result.start.isCertain('hour')
  const offset = offsetMinutes(instant, timeZone)
  return {
    text: result.text,
    instant,
    date: format(wall, 'yyyy-MM-dd'),
    ...(timed && { time: format(wall, 'HH:mm') }),
    iso: `${format(wall, "yyyy-MM-dd'T'HH:mm:ss")}${offset < 0 ? '-' : '+'}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`,
  }
}

/** Moment-style tokens (the day note format a vault stores) in date-fns' spelling. */
const TOKENS: Array<[RegExp, string]> = [
  [/YYYY/g, 'yyyy'],
  [/YY/g, 'yy'],
  [/DDDD/g, 'D'],
  [/DD/g, 'dd'],
  [/(?<![dD])D(?![dD])/g, 'd'],
  [/dddd/g, 'EEEE'],
  [/ddd/g, 'EEE'],
]

/** A vault's day format, such as `YYYY-MM-DD`, as date-fns writes it. */
export const dateFnsFormat = (momentFormat: string) =>
  TOKENS.reduce((out, [token, to]) => out.replace(token, to), momentFormat)

/** The title of the day note for `date`, in the vault's format. */
export const dayTitle = (
  instant: Date,
  momentFormat = 'YYYY-MM-DD',
  timeZone = localTimeZone(),
) => format(wallClock(instant, timeZone), dateFnsFormat(momentFormat))

/** How a parsed date reads in a suggestion list: `Fri, Dec 4`, plus the time when named. */
export const readableDate = (parsed: NaturalDate, timeZone = localTimeZone()) =>
  format(
    wallClock(parsed.instant, timeZone),
    parsed.time ? 'EEE, MMM d, h:mm a' : 'EEE, MMM d',
  )
