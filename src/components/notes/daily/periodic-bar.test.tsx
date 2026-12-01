// SOURCING: none — bun:test over happy-dom with the repo's render helpers; the bar shows the day's tasks, so it renders under a QueryClient with installFakeTheorem behind fetch
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { installFakeTheorem } from '@/stories/fake-theorem'
import { cleanup, render } from '../../../../test/blocks/render'
import { dayKey, periodKey } from '@/lib/theorem/notes-index/periodic'
import type { Period } from '@/lib/theorem/notes-index/periodic'
import { PeriodicBar } from './periodic-bar'

let restore: () => void
beforeEach(() => {
  restore = installFakeTheorem({})
})
afterEach(async () => {
  await cleanup()
  restore()
})

async function bar(title: string) {
  const opened: Array<[Period, Date]> = []
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = await render(
    <QueryClientProvider client={client}>
      <PeriodicBar title={title} open={(p, d) => opened.push([p, d])} />
    </QueryClientProvider>,
  )
  const press = (name: string) =>
    act(async () =>
      [...view.container.querySelectorAll('button')]
        .find((b) => b.textContent === name)!
        .click(),
    )
  return { opened, press, view }
}

test('Previous and Next step a daily note by a day', async () => {
  const { opened, press } = await bar('2026-11-29')
  await press('Previous')
  await press('Next')
  expect(opened.map(([p, d]) => [p, dayKey(d)])).toEqual([
    ['day', '2026-11-28'],
    ['day', '2026-11-30'],
  ])
})

test('Week and Month open the periods holding the day', async () => {
  const { opened, press } = await bar('2026-11-29')
  await press('Week')
  await press('Week')
  await press('Month')
  expect(opened.map(([p, d]) => periodKey(p, d))).toEqual([
    '2026-W48',
    '2026-W48',
    '2026-11',
  ])
})

test('a note that is not a period has no bar', async () => {
  const { view } = await bar('Meeting notes')
  expect(view.container.querySelector('nav')).toBeNull()
})
