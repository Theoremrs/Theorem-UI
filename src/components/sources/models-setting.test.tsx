import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { cleanup, click, waitFor } from '../../../test/blocks/render'
import { mountWithRouter, problem, stubTheorem } from '../crm/memory-test-kit'
import { ModelsSetting } from './models-setting'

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

const SETTINGS = '/api/memory/v1/settings'
const waiting = { id: 'a1', label: 'Summaries of new imports', waitingSince: '2026-12-20T00:00:00Z' }
const toggle = (root: ParentNode) => root.querySelector<HTMLElement>('[role="switch"]')!

test('A6: the models switch is the server’s, and what waits is listed before any chat', async () => {
  let off = true
  const seen = stubTheorem(({ url, method, body }) => {
    if (url.pathname !== SETTINGS) return undefined
    if (method === 'PUT') off = body!.generativeModelsDisabled as boolean
    return { generativeModelsDisabled: off, pendingAnalyses: off ? [waiting] : [] }
  })
  const { container } = await mountWithRouter(() => <ModelsSetting />)
  await waitFor(() => toggle(container).getAttribute('aria-checked') === 'true')
  expect(container.textContent).toContain('Summaries of new imports')

  await click(toggle(container))
  await waitFor(() => toggle(container).getAttribute('aria-checked') === 'false')
  expect(container.textContent).not.toContain('Summaries of new imports')
  expect(seen.find((r) => r.method === 'PUT')!.body).toEqual({ generativeModelsDisabled: false })
  expect(window.localStorage.getItem('theorem.generative-models')).toBeNull()
})

test('A6: a save that fails says so and leaves the switch as the server has it', async () => {
  stubTheorem(({ url, method }) =>
    url.pathname !== SETTINGS
      ? undefined
      : method === 'PUT'
        ? problem(503, 'Settings store is down')
        : { generativeModelsDisabled: false, pendingAnalyses: [] },
  )
  const { container } = await mountWithRouter(() => <ModelsSetting />)
  await waitFor(() => !toggle(container).hasAttribute('data-disabled'))
  await click(toggle(container))
  await waitFor(() => container.textContent.includes('Settings store is down'))
  expect(toggle(container).getAttribute('aria-checked')).toBe('false')
})

test('A6: a server that cannot say keeps the switch off the person’s hands', async () => {
  stubTheorem(({ url }) =>
    url.pathname === SETTINGS ? problem(404, 'No route') : undefined,
  )
  const { container } = await mountWithRouter(() => <ModelsSetting />)
  await waitFor(() => container.querySelector('[role="alert"]'))
  expect(toggle(container).hasAttribute('data-disabled')).toBe(true)
})
