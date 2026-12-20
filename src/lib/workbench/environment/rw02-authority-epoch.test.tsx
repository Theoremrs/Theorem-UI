// RustyWeb 3.0 RW02, gates B03 and B04: what an open workspace does when the signed-in session moves on.
// The app's own Code panels run over a fake Theorem: the session, the clock and the page's focus are
// changed from outside, and every count is of a request, stream or socket that left the page.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { openCodePage } from '../../../../test/code-panels'
import type { CodePage } from '../../../../test/code-panels'
import {
  hostUnavailable,
  never,
  notGranted,
  readySession,
} from '../../../../test/theorem-server'
import type { FakeSession } from '../../../../test/theorem-server'
import { bootstrap } from '@/lib/theorem/client'
import { MAX_AUTOMATIC_REKEYS } from '../workspace-runtime'
import { connectEnvironment, connectTerminalHost } from './connect'
import {
  MAX_AUTOMATIC_RETRIES_PER_HOUR,
  RECOVERED_AFTER_MS,
} from './host-owner'
import { op } from './test-host'

const BOOTSTRAP = '/api/chat/v1/bootstrap'
const MINUTES = 60_000
const OPENS_PER_OWNER = 4
/** An opening the page makes by itself comes at a time of its own within this. */
const FIRST_TRY_WITHIN_MS = 1_000

let page: CodePage | undefined
afterEach(async () => {
  await page?.leave()
  page = undefined
})
async function open(...args: Parameters<typeof openCodePage>) {
  page = await openCodePage(...args)
  return page
}

/** Which session each open was sent under, in order. */
const opensOf = ({ server }: CodePage) => server.opens().map(({ csrf }) => csrf)
const opened = (here: CodePage, count: number) =>
  here.clock.until(
    () => here.server.opens().length === count && here.server.lives.length,
    `open ${count}`,
  )
const isAvailable = async (here: CodePage) => {
  const shared = await here.share()
  const { status } = shared.environment.availability
  shared.release()
  return status === 'available'
}
/** Nobody was refused, so no panel may say so. */
const saysNothingOfRefusal = (here: CodePage) =>
  expect(here.text()).not.toMatch(/forbidden|refused|denied|not granted/i)

/** A server whose authority epoch is another one every time the session is read. */
function flap(here: CodePage['server'], from = 1) {
  let epoch = from
  here.intercept = ({ path }) => {
    if (path === BOOTSTRAP)
      here.session = readySession('alice', `epoch:${epoch++}`)
    return undefined
  }
}

