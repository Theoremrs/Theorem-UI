// SOURCING: bun:test over src/lib/theorem/resources.ts, artifact-store.ts,
// app-artifacts.ts, and artifact-runtime/context.ts for RC-12 acceptance checks:
// immutable artifact publication, scoped resource reopen (/api/resources/v1/reopen),
// 5-axis invalidation, mid-flight context switch, revocation without scope change,
// and legacy unscoped handle refusal.
import { describe, expect, test } from 'bun:test'
import { appDocumentFixture } from '../../../test/blocks/app-documents'
import { backend } from '../../../test/blocks/artifact-backend'
import {
  ScopeAuthority,
  ScopedProtectedCache,
  digestBytes,
  hydrateResult,
  readResolvedUnder,
  resultLocation,
  resultRef,
} from '../blocks/artifact-runtime'
import type {
  ArtifactSourceRef,
  Digest,
  ReferenceLocation,
  ResolutionScope,
  ResolvedUnder,
  ResultRef,
  ScopeInForce,
} from '../blocks/artifact-runtime'
import { appArtifacts } from './app-artifacts'
import { AppDocument } from './apps'
import { artifactStore } from './artifact-store'
import {
  RESOURCES_ROUTE,
  RESOURCE_REFERENCE_CONTRACT,
  ResourceApiError,
  callerContextFromScope,
  readReopenResourceResponse,
  readResolvedResource,
  reopenAndHydrateDocumentSource,
  reopenAndHydrateResult,
  resourceClient,
} from './resources'
import type {
  ReopenResourceRequest,
  ReopenResourceResponse,
  ResolveResourcesRequest,
  ResolveResourcesResponse,
  ResolvedResource,
} from './resources'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const BASE_SCOPE: ResolutionScope = {
  tenant: 't1',
  project: 'p1',
  agent: 'a1',
  connection: 'c1',
}

const BASE_IN_FORCE: ScopeInForce = {
  scope: BASE_SCOPE,
  principal: 'user:ada',
}

interface ResourceFixtureState {
  authTenant: string
  authPrincipal: string
  revoked: boolean
  http403OnReopen: boolean
  stalePinCurrent?: string
  resolveCalls: number
  reopenCalls: number
  ownerChecks: number
  lastHeaders?: Record<string, string>
  lastReopenBody?: unknown
  available: Map<
    string,
    {
      location: ReferenceLocation
      currentRevision?: number | string
      selectedRevision?: number | string
      revisionKind?: ReferenceLocation['revisionKind']
      provider: string
      label: string
    }
  >
}

