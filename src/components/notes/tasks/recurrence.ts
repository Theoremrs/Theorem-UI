// SOURCING: none upstream is installed: no RRULE package is in node_modules, and the editor only has to read and write the rule Theorem stores (RFC 5545 FREQ, INTERVAL, BYDAY, UNTIL, COUNT); Theorem computes every next occurrence. Adding `rrule` would replace this file's parser if the rule grows past these parts.

export const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const
export type Frequency = (typeof FREQUENCIES)[number]

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
export type Weekday = (typeof WEEKDAYS)[number]

export type Recurrence = {
  freq: Frequency
  interval: number
  /** Weekly only. */
  days: Weekday[]
  /** A day, `YYYY-MM-DD`; at most one of `until` and `count` is set. */
  until?: string
  count?: number
}

export const defaultRecurrence = (): Recurrence => ({
  freq: 'WEEKLY',
  interval: 1,
  days: [],
})

/** The editor's form of a stored rule; a rule with parts it does not edit is not offered for editing. */
export function parseRule(rule: string): Recurrence | undefined {
  const parts = new Map(
    rule
      .replace(/^RRULE:/i, '')
      .split(';')
      .flatMap((part) => {
        const [key, value] = part.split('=')
        return key && value ? [[key.toUpperCase(), value] as const] : []
      }),
  )
  const freq = parts.get('FREQ') as Frequency | undefined
  if (!freq || !FREQUENCIES.includes(freq)) return undefined
  const known = ['FREQ', 'INTERVAL', 'BYDAY', 'UNTIL', 'COUNT']
  if ([...parts.keys()].some((key) => !known.includes(key))) return undefined
  const days = (parts.get('BYDAY')?.split(',') ?? []).filter(
    (d): d is Weekday => WEEKDAYS.includes(d as Weekday),
  )
  const until = parts.get('UNTIL')
  const count = Number(parts.get('COUNT'))
  return {
    freq,
    interval: Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1),
    days: freq === 'WEEKLY' ? days : [],
    ...(until && /^\d{8}/.test(until)
      ? {
          until: `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}`,
        }
      : {}),
    ...(count > 0 ? { count } : {}),
  }
}

export function buildRule(r: Recurrence): string {
  const parts = [`FREQ=${r.freq}`]
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`)
  if (r.freq === 'WEEKLY' && r.days.length)
    parts.push(`BYDAY=${WEEKDAYS.filter((d) => r.days.includes(d)).join(',')}`)
  if (r.until) parts.push(`UNTIL=${r.until.replaceAll('-', '')}`)
  else if (r.count) parts.push(`COUNT=${r.count}`)
  return parts.join(';')
}

const UNIT: Record<Frequency, string> = {
  DAILY: 'day',
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
}
const DAY_NAME: Record<Weekday, string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun',
}

/** "Every 2 weeks on Mon, Wed until 2027-01-01". */
export function describeRule(r: Recurrence): string {
  const every =
    r.interval > 1
      ? `Every ${r.interval} ${UNIT[r.freq]}s`
      : `Every ${UNIT[r.freq]}`
  const on = r.days.length
    ? ` on ${WEEKDAYS.filter((d) => r.days.includes(d))
        .map((d) => DAY_NAME[d])
        .join(', ')}`
    : ''
  const end = r.until
    ? ` until ${r.until}`
    : r.count
      ? `, ${r.count} times`
      : ''
  return `${every}${on}${end}`
}
