// SOURCING: bun:test. Supports (unit level, phone side only): MT3-X20 Git mutation concurrency.
import { describe, expect, test } from 'bun:test'
import { createCheckoutScheduler } from './scheduler'

const deferred = () => {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('checkout scheduler', () => {
  test('runs one checkout serially and different checkouts in parallel', async () => {
    const scheduler = createCheckoutScheduler()
    const order: string[] = []
    const first = deferred()
    const a = scheduler.run('repo', 'Commit', async () => {
      order.push('commit start')
      await first.promise
      order.push('commit end')
    })
    const b = scheduler.run('repo', 'Push', async () => {
      order.push('push')
    })
    const other = scheduler.run('other', 'Pull', async () => {
      order.push('other')
    })
    await other
    expect(scheduler.running('repo')).toBe('Commit')
    first.resolve()
    await Promise.all([a, b])
    expect(order).toEqual(['commit start', 'other', 'commit end', 'push'])
    await Promise.resolve()
    expect(scheduler.running('repo')).toBeNull()
  })

  test('a failed task does not block the next one, and its error reaches its caller', async () => {
    const scheduler = createCheckoutScheduler()
    const failing = scheduler.run('repo', 'Commit', async () => {
      throw new Error('stale_head')
    })
    const next = scheduler.run('repo', 'Push', async () => 'pushed')
    await expect(failing).rejects.toThrow('stale_head')
    expect(await next).toBe('pushed')
  })
})