function createResourceServerFixture(initial: Partial<ResourceFixtureState> = {}) {
  const state: ResourceFixtureState = {
    authTenant: initial.authTenant ?? BASE_SCOPE.tenant,
    authPrincipal: initial.authPrincipal ?? BASE_IN_FORCE.principal,
    revoked: initial.revoked ?? false,
    http403OnReopen: initial.http403OnReopen ?? false,
    stalePinCurrent: initial.stalePinCurrent,
    resolveCalls: 0,
    reopenCalls: 0,
    ownerChecks: 0,
    available: initial.available ?? new Map(),
  }

  let beforeRespond: ((path: string) => Promise<void>) | undefined

  const resourceKey = (loc: ReferenceLocation) =>
    loc.resource.kind === 'artifact'
      ? `artifact:${loc.resource.artifactId}`
      : loc.resource.kind === 'graph-object'
        ? `graph-object:${loc.resource.objectId}`
        : JSON.stringify(loc.resource)

  const makeScope = (context?: {
    project?: string
    agent?: string
    connection?: string
  }): ResolutionScope => ({
    tenant: state.authTenant,
    ...(context?.project !== undefined ? { project: context.project } : {}),
    ...(context?.agent !== undefined ? { agent: context.agent } : {}),
    ...(context?.connection !== undefined ? { connection: context.connection } : {}),
  })

  const evaluateOwner = (
    location: ReferenceLocation,
    scope: ResolutionScope,
  ): { resolved: ResolvedResource; pin?: { status: 'held' } | { status: 'stale'; current: number | string } } => {
    state.ownerChecks += 1
    const entry = state.available.get(resourceKey(location))
    if (state.revoked || !entry) {
      return {
        resolved: {
          reference: location,
          state: 'not_found',
          provider: entry?.provider ?? 'theorem.apps.artifacts',
          operations: [],
        },
      }
    }
    if (state.stalePinCurrent !== undefined && location.revision !== undefined) {
      return {
        resolved: {
          reference: location,
          state: 'unavailable',
          provider: entry.provider,
          currentRevision: state.stalePinCurrent,
          operations: [],
        },
        pin: { status: 'stale', current: state.stalePinCurrent },
      }
    }
    const resolvedUnder: ResolvedUnder = {
      scope,
      authority: { principal: state.authPrincipal, operation: 'resolve' },
    }
    return {
      resolved: {
        reference: entry.location,
        state: 'available',
        provider: entry.provider,
        display: { label: entry.label, icon: 'artifact', typeLabel: 'Artifact result' },
        currentRevision: entry.currentRevision,
        selectedRevision: entry.selectedRevision,
        revisionKind: entry.revisionKind,
        operations: ['resolve', 'preview'],
        resolvedUnder,
      },
      pin: location.revision !== undefined ? { status: 'held' } : undefined,
    }
  }

  const request = async (input: string, init: RequestInit): Promise<Response> => {
    const url = new URL(input, 'https://theorem.test')
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    state.lastHeaders = headers
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}

    if (beforeRespond) await beforeRespond(url.pathname)

    if (url.pathname === `${RESOURCES_ROUTE}/resolve`) {
      state.resolveCalls += 1
      const req = body as unknown as ResolveResourcesRequest
      const scope = makeScope(req.context)
      const results = req.references.map((location, index) => {
        const evaluated = evaluateOwner(location, scope)
        return {
          index,
          state: evaluated.resolved.state,
          resolved: evaluated.resolved,
          ...(evaluated.pin ? { pin: evaluated.pin } : {}),
        }
      })
      const payload: ResolveResourcesResponse = {
        contract: RESOURCE_REFERENCE_CONTRACT,
        results,
      }
      return Response.json(payload, { status: 200 })
    }

    if (url.pathname === `${RESOURCES_ROUTE}/reopen`) {
      state.reopenCalls += 1
      state.lastReopenBody = body
      if (state.http403OnReopen) {
        return Response.json(
          { code: 'permission_revoked', detail: 'Access was revoked by the owner.' },
          { status: 403 },
        )
      }
      const req = body as unknown as ReopenResourceRequest
      const retained = req.resource.resolvedUnder
      if (!retained) {
        const unproven: ReopenResourceResponse = {
          contract: RESOURCE_REFERENCE_CONTRACT,
          status: 'scope_unproven',
        }
        return Response.json(unproven, { status: 200 })
      }
      const nowScope = makeScope(req.context)
      const axes = (['tenant', 'project', 'agent', 'connection'] as const).filter(
        (axis) => retained.scope[axis] !== nowScope[axis],
      )
      const principalChanged = retained.authority.principal !== state.authPrincipal
      if (axes.length > 0 || principalChanged) {
        const changed: ReopenResourceResponse = {
          contract: RESOURCE_REFERENCE_CONTRACT,
          status: 'scope_changed',
          axes,
          principalChanged,
        }
        return Response.json(changed, { status: 200 })
      }
      const evaluated = evaluateOwner(req.resource.reference, nowScope)
      const answered: ReopenResourceResponse = {
        contract: RESOURCE_REFERENCE_CONTRACT,
        status: 'answered',
        result: {
          index: 0,
          state: evaluated.resolved.state,
          resolved: evaluated.resolved,
          ...(evaluated.pin ? { pin: evaluated.pin } : {}),
        },
      }
      return Response.json(answered, { status: 200 })
    }

    return Response.json({ code: 'route_not_found' }, { status: 404 })
  }

  return {
    state,
    request,
    setBeforeRespond(hook: ((path: string) => Promise<void>) | undefined) {
      beforeRespond = hook
    },
  }
}

async function makeCsvResult(text: string, documentId = 'app-doc-1', position = '1') {
  const bytes = new TextEncoder().encode(text)
  const digest = await digestBytes(bytes)
  const source: ArtifactSourceRef = {
    kind: 'document',
    documentId,
    position,
    contentDigest: `sha256:${position.padStart(64, 'a')}`,
  }
  const result = await resultRef({
    content: digest,
    bytes: String(bytes.length),
    mediaType: 'text/csv',
    provenance: {
      kind: 'computed',
      source,
      operation: { schema: 'theorem.operation', version: '1', name: 'export-csv' },
      inputs: { table: digest },
    },
    reproducibility: 'deterministic',
  })
  return { result, bytes, digest, source }
}