describe('RW02 · the same person under a new authority epoch', () => {
  test('every open panel carries on with a new owner, and the old one sends and hears nothing more', async () => {
    const here = await open(readySession('alice', 'epoch:1'), {
      panels: ['left', 'right'],
    })
    const { clock, server } = here
    await opened(here, 1)
    const old = await here.share()
    const heardByOld: unknown[] = []
    const oldLive = old.environment.acquireLive()
    oldLive.on('file.changed', ({ data }) => heardByOld.push(data))
    await clock.until(() => old.environment.liveState === 'open', 'the stream')
    // While it is the owner, an event reaches it: that it hears nothing later is not for want of one.
    server.lives[0]!.send('file.changed', { path: 'before.rs' })
    await clock.until(() => heardByOld.length === 1, 'an event')

    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await opened(here, 2)
    await clock.until(() => server.lives.length === 2, 'the new stream')

    expect(opensOf(here)).toEqual(['csrf:alice:epoch:1', 'csrf:alice:epoch:2'])
    for (const panel of ['left', 'right']) {
      expect(here.runtimeOf(panel)).toBe('acme:alice project-chat epoch:2')
    }
    expect(await isAvailable(here)).toBe(true)
    saysNothingOfRefusal(here)

    // The old owner let go of its stream and socket, and an event already on its way reaches no one.
    expect(server.lives.map(({ aborted }) => aborted)).toEqual([true, false])
    expect(server.sockets.map(({ closed }) => closed)).toEqual([true, false])
    server.lives[0]!.send('file.changed', { path: 'late.rs' })
    await clock.pass(1_000)
    expect(heardByOld).toEqual([{ path: 'before.rs' }])

    // Whoever kept it can send nothing through it, with either credential.
    expect(old.retirement).toMatchObject({
      code: 'authority_changed',
      reopen: true,
    })
    expect(old.environment.headers('late')['X-CSRF-Token']).toBe('')
    const before = server.requests.length
    const late = [
      old.environment.client.remoteWorkspaces.capabilities({
        workspaceId: 'project-chat',
      }),
      old.environment.reopen(),
      old.environment.seat('late.rs'),
      old.terminalHost.list(),
    ]
    for (const attempt of late) {
      expect(
        await Promise.resolve(attempt).then(
          () => 'sent',
          () => 'refused',
        ),
      ).toBe('refused')
    }
    old.environment.retry()
    await clock.pass(1_000)
    expect(server.requests.length).toBe(before)

    // The new owner's stream is the one that delivers now.
    const now = await here.share()
    const heard: unknown[] = []
    now.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heard.push(data))
    server.lives[1]!.send('file.changed', { path: 'after.rs' })
    await clock.until(() => heard.length === 1, 'the new owner’s event')
    expect(heardByOld).toHaveLength(1)
    now.release()
    old.release()
  })

  for (const [what, refusing] of [
    [
      'the session itself says there is no grant',
      { session: { status: 'denied', canOpenWorkspace: false }, opens: 0 },
    ],
    ['the host refuses the open', { session: {}, opens: 1 }],
  ] as const) {
    test(`a grant added after ${what} opens the workspace, with no reload and nothing asked until then`, async () => {
      const here = await open(
        readySession('alice', 'epoch:1', refusing.session),
        {
          prepare: (server) => {
            server.open = notGranted
          },
        },
      )
      const { clock, server } = here
      await clock.until(
        () => server.opens().length === refusing.opens && here.messageIn(),
        'the denial',
      )
      await clock.pass(5 * MINUTES, 5_000)
      expect(server.opens()).toHaveLength(refusing.opens)
      expect(server.lives).toEqual([])
      expect(server.sockets).toEqual([])

      const answered = server.open
      server.open = (workspace) =>
        server.opens().at(-1)!.csrf === 'csrf:alice:epoch:2'
          ? Response.json({ workspace_id: workspace, active: true })
          : answered(workspace)
      server.session = readySession('alice', 'epoch:2')
      // Another tab of the same browser is the one that noticed.
      const otherTab = new BroadcastChannel('theorem-workbench:account')
      otherTab.postMessage({})
      await opened(here, refusing.opens + 1)
      otherTab.close()
      expect(opensOf(here).at(-1)).toBe('csrf:alice:epoch:2')
      expect(await isAvailable(here)).toBe(true)
    })
  }

  test('a host whose credential arrives while it starts is opened, with a budget of its own', async () => {
    const here = await open(
      readySession('alice', 'epoch:1', { status: 'starting' }),
      {
        prepare: (server) => {
          server.open = () => hostUnavailable()
        },
      },
    )
    const { clock, server } = here
    await clock.pass(2 * MINUTES, 1_000)
    expect(opensOf(here)).toEqual(
      Array<string>(OPENS_PER_OWNER).fill('csrf:alice:epoch:1'),
    )

    // Still down under the new epoch: the new owner spends one whole budget and stops as well.
    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await clock.pass(2 * MINUTES, 1_000)
    expect(opensOf(here).slice(OPENS_PER_OWNER)).toEqual(
      Array<string>(OPENS_PER_OWNER).fill('csrf:alice:epoch:2'),
    )
    expect(server.lives).toEqual([])

    server.open = (workspace) =>
      Response.json({ workspace_id: workspace, active: true })
    server.session = readySession('alice', 'epoch:3')
    await here.focus()
    await opened(here, 2 * OPENS_PER_OWNER + 1)
    expect(await isAvailable(here)).toBe(true)
    saysNothingOfRefusal(here)
  })

  test('a new epoch found by a waiting retry opens under a new owner, never under the old one', async () => {
    const here = await open(
      readySession('alice', 'epoch:1', { status: 'starting' }),
      {
        prepare: (server) => {
          server.open = () => hostUnavailable()
        },
      },
    )
    const { clock, server } = here
    await clock.until(() => server.opens().length === 1, 'the first open')
    // The chat read the session again, as it does when a send is refused; no panel was told.
    server.session = readySession('alice', 'epoch:2')
    server.open = (workspace) =>
      Response.json({ workspace_id: workspace, active: true })
    await bootstrap(true)
    await clock.pass(5_000, 50)

    expect(opensOf(here)).toEqual(['csrf:alice:epoch:1', 'csrf:alice:epoch:2'])
    // The first retry, which found it, comes within 1.2 s; the clock is read to a step either side.
    const [first, second] = server.opens()
    expect(second!.at - first!.at).toBeLessThanOrEqual(
      1_200 + FIRST_TRY_WITHIN_MS + 2 * 50,
    )
    expect(here.runtimeOf()).toBe('acme:alice project-chat epoch:2')
    expect(await isAvailable(here)).toBe(true)
    saysNothingOfRefusal(here)
  })

  test('a server that forgot the session’s token is asked once more with a new one, and no one is told they were refused', async () => {
    const tokenRefused = () =>
      Response.json(
        {
          title: 'Refused',
          status: 403,
          code: 'csrf_token_refused',
          detail: 'The chat CSRF token is invalid or expired',
        },
        { status: 403 },
      )
    const here = await open(readySession('alice', 'epoch:1'), {
      prepare: (server) => {
        server.open = (workspace) =>
          server.opens().at(-1)!.csrf === 'csrf:alice:epoch:2'
            ? Response.json({ workspace_id: workspace, active: true })
            : tokenRefused()
        // It restarted with another host credential after the page had read its session.
        server.intercept = ({ path }) => {
          if (path.endsWith('/workspaces')) {
            server.session = readySession('alice', 'epoch:2')
          }
          return undefined
        }
      },
    })
    await opened(here, 2)
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:1', 'csrf:alice:epoch:2'])
    expect(await isAvailable(here)).toBe(true)
    saysNothingOfRefusal(here)

    // One that refuses every token is asked twice, and then left alone.
    here.server.open = tokenRefused
    here.server.session = readySession('alice', 'epoch:3')
    here.server.intercept = undefined
    await here.focus()
    await here.clock.pass(5 * MINUTES, 5_000)
    expect(opensOf(here).slice(2)).toEqual([
      'csrf:alice:epoch:3',
      'csrf:alice:epoch:3',
    ])
  })
})

