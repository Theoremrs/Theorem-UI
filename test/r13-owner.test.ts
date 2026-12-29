import { test, expect, beforeEach, afterEach } from 'bun:test'
import { pageForCredential } from './session-page'
import { bootstrap, cachedCsrfToken, startSessionPage } from '../src/lib/theorem/client'
import { invalidateCanvasViewportOwner as invalidate, startCanvasViewportOwner as start, useScopedCanvasViews } from '../src/lib/canvas/scoped-views'
import { cameraOf, HOME, PLAN, useWorldCameras } from '../src/lib/patch/world'

const originalFetch = window.fetch
const state = useScopedCanvasViews.getState
const world = useWorldCameras.getState
const viewport = { x: 43, y: -28, zoom: 1.7 }
const view = 'r13-review'
let principalId: string
let tenantId: string
let reject: boolean
let count: number
let visit: ReturnType<typeof pageForCredential>
afterEach(() => { window.fetch = originalFetch })
beforeEach(() => {
  invalidate()
  window.localStorage.clear()
  principalId = 'a'
  tenantId = 't'
  reject = false
  count = 0
  visit = pageForCredential()
  const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
  happyDOM.setURL('https://r13-review.test/')
  window.fetch = Object.assign(async (input: RequestInfo | URL) => {
    expect(new URL(input instanceof Request ? input.url : String(input)).pathname).toBe('/api/chat/v1/bootstrap')
    count++
    if (!reject) visit(JSON.stringify([tenantId, principalId]))
    return reject ? new Response('{}', {status: 401}) : Response.json({
      schema: 'theorem.chat.bootstrap.v1', tenantId, principalId, csrfToken: 'synthetic', projects: {items: []},
    })
  }, {preconnect: window.fetch.preconnect})
})

test('2D and 3D restore only for the original principal and tenant across document epochs', async () => {
  const checkFresh = () => {
    expect(state().openView(view, 'patch').hasViewport).toBe(false)
    expect(cameraOf(view)).toEqual(HOME)
  }
  checkFresh()
  world().set(view, PLAN)
  expect(cameraOf(view)).toEqual(HOME)
  await Promise.all([start(), start()])
  expect(count).toBe(1)
  state().openView(view, 'patch')
  const epoch = state().epoch
  state().setViewport(view, viewport, epoch)
  world().set(view, PLAN, epoch)
  state().closeView(view, epoch)
  expect(state().openView(view, 'patch').viewport).toEqual(viewport)
  expect(cameraOf(view)).toEqual(PLAN)
  for (const account of [['t', 'b'], ['u', 'a']] as const) {
    ;[tenantId, principalId] = account
    window.dispatchEvent(new Event('pagehide'))
    await start()
    checkFresh()
    state().setViewport(view, viewport, epoch)
    world().set(view, PLAN, epoch)
    checkFresh()
  }
  tenantId = 't'
  principalId = 'a'
  window.dispatchEvent(new Event('pagehide'))
  await start()
  expect(state().openView(view, 'patch').viewport).toEqual(viewport)
  expect(cameraOf(view)).toEqual(PLAN)
})

test('authoritative same-document bootstrap replacement discards prior camera state', async () => {
  await start()
  state().openView(view, 'patch')
  state().setViewport(view, viewport)
  world().set(view, PLAN)
  principalId = 'b'
  expect((await bootstrap(true)).principalId).toBe('b')
  await start()
  expect(state().views[view]).toBeUndefined()
  expect(cameraOf(view)).toEqual(HOME)
  expect(state().owner?.principalId).toBe('b')
})

test('rejected bootstrap recovers when a later mount can verify the current session', async () => {
  reject = true
  await start()
  expect(state().owner).toBeNull()
  state().openView(view, 'patch')
  state().setViewport(view, viewport)
  world().set(view, PLAN)
  expect(window.localStorage.length).toBe(0)
  reject = false
  await start()
  expect(count).toBe(2)
  expect(state().views[view]).toBeUndefined()
  expect(cameraOf(view)).toEqual(HOME)
  expect(state().owner?.principalId).toBe('a')
})

test('same-owner refresh leaves mounted viewport state intact', async () => {
  await start()
  state().openView(view, 'patch')
  state().setViewport(view, viewport)
  const current = state().views[view]
  const epoch = state().epoch
  await bootstrap(true)
  expect(state().epoch).toBe(epoch)
  expect(state().views[view]).toBe(current)
})

