// SOURCING: none — bun:test over a fake Theorem served through globalThis.fetch (as lib/theorem/preferences-sync.test.tsx does)
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'
import {
  appendToPeriodic,
  dayKey,
  openPeriodic,
  periodKey,
  periodOfTitle,
  stepPeriod,
} from './periodic'

type Seen = { path: string; key: string | null; body: Record<string, unknown> }
let seen: Seen[]
let fetchSpy: ReturnType<typeof spyOn>
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => {
  page.setURL('http://localhost:3000/')
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    const request = new Request(input, init)
    const path = new URL(request.url).pathname
    if (path.endsWith('/bootstrap'))
      return Response.json({ csrfToken: 'csrf', tenantId: 't' })
    const body = (await request.json()) as Record<string, unknown>
    seen.push({ path, key: request.headers.get('Idempotency-Key'), body })
    return Response.json({
      path: `Daily/${String(body.date)}.md`,
      entry_id: 'e1',
      document_id: 'doc:day',
      created: true,
    })
  }) as typeof fetch)
})
afterAll(() => {
  fetchSpy.mockRestore()
  page.setURL('about:blank')
})
beforeEach(() => {
  seen = []
})

const day = (key: string) => new Date(`${key}T12:00:00`)

test('a period has one key, and a day inside it gives it', () => {
  expect(periodKey('day', day('2026-11-29'))).toBe('2026-11-29')
  expect(periodKey('week', day('2026-11-29'))).toBe('2026-W48')
  expect(periodKey('week', day('2026-11-23'))).toBe('2026-W48')
  expect(periodKey('month', day('2026-11-29'))).toBe('2026-11')
})

test('a title names its period, and anything else names none', () => {
  expect(periodOfTitle('2026-11-29')?.period).toBe('day')
  expect(dayKey(periodOfTitle('2026-11-29')!.date)).toBe('2026-11-29')
  expect(periodOfTitle('2026-W48')?.period).toBe('week')
  expect(periodKey('week', periodOfTitle('2026-W48')!.date)).toBe('2026-W48')
  expect(periodOfTitle('2026-11')?.period).toBe('month')
  expect(periodOfTitle('2026-13-40')).toBeUndefined()
  expect(periodOfTitle('Meeting notes')).toBeUndefined()
})

test('Previous from 2026-11-29 is 2026-11-28', () => {
  expect(dayKey(stepPeriod('day', day('2026-11-29'), -1))).toBe('2026-11-28')
  expect(periodKey('week', stepPeriod('week', day('2026-11-29'), 1))).toBe(
    '2026-W49',
  )
  expect(periodKey('month', stepPeriod('month', day('2026-01-31'), 1))).toBe(
    '2026-02',
  )
})

test("opening a period posts its date under that period's key, every time", async () => {
  const first = await openPeriodic('day', day('2026-11-29'))
  await openPeriodic('day', day('2026-11-29'))
  expect(first.document_id).toBe('doc:day')
  expect(seen.map((s) => s.path)).toEqual([
    '/api/files/v1/periodic',
    '/api/files/v1/periodic',
  ])
  expect(seen[0]!.body).toEqual({ period: 'day', date: '2026-11-29' })
  expect(seen[0]!.key).toBe('periodic:day:2026-11-29')
  expect(seen[1]!.key).toBe(seen[0]!.key)
})

test('pressing Week twice asks for one week note, and Month for one month note', async () => {
  await openPeriodic('week', day('2026-11-29'))
  await openPeriodic('week', day('2026-11-29'))
  await openPeriodic('month', day('2026-11-29'))
  expect(seen[0]!.key).toBe('periodic:week:2026-W48')
  expect(seen[1]!.key).toBe(seen[0]!.key)
  expect(seen[2]!.key).toBe('periodic:month:2026-11')
})

test('a capture appends its Markdown to the day', async () => {
  await appendToPeriodic('Call Sam', day('2026-11-29'))
  expect(seen[0]!.path).toBe('/api/files/v1/periodic/appends')
  expect(seen[0]!.body).toEqual({
    period: 'day',
    date: '2026-11-29',
    markdown: 'Call Sam',
  })
})
