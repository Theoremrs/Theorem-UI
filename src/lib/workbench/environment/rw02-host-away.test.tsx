// RustyWeb 3.0 RW02, gates B02 and B03: what the page does, and says, when a workspace host goes away.
// The app's own panels run over a fake Theorem on a clock the product reads, so a day here is a day to
// it. Every count is of a request that left the page.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { useFollow } from '@/components/ide/follow'
import { TerminalIdeSurface } from '@/components/ide/terminal-ide-surface'
import { CodeSearchEverywhere } from '@/components/code/search-everywhere'
import { useSearchEverywhere } from '@/components/code/search-everywhere-store'
import { resetSessionBootstrap } from '@/lib/theorem/client'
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
  notGranted,
  readySession,
  theoremServer,
} from '../../../../test/theorem-server'
import type {
  FakeSession,
  TheoremServer,
} from '../../../../test/theorem-server'
import {
  MAX_AUTOMATIC_RETRIES,
  MAX_AUTOMATIC_RETRIES_PER_HOUR,
  RECOVERED_AFTER_MS,
} from './host-owner'
import { op } from './test-host'
import { codeOf } from './workspace-recovery'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** What one allowance may cost: a request, and its automatic retries. */
const ALLOWANCE = 1 + MAX_AUTOMATIC_RETRIES

const LOST =
  'The connection to the workspace was lost, so this may be out of date. Try again to reconnect.'
const TERMINAL_LOST =
  'Only the terminal lost its direct connection, so typing there may be slower. Everything else is up to date. Try again to reconnect it.'
const RECONNECTING = 'Reconnecting to the workspace…'
const AWAY = 'The workspace is not available right now. Try again in a moment.'

let page: CodePage | undefined
afterEach(async () => {
  await page?.leave()
  page = undefined
})
async function open(...args: Parameters<typeof openCodePage>) {
  page = await openCodePage(...args)
  return page
}

const opens = (workspace: string) =>
  Response.json({ workspace_id: workspace, active: true, durable: true })
const notOpen = () =>
  Response.json(
    { code: 'workspace_not_open', detail: 'This workspace is not open.' },
    { status: 404 },
  )

/** A page whose workspace is open and streaming, over a host the test can take away and bring back. */
async function streaming(options: Parameters<typeof openCodePage>[1] = {}) {
  let refusal: (() => Response) | undefined
  const here = await open(readySession('alice', 'epoch:1'), {
    ...options,
    prepare(server) {
      options.prepare?.(server)
      const other = server.intercept
      server.intercept = (request, signal) =>
        refusal && request.path.startsWith('/api/environment/')
          ? refusal()
          : other?.(request, signal)
    },
  })
  const { clock, server } = here
  await clock.until(() => server.lives.length === 1, 'the live stream')
  await clock.breathe()
  return {
    here,
    clock,
    server,
    /** Every stream and socket ends, and everything asked of the host is answered with `answer`. */
    goAway(answer: () => Response = hostUnavailable) {
      refusal = answer
      const from = server.workspaceCalls().length
      for (const live of server.lives) if (!live.aborted) tryEnd(live.end)
      for (const socket of server.sockets) if (!socket.closed) socket.drop()
      return () => server.workspaceCalls().slice(from)
    },
    comeBack() {
      refusal = undefined
    },
  }
}
/** Ending a stream that has ended already is not the test's business. */
const tryEnd = (end: () => void) => {
  try {
    end()
  } catch {
    // It had ended.
  }
}

const countsOf = (calls: { method: string; path: string }[]) => ({
  opens: calls.filter(
    ({ method, path }) => method === 'POST' && path.endsWith('/workspaces'),
  ).length,
  lives: calls.filter(({ path }) => path.endsWith('/live')).length,
  all: calls.length,
})

