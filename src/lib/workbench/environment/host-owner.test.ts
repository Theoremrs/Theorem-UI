// SOURCING: none — bun:test over the one owner of automatic requests to a workspace host, with its
// clock, its chance and the tab's visibility in the test's hands.
import { describe, expect, spyOn, test } from 'bun:test'
import {
  AUTOMATIC_RETRY_WINDOW_MS,
  createHostOwner,
  MAX_AUTOMATIC_RETRIES,
  RECOVERED_AFTER_MS,
} from './host-owner'
import type { HostOwnerOptions, HostState } from './host-owner'

const unavailable = (headers: Record<string, string> = {}) =>
  Object.assign(new Error('down'), {
    statusCode: 503,
    rawResponse: { headers: new Headers(headers) },
  })
const refused = (statusCode: number) =>
  Object.assign(new Error('refused'), { statusCode })

/** An owner over a host that answers as `host` says, on a clock that only moves when it is told to. */
function owner(
  host: (call: number) => unknown,
  {
    random = 0.5,
    takes = 0,
    ...options
  }: HostOwnerOptions & { random?: number; takes?: number } = {},
) {
  let now = 1_000_000
  let nextId = 1
  const timers = new Map<number, { at: number; run: () => void }>()
  let hidden = false
  let onVisibility: ((hidden: boolean) => void) | undefined
  const asks: number[] = []
  const aborted: boolean[] = []
  const states: HostState[] = []
  const start = now
  const settle = async () => {
    for (let round = 0; round < 6; round += 1) await Promise.resolve()
  }
  const clock = {
    now: () => now,
    setTimeout(run: () => void, ms: number) {
      timers.set(nextId, { at: now + ms, run })
      return nextId++ as unknown as ReturnType<typeof setTimeout>
    },
    clearTimeout(id: ReturnType<typeof setTimeout>) {
      timers.delete(id as unknown as number)
    },
    random: () => random,
  }
  const create = () =>
    createHostOwner(
      async (signal) => {
        const call = asks.push(now - start) - 1
        signal.addEventListener('abort', () => (aborted[call] = true))
        if (takes)
          await new Promise<void>((resolve) => clock.setTimeout(resolve, takes))
        const answer = host(call)
        if (answer instanceof Promise) await answer
        else if (answer) throw answer
      },
      (state) => states.push(state),
      {
        clock,
        visibility: {
          isHidden: () => hidden,
          subscribe(listener) {
            onVisibility = listener
            return () => (onVisibility = undefined)
          },
        },
        ...options,
      },
    )
  return {
    asks,
    aborted,
    states,
    create,
    settle,
    get timers() {
      return timers.size
    },
    get watching() {
      return onVisibility !== undefined
    },
    async setHidden(next: boolean) {
      hidden = next
      onVisibility?.(next)
      await settle()
    },
    async pass(ms: number) {
      const until = now + ms
      await settle()
      for (;;) {
        const due = [...timers].filter(([, { at }]) => at <= until)
        if (!due.length) break
        const [id, timer] = due.reduce((a, b) => (b[1].at < a[1].at ? b : a))
        timers.delete(id)
        now = Math.max(now, timer.at)
        timer.run()
        await settle()
      }
      now = until
      await settle()
    },
  }
}

const HOUR = 60 * 60_000

