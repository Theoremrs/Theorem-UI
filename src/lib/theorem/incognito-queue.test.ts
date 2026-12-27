import { afterEach, beforeAll, afterAll, expect, test } from 'bun:test'
import { problem, stubTheorem } from '@/components/crm/memory-test-kit'
import {
  endIncognito,
  inputPrivacy,
  memoryTurnOptions,
  privateSession,
  useIncognitoMode,
} from './memory-session'
import { createRunInputQueue } from './run-input'
import type { RunInputHost } from './run-input'
import { registerRunInputQueue } from './run-input-store'

const realFetch = window.fetch
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM

beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

const unregister: Array<() => void> = []
afterEach(() => {
  for (const stop of unregister.splice(0)) stop()
  window.fetch = realFetch
  window.sessionStorage.clear()
  useIncognitoMode.setState({
    byThread: {},
    live: {},
    conflicts: {},
    movedTo: {},
  })
})

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 20))

/** A chat with a reply running, as the queue sees it. */
function chat(localId: string, remoteId?: string) {
  const now = {
    remoteId,
    running: true,
    runId: 'run-1' as string | undefined,
  }
  const sent: string[] = []
  const appended: string[] = []
  let receipt: (() => void) | undefined
  let holdReceipt = false
  const host: RunInputHost = {
    snapshot: () => ({
      threadId: now.remoteId,
      runId: now.runId,
      isRunning: now.running,
      isLoading: false,
      inputs: [],
    }),
    refresh: async () => ({
      active: now.running,
      runId: now.runId,
      inputs: [],
    }),
    send: async (_run, text, key) => {
      sent.push(text)
      if (holdReceipt) await new Promise<void>((resolve) => (receipt = resolve))
      return { inputId: `input-${key}`, text, status: 'queued' }
    },
    receipts: async () => [],
    append: (text) => appended.push(text),
    changed: () => {},
    describeError: String,
    attemptId: localId,
    privacy: inputPrivacy(localId, () => now.remoteId),
    storage: window.sessionStorage,
  }
  const queue = createRunInputQueue(host)
  unregister.push(registerRunInputQueue(localId, queue))
  return {
    queue,
    now,
    sent,
    appended,
    host,
    texts: () => queue.getSnapshot().map((item) => item.text),
    hold: () => (holdReceipt = true),
    land: () => receipt?.(),
  }
}

/** Turns Incognito on the way the switch and the first private turn do. */
function goPrivate(localId: string, remoteId?: string) {
  useIncognitoMode.getState().set(localId, true)
  memoryTurnOptions(localId, remoteId)
}

const served = () =>
  stubTheorem(() => ({ purged: true, postExitCatchupQueued: 0 }))

/** The reply finishes: whatever still waits would now become a turn. */
async function finish(c: ReturnType<typeof chat>) {
  c.now.running = false
  c.now.runId = undefined
  c.queue.observe()
  await settled()
}

const kept = () => JSON.stringify({ ...window.sessionStorage })

test('words queued during a private reply go when Incognito is switched off', async () => {
  served()
  const c = chat('__LOCALID_1', 't-1')
  goPrivate('__LOCALID_1', 't-1')
  c.now.runId = undefined
  c.queue.submit('queued opal')
  expect(kept()).not.toContain('opal')

  await endIncognito('t-1')
  await finish(c)

  expect(c.texts()).toEqual([])
  expect(c.sent).toEqual([])
  expect(c.appended).toEqual([])
  expect(kept()).not.toContain('opal')
})

test('after a failed cleanup the words stay private, and go with the retry that works', async () => {
  let fails = true
  stubTheorem(() =>
    fails
      ? problem(503, 'try again')
      : { purged: true, postExitCatchupQueued: 0 },
  )
  const c = chat('__LOCALID_2', 't-2')
  goPrivate('__LOCALID_2', 't-2')
  c.now.runId = undefined
  c.queue.submit('queued opal')

  await expect(endIncognito('t-2')).rejects.toThrow()
  expect(c.texts()).toEqual(['queued opal'])
  expect(kept()).not.toContain('opal')

  fails = false
  await endIncognito('t-2')
  await finish(c)
  expect(c.texts()).toEqual([])
  expect(c.appended).toEqual([])
})

