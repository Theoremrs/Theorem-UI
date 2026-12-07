// SOURCING: none — bun:test over ./everywhere, ./providers and ./query-pages with fake providers; no host is available here, so the providers' answers are fixtures and the text provider runs over the real search owner on the environment's test host.
import { describe, expect, test } from 'bun:test'
import {
  FakeLive,
  op,
  stubHost,
  testEnvironment,
} from '../environment/test-host'
import { createEverywhere } from './everywhere'
import type {
  EverywhereOptions,
  EverywhereProvider,
  EverywhereTarget,
  ProviderAnswer,
  ProviderRequest,
  ProviderResult,
} from './everywhere'
import { operationsProvider, textProvider } from './providers'
import type { OperationDeclaration } from './providers'
import { createPagedQuery } from './query-pages'
import { createSearch } from './search'

const file = (
  path: string,
  extra: Partial<Extract<EverywhereTarget, { type: 'resource' }>> = {},
): EverywhereTarget => ({
  type: 'resource',
  workspaceId: 'w1',
  resourceId: path,
  path,
  ...extra,
})

const hit = (
  key: string,
  target: EverywhereTarget = file(key),
  score = 10,
): ProviderResult => ({ key, kind: 'file', title: key, target, score })

/** A provider whose answers the test releases, one per call, in any order. */
function controlled(id: string, category = id) {
  const calls: {
    request: ProviderRequest
    resolve: (answer: ProviderAnswer) => void
    reject: (error: Error) => void
  }[] = []
  const provider: EverywhereProvider = {
    id,
    category,
    search: (request) =>
      new Promise((resolve, reject) => {
        calls.push({ request, resolve, reject })
      }),
  }
  return { provider, calls }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function make(
  providers: EverywhereProvider[],
  extra: Partial<EverywhereOptions> = {},
) {
  return createEverywhere({
    providers,
    scope: { workspaceId: 'w1' },
    ...extra,
  })
}

describe('rapid query changes (IDE-014, SDK-014)', () => {
  test('three queries typed rapidly keep only the current generation, and earlier work is aborted', async () => {
    const a = controlled('files')
    const b = controlled('text')
    const sea = make([a.provider, b.provider])
    const runs = [sea.setQuery('r'), sea.setQuery('re'), sea.setQuery('res')]
    expect(a.calls.map((c) => c.request.query)).toEqual(['r', 're', 'res'])
    expect(a.calls.map((c) => c.request.signal.aborted)).toEqual([
      true,
      true,
      false,
    ])
    // Answers arrive newest first, then the older ones.
    a.calls[2]!.resolve({ results: [hit('res.ts')] })
    b.calls[2]!.resolve({ results: [hit('res.md')] })
    a.calls[0]!.resolve({ results: [hit('r-old.ts')] })
    a.calls[1]!.resolve({ results: [hit('re-old.ts')] })
    b.calls[0]!.resolve({ results: [hit('r-old.md')] })
    b.calls[1]!.resolve({ results: [hit('re-old.md')] })
    await Promise.all(runs)
    const state = sea.state()
    expect(state.generation).toBe(3)
    expect(state.items.map((item) => item.key)).toEqual(['res.ts', 'res.md'])
    expect(state.loading).toBe(false)
    expect(sea.dropped()).toBe(4)
  })

  test('an older failure after a newer query does not mark the new query failed', async () => {
    const a = controlled('files')
    const sea = make([a.provider])
    const first = sea.setQuery('a')
    const second = sea.setQuery('ab')
    a.calls[1]!.resolve({ results: [hit('ab.ts')] })
    a.calls[0]!.reject(new Error('aborted'))
    await Promise.all([first, second])
    expect(sea.state().providers[0]).toMatchObject({ state: 'done' })
    expect(sea.state().providers[0]?.failure).toBeUndefined()
  })

  test('partial results show while another provider is still working, and the highlighted result stays put as late ones arrive', async () => {
    const fast = controlled('files')
    const slow = controlled('text')
    const sea = make([slow.provider, fast.provider])
    const run = sea.setQuery('x')
    fast.calls[0]!.resolve({
      results: [hit('b.ts', file('b.ts'), 5), hit('c.ts', file('c.ts'), 3)],
    })
    await settle()
    expect(sea.state().loading).toBe(true)
    expect(sea.state().items.map((item) => item.key)).toEqual(['b.ts', 'c.ts'])
    sea.select('files:c.ts')
    // The slow provider's group is ordered before the fast one; the highlight does not move.
    slow.calls[0]!.resolve({ results: [hit('a.ts', file('a.ts'), 99)] })
    await run
    const state = sea.state()
    expect(state.items.map((item) => item.key)).toEqual([
      'a.ts',
      'b.ts',
      'c.ts',
    ])
    expect(state.selected).toBe('files:c.ts')
    expect(state.loading).toBe(false)
  })

  test('the highlight moves to the first result only when the highlighted one disappears', async () => {
    const a = controlled('files')
    const sea = make([a.provider])
    const first = sea.setQuery('a')
    a.calls[0]!.resolve({
      results: [hit('a1.ts', file('a1.ts'), 2), hit('a2.ts')],
    })
    await first
    sea.select('files:a2.ts')
    const second = sea.setQuery('b')
    a.calls[1]!.resolve({ results: [hit('b1.ts')] })
    await second
    expect(sea.state().selected).toBe('files:b1.ts')
  })

  test('ranking is deterministic: score, then title, then key, and groups keep registration order', async () => {
    const a = controlled('files')
    const b = controlled('ops')
    const sea = make([a.provider, b.provider])
    const run = sea.setQuery('q')
    b.calls[0]!.resolve({ results: [hit('z', file('z'), 100)] })
    a.calls[0]!.resolve({
      results: [
        hit('m', file('m'), 5),
        hit('k', file('k'), 5),
        hit('t', file('t'), 9),
      ],
    })
    await run
    expect(sea.state().items.map((item) => item.key)).toEqual([
      't',
      'k',
      'm',
      'z',
    ])
  })

  test('a provider past the budget is marked timed out and its late answer is ignored', async () => {
    const a = controlled('files')
    const b = controlled('text')
    let fire!: () => void
    const sea = make([a.provider, b.provider], {
      budgetMs: 150,
      setTimer: (task) => {
        fire = task
        return () => {}
      },
    })
    const run = sea.setQuery('q')
    a.calls[0]!.resolve({ results: [hit('a.ts')] })
    await settle()
    fire()
    expect(sea.state().loading).toBe(false)
    expect(sea.state().providers.map((p) => p.state)).toEqual([
      'done',
      'timed_out',
    ])
    b.calls[0]!.resolve({ results: [hit('late.ts')] })
    await run
    expect(sea.state().items.map((item) => item.key)).toEqual(['a.ts'])
    expect(sea.dropped()).toBe(1)
  })

  test('closing hands back what the picker was opened over and aborts the work', async () => {
    const a = controlled('files')
    const sea = make([a.provider])
    sea.begin({ focus: 'editor', caret: [4, 2] })
    void sea.setQuery('x')
    expect(sea.close()).toEqual({ focus: 'editor', caret: [4, 2] })
    expect(a.calls[0]!.request.signal.aborted).toBe(true)
    a.calls[0]!.resolve({ results: [hit('x.ts')] })
    await settle()
    expect(sea.state().items).toEqual([])
  })
})

describe('one provider fails (IDE-015)', () => {
  test('its failure is its own and inspectable, and the others still render', async () => {
    const a = controlled('files')
    const b = controlled('text')
    const c = controlled('symbols')
    const sea = make([a.provider, b.provider, c.provider])
    const run = sea.setQuery('q')
    a.calls[0]!.resolve({ results: [hit('a.ts')] })
    b.calls[0]!.reject(new Error('index is rebuilding'))
    c.calls[0]!.resolve({ results: [hit('Sym', file('s.ts'))], partial: true })
    await run
    const state = sea.state()
    expect(state.items.map((item) => item.key)).toEqual(['a.ts', 'Sym'])
    expect(state.providers).toMatchObject([
      { id: 'files', state: 'done' },
      {
        id: 'text',
        state: 'failed',
        failure: { reason: 'index is rebuilding' },
      },
      { id: 'symbols', state: 'partial' },
    ])
    expect(state.loading).toBe(false)
  })
})

describe('operations are previewed, never run by search (IDE-016, SDK-013)', () => {
  const ops = [
    { name: 'scm.commit', state: { state: 'available' as const } },
    { name: 'scm.status', state: { state: 'available' as const } },
    {
      name: 'scm.push',
      state: { state: 'unavailable' as const, reason: 'no remote' },
    },
  ]
  function rig(dispatch = true, authorized = false) {
    const dispatched: [string, Record<string, unknown>][] = []
    const authorizations: string[] = []
    const sea = make(
      [
        operationsProvider({
          operations: () => ops,
          declare: (name) =>
            name === 'scm.commit'
              ? {
                  effect: 'write',
                  requiresArguments: ['message'],
                  requiresAuthorization: true,
                }
              : name === 'scm.status'
                ? { effect: 'read' }
                : undefined,
        }),
      ],
      {
        authorize: async (operation) => {
          authorizations.push(operation)
          return authorized
        },
        ...(dispatch
          ? {
              dispatch: async (operation, args) => {
                dispatched.push([operation, args])
                return 'done'
              },
            }
          : {}),
      },
    )
    return { sea, dispatched, authorizations }
  }

  test('finding, highlighting and previewing a mutating operation dispatches nothing', async () => {
    const { sea, dispatched, authorizations } = rig()
    await sea.setQuery('commit')
    const [item] = sea.state().items
    expect(item).toMatchObject({
      key: 'scm.commit',
      target: { type: 'operation', effect: 'mutating' },
    })
    sea.select('operations:scm.commit')
    expect(await sea.preview('operations:scm.commit')).toEqual({
      type: 'operation',
      operation: 'scm.commit',
      // The descriptor declares `write`; the picker is told it changes something.
      effect: 'mutating',
      requiresArguments: ['message'],
      requiresAuthorization: true,
      executed: false,
    })
    // Enter on the result is `open`, which does not run an operation either.
    expect(await sea.open('operations:scm.commit')).toMatchObject({
      type: 'refused',
      code: 'use_invoke',
    })
    expect(dispatched).toEqual([])
    expect(authorizations).toEqual([])
  })

  test('only operations the host lists as available are found, from the host listing and no catalogue of ours', async () => {
    const { sea } = rig()
    await sea.setQuery('scm.')
    expect(
      sea
        .state()
        .items.map((item) => item.key)
        .sort(),
    ).toEqual(['scm.commit', 'scm.status'])
    expect(
      sea.state().items.find((item) => item.key === 'scm.status')?.target,
    ).toMatchObject({ effect: 'read', requiresAuthorization: false })
  })

  test('explicit invocation still needs its arguments and authorization', async () => {
    const { sea, dispatched, authorizations } = rig()
    await sea.setQuery('commit')
    const key = 'operations:scm.commit'
    expect(await sea.invoke(key)).toMatchObject({
      type: 'refused',
      code: 'arguments_required',
    })
    expect(await sea.invoke(key, { message: 'm' })).toMatchObject({
      type: 'refused',
      code: 'authorization_required',
    })
    expect(authorizations).toEqual(['scm.commit'])
    expect(dispatched).toEqual([])
  })

  test('an authorized, complete invocation dispatches exactly once', async () => {
    const { sea, dispatched } = rig(true, true)
    await sea.setQuery('commit')
    expect(await sea.invoke('operations:scm.commit', { message: 'm' })).toEqual(
      {
        type: 'invoked',
        operation: 'scm.commit',
        value: 'done',
      },
    )
    expect(dispatched).toEqual([['scm.commit', { message: 'm' }]])
  })

  test('a result that is not an operation cannot be invoked', async () => {
    const a = controlled('files')
    const sea = make([a.provider], { dispatch: async () => 'x' })
    const run = sea.setQuery('a')
    a.calls[0]!.resolve({ results: [hit('a.ts')] })
    await run
    expect(await sea.invoke('files:a.ts')).toMatchObject({
      code: 'not_an_operation',
    })
  })
})

describe('the descriptor, not the name, classifies the effect (SDK-013)', () => {
  /** The host's listing plus what each operation's canonical descriptor declares. */
  function rigged(
    declarations: Record<string, OperationDeclaration>,
    options: { declare?: boolean; authorized?: boolean } = {},
  ) {
    const dispatched: [string, Record<string, unknown>][] = []
    const authorizations: string[] = []
    const provider = operationsProvider({
      operations: () =>
        Object.keys(declarations).map((name) => ({
          name,
          state: { state: 'available' as const },
        })),
      ...(options.declare === false
        ? {}
        : { declare: (name: string) => declarations[name] }),
    })
    const sea = make([provider], {
      authorize: async (operation) => {
        authorizations.push(operation)
        return options.authorized === true
      },
      dispatch: async (operation, args) => {
        dispatched.push([operation, args])
        return 'done'
      },
    })
    return { sea, dispatched, authorizations }
  }

  test("a mutation whose name sounds like a read is classified from the descriptor's effect", async () => {
    // `show` is one of the verbs the name table used to call a read.
    const { sea, dispatched, authorizations } = rigged({
      'scm.show': { effect: 'write' },
    })
    await sea.setQuery('scm.show')
    expect(sea.state().items[0]).toMatchObject({
      key: 'scm.show',
      detail: 'Changes something',
      target: { effect: 'mutating', requiresAuthorization: true },
    })
    // Being classified does not run it: invocation still goes through authorization.
    expect(await sea.invoke('operations:scm.show', {})).toMatchObject({
      type: 'refused',
      code: 'authorization_required',
    })
    expect(authorizations).toEqual(['scm.show'])
    expect(dispatched).toEqual([])
  })

  test('a read with an unusual name is not flagged mutating by guesswork', async () => {
    const { sea, dispatched, authorizations } = rigged({
      'workspace.describe': { effect: 'read' },
    })
    await sea.setQuery('workspace.describe')
    expect(sea.state().items[0]).toMatchObject({
      detail: 'Reads',
      target: { effect: 'read', requiresAuthorization: false },
    })
    expect(await sea.preview('operations:workspace.describe')).toEqual({
      type: 'operation',
      operation: 'workspace.describe',
      effect: 'read',
      requiresArguments: [],
      requiresAuthorization: false,
      executed: false,
    })
    // A declared read needs no authorization ceremony to invoke.
    expect(await sea.invoke('operations:workspace.describe', {})).toMatchObject(
      { type: 'invoked' },
    )
    expect(authorizations).toEqual([])
    expect(dispatched).toEqual([['workspace.describe', {}]])
  })

  test('every declared effect but `read` is a change: a pure-looking computation keeps its route', async () => {
    // `status` is a verb the name table used to call a read, whatever the descriptor said.
    for (const effect of [
      'compute',
      'modify_properties',
      'write',
      'destructive',
    ] as const) {
      const { sea } = rigged({ 'scm.status': { effect } })
      await sea.setQuery('scm.status')
      expect(sea.state().items[0]?.target).toMatchObject({
        effect: 'mutating',
        requiresAuthorization: true,
      })
    }
  })

  test('a descriptor that declares no effect is reported as undeclared, never guessed, and stays authorization-gated', async () => {
    const { sea, dispatched } = rigged({ 'documents.reconcile': {} })
    await sea.setQuery('documents.reconcile')
    const [item] = sea.state().items
    expect(item).toMatchObject({
      target: { effect: 'undeclared', requiresAuthorization: true },
    })
    expect(item!.detail).toContain('no effect')
    expect(await sea.preview('operations:documents.reconcile')).toMatchObject({
      effect: 'undeclared',
      requiresAuthorization: true,
      executed: false,
    })
    expect(
      await sea.invoke('operations:documents.reconcile', {}),
    ).toMatchObject({
      type: 'refused',
      code: 'authorization_required',
    })
    expect(dispatched).toEqual([])
  })

  test('an older host that declares nothing at all leaves every operation undeclared', async () => {
    const { sea, dispatched } = rigged({ 'scm.status': {} }, { declare: false })
    await sea.setQuery('scm.status')
    expect(sea.state().items[0]?.target).toMatchObject({
      effect: 'undeclared',
      requiresAuthorization: true,
    })
    expect(await sea.invoke('operations:scm.status', {})).toMatchObject({
      type: 'refused',
      code: 'authorization_required',
    })
    expect(dispatched).toEqual([])
  })

  test('a declaration that names authorization keeps it, whatever the effect says', async () => {
    const { sea } = rigged({
      'scm.status': { effect: 'read', requiresAuthorization: true },
    })
    await sea.setQuery('scm.status')
    expect(sea.state().items[0]?.target).toMatchObject({
      effect: 'read',
      requiresAuthorization: true,
    })
  })

  test('a declared read still does nothing until it is explicitly invoked', async () => {
    const { sea, dispatched } = rigged({ 'scm.status': { effect: 'read' } })
    await sea.setQuery('scm.status')
    sea.select('operations:scm.status')
    await sea.preview('operations:scm.status')
    expect(await sea.open('operations:scm.status')).toMatchObject({
      type: 'refused',
      code: 'use_invoke',
    })
    expect(dispatched).toEqual([])
  })
})

describe('inaccessible resources (IDE-017)', () => {
  test('a result outside the caller’s scope is counted and never shown or previewed', async () => {
    const a = controlled('files')
    const previewed: string[] = []
    const sea = make([a.provider], {
      readPreview: async (target) => {
        previewed.push(target.resourceId)
        return 'text'
      },
    })
    const run = sea.setQuery('secret')
    a.calls[0]!.resolve({
      results: [
        hit('mine.ts'),
        hit('secret.ts', file('secret.ts', { workspaceId: 'other' })),
      ],
    })
    await run
    const state = sea.state()
    expect(state.items.map((item) => item.key)).toEqual(['mine.ts'])
    expect(state.providers[0]?.withheld).toBe(1)
    expect(JSON.stringify(state)).not.toContain('secret.ts')
    expect(await sea.preview('files:secret.ts')).toMatchObject({
      type: 'unavailable',
    })
    expect(previewed).toEqual([])
  })

  test('widening the scope deliberately admits other workspaces', async () => {
    const a = controlled('files')
    const sea = createEverywhere({
      providers: [a.provider],
      scope: { workspaceId: 'w1', widened: true },
    })
    const run = sea.setQuery('x')
    a.calls[0]!.resolve({
      results: [hit('x.ts', file('x.ts', { workspaceId: 'other' }))],
    })
    await run
    expect(sea.state().items).toHaveLength(1)
  })

  test('permission revoked after results arrived removes them and their previews', async () => {
    const a = controlled('files')
    let revoked = false
    const sea = make([a.provider], {
      canRead: (target) =>
        !(revoked && target.type === 'resource' && target.path === 'b.ts'),
      readPreview: async () => 'text',
    })
    const run = sea.setQuery('x')
    a.calls[0]!.resolve({ results: [hit('a.ts'), hit('b.ts')] })
    await run
    expect(await sea.preview('files:b.ts')).toMatchObject({ type: 'resource' })
    revoked = true
    sea.revalidate()
    expect(sea.state().items.map((item) => item.key)).toEqual(['a.ts'])
    expect(await sea.preview('files:b.ts')).toMatchObject({
      type: 'unavailable',
    })
  })
})

describe('moved and stale results (IDE-018)', () => {
  async function one(
    target: EverywhereTarget,
    extra: Partial<EverywhereOptions>,
  ) {
    const a = controlled('text')
    const sea = make([a.provider], extra)
    const run = sea.setQuery('x')
    a.calls[0]!.resolve({ results: [hit('r', target)] })
    await run
    return sea
  }
  const located = file('src/a.ts', {
    location: { line: 40, character: 2 },
    revision: 3,
  })

  test('a current result navigates to its location', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
        revision: 3,
      }),
    })
    expect(await sea.open('text:r')).toEqual({
      type: 'navigate',
      resourceId: 'src/a.ts',
      path: 'src/a.ts',
      location: { line: 40, character: 2 },
    })
  })

  test('a moved file is followed to its new identity', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'moved',
        resourceId: 'lib/a.ts',
        path: 'lib/a.ts',
        revision: 3,
      }),
    })
    expect(await sea.open('text:r')).toMatchObject({
      type: 'navigate',
      resourceId: 'lib/a.ts',
      location: { line: 40 },
      note: 'Moved from src/a.ts',
    })
  })

  test('a stale revision without a mapping opens the file with a visible note and no line', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
        revision: 7,
      }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({
      type: 'stale_location',
      resourceId: 'src/a.ts',
    })
    expect(outcome).not.toHaveProperty('location')
    expect((outcome as { note: string }).note).toContain('revision 3')
  })

  test('a stale revision with a known mapping navigates to the mapped line and says so', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
        revision: 7,
      }),
      mapLocation: () => ({ line: 52 }),
    })
    expect(await sea.open('text:r')).toMatchObject({
      type: 'navigate',
      location: { line: 52 },
      note: 'Location mapped from revision 3 to 7',
    })
  })

  /** A result whose line carries no revision: nothing states what it was computed against. */
  const unrecorded = file('src/a.ts', { location: { line: 40, character: 2 } })

  test('a result that recorded no revision opens the file but selects no line', async () => {
    const sea = await one(unrecorded, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
        revision: 7,
      }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({
      type: 'stale_location',
      resourceId: 'src/a.ts',
      path: 'src/a.ts',
    })
    expect(outcome).not.toHaveProperty('location')
    const { note } = outcome as { note: string }
    expect(note).toContain('no revision')
    expect(note).not.toContain('undefined')
  })

  test('a resolver that reports no current revision does not establish the line is accurate', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
      }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({ type: 'stale_location' })
    expect(outcome).not.toHaveProperty('location')
    const { note } = outcome as { note: string }
    // The result's own revision is still named, so the person can see what it was found in.
    expect(note).toContain('revision 3')
    expect(note).not.toContain('undefined')
  })

  test('neither side stating a revision is a refusal to select, not a match', async () => {
    const sea = await one(unrecorded, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
      }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({ type: 'stale_location' })
    expect(outcome).not.toHaveProperty('location')
    expect((outcome as { note: string }).note).not.toContain('undefined')
  })

  test('an unrecorded revision is not mapped: a mapping needs the revision the line was found in', async () => {
    const sea = await one(unrecorded, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
        revision: 7,
      }),
      mapLocation: () => ({ line: 52 }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({ type: 'stale_location' })
    expect(outcome).not.toHaveProperty('location')
  })

  test('a known revision against an unreported current revision still uses the host mapping, and says what it mapped from', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
      }),
      mapLocation: () => ({ line: 52 }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({ type: 'navigate', location: { line: 52 } })
    const { note } = outcome as { note: string }
    expect(note).toContain('revision 3')
    expect(note).not.toContain('undefined')
  })

  test('a moved file with no recorded revision is still followed, and selects no line', async () => {
    const sea = await one(unrecorded, {
      resolve: async () => ({
        status: 'moved',
        resourceId: 'lib/a.ts',
        path: 'lib/a.ts',
        revision: 3,
      }),
    })
    const outcome = await sea.open('text:r')
    expect(outcome).toMatchObject({
      type: 'stale_location',
      resourceId: 'lib/a.ts',
    })
    expect(outcome).not.toHaveProperty('location')
    expect((outcome as { note?: string }).note).toContain('Moved from')
  })

  test('a preview of an unrecorded location reads the resource and claims no line', async () => {
    const sea = await one(unrecorded, {
      resolve: async () => ({
        status: 'current',
        resourceId: 'src/a.ts',
        path: 'src/a.ts',
        revision: 7,
      }),
      readPreview: async () => 'let x = 1',
    })
    expect(await sea.preview('text:r')).toEqual({
      type: 'resource',
      text: 'let x = 1',
    })
    // The two paths agree: the preview reads the file, the open refuses the line.
    expect(await sea.open('text:r')).toMatchObject({ type: 'stale_location' })
  })

  test('a deleted file reports it is gone and opens nothing', async () => {
    const sea = await one(located, {
      resolve: async () => ({ status: 'missing' }),
    })
    expect(await sea.open('text:r')).toEqual({
      type: 'gone',
      note: 'src/a.ts no longer exists',
    })
  })

  test('a file that moved out of the caller’s scope is refused', async () => {
    const sea = await one(located, {
      resolve: async () => ({
        status: 'moved',
        resourceId: 'x/secret.ts',
        path: 'x/secret.ts',
        revision: 3,
      }),
      canRead: (target) =>
        !(target.type === 'resource' && target.path === 'x/secret.ts'),
    })
    expect(await sea.open('text:r')).toMatchObject({
      type: 'refused',
      code: 'not_in_scope',
    })
  })
})

