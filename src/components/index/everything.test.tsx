import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import {
  buttonNamed,
  click,
  cleanup,
  waitFor,
} from '../../../test/blocks/render'
import { createFixtureServer, fixtureFetch } from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import { enter } from '@/components/crm/memory-test-kit'
import { useExplorations } from '@/components/crm/exploration-store'
import { Everything } from './everything'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

/** The record fixture, with nothing filed beside it. */
function serve() {
  const records = fixtureFetch(createFixtureServer())
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes(
      '/api/index/v1/query',
    )
      ? Response.json({
          schema: 'theorem.index.workspace/1',
          kind: 'items',
          items: [],
          total: 0,
        })
      : records(input, init)) as typeof fetch
}

test('Everything lists records when nothing has been filed, and opens one', async () => {
  serve()
  const opened: string[] = []
  const { container } = await mountAt('/index', () => (
    <Everything
      openId={undefined}
      onOpen={(id) => opened.push(id)}
      onSearch={() => {}}
      collectionName={() => undefined}
    />
  ))
  const commitment = await waitFor(() =>
    buttonNamed(container, 'Send Noor the materials list'),
  )
  expect(container.textContent).not.toContain('Nothing')
  expect(container.textContent).toContain('Person')
  expect(container.textContent).toContain('Commitment')
  await click(commitment)
  expect(opened[0]).toStartWith('record:Commitment/')
})

test('more filed documents than are shown makes the count a floor, and Ask takes the typed search', async () => {
  const records = fixtureFetch(createFixtureServer())
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes(
      '/api/index/v1/query',
    )
      ? Response.json({
          schema: 'theorem.index.workspace/1',
          kind: 'items',
          items: [],
          total: 240,
        })
      : records(input, init)) as typeof fetch
  const { container } = await mountAt('/index', () => (
    <Everything
      openId={undefined}
      onOpen={() => {}}
      onSearch={() => {}}
      collectionName={() => undefined}
    />
  ))
  await waitFor(() => buttonNamed(container, 'Send Noor the materials list'))
  const bar = container.querySelector('[data-crm-region="view-bar"]')!
  expect(bar.textContent).toMatch(/All items· \d+\+/)
  await click(
    container.querySelector('[aria-label="Search items"]') ??
      buttonNamed(container, 'Search')!,
  )
  const field = await waitFor(() =>
    container.querySelector<HTMLInputElement>(
      'input[aria-label="Search items"]',
    ),
  )
  await enter(field, 'glaze')
  await click(container.querySelector('[aria-label="Ask about your history"]')!)
  expect(
    [...Object.values(useExplorations.getState().byId)].map((e) =>
      JSON.stringify(e),
    )[0],
  ).toContain('glaze')
})
