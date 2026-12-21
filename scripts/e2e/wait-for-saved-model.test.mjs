import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { waitForSavedModel } from './wait-for-saved-model.mjs'

const model = 'fixture/scripted'

function fixture(read, status = 200) {
  let requests = 0
  let disposed = 0
  return {
    page: {
      url: () => 'http://localhost:3142/chat',
      request: {
        async get(url, options) {
          assert.equal(url, 'http://localhost:3142/api/chat/v1/preferences')
          assert.equal(options.maxRedirects, 0)
          assert.ok(options.timeout > 0)
          const defaultModel = await read(++requests)
          return {
            ok: () => status === 200,
            status: () => status,
            json: async () => ({ defaultModel }),
            dispose: async () => { disposed++ },
          }
        },
      },
    },
    counts: () => [requests, disposed],
  }
}

test('waits for delayed readback of the exact model', async () => {
  const { page, counts } = fixture(async (request) => {
    await delay(10)
    return [null, 'fixture/other', model][request - 1]
  })
  await waitForSavedModel(page, model)
  assert.deepEqual(counts(), [3, 3])
})

test('times out when the preference stays unset', async () => {
  const { page, counts } = fixture(() => null)
  await assert.rejects(waitForSavedModel(page, model, { timeout: 40 }), /Timed out/)
  assert.deepEqual(counts(), [1, 1])
})

test('refuses an unauthenticated readback', async () => {
  const { page, counts } = fixture(() => null, 401)
  await assert.rejects(waitForSavedModel(page, model), /HTTP 401/)
  assert.deepEqual(counts(), [1, 1])
})
