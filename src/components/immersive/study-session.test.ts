import { expect, test } from 'bun:test'
import { StudySession } from './study-session'
import type { StateCollections } from '@/lib/blocks/bridge'

function mounted() {
  const state: Record<string, unknown> = {}
  let announce: ((record: Record<string, unknown>) => void) | undefined
  const entries: StateCollections = {
    snapshot: () => state,
    set(_, key, value) {
      state[key] = value
      announce?.(state)
    },
    delete(_, key) {
      delete state[key]
      announce?.(state)
    },
    subscribe(_, fn) {
      announce = fn
      return () => {
        announce = undefined
      }
    },
  }
  const calls: string[] = []
  const bodies: Array<{
    expected: string | null
    snapshot: Record<string, unknown>
  }> = []
  let stored: object | null = null
  let readback = true
  let principalId = 'guest:a'
  const session = new StudySession('join', 'rev', entries, {
    async request(path, init) {
      calls.push((init.method ?? 'GET') + ' ' + path)
      if (path.endsWith('/session')) return Response.json({ guest: null })
      const headers = new Headers(init.headers)
      expect(headers.get('X-Theorem-Expected-Principal')).toBe('guest:a')
      expect(headers.get('X-Theorem-Study-Revision')).toBe('rev')
      if (init.method === 'POST') {
        const payload = JSON.parse(String(init.body))
        bodies.push(payload)
        stored = { version: 'a', snapshot: payload.snapshot }
      } else if (!readback) return Response.json(null)
      return Response.json(stored)
    },
    async admit() {
      calls.push('admit')
      return Response.json({ guest: {} })
    },
    async identify() {
      return { principalId, tenantId: 'guests' }
    },
    async mutate(run) {
      return run({ 'X-CSRF-Token': 'test', 'Idempotency-Key': 'test' })
    },
  })
  return {
    session,
    calls,
    bodies,
    set: (key: string, v: unknown) => entries.set('landing', key, v),
    setReadback: (v: boolean) => {
      readback = v
    },
    switchIdentity: () => {
      principalId = 'account'
    },
  }
}

test('passive edits stay local and Keep waits for the newest pending CAD solve', async () => {
  const { session, calls, bodies, set } = mounted()
  await session.open()
  set('study', { cursor: 0 })
  set('study', { cursor: 1 })
  set('draftOffer', { text: 'private draft' })
  expect(calls).toEqual(['GET /api/guest/v1/session'])
  const finish = session.holdPart()
  const first = session.save(),
    second = session.save()
  await Bun.sleep(0)
  expect(bodies).toHaveLength(0)
  const replacement = session.holdPart()
  finish()
  await Bun.sleep(0)
  expect(bodies).toHaveLength(0)
  session.commitPart({ diameter: 163 })
  replacement()
  await Promise.all([first, second])
  expect(bodies).toEqual([
    {
      expected: null,
      snapshot: { study: { cursor: 1 }, flange: { diameter: 163 } },
    },
  ])
  expect(session.snapshot()).toBe('Saved')
  set('study', { cursor: 2 })
  await session.save()
  expect(bodies.at(-1)?.expected).toBe('a')
  session.dispose()
})
test('readback failure leaves inputs intact and retry repeats the same write', async () => {
  const { session, bodies, set, setReadback } = mounted()
  await session.open()
  set('study', { cursor: 0 })
  setReadback(false)
  await expect(session.save()).rejects.toThrow('Readback')
  expect(session.snapshot()).toBe('Save failed')
  setReadback(true)
  await session.save()
  expect(bodies).toHaveLength(2)
  expect(bodies[1]).toEqual(bodies[0])
  expect(session.snapshot()).toBe('Saved')
  session.dispose()
})
test('a silent switch to an account cannot receive a passive guest edit', async () => {
  const { session, bodies, set, switchIdentity } = mounted()
  await session.open()
  set('study', { cursor: 0 })
  switchIdentity()
  await expect(session.save()).rejects.toThrow('Identity changed')
  expect(bodies).toEqual([])
  session.dispose()
})
