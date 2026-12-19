// RustyWeb 3.0 RW02 ("Chat opens independently of optional workspaces")
// Product-backed integration tests for gates B01, B02, B03, and B04.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { useShell } from '@/components/shell/shell-state'
import { bootstrap, resetSessionBootstrap } from '@/lib/theorem/client'
import { useActivityView } from '@/lib/workbench/activity/arrangement'
import {
  acquireWorkspaceRuntime,
  resetWorkspaceRuntimes,
} from '@/lib/workbench/workspace-runtime'
import { openChatPage } from '../../../../test/chat-page'
import { openCodePage } from '../../../../test/code-panels'
import type { CodePage } from '../../../../test/code-panels'
import { pageClock } from '../../../../test/page-clock'
import {
  chatOnlySession,
  hostUnavailable,
  never,
  notGranted,
  readySession,
  theoremServer,
} from '../../../../test/theorem-server'
import type {
  FakeSession,
  TheoremServer,
} from '../../../../test/theorem-server'
import { cleanup } from '../../../../test/workspace'

let restoreFetch: (() => void) | undefined
let originalHref: string

beforeEach(() => {
  originalHref = window.location.href
  window.location.href = 'http://localhost:3000/'
  resetSessionBootstrap()
  resetWorkspaceRuntimes()
  useActivityView.setState({
    open: false,
    expanded: false,
    placement: 'bottom',
    scope: 'project',
    selected: null,
    arranged: undefined,
    saved: {},
    origin: null,
  })
  useShell.setState({ workbench: undefined, askedProject: undefined })
})

afterEach(async () => {
  restoreFetch?.()
  restoreFetch = undefined
  await cleanup()
  resetSessionBootstrap()
  resetWorkspaceRuntimes()
  window.location.href = originalHref
})