describe('RW02 · Gate B03: a host that was up and goes away', () => {
  for (const [what, answer] of [
    ['answers 503', () => hostUnavailable()],
    [
      'answers 503 and asks for an hour',
      () => hostUnavailable({ 'retry-after': '3600' }),
    ],
    ['is gone from its server', () => notFound()],
  ] as const) {
    test(`after a healthy hour, ten minutes in which it ${what} cost one allowance, and what was typed stays`, async () => {
      const { here, clock, goAway, comeBack, server } = await streaming()
      await here.fill('Program', 'target/debug/tool')
      await clock.pass(HOUR, 5_000)
      const asked = goAway(answer)
      await clock.pass(30_000)
      const soon = asked().length
      for (let minute = 0; minute < 10; minute += 1) {
        await here.focus()
        await clock.pass(MINUTE, 5_000)
        await here.setHidden(minute % 2 === 0)
      }
      await here.setHidden(false)
      expect(soon).toBeGreaterThan(0)
      expect(asked().length).toBe(soon)
      expect(soon).toBeLessThanOrEqual(ALLOWANCE)
      if (what !== 'answers 503') expect(soon).toBe(1)
      expect(here.messageIn()).toBeDefined()
      expect(here.field('Program')!.value).toBe('target/debug/tool')

      // Its return is not noticed by asking: a person asks, and the same panel carries on.
      comeBack()
      await clock.pass(10 * MINUTE, 5_000)
      expect(asked().length).toBe(soon)
      await here.press('Try again')
      await clock.until(() => !here.messageIn(), 'the message gone')
      await clock.until(
        () => server.lives.filter(({ aborted }) => !aborted).length,
        'a stream',
      )
      expect(here.field('Program')!.value).toBe('target/debug/tool')
      expect(countsOf(asked().slice(soon))).toMatchObject({
        opens: 1,
        lives: 1,
      })
    }, 20_000)
  }

  test('a short restart after a healthy hour mends itself, each time, and nobody is told', async () => {
    const { here, clock, goAway, comeBack, server } = await streaming()
    for (let restart = 0; restart < 3; restart += 1) {
      await clock.pass(HOUR, 5_000)
      const asked = goAway()
      await clock.pass(12_000)
      expect(here.messageIn()).toBeUndefined()
      comeBack()
      await clock.pass(MINUTE, 1_000)
      const shared = await here.share()
      expect(shared.environment.host).toBe('up')
      shared.release()
      expect(server.lives).toHaveLength(restart + 2)
      expect(countsOf(asked()).opens).toBeLessThanOrEqual(MAX_AUTOMATIC_RETRIES)
    }
    expect(here.messageIn()).toBeUndefined()
  }, 20_000)

  test('a stream that drops every three minutes all day is connected again each time, and nobody is told', async () => {
    const { here, clock, server } = await streaming()
    const from = server.workspaceCalls().length
    const drops = (24 * HOUR) / (3 * MINUTE)
    for (let drop = 0; drop < drops; drop += 1) {
      for (const live of server.lives) tryEnd(live.end)
      await clock.pass(3 * MINUTE, 30_000)
      expect(here.messageIn()).toBeUndefined()
    }
    const asked = countsOf(server.workspaceCalls().slice(from))
    expect(asked).toMatchObject({ lives: drops, opens: 0 })
  }, 30_000)

  test('a host that loses everything every minute all day is asked a fixed number of times in an hour, then nothing until a person asks', async () => {
    let held = true
    const { here, clock, server } = await streaming({
      prepare: (fake) => {
        fake.open = (workspace) => {
          held = true
          return opens(workspace)
        }
        fake.intercept = ({ method, path }) =>
          !held && method === 'GET' && path.endsWith('/live')
            ? notOpen()
            : undefined
      },
    })
    const before = {
      sent: server.requests.length,
      sockets: server.sockets.length,
    }
    for (let spent = 0; spent < 24 * HOUR; spent += MINUTE) {
      held = false
      for (const live of server.lives) tryEnd(live.end)
      for (const socket of server.sockets) if (!socket.closed) socket.drop()
      await clock.pass(2_000, 100)
      await clock.pass(MINUTE - 2_000, 29_000)
    }
    const asked = server.requests.slice(before.sent)
    expect(countsOf(asked).opens).toBe(MAX_AUTOMATIC_RETRIES_PER_HOUR)
    // Each time: the stream refused, the session, the open, what the host offers, the stream again.
    expect(asked).toHaveLength(5 * MAX_AUTOMATIC_RETRIES_PER_HOUR)
    expect(asked.at(-1)!.at - asked[0]!.at).toBeLessThan(HOUR)
    expect(server.sockets.length - before.sockets).toBe(
      MAX_AUTOMATIC_RETRIES_PER_HOUR,
    )
    expect(here.messageIn()).toBe(LOST)

    await here.press('Try again')
    await clock.until(() => !here.messageIn(), 'the message gone')
    const back = server.requests.length
    for (const live of server.lives) tryEnd(live.end)
    await clock.pass(MINUTE, 1_000)
    expect(server.requests.length).toBeGreaterThan(back)
    expect(here.messageIn()).toBeUndefined()
  }, 30_000)

  test('a host that is up eleven minutes at a time all day is asked at most one allowance each time', async () => {
    const { clock, server, goAway, comeBack, here } = await streaming()
    const up = RECOVERED_AFTER_MS + MINUTE
    const losses = Math.floor((24 * HOUR) / (up + MINUTE))
    const from = server.workspaceCalls().length
    for (let loss = 0; loss < losses; loss += 1) {
      await clock.pass(up, 30_000)
      goAway()
      await clock.pass(2_000)
      comeBack()
      await clock.pass(MINUTE, 5_000)
    }
    const asked = countsOf(server.workspaceCalls().slice(from))
    expect(asked.lives).toBeGreaterThan(losses - 1)
    expect(asked.opens + asked.lives).toBeLessThanOrEqual(
      losses * 2 * ALLOWANCE,
    )
    expect(here.messageIn()).toBeUndefined()
  }, 60_000)

  test('two panels share the one allowance, the message and the way back', async () => {
    const { here, clock, goAway, comeBack } = await streaming({
      panels: ['left', 'right'],
    })
    await clock.pass(HOUR, 5_000)
    const asked = goAway()
    await clock.pass(5 * MINUTE, 1_000)
    expect(asked().length).toBeLessThanOrEqual(ALLOWANCE)
    for (const panel of ['left', 'right'])
      expect(here.messageIn(panel)).toBeDefined()
    // Pressed in one, with the host still away, it costs one allowance and both go on saying so.
    const before = asked().length
    await here.press('Try again', 'left')
    await clock.pass(5 * MINUTE, 1_000)
    expect(asked().length - before).toBe(ALLOWANCE)
    for (const panel of ['left', 'right'])
      expect(here.messageIn(panel)).toBeDefined()
    comeBack()
    await here.press('Try again', 'right')
    await clock.until(
      () => !here.messageIn('left') && !here.messageIn('right'),
      'both panels back',
    )
  }, 20_000)

  test('lost while the tab is hidden, it is asked nothing until the tab is shown, and then once', async () => {
    const { here, clock, goAway, comeBack, server } = await streaming()
    await clock.pass(HOUR, 5_000)
    await here.setHidden(true)
    const asked = goAway()
    await clock.pass(HOUR, 5_000)
    expect(asked()).toEqual([])
    comeBack()
    await here.setHidden(false)
    await clock.pass(5_000)
    expect(countsOf(asked())).toMatchObject({ lives: 1, opens: 0 })
    expect(server.lives).toHaveLength(2)
    expect(here.messageIn()).toBeUndefined()
  })

  test('the terminal’s socket waits for the same owner: dropped alone it is opened once more, and not while the host is away', async () => {
    const { clock, server, goAway, comeBack, here } = await streaming()
    expect(server.sockets).toHaveLength(1)
    await clock.pass(MINUTE, 5_000)
    server.sockets[0]!.drop()
    await clock.pass(MINUTE)
    expect(server.sockets).toHaveLength(2)

    goAway()
    // Both connections are seen to end before the first retry.
    await clock.pass(5 * MINUTE, 100)
    expect(server.sockets).toHaveLength(2)
    comeBack()
    await here.press('Try again')
    await clock.until(() => server.sockets.length === 3, 'the socket')
    await clock.pass(5 * MINUTE, 5_000)
    expect(server.sockets).toHaveLength(3)
  })

  test('a server without the terminal’s route costs no retry, and its cuts are mended like any other’s', async () => {
    const { here, clock, server } = await streaming({
      prepare: (fake) => {
        fake.terminalRoute = false
      },
    })
    const shared = await here.share()
    const states: string[] = []
    shared.environment.subscribe((event) => {
      if (event.type === 'host') states.push(event.state)
    })
    await clock.pass(MINUTE, 1_000)
    expect(shared.environment.host).toBe('up')
    expect(states).toEqual([])
    for (let drop = 1; drop <= 8; drop += 1) {
      tryEnd(server.lives.at(-1)!.end)
      await clock.pass(2 * MINUTE, 1_000)
      expect(server.lives).toHaveLength(1 + drop)
      expect(here.messageIn()).toBeUndefined()
    }
    expect(states).toEqual(Array(8).fill(['waiting', 'trying', 'up']).flat())
    // Asked for twice, the route is then left alone.
    expect(server.sockets).toHaveLength(2)
    shared.release()
  })

  test('when only the terminal’s connection is lost it says that, and says more once live updates end too', async () => {
    const { here, clock, server } = await streaming()
    const shared = await here.share()
    const heard: unknown[] = []
    shared.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heard.push(data))
    server.terminalRoute = false
    server.sockets[0]!.drop()
    await clock.pass(MINUTE)
    expect(here.messageIn()).toBe(TERMINAL_LOST)
    expect(server.sockets).toHaveLength(1 + MAX_AUTOMATIC_RETRIES)
    expect(server.lives).toHaveLength(1)
    expect(shared.environment.liveState).toBe('open')
    server.lives[0]!.send('file.changed', { path: 'still.rs' })
    await clock.until(() => heard.length, 'an event')

    server.lives[0]!.end()
    await clock.until(() => here.messageIn() === LOST, 'what else was lost')
    expect(shared.environment.liveState).toBe('closed')

    server.terminalRoute = true
    await here.press('Try again')
    await clock.until(() => !here.messageIn(), 'the message gone')
    await clock.pass(MINUTE, 1_000)
    expect(server.lives).toHaveLength(2)
    expect(server.sockets.at(-1)!.closed).toBe(false)
    expect(here.messageIn()).toBeUndefined()
    shared.release()
  })

  test('a workspace its host closes is opened again, and live updates go on', async () => {
    const { here, clock, server } = await streaming()
    const shared = await here.share()
    const heard: unknown[] = []
    shared.environment
      .acquireLive()
      .on('file.changed', ({ data }) => heard.push(data))
    server.lives[0]!.send('closed', {})
    await clock.until(() => server.lives.length === 2, 'the next stream')
    expect(server.opens()).toHaveLength(2)
    server.lives[1]!.send('file.changed', { path: 'after.rs' })
    await clock.until(() => heard.length, 'an event')
    expect(heard).toEqual([{ path: 'after.rs' }])
    expect(here.messageIn()).toBeUndefined()
    shared.release()
  })

  test('requests that find the workspace closed do not bring forward the time its host asked for', async () => {
    const { here, clock, server, goAway } = await streaming()
    const { environment, release } = await here.share()
    await clock.pass(MINUTE, 5_000)
    const asked = goAway(() => hostUnavailable({ 'retry-after': '20' }))
    await clock.until(() => asked().length === 1, 'the first try', 2_000)
    const from = asked()[0]!.at
    let refused = 0
    const away = server.intercept!
    server.intercept = (request, signal) =>
      request.path.endsWith('/scm.status') ? notOpen() : away(request, signal)
    for (let edit = 0; edit < 4; edit += 1) {
      await clock.pass(1_000)
      void environment.client.ide.scm
        .status({ workspaceId: environment.workspaceId } as never)
        .catch(() => (refused += 1))
    }
    await clock.pass(10 * MINUTE, 1_000)
    const tries = asked().filter(({ path }) => !path.endsWith('/scm.status'))
    expect(tries).toHaveLength(2)
    expect(tries[1]!.at - from).toBeWithin(20_000, 20_600)
    expect(refused).toBe(4)
    release()
  })
})