describe('the first allowance', () => {
  test('asks at once, then three more times, and then leaves the host alone', async () => {
    const here = owner(() => unavailable())
    const host = here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual([0, 1_000, 3_500, 9_500])
    expect(here.states.map(({ state }) => state)).toEqual([
      ...Array(MAX_AUTOMATIC_RETRIES).fill(['trying', 'waiting']).flat(),
      'trying',
      'stopped',
    ])
    expect(host.state).toBe('stopped')
    expect(here.timers).toBe(0)
    expect(here.watching).toBe(false)
  })

  test('stops trying once it answers', async () => {
    const here = owner((call) => (call < 2 ? unavailable() : undefined))
    const host = here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual([0, 1_000, 3_500])
    expect(host.state).toBe('up')
  })

  test('ends with its thirty seconds even when fewer retries were made', async () => {
    const here = owner(() => unavailable(), { takes: 14_000 })
    here.create()
    await here.pass(HOUR)
    // 14 s, 1 s, 14 s: what is left is less than the next wait.
    expect(here.asks).toEqual([0, 15_000])
    expect(here.asks.at(-1)!).toBeLessThan(AUTOMATIC_RETRY_WINDOW_MS)
  })

  test.each([401, 403, 404, 501])(
    'asks a host that answers %d once',
    async (status) => {
      const here = owner(() => refused(status))
      const host = here.create()
      await here.pass(HOUR)
      expect(here.asks).toEqual([0])
      expect(host.state).toBe('stopped')
    },
  )
})

describe('the spread of the delays', () => {
  test.each([
    [0, [0, 800, 2_800, 7_600]],
    [1, [0, 1_200, 4_200, 11_400]],
  ])('with chance at %d it asks at %p', async (random, at) => {
    const here = owner(() => unavailable(), { random })
    here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual(at)
  })

  test('two pages that lose one host together do not return together', async () => {
    const chance = [0.1, 0.9]
    const spy = spyOn(Math, 'random').mockImplementation(() => chance.shift()!)
    const waits: number[] = []
    try {
      for (let page = 0; page < 2; page += 1) {
        const owned = createHostOwner(
          () => Promise.reject(unavailable()),
          (state) => {
            if (state.state === 'waiting') waits.push(state.retryInMs)
          },
        )
        for (let round = 0; round < 6; round += 1) await Promise.resolve()
        owned.dispose()
      }
    } finally {
      spy.mockRestore()
    }
    expect(waits).toEqual([840, 1_160])
  })
})

describe('Retry-After', () => {
  const at = (ms: number) => new Date(1_000_000 + ms).toUTCString()
  test.each([
    ['seconds, inside the window', '7', [0, 7_000]],
    ['a date, inside the window', at(9_000), [0, 9_000]],
    ['seconds, beyond the window', '31', [0]],
    ['seconds, far beyond the window', '3600', [0]],
    ['a date, beyond the window', at(HOUR), [0]],
  ])('as %s', async (_, value, expected) => {
    const here = owner((call) =>
      call === 0 ? unavailable({ 'retry-after': value }) : undefined,
    )
    here.create()
    await here.pass(2 * HOUR)
    expect(here.asks).toEqual(expected)
  })

  test('inside the window counts against it, so a host that keeps saying it is not asked past the window', async () => {
    const here = owner(() => unavailable({ 'retry-after': '20' }))
    here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual([0, 20_000])
  })
})

describe('a hidden tab', () => {
  test('that was hidden from the start asks once it is shown', async () => {
    const here = owner(() => undefined)
    await here.setHidden(true)
    const host = here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual([])
    expect(host.asked).toBe(false)
    await here.setHidden(false)
    expect(here.asks).toEqual([HOUR])
    expect(host.state).toBe('up')
  })

  test('a failure that arrives while it is hidden starts no timer, and waits its whole delay once shown', async () => {
    let fail!: (error: unknown) => void
    const here = owner((call) =>
      call === 0 ? new Promise((_, reject) => (fail = reject)) : undefined,
    )
    here.create()
    await here.settle()
    await here.setHidden(true)
    fail(unavailable())
    await here.settle()
    expect(here.states.at(-1)).toMatchObject({ state: 'waiting' })
    expect(here.timers).toBe(0)
    await here.pass(HOUR)
    expect(here.asks).toEqual([0])
    await here.setHidden(false)
    expect(here.timers).toBe(1)
    await here.pass(999)
    expect(here.asks).toEqual([0])
    await here.pass(1)
    expect(here.asks).toEqual([0, HOUR + 1_000])
  })

  test('hidden part way through a wait, it waits only the rest once shown, and hidden time is not spent', async () => {
    const here = owner(() => unavailable())
    here.create()
    await here.pass(400)
    await here.setHidden(true)
    expect(here.timers).toBe(0)
    await here.pass(HOUR)
    await here.setHidden(false)
    await here.pass(HOUR)
    expect(here.asks).toEqual([0, HOUR + 1_000, HOUR + 3_500, HOUR + 9_500])
  })
})