describe('RC-12 UI: typed native /api/resources/v1/reopen, scoped hydration, authority invalidation, and immutable artifact integrity', () => {
  test('AT-1: published immutable generation reopens with exact verified bytes & provenance even after staging/latest bytes change', async () => {
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const stagedUploads = new Map<string, Uint8Array>()
    const sealedGenerations = new Map<string, Uint8Array>()
    const results = new Map<string, ResultRef>()
    let latestResultId: Digest | undefined

    const original = await makeCsvResult('slot,guest\n18:00,Ada\n', 'app-doc-1', '1')
    stagedUploads.set('upload-1', original.bytes.slice())

    const store = artifactStore({
      authority,
      csrf: async () => 'current',
      request: async (input, init) => {
        const url = new URL(input, 'https://theorem.test')
        const route = url.pathname.split('/').at(-1)!
        const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        if (init.method === 'POST' && route === 'blobs') {
          if (typeof body.upload_id === 'string') {
            const staged = stagedUploads.get(body.upload_id)
            if (!staged) {
              return Response.json({ code: 'artifact_upload_not_found' }, { status: 404 })
            }
            const actualDigest = await digestBytes(staged)
            if (actualDigest !== body.digest || String(staged.length) !== body.bytes) {
              return Response.json({ code: 'artifact_upload_mismatch' }, { status: 400 })
            }
            // Seal immutable copy so later staging edits cannot alter accepted generation.
            sealedGenerations.set(actualDigest, staged.slice())
            return Response.json({ digest: actualDigest, bytes: String(staged.length) })
          }
          const raw = Uint8Array.from(atob(String(body.base64)), (c) => c.charCodeAt(0))
          const d = await digestBytes(raw)
          sealedGenerations.set(d, raw.slice())
          return Response.json({ digest: d, bytes: String(raw.length) })
        }
        if (init.method === 'GET' && route === 'blobs') {
          const d = url.searchParams.get('digest')!
          const held = sealedGenerations.get(d)
          if (!held) return Response.json({ code: 'artifact_blob_not_found' }, { status: 404 })
          return Response.json({
            digest: d,
            bytes: String(held.length),
            base64: btoa(String.fromCharCode(...held)),
          })
        }
        if (init.method === 'POST' && route === 'results') {
          const rec = body as unknown as ResultRef
          results.set(rec.id, rec)
          latestResultId = rec.id
          return Response.json(rec)
        }
        if (init.method === 'GET' && route === 'results') {
          const id = url.searchParams.get('result_id')!
          const held = results.get(id)
          if (!held) return Response.json({ code: 'artifact_result_not_found' }, { status: 404 })
          return Response.json(held)
        }
        return Response.json({ code: 'route_not_found' }, { status: 404 })
      },
    })

    // Publish staged upload into an immutable generation, then record the result.
    const sealed = await store.putStagedBlob({
      uploadId: 'upload-1',
      digest: original.digest,
      bytes: String(original.bytes.length),
    })
    expect(sealed).toEqual({ digest: original.digest, bytes: String(original.bytes.length) })
    const savedResult = await store.putResult(original.result, original.bytes)
    expect(savedResult).toEqual(original.result)

    // Register pinned location in resource facade and resolve under scope.
    const server = createResourceServerFixture()
    const pinnedLocation = resultLocation(original.result)
    server.state.available.set(`artifact:${original.result.id}`, {
      location: pinnedLocation,
      currentRevision: original.digest,
      selectedRevision: original.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: original.result.mediaType,
    })

    const client = resourceClient({ request: server.request, authority })
    const resolved = await client.resolve([pinnedLocation])
    const retainedHandle = resolved.results[0]!.resolved!
    expect(retainedHandle.resolvedUnder).toEqual({
      scope: BASE_SCOPE,
      authority: { principal: 'user:ada', operation: 'resolve' },
    })

    // Mutate staging upload AND publish a newer "latest" generation.
    stagedUploads.set('upload-1', new TextEncoder().encode('slot,guest\n18:00,MUTATED\n'))
    const newer = await makeCsvResult('slot,guest\n19:00,Grace\n', 'app-doc-1', '2')
    await store.putResult(newer.result, newer.bytes)
    expect(latestResultId).toBe(newer.result.id)

    // Reopen the accepted pinned handle: exact verified bytes & provenance remain unchanged.
    const reopened = await reopenAndHydrateResult(client, store, retainedHandle)
    expect(reopened.status).toBe('hydrated')
    if (reopened.status === 'hydrated') {
      expect(reopened.result).toEqual(original.result)
      expect(reopened.result.provenance).toEqual(original.result.provenance)
      expect(reopened.result.mediaType).toBe('text/csv')
      expect(reopened.result.bytes).toBe(String(original.bytes.length))
      expect(reopened.bytes).toEqual(original.bytes)
      expect(new TextDecoder().decode(reopened.bytes)).toBe('slot,guest\n18:00,Ada\n')
    }
  })

  test('AT-2: corrupt or missing retained bytes produce typed failures with zero silent substitution', async () => {
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const fake = backend()
    const store = artifactStore({
      authority,
      csrf: async () => 'current',
      request: async (input, init) => {
        const url = new URL(input, 'https://theorem.test')
        const route = url.pathname.split('/').at(-1)!
        if (init.method === 'GET' && route === 'blobs') {
          const digest = url.searchParams.get('digest')!
          const held = fake.blobs.get(digest)
          if (!held) {
            return Response.json(
              { code: 'artifact_blob_not_found', message: 'sealed object missing' },
              { status: 404 },
            )
          }
          return Response.json({
            digest,
            bytes: String(held.length),
            base64: btoa(String.fromCharCode(...held)),
          })
        }
        return (fake.store as unknown as { __unused?: never })
          ? new Response(null, { status: 404 })
          : new Response(null, { status: 404 })
      },
    })
    // Use fake.store directly for write, then verify corrupt/missing reads through real artifactStore.
    const sample = await makeCsvResult('a,b\n1,2\n')
    const newer = await makeCsvResult('a,b\n9,9\n', 'app-doc-1', '2')
    await fake.store.putResult(sample.result, sample.bytes)
    await fake.store.putResult(newer.result, newer.bytes)

    const retained: ResolvedUnder = {
      scope: BASE_SCOPE,
      authority: { principal: 'user:ada', operation: 'resolve' },
    }

    // 2a: Corrupt retained blob bytes -> typed artifact_blob_mismatch, no fallback to newer/latest.
    fake.blobs.set(sample.digest, new TextEncoder().encode('CORRUPTED BYTES'))
    await expect(
      fake.store.hydrateResult({ id: sample.result.id, content: sample.digest }, retained, {
        authority,
      }),
    ).rejects.toMatchObject({
      name: 'ArtifactRefused',
      code: 'artifact_blob_mismatch',
    })

    // 2b: Missing retained blob bytes -> typed 404 artifact_blob_not_found, zero silent substitution.
    fake.blobs.delete(sample.digest)
    await expect(
      fake.store.hydrateResult({ id: sample.result.id, content: sample.digest }, retained, {
        authority,
      }),
    ).rejects.toMatchObject({
      name: 'ArtifactRefused',
      status: 404,
      code: 'artifact_blob_not_found',
    })

    // 2c: Corrupt base64 response -> typed ArtifactRefused (artifact_blob_corrupt), never raw DOMException.
    const corruptBase64Store = artifactStore({
      authority,
      request: async () => Response.json({ base64: '!!!not-valid-base64!!!' }, { status: 200 }),
    })
    await expect(corruptBase64Store.blob(sample.digest)).rejects.toMatchObject({
      name: 'ArtifactRefused',
      code: 'artifact_blob_corrupt',
    })

    // 2d: Stale pin from /api/resources/v1/reopen -> typed stale_pin, never substitutes current bytes.
    const server = createResourceServerFixture({ stalePinCurrent: newer.digest })
    const pinnedLocation = resultLocation(sample.result)
    server.state.available.set(`artifact:${sample.result.id}`, {
      location: pinnedLocation,
      currentRevision: newer.digest,
      selectedRevision: sample.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: sample.result.mediaType,
    })
    const retainedHandle: ResolvedResource = {
      reference: pinnedLocation,
      state: 'available',
      provider: 'theorem.apps.artifacts',
      operations: ['resolve', 'preview'],
      resolvedUnder: retained,
    }
    const client = resourceClient({ request: server.request, authority })
    const staleOutcome = await reopenAndHydrateResult(client, store, retainedHandle)
    expect(staleOutcome).toEqual({ status: 'stale_pin', current: newer.digest })
  })

  test('AT-3: individually changing each of the 5 axes (tenant, principal, project, agent, connection) invalidates protected cache and reports scope_changed', async () => {
    const sample = await makeCsvResult('secret,row\n1,alpha\n')
    const fake = backend()
    await fake.store.putResult(sample.result, sample.bytes)
    const pinnedLocation = resultLocation(sample.result)

    const axesCases: Array<{
      axis: 'tenant' | 'principal' | 'project' | 'agent' | 'connection'
      next: ScopeInForce
      expectedAxes: Array<'tenant' | 'project' | 'agent' | 'connection'>
      expectedPrincipalChanged: boolean
    }> = [
      {
        axis: 'tenant',
        next: { scope: { ...BASE_SCOPE, tenant: 't2' }, principal: 'user:ada' },
        expectedAxes: ['tenant'],
        expectedPrincipalChanged: false,
      },
      {
        axis: 'principal',
        next: { scope: { ...BASE_SCOPE }, principal: 'user:mallory' },
        expectedAxes: [],
        expectedPrincipalChanged: true,
      },
      {
        axis: 'project',
        next: { scope: { ...BASE_SCOPE, project: 'p2' }, principal: 'user:ada' },
        expectedAxes: ['project'],
        expectedPrincipalChanged: false,
      },
      {
        axis: 'agent',
        next: { scope: { ...BASE_SCOPE, agent: 'a2' }, principal: 'user:ada' },
        expectedAxes: ['agent'],
        expectedPrincipalChanged: false,
      },
      {
        axis: 'connection',
        next: { scope: { ...BASE_SCOPE, connection: 'c2' }, principal: 'user:ada' },
        expectedAxes: ['connection'],
        expectedPrincipalChanged: false,
      },
    ]

    for (const testCase of axesCases) {
      const authority = new ScopeAuthority(BASE_IN_FORCE)
      const cache = new ScopedProtectedCache<string, { result: ResultRef; bytes: Uint8Array }>(
        authority,
      )
      const server = createResourceServerFixture()
      server.state.available.set(`artifact:${sample.result.id}`, {
        location: pinnedLocation,
        currentRevision: sample.digest,
        selectedRevision: sample.digest,
        revisionKind: 'content_digest',
        provider: 'theorem.apps.artifacts',
        label: sample.result.mediaType,
      })
      const client = resourceClient({ request: server.request, authority })
      const resolved = await client.resolve([pinnedLocation])
      const handle = resolved.results[0]!.resolved!

      // Hydrate in original scope and verify protected cache holds it.
      const before = await fake.store.hydrateResult(
        { id: sample.result.id, content: sample.digest },
        handle.resolvedUnder,
        { authority, cache },
      )
      expect(before.status).toBe('hydrated')
      expect(cache.get(sample.result.id, handle.resolvedUnder)).toBeDefined()

      // Switch ONLY this single axis.
      authority.setScope(testCase.next)
      server.state.authTenant = testCase.next.scope.tenant
      server.state.authPrincipal = testCase.next.principal

      // 1) Protected cache was immediately purged.
      expect(cache.size).toBe(0)
      expect(cache.get(sample.result.id, handle.resolvedUnder)).toBeUndefined()

      // 2) Local hydration refuses before calling the store.
      const callsBeforeHydrate = fake.log.length
      const refused = await fake.store.hydrateResult(
        { id: sample.result.id, content: sample.digest },
        handle.resolvedUnder,
        { authority, cache },
      )
      expect(refused).toEqual({
        status: 'refused',
        recheck: {
          status: 'changed',
          axes: testCase.expectedAxes,
          principalChanged: testCase.expectedPrincipalChanged,
        },
        loaded: false,
      })
      expect(fake.log.length).toBe(callsBeforeHydrate)

      // 3) Wire /api/resources/v1/reopen reports scope_changed and never asks the owner.
      const ownerChecksBeforeReopen = server.state.ownerChecks
      const reopenOutcome = await client.reopen(handle)
      expect(reopenOutcome).toEqual({
        contract: RESOURCE_REFERENCE_CONTRACT,
        status: 'scope_changed',
        axes: testCase.expectedAxes,
        principalChanged: testCase.expectedPrincipalChanged,
      })
      expect(server.state.ownerChecks).toBe(ownerChecksBeforeReopen)

      // 4) Reopen-and-hydrate surfaces scope_changed and does not populate cache.
      const fullOutcome = await reopenAndHydrateResult(client, fake.store, handle, { cache })
      expect(fullOutcome).toEqual({
        status: 'scope_changed',
        axes: testCase.expectedAxes,
        principalChanged: testCase.expectedPrincipalChanged,
      })
      expect(cache.size).toBe(0)
    }
  })

  test('AT-4: changing context while an async fetch/hydration is in flight discards the late response and never commits stale state', async () => {
    const sample = await makeCsvResult('secret,in-flight\n1,yes\n')
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const cache = new ScopedProtectedCache<string, { result: ResultRef; bytes: Uint8Array }>(
      authority,
    )
    const gate = deferred<void>()
    let committedState: Uint8Array | undefined

    const server = createResourceServerFixture()
    const pinnedLocation = resultLocation(sample.result)
    server.state.available.set(`artifact:${sample.result.id}`, {
      location: pinnedLocation,
      currentRevision: sample.digest,
      selectedRevision: sample.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: sample.result.mediaType,
    })

    const client = resourceClient({ request: server.request, authority })
    const handle = (await client.resolve([pinnedLocation])).results[0]!.resolved!

    const fake = backend()
    await fake.store.putResult(sample.result, sample.bytes)
    const slowStore = {
      ...fake.store,
      async openResult(id: Digest, expectedContent?: Digest) {
        await gate.promise
        return fake.store.openResult(id, expectedContent)
      },
      async hydrateResult(
        pointer: { id: Digest; content?: Digest },
        retained: ResolvedUnder | undefined,
        options?: { authority?: ScopeAuthority; cache?: ScopedProtectedCache<string, { result: ResultRef; bytes: Uint8Array }> },
      ) {
        return hydrateResult(
          pointer,
          retained,
          (options?.authority ?? authority).read,
          async (p) => {
            await gate.promise
            return fake.store.openResult(p.id, p.content)
          },
          { cache: options?.cache, cacheKey: pointer.id, authority: options?.authority ?? authority },
        )
      },
    }

    // Start async hydration while in p1.
    const inFlight = slowStore.hydrateResult(
      { id: sample.result.id, content: sample.digest },
      handle.resolvedUnder,
      { authority, cache },
    )

    // Switch project while fetch is in flight.
    authority.setScope({
      scope: { ...BASE_SCOPE, project: 'p2' },
      principal: 'user:ada',
    })

    // Late response arrives.
    gate.resolve()
    const outcome = await inFlight
    if (outcome.status === 'hydrated') committedState = outcome.value.bytes

    expect(outcome).toEqual({
      status: 'refused',
      recheck: { status: 'changed', axes: ['project'], principalChanged: false },
      loaded: true,
    })
    expect(committedState).toBeUndefined()
    expect(cache.size).toBe(0)

    // Also test mid-flight scope switch during /api/resources/v1/reopen itself.
    const authority2 = new ScopeAuthority(BASE_IN_FORCE)
    const reopenGate = deferred<void>()
    server.setBeforeRespond(async (pathname) => {
      if (pathname === `${RESOURCES_ROUTE}/reopen`) {
        await reopenGate.promise
      }
    })
    const client2 = resourceClient({ request: server.request, authority: authority2 })
    const inFlightReopen = client2.reopen(handle)
    authority2.setScope({
      scope: { ...BASE_SCOPE, agent: 'a-other' },
      principal: 'user:ada',
    })
    reopenGate.resolve()
    const reopenAfterSwitch = await inFlightReopen
    expect(reopenAfterSwitch).toEqual({
      contract: RESOURCE_REFERENCE_CONTRACT,
      status: 'scope_changed',
      axes: ['agent'],
      principalChanged: false,
    })
    server.setBeforeRespond(undefined)
  })

  test('AT-5: revoking permission WITHOUT changing scope strings invalidates protected cache and prevents in-flight pre-revocation response from committing', async () => {
    const sample = await makeCsvResult('top,secret\n1,42\n')
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const cache = new ScopedProtectedCache<string, { result: ResultRef; bytes: Uint8Array }>(
      authority,
    )
    const fake = backend()
    await fake.store.putResult(sample.result, sample.bytes)

    const pinnedLocation = resultLocation(sample.result)
    const server = createResourceServerFixture()
    server.state.available.set(`artifact:${sample.result.id}`, {
      location: pinnedLocation,
      currentRevision: sample.digest,
      selectedRevision: sample.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: sample.result.mediaType,
    })
    const client = resourceClient({ request: server.request, authority })
    const handle = (await client.resolve([pinnedLocation])).results[0]!.resolved!

    // Populate protected cache at generation 1.
    const initial = await fake.store.hydrateResult(
      { id: sample.result.id, content: sample.digest },
      handle.resolvedUnder,
      { authority, cache },
    )
    expect(initial.status).toBe('hydrated')
    expect(cache.get(sample.result.id, handle.resolvedUnder)).toBeDefined()
    const genBefore = authority.generation

    // Start an in-flight pre-revocation hydration at generation 1.
    const gate = deferred<void>()
    const inFlightPreRevocation = hydrateResult(
      { id: sample.result.id, content: sample.digest },
      handle.resolvedUnder,
      authority.read,
      async (p) => {
        await gate.promise
        return fake.store.openResult(p.id, p.content)
      },
      { authority, cache, cacheKey: sample.result.id },
    )

    // Observe HTTP 403 revocation WITHOUT changing any of the 5 scope strings!
    server.state.http403OnReopen = true
    await expect(client.reopen(handle)).rejects.toBeInstanceOf(ResourceApiError)

    // Scope strings are identical, authorityGeneration bumped, protected cache already empty!
    expect(authority.current().scope).toEqual(BASE_SCOPE)
    expect(authority.current().principal).toBe('user:ada')
    expect(authority.generation).toBeGreaterThan(genBefore)
    expect(cache.size).toBe(0)
    expect(cache.get(sample.result.id, handle.resolvedUnder)).toBeUndefined()

    // Now the pre-revocation async fetch resolves with 200 + old bytes: MUST be discarded!
    gate.resolve()
    const lateOutcome = await inFlightPreRevocation
    expect(lateOutcome).toEqual({
      status: 'refused',
      recheck: { status: 'revoked' },
      loaded: true,
    })
    expect('value' in lateOutcome).toBe(false)
    expect(cache.size).toBe(0)

    // Also verify non-disclosing reopen (`answered` with `state: 'not_found'`) revokes cache
    // WITHOUT changing scope strings, and matching scope strings never bypass owner reauthorization.
    server.state.http403OnReopen = false
    const rehydrated = await fake.store.hydrateResult(
      { id: sample.result.id, content: sample.digest },
      handle.resolvedUnder,
      { authority, cache },
    )
    expect(rehydrated.status).toBe('hydrated')
    expect(cache.get(sample.result.id, handle.resolvedUnder)).toBeDefined()

    server.state.revoked = true
    const checksBefore = server.state.ownerChecks
    const revokedReopen = await reopenAndHydrateResult(client, fake.store, handle, { cache })
    expect(server.state.ownerChecks).toBe(checksBefore + 1)
    expect(revokedReopen).toEqual({ status: 'unavailable', state: 'not_found' })
    expect(cache.size).toBe(0)
  })

  test('AT-6: legacy unscoped handle (resolvedUnder absent) requires fresh authorized resolution and is never silently trusted', async () => {
    const sample = await makeCsvResult('legacy,data\n1,old\n')
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const cache = new ScopedProtectedCache<string, { result: ResultRef; bytes: Uint8Array }>(
      authority,
    )
    const fake = backend()
    await fake.store.putResult(sample.result, sample.bytes)

    const pinnedLocation = resultLocation(sample.result)
    const server = createResourceServerFixture()
    server.state.available.set(`artifact:${sample.result.id}`, {
      location: pinnedLocation,
      currentRevision: sample.digest,
      selectedRevision: sample.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: sample.result.mediaType,
    })
    const client = resourceClient({ request: server.request, authority })

    const legacyHandle: ResolvedResource = {
      reference: pinnedLocation,
      state: 'available',
      provider: 'theorem.apps.artifacts',
      operations: ['resolve', 'preview'],
      // resolvedUnder intentionally absent (legacy unscoped handle)
    }

    // 1) Local hydration refuses unproven legacy handle without touching the store.
    const storeCallsBefore = fake.log.length
    const localRefusal = await fake.store.hydrateResult(
      { id: sample.result.id, content: sample.digest },
      legacyHandle.resolvedUnder,
      { authority, cache },
    )
    expect(localRefusal).toEqual({
      status: 'refused',
      recheck: { status: 'unproven' },
      loaded: false,
    })
    expect(fake.log.length).toBe(storeCallsBefore)

    // 2) Wire /api/resources/v1/reopen returns scope_unproven and does not ask owner.
    const ownerChecksBefore = server.state.ownerChecks
    const wireOutcome = await client.reopen(legacyHandle)
    expect(wireOutcome).toEqual({
      contract: RESOURCE_REFERENCE_CONTRACT,
      status: 'scope_unproven',
    })
    expect(server.state.ownerChecks).toBe(ownerChecksBefore)

    // 3) Reopen-and-hydrate returns scope_unproven; fresh authorized resolve succeeds.
    const hydrateOutcome = await reopenAndHydrateResult(client, fake.store, legacyHandle, { cache })
    expect(hydrateOutcome).toEqual({ status: 'scope_unproven' })

    const freshResolved = await client.resolve([legacyHandle.reference])
    const freshHandle = freshResolved.results[0]!.resolved!
    expect(readResolvedUnder(freshHandle.resolvedUnder)).toEqual({
      scope: BASE_SCOPE,
      authority: { principal: 'user:ada', operation: 'resolve' },
    })
    const freshHydrated = await reopenAndHydrateResult(client, fake.store, freshHandle, { cache })
    expect(freshHydrated.status).toBe('hydrated')
  })

  test('AT-7: positive same-scope reopen resolves exact bytes & provenance via /api/resources/v1/reopen and hydrated result & document source loaders', async () => {
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const cache = new ScopedProtectedCache<string, { result: ResultRef; bytes: Uint8Array }>(
      authority,
    )

    // Part A: Artifact result via /api/resources/v1/reopen + appArtifacts + artifactStore
    const fixture = await appDocumentFixture()
    const appDoc = new AppDocument('app-document', fixture.api, fixture.change)
    const snapshot = await appDoc.load()
    const fake = backend()
    const sample = await makeCsvResult('x,y\n10,20\n', snapshot.documentId, String(snapshot.revision.position))
    await fake.store.putResult(sample.result, sample.bytes)

    const pinnedResultLoc = resultLocation(sample.result)
    const pinnedDocLoc: ReferenceLocation = {
      resource: { kind: 'graph-object', objectId: snapshot.documentId, objectType: 'document' },
      revision: String(snapshot.revision.position),
      revisionKind: 'native_document',
      contentDigest: snapshot.revision.contentDigest,
    }

    const server = createResourceServerFixture()
    server.state.available.set(`artifact:${sample.result.id}`, {
      location: pinnedResultLoc,
      currentRevision: sample.digest,
      selectedRevision: sample.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: sample.result.mediaType,
    })
    server.state.available.set(`graph-object:${snapshot.documentId}`, {
      location: pinnedDocLoc,
      currentRevision: Number(snapshot.revision.position),
      selectedRevision: Number(snapshot.revision.position),
      revisionKind: 'native_document',
      provider: 'theorem.documents',
      label: snapshot.title,
    })

    const client = resourceClient({
      request: server.request,
      authority,
      headers: () => ({ 'X-Theorem-Native': '1' }),
    })

    const resolvedBatch = await client.resolve([pinnedResultLoc, pinnedDocLoc])
    const resultHandle = resolvedBatch.results[0]!.resolved!
    const docHandle = resolvedBatch.results[1]!.resolved!
    expect(callerContextFromScope(BASE_SCOPE)).toEqual({
      project: 'p1',
      agent: 'a1',
      connection: 'c1',
    })

    // Reopen + hydrate result
    const reopenedResult = await reopenAndHydrateResult(client, fake.store, resultHandle, { cache })
    expect(reopenedResult.status).toBe('hydrated')
    expect(server.state.lastHeaders?.['x-theorem-native']).toBe('1')
    expect(server.state.lastReopenBody).toEqual({
      resource: resultHandle,
      context: { project: 'p1', agent: 'a1', connection: 'c1' },
    })
    if (reopenedResult.status === 'hydrated') {
      expect(reopenedResult.result).toEqual(sample.result)
      expect(reopenedResult.bytes).toEqual(sample.bytes)
      expect(reopenedResult.resolved.resolvedUnder).toEqual(resultHandle.resolvedUnder)
    }

    // Reopen + hydrate document source through hydrateSource over real AppDocuments API
    const reopenedDoc = await reopenAndHydrateDocumentSource(client, fixture.api, docHandle)
    expect(reopenedDoc.status).toBe('hydrated')
    if (reopenedDoc.status === 'hydrated') {
      expect(reopenedDoc.source.kind).toBe('document')
      expect(reopenedDoc.snapshot.documentId).toBe(snapshot.documentId)
      expect(reopenedDoc.snapshot.html).toBe(snapshot.html)
      expect(reopenedDoc.snapshot.revision.contentDigest).toBe(snapshot.revision.contentDigest)
    }

    // Also verify appArtifacts wired with scope authority + resources client works end-to-end
    const scopedBridge = appArtifacts(snapshot, fake.store, {
      authority,
      retainedForResult: (id) => (id === sample.result.id ? resultHandle.resolvedUnder : undefined),
      resources: client,
      handleForResult: (id) => (id === sample.result.id ? resultHandle : undefined),
      cache,
    })
    const openedThroughBridge = await scopedBridge.open(sample.result.id)
    expect(openedThroughBridge.result).toEqual(sample.result)
    expect(openedThroughBridge.bytes).toEqual(sample.bytes)
  })

  test('contract validation fails closed on unknown scope axes, document revision substitution, and mid-flight reopen revocation', async () => {
    const sample = await makeCsvResult('strict,wire\n1,ok\n')
    const pinnedLocation = resultLocation(sample.result)

    // Unknown scope axis inside resolvedUnder is refused, never silently dropped into unscoped.
    expect(
      readResolvedResource({
        reference: pinnedLocation,
        state: 'available',
        operations: ['resolve'],
        resolvedUnder: {
          scope: { tenant: 't1', workspace: 'w-unknown' },
          authority: { principal: 'user:ada', operation: 'resolve' },
        },
      }),
    ).toBeUndefined()

    // Unknown axis in scope_changed response is refused.
    expect(
      readReopenResourceResponse({
        contract: RESOURCE_REFERENCE_CONTRACT,
        status: 'scope_changed',
        axes: ['workspace'],
        principalChanged: false,
      }),
    ).toBeUndefined()

    // Pinned document source refuses silently substituting a newer revision if backend returns latest.
    const fixture = await appDocumentFixture()
    const snapshotV1 = await new AppDocument('app-document', fixture.api, fixture.change).load()
    const pinnedDocLoc: ReferenceLocation = {
      resource: { kind: 'graph-object', objectId: snapshotV1.documentId, objectType: 'document' },
      revision: String(snapshotV1.revision.position),
      revisionKind: 'native_document',
      contentDigest: snapshotV1.revision.contentDigest,
    }
    const authority = new ScopeAuthority(BASE_IN_FORCE)
    const server = createResourceServerFixture()
    server.state.available.set(`graph-object:${snapshotV1.documentId}`, {
      location: pinnedDocLoc,
      currentRevision: Number(snapshotV1.revision.position),
      selectedRevision: Number(snapshotV1.revision.position),
      revisionKind: 'native_document',
      provider: 'theorem.documents',
      label: snapshotV1.title,
    })
    const client = resourceClient({ request: server.request, authority })
    const docHandle = (await client.resolve([pinnedDocLoc])).results[0]!.resolved!

    // Advance underlying document to revision 2; snapshot() returns revision 2 -> MUST fail typed, never substitute!
    await fixture.remote('<p>Newer revision 2</p>')
    await expect(
      reopenAndHydrateDocumentSource(client, fixture.api, docHandle),
    ).rejects.toMatchObject({
      name: 'ResourceApiError',
      code: 'document_revision_mismatch',
    })

    // Mid-flight revocation during POST /api/resources/v1/reopen itself returns { status: 'revoked' }.
    const fake = backend()
    await fake.store.putResult(sample.result, sample.bytes)
    server.state.available.set(`artifact:${sample.result.id}`, {
      location: pinnedLocation,
      currentRevision: sample.digest,
      selectedRevision: sample.digest,
      revisionKind: 'content_digest',
      provider: 'theorem.apps.artifacts',
      label: sample.result.mediaType,
    })
    const resultHandle = (await client.resolve([pinnedLocation])).results[0]!.resolved!
    const gate = deferred<void>()
    server.setBeforeRespond(async (pathname) => {
      if (pathname === `${RESOURCES_ROUTE}/reopen`) await gate.promise
    })
    const inFlight = reopenAndHydrateResult(client, fake.store, resultHandle)
    authority.observeRevocation('owner_403_mid_reopen')
    gate.resolve()
    expect(await inFlight).toEqual({ status: 'revoked' })
    server.setBeforeRespond(undefined)
  })
})