describe('RW02 · Gate B03: edits that find the workspace closed', () => {
  const isEdit = (path: string) => /project-chat\/.*edit/.test(path)
  /** A workspace that is open, whose edits the test answers, and what each edit heard. */
  async function editing(answer: () => Response | Promise<Response>) {
    const held = await streaming()
    const { environment, release } = await held.here.share()
    held.server.intercept = ({ path }) => (isEdit(path) ? answer() : undefined)
    const told = new Map<string, string>()
    return {
      ...held,
      release,
      told,
      edit(id: string) {
        void environment.client.documentSessions
          .edit({
            ...environment.headers(id),
            resource_id: 'a.rs',
            operation_id: id,
            base_revision: 1,
            edits: [{ start: 0, end: 0, insert: 'x' }],
          })
          .then(
            () => 'accepted',
            (error: unknown) => codeOf(error) ?? 'lost',
          )
          .then((heard) => told.set(id, heard))
      },
      sent: (id: string) =>
        held.server.requests.filter(
          ({ path, text }) => isEdit(path) && text.includes(`"${id}"`),
        ).length,
    }
  }

  test('slow answers from before it was opened again cost one opening between them, and every edit is sent on', async () => {
    const late: ((answer: Response) => void)[] = []
    const it = await editing(() =>
      late.length < 5
        ? new Promise((resolve) => late.push(resolve))
        : Response.json({ revision: 2, operation_id: 'x' }),
    )
    const before = it.server.opens().length
    const edits = ['slow-0', 'slow-1', 'slow-2', 'slow-3', 'slow-4']
    for (const id of edits) it.edit(id)
    await it.clock.until(() => late.length === 5, 'the edits to leave')
    for (const answer of late) {
      answer(notOpen())
      await it.clock.pass(400, 50)
    }
    expect(it.server.opens()).toHaveLength(before + 1)
    expect([...it.told]).toEqual(edits.map((id) => [id, 'accepted']))
    expect(it.here.messageIn()).toBeUndefined()
    it.release()
  })

  test('a workspace that opens and still refuses them is sent each edit twice, and every one is answered', async () => {
    const it = await editing(notOpen)
    const edits = Array.from({ length: 8 }, (_, index) => `refused-${index}`)
    for (const id of edits) {
      it.edit(id)
      await it.clock.pass(20_000, 1_000)
    }
    await it.clock.pass(2 * MINUTE, 1_000)
    // Sent, and sent once more after the opening it caused.
    const times = edits.map(it.sent)
    expect(Math.max(...times)).toBe(2)
    expect(Math.min(...times)).toBeGreaterThanOrEqual(1)
    expect([...it.told.keys()]).toEqual(edits)
    expect([...it.told.values()]).not.toContain('accepted')
    it.release()
  })
})