test('nothing is sent while the session is being destroyed', async () => {
  let answer!: () => void
  stubTheorem(async () => {
    await new Promise<void>((resolve) => (answer = resolve))
    return { purged: true, postExitCatchupQueued: 0 }
  })
  const c = chat('__LOCALID_3', 't-3')
  goPrivate('__LOCALID_3', 't-3')
  const ending = endIncognito('t-3')
  c.queue.submit('typed while ending')
  await finish(c)
  expect(c.sent).toEqual([])
  expect(c.appended).toEqual([])

  answer()
  await ending
  await finish(c)
  expect(c.texts()).toEqual([])
  expect(c.appended).toEqual([])
})

test('a receipt that lands after the end brings nothing back', async () => {
  served()
  const c = chat('__LOCALID_4', 't-4')
  goPrivate('__LOCALID_4', 't-4')
  c.hold()
  c.queue.submit('late one')
  await settled()

  await endIncognito('t-4')
  c.land()
  await finish(c)

  expect(c.texts()).toEqual([])
  expect(c.appended).toEqual([])
  expect(kept()).not.toContain('late one')
})

test.each(['before', 'after'])(
  'a reply stopped %s the DELETE leaves nothing to retry',
  async (when) => {
    served()
    const c = chat('__LOCALID_5', 't-5')
    goPrivate('__LOCALID_5', 't-5')
    c.now.runId = undefined
    c.queue.submit('stopped one')
    if (when === 'before') c.queue.stop()
    await endIncognito('t-5')
    if (when === 'after') c.queue.stop()
    await finish(c)

    expect(c.texts()).toEqual([])
    expect(c.appended).toEqual([])
    expect(kept()).not.toContain('stopped one')
  },
)

test('a new chat that gets its id in between still loses its private words', async () => {
  served()
  const c = chat('__LOCALID_6')
  c.now.runId = undefined
  goPrivate('__LOCALID_6')
  c.queue.submit('new chat words')

  c.now.remoteId = 't-6'
  memoryTurnOptions('__LOCALID_6', 't-6')
  await endIncognito('t-6')
  await finish(c)

  expect(c.texts()).toEqual([])
  expect(c.appended).toEqual([])
  expect(kept()).not.toContain('new chat words')
})

test('a second tab reading the same storage finds nothing private', async () => {
  served()
  const first = chat('__LOCALID_7', 't-7')
  goPrivate('__LOCALID_7', 't-7')
  first.now.runId = undefined
  first.queue.submit('only here')

  const second = createRunInputQueue({
    ...first.host,
    attemptId: 'another-tab',
    privacy: inputPrivacy('another-tab', () => 't-7'),
  })
  second.observe()
  expect(second.getSnapshot()).toEqual([])
  second.dispose()
})

test('words typed before Incognito wait for it to end instead of joining it', async () => {
  served()
  const c = chat('__LOCALID_8', 't-8')
  c.now.runId = undefined
  c.queue.submit('typed in the open')
  goPrivate('__LOCALID_8', 't-8')
  await finish(c)
  expect(c.appended).toEqual([])

  await endIncognito('t-8')
  await finish(c)
  expect(c.appended).toEqual(['typed in the open'])
})

test('a turn still being prepared when its session ends is over', async () => {
  served()
  goPrivate('__LOCALID_9', 't-9')
  const turn = privateSession('__LOCALID_9', 't-9')!
  expect(await turn.over()).toBe(false)

  await endIncognito('t-9')
  expect(await turn.over()).toBe(true)
  // Switching it on again is another session, not the one the words were typed in.
  useIncognitoMode.getState().set('t-9', true)
  expect(await turn.over()).toBe(true)
})

test('a normal turn belongs to no private session', () => {
  expect(privateSession('__LOCALID_10', 't-10')).toBeUndefined()
})

test('a normal message that failed is not retried into a private session', async () => {
  served()
  const c = chat('__LOCALID_retry', 't-retry')
  let fail = true
  c.host.send = async (_run, text, key) => {
    if (fail) throw new Error('offline')
    c.sent.push(text)
    return { inputId: `input-${key}`, text, status: 'queued' }
  }
  c.queue.submit('public amber')
  await settled()
  const [item] = c.queue.getSnapshot()
  expect(item!.state).toBe('failed')

  fail = false
  goPrivate('__LOCALID_retry', 't-retry')
  c.queue.retry(item!.id)
  await settled()
  expect(c.sent).toEqual([])
  expect(c.appended).toEqual([])
  expect(c.texts()).toEqual(['public amber'])
})

test('private words are not dropped while their session is still on', () => {
  served()
  const c = chat('__LOCALID_keep', 't-keep')
  goPrivate('__LOCALID_keep', 't-keep')
  c.now.runId = undefined
  c.queue.submit('private jade')
  c.queue.dropPrivate()
  expect(c.texts()).toEqual(['private jade'])
})