describe('providers over the existing owners', () => {
  test('the text provider reads the search owner and cancels it when the query is replaced', async () => {
    const host = stubHost(['search.query', 'search.cancel'].map((n) => op(n)))
    const calls: { name: string; body: Record<string, unknown> }[] = []
    const answers: Record<string, unknown>[] = []
    const search: Record<string, unknown> = {}
    for (const name of ['query', 'cancel']) {
      search[name] = async (request: { body: Record<string, unknown> }) => {
        calls.push({ name, body: request.body })
        // A follow-up page for a search that is still open never arrives in this test.
        if (name === 'query' && request.body.id) return new Promise(() => {})
        return name === 'query' ? (answers.shift() ?? {}) : {}
      }
    }
    host.client = {
      ...host.client,
      ide: { workspace: host.client.ide.workspace, search },
    } as never
    const { environment } = testEnvironment(host, new FakeLive())
    await environment.settled()
    const owner = createSearch(environment as never, {
      schedule: (task) => void setTimeout(task, 0),
    })
    const row = (path: string) => ({
      kind: 'text',
      path,
      line: 3,
      text: 'let x',
      ranges: [{ start: 4, end: 5 }],
    })
    answers.push({ id: 's1', complete: true, results: [row('a.ts')] })
    const sea = make([textProvider({ search: owner })])
    await sea.setQuery('x')
    expect(sea.state().items).toMatchObject([
      {
        key: 'a.ts:3',
        providerId: 'text',
        target: {
          type: 'resource',
          resourceId: 'a.ts',
          location: { line: 3 },
        },
      },
    ])
    // A search that is still paging when the query changes is cancelled at the owner.
    answers.push({ id: 's2', complete: false, results: [] })
    const pending = sea.setQuery('xy')
    await settle()
    answers.push({ id: 's3', complete: true, results: [row('b.ts')] })
    await sea.setQuery('xyz')
    await pending
    expect(
      calls.some((call) => call.name === 'cancel' && call.body.id === 's2'),
    ).toBe(true)
    expect(sea.state().items.map((item) => item.key)).toEqual(['b.ts:3'])
    owner.dispose()
  })
})

