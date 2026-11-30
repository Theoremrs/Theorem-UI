// SOURCING: bun:test over chrono-node and date-fns through lib/dates/natural-date.
import { expect, test } from 'bun:test'
import {
  dateFnsFormat,
  dayTitle,
  parseNaturalDate,
} from './natural-date'

// Sunday 2026-11-29, 20:00 in New York (01:00 UTC on the 30th).
const NOW = new Date('2026-11-30T01:00:00Z')
const NEW_YORK = 'America/New_York'

test('"in 3 days at 5pm" is the right date and time in the person\'s zone', () => {
  const parsed = parseNaturalDate('in 3 days at 5pm', {
    now: NOW,
    timeZone: NEW_YORK,
  })
  expect(parsed?.date).toBe('2026-12-02')
  expect(parsed?.time).toBe('17:00')
  expect(parsed?.iso).toBe('2026-12-02T17:00:00-05:00')
  expect(parsed?.instant.toISOString()).toBe('2026-12-02T22:00:00.000Z')
})

test('the same words in another zone are another instant', () => {
  const parsed = parseNaturalDate('in 3 days at 5pm', {
    now: NOW,
    timeZone: 'Asia/Tokyo',
  })
  // 10:00 on the 30th in Tokyo.
  expect(parsed?.iso).toBe('2026-12-03T17:00:00+09:00')
})

test('"next friday" names the day, with no time', () => {
  const parsed = parseNaturalDate('next friday', {
    now: NOW,
    timeZone: NEW_YORK,
  })
  expect(parsed?.date).toBe('2026-12-04')
  expect(parsed?.time).toBeUndefined()
})

test('words with no date give nothing', () => {
  expect(parseNaturalDate('Project Alpha', { now: NOW })).toBeUndefined()
})

test('a day note is titled in the vault format', () => {
  const friday = new Date('2026-12-04T17:00:00Z')
  expect(dayTitle(friday, 'YYYY-MM-DD', NEW_YORK)).toBe('2026-12-04')
  expect(dayTitle(friday, 'dddd, MMMM D, YYYY', NEW_YORK)).toBe(
    'Friday, December 4, 2026',
  )
  expect(dateFnsFormat('YYYY-MM-DD')).toBe('yyyy-MM-dd')
})
