import { expect, test } from 'bun:test'
import { createStudioEditQueue } from './part-stand'

test('waits for the radius save before starting suppression', async () => {
  const queue = createStudioEditQueue()
  const scope = {}
  let document = 'radius:2'
  const read = () => document
  const save = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const radius = queue.enqueue(scope, read, async (check, advance) => {
    started.resolve()
    await save.promise
    check()
    document = 'radius:3'
    advance(document)
  })
  let suppressionBase: string | undefined
  const suppression = queue.enqueue(scope, read, async (check, advance) => {
    check()
    suppressionBase = document
    document += ',suppressed'
    advance(document)
  })
  await started.promise
  expect(suppressionBase).toBeUndefined()
  save.resolve()
  await Promise.all([radius, suppression])
  expect(suppressionBase).toBe('radius:3')
  expect(document).toBe('radius:3,suppressed')
})

test('rejects a delayed result after owner replacement and recovers for a new edit', async () => {
  const queue = createStudioEditQueue()
  const scope = {}
  let document = 'original'
  const read = () => document
  const finish = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const stale = queue.enqueue(scope, read, async (check) => {
    started.resolve()
    await finish.promise
    check()
    document = 'stale result'
  })
  const queued = queue.enqueue(scope, read, async () => {
    document = 'stale queued result'
  })
  await started.promise
  document = 'replacement'
  finish.resolve()
  await expect(stale).rejects.toThrow('part changed')
  await expect(queued).rejects.toThrow('part changed')
  expect(document).toBe('replacement')
  await queue.enqueue(scope, read, async (_, advance) => {
    document = 'edited replacement'
    advance(document)
  })
  expect(document).toBe('edited replacement')
})

test('a refused worker edit does not block the next edit', async () => {
  const queue = createStudioEditQueue()
  const scope = {}
  const read = () => 'original'
  const refused = queue.enqueue(scope, read, async () => {
    throw new Error('CAD refused')
  })
  const next = queue.enqueue(scope, read, async (check) => check())
  await expect(refused).rejects.toThrow('CAD refused')
  await expect(next).resolves.toBeUndefined()
})

test('a previous canvas reply cannot commit after navigation', async () => {
  const queue = createStudioEditQueue()
  const oldScope = {}
  const newScope = {}
  let mounted = oldScope
  const finish = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const oldEdit = queue.enqueue(oldScope, () => mounted === oldScope ? 'item' : undefined, async (check) => {
    started.resolve()
    await finish.promise
    check()
  })
  await started.promise
  mounted = newScope
  await queue.enqueue(newScope, () => 'item', async (check) => check())
  finish.resolve()
  await expect(oldEdit).rejects.toThrow('part changed')
})