describe('RW02 · "Try again" by keyboard', () => {
  test('says it is reconnecting, keeps the focus while it tries, and leaves it in the panel', async () => {
    const { here, clock, server, goAway, comeBack } = await streaming()
    goAway()
    await clock.pass(MINUTE)
    expect(here.messageIn()).toBe(LOST)
    comeBack()
    let answer: (() => void) | undefined
    server.open = (workspace) =>
      new Promise((resolve) => (answer = () => resolve(opens(workspace))))
    const button = [...document.querySelectorAll('button')].find(
      ({ textContent }) => textContent.trim() === 'Try again',
    )!
    button.focus()
    await here.press('Try again')
    await clock.until(() => answer, 'the open')
    expect(here.messageIn()).toBeUndefined()
    expect(here.statusIn()).toContain(RECONNECTING)
    expect(document.activeElement).toBe(button)
    // Typing can go on meanwhile, and pressing again asks for nothing more.
    expect(here.field('Program')).toBeDefined()
    await here.press('Try again')
    await clock.pass(1_000)
    expect(server.opens()).toHaveLength(
      server.opens().findIndex(({ at }) => at === server.opens().at(-1)!.at) +
        1,
    )

    answer!()
    await clock.until(
      () => !here.statusIn().includes(RECONNECTING),
      'the message gone',
    )
    const panel = document.querySelector('section')!
    expect(document.activeElement).not.toBe(document.body)
    expect(panel.contains(document.activeElement)).toBe(true)
  })

  test('a try that fails says so again, with the focus where it was', async () => {
    const { here, clock, goAway } = await streaming()
    goAway()
    await clock.pass(MINUTE)
    const button = [...document.querySelectorAll('button')].find(
      ({ textContent }) => textContent.trim() === 'Try again',
    )!
    button.focus()
    await here.press('Try again')
    await clock.pass(10_000)
    expect(here.statusIn()).toContain(RECONNECTING)
    await clock.pass(MINUTE)
    expect(here.statusIn()).not.toContain(RECONNECTING)
    expect(here.messageIn()).toBeDefined()
    expect(document.activeElement).toBe(button)
  })
})

