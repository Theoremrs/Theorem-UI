// IMP-COR-036 (the host half): a saved pointer to a result or a source is not
// permission to read it. A resolution keeps the scope and principal it was
// given under; the host compares them with what is in force before it
// hydrates, and again when the load finishes, and a hydration whose scope has
// changed is refused with nothing fetched for the new scope. The Rust half
// (theorem-resource-references, `tests/it/master_implementation_cor_036.rs`)
// stamps the scope on every answer and rechecks it when a handle is reopened.
//
// The owner below is a stand-in (`FixtureScopedOwner`). It records every load
// asked of it, so "nothing was fetched" is a count that demonstrably sees a
// fetch in the control. The wire the retained scope is read from is written
// out here from the Rust serialization, not taken from this module's types.
// Every refusal has a positive control: the same flow, with the fault removed,
// hydrates.
import { describe, expect, test } from 'bun:test'
import {
  ScopeAuthority,
  ScopedProtectedCache,
  digestOf,
  hydrateResult,
  hydrateSource,
  hydrateUnderScope,
  readResolvedUnder,
  recheckScope,
  resultRef,
} from './index'
import type {
  ArtifactSourceRef,
  ResolvedUnder,
  ResultPointer,
  ResultRef,
  ScopeInForce,
} from './index'

// ── A stand-in owner, and what is in force ──────────────────────────────────

const SOURCE: ArtifactSourceRef = {
  kind: 'document',
  documentId: 'heat',
  position: '7',
  contentDigest: 'c7',
}

class FixtureScopedOwner {
  /** Every load the owner was asked for, in order. */
  readonly loads: Array<string> = []
  /** Runs inside a load, before it returns: a way to switch scope while a fetch is in flight. */
  duringLoad?: () => void
  /** When set, a load fails the way an unreachable owner does. */
  unreachable = false

  constructor(
    readonly result: ResultRef,
    readonly sourceText: string,
  ) {}

  async loadResult(pointer: ResultPointer): Promise<ResultRef> {
    this.loads.push(`result:${pointer.id}`)
    this.duringLoad?.()
    if (this.unreachable) throw new Error('owner unreachable')
    return structuredClone(this.result)
  }

  async loadSource(source: ArtifactSourceRef): Promise<string> {
    this.loads.push(`source:${source.kind === 'document' ? source.documentId : source.commit}`)
    this.duringLoad?.()
    return this.sourceText
  }
}

/** The scope and principal in force, which a host reads again whenever it asks. */
class Force {
  constructor(public now: ScopeInForce) {}
  readonly read = (): ScopeInForce => structuredClone(this.now)
}

const IN_P1: ScopeInForce = {
  scope: { tenant: 't1', project: 'p1', agent: 'a1' },
  principal: 'user:ada',
}

/** What the resource facade writes under `resolvedUnder` (resource_api.rs `retained_scope_and_authority_round_trip_in_camel_case`). */
const WIRE = {
  scope: { tenant: 't1', project: 'p1', agent: 'a1' },
  authority: { principal: 'user:ada', operation: 'resolve' },
}

const kept = (): ResolvedUnder => {
  const read = readResolvedUnder(JSON.parse(JSON.stringify(WIRE)))
  if (!read) throw new Error('the fixture wire must be readable')
  return read
}

async function owner(): Promise<FixtureScopedOwner> {
  const result = await resultRef({
    content: await digestOf('a rendered diagram'),
    mediaType: 'image/svg+xml',
    provenance: { kind: 'computed', source: SOURCE },
    reproducibility: 'deterministic',
  })
  return new FixtureScopedOwner(result, 'the source text at position 7')
}

const pointerOf = (result: ResultRef): ResultPointer => ({ id: result.id, content: result.content })

// ── What a resolution kept ──────────────────────────────────────────────────