test('an older response cannot replace a newer owner or restore ownership after pagehide', async () => {
  await start()
  const original = window.fetch
  let complete!: (response: Response) => void
  let entered!: () => void
  const requested = new Promise<void>((resolve) => { entered = resolve })
  window.fetch = Object.assign(() => {
    entered()
    return new Promise<Response>((resolve) => { complete = resolve })
  }, { preconnect: original.preconnect })
  const old = bootstrap(true)
  await requested
  window.fetch = original
  principalId = 'b'
  await bootstrap(true)
  visit(JSON.stringify(['t', 'a']))
  complete(Response.json({ tenantId: 't', principalId: 'a', csrfToken: 'synthetic' }))
  await old
  expect(state().owner?.principalId).toBe('b')

  let markLeave!: () => void
  const leaving = new Promise<void>((resolve) => { markLeave = resolve })
  window.fetch = Object.assign(() => {
    markLeave()
    return new Promise<Response>((resolve) => { complete = resolve })
  }, { preconnect: original.preconnect })
  const obsolete = bootstrap(true)
  await leaving
  window.dispatchEvent(new Event('pagehide'))
  visit(JSON.stringify(['t', 'b']))
  complete(Response.json({ tenantId: 't', principalId: 'b', csrfToken: 'synthetic' }))
  await obsolete
  expect(state().owner).toBeUndefined()
})

test('focus rechecks the cookie-backed session in a document that stayed open', async () => {
  await start()
  principalId = 'b'
  window.dispatchEvent(new Event('focus'))
  await bootstrap()
  expect(state().owner?.principalId).toBe('b')
})

for (const [eventName, oldFirst] of [
  ['focus', true],
  ['focus', false],
  ['pageshow', true],
  ['pageshow', false],
] as const) {
  test(`${eventName} starts fresh verification during an older focus request (old first: ${oldFirst})`, async () => {
    const initial = window.fetch
    await start()
    const epoch = state().epoch
    state().openView(view, 'patch')
    state().setViewport(view, viewport, epoch)
    world().set(view, PLAN, epoch)

    const held = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()]
    const response = (resolvedPrincipal: string, csrfToken: string) => Response.json({
      tenantId: "t", principalId: resolvedPrincipal, csrfToken,
    })
    const entered = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    let requests = 0
    window.fetch = Object.assign(() => {
      const index = requests++
      entered[index]!.resolve()
      return held[index]!.promise.then((reply) => {
        visit(JSON.stringify(['t', index === 0 ? 'a' : 'b']))
        return reply
      })
    }, {
      preconnect: initial.preconnect,
    })
    try {
      window.dispatchEvent(new Event('focus'))
      const first = bootstrap()
      await entered[0]!.promise
      expect(requests).toBe(1)
      if (eventName === 'pageshow') window.dispatchEvent(new Event('pagehide'))
      else window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(Object.assign(new Event(eventName), { persisted: true }))
      const second = bootstrap()
      expect(second).not.toBe(first)
      await entered[1]!.promise
      expect(requests).toBe(2)
      if (oldFirst) {
        held[0]!.resolve(response('a', 'old-stale'))
        await first
        expect(state().owner?.principalId).toBe(eventName === 'focus' ? 'a' : undefined)
        expect(state().epoch).toBe(epoch + (eventName === 'focus' ? 0 : 1))
        expect(cachedCsrfToken()).toBe(eventName === 'focus' ? 'synthetic' : undefined)
      }
      held[1]!.resolve(response('b', 'new-confirmed'))
      await second
      held[0]!.resolve(response('a', 'old-stale'))
      await first
      expect(state().owner?.principalId).toBe('b')
      expect(state().epoch).toBe(epoch + (eventName === 'focus' ? 1 : 2))
      expect(cachedCsrfToken()).toBe('new-confirmed')
      expect(state().views[view]).toBeUndefined()
      expect(cameraOf(view)).toEqual(HOME)
      state().openView(view, 'patch')
      state().setViewport(view, viewport, epoch)
      world().set(view, PLAN, epoch)
      expect(state().views[view]?.hasViewport).toBe(false)
      expect(cameraOf(view)).toEqual(HOME)
    } finally {
      held[0]!.resolve(response('a', 'old-stale'))
      held[1]!.resolve(response('b', 'new-confirmed'))
    }
  })
}

test('a cancelled reload clears both cameras and rejects the old epoch', async () => {
  let reloads = 0
  startSessionPage(() => { reloads++ })
  visit = () => {}
  await start()
  const epoch = state().epoch
  state().openView(view, 'patch')
  state().setViewport(view, viewport, epoch)
  world().set(view, PLAN, epoch)
  expect(cameraOf(view)).toEqual(PLAN)
  expect(state().views[view]?.viewport).toEqual(viewport)
  principalId = 'b'
  await expect(bootstrap(true)).rejects.toThrow('Reload this page')
  expect(state().owner).toBeNull()
  expect(state().epoch).toBe(epoch + 1)
  expect(state().views[view]).toBeUndefined()
  expect(cameraOf(view)).toEqual(HOME)
  const requests = count
  state().openView(view, 'patch')
  state().setViewport(view, viewport, epoch)
  world().set(view, PLAN, epoch)
  window.dispatchEvent(new Event('focus'))
  await expect(bootstrap()).rejects.toThrow('Reload this page')
  expect(state().views[view]?.hasViewport).toBe(false)
  expect(cameraOf(view)).toEqual(HOME)
  expect(cachedCsrfToken()).toBeUndefined()
  expect(count).toBe(requests)
  expect(reloads).toBe(1)
})