describe('RW02 · Gate B03: the epoch moves while the workspace is wanted', () => {
  test('a hidden tab reopens nothing when its epoch changes, and reopens once when it is shown', async () => {
    const { here, clock, server } = await streaming()
    await here.setHidden(true)
    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await clock.pass(HOUR, 5_000)
    expect(server.opens()).toHaveLength(1)
    await here.setHidden(false)
    await clock.until(() => server.lives.length === 2, 'the stream')
    await clock.pass(5 * MINUTE, 5_000)
    expect(server.opens().map(({ csrf }) => csrf)).toEqual([
      'csrf:alice:epoch:1',
      'csrf:alice:epoch:2',
    ])
  })

  test('a hidden tab whose panel is closed before it is shown reopens nothing', async () => {
    const { here, clock, server } = await streaming()
    await here.setHidden(true)
    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await here.show()
    await clock.pass(MINUTE, 5_000)
    await here.setHidden(false)
    await clock.pass(MINUTE, 5_000)
    expect(server.opens()).toHaveLength(1)
  })

  test('a host that was starting is opened when the session, read again, says it is ready', async () => {
    let ready = false
    const here = await open(
      readySession('alice', 'epoch:1', { status: 'starting' }),
      {
        prepare: (server) => {
          server.open = (workspace) =>
            ready ? opens(workspace) : hostUnavailable()
        },
      },
    )
    const { clock, server } = here
    await clock.until(() => server.opens().length === 1, 'the first open')
    const from = server.opens()[0]!.at
    await clock.pass(500)
    ready = true
    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await clock.pass(MINUTE, 1_000)
    expect(server.opens()).toHaveLength(2)
    // Half a second until the session was read, and the second over which a new epoch's openings spread.
    expect(server.opens()[1]!.at - from).toBeLessThanOrEqual(1_500)
    expect(server.lives).toHaveLength(1)
    expect(server.sockets).toHaveLength(1)
    expect(here.messageIn()).toBeUndefined()
  })

  test('a host still starting when the tries end says so, and a person’s retry finds it ready under another epoch', async () => {
    let ready = false
    const here = await open(
      readySession('alice', 'epoch:1', { status: 'starting' }),
      {
        prepare: (server) => {
          server.open = (workspace) =>
            ready ? opens(workspace) : hostUnavailable()
        },
      },
    )
    const { clock, server } = here
    await clock.pass(MINUTE)
    expect(server.opens()).toHaveLength(ALLOWANCE)
    expect(here.messageIn()).toBe(
      'The workspace is still starting. Try again in a moment.',
    )
    ready = true
    server.session = readySession('alice', 'epoch:2')
    await here.press('Try again')
    await clock.until(() => server.lives.length, 'the stream')
    expect(server.opens()).toHaveLength(ALLOWANCE + 1)
    expect(server.opens().at(-1)!.csrf).toBe('csrf:alice:epoch:2')
    expect(here.messageIn()).toBeUndefined()
  })
})