describe('a host that goes away again', () => {
  test('before it has recovered goes on spending the same allowance', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    await here.settle()
    for (let loss = 0; loss < 10; loss += 1) {
      await here.pass(60_000)
      host.lost(unavailable())
    }
    await here.pass(HOUR)
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES)
    expect(host.state).toBe('stopped')
    expect(host.recovered).toBe(false)
  })

  test('after it has recovered starts a fresh allowance', async () => {
    const down = { now: false }
    const here = owner(() => (down.now ? unavailable() : undefined))
    const host = here.create()
    await here.pass(RECOVERED_AFTER_MS - 1)
    expect(host.recovered).toBe(false)
    await here.pass(1)
    expect(host.recovered).toBe(true)
    down.now = true
    host.lost(unavailable())
    await here.pass(5_000)
    down.now = false
    await here.pass(10_000)
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES)
    expect(host.state).toBe('up')
  })

  test('all day, never up long enough to recover, costs the first allowance and no more', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    const day = 24 * HOUR
    for (let spent = 0; spent < day; spent += 30_000) {
      await here.pass(30_000)
      host.lost(unavailable())
    }
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES)
  })
})

describe('asked by someone', () => {
  test('a person after it stopped: asked at once, with three retries again', async () => {
    const here = owner(() => unavailable())
    const host = here.create()
    await here.pass(60_000)
    host.retryNow()
    await here.pass(HOUR)
    expect(here.asks).toEqual([
      0, 1_000, 3_500, 9_500, 60_000, 61_000, 63_500, 69_500,
    ])
  })

  test('a person while it waits cuts the wait short; while it asks, nothing is asked twice', async () => {
    let answer!: () => void
    const here = owner((call) =>
      call === 0
        ? unavailable()
        : new Promise<void>((resolve) => (answer = resolve)),
    )
    const host = here.create()
    await here.pass(300)
    host.retryNow()
    host.retryNow()
    await here.pass(5_000)
    expect(here.asks).toEqual([0, 300])
    answer()
    await here.settle()
    expect(host.state).toBe('up')
    host.retryNow()
    await here.pass(HOUR)
    expect(here.asks).toEqual([0, 300])
  })

  test('requests that found the workspace closed share one more try, and hear how it went', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    await here.settle()
    const heard = await Promise.all([
      host.askAgain(refused(404)).then(() => 'open'),
      host.askAgain(refused(404)).then(() => 'open'),
    ])
    expect(heard).toEqual(['open', 'open'])
    expect(here.asks).toHaveLength(2)
  })

  test('a workspace closed again and again is opened three more times, and then the request is refused', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    await here.settle()
    const heard: string[] = []
    for (let request = 0; request < 10; request += 1) {
      await host.askAgain(new Error('closed')).then(
        () => heard.push('open'),
        (error: Error) => heard.push(error.message),
      )
    }
    expect(heard).toEqual([
      ...Array<string>(MAX_AUTOMATIC_RETRIES).fill('open'),
      ...Array<string>(10 - MAX_AUTOMATIC_RETRIES).fill('closed'),
    ])
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES)
  })
})

test('let go of, it aborts what it asked, refuses who waits, and leaves nothing running', async () => {
  const here = owner(() => new Promise(() => {}))
  const host = here.create()
  await here.settle()
  const waiting = host
    .askAgain(new Error('closed'))
    .catch((error: Error) => error.name)
  host.dispose()
  expect(await waiting).toBe('AbortError')
  expect(here.aborted).toEqual([true])
  host.retryNow()
  host.lost(unavailable())
  await here.pass(HOUR)
  expect(here.asks).toEqual([0])
  expect(here.timers).toBe(0)
  expect(here.watching).toBe(false)
})
