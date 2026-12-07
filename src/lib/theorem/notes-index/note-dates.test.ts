// SOURCING: bun:test over fetchNoteDates, with installFakeTheorem answering the Documents v2 get route with the camelCase summary the server sends
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { fetchNoteDates } from './note-dates'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

test('NP-BLOCK-09: a note\'s dates are the summary\'s createdAt and updatedAt, in milliseconds', async () => {
  const restore = installFakeTheorem({
    'GET /api/documents/v2/documents/:id': () => ({
      summary: { createdAt: 1_767_323_040_000, updatedAt: 1_770_091_500_000 },
    }),
  })
  const dates = await fetchNoteDates('doc-1')
  restore()
  expect(dates.createdAt?.toISOString()).toBe('2026-01-02T03:04:00.000Z')
  expect(dates.updatedAt?.toISOString()).toBe('2026-02-03T04:05:00.000Z')
})