describe('RW02 · an authority epoch that does not settle', () => {
  test('reopens a fixed number of times, says why it stopped, and opens again when asked', async () => {
    const here = await open(readySession('alice', 'epoch:0'), {
      panels: ['left', 'right'],
      prepare: flap,
    })
    const { clock, server } = here
    await opened(here, 1)
    for (let read = 0; read < 12; read += 1) {
      await here.focus()
      await clock.pass(FIRST_TRY_WITHIN_MS)
    }
    expect(server.opens()).toHaveLength(1 + MAX_AUTOMATIC_REKEYS)
    // Each was a different owner's, sent once.
    expect(new Set(opensOf(here)).size).toBe(1 + MAX_AUTOMATIC_REKEYS)
    for (const panel of ['left', 'right']) {
      expect(here.messageIn(panel)).toBe(
        'Your workspace access was updated while this was open. Try again to reconnect.',
      )
    }
    saysNothingOfRefusal(here)

    // Left alone it stays stopped, with nothing of the last owner's still running.
    await clock.pass(10 * MINUTES, 10_000)
    expect(server.opens()).toHaveLength(1 + MAX_AUTOMATIC_REKEYS)
    expect(server.lives.filter(({ aborted }) => !aborted)).toEqual([])
    expect(server.sockets.filter(({ closed }) => !closed)).toEqual([])

    server.intercept = undefined
    server.session = readySession('alice', 'epoch:settled')
    await here.press('Try again', 'left')
    await opened(here, 2 + MAX_AUTOMATIC_REKEYS)
    expect(opensOf(here).at(-1)).toBe('csrf:alice:epoch:settled')
    expect(here.runtimeOf('left')).toBe('acme:alice project-chat epoch:settled')
    // The other panel waits to be asked too, and then shares that owner.
    expect(here.runtimeOf('right')).toBeUndefined()
    await here.press('Try again', 'right')
    await clock.until(() => here.runtimeOf('right'), 'the other panel')
    expect(server.opens()).toHaveLength(2 + MAX_AUTOMATIC_REKEYS)
  })

  // The same change reaches two pages at one moment; only their chance differs.
  test.each([
    { chance: 0.1, after: 100 },
    { chance: 0.8, after: 800 },
  ])(
    'ends the wait of a Retry-After three times at most, and a page whose chance is $chance asks $after ms after it',
    async ({ chance, after }) => {
      const random = spyOn(Math, 'random').mockReturnValue(chance)
      try {
        const here = await open(readySession('alice', 'epoch:0'), {
          prepare: (server) => {
            server.open = () => hostUnavailable({ 'retry-after': '25' })
          },
        })
        const { clock, server } = here
        await clock.until(() => server.opens().length === 1, 'the first open')
        const changes: number[] = []
        for (let epoch = 1; epoch <= 8; epoch += 1) {
          await clock.pass(2_000, 100)
          server.session = readySession('alice', `epoch:${epoch}`)
          changes.push(Date.now())
          await here.focus()
        }
        await clock.pass(2 * MINUTES, 1_000)
        expect(
          server
            .opens()
            .map(({ at }, index) => index && at - changes[index - 1]!),
        ).toEqual([0, ...Array<number>(MAX_AUTOMATIC_REKEYS).fill(after)])
        expect(here.messageIn()).toBe(
          'Your workspace access was updated while this was open. Try again to reconnect.',
        )
      } finally {
        random.mockRestore()
      }
    },
  )

  test('with the host down as well, costs a fixed number of opens in all', async () => {
    const here = await open(readySession('alice', 'epoch:0'), {
      prepare: (server) => {
        server.open = () => hostUnavailable()
        flap(server)
      },
    })
    for (let read = 0; read < 12; read += 1) {
      await here.clock.pass(MINUTES, 1_000)
      await here.focus()
    }
    expect(here.server.opens()).toHaveLength(
      (1 + MAX_AUTOMATIC_REKEYS) * OPENS_PER_OWNER,
    )
  })

  test('a workspace whose host counts as recovered in between may reopen by itself again', async () => {
    const here = await open(readySession('alice', 'epoch:0'), { prepare: flap })
    const { clock } = here
    await opened(here, 1)
    for (let read = 0; read < MAX_AUTOMATIC_REKEYS; read += 1) {
      await here.focus()
      await opened(here, read + 2)
    }
    await clock.pass(RECOVERED_AFTER_MS, 5_000)
    await here.focus()
    await opened(here, 2 + MAX_AUTOMATIC_REKEYS)
    expect(here.messageIn()).toBeUndefined()
    expect(here.runtimeOf()).toBeDefined()
  })
})