describe('what a resolution kept, read from the wire', () => {
  test('reads every axis the facade writes, and a tenant-only scope', () => {
    expect(readResolvedUnder(WIRE)).toEqual(WIRE as ResolvedUnder)
    const all = {
      scope: { tenant: 't1', project: 'p1', agent: 'a1', connection: 'c1' },
      authority: { principal: 'user:ada', operation: 'open' },
    }
    expect(readResolvedUnder(all)).toEqual(all as ResolvedUnder)
    const narrow = { scope: { tenant: 't1' }, authority: { principal: 'user:ada', operation: 'search' } }
    expect(readResolvedUnder(narrow)).toEqual(narrow as ResolvedUnder)
  })

  test('refuses what no facade wrote, and an unknown axis is refused rather than ignored', () => {
    // Positive control: the same value, unmodified, is read.
    expect(readResolvedUnder(WIRE)).toBeDefined()
    const refused: Array<[string, unknown]> = [
      ['not an object', 'p1'],
      ['no scope', { authority: WIRE.authority }],
      ['no authority', { scope: WIRE.scope }],
      ['an unknown member', { ...WIRE, retainedAt: 'now' }],
      ['an axis this reader cannot compare', { ...WIRE, scope: { ...WIRE.scope, workspace: 'w1' } }],
      ['no tenant', { ...WIRE, scope: { project: 'p1' } }],
      ['a blank tenant', { ...WIRE, scope: { tenant: '' } }],
      ['a project that is not text', { ...WIRE, scope: { tenant: 't1', project: 7 } }],
      ['a blank principal', { ...WIRE, authority: { principal: '', operation: 'resolve' } }],
      ['an operation no owner performs', { ...WIRE, authority: { principal: 'user:ada', operation: 'export' } }],
      ['an authority with an extra member', { ...WIRE, authority: { ...WIRE.authority, role: 'admin' } }],
    ]
    for (const [label, value] of refused) expect([label, readResolvedUnder(value)]).toEqual([label, undefined])
  })
})

describe('comparing what was kept with what is in force', () => {
  test('the same scope and principal is unchanged', () => {
    expect(recheckScope(kept(), IN_P1)).toEqual({ status: 'unchanged' })
  })

  test('names each axis that differs and whether the principal does', () => {
    const retained = kept()
    const now = (change: Partial<ScopeInForce> & { scope?: ScopeInForce['scope'] }): ScopeInForce => ({
      ...IN_P1,
      ...change,
    })
    expect(recheckScope(retained, now({ scope: { ...IN_P1.scope, project: 'p2' } }))).toEqual({
      status: 'changed',
      axes: ['project'],
      principalChanged: false,
    })
    expect(recheckScope(retained, now({ principal: 'user:mallory' }))).toEqual({
      status: 'changed',
      axes: [],
      principalChanged: true,
    })
    expect(recheckScope(retained, now({ scope: { ...IN_P1.scope, tenant: 't2' } }))).toEqual({
      status: 'changed',
      axes: ['tenant'],
      principalChanged: false,
    })
    // An axis held on one side only is a change of scope, in either direction.
    expect(recheckScope(retained, now({ scope: { tenant: 't1' } }))).toEqual({
      status: 'changed',
      axes: ['project', 'agent'],
      principalChanged: false,
    })
    expect(recheckScope(retained, now({ scope: { ...IN_P1.scope, connection: 'c1' } }))).toEqual({
      status: 'changed',
      axes: ['connection'],
      principalChanged: false,
    })
  })

  test('a resolution that kept nothing is unproven, never unchanged', () => {
    expect(recheckScope(undefined, IN_P1)).toEqual({ status: 'unproven' })
  })

  test('a refusal names axes, never the values on either side', () => {
    const outcome = recheckScope(kept(), {
      scope: { ...IN_P1.scope, project: 'p-secret' },
      principal: 'user:mallory',
    })
    const wire = JSON.stringify(outcome)
    for (const value of ['p-secret', 'p1', 'user:mallory', 'user:ada']) expect(wire).not.toContain(value)
  })
})

// ── AT-COR-036-01, the host half ────────────────────────────────────────────