const notFound = () =>
  Response.json(
    { code: 'not_found', detail: 'This server has no workspace host' },
    { status: 404 },
  )

describe('RW02 · Gate B02: when the tries end, the panel says why and offers the way back', () => {
  const ABSENT =
    'No workspace is set up here. Chat works without one. Trying again only helps if one was added since.'
  for (const [what, session, answer, says] of [
    ['no host is configured', chatOnlySession('alice'), opens, ABSENT],
    [
      'the server has no workspaces',
      readySession('alice', undefined),
      notFound,
      ABSENT,
    ],
    [
      'the account has no grant',
      readySession('alice', 'epoch:1', {
        status: 'denied',
        canOpenWorkspace: false,
      }),
      opens,
      'Workspace execution is not granted to this account.',
    ],
    [
      'the host refuses the open',
      readySession('alice', 'epoch:1'),
      notGranted,
      'This account has no workspace grant.',
    ],
    [
      'the host does not answer',
      readySession('alice', 'epoch:1'),
      () => hostUnavailable(),
      AWAY,
    ],
  ] as [string, FakeSession, TheoremServer['open'], string][]) {
    test(`${what}`, async () => {
      const here = await open(session, {
        prepare: (server) => {
          server.open = answer
        },
      })
      const { clock, server } = here
      await clock.pass(MINUTE)
      expect(here.messageIn()).toBe(says)
      const before = server.opens().length

      server.open = opens
      server.session = readySession('alice', session.authorityEpoch)
      await here.press('Try again')
      await clock.until(() => server.lives.length, 'the live stream')
      expect(server.opens()).toHaveLength(before + 1)
      expect(here.messageIn()).toBeUndefined()
      expect(here.field('Program')).toBeDefined()
    })
  }

  test('a session that cannot be read is put in the server’s words, never the client’s', async () => {
    for (const [status, body, says] of [
      [
        403,
        { title: 'Refused', detail: 'This account may not open workspaces.' },
        'This account may not open workspaces.',
      ],
      [503, { title: 'Down' }, AWAY],
    ] as const) {
      const here = await open(readySession('alice', 'epoch:1'), {
        prepare: (server) => {
          server.intercept = ({ path }) =>
            path === '/api/chat/v1/bootstrap'
              ? Response.json(body, { status })
              : undefined
        },
      })
      await here.clock.until(() => here.messageIn(), 'why it stopped')
      expect(here.messageIn()).toBe(says)
      expect(here.text()).not.toMatch(/status code|body:|[{}]/i)
      await here.leave()
      page = undefined
    }
  })
})

describe('RW02 · Gate B04: what a person had open, when the session moves on', () => {
  test('the same person under a new epoch finds what they typed and had open; the next account finds none of it', async () => {
    const { here, clock, server } = await streaming()
    await here.fill('Program', 'alice/tool')
    const mine = await here.share()
    mine.setPanelContinuity('files', { filePath: 'src/kept.rs' })
    mine.setPanelContinuity('review', {
      review: { source: 'staged', commitMessage: 'Half a thought' },
    })
    mine.release()

    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await clock.until(() => server.lives.length === 2, 'the new stream')
    expect(here.field('Program')!.value).toBe('alice/tool')
    const next = await here.share()
    expect(next.authorityEpoch).toBe('epoch:2')
    expect(next.getPanelContinuity('files')?.filePath).toBe('src/kept.rs')
    expect(next.getPanelContinuity('review')?.review).toEqual({
      source: 'staged',
      commitMessage: 'Half a thought',
    })
    next.release()

    server.session = readySession('bob', 'epoch:b')
    await here.focus()
    await clock.until(() => here.messageIn(), 'why it stopped')
    await here.press('Try again')
    await clock.until(() => server.lives.length === 3, 'Bob’s stream')
    expect(here.field('Program')!.value).toBe('')
    const bobs = await here.share()
    expect(bobs.getPanelContinuity('files')).toBeUndefined()
    expect(bobs.getPanelContinuity('review')).toBeUndefined()
    bobs.release()

    // Nor does Alice's come back with her: it went when the account did.
    server.session = readySession('alice', 'epoch:3')
    await here.focus()
    await clock.until(() => here.messageIn(), 'why it stopped')
    await here.press('Try again')
    await clock.until(() => server.lives.length === 4, 'her stream')
    expect(here.field('Program')!.value).toBe('')
  })
})

