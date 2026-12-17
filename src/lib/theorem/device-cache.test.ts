import { describe, expect, test } from 'bun:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { QueryKey } from '@tanstack/react-query'
import { createDeviceCache } from './device-cache'
import type { DeviceAccountSlot, KeyValue } from './device-cache'

function memoryKeyValue(): KeyValue & { keys: () => string[] } {
  const map = new Map<string, string>()
  return {
    get: async (key) => map.get(key),
    set: async (key, value) => void map.set(key, value),
    del: async (key) => void map.delete(key),
    entries: async () => [...map.entries()],
    keys: () => [...map.keys()],
  }
}

function memorySlot(initial?: string): DeviceAccountSlot {
  let value = initial
  return { read: () => value, write: (next) => void (value = next) }
}

const until = async (check: () => boolean, ms = 2_000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** One page's visit: a query whose network answer the test releases. */
function visit(
  cache: ReturnType<typeof createDeviceCache>,
  queryKey: QueryKey = ['theorem', 'projects'],
) {
  const client = new QueryClient()
  const detach = cache.attach(client)
  let release!: (value: unknown) => void
  let asked = 0
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () => {
      asked += 1
      return new Promise((resolve) => (release = resolve))
    },
    persister: cache.persister,
    staleTime: Infinity,
  })
  const stop = observer.subscribe(() => {})
  return {
    data: () => observer.getCurrentResult().data,
    asked: () => asked,
    answer: (value: unknown) => release(value),
    close: () => {
      stop()
      detach()
      client.clear()
    },
  }
}

describe('device cache (files-namespace F5, L2)', () => {
  test('a reopened page shows the last answer before the network answers, then takes the network answer', async () => {
    const kv = memoryKeyValue()
    const cache = createDeviceCache({ keyValue: kv, slot: memorySlot() })
    cache.confirm('tenant-a:alice')
    const first = visit(cache)
    await until(() => first.asked() === 1)
    first.answer(['Inbox'])
    await until(() => kv.keys().length === 1)
    first.close()

    const again = createDeviceCache({
      keyValue: kv,
      slot: memorySlot('tenant-a:alice'),
    })
    const second = visit(again)
    // Painted from the device while the network read is still open.
    await until(() => second.data() !== undefined)
    expect(second.data()).toEqual(['Inbox'])
    // And validated: the network is still asked, even though nothing here is stale.
    await until(() => second.asked() === 1)
    second.answer(['Inbox', 'Research'])
    await until(() => (second.data() as string[]).length === 2)
    expect(second.data()).toEqual(['Inbox', 'Research'])
    second.close()
  })

  test('a validation that fails leaves the device copy on screen and reports the failure', async () => {
    const kv = memoryKeyValue()
    const cache = createDeviceCache({ keyValue: kv, slot: memorySlot() })
    cache.confirm('tenant-a:alice')
    const first = visit(cache)
    await until(() => first.asked() === 1)
    first.answer(['Inbox'])
    await until(() => kv.keys().length === 1)
    first.close()

    const client = new QueryClient()
    const again = createDeviceCache({
      keyValue: kv,
      slot: memorySlot('tenant-a:alice'),
    })
    let asked = 0
    const observer = new QueryObserver<Array<string>>(client, {
      queryKey: ['theorem', 'projects'],
      queryFn: () => {
        asked += 1
        return Promise.reject(new Error('offline'))
      },
      persister: again.persister,
      retry: false,
    })
    const stop = observer.subscribe(() => {})
    await until(() => observer.getCurrentResult().error !== null)
    expect(asked).toBe(1)
    expect(observer.getCurrentResult().data).toEqual(['Inbox'])
    expect(observer.getCurrentResult().error?.message).toBe('offline')
    stop()
    client.clear()
  })

  test("another account's device copy is never shown", async () => {
    const kv = memoryKeyValue()
    const alice = createDeviceCache({ keyValue: kv, slot: memorySlot() })
    alice.confirm('tenant-a:alice')
    const first = visit(alice)
    await until(() => first.asked() === 1)
    first.answer(['Alice private'])
    await until(() => kv.keys().length === 1)
    first.close()

    // The device last answered for bob: alice's copy is not read under him.
    const bob = createDeviceCache({
      keyValue: kv,
      slot: memorySlot('tenant-a:bob'),
    })
    const second = visit(bob)
    await until(() => second.asked() === 1)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(second.data()).toBeUndefined()
    second.close()

    // Nobody remembered (signed out): nothing is shown before the session answers.
    const nobody = createDeviceCache({ keyValue: kv, slot: memorySlot() })
    const third = visit(nobody)
    await until(() => third.asked() === 1)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(third.data()).toBeUndefined()
    third.close()
  })

  test('an answer is kept under the account the session confirmed, not the one the device guessed', async () => {
    const kv = memoryKeyValue()
    const cache = createDeviceCache({
      keyValue: kv,
      slot: memorySlot('tenant-a:alice'),
    })
    const page = visit(cache)
    await until(() => page.asked() === 1)
    page.answer(['Bob project'])
    await new Promise((resolve) => setTimeout(resolve, 30))
    // Not confirmed yet: nothing is written under the guess.
    expect(kv.keys()).toEqual([])
    cache.confirm('tenant-a:bob')
    await until(() => kv.keys().length === 1)
    expect(kv.keys()[0]).toContain('tenant-a:bob')
    expect(kv.keys()[0]).not.toContain('tenant-a:alice')
    page.close()
  })

  test("a session for another account drops what was shown from the device's guess", async () => {
    const kv = memoryKeyValue()
    const alice = createDeviceCache({ keyValue: kv, slot: memorySlot() })
    alice.confirm('tenant-a:alice')
    const first = visit(alice)
    await until(() => first.asked() === 1)
    first.answer(['Alice private'])
    await until(() => kv.keys().length === 1)
    first.close()

    const slot = memorySlot('tenant-a:alice')
    const cache = createDeviceCache({ keyValue: kv, slot })
    const page = visit(cache)
    await until(() => page.data() !== undefined)
    expect(page.data()).toEqual(['Alice private'])
    // The session answers for bob: alice's copy leaves the screen at once.
    cache.confirm('tenant-a:bob')
    await until(() => page.data() === undefined)
    expect(slot.read()).toBe('tenant-a:bob')
    // And bob's own answer is read from the network, not from alice's copy.
    await until(() => page.asked() === 2)
    page.answer(['Bob project'])
    await until(() => page.data() !== undefined)
    expect(page.data()).toEqual(['Bob project'])
    page.close()
  })

  test('forgetting the account stops reads and writes on this device', async () => {
    const kv = memoryKeyValue()
    const slot = memorySlot()
    const cache = createDeviceCache({ keyValue: kv, slot })
    cache.confirm('tenant-a:alice')
    expect(slot.read()).toBe('tenant-a:alice')
    cache.forget()
    expect(slot.read()).toBeUndefined()
    const page = visit(cache)
    await until(() => page.asked() === 1)
    page.answer(['After sign-out'])
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(kv.keys()).toEqual([])
    page.close()
  })
})