describe('hydrating a result under the scope it was resolved in', () => {
  test('a hydration whose project changed since resolution is refused and fetches nothing', async () => {
    const fixture = await owner()
    const force = new Force(structuredClone(IN_P1))
    const retained = kept()
    const pointer = pointerOf(fixture.result)

    // Positive control: in the scope it was resolved in, the result hydrates,
    // and the recorder saw the load.
    const same = await hydrateResult(pointer, retained, force.read, (p) => fixture.loadResult(p))
    expect(same).toEqual({ status: 'hydrated', value: fixture.result })
    expect(fixture.loads).toEqual([`result:${fixture.result.id}`])

    // The project changed since resolution: refused, and the owner was not asked again.
    force.now = { ...IN_P1, scope: { ...IN_P1.scope, project: 'p2' } }
    const moved = await hydrateResult(pointer, retained, force.read, (p) => fixture.loadResult(p))
    expect(moved).toEqual({
      status: 'refused',
      recheck: { status: 'changed', axes: ['project'], principalChanged: false },
      loaded: false,
    })
    expect(fixture.loads).toHaveLength(1)

    // Back in the scope it was resolved in, the same pointer hydrates again.
    force.now = structuredClone(IN_P1)
    expect((await hydrateResult(pointer, retained, force.read, (p) => fixture.loadResult(p))).status).toBe(
      'hydrated',
    )
    expect(fixture.loads).toHaveLength(2)
  })

  test('a changed principal is refused even when the project is the same', async () => {
    const fixture = await owner()
    const force = new Force({ ...IN_P1, principal: 'user:mallory' })
    const outcome = await hydrateResult(pointerOf(fixture.result), kept(), force.read, (p) =>
      fixture.loadResult(p),
    )
    expect(outcome).toEqual({
      status: 'refused',
      recheck: { status: 'changed', axes: [], principalChanged: true },
      loaded: false,
    })
    expect(fixture.loads).toEqual([])
  })

  test('a resolution that kept no scope is not replayed, and one that did is', async () => {
    const fixture = await owner()
    const force = new Force(structuredClone(IN_P1))
    const pointer = pointerOf(fixture.result)
    const unproven = await hydrateResult(pointer, undefined, force.read, (p) => fixture.loadResult(p))
    expect(unproven).toEqual({ status: 'refused', recheck: { status: 'unproven' }, loaded: false })
    expect(fixture.loads).toEqual([])
    // Control: the same pointer with its scope kept hydrates.
    const proven = await hydrateResult(pointer, kept(), force.read, (p) => fixture.loadResult(p))
    expect(proven.status).toBe('hydrated')
    expect(fixture.loads).toHaveLength(1)
  })

  test('what was fetched for the old scope is dropped when the scope changes during the load', async () => {
    const fixture = await owner()
    const force = new Force(structuredClone(IN_P1))
    const pointer = pointerOf(fixture.result)
    // Control: with the scope steady through the load, the value is returned.
    const steady = await hydrateResult(pointer, kept(), force.read, (p) => fixture.loadResult(p))
    expect(steady).toEqual({ status: 'hydrated', value: fixture.result })

    fixture.duringLoad = () => {
      force.now = { ...IN_P1, principal: 'user:mallory' }
    }
    const switched = await hydrateResult(pointer, kept(), force.read, (p) => fixture.loadResult(p))
    expect(switched).toEqual({
      status: 'refused',
      recheck: { status: 'changed', axes: [], principalChanged: true },
      loaded: true,
    })
    // The fetch happened (the recorder saw it) and its value did not leave the guard.
    expect(fixture.loads).toHaveLength(2)
    expect('value' in switched).toBe(false)
  })

  test('a failing load is the owner failing, not a scope refusal', async () => {
    const fixture = await owner()
    fixture.unreachable = true
    const force = new Force(structuredClone(IN_P1))
    await expect(
      hydrateResult(pointerOf(fixture.result), kept(), force.read, (p) => fixture.loadResult(p)),
    ).rejects.toThrow('owner unreachable')
    // Control: the same call against a reachable owner hydrates.
    fixture.unreachable = false
    const outcome = await hydrateResult(pointerOf(fixture.result), kept(), force.read, (p) =>
      fixture.loadResult(p),
    )
    expect(outcome.status).toBe('hydrated')
  })
})

describe('hydrating a source under the scope it was resolved in', () => {
  test('a source is hydrated in its scope and refused in another project, with nothing fetched', async () => {
    const fixture = await owner()
    const force = new Force(structuredClone(IN_P1))
    const retained = kept()

    const same = await hydrateSource(SOURCE, retained, force.read, (s) => fixture.loadSource(s))
    expect(same).toEqual({ status: 'hydrated', value: 'the source text at position 7' })
    expect(fixture.loads).toEqual(['source:heat'])

    force.now = { ...IN_P1, scope: { ...IN_P1.scope, project: 'p2' } }
    const moved = await hydrateSource(SOURCE, retained, force.read, (s) => fixture.loadSource(s))
    expect(moved).toEqual({
      status: 'refused',
      recheck: { status: 'changed', axes: ['project'], principalChanged: false },
      loaded: false,
    })
    expect(fixture.loads).toHaveLength(1)
  })

  test('a commit source is guarded the same way', async () => {
    const fixture = await owner()
    const commit: ArtifactSourceRef = { kind: 'commit', repository: 'heat', commit: 'abc123' }
    const outcome = await hydrateSource(
      commit,
      kept(),
      new Force({ ...IN_P1, scope: { tenant: 't1' } }).read,
      (s) => fixture.loadSource(s),
    )
    expect(outcome.status).toBe('refused')
    expect(fixture.loads).toEqual([])
    const control = await hydrateSource(commit, kept(), new Force(structuredClone(IN_P1)).read, (s) =>
      fixture.loadSource(s),
    )
    expect(control.status).toBe('hydrated')
    expect(fixture.loads).toEqual(['source:abc123'])
  })
})