describe('RW02 · the one hour a person has on a page', () => {
  const HOUR = 60 * MINUTES
  /** Every time the page opened the workspace or connected its stream, after the first. */
  const triesOf = ({ server }: CodePage) => {
    const at = server.requests
      .filter(({ path }) => path.endsWith('/live'))
      .map((request) => request.at)
      .slice(1)
    const mostInAnHour = Math.max(
      0,
      ...at.map(
        (last) => at.filter((t) => t <= last && t > last - HOUR).length,
      ),
    )
    return { count: at.length, mostInAnHour }
  }
  /** Cuts the stream, each time once it is back, until the page leaves the host alone. */
  async function cutStream(here: CodePage, times = 60) {
    for (let cut = 0; cut < times && !here.messageIn(); cut += 1) {
      here.server.lives.at(-1)!.end()
      await here.clock.pass(20_000, 1_000)
    }
  }

  test('a new epoch after every ten good minutes brings no other: no hour has more tries, and then it waits for a person', async () => {
    const here = await open(readySession('alice', 'epoch:0'))
    const { clock, server } = here
    await opened(here, 1)
    await clock.until(() => server.lives.length === 1, 'the stream')
    for (let epoch = 1; epoch <= 4; epoch += 1) {
      // Long enough to count as recovered, so the epoch itself may always reopen.
      await clock.pass(RECOVERED_AFTER_MS + 1_000, 5_000)
      await cutStream(here, 10)
      server.session = readySession('alice', `epoch:${epoch}`)
      await here.focus()
      await clock.pass(2_000)
    }
    expect(triesOf(here)).toEqual({
      count: MAX_AUTOMATIC_RETRIES_PER_HOUR,
      mostInAnHour: MAX_AUTOMATIC_RETRIES_PER_HOUR,
    })
    expect(here.messageIn()).toBe(
      'Your workspace access was updated while this was open. Try again to reconnect.',
    )
    // Nothing more, however long it is left and whatever the epoch does.
    for (let epoch = 5; epoch < 10; epoch += 1) {
      server.session = readySession('alice', `epoch:${epoch}`)
      await here.focus()
      await clock.pass(20 * MINUTES, 10_000)
    }
    expect(triesOf(here).count).toBe(MAX_AUTOMATIC_RETRIES_PER_HOUR)

    // A person’s word is not one of the hour's, and starts it over.
    await here.press('Try again')
    await clock.until(() => here.runtimeOf() && !here.messageIn(), 'it back')
    await cutStream(here)
    expect(triesOf(here).count).toBe(2 * MAX_AUTOMATIC_RETRIES_PER_HOUR + 1)
  }, 60_000)

  test('a session that comes and goes while the host is down opens the workspace within it', async () => {
    const here = await open(readySession('alice', 'epoch:1'), {
      prepare: (server) => {
        server.open = () => hostUnavailable()
      },
    })
    const { clock, server } = here
    await clock.pass(MINUTES)
    expect(server.opens()).toHaveLength(OPENS_PER_OWNER)
    for (let turn = 0; turn < 30; turn += 1) {
      server.session = 'signed_out'
      await here.focus()
      await clock.pass(10_000, 1_000)
      server.session = readySession('alice', 'epoch:1')
      await here.focus()
      await clock.pass(40_000, 1_000)
    }
    // The first was the person’s own; every other one the page made by itself.
    expect(server.opens()).toHaveLength(1 + MAX_AUTOMATIC_RETRIES_PER_HOUR)
    expect(here.messageIn()).toBe(
      'The workspace is not available right now. Try again in a moment.',
    )
    server.open = (workspace) =>
      Response.json({ workspace_id: workspace, active: true })
    await here.press('Try again')
    await opened(here, 2 + MAX_AUTOMATIC_RETRIES_PER_HOUR)
    expect(await isAvailable(here)).toBe(true)
  }, 60_000)

  test('another person has their own, and it is nobody’s way to a fresh one', async () => {
    const here = await open(readySession('alice', 'epoch:a'))
    const { clock, server } = here
    await opened(here, 1)
    await clock.until(() => server.lives.length === 1, 'the stream')
    await cutStream(here)
    expect(triesOf(here).count).toBe(MAX_AUTOMATIC_RETRIES_PER_HOUR)

    // Bob asks for the workspace himself, and the page mends it for him as often as it did for Alice.
    server.session = readySession('bob', 'epoch:b')
    await here.focus()
    await clock.pass(5_000)
    expect(triesOf(here).count).toBe(MAX_AUTOMATIC_RETRIES_PER_HOUR)
    await here.press('Try again')
    await clock.until(() => here.runtimeOf() && !here.messageIn(), 'Bob’s')
    await cutStream(here)
    expect(triesOf(here).count).toBe(2 * MAX_AUTOMATIC_RETRIES_PER_HOUR + 1)

    // Alice is back within the hour. She asks by opening a panel: that is sent, and not mended again.
    server.session = readySession('alice', 'epoch:a')
    await bootstrap(true)
    await here.show()
    await here.show('panel')
    await clock.until(() => here.runtimeOf() && !here.messageIn(), 'Alice’s')
    const before = triesOf(here).count
    expect(before).toBe(2 * MAX_AUTOMATIC_RETRIES_PER_HOUR + 2)
    await cutStream(here)
    expect(triesOf(here).count).toBe(before)
  }, 60_000)
})