describe('RW02 · Gate B01: Chat, composer, and retained search independence', () => {
  /**
   * The app's own chat route, at the app's own pace: the page's clock runs the timers the product set,
   * and every count is of a request or socket that left the page.
   */
  async function chat(
    session: FakeSession,
    { hanging = false }: { hanging?: boolean } = {},
  ) {
    // The route preloads this chunk; loaded first, what follows depends on the page's clock alone.
    await import('@/components/shell/signed-in-chat')
    const clock = pageClock()
    const server = theoremServer(session)
    if (hanging) {
      server.intercept = ({ path }) =>
        path.startsWith('/api/environment/') ? never() : undefined
    }
    server.keepThread(
      'kept',
      'An answer from last week.',
      'The kept words, as they were captured.',
    )
    const restore = server.install()
    const page = await openChatPage(clock)
    restoreFetch = restore
    return {
      clock,
      server,
      page,
      async leave() {
        page.leave()
        await clock.stop()
      },
    }
  }

  /** Nothing of a workspace was started: no open, no live stream, no terminal socket. */
  const nothingStarted = (server: TheoremServer) => {
    expect(server.opens()).toEqual([])
    expect(server.lives).toEqual([])
    expect(server.sockets).toEqual([])
    expect(server.eventSources).toEqual([])
  }

  for (const [host, session, inventory] of [
    ['no workspace host', chatOnlySession('alice'), false],
    [
      'a workspace host that is down',
      readySession('alice', 'epoch:1', { status: 'temporarily_unavailable' }),
      false,
    ],
    // Agent activity lists the terminals a running host already has. Listing starts nothing.
    ['a workspace host that is ready', readySession('alice', 'epoch:1'), true],
  ] as const) {
    test(`three minutes of chat with ${host} send a message and open a kept passage, and start no workspace`, async () => {
      const { clock, server, page, leave } = await chat(session)
      try {
        await page.composer()
        // What the shell leaves until the composer has settled has not been asked for yet.
        const idle = () => server.sent('/api/artifacts/v1/*')
        expect(idle()).toEqual([])
        expect(clock.elapsed).toBeLessThan(2_500)

        await clock.pass(180_000)
        // The product lived through it: its idle mounts ran, and its own polling kept time to the end.
        expect(idle().length).toBeGreaterThan(0)
        const polls = server.sent('/api/chat/v1/organization')
        expect(polls.length).toBeGreaterThan(10)
        expect(polls.at(-1)!.at - polls[0]!.at).toBeGreaterThan(165_000)

        await page.type('Compare what we kept')
        await page.press('Send message')
        await page.sees('The answer arrived.')
        const sent = server.requests.filter(
          ({ method, path }) =>
            method === 'POST' && /\/threads\/[^/]+\/messages$/.test(path),
        )
        expect(sent).toHaveLength(1)
        expect(JSON.parse(sent[0]!.text)).toMatchObject({
          text: 'Compare what we kept',
        })

        // A saved answer's sources are where a person opens what was retained. The app has a search
        // over them (saved-passage-search.tsx), but no screen shows it, so it cannot be opened here.
        await page.visit('/c/kept')
        await page.sees('An answer from last week.')
        const opened = () =>
          server.sent(
            '/api/chat/v1/threads/kept/messages/kept-answer/citations/kept-citation',
          )
        expect(opened()).toEqual([])
        await page.press('List sources')
        await page.press('Open the retained passage of A kept page')
        await page.sees('The kept words, as they were captured.')
        expect(opened()).toHaveLength(1)

        nothingStarted(server)
        const asked = new Set(
          server
            .workspaceCalls()
            .map(({ method, path }) => `${method} ${path}`),
        )
        expect([...asked]).toEqual(
          inventory
            ? ['GET /api/environment/v1/workspaces/project-chat/terminals']
            : [],
        )

        // The same counters on the same page see a workspace the moment something does open one.
        if (inventory) {
          const workspace = await acquireWorkspaceRuntime('project-chat')
          await clock.until(
            () => workspace.environment.availability.status === 'available',
            'the workspace open',
          )
          await clock.until(() => server.lives.length, 'its live stream')
          expect(server.opens()).toHaveLength(1)
          expect(server.lives).toHaveLength(1)
          expect(server.sockets).toHaveLength(1)
          workspace.release()
        }
      } finally {
        await leave()
      }
    }, 30_000)
  }

  test('with every environment endpoint hanging, the composer is usable at once, a message is answered and a kept passage opens', async () => {
    const { clock, server, page, leave } = await chat(
      readySession('alice', 'epoch:1'),
      { hanging: true },
    )
    try {
      const input = await page.composer()
      expect(input.getAttribute('aria-disabled')).not.toBe('true')
      // Usable before any time-out could have run out: the composer waited for none of them.
      expect(clock.elapsed).toBeLessThan(1_000)

      await page.type('Are you there?')
      await page.press('Send message')
      await page.sees('The answer arrived.')
      await page.visit('/c/kept')
      await page.sees('An answer from last week.')
      await page.press('List sources')
      await page.press('Open the retained passage of A kept page')
      await page.sees('The kept words, as they were captured.')
      expect(clock.elapsed).toBeLessThan(2_500)

      // Three minutes on, with the endpoints asked and still silent, it answers a second message.
      await clock.pass(180_000)
      expect(server.sent('/api/environment/*').length).toBeGreaterThan(1)
      await page.type('Still there?')
      await page.press('Send message')
      await clock.until(
        () =>
          server.sent('/api/chat/v1/threads/kept/messages', 'POST').length ===
          1,
        'the second message',
      )
      nothingStarted(server)
    } finally {
      await leave()
    }
  }, 30_000)
})

/** The app's own Code panels, left alone for as long as a test likes. */
let code: CodePage | undefined
async function codePage(...args: Parameters<typeof openCodePage>) {
  code = await openCodePage(...args)
  return code
}
afterEach(async () => {
  await code?.leave()
  code = undefined
})

