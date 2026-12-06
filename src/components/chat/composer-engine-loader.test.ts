import { expect, test } from 'bun:test'
import { loadOnceUntilFailure } from './composer-engine-loader'

test('a successful load is shared by every caller', async () => {
  let calls = 0
  const load = loadOnceUntilFailure(() => {
    calls += 1
    return Promise.resolve('engine')
  })
  expect(await load()).toBe('engine')
  expect(await load()).toBe('engine')
  expect(calls).toBe(1)
})

test('a failed load is not cached, so the next caller tries again', async () => {
  let calls = 0
  const load = loadOnceUntilFailure(() => {
    calls += 1
    return calls === 1
      ? Promise.reject(new Error('chunk gone after a deploy'))
      : Promise.resolve('engine')
  })
  await expect(load()).rejects.toThrow('chunk gone after a deploy')
  expect(await load()).toBe('engine')
  expect(calls).toBe(2)
})