describe('RW02 · another account, or none', () => {
  test('the workspace stops and waits to be asked: nothing of it is reopened or kept for the new account', async () => {
    const here = await open(readySession('alice', 'epoch:a'), {
      panels: ['left', 'right'],
    })
    const { clock, server } = here
    await opened(here, 1)
    await here.fill('Program', 'alice/secret-tool', 'left')
    const alices = await here.share()
    const heard: unknown[] = []
    alices.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heard.push(data))
    server.lives[0]!.send('file.changed', { path: 'before.rs' })
    await clock.until(() => heard.length === 1, 'an event')

    server.session = readySession('bob', 'epoch:b')
    await here.focus()
    await clock.until(() => here.messageIn('left'), 'why it stopped')
    for (const panel of ['left', 'right']) {
      expect(here.messageIn(panel)).toBe(
        'A different account is signed in now. Try again to open this workspace with that account.',
      )
    }
    for (let minute = 0; minute < 10; minute += 1) {
      await clock.pass(MINUTES, 5_000)
      await here.focus()
    }
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:a'])
    expect(server.lives).toHaveLength(1)
    expect(server.lives[0]!.aborted).toBe(true)
    expect(server.sockets.map(({ closed }) => closed)).toEqual([true])
    server.lives[0]!.send('file.changed', { path: 'late.rs' })
    await clock.pass(1_000)
    expect(heard).toEqual([{ path: 'before.rs' }])
    expect(alices.retirement).toMatchObject({
      code: 'account_changed',
      reopen: false,
    })
    expect(alices.environment.headers('late')['X-CSRF-Token']).toBe('')

    // Bob asks, and gets a workspace of his own with nothing of hers in it.
    await here.press('Try again', 'left')
    await opened(here, 2)
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:a', 'csrf:bob:epoch:b'])
    expect(here.runtimeOf('left')).toBe('acme:bob project-chat epoch:b')
    expect(here.field('Program', 'left')!.value).toBe('')
    const bobs = await here.share()
    expect(bobs.environment).not.toBe(alices.environment)
    expect(bobs.store).not.toBe(alices.store)
    expect(heard).toHaveLength(1)
    bobs.release()
    alices.release()
  })

  test('an attempt still waiting for its host is never finished by the new account', async () => {
    const here = await open(readySession('alice', 'epoch:a'), {
      prepare: (server) => {
        server.open = () => hostUnavailable()
      },
    })
    const { clock, server } = here
    await clock.until(() => server.opens().length === 1, 'the first open')
    server.session = readySession('bob', 'epoch:b')
    server.open = (workspace) =>
      Response.json({ workspace_id: workspace, active: true })
    await bootstrap(true)
    await clock.pass(5 * MINUTES, 1_000)
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:a'])
    expect(server.lives).toEqual([])
    expect(here.messageIn()).toStartWith(
      'A different account is signed in now.',
    )
  })

  test('signing out stops it, asks for a sign-in, and tells the other tabs', async () => {
    const here = await open(readySession('alice', 'epoch:a'))
    await opened(here, 1)
    const otherTab = new BroadcastChannel('theorem-workbench:account')
    let told = 0
    otherTab.addEventListener('message', () => void (told += 1))
    here.server.session = 'signed_out'
    await here.focus()
    await here.clock.until(() => here.messageIn() && told, 'why it stopped')
    otherTab.close()
    expect(told).toBe(1)
    expect(here.messageIn()).toBe('Sign in to access this workspace.')
    await here.clock.pass(5 * MINUTES, 5_000)
    expect(here.server.opens()).toHaveLength(1)
    expect(here.server.lives[0]!.aborted).toBe(true)
  })

  for (const way of ['coming back to the tab', 'another tab'] as const)
    test(`a person who signs in again is let back in, noticed by ${way}, with nothing carried over the sign-out`, async () => {
      const here = await open(readySession('alice', 'epoch:a'), {
        panels: ['left', 'right'],
      })
      const { clock, server } = here
      await opened(here, 1)
      await here.fill('Program', 'alice/tool', 'left')
      server.session = 'signed_out'
      await here.focus()
      await clock.until(() => here.messageIn('left'), 'why it stopped')
      const read = server.sent(BOOTSTRAP).length
      await clock.pass(10 * MINUTES, 5_000)
      // Nobody signed in: nothing asks whether they have.
      expect(server.sent(BOOTSTRAP)).toHaveLength(read)
      await here.focus()
      expect(here.messageIn('left')).toBe('Sign in to access this workspace.')

      server.session = readySession('alice', 'epoch:a2')
      if (way === 'another tab') {
        const otherTab = new BroadcastChannel('theorem-workbench:account')
        otherTab.postMessage({})
        await clock.pass(100)
        otherTab.close()
      } else await here.focus()
      await opened(here, 2)
      await clock.pass(5 * MINUTES, 5_000)
      expect(opensOf(here)).toEqual([
        'csrf:alice:epoch:a',
        'csrf:alice:epoch:a2',
      ])
      for (const panel of ['left', 'right']) {
        expect(here.messageIn(panel)).toBeUndefined()
        expect(here.field('Program', panel)!.value).toBe('')
      }
    })

  test('another account that signs in after a sign-out is asked first, and finds nothing of the last one', async () => {
    const here = await open(readySession('alice', 'epoch:a'))
    const { clock, server } = here
    await opened(here, 1)
    await here.fill('Program', 'alice/secret-tool')
    server.session = 'signed_out'
    await here.focus()
    await clock.until(() => here.messageIn(), 'why it stopped')
    server.session = readySession('bob', 'epoch:b')
    await here.focus()
    await clock.until(
      () => here.messageIn()?.startsWith('A different account'),
      'who is signed in now',
    )
    await clock.pass(10 * MINUTES, 5_000)
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:a'])
    await here.press('Try again')
    await opened(here, 2)
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:a', 'csrf:bob:epoch:b'])
    expect(here.field('Program')!.value).toBe('')
  })

  // A session that ends is heard of twice: from the host, which answers 401, and from the session itself.
  for (const [who, epoch] of [
    ['alice', 'epoch:a'],
    ['bob', 'epoch:b'],
  ] as const)
    for (const order of [
      'the host says so before the page has read its session',
      'the page has read its session before the host says so',
      'the host says so once someone has signed in again',
    ] as const)
      test(`signed out, and ${order}: ${who === 'alice' ? 'the same person, under the same epoch, is let back in' : 'another account is asked first'}`, async () => {
        const here = await open(readySession('alice', 'epoch:a'))
        const { clock, server } = here
        await opened(here, 1)
        await clock.until(() => server.lives.length === 1, 'the stream')
        await here.fill('Program', 'alice/secret-tool')
        const signIn = () => (server.session = readySession(who, epoch))
        const signedOut = () =>
          Response.json({ title: 'Signed out' }, { status: 401 })
        let late: ((answer: Response) => void) | undefined
        let refusals = 0
        server.session = 'signed_out'
        server.intercept = ({ path }) => {
          if (!path.startsWith('/api/environment/')) return undefined
          refusals += 1
          if (order.startsWith('the page'))
            return new Promise<Response>((resolve) => (late = resolve))
          if (order.endsWith('again')) {
            server.intercept = undefined
            signIn()
          }
          return signedOut()
        }
        server.lives[0]!.end()
        await clock.until(() => refusals, 'what the host is asked')
        if (!order.endsWith('again')) {
          if (late) {
            await here.focus()
            late(signedOut())
          }
          await clock.pass(10 * MINUTES, 5_000)
          expect(here.messageIn()).toBe('Sign in to access this workspace.')
          expect(refusals).toBe(1)
          expect(server.opens()).toHaveLength(1)
          server.intercept = undefined
          signIn()
          await here.focus()
        }
        await clock.pass(5 * MINUTES, 5_000)

        if (who === 'alice') {
          expect(here.messageIn()).toBeUndefined()
          expect(opensOf(here)).toEqual(
            Array<string>(2).fill('csrf:alice:epoch:a'),
          )
        } else {
          expect(here.messageIn()).toStartWith('A different account')
          expect(opensOf(here)).toEqual(['csrf:alice:epoch:a'])
          await here.press('Try again')
          await opened(here, 2)
          expect(opensOf(here).at(-1)).toBe('csrf:bob:epoch:b')
          expect(here.field('Program')!.value).toBe('')
        }
        expect(await isAvailable(here)).toBe(true)
      })

  test('a host that answers 401 while the session holds is asked twice, says it was a refusal, and opens when asked', async () => {
    const here = await open(readySession('alice', 'epoch:a'), {
      prepare: (server) => {
        server.open = () => Response.json({}, { status: 401 })
      },
    })
    const { clock, server } = here
    for (let look = 0; look < 5; look += 1) {
      await clock.pass(MINUTES, 5_000)
      await here.focus()
    }
    expect(server.opens()).toHaveLength(2)
    expect(here.messageIn()).toBe(
      'The workspace did not accept your sign-in. Try again in a moment.',
    )
    server.open = (workspace) =>
      Response.json({ workspace_id: workspace, active: true })
    await here.press('Try again')
    await opened(here, 3)
    expect(await isAvailable(here)).toBe(true)
  })

  test('while signed out, every panel that waits shares one reading of the session, and none is made once the last has closed', async () => {
    const panels = ['one', 'two', 'three']
    const here = await open(readySession('alice', 'epoch:1'), { panels })
    const { clock, server } = here
    await opened(here, 1)
    server.session = 'signed_out'
    await here.focus()
    await clock.until(() => here.messageIn('three'), 'that nobody is signed in')
    const readsOn = async (what: () => Promise<unknown>) => {
      const before = server.sent(BOOTSTRAP).length
      await what()
      await clock.pass(2_000, 100)
      return server.sent(BOOTSTRAP).length - before
    }
    const toldByOtherTab = async () => {
      const otherTab = new BroadcastChannel('theorem-workbench:account')
      otherTab.postMessage({})
      await clock.pass(500, 100)
      otherTab.close()
    }
    expect(await readsOn(() => here.focus())).toBe(1)
    expect(await readsOn(toldByOtherTab)).toBe(1)
    expect(await readsOn(() => clock.pass(10 * MINUTES, 10_000))).toBe(0)
    await here.show('one')
    expect(await readsOn(() => here.focus())).toBe(1)
    await here.show()
    expect(await readsOn(() => here.focus())).toBe(0)
    expect(await readsOn(toldByOtherTab)).toBe(0)
  })

  test('a panel opened by someone signed out offers the sign-in, and opens once they are signed in', async () => {
    const here = await open('signed_out')
    const { clock, server } = here
    await clock.until(() => here.messageIn(), 'why there is no workspace')
    const ways = [...document.querySelectorAll('[role="alert"] :is(a, button)')]
    expect(ways.map(({ textContent }) => textContent)).toEqual(['Sign in'])
    expect(ways[0]!.getAttribute('href')).toBe('/login?returnTo=%2F')
    server.session = readySession('alice', 'epoch:a')
    await here.focus()
    await opened(here, 1)
    expect(here.messageIn()).toBeUndefined()
  })

  for (const [whose, next] of [
    ['another account', readySession('bob', 'epoch:b')],
    ['the same account under a new epoch', readySession('alice', 'epoch:2')],
  ] as const) {
    test(`a debug launch under way is not finished with the credential of ${whose}`, async () => {
      const launch = async (switched: FakeSession | undefined) => {
        const here = await open(readySession('alice', 'epoch:1'), {
          prepare: (server) => {
            server.operations = [op('debug.start'), op('debug.request')]
          },
        })
        const { clock, server } = here
        await opened(here, 1)
        await here.fill('Debug adapter', 'lldb-dap')
        await here.fill('Program', 'target/debug/app')
        let attach: (() => void) | undefined
        server.intercept = ({ path }) =>
          path.endsWith('/debug-adapter')
            ? new Promise<Response>((resolve) => {
                attach = () => resolve(Response.json({ adapter: true }))
              })
            : undefined
        await here.press('Start')
        await clock.until(() => attach, 'the adapter asked for')
        if (switched) {
          server.session = switched
          await here.focus()
        }
        attach!()
        await clock.pass(10_000)
        const sent = server
          .workspaceCalls()
          .filter(({ path }) => /debug/.test(path))
        await here.leave()
        page = undefined
        return sent.map(({ path, csrf }) => `${path.split('/').at(-1)} ${csrf}`)
      }
      // Undisturbed, the launch goes on to start the session.
      expect(await launch(undefined)).toContain(
        'debug.start csrf:alice:epoch:1',
      )
      expect(await launch(next)).toEqual(['debug-adapter csrf:alice:epoch:1'])
    })
  }
})

