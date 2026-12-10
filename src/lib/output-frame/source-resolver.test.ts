import { describe, expect, test } from 'bun:test'
import { backend } from '../../../test/blocks/artifact-backend'
import { digestBytes } from '@/lib/blocks/artifact-runtime/digest'
import { resultRef } from '@/lib/blocks/artifact-runtime/context'
import type { ArtifactStore } from '@/lib/theorem/artifact-store'
import type { WorkspaceClient, WorkspaceEvent } from '@/lib/workspace/types'
import {
  compileOutputViewSpec,
  PAGES_ANYWIDGET_MEDIA_TYPE,
} from './spec'
import {
  createOutputSourceCache,
  createOutputViewController,
  OutputSourceError,
  resolveSourceBinding,
} from './source-resolver'
import {
  outputViewComposerReference,
  useOutputViewStore,
} from './view-state'

const enc = new TextEncoder()
const dec = new TextDecoder()

function makeMockWorkspace(
  workspaceId: string,
  initial: Record<string, string>,
) {
  const files = new Map<string, Uint8Array>()
  const listeners = new Set<(event: WorkspaceEvent) => void>()
  const hashOf = async (bytes: Uint8Array) =>
    (await digestBytes(bytes)).slice('sha256:'.length)

  for (const [k, v] of Object.entries(initial)) {
    files.set(k, enc.encode(v))
  }

  let readCount = 0
  let readDelayMs = 0

  const client = {
    workspace: {
      id: workspaceId,
      name: 'Test workspace',
      path: '/tmp/test',
      trusted: true,
      policy: 'LocalOnly' as const,
    },
    async read(filePath: string) {
      readCount += 1
      if (readDelayMs > 0) {
        await new Promise((r) => setTimeout(r, readDelayMs))
      }
      const bytes = files.get(filePath)
      if (!bytes) throw new Error(`ENOENT: ${filePath}`)
      return { bytes: new Uint8Array(bytes), hash: await hashOf(bytes) }
    },
    async write(filePath: string, data: string | Uint8Array) {
      const bytes = typeof data === 'string' ? enc.encode(data) : new Uint8Array(data)
      files.set(filePath, bytes)
      const hash = await hashOf(bytes)
      const event: WorkspaceEvent = {
        type: 'changed',
        entry: {
          id: `vf_${filePath}`,
          path: filePath,
          kind: 'file',
          size: bytes.byteLength,
          mtimeMs: Date.now(),
        },
        hash,
        origin: 'app',
      }
      for (const listener of listeners) listener(event)
      return { hash }
    },
    async remove(filePath: string) {
      files.delete(filePath)
      const event: WorkspaceEvent = {
        type: 'deleted',
        id: `vf_${filePath}`,
        path: filePath,
        origin: 'app',
      }
      for (const listener of listeners) listener(event)
    },
    subscribe(listener: (event: WorkspaceEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  } as unknown as WorkspaceClient

  return {
    client,
    getReadCount: () => readCount,
    setReadDelayMs: (ms: number) => {
      readDelayMs = ms
    },
    tamperRaw: (filePath: string, fakeHash: string, realContent: string) => {
      files.set(filePath, enc.encode(realContent))
      client.read = async (p: string) => {
        readCount += 1
        const bytes = files.get(p)
        if (!bytes) throw new Error(`ENOENT: ${p}`)
        return { bytes: new Uint8Array(bytes), hash: fakeHash }
      }
    },
  }
}

describe('output-frame source resolver and view controller', () => {
  test('verifies SHA-256 digests, enforces scope isolation, and caches only within matching scope/revision', async () => {
    const ws = makeMockWorkspace('ws_alpha', {
      'data/sales.json': JSON.stringify({ total: 10 }),
    })
    const expectedDigest = await digestBytes(
      enc.encode(JSON.stringify({ total: 10 })),
    )
    const expectedHash = expectedDigest.slice('sha256:'.length)
    const cache = createOutputSourceCache({ maxEntries: 8, maxBytes: 1024 * 1024 })

    const binding = {
      kind: 'workspace-file' as const,
      workspaceId: 'ws_alpha',
      path: 'data/sales.json',
      mode: 'pin' as const,
      hash: expectedHash,
      mediaType: 'application/json',
    }

    const first = await resolveSourceBinding(binding, {
      scopeKey: 'tenant:a/ws_alpha',
      workspace: ws.client,
      cache,
    })
    expect(first.digest).toBe(expectedDigest)
    expect(dec.decode(first.bytes)).toBe('{"total":10}')
    expect(ws.getReadCount()).toBe(1)

    // Same scope + pinned hash hits bounded cache (0 extra owner reads).
    const cached = await resolveSourceBinding(binding, {
      scopeKey: 'tenant:a/ws_alpha',
      workspace: ws.client,
      cache,
    })
    expect(cached.digest).toBe(expectedDigest)
    expect(ws.getReadCount()).toBe(1)

    // Different scope MUST NOT reuse cache from tenant:a.
    const otherScope = await resolveSourceBinding(binding, {
      scopeKey: 'tenant:b/ws_alpha',
      workspace: ws.client,
      cache,
    })
    expect(otherScope.digest).toBe(expectedDigest)
    expect(ws.getReadCount()).toBe(2)

    // Wrong workspaceId is rejected cleanly with wrong_scope.
    await expect(
      resolveSourceBinding(
        { ...binding, workspaceId: 'ws_beta' },
        { scopeKey: 'tenant:a/ws_alpha', workspace: ws.client, cache },
      ),
    ).rejects.toMatchObject({ code: 'wrong_scope' })
  })

  test('rejects tampered bytes, denied authorization, oversized bytes, and missing sources', async () => {
    const ws = makeMockWorkspace('ws_alpha', {
      'data/ok.json': '{"v":1}',
      'data/big.json': 'x'.repeat(2048),
    })
    const realDigest = await digestBytes(enc.encode('{"v":1}'))
    const realHash = realDigest.slice('sha256:'.length)

    // Authorization denied (even if cached earlier!).
    const cache = createOutputSourceCache()
    const binding = {
      kind: 'workspace-file' as const,
      workspaceId: 'ws_alpha',
      path: 'data/ok.json',
      mode: 'pin' as const,
      hash: realHash,
      mediaType: 'application/json',
    }
    await resolveSourceBinding(binding, {
      scopeKey: 'scope-1',
      workspace: ws.client,
      cache,
      authorize: () => true,
    })
    await expect(
      resolveSourceBinding(binding, {
        scopeKey: 'scope-1',
        workspace: ws.client,
        cache,
        authorize: () => false,
      }),
    ).rejects.toMatchObject({ code: 'unauthorized' })

    // Oversized asset refused.
    await expect(
      resolveSourceBinding(
        {
          kind: 'workspace-file',
          workspaceId: 'ws_alpha',
          path: 'data/big.json',
          mode: 'follow',
          mediaType: 'application/json',
        },
        {
          scopeKey: 'scope-1',
          workspace: ws.client,
          maxAssetBytes: 512,
        },
      ),
    ).rejects.toMatchObject({ code: 'oversized' })

    // Missing source refused visibly.
    await expect(
      resolveSourceBinding(
        {
          kind: 'workspace-file',
          workspaceId: 'ws_alpha',
          path: 'data/missing.json',
          mode: 'follow',
          mediaType: 'application/json',
        },
        { scopeKey: 'scope-1', workspace: ws.client },
      ),
    ).rejects.toMatchObject({ code: 'missing' })

    // Tampered bytes (declared hash does not match actual SHA-256 of bytes).
    ws.tamperRaw('data/ok.json', realHash, '{"v":999}')
    await expect(
      resolveSourceBinding(binding, {
        scopeKey: 'scope-1',
        workspace: ws.client,
      }),
    ).rejects.toMatchObject({ code: 'tampered' })
  })

  test('resolves immutable pinned ArtifactStore ResultRef and verifies result id + content digest', async () => {
    const payload = enc.encode('{"series":[1,2,3]}')
    const contentDigest = await digestBytes(payload)
    const ref = await resultRef({
      content: contentDigest,
      bytes: String(payload.byteLength),
      mediaType: 'application/json',
      provenance: {
        kind: 'captured',
        capturedAt: '2026-12-10T06:00:00Z',
        unknowns: [],
      },
    })
    const store = {
      result: async (id: string) => {
        if (id !== ref.id) throw new Error('404')
        return ref
      },
      blob: async (digest: string) => {
        if (digest !== contentDigest) throw new Error('404')
        return payload
      },
    } as unknown as ArtifactStore

    const resolved = await resolveSourceBinding(
      {
        kind: 'result',
        resultId: ref.id,
        mode: 'pin',
        mediaType: 'application/json',
      },
      { scopeKey: 'tenant:a', artifacts: store },
    )
    expect(resolved.digest).toBe(contentDigest)
    expect(resolved.resultRef?.id).toBe(ref.id)
    expect(dec.decode(resolved.bytes)).toBe('{"series":[1,2,3]}')

    // Tampered blob from artifact store fails with tampered error.
    const tamperedStore = {
      result: async () => ref,
      blob: async () => enc.encode('{"series":[9,9,9]}'),
    } as unknown as ArtifactStore
    await expect(
      resolveSourceBinding(
        {
          kind: 'result',
          resultId: ref.id,
          mode: 'pin',
          mediaType: 'application/json',
        },
        { scopeKey: 'tenant:a', artifacts: tamperedStore },
      ),
    ).rejects.toBeInstanceOf(OutputSourceError)
  })

  test('follow view refreshes live on owner write while pin view stays unchanged, and missing source becomes unavailable', async () => {
    const ws = makeMockWorkspace('ws_live', {
      'data/series.json': JSON.stringify({ value: 42 }),
    })
    const initialHash = (
      await digestBytes(enc.encode(JSON.stringify({ value: 42 })))
    ).slice('sha256:'.length)
    const esm = 'export default {}'
    const esmDigest = await digestBytes(enc.encode(esm))

    const followSpec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Follow View',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { data: null },
      buffers: [
        {
          source: {
            kind: 'workspace-file',
            workspaceId: 'ws_live',
            path: 'data/series.json',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['data'],
        },
      ],
    })
    const pinSpec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Pinned View',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { data: null },
      buffers: [
        {
          source: {
            kind: 'workspace-file',
            workspaceId: 'ws_live',
            path: 'data/series.json',
            mode: 'pin',
            hash: initialHash,
            mediaType: 'application/json',
          },
          path: ['data'],
        },
      ],
    })
    if (!followSpec.ok || !pinSpec.ok) throw new Error('expected valid specs')

    const followStates: Array<string> = []
    const pinStates: Array<string> = []
    let latestFollowText = ''
    let latestPinText = ''

    const followCtrl = createOutputViewController({
      viewId: 'view-follow',
      compiled: followSpec.compiled,
      owners: { scopeKey: 'ws_live', workspace: ws.client },
      onUpdate: (snap) => {
        followStates.push(snap.status)
        if (snap.status === 'ready') {
          const bufName = followSpec.compiled.dependencies[1]!.name
          latestFollowText = dec.decode(snap.resolved[bufName]!.bytes)
        }
      },
    })
    const pinCtrl = createOutputViewController({
      viewId: 'view-pin',
      compiled: pinSpec.compiled,
      owners: { scopeKey: 'ws_live', workspace: ws.client },
      onUpdate: (snap) => {
        pinStates.push(snap.status)
        if (snap.status === 'ready') {
          const bufName = pinSpec.compiled.dependencies[1]!.name
          latestPinText = dec.decode(snap.resolved[bufName]!.bytes)
        }
      },
    })

    await followCtrl.start()
    await pinCtrl.start()
    expect(latestFollowText).toBe('{"value":42}')
    expect(latestPinText).toBe('{"value":42}')

    // Mutate source through actual WorkspaceClient owner.
    await ws.client.write('data/series.json', JSON.stringify({ value: 99 }))
    // Allow async follow refresh to settle.
    await new Promise((r) => setTimeout(r, 30))
    expect(latestFollowText).toBe('{"value":99}')
    // Pin view did NOT refresh and stays frozen at original value.
    expect(latestPinText).toBe('{"value":42}')
    expect(pinStates).toEqual(['loading', 'ready'])

    // Delete source -> follow view visibly transitions to unavailable (no stale substitute!).
    await ws.client.remove('data/series.json')
    await new Promise((r) => setTimeout(r, 30))
    expect(followStates.at(-1)).toBe('unavailable')

    followCtrl.dispose()
    pinCtrl.dispose()
  })

  test('prevents stale slow fetch from overwriting newer refresh (generation race guard)', async () => {
    const ws = makeMockWorkspace('ws_race', {
      'data/r.json': '{"step":1}',
    })
    const esm = 'export default {}'
    const esmDigest = await digestBytes(enc.encode(esm))
    const spec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { d: null },
      buffers: [
        {
          source: {
            kind: 'workspace-file',
            workspaceId: 'ws_race',
            path: 'data/r.json',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['d'],
        },
      ],
    })
    if (!spec.ok) throw new Error('expected valid spec')

    // Make first read slow (60ms), second read fast (5ms).
    let calls = 0
    const origRead = ws.client.read.bind(ws.client)
    ws.client.read = async (p: string) => {
      const n = ++calls
      await new Promise((r) => setTimeout(r, n === 1 ? 60 : 5))
      return origRead(p)
    }

    const observed: string[] = []
    const ctrl = createOutputViewController({
      viewId: 'view-race',
      compiled: spec.compiled,
      owners: { scopeKey: 'ws_race', workspace: ws.client },
      onUpdate: (snap) => {
        if (snap.status === 'ready') {
          const bufName = spec.compiled.dependencies[1]!.name
          observed.push(dec.decode(snap.resolved[bufName]!.bytes))
        }
      },
    })

    const firstStart = ctrl.start()
    await new Promise((r) => setTimeout(r, 10))
    await ws.client.write('data/r.json', '{"step":2}')
    await firstStart
    await new Promise((r) => setTimeout(r, 90))

    // Slow step:1 must NEVER overwrite fast step:2!
    expect(observed.at(-1)).toBe('{"step":2}')
    expect(observed).not.toEqual(['{"step":2}', '{"step":1}'])
    ctrl.dispose()
  })

  test('preserves view identity, source/run refs, and selection across remount and builds composer reference', () => {
    const store = useOutputViewStore.getState()
    store.upsert({
      viewId: 'view-persist-1',
      title: 'Telemetry Widget',
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      executionModel: 'local-afm',
      runId: 'run_42',
      pinSummary: 'follow',
      sources: [
        {
          name: 'asset_1',
          role: 'buffer',
          mode: 'follow',
          canonicalId: 'workspace-file:ws_1:data/metrics.json',
          digest: `sha256:${'a'.repeat(64)}`,
          revision: 'a'.repeat(64),
          mediaType: 'application/json',
        },
      ],
    })
    store.setSelection('view-persist-1', {
      label: 'Row 3 (lat=12ms)',
      entityId: 'row-3',
      summary: 'latency spike',
    })

    const saved = useOutputViewStore.getState().views['view-persist-1']
    expect(saved?.runId).toBe('run_42')
    expect(saved?.selection?.entityId).toBe('row-3')

    const ref = outputViewComposerReference(saved!, {
      threadId: 'thread-1',
      messageId: 'msg-1',
    })
    expect(ref.label).toContain('Telemetry Widget')
    expect(ref.label).toContain('Row 3')
    expect(ref.excerpt).toContain('run_42')
    expect(ref.excerpt).toContain('view-persist-1')
  })

  test('supports AppDocument follow and pin modes through existing AppDocument owner', async () => {
    const docListeners = new Set<() => void>()
    let currentPos = 1
    let currentDigest = 'doc-digest-1'
    let currentBody = JSON.stringify({ status: 'draft' })

    const fakeDoc = {
      documentId: 'doc_metrics',
      load: async () => ({
        documentId: 'doc_metrics',
        title: 'Metrics Doc',
        html: currentBody,
        form: 'html-app',
        markdownProjection: '',
        canonical: new Uint8Array(),
        revision: {
          position: currentPos,
          contentDigest: currentDigest,
        },
      }),
      subscribe: (listener: () => void) => {
        docListeners.add(listener)
        return () => {
          docListeners.delete(listener)
        }
      },
    }

    const esm = 'export default {}'
    const esmDigest = await digestBytes(enc.encode(esm))

    const followSpec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Doc Follow',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { doc: null },
      buffers: [
        {
          source: {
            kind: 'document',
            documentId: 'doc_metrics',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['doc'],
        },
      ],
    })
    const pinSpec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Doc Pin',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { doc: null },
      buffers: [
        {
          source: {
            kind: 'document',
            documentId: 'doc_metrics',
            mode: 'pin',
            position: '1',
            contentDigest: 'doc-digest-1',
            mediaType: 'application/json',
          },
          path: ['doc'],
        },
      ],
    })
    if (!followSpec.ok || !pinSpec.ok) throw new Error('expected valid specs')

    let followText = ''
    let pinText = ''
    const owners = {
      scopeKey: 'tenant:doc-test',
      documents: () => fakeDoc as never,
    }

    const followCtrl = createOutputViewController({
      viewId: 'doc-follow',
      compiled: followSpec.compiled,
      owners,
      onUpdate: (snap) => {
        if (snap.status === 'ready') {
          followText = dec.decode(
            snap.resolved[followSpec.compiled.dependencies[1]!.name]!.bytes,
          )
        }
      },
    })
    const pinCtrl = createOutputViewController({
      viewId: 'doc-pin',
      compiled: pinSpec.compiled,
      owners,
      onUpdate: (snap) => {
        if (snap.status === 'ready') {
          pinText = dec.decode(
            snap.resolved[pinSpec.compiled.dependencies[1]!.name]!.bytes,
          )
        }
      },
    })

    await followCtrl.start()
    await pinCtrl.start()
    expect(followText).toBe('{"status":"draft"}')
    expect(pinText).toBe('{"status":"draft"}')

    // Mutate document through owner and notify subscribers.
    currentPos = 2
    currentDigest = 'doc-digest-2'
    currentBody = JSON.stringify({ status: 'published' })
    for (const listener of docListeners) listener()
    await new Promise((r) => setTimeout(r, 25))

    expect(followText).toBe('{"status":"published"}')
    expect(pinText).toBe('{"status":"draft"}')

    // Re-resolving a pinned document whose head moved without historical pin support fails visibly with pin_mismatch.
    await expect(
      resolveSourceBinding(
        {
          kind: 'document',
          documentId: 'doc_metrics',
          mode: 'pin',
          position: '1',
          contentDigest: 'doc-digest-1',
          mediaType: 'application/json',
        },
        owners,
      ),
    ).rejects.toMatchObject({ code: 'pin_mismatch' })

    followCtrl.dispose()
    pinCtrl.dispose()
  })

  test('explicitly flags code-changed diff when allowCodeReload is enabled and refuses silent code drift otherwise', async () => {
    const ws = makeMockWorkspace('ws_code', {
      'widget.js': 'export default { render({ el }) { el.textContent = "v1"; } }',
      'data.json': '{"n":1}',
    })
    const spec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      allowCodeReload: true,
      module: {
        kind: 'workspace-file',
        workspaceId: 'ws_code',
        path: 'widget.js',
        mode: 'follow',
        mediaType: 'text/javascript',
      },
      state: { d: null },
      buffers: [
        {
          source: {
            kind: 'workspace-file',
            workspaceId: 'ws_code',
            path: 'data.json',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['d'],
        },
      ],
    })
    if (!spec.ok) throw new Error('expected valid spec')

    const diffs: Array<string | null> = []
    const ctrl = createOutputViewController({
      viewId: 'code-vs-data',
      compiled: spec.compiled,
      owners: { scopeKey: 'ws_code', workspace: ws.client },
      onUpdate: (snap) => {
        if (snap.status === 'ready') diffs.push(snap.diff?.kind ?? 'initial')
      },
    })
    await ctrl.start()
    await ws.client.write('data.json', '{"n":2}')
    await new Promise((r) => setTimeout(r, 25))
    await ws.client.write(
      'widget.js',
      'export default { render({ el }) { el.textContent = "v2"; } }',
    )
    await new Promise((r) => setTimeout(r, 25))

    expect(diffs).toEqual(['initial', 'data', 'code-changed'])
    ctrl.dispose()
  })

  test('streams >1 MiB raw blobs and follows scoped mutable source-head SSE updates until retirement', async () => {
    const fake = backend()
    const bigPayload = new Uint8Array(1_250_000)
    for (let i = 0; i < bigPayload.length; i++) bigPayload[i] = i & 0xff
    const storedBig = await fake.store.putBlobRaw(bigPayload)

    const v1Bytes = enc.encode(JSON.stringify({ step: 1 }))
    const storedV1 = await fake.store.putBlobRaw(v1Bytes)
    const head1 = await fake.store.putSourceHead({
      headId: 'outputs/live-table',
      target: { kind: 'blob', digest: storedV1.digest },
      mediaType: 'application/json',
    })

    const esm = 'export default {}'
    const esmDigest = await digestBytes(enc.encode(esm))
    const spec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Live Source Head + Raw Blob',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { live: null, bin: null },
      buffers: [
        {
          source: {
            kind: 'source-head',
            headId: 'outputs/live-table',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['live'],
        },
        {
          source: {
            kind: 'blob',
            digest: storedBig.digest,
            mode: 'pin',
            mediaType: 'application/octet-stream',
          },
          path: ['bin'],
        },
      ],
    })
    if (!spec.ok) throw new Error(spec.error)

    const updates: Array<string> = []
    const unavailableCodes: Array<string> = []
    const ctrl = createOutputViewController({
      viewId: 'source-head-live',
      compiled: spec.compiled,
      owners: {
        scopeKey: 'tenant:live-head',
        artifacts: fake.store,
      },
      onUpdate: (snap) => {
        if (snap.status === 'ready') {
          const liveAsset = snap.resolved[spec.compiled.dependencies[1]!.name]!
          const bigAsset = snap.resolved[spec.compiled.dependencies[2]!.name]!
          expect(bigAsset.bytes.byteLength).toBe(bigPayload.byteLength)
          updates.push(dec.decode(liveAsset.bytes))
        } else if (snap.status === 'unavailable') {
          unavailableCodes.push(snap.code)
        }
      },
    })

    await ctrl.start()
    expect(updates).toEqual(['{"step":1}'])
    expect(fake.log).toContain('GET blobs/raw')

    // Push rev 2 over source-head SSE
    const v2Bytes = enc.encode(JSON.stringify({ step: 2 }))
    const storedV2 = await fake.store.putBlobRaw(v2Bytes)
    const head2 = await fake.store.putSourceHead({
      headId: 'outputs/live-table',
      expectedRevision: head1.revision,
      target: { kind: 'blob', digest: storedV2.digest },
      mediaType: 'application/json',
    })
    await new Promise((r) => setTimeout(r, 25))
    expect(updates).toEqual(['{"step":1}', '{"step":2}'])

    // Retiring the head immediately transitions the mounted view to unavailable
    await fake.store.putSourceHead({
      headId: 'outputs/live-table',
      expectedRevision: head2.revision,
      target: { kind: 'blob', digest: storedV2.digest },
      mediaType: 'application/json',
      retired: true,
    })
    await new Promise((r) => setTimeout(r, 25))
    expect(unavailableCodes).toEqual(['missing'])

    ctrl.dispose()
  })

  test('counts duplicated alias bindings against maxTotalBytes per mounted alias copy', async () => {
    const esm = 'export default ({ root }) => { root.textContent = "ok" }'
    const esmDigest = await digestBytes(enc.encode(esm))
    const payload = enc.encode('{"rows":[1,2,3,4,5,6,7,8,9,10]}') // 31 bytes
    const payloadDigest = await digestBytes(payload)
    const store = {
      blob: async (digest: string) => {
        if (digest !== payloadDigest) throw new Error('404')
        return payload
      },
    } as unknown as ArtifactStore

    const spec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Shared Alias Budget',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { first: null, second: null },
      buffers: [
        {
          source: {
            kind: 'blob',
            digest: payloadDigest,
            mode: 'pin',
            mediaType: 'application/json',
          },
          path: ['first'],
        },
        {
          source: {
            kind: 'blob',
            digest: payloadDigest,
            mode: 'pin',
            mediaType: 'application/json',
          },
          path: ['second'],
        },
      ],
    })
    if (!spec.ok) throw new Error(spec.error)

    const codes: Array<string> = []
    // esm (~56 B) + 1x payload (31 B) = 87 B < 105 B,
    // but esm (~56 B) + 2x payload (62 B) = 118 B > 105 B!
    const ctrl = createOutputViewController({
      viewId: 'alias-budget',
      compiled: spec.compiled,
      owners: {
        scopeKey: 'tenant:budget',
        artifacts: store,
        maxTotalBytes: 105,
      },
      onUpdate: (snap) => {
        if (snap.status === 'unavailable') codes.push(snap.code)
      },
    })

    await ctrl.start()
    expect(codes).toEqual(['oversized'])
    ctrl.dispose()
  })

  test('transitions follow document view to unavailable when AppDocument.watchHead reports retirement/error', async () => {
    const esm = 'export default {}'
    const esmDigest = await digestBytes(enc.encode(esm))
    let docDeleted = false
    let headErrorCb: ((error: unknown) => void) | undefined

    const fakeDoc = {
      load: async () => {
        if (docDeleted) throw new Error('404 Document retired')
        return {
          documentId: 'doc-live-1',
          form: 'anywidget',
          title: 'Live Doc',
          html: '{"value":7}',
          revision: { position: 1, contentDigest: 'rev1' },
        }
      },
      subscribe: () => () => {},
      watchHead: (onError?: (error: unknown) => void) => {
        headErrorCb = onError
        return () => {
          headErrorCb = undefined
        }
      },
    }

    const spec = compileOutputViewSpec({
      mediaType: PAGES_ANYWIDGET_MEDIA_TYPE,
      title: 'Watched Doc View',
      module: {
        kind: 'inline',
        text: esm,
        mediaType: 'text/javascript',
        digest: esmDigest,
      },
      state: { doc: null },
      buffers: [
        {
          source: {
            kind: 'document',
            documentId: 'doc-live-1',
            mode: 'follow',
            mediaType: 'application/json',
          },
          path: ['doc'],
        },
      ],
    })
    if (!spec.ok) throw new Error(spec.error)

    const statuses: Array<string> = []
    const ctrl = createOutputViewController({
      viewId: 'doc-watch-error',
      compiled: spec.compiled,
      owners: {
        scopeKey: 'tenant:doc-watch',
        documents: () => fakeDoc as never,
      },
      onUpdate: (snap) => {
        if (snap.status === 'loading') return
        statuses.push(
          snap.status === 'unavailable' ? `unavailable:${snap.code}` : snap.status,
        )
      },
    })

    await ctrl.start()
    expect(statuses).toEqual(['ready'])
    expect(typeof headErrorCb).toBe('function')

    docDeleted = true
    headErrorCb?.(new Error('404 Document retired'))
    await new Promise((r) => setTimeout(r, 25))
    expect(statuses).toEqual(['ready', 'unavailable:missing'])

    ctrl.dispose()
  })
})
