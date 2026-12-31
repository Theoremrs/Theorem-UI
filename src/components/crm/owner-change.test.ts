import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import { TheoremError } from '@theoremharness/sdk'
import {
  bootstrap,
  cachedCsrfToken,
  isSignedOut,
  resetSessionBootstrap,
  sessionPageChanged,
  startSessionPage,
} from '@/lib/theorem/client'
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
  resetSessionBootstrap()
  releaseAll()
  useExplorations.setState({ byId: {} })
})

function signedInAs(principal: () => string) {
  let requests = 0
  stubTheorem(() => undefined)
  const stubbed = window.fetch
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input instanceof Request ? input.url : input).includes('/bootstrap')) {
      requests += 1
      return Promise.resolve(
        Response.json({
          schema: 'theorem.chat.bootstrap.v1',
          csrfToken: 'c',
          tenantId: 't1',
          principalId: principal(),
        }),
      )
    }
    return stubbed(input, init)
  }) as typeof fetch
  return () => requests
}

function Shown() {
  const [value] = useHeld('owner-test', 'nothing')
  return createElement('output', null, value)
}

test('switching to another account requires reload and clears the previous account’s questions and open work even if reload is canceled', async () => {
  let reloads = 0
  startSessionPage(() => {
    reloads += 1
  })
  let principal = 'p1'
  const bootstrapRequests = signedInAs(() => principal)
  await bootstrap(true)
  useExplorations.getState().start('Which project changed my mind?')
  hold('owner-test', 'half-typed comparison')

  // Positive control: the same person, signed in again, keeps open work without reloading.
  await bootstrap(true)
  expect(reloads).toBe(0)
  expect(sessionPageChanged()).toBe(false)
  expect(Object.keys(useExplorations.getState().byId)).toHaveLength(1)
  const kept = await render(createElement(Shown))
  expect(kept.container.textContent).toBe('half-typed comparison')
  await cleanup()

  // Verified account switch retires the page, triggers reload, and drops held work immediately.
  principal = 'p2'
  const refused = await bootstrap(true).catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(TheoremError)
  expect(isSignedOut(refused)).toBe(true)
  expect(refused).toMatchObject({
    statusCode: 401,
    message: 'Another account is signed in. Reload this page to continue.',
  })
  expect(reloads).toBe(1)
  expect(sessionPageChanged()).toBe(true)
  expect(cachedCsrfToken()).toBeUndefined()
  expect(useExplorations.getState().byId).toEqual({})
  const { container } = await render(createElement(Shown))
  expect(container.textContent).toBe('nothing')

  // Staying on the retired page refuses further bootstrap checks without extra requests or reloads.
  const requestsAtReload = bootstrapRequests()
  await expect(bootstrap(true)).rejects.toThrow('Reload this page')
  expect(bootstrapRequests()).toBe(requestsAtReload)
  expect(reloads).toBe(1)
})

test('a direct owner change across a fresh page boundary still clears mounted stores', async () => {
  let principal = 'p1'
  signedInAs(() => principal)
  await bootstrap(true)
  useExplorations.getState().start('Which project changed my mind?')
  hold('owner-test', 'half-typed comparison')

  // Simulate a new page document while keeping in-memory stores mounted.
  startSessionPage(() => {
    throw new Error('Reload loop')
  })
  principal = 'p2'
  expect((await bootstrap(true)).principalId).toBe('p2')
  expect(useExplorations.getState().byId).toEqual({})
  const { container } = await render(createElement(Shown))
  expect(container.textContent).toBe('nothing')
})
