import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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

test('waits through an early final timer without another read', () => {
  // Isolate built-in timer and clock replacements from the other tests.
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { syncBuiltinESMExports } from 'node:module'
    import { performance } from 'node:perf_hooks'
    import timers from 'node:timers/promises'

    let now = 0
    let reads = 0
    let disposals = 0
    const sleeps = []
    Object.defineProperty(performance, 'now', { value: () => now })
    timers.setTimeout = async (ms) => {
      sleeps.push(ms)
      now += sleeps.length === 1 ? ms - 1 : ms
    }
    syncBuiltinESMExports()

    const { waitForSavedModel } = await import(process.argv[1])
    const page = {
      url: () => 'http://localhost/',
      request: {
        async get() {
          reads++
          return {
            ok: () => true,
            json: async () => ({ defaultModel: null }),
            dispose: async () => { disposals++ },
          }
        },
      },
    }
    await assert.rejects(waitForSavedModel(page, 'fixture/scripted', { timeout: 40 }), /Timed out/)
    assert.ok(now >= 40)
    assert.deepEqual(sleeps, [40, 1])
    assert.deepEqual([reads, disposals], [1, 1])
  `, new URL('./wait-for-saved-model.mjs', import.meta.url).href], { timeout: 5000 })
})