describe('RW02 · the Code page’s own surface', () => {
  const ide = () => <TerminalIdeSurface />
  /** One staged file, so Review shows the box a commit message is typed in. */
  const staged = (server: TheoremServer) => {
    server.operations = ['scm.status', 'scm.diff', 'scm.commit'].map((name) =>
      op(name),
    )
    server.intercept = ({ path }) => {
      if (path.endsWith('/scm.status'))
        return Response.json({
          branch: 'main',
          head: 'abc1234',
          index_tree: 'tree-a',
          changes: [{ path: 'a.rs', status: 'M ', conflict: false }],
        })
      if (path.endsWith('/scm.diff'))
        return Response.json({
          diff: 'diff --git a/a.rs b/a.rs\nindex 1111111..2222222 100644\n--- a/a.rs\n+++ b/a.rs\n@@ -1,1 +1,2 @@\n keep\n+new line\n',
        })
      return undefined
    }
  }
  const message = () =>
    document.querySelector<HTMLInputElement>('#code-commit-msg')
  const reviewStaged = () =>
    act(async () => {
      await useFollow.getState().requestReveal({
        kind: 'diff',
        workspaceId: 'project-chat',
        projectId: 'project-chat',
        source: 'staged',
      })
    })

  test('says why its workspace stopped, in place of "Opening workspace…", and opens when asked', async () => {
    const here = await open(readySession('alice', 'epoch:1'), {
      panel: ide,
      prepare: (server) => {
        staged(server)
        server.open = () => hostUnavailable()
      },
    })
    const { clock, server } = here
    await clock.until(() => server.opens().length === 1, 'the first open')
    expect(here.text()).not.toContain('Try again')
    await clock.pass(MINUTE)
    expect(here.messageIn()).toBe(AWAY)
    expect(here.text()).not.toContain('Opening workspace')
    server.open = opens
    await here.press('Try again')
    await clock.until(() => server.lives.length, 'the stream')
    await clock.until(() => here.text().includes('a.rs'), 'the changed file')
    expect(here.messageIn()).toBeUndefined()
  })

  test('keeps Review’s choice and a half-written commit message through a lost host and a new epoch, and drops them for another account', async () => {
    const { here, clock, server, goAway, comeBack } = await streaming({
      panel: ide,
      prepare: staged,
    })
    await reviewStaged()
    await clock.until(message, 'the commit message box')
    await here.type(message()!, 'Half a thought')

    goAway()
    await clock.pass(MINUTE)
    expect(here.messageIn()).toBe(LOST)
    expect(message()?.value).toBe('Half a thought')
    comeBack()
    await here.press('Try again')
    await clock.until(() => !here.messageIn(), 'the message gone')
    expect(message()?.value).toBe('Half a thought')

    const streams = server.lives.length
    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await clock.until(() => server.lives.length > streams, 'the new stream')
    await clock.until(message, 'the commit message box again')
    expect(message()!.value).toBe('Half a thought')

    server.session = readySession('bob', 'epoch:b')
    await here.focus()
    await clock.until(() => here.messageIn(), 'why it stopped')
    expect(message()).toBeNull()
    await here.press('Try again')
    await clock.until(
      () => document.querySelector('[data-review-source]'),
      'Bob’s Review',
    )
    expect(
      document
        .querySelector('[data-review-source]')!
        .getAttribute('data-review-source'),
    ).toBe('working')
    await reviewStaged()
    await clock.until(message, 'Bob’s commit message box')
    expect(message()!.value).toBe('')
  })

  test('keeps a base branch chosen while a commit is still under way', async () => {
    let committed: (() => void) | undefined
    const { here, clock, server } = await streaming({
      panel: ide,
      prepare: (fake) => {
        staged(fake)
        fake.operations.push(op('scm.branches'))
        const other = fake.intercept!
        fake.intercept = (request, signal) => {
          if (request.path.endsWith('/scm.branches'))
            return Response.json({
              branches: ['main', 'release'].map((name) => ({ name })),
            })
          if (request.path.endsWith('/scm.commit'))
            return new Promise((resolve) => {
              committed = () => resolve(Response.json({ head: 'def5678' }))
            })
          return other(request, signal)
        }
      },
    })
    const base = () =>
      document.querySelector<HTMLElement>(
        '[aria-label="Compare against branch"]',
      )
    const compare = (source: 'branch' | 'staged') =>
      act(async () => {
        await useFollow.getState().requestReveal({
          kind: 'diff',
          workspaceId: 'project-chat',
          projectId: 'project-chat',
          source,
        })
      })
    await compare('staged')
    await clock.until(message, 'the commit message box')
    await here.type(message()!, 'Done')
    await here.press('Commit staged')
    await clock.until(() => committed, 'the commit')
    await compare('branch')
    const choose = await clock.until(base, 'the base branch')
    await act(async () => choose.click())
    const release = await clock.until(
      () =>
        [
          ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
        ].find(({ textContent }) => textContent.trim() === 'release'),
      'the branches',
    )
    await act(async () => release.click())
    expect(base()!.textContent).toContain('release')
    committed!()
    await clock.pass(1_000)

    // Review is drawn anew under the next epoch, from what was kept.
    server.session = readySession('alice', 'epoch:2')
    await here.focus()
    await clock.until(() => server.lives.length === 2, 'the new stream')
    await clock.until(base, 'the base branch again')
    expect(base()!.textContent).toContain('release')
    await compare('staged')
    await clock.until(message, 'the commit message box again')
    expect(message()!.value).toBe('')
  })

  test('its search says so too, over whatever it can still search', async () => {
    const here = await open(readySession('alice', 'epoch:1'), {
      panel: () => <CodeSearchEverywhere />,
      prepare: (server) => {
        server.open = () => hostUnavailable()
      },
    })
    const { clock, server } = here
    act(() => useSearchEverywhere.getState().setOpen(true))
    try {
      await clock.pass(MINUTE)
      const dialog = document.querySelector('[data-search-everywhere]')!
      expect(
        dialog.querySelector('[role="alert"]')?.firstChild?.textContent,
      ).toBe(AWAY)
      server.open = opens
      const again = [...dialog.querySelectorAll('button')].find(
        ({ textContent }) => textContent.trim() === 'Try again',
      )!
      await act(async () => again.click())
      await clock.until(
        () => server.lives.length || server.opens().length === ALLOWANCE + 1,
        'the open',
      )
      await clock.until(
        () => !dialog.textContent.includes(AWAY),
        'the message gone',
      )
    } finally {
      act(() => useSearchEverywhere.getState().setOpen(false))
    }
  })
})