describe('the guard itself', () => {
  test('reads the scope in force on every call, not once', async () => {
    let reads = 0
    const outcome = await hydrateUnderScope(
      kept(),
      () => {
        reads += 1
        return structuredClone(IN_P1)
      },
      async () => 'loaded',
    )
    expect(outcome).toEqual({ status: 'hydrated', value: 'loaded' })
    // Once before the load and once after it.
    expect(reads).toBe(2)
  })

  test('revocation without changing scope strings bumps authorityGeneration, purges protected cache, and discards in-flight loads', async () => {
    const fixture = await owner()
    const authority = new ScopeAuthority(structuredClone(IN_P1))
    const cache = new ScopedProtectedCache<string, ResultRef>(authority)
    const pointer = pointerOf(fixture.result)

    const first = await hydrateResult(pointer, kept(), authority.read, (p) => fixture.loadResult(p), {
      authority,
      cache,
      cacheKey: pointer.id,
    })
    expect(first).toEqual({ status: 'hydrated', value: fixture.result })
    expect(cache.get(pointer.id, kept())).toEqual(fixture.result)

    // Revoke WITHOUT changing scope strings while a load is in flight.
    fixture.duringLoad = () => {
      authority.observeRevocation('owner_403')
    }
    const revokedInFlight = await hydrateResult(
      pointer,
      kept(),
      authority.read,
      (p) => fixture.loadResult(p),
      { authority, cache, cacheKey: pointer.id },
    )
    expect(revokedInFlight).toEqual({
      status: 'refused',
      recheck: { status: 'revoked' },
      loaded: true,
    })
    expect('value' in revokedInFlight).toBe(false)
    expect(cache.size).toBe(0)
    expect(cache.get(pointer.id, kept())).toBeUndefined()
  })

  test('an ABA scope switch (p1 -> p2 -> p1) while a load is in flight is rejected by authorityGeneration', async () => {
    const fixture = await owner()
    const authority = new ScopeAuthority(structuredClone(IN_P1))
    const pointer = pointerOf(fixture.result)

    fixture.duringLoad = () => {
      authority.setScope({ ...IN_P1, scope: { ...IN_P1.scope, project: 'p2' } })
      authority.setScope(structuredClone(IN_P1))
    }
    const aba = await hydrateResult(pointer, kept(), authority.read, (p) => fixture.loadResult(p))
    expect(aba).toEqual({
      status: 'refused',
      recheck: { status: 'revoked' },
      loaded: true,
    })
    expect('value' in aba).toBe(false)
  })

  test('changing any individual axis immediately purges protected cache and refuses older-generation admission', async () => {
    const fullInForce: ScopeInForce = {
      scope: { tenant: 't1', project: 'p1', agent: 'a1', connection: 'c1' },
      principal: 'user:ada',
    }
    const fullRetained: ResolvedUnder = {
      scope: fullInForce.scope,
      authority: { principal: fullInForce.principal, operation: 'resolve' },
    }
    const mutations: Array<ScopeInForce> = [
      { ...fullInForce, scope: { ...fullInForce.scope, tenant: 't2' } },
      { ...fullInForce, principal: 'user:bob' },
      { ...fullInForce, scope: { ...fullInForce.scope, project: 'p2' } },
      { ...fullInForce, scope: { ...fullInForce.scope, agent: 'a2' } },
      { ...fullInForce, scope: { ...fullInForce.scope, connection: 'c2' } },
    ]
    for (const next of mutations) {
      const authority = new ScopeAuthority(structuredClone(fullInForce))
      const cache = new ScopedProtectedCache<string, string>(authority)
      const gen = authority.generation
      expect(cache.set('k', 'protected-value', fullRetained, gen)).toBe(true)
      expect(cache.get('k', fullRetained)).toBe('protected-value')

      authority.setScope(next)
      expect(cache.size).toBe(0)
      expect(cache.get('k', fullRetained)).toBeUndefined()
      // Attempting to admit with stale generation or stale scope is refused.
      expect(cache.set('k', 'late-value', fullRetained, gen)).toBe(false)
      expect(cache.size).toBe(0)
    }
  })
})