const MINUTE = 60_000
const opens = (workspace: string) =>
  Response.json({ workspace_id: workspace, active: true, durable: true })
const down = () => hostUnavailable()

/** The open a server without a workspace host has never heard of. */
const unheardOf = () =>
  Response.json(
    { code: 'not_found', detail: 'This server has no workspace host' },
    { status: 404 },
  )

/** How long after the one before it each open left. */
const gaps = ({ server }: CodePage) =>
  server
    .opens()
    .slice(1)
    .map(({ at }, index) => at - server.opens()[index]!.at)

const nothingStreams = ({ server }: CodePage) => {
  expect(server.lives).toEqual([])
  expect(server.sockets).toEqual([])
  expect(server.eventSources).toEqual([])
}

describe('RW02 · Gate B02: a host that is not there is asked once, and nothing streams', () => {
  for (const [what, session, answer] of [
    [
      'an older server that has no workspaces',
      readySession('alice', undefined),
      unheardOf,
    ],
    [
      'an older server that does not implement them',
      readySession('alice', undefined),
      () => Response.json({ code: 'not_implemented' }, { status: 501 }),
    ],
    [
      'a server with no host configured',
      readySession('alice', 'epoch:1'),
      () =>
        Response.json(
          { code: 'environment_unconfigured', detail: 'No workspace host' },
          { status: 503 },
        ),
    ],
    ['an account with no grant', readySession('alice', 'epoch:1'), notGranted],
  ] as const) {
    test(`${what}: one open in five minutes, no live stream, no terminal`, async () => {
      const page = await codePage(session, {
        prepare: (server) => {
          server.open = answer
        },
      })
      const { clock, server } = page
      await clock.until(() => server.opens().length, 'the open')
      const shared = await page.share()
      // Its first answer is in, and it is a refusal: an answer alone must start nothing.
      expect((await shared.environment.settled()).status).toBe('unavailable')
      // Five minutes of an ordinary tab: left alone, put away and brought back.
      for (let minute = 0; minute < 5; minute += 1) {
        await clock.pass(MINUTE, 1_000)
        await page.setHidden(minute % 2 === 0)
        await page.focus()
      }
      await page.setHidden(false)
      expect(clock.elapsed).toBeGreaterThanOrEqual(5 * MINUTE)
      expect(server.opens()).toHaveLength(1)
      nothingStreams(page)

      // The same page does stream once a host is there and a person asks again.
      server.open = opens
      shared.environment.retry()
      await clock.until(() => server.lives.length, 'the live stream')
      expect(server.opens()).toHaveLength(2)
      expect(server.lives).toHaveLength(1)
      expect(server.sockets).toHaveLength(1)
      shared.release()
    })
  }

  test('an open that never answers starts no stream either', async () => {
    const page = await codePage(readySession('alice', undefined), {
      prepare: (server) => {
        server.open = never
      },
    })
    await page.clock.until(() => page.server.opens().length, 'the open')
    await page.clock.pass(30_000, 1_000)
    expect(page.server.opens()).toHaveLength(1)
    nothingStreams(page)
  })
})

