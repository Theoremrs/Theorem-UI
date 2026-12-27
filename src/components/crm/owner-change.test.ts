import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { bootstrap } from '@/lib/theorem/client'
import { stubTheorem } from './memory-test-kit'
import { useExplorations } from './exploration-store'
import { hold, releaseAll, useHeld } from './held-state'
import { render, cleanup } from '../../../test/blocks/render'
import { createElement } from 'react'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
const realFetch = window.fetch

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
  releaseAll()
  useExplorations.setState({ byId: {} })
})

function signedInAs(principal: () => string) {
  stubTheorem(() => undefined)
  const stubbed = window.fetch
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input instanceof Request ? input.url : input).includes('/bootstrap')
      ? Promise.resolve(
          Response.json({
            schema: 'theorem.chat.bootstrap.v1',
            csrfToken: 'c',
            tenantId: 't1',
            principalId: principal(),
          }),
        )
      : stubbed(input, init)) as typeof fetch
}

function Shown() {
  const [value] = useHeld('owner-test', 'nothing')
  return createElement('output', null, value)
}

test('switching straight to another account keeps none of the last one’s questions or open work', async () => {
  let principal = 'p1'
  signedInAs(() => principal)
  await bootstrap(true)
  useExplorations.getState().start('Which project changed my mind?')
  hold('owner-test', 'half-typed comparison')

  // The same person, signed in again, keeps it.
  await bootstrap(true)
  expect(Object.keys(useExplorations.getState().byId)).toHaveLength(1)

  principal = 'p2'
  await bootstrap(true)
  expect(useExplorations.getState().byId).toEqual({})
  const { container } = await render(createElement(Shown))
  expect(container.textContent).toBe('nothing')
})