describe('a paged data query (SDK-010)', () => {
  test('an older page arriving after the filter changed cannot replace the current query', async () => {
    const pending: {
      descriptor: unknown
      cursor?: string
      resolve: (answer: { rows: string[]; next?: string }) => void
    }[] = []
    const query = createPagedQuery<string>(
      (request) =>
        new Promise((resolve) =>
          pending.push({
            descriptor: request.descriptor,
            ...(request.cursor ? { cursor: request.cursor } : {}),
            resolve,
          }),
        ),
    )
    const first = query.run({ filter: 'open' })
    const second = query.run({ filter: 'closed' })
    pending[1]!.resolve({ rows: ['closed-1'], next: 'c2' })
    await second
    pending[0]!.resolve({ rows: ['open-1'], next: 'o2' })
    await first
    expect(query.state()).toMatchObject({
      generation: 2,
      rows: ['closed-1'],
      complete: false,
      loading: false,
    })
    expect(query.dropped()).toBe(1)
    // The next page continues the current query's cursor, not the dropped one's.
    const more = query.more()
    expect(pending[2]).toMatchObject({
      descriptor: { filter: 'closed' },
      cursor: 'c2',
    })
    pending[2]!.resolve({ rows: ['closed-2'] })
    await more
    expect(query.state()).toMatchObject({
      rows: ['closed-1', 'closed-2'],
      complete: true,
    })
  })

  test('a continuation page for a query that was replaced while it was in flight is dropped', async () => {
    const pending: {
      descriptor: unknown
      resolve: (answer: { rows: string[]; next?: string }) => void
    }[] = []
    const query = createPagedQuery<string>(
      (request) =>
        new Promise((resolve) =>
          pending.push({ descriptor: request.descriptor, resolve }),
        ),
    )
    const first = query.run('a')
    pending[0]!.resolve({ rows: ['a1'], next: 'a2' })
    await first
    const more = query.more()
    const second = query.run('b')
    pending[2]!.resolve({ rows: ['b1'] })
    pending[1]!.resolve({ rows: ['a2'] })
    await Promise.all([more, second])
    expect(query.state().rows).toEqual(['b1'])
    expect(query.dropped()).toBe(1)
  })

  test('a failure belongs to its own generation and keeps the rows already read', async () => {
    let calls = 0
    const query = createPagedQuery<string>(async () => {
      calls += 1
      if (calls === 2) throw new Error('page failed')
      return { rows: ['r'], next: 'n' }
    })
    await query.run('a')
    await query.more()
    expect(query.state()).toMatchObject({
      rows: ['r'],
      loading: false,
      error: 'page failed',
    })
  })
})