describe('RW02 · Gate B03: one bounded retry owner for everyone who shows the workspace', () => {
  test('two panels share each open, and one live stream that starts only once the host has opened', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      panels: ['left', 'right'],
      prepare: (server) => {
        server.open = (workspace) =>
          server.opens().length <= 2 ? hostUnavailable() : opens(workspace)
      },
    })
    const { clock, server } = page
    await clock.until(() => server.opens().length === 2, 'the first retry')
    await clock.pass(1_000)
    expect(server.opens()).toHaveLength(2)
    nothingStreams(page)

    await clock.until(() => server.lives.length, 'the live stream', 7_000)
    await clock.pass(MINUTE, 1_000)
    expect(server.opens()).toHaveLength(3)
    const [first, second] = gaps(page)
    expect(first).toBeWithin(800, 1_210)
    expect(second).toBeWithin(4_000, 6_010)
    expect(server.lives).toHaveLength(1)
    expect(server.sockets).toHaveLength(1)
    expect(page.runtimeOf('left')).toBe(page.runtimeOf('right'))
  })

  test('a host that stays down is asked four times within 30 s, then not until a person asks again', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      panels: ['left', 'right'],
      prepare: (server) => {
        server.open = down
      },
    })
    const { clock, server } = page
    await clock.pass(30_000)
    expect(server.opens()).toHaveLength(4)
    for (let minute = 0; minute < 10; minute += 1) {
      await clock.pass(MINUTE, 5_000)
      await page.setHidden(minute % 2 === 0)
      await page.focus()
    }
    await page.setHidden(false)
    expect(server.opens()).toHaveLength(4)
    nothingStreams(page)

    const shared = await page.share()
    const asked = Date.now()
    shared.environment.retry()
    await clock.pass(10 * MINUTE, 1_000)
    expect(server.opens()).toHaveLength(8)
    expect(server.opens().at(-1)!.at - asked).toBeLessThan(30_000)

    server.open = opens
    shared.environment.retry()
    await clock.until(() => server.lives.length, 'the live stream')
    expect(server.opens()).toHaveLength(9)
    shared.release()
  })

  test('a panel closed and opened over and over does not buy more opens', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      prepare: (server) => {
        server.open = down
      },
    })
    for (let move = 0; move < 20; move += 1) {
      await page.clock.pass(1_500)
      await page.show(`place-${move}`)
    }
    expect(page.server.opens()).toHaveLength(4)
  })

  test('Retry-After is kept when it fits the window, and stops the retries when it does not', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      prepare: (server) => {
        server.open = () =>
          hostUnavailable({
            'retry-after': server.opens().length === 1 ? '7' : '45',
          })
      },
    })
    const { clock, server } = page
    await clock.until(() => server.opens().length === 1, 'the first open')
    await clock.pass(6_900)
    expect(server.opens()).toHaveLength(1)
    await clock.until(() => server.opens().length === 2, 'the retry it named')
    expect(gaps(page)[0]).toBeWithin(7_000, 7_010)
    // Forty-five seconds is past the window, so this one is the last until a person asks.
    await clock.pass(10 * MINUTE, 5_000)
    expect(server.opens()).toHaveLength(2)
    nothingStreams(page)

    server.open = opens
    const shared = await page.share()
    shared.environment.retry()
    await clock.until(() => server.lives.length, 'the live stream')
    expect(server.opens()).toHaveLength(3)
    shared.release()
  })

  test('a hidden tab does not retry; shown again, it waits out what was left', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      prepare: (server) => {
        server.open = (workspace) =>
          server.opens().length === 1
            ? hostUnavailable({ 'retry-after': '5' })
            : opens(workspace)
      },
    })
    const { clock, server } = page
    await clock.until(() => server.opens().length, 'the first open')
    await clock.pass(2_000)
    await page.setHidden(true)
    await clock.pass(10 * MINUTE, 5_000)
    expect(server.opens()).toHaveLength(1)

    await page.setHidden(false)
    const shown = Date.now()
    await clock.until(() => server.opens().length === 2, 'the retry', 6_000)
    expect(Date.now() - shown).toBeWithin(2_900, 3_100)
    await clock.until(() => server.lives.length, 'the live stream')
  })

  test('closing the last panel ends the retries; closing one of two does not', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      panels: ['left', 'right'],
      prepare: (server) => {
        server.open = down
      },
    })
    const { clock, server } = page
    await clock.until(() => server.opens().length === 1, 'the first open')
    await page.show('right')
    await clock.until(
      () => server.opens().length === 3,
      'the second retry',
      9_000,
    )
    await page.show()
    // A moved panel comes back within five seconds. This one does not, so the last retry never leaves.
    await clock.pass(10 * MINUTE, 5_000)
    expect(server.opens()).toHaveLength(3)
    nothingStreams(page)
  })

  test('closing the last panel gives up on an open still under way, and drops its answer', async () => {
    let signal: AbortSignal | undefined
    let answer: ((response: Response) => void) | undefined
    const page = await codePage(readySession('alice', 'epoch:1'), {
      prepare: (server) => {
        server.intercept = (request, requested) => {
          if (
            request.method !== 'POST' ||
            !request.path.endsWith('/workspaces')
          )
            return undefined
          signal = requested
          return new Promise<Response>((resolve) => (answer = resolve))
        }
      },
    })
    const { clock, server } = page
    await clock.until(() => answer, 'the open')
    const shared = await page.share()
    const told: unknown[] = []
    void shared.environment.settled().then((value) => told.push(value))
    shared.release()
    await clock.pass(20_000, 1_000)
    expect(signal!.aborted).toBe(false)
    expect(told).toEqual([])

    await page.show()
    await clock.pass(4_000)
    expect(signal!.aborted).toBe(false)
    await clock.pass(1_500)
    expect(signal!.aborted).toBe(true)
    expect(told).toEqual([
      {
        status: 'unavailable',
        cause: 'closed',
        reason: 'The workspace was closed.',
      },
    ])
    answer!(opens('project-chat'))
    await clock.pass(MINUTE, 1_000)
    expect(server.opens()).toHaveLength(1)
    nothingStreams(page)
  })
})

