// SOURCING: none — bun:test over ./port and ./scm for the Git safety cases (IDE-020, IDE-023, IDE-024) with a stub host; no live host
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  HttpError,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import type { Effect } from '../wire'
import { createScmPort } from './port'
import { createScm } from './scm'

const METHODS = [
  'status',
  'diff',
  'show',
  'branches',
  'stage',
  'unstage',
  'discard',
  'restore',
  'commit',
  'branch',
  'merge',
  'fetch',
  'push',
  'log',
  'blame',
  'conflict',
  'resolve',
] as const

type Handler = (request: Record<string, unknown>) => unknown

async function setup() {
  const host = stubHost(METHODS.map((name) => op(`scm.${name}`)))
  const calls: {
    name: string
    request: Record<string, unknown>
    options?: unknown
  }[] = []
  const handlers = new Map<string, Handler>()
  const scm: Record<string, unknown> = {}
  for (const name of METHODS) {
    scm[name] = async (request: Record<string, unknown>, options?: unknown) => {
      calls.push({ name, request, options })
      return handlers.get(name)?.(request) ?? {}
    }
  }
  host.client = {
    ...host.client,
    ide: { workspace: host.client.ide.workspace, scm },
  } as never
  const { environment } = testEnvironment(host, new FakeLive())
  await environment.settled()
  const port = createScmPort(createScm(environment))
  let id = 0
  const perform = (kind: Effect['kind'], payload?: unknown) =>
    port.perform(
      {
        id: (id += 1),
        resource: { type: 'repository', workspace: 'w1', repository: 'r' },
        kind,
        ...(payload === undefined ? {} : { payload }),
      } as never,
      `req-${id}`,
    )
  const count = (name: string) =>
    calls.filter((call) => call.name === name).length
  return {
    perform,
    calls,
    count,
    on: (name: string, handler: Handler) => void handlers.set(name, handler),
  }
}

const row = (path: string, index = 'M', worktree = ' ') => ({
  path,
  index,
  worktree,
  conflict: false,
})

/** A host whose index is `state`: staged rows, the staged diff text, and the head. */
function indexHost(
  on: (name: string, handler: Handler) => void,
  state: { head: string; staged: string[]; diff: string },
) {
  on('status', () => ({
    branch: 'main',
    head: state.head,
    changes: state.staged.map((path) => row(path)),
  }))
  on('diff', () => ({ diff: state.diff, hunks: [] }))
}

describe('IDE-020: commit after another actor changes the index', () => {
  test('an unchanged index commits once, with only the fields the host takes', async () => {
    const { perform, on, calls, count } = await setup()
    indexHost(on, { head: 'h1', staged: ['a.rs'], diff: '+a' })
    on('commit', () => ({ head: 'h2' }))
    await perform('scmStatus')
    const done = await perform('scmCommit', { message: 'feat: a' })
    expect(done).toMatchObject({ outcome: 'accepted' })
    expect(count('commit')).toBe(1)
    const sent = calls.find((call) => call.name === 'commit')
    expect(sent?.request.body).toEqual({ message: 'feat: a' })
    expect(sent?.options).toEqual({ maxRetries: 0 })
  })

  test('another actor staging a second file is refused and nothing is committed', async () => {
    const { perform, on, count } = await setup()
    const state = { head: 'h1', staged: ['a.rs'], diff: '+a' }
    indexHost(on, state)
    await perform('scmStatus')
    state.staged = ['a.rs', 'b.rs']
    state.diff = '+a\n+b'
    const done = await perform('scmCommit', { message: 'feat: a' })
    expect(done).toMatchObject({ outcome: 'refused', code: 'index_changed' })
    expect(count('commit')).toBe(0)
  })

  test('the same path re-staged with different content is refused', async () => {
    const { perform, on, count } = await setup()
    const state = { head: 'h1', staged: ['a.rs'], diff: '+a' }
    indexHost(on, state)
    await perform('scmStatus')
    state.diff = '+a changed'
    expect(await perform('scmCommit', { message: 'm' })).toMatchObject({
      outcome: 'refused',
      code: 'index_changed',
    })
    expect(count('commit')).toBe(0)
  })

  test('a moved HEAD is refused and says so', async () => {
    const { perform, on, count } = await setup()
    const state = { head: 'h1', staged: ['a.rs'], diff: '+a' }
    indexHost(on, state)
    await perform('scmStatus')
    state.head = 'h9'
    const done = await perform('scmCommit', { message: 'm' })
    expect(done).toMatchObject({ outcome: 'refused', code: 'index_changed' })
    expect(JSON.stringify(done)).toContain('HEAD moved')
    expect(count('commit')).toBe(0)
  })

  test('nothing reviewed since the last change is refused without a read or a commit', async () => {
    const { perform, calls } = await setup()
    expect(await perform('scmCommit', { message: 'm' })).toMatchObject({
      outcome: 'refused',
      code: 'not_reviewed',
    })
    expect(calls).toEqual([])
  })

  test('a commit spends the review: the next one needs a refreshed status', async () => {
    const { perform, on, count } = await setup()
    indexHost(on, { head: 'h1', staged: ['a.rs'], diff: '+a' })
    await perform('scmStatus')
    await perform('scmCommit', { message: 'm' })
    expect(await perform('scmCommit', { message: 'm' })).toMatchObject({
      outcome: 'refused',
      code: 'not_reviewed',
    })
    expect(count('commit')).toBe(1)
  })

  test('staging through the port re-reads, so stage-all-then-commit is held to what is staged then', async () => {
    const { perform, on, count } = await setup()
    const state = { head: 'h1', staged: [] as string[], diff: '' }
    indexHost(on, state)
    await perform('scmStatus')
    on('stage', () => {
      state.staged = ['a.rs']
      state.diff = '+a'
      return {}
    })
    await perform('scmStage', { paths: ['a.rs'] })
    expect(await perform('scmCommit', { message: 'm' })).toMatchObject({
      outcome: 'accepted',
    })
    expect(count('commit')).toBe(1)
  })

  test('amend is held to the same review', async () => {
    const { perform, on, count } = await setup()
    const state = { head: 'h1', staged: ['a.rs'], diff: '+a' }
    indexHost(on, state)
    await perform('scmStatus')
    state.head = 'h2'
    expect(await perform('scmAmend', { message: 'm' })).toMatchObject({
      outcome: 'refused',
    })
    expect(count('commit')).toBe(0)
  })

  test('a failed re-read sends nothing', async () => {
    const { perform, on, count } = await setup()
    indexHost(on, { head: 'h1', staged: ['a.rs'], diff: '+a' })
    await perform('scmStatus')
    on('status', () => {
      throw new HttpError(500, {})
    })
    const done = await perform('scmCommit', { message: 'm' })
    expect(done.outcome).toBe('failed')
    expect(count('commit')).toBe(0)
  })
})

