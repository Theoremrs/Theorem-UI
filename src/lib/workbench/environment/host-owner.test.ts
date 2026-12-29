// SOURCING: none — bun:test over the one owner of automatic requests to a workspace host, with its
// clock, its chance and the tab's visibility in the test's hands.
import { describe, expect, spyOn, test } from 'bun:test'
import {
  ANSWER_WITHIN_MS,
  AUTOMATIC_RETRY_WINDOW_MS,
  createHostOwner,
  createHourlyAllowance,
  MAX_AUTOMATIC_RETRIES,
  MAX_AUTOMATIC_RETRIES_PER_HOUR,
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
  const create = (given: HostOwnerOptions = {}) =>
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
        ...given,
      },
    )
  return {
    /** The time its clock shows. */
    get now() {
      return now
    },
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
    /** The computer sleeps: the time goes by, and what came due meanwhile runs on waking. */
    sleep(ms: number) {
      now += ms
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
const DAY = 24 * HOUR
/** The most requests that left in any stretch of `ms`. */
const mostIn = (ms: number, asks: number[]) =>
  Math.max(
    ...asks.map(
      (from) => asks.filter((at) => at >= from && at < from + ms).length,
    ),
  )

describe('the first allowance', () => {
  test('asks at once, then three more times, and then leaves the host alone', async () => {
    const here = owner(() => unavailable())
    const host = here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual([0, 1_000, 6_000, 21_000])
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
    expect(here.asks).toEqual([0, 1_000, 6_000])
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
    [0, [0, 800, 4_800, 16_800]],
    [1, [0, 1_200, 7_200, 25_200]],
  ])('with chance at %d it asks at %p', async (random, at) => {
    const here = owner(() => unavailable(), { random })
    here.create()
    await here.pass(HOUR)
    expect(here.asks).toEqual(at)
    expect(here.asks.at(-1)!).toBeLessThan(AUTOMATIC_RETRY_WINDOW_MS)
  })

  test.each([0, 0.5, 1])(
    'a host that restarts in twelve seconds is found by the retries alone, with chance at %d',
    async (random) => {
      let back = 0
      const here = owner(() => (here.now < back ? unavailable() : undefined), {
        random,
      })
      const host = here.create()
      await here.pass(HOUR)
      back = here.now + 12_000
      const from = here.asks.length
      host.lost(unavailable())
      await here.pass(AUTOMATIC_RETRY_WINDOW_MS)
      expect(host.state).toBe('up')
      expect(here.asks.length - from).toBe(MAX_AUTOMATIC_RETRIES)
    },
  )

  test('pages that open again by themselves arrive over a whole second; what a person asked for is sent at once', async () => {
    const arrivals: number[] = []
    for (const random of [0, 0.25, 0.5, 0.999]) {
      const here = owner(() => undefined, { random })
      here.create({ byItself: true })
      await here.pass(1_000)
      expect(here.asks).toHaveLength(1)
      arrivals.push(here.asks[0]!)
      const asked = owner(() => undefined, { random })
      asked.create()
      await asked.settle()
      expect(asked.asks).toEqual([0])
    }
    expect(arrivals).toEqual([0, 250, 500, 999])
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

  test.each([
    ['no seconds', '0'],
    ['seconds gone by', '-5'],
    ['a date gone by', at(-9_000)],
    ['this very moment', at(0)],
  ])(
    'that names %s is no wait to keep: the usual ones hold',
    async (_, value) => {
      const here = owner(() => unavailable({ 'retry-after': value }))
      here.create()
      await here.pass(HOUR)
      expect(here.asks).toEqual([0, 1_000, 6_000, 21_000])
    },
  )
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
    expect(here.asks).toEqual([0, HOUR + 1_000, HOUR + 6_000, HOUR + 21_000])
  })
})

describe('a computer that sleeps during a wait', () => {
  test('goes on with the tries it had left, so one on waking before the network is back is not the last', async () => {
    const network = { back: false }
    const here = owner((call) =>
      call && network.back ? undefined : unavailable(),
    )
    const host = here.create()
    await here.pass(2_000)
    expect(here.asks).toEqual([0, 1_000])
    here.sleep(HOUR)
    await here.pass(0)
    // On waking, a second into the five it was waiting for, with the network not there yet.
    expect(here.asks).toEqual([0, 1_000, HOUR + 2_000])
    expect(host.state).toBe('waiting')
    network.back = true
    await here.pass(15_000)
    expect(here.asks).toEqual([0, 1_000, HOUR + 2_000, HOUR + 17_000])
    expect(host.state).toBe('up')
  })

  test('does not bring forward a Retry-After that has not run out', async () => {
    const here = owner((call) =>
      call ? undefined : unavailable({ 'retry-after': '20' }),
    )
    here.create()
    await here.pass(5_000)
    here.sleep(10_000)
    await here.pass(4_999)
    expect(here.asks).toEqual([0])
    await here.pass(1)
    expect(here.asks).toEqual([0, 20_000])
  })
})

describe('a host that goes away again', () => {
  test('and answers at once each time is working: every loss is mended, and it is not left alone', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    await here.settle()
    const losses = MAX_AUTOMATIC_RETRIES_PER_HOUR
    for (let loss = 0; loss < losses; loss += 1) {
      await here.pass(60_000)
      host.lost(unavailable())
      await here.pass(1_000)
      expect(host.state).toBe('up')
    }
    expect(here.asks).toHaveLength(1 + losses)
    expect(host.recovered).toBe(false)
  })

  test('has its three retries for each loss', async () => {
    const down = { now: false }
    const here = owner(() => (down.now ? unavailable() : undefined))
    const host = here.create()
    for (let loss = 1; loss <= 3; loss += 1) {
      await here.pass(60_000)
      down.now = true
      host.lost(unavailable())
      await here.pass(12_000)
      down.now = false
      await here.pass(18_000)
      expect(host.state).toBe('up')
      expect(here.asks).toHaveLength(1 + loss * MAX_AUTOMATIC_RETRIES)
    }
  })

  test.each([1, 1_000, 10_000, 60_000, 119_000, 5 * 60_000])(
    'all day, each time it has been up for %d ms, stays within three retries in thirty seconds and thirty in an hour',
    async (up) => {
      const here = owner(() => undefined, { random: 0 })
      const host = here.create()
      await here.settle()
      for (let spent = 0; spent < DAY; spent += up + 800) {
        await here.pass(up)
        host.lost(unavailable())
        if (host.state === 'stopped') break
        await here.pass(800)
      }
      await here.pass(HOUR)
      const retried = here.asks.slice(1)
      expect(mostIn(AUTOMATIC_RETRY_WINDOW_MS, retried)).toBeLessThanOrEqual(
        MAX_AUTOMATIC_RETRIES,
      )
      expect(mostIn(HOUR, retried)).toBeLessThanOrEqual(
        MAX_AUTOMATIC_RETRIES_PER_HOUR,
      )
      // Only one that is hardly ever up is left to a person.
      expect(host.state).toBe(up < 2 * 60_000 - 800 ? 'stopped' : 'up')
    },
  )

  test('one hour holds for every owner that shares it, the first try of one the page made by itself included', async () => {
    const down = { now: false }
    const here = owner(() => (down.now ? unavailable() : undefined))
    const hour = createHourlyAllowance(() => here.now)
    // A person's own first try is not one of them.
    const first = here.create({ hour })
    await here.settle()
    for (let loss = 0; loss < MAX_AUTOMATIC_RETRIES_PER_HOUR - 2; loss += 1) {
      first.lost(unavailable())
      await here.pass(31_000)
    }
    expect(first.state).toBe('up')
    expect(here.asks).toHaveLength(MAX_AUTOMATIC_RETRIES_PER_HOUR - 1)

    // One try is left after the page has opened another, and two of them want it.
    const second = here.create({ hour, byItself: true })
    await here.pass(1_000)
    first.lost(unavailable())
    second.lost(unavailable())
    await here.pass(MAX_AUTOMATIC_RETRIES * 31_000)
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES_PER_HOUR)
    expect([first.state, second.state].sort()).toEqual(['stopped', 'up'])

    // With none left, the page sends nothing for a third; what a person does still goes out.
    const third = here.create({ hour, byItself: true })
    await here.pass(60_000)
    expect(third.state).toBe('stopped')
    expect(third.asked).toBe(false)
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES_PER_HOUR)
    third.retryNow()
    await here.settle()
    expect(third.state).toBe('up')
    expect(hour.spent).toBe(false)
  })

  test('counts as recovered once it has been up for ten minutes', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    await here.pass(RECOVERED_AFTER_MS - 1)
    expect(host.recovered).toBe(false)
    await here.pass(1)
    expect(host.recovered).toBe(true)
    host.lost(unavailable())
    expect(host.recovered).toBe(true)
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
      0, 1_000, 6_000, 21_000, 60_000, 61_000, 66_000, 81_000,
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

  test('a person after an hour’s retries are used up: it goes on mending itself', async () => {
    const here = owner(() => undefined)
    const host = here.create()
    await here.settle()
    for (
      let spent = 0;
      spent < HOUR && host.state !== 'stopped';
      spent += 30_000
    ) {
      await here.pass(30_000)
      host.lost(unavailable())
    }
    expect(here.asks).toHaveLength(1 + MAX_AUTOMATIC_RETRIES_PER_HOUR)
    host.retryNow()
    await here.pass(30_000)
    host.lost(unavailable())
    await here.pass(1_000)
    expect(host.state).toBe('up')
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

  test.each([
    ['the twenty seconds the host named', { 'retry-after': '20' }, 20_000],
    ['the spread delay', {}, 1_000],
  ])(
    'a request that found the workspace closed does not cut short %s, and hears how the try after it went',
    async (_, headers: Record<string, string>, wait) => {
      const down = { now: false }
      const here = owner(() => (down.now ? unavailable(headers) : undefined))
      const host = here.create()
      await here.pass(60_000)
      down.now = true
      host.lost(unavailable(headers))
      const heard: string[] = []
      for (let request = 0; request < 5; request += 1) {
        await here.pass(wait / 10)
        host.askAgain(new Error('closed')).then(
          () => heard.push('open'),
          () => heard.push('refused'),
        )
      }
      expect(here.states.at(-1)).toMatchObject({ state: 'waiting' })
      expect(here.asks).toEqual([0])
      down.now = false
      await here.pass(wait / 2 - 1)
      expect(here.asks).toEqual([0])
      expect(heard).toEqual([])
      await here.pass(1)
      expect(here.asks).toEqual([0, 60_000 + wait])
      expect(heard).toEqual(Array(5).fill('open'))
      expect(here.timers).toBe(0)
    },
  )

  test('a request that waits for a try that fails is refused with that failure', async () => {
    const here = owner(() => unavailable({ 'retry-after': '20' }))
    const host = here.create()
    await here.pass(5_000)
    const heard = host
      .askAgain(new Error('closed'))
      .catch((error: Error) => error.message)
    await here.pass(15_000)
    expect(await heard).toBe('down')
    expect(here.asks).toEqual([0, 20_000])
    expect(here.timers).toBe(0)
  })

  test.each([
    ['a host that takes the request and never answers', false],
    ['a tab that stays hidden', true],
  ])('a request does not wait for ever on %s', async (_, hidden) => {
    const here = owner((call) => (call ? new Promise(() => {}) : undefined))
    const host = here.create()
    await here.settle()
    await here.setHidden(hidden)
    let heard: string | undefined
    host.askAgain(new Error('closed')).catch((error: Error) => {
      heard = error.message
    })
    await here.pass(ANSWER_WITHIN_MS - 1)
    expect(heard).toBeUndefined()
    await here.pass(1)
    expect(heard).toBe('closed')
    expect(here.timers).toBe(0)
    expect(here.asks).toHaveLength(hidden ? 1 : 2)
  })
})

test.each([false, true])(
  'let go of while it waits, it asks nothing more and refuses who waits, with the tab hidden: %p',
  async (hidden) => {
    const here = owner(() => unavailable())
    const host = here.create()
    await here.settle()
    await here.setHidden(hidden)
    expect(host.state).toBe('waiting')
    const waiting = host
      .askAgain(new Error('closed'))
      .catch((error: Error) => error.name)
    host.dispose()
    expect(await waiting).toBe('AbortError')
    expect(here.timers).toBe(0)
    expect(here.watching).toBe(false)
    await here.setHidden(false)
    await here.pass(HOUR)
    expect(here.asks).toEqual([0])
  },
)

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