describe('RW02 · Gate B04: a workspace belongs to the account, project and epoch it was opened for', () => {
  test('a panel opened by the next account shares nothing with the last one’s, whose held answers are dropped', async () => {
    // The last account's second project is still being opened when the account changes.
    let finish: (() => void) | undefined
    const page = await codePage(readySession('alice', 'epoch:a'), {
      panels: ['alice'],
      prepare: (server) => {
        server.open = (workspace) =>
          workspace === 'project-other'
            ? new Promise<Response>(
                (resolve) => (finish = () => resolve(opens(workspace))),
              )
            : opens(workspace)
      },
    })
    const { clock, server } = page
    await clock.until(() => server.lives.length, 'the live stream')
    const hers = await page.share()
    const alsoHers = await acquireWorkspaceRuntime('project-other')
    await clock.until(() => finish, 'the second open')
    hers.setPanelContinuity('editor', { filePath: 'alice-private.rs' })
    const heard: string[] = []
    hers.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heard.push(JSON.stringify(data)))
    const states: string[] = []
    for (const runtime of [hers, alsoHers]) {
      runtime.environment.subscribe((event) => states.push(event.type))
    }
    server.lives[0]!.send('file.changed', { path: 'one.rs' })
    await clock.until(() => heard.length === 1, 'her event')

    // Bob signs in, the chat reads the session, and he opens a panel on the same project.
    server.session = readySession('bob', 'epoch:b')
    await bootstrap(true)
    await page.show('alice', 'bob')
    await clock.until(() => server.lives.length === 2, 'his live stream')
    states.length = 0

    expect(page.runtimeOf('bob')).toBe('acme:bob project-chat epoch:b')
    expect(page.runtimeOf('alice')).toBeUndefined()
    const his = await page.share()
    expect(his.workspaceId).toBe(hers.workspaceId)
    expect(his.environment).not.toBe(hers.environment)
    expect(his.store).not.toBe(hers.store)
    expect(his.terminalHost).not.toBe(hers.terminalHost)
    expect(his.getPanelContinuity('editor')).toBeUndefined()
    const heardByBob: string[] = []
    his.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heardByBob.push(JSON.stringify(data)))

    // Everything of hers that was on its way arrives now.
    server.lives[0]!.send('file.changed', { path: 'two.rs' })
    finish!()
    await clock.pass(MINUTE, 1_000)
    expect(heard).toEqual([JSON.stringify({ path: 'one.rs' })])
    expect(heardByBob).toEqual([])
    expect(states).toEqual([])
    expect(server.lives.map(({ aborted }) => aborted)).toEqual([true, false])
    expect(server.sockets.map(({ closed }) => closed)).toEqual([true, false])
    server.lives[1]!.send('file.changed', { path: 'his.rs' })
    await clock.until(() => heardByBob.length === 1, 'his event')

    // Each open was its own account's, and neither credential outlived its account.
    expect(
      server.opens().map(({ csrf, text }) => [JSON.parse(text), csrf]),
    ).toEqual([
      [{ workspace_id: 'project-chat' }, 'csrf:alice:epoch:a'],
      [{ workspace_id: 'project-other' }, 'csrf:alice:epoch:a'],
      [{ workspace_id: 'project-chat' }, 'csrf:bob:epoch:b'],
    ])
    expect(hers.environment.headers('late')['X-CSRF-Token']).toBe('')
    const before = server.requests.length
    for (const attempt of [
      hers.environment.reopen(),
      alsoHers.environment.reopen(),
      hers.terminalHost.list(),
    ]) {
      expect(
        await attempt.then(
          () => 'sent',
          () => 'refused',
        ),
      ).toBe('refused')
    }
    expect(server.requests).toHaveLength(before)
    his.release()
    hers.release()
    alsoHers.release()
  })

  test('a panel moved to another place keeps its workspace open and what was in it', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'), {
      panels: ['dock'],
    })
    const { clock, server } = page
    await clock.until(() => server.lives.length, 'the live stream')
    await page.fill('Program', 'target/debug/app', 'dock')

    // Closed in one place, and four seconds later opened in another.
    await page.show()
    await clock.pass(4_000)
    await page.show('side')
    await clock.until(() => page.runtimeOf('side'), 'the moved panel')
    await clock.pass(MINUTE, 1_000)
    expect(page.field('Program', 'side')!.value).toBe('target/debug/app')
    expect(server.opens()).toHaveLength(1)
    expect(server.lives.map(({ aborted }) => aborted)).toEqual([false])
    expect(server.sockets.map(({ closed }) => closed)).toEqual([false])

    // Closed for longer than a move takes, it is let go, and opening it again opens the workspace again.
    await page.show()
    await clock.pass(6_000)
    expect(server.lives.map(({ aborted }) => aborted)).toEqual([true])
    expect(server.sockets.map(({ closed }) => closed)).toEqual([true])
    await page.show('dock')
    await clock.until(() => server.lives.length === 2, 'another live stream')
    expect(server.opens()).toHaveLength(2)
    expect(page.field('Program', 'dock')!.value).toBe('')
  })

  test('two projects of one account are two workspaces, each with its own open and stream', async () => {
    const page = await codePage(readySession('alice', 'epoch:1'))
    const { clock, server } = page
    const other = await acquireWorkspaceRuntime('project-other')
    await clock.until(() => server.lives.length === 2, 'both live streams')
    expect(
      server
        .opens()
        .map(({ text }) => JSON.parse(text).workspace_id)
        .sort(),
    ).toEqual(['project-chat', 'project-other'])
    expect(server.lives.map(({ workspace }) => workspace).sort()).toEqual([
      'project-chat',
      'project-other',
    ])
    const heard: string[] = []
    other.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heard.push(JSON.stringify(data)))
    const streamOf = (workspace: string) =>
      server.lives.find((live) => live.workspace === workspace)!
    streamOf('project-chat').send('file.changed', { path: 'chat.rs' })
    streamOf('project-other').send('file.changed', { path: 'other.rs' })
    await clock.until(() => heard.length, 'its event')
    await clock.pass(1_000)
    expect(heard).toEqual([JSON.stringify({ path: 'other.rs' })])
    other.release()
  })
})