describe('RW02 · a server from before authority epochs', () => {
  test('its one account keeps its workspace, and a change of account still ends it', async () => {
    const here = await open(readySession('alice', undefined))
    const { clock, server } = here
    await opened(here, 1)
    expect(here.runtimeOf()).toBe('acme:alice project-chat')
    for (let read = 0; read < 5; read += 1) {
      await here.focus()
      await clock.pass(MINUTES, 5_000)
    }
    expect(opensOf(here)).toEqual(['csrf:alice:legacy'])
    expect(server.lives.map(({ aborted }) => aborted)).toEqual([false])

    // The server is updated while the page is open: the same account goes on, under its first epoch.
    server.session = readySession('alice', 'epoch:1')
    await here.focus()
    await opened(here, 2)
    expect(here.runtimeOf()).toBe('acme:alice project-chat epoch:1')

    server.session = readySession('bob', undefined)
    await here.focus()
    await clock.until(() => here.messageIn(), 'why it stopped')
    expect(here.messageIn()).toStartWith(
      'A different account is signed in now.',
    )
    expect(opensOf(here)).toEqual(['csrf:alice:legacy', 'csrf:alice:epoch:1'])
  })
})

describe('RW02 · a shared environment whose holder does not let go', () => {
  /** What the runtime builds on, held directly as `connectEnvironment`'s callers may. */
  async function hold(session: FakeSession) {
    const here = await open(session, {
      panels: [],
      prepare: (server) => {
        server.open = () => hostUnavailable()
      },
    })
    const { server } = here
    const environment = connectEnvironment(server.project.projectId, {
      identity: session as never,
    })
    const terminal = connectTerminalHost(environment)
    const heard: unknown[] = []
    environment.acquireLive().on('file.changed', ({ data }) => heard.push(data))
    const revealed: unknown[] = []
    terminal.host.onReveal?.((event) => revealed.push(event))
    await here.clock.until(() => server.opens().length === 1, 'the first open')
    server.open = (workspace) =>
      Response.json({ workspace_id: workspace, active: true })
    return {
      here,
      environment,
      heard,
      /** The session moves on and the page reads it, without this holder being told. */
      async moveTo(next: FakeSession) {
        server.session = next
        await bootstrap(true)
      },
      done() {
        terminal.stop()
        environment.dispose()
      },
    }
  }

  test('a retry that finds a new epoch stops, and asking this owner again does not open it under that one', async () => {
    const { here, environment, heard, moveTo, done } = await hold(
      readySession('alice', 'epoch:1'),
    )
    const { clock, server } = here
    await moveTo(readySession('alice', 'epoch:2'))
    await clock.pass(5 * MINUTES, 1_000)
    environment.retry()
    await clock.pass(5 * MINUTES, 1_000)
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:1'])
    expect(environment.availability).toMatchObject({
      cause: 'authority_changed',
    })
    expect(environment.disposed).toBe(true)
    expect(server.lives).toEqual([])
    expect(server.sockets).toEqual([])
    expect(heard).toEqual([])
    done()
  })

  test('a retry that finds another account stops, and asking again does not open it either', async () => {
    const { here, environment, moveTo, done } = await hold(
      readySession('alice', 'epoch:1'),
    )
    await moveTo(readySession('bob', 'epoch:b'))
    await here.clock.pass(5 * MINUTES, 1_000)
    for (let ask = 0; ask < 3; ask += 1) {
      environment.retry()
      await here.clock.pass(MINUTES, 1_000)
    }
    expect(opensOf(here)).toEqual(['csrf:alice:epoch:1'])
    expect(environment.availability).toMatchObject({ cause: 'account_changed' })
    expect(environment.headers('late')['X-CSRF-Token']).toBe('')
    expect(here.server.lives).toEqual([])
    done()
  })

  test('let go before its first answer, it is told it was closed rather than left waiting', async () => {
    const here = await open(readySession('alice', 'epoch:1'), {
      panels: [],
      prepare: (server) => {
        server.open = never
      },
    })
    const environment = connectEnvironment(here.server.project.projectId, {
      identity: here.server.session as never,
    })
    const answers: unknown[] = []
    void environment.settled().then((answer) => answers.push(answer))
    await here.clock.until(() => here.server.opens().length === 1, 'the open')
    await here.clock.pass(5_000)
    expect(answers).toEqual([])
    environment.dispose()
    await here.clock.breathe()
    expect(answers).toEqual([
      {
        status: 'unavailable',
        cause: 'closed',
        reason: 'The workspace was closed.',
      },
    ])
  })
})