describe('IDE-023: resolve a real merge conflict', () => {
  const sides = (extra = {}) => ({
    path: 'a.rs',
    conflict: true,
    base: 'base\n',
    ours: 'ours\n',
    theirs: 'theirs\n',
    ...extra,
  })

  test('base, ours and theirs reach the person under their own names, and a missing side stays absent', async () => {
    const { perform, on } = await setup()
    on('conflict', () => sides({ base: null }))
    expect(await perform('scmConflict', { path: 'a.rs' })).toEqual({
      outcome: 'accepted',
      value: {
        type: 'scmConflict',
        path: 'a.rs',
        conflict: true,
        ours: 'ours\n',
        theirs: 'theirs\n',
      },
    })
  })

  test('resolving sides that are still the ones shown sends exactly the host fields', async () => {
    const { perform, on, calls, count } = await setup()
    on('conflict', () => sides())
    await perform('scmConflict', { path: 'a.rs' })
    const done = await perform('scmResolve', {
      path: 'a.rs',
      take: 'merged',
      text: 'both\n',
    })
    expect(done).toMatchObject({ outcome: 'accepted' })
    expect(count('resolve')).toBe(1)
    expect(calls.find((c) => c.name === 'resolve')?.request.body).toEqual({
      path: 'a.rs',
      take: 'merged',
      text: 'both\n',
    })
  })

  test('a side that changed after it was shown is refused, not overwritten, and needs a fresh read', async () => {
    const { perform, on, count } = await setup()
    const current = sides()
    on('conflict', () => current)
    await perform('scmConflict', { path: 'a.rs' })
    current.theirs = 'theirs, amended\n'
    expect(
      await perform('scmResolve', { path: 'a.rs', take: 'ours' }),
    ).toMatchObject({ outcome: 'refused', code: 'conflict_changed' })
    expect(count('resolve')).toBe(0)
    expect(
      await perform('scmResolve', { path: 'a.rs', take: 'ours' }),
    ).toMatchObject({ outcome: 'refused', code: 'conflict_not_shown' })
    await perform('scmConflict', { path: 'a.rs' })
    expect(
      await perform('scmResolve', { path: 'a.rs', take: 'ours' }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(count('resolve')).toBe(1)
  })

  test('a path that is no longer in conflict is refused', async () => {
    const { perform, on, count } = await setup()
    const current = sides()
    on('conflict', () => current)
    await perform('scmConflict', { path: 'a.rs' })
    current.conflict = false
    expect(
      await perform('scmResolve', { path: 'a.rs', take: 'theirs' }),
    ).toMatchObject({ outcome: 'refused', code: 'not_in_conflict' })
    expect(count('resolve')).toBe(0)
  })

  test('a conflict never shown is refused without any request', async () => {
    const { perform, calls } = await setup()
    expect(
      await perform('scmResolve', { path: 'a.rs', take: 'ours' }),
    ).toMatchObject({ outcome: 'refused', code: 'conflict_not_shown' })
    expect(calls).toEqual([])
  })
})

describe('IDE-024: push returns a transport error after dispatch', () => {
  test('a dropped connection is uncertain, sent once, with the SDK retries off', async () => {
    const { perform, on, calls, count } = await setup()
    on('push', () => {
      throw new Error('socket hang up')
    })
    const done = await perform('scmPush', { remote: 'origin' })
    expect(done).toMatchObject({ outcome: 'uncertain' })
    expect(count('push')).toBe(1)
    expect(calls.find((c) => c.name === 'push')?.options).toEqual({
      maxRetries: 0,
    })
  })

  test('a gateway error and a timeout are uncertain too; a rejected push is a refusal', async () => {
    const { perform, on } = await setup()
    for (const status of [502, 504, 408]) {
      on('push', () => {
        throw new HttpError(status, {})
      })
      expect((await perform('scmPush', {})).outcome).toBe('uncertain')
    }
    on('push', () => {
      throw new HttpError(409, { code: 'non_fast_forward' })
    })
    expect(await perform('scmPush', {})).toMatchObject({
      outcome: 'refused',
      code: 'non_fast_forward',
    })
  })

  test('reconciling reads status and the log and sends no second push', async () => {
    const { perform, on, count } = await setup()
    on('push', () => {
      throw new Error('socket hang up')
    })
    await perform('scmPush', {})
    on('status', () => ({ branch: 'main', head: 'h1', changes: [] }))
    await perform('scmStatus')
    await perform('scmLog', { maxCount: 5 })
    expect(count('push')).toBe(1)
    expect(count('status')).toBe(1)
    expect(count('log')).toBe(1)
  })
})