describe('RW02 · the activity view’s terminal listing', () => {
  const LISTING = '/api/environment/v1/workspaces/project-chat/terminals'

  async function chat(prepare: (server: TheoremServer) => void) {
    await import('@/components/shell/signed-in-chat')
    const cameFrom = window.location.href
    window.location.href = 'http://localhost:3000/'
    resetSessionBootstrap()
    resetWorkspaceRuntimes()
    const clock = pageClock()
    const server = theoremServer(readySession('alice', 'epoch:1'))
    prepare(server)
    const restore = server.install()
    const chatPage = await openChatPage(clock)
    await chatPage.composer()
    return {
      clock,
      server,
      listings: () => server.sent(LISTING).length,
      /** The person leaves the tab and the network comes and goes, and they return. */
      async returnToTab() {
        for (const state of ['hidden', 'visible'] as const) {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            get: () => state,
          })
          await act(async () => {
            document.dispatchEvent(new Event('visibilitychange'))
            window.dispatchEvent(new Event('visibilitychange'))
            if (state === 'visible') {
              window.dispatchEvent(new Event('focus'))
              window.dispatchEvent(new Event('offline'))
              window.dispatchEvent(new Event('online'))
            }
          })
          await clock.pass(15_000, 1_000)
        }
      },
      async leave() {
        act(() => useActivityView.getState().close())
        await chatPage.leave()
        Reflect.deleteProperty(document, 'visibilityState')
        resetWorkspaceRuntimes()
        await clock.stop()
        restore()
        resetSessionBootstrap()
        window.location.href = cameFrom
      },
    }
  }

  test('one that fails is not asked for again by coming back to the tab; opening the view asks once', async () => {
    let failing = true
    const here = await chat((server) => {
      server.intercept = ({ path }) =>
        path === LISTING && failing ? hostUnavailable() : undefined
    })
    try {
      const { clock, listings, returnToTab } = here
      await clock.until(listings, 'the listing')
      for (let back = 0; back < 5; back += 1) await returnToTab()
      expect(listings()).toBe(1)

      act(() => useActivityView.getState().openView({ origin: null }))
      await clock.pass(MINUTE, 1_000)
      expect(listings()).toBe(2)
      await returnToTab()
      expect(listings()).toBe(2)

      // Answered, it goes on being read while it is shown: the rule above is what had stopped it.
      failing = false
      act(() => useActivityView.getState().close())
      act(() => useActivityView.getState().openView({ origin: null }))
      await clock.pass(MINUTE, 1_000)
      expect(listings()).toBeGreaterThan(5)
    } finally {
      await here.leave()
    }
  }, 30_000)

  test('follows the owner of a workspace held on the page: nothing while its host is tried or away, once it is up', async () => {
    let down = true
    const here = await chat((server) => {
      server.open = (workspace) => (down ? hostUnavailable() : opens(workspace))
    })
    try {
      const { clock, listings, returnToTab, server } = here
      await clock.until(listings, 'the listing')
      const workspace = await acquireWorkspaceRuntime('project-chat')
      await clock.until(() => server.opens().length === 1, 'the open')
      const before = listings()
      await clock.pass(MINUTE, 1_000)
      expect(workspace.environment.host).toBe('stopped')
      for (let back = 0; back < 3; back += 1) await returnToTab()
      expect(listings()).toBe(before)
      expect(server.opens()).toHaveLength(ALLOWANCE)

      down = false
      workspace.environment.retry()
      await clock.until(() => listings() > before, 'the listing again')
      workspace.release()
    } finally {
      await here.leave()
    }
  }, 30_000)
})
