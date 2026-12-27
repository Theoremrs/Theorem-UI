import { afterEach, describe, expect, test } from 'bun:test'
import { evaluateDepthResidual } from '@/lib/patch/spatial-discovery'
import { probeSpatialHostCapabilities } from './host-probe'
import {
  LOCAL_SIMULATION_ASSETS_PATH,
  MAX_RERUN_SEGMENT_BYTES,
  RERUN_ENVELOPE_SCHEMA,
  RERUN_VIEWER_BASE,
  SegmentedRecordingLoader,
  SpatialSelectionBus,
  assertLocalViewerBaseUrl,
  mountTimeline,
  resolveEntityMap,
  resolveLocalSimulationAssets,
  validateRerunEnvelope,
} from './timeline'
import type { RerunEnvelopeV1, SpatialSyncEvent } from './timeline'
import type { TraceFrame } from './trace'
import type { SpatialModel } from './view'

afterEach(() => {
  document.body.innerHTML = ''
})

function fakeModel(frames: Array<TraceFrame>): SpatialModel {
  let viewing: number | undefined = frames[0]?.cycle
  const listeners = new Set<() => void>()
  return {
    trace: {
      recordingId: () => 'rec-offline-1',
      cycle: () => frames.at(-1)?.cycle ?? 0,
      first: () => frames[0]?.cycle ?? 0,
      viewing: () => viewing,
      frames: (from: number) => frames.filter((f) => f.cycle >= from),
      scrub: (cycle: number) => {
        viewing = cycle
        for (const fn of listeners) fn()
      },
      subscribe: (fn: () => void) => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    },
  } as unknown as SpatialModel
}

describe('SD-06 / AT-10 / AT-14: offline local Rerun assets, <= 4 MiB segments, sync bus & host probe', () => {
  test('never points at external app.rerun.io and resolves local 0.35.0 & 0.47.0 manifests offline', async () => {
    expect(RERUN_VIEWER_BASE.startsWith(LOCAL_SIMULATION_ASSETS_PATH)).toBe(true)
    expect(RERUN_VIEWER_BASE).not.toContain('app.rerun.io')
    expect(() =>
      assertLocalViewerBaseUrl('https://app.rerun.io/version/0.35.0/'),
    ).toThrow(/forbidden/i)

    for (const version of ['0.35.0', '0.47.0'] as const) {
      const manifest = await resolveLocalSimulationAssets({
        preferredVersion: version,
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              version,
              base_url: `/api/spaces/v1/simulation-assets/${version}/`,
              digest: `sha256:local-${version}`,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )) as unknown as typeof fetch,
      })
      expect(manifest.version).toBe(version)
      expect(manifest.baseUrl).toBe(`/api/spaces/v1/simulation-assets/${version}/`)
    }
  })

  test('loads > 32 MiB recording via bounded <= 4 MiB segments and rejects oversized segments', async () => {
    // 10 segments * 4 MiB = 40 MiB total (> 32 MiB single-response ceiling)
    const segments = Array.from({ length: 10 }, (_, idx) => ({
      segment_id: `seg-${idx}`,
      timeline: 'tick',
      start: idx * 100,
      end: idx * 100 + 99,
      byte_length: MAX_RERUN_SEGMENT_BYTES,
    }))
    const envelope: RerunEnvelopeV1 = {
      schema: RERUN_ENVELOPE_SCHEMA,
      recording_id: 'rec-large-40mib',
      branch_id: 'branch-a',
      writer_version: '0.47.0',
      reader_version: '0.47.0',
      content_digest: 'sha256:abc',
      total_bytes: 10 * MAX_RERUN_SEGMENT_BYTES,
      max_segment_bytes: MAX_RERUN_SEGMENT_BYTES,
      timelines: ['tick', 'cycle', 'revision', 'observation', 'simulation', 'frame'],
      entity_map: [
        {
          entity_path: '/branch-a/hinge/pin',
          part_id: 'hinge_pin',
          expr_id: 'expr-clearance',
          source_span: 'sheet2:rect(10,10,50,50)',
          graph_port: 'inv.out',
        },
      ],
      segments,
    }

    const fetchedUrls: Array<string> = []
    const loader = new SegmentedRecordingLoader({
      recordingBaseUrl: '/api/spaces/v1/simulations/sim/s1/recordings/rec-large-40mib',
      fetchImpl: (async (url: string) => {
        fetchedUrls.push(String(url))
        if (String(url).endsWith('/manifest')) {
          return new Response(JSON.stringify(envelope), { status: 200 })
        }
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
      }) as unknown as typeof fetch,
    })

    // Seeking to tick 550 fetches ONLY seg-5, not all 40 MiB
    const sought = await loader.seek('tick', 550)
    expect(sought).toHaveLength(1)
    expect(sought[0]?.segment.segment_id).toBe('seg-5')
    expect(fetchedUrls).toEqual([
      '/api/spaces/v1/simulations/sim/s1/recordings/rec-large-40mib/manifest',
      '/api/spaces/v1/simulations/sim/s1/recordings/rec-large-40mib/segments/seg-5',
    ])

    // Reject a manifest declaring a segment > 4 MiB
    expect(() =>
      validateRerunEnvelope({
        ...envelope,
        segments: [
          {
            segment_id: 'too-big',
            timeline: 'tick',
            start: 0,
            end: 10,
            byte_length: MAX_RERUN_SEGMENT_BYTES + 1,
          },
        ],
      }),
    ).toThrow(/4 MiB/)
  })

  test('SpatialSelectionBus synchronizes bidirectionally without feedback loops or cross-branch bleed', () => {
    const entityMap = [
      {
        entity_path: '/branch-a/hinge/pin',
        part_id: 'hinge_pin',
        expr_id: 'expr-pin',
        source_span: 'drawing.pdf#p2',
        graph_port: 'part.clearance',
      },
    ]
    expect(
      resolveEntityMap(entityMap, { entityPath: '/branch-a/hinge/pin' })?.part_id,
    ).toBe('hinge_pin')

    const bus = new SpatialSelectionBus(entityMap)
    const graphEvents: Array<SpatialSyncEvent> = []
    const rerunEvents: Array<SpatialSyncEvent> = []
    const branchBEvents: Array<SpatialSyncEvent> = []

    // Graph subscriber tries to echo the same state right back during dispatch!
    bus.subscribe('graph', 'branch-a', (event) => {
      graphEvents.push(event)
      bus.emit({
        origin: 'graph',
        seq: 'echo-1',
        branchId: event.branchId,
        time: event.time,
        entityPath: event.entityPath,
      })
    })
    bus.subscribe('rerun', 'branch-a', (event) => rerunEvents.push(event))
    bus.subscribe('scene', 'branch-b', (event) => branchBEvents.push(event))

    const sent = bus.emit({
      origin: 'rerun',
      seq: 'seq-1',
      branchId: 'branch-a',
      time: { timeline: 'cycle', value: 4 },
      entityPath: '/branch-a/hinge/pin',
    })
    expect(sent).toBe(true)
    expect(graphEvents).toHaveLength(1)
    expect(graphEvents[0]?.resolved?.source_span).toBe('drawing.pdf#p2')
    // Echo back to rerun is suppressed by loop guard!
    expect(rerunEvents).toHaveLength(0)
    // Branch B never receives Branch A events!
    expect(branchBEvents).toHaveLength(0)

    // Duplicate (origin, seq) is dropped
    expect(
      bus.emit({
        origin: 'rerun',
        seq: 'seq-1',
        branchId: 'branch-a',
        time: { timeline: 'cycle', value: 4 },
      }),
    ).toBe(false)
  })

  test('AT-14: probes missing WebGL2/WebGPU (Platinum Servo) and renders Spec §8 #5 fallback cleanly', async () => {
    const caps = probeSpatialHostCapabilities({
      createCanvas: () => ({
        getContext: (id: string) => (id === 'webgl' ? {} : null),
      }),
      hasWebGpu: false,
    })
    expect(caps.webgl2).toBe(false)
    expect(caps.webgl).toBe(true)
    expect(caps.webgpu).toBe(false)
    expect(caps.rerunSupported).toBe(false)
    expect(caps.unsupportedCapabilities).toEqual(['webgl2', 'webgpu'])

    const host = document.createElement('div')
    document.body.append(host)
    const bus = new SpatialSelectionBus()
    const received: Array<SpatialSyncEvent> = []
    bus.subscribe('graph', 'branch-a', (ev) => received.push(ev))

    const model = fakeModel([
      {
        cycle: 0,
        cause: 'initial datum',
        values: { hinge_pin: { offset_mm: 20, clearance_mm: 25 } },
      },
      {
        cycle: 1,
        cause: '120 mm lateral view',
        values: { hinge_pin: { u_px: 448 } },
      },
    ])

    const residual = evaluateDepthResidual({
      totalPixels: 100,
      validPixels: 100,
      errorsMm: new Array<number>(100).fill(0),
    })

    const timeline = mountTimeline(host, model, {
      branchId: 'branch-a',
      syncBus: bus,
      hostProbeEnv: {
        createCanvas: () => ({ getContext: () => null }),
        hasWebGpu: false,
      },
      entityMap: [
        {
          entity_path: '/branch-a/hinge_pin',
          part_id: 'hinge_pin',
          expr_id: 'expr-1',
          source_span: 'sheet2:pin',
          graph_port: 'inv.out',
        },
      ],
      stills: [
        {
          id: 'still-1',
          label: 'Right camera (+120 mm)',
          url: 'data:image/png;base64,AAAA',
          baselineMm: 120,
        },
      ],
      residual,
    })

    await timeline.ready
    expect(timeline.mode).toBe('fallback')
    expect(timeline.viewer).toBeUndefined()
    expect(host.textContent).toContain('unsupported: webgl2, webgl, webgpu')
    expect(host.textContent).toContain('Depth residual: consistent')
    expect(host.textContent).toContain('Right camera (+120 mm)')
    expect(host.textContent).toContain('sheet2:pin')

    // Clicking cycle #1 button in fallback table emits loop-guarded selection with entity_map
    const cycleBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent.includes('#1'),
    )!
    cycleBtn.click()
    expect(received).toHaveLength(1)
    expect(received[0]?.time).toEqual({ timeline: 'cycle', value: 1 })
    expect(received[0]?.resolved?.part_id).toBe('hinge_pin')
    expect(received[0]?.resolved?.source_span).toBe('sheet2:pin')

    timeline.dispose()
  })

  test('Replay retry: SegmentedRecordingLoader recovers cleanly after transient manifest/segment failure and fallback Retry button triggers re-fetch without hanging', async () => {
    let manifestAttempts = 0
    let segmentAttempts = 0
    const envelope: RerunEnvelopeV1 = {
      schema: RERUN_ENVELOPE_SCHEMA,
      recording_id: 'rec-retry',
      branch_id: 'branch-a',
      writer_version: '0.47.0',
      reader_version: '0.47.0',
      content_digest: 'sha256:retry',
      total_bytes: 16,
      max_segment_bytes: MAX_RERUN_SEGMENT_BYTES,
      timelines: ['cycle'],
      entity_map: [],
      segments: [
        {
          segment_id: 'seg-0',
          timeline: 'cycle',
          start: 0,
          end: 10,
          byte_length: 16,
        },
      ],
    }

    const loader = new SegmentedRecordingLoader({
      recordingBaseUrl: '/api/spaces/v1/simulations/sim/s1/recordings/rec-retry',
      fetchImpl: (async (url: string) => {
        if (String(url).endsWith('/manifest')) {
          manifestAttempts += 1
          if (manifestAttempts === 1) return new Response('unavailable', { status: 503 })
          return new Response(JSON.stringify(envelope), { status: 200 })
        }
        segmentAttempts += 1
        if (segmentAttempts === 1) return new Response('timeout', { status: 504 })
        return new Response(new Uint8Array([7, 8, 9]), { status: 200 })
      }) as unknown as typeof fetch,
    })

    await expect(loader.loadManifest()).rejects.toThrow(/503/)
    const manifest = await loader.loadManifest()
    expect(manifest.recording_id).toBe('rec-retry')

    await expect(loader.seek('cycle', 2)).rejects.toThrow(/504/)
    const retried = await loader.seek('cycle', 2)
    expect(retried).toHaveLength(1)
    expect(Array.from(retried[0]!.bytes)).toEqual([7, 8, 9])

    // Fallback Retry button fires cleanly on every click without hanging
    const host = document.createElement('div')
    document.body.append(host)
    let retryClicks = 0
    const model = fakeModel([{ cycle: 0, cause: 'start', values: { pin: { x: 1 } } }])
    const timeline = mountTimeline(host, model, {
      hostProbeEnv: { createCanvas: () => ({ getContext: () => null }), hasWebGpu: false },
      onRetry: async () => {
        retryClicks += 1
        await Promise.resolve()
      },
    })
    await timeline.ready
    const retryBtn = host.querySelector<HTMLButtonElement>(
      '[data-slot="fallback-retry-button"]',
    )
    expect(retryBtn).not.toBeNull()
    retryBtn!.click()
    await new Promise((r) => setTimeout(r, 10))
    const retryBtn2 = host.querySelector<HTMLButtonElement>(
      '[data-slot="fallback-retry-button"]',
    )
    retryBtn2!.click()
    await new Promise((r) => setTimeout(r, 10))
    expect(retryClicks).toBe(2)
    timeline.dispose()
  })

  test('BUG-2: SegmentedRecordingLoader and resolveLocalSimulationAssets never invoke fetch unbound (no Chrome Illegal invocation)', async () => {
    const envelope: RerunEnvelopeV1 = {
      schema: RERUN_ENVELOPE_SCHEMA,
      recording_id: 'rec-strict-fetch',
      branch_id: 'branch-a',
      writer_version: '0.47.0',
      reader_version: '0.47.0',
      content_digest: 'sha256:strict',
      total_bytes: 8,
      max_segment_bytes: MAX_RERUN_SEGMENT_BYTES,
      timelines: ['cycle'],
      entity_map: [],
      segments: [
        {
          segment_id: 'seg-0',
          timeline: 'cycle',
          start: 0,
          end: 5,
          byte_length: 8,
        },
      ],
    }

    function strictFetch(this: unknown, input: RequestInfo | URL): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
      }
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('simulation-assets')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              version: '0.47.0',
              base_url: '/api/spaces/v1/simulation-assets/0.47.0/',
            }),
            { status: 200 },
          ),
        )
      }
      if (url.endsWith('/manifest')) {
        return Promise.resolve(new Response(JSON.stringify(envelope), { status: 200 }))
      }
      return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 }))
    }

    const assets = await resolveLocalSimulationAssets({
      fetchImpl: strictFetch as unknown as typeof fetch,
    })
    expect(assets.version).toBe('0.47.0')

    const loader = new SegmentedRecordingLoader({
      recordingBaseUrl: '/api/spaces/v1/simulations/sim/s1/recordings/rec-strict-fetch',
      fetchImpl: strictFetch as unknown as typeof fetch,
    })
    const loaded = await loader.seek('cycle', 2)
    expect(loaded).toHaveLength(1)
    expect(Array.from(loaded[0]!.bytes)).toEqual([1, 2, 3])
  })

  test('Live-wire parity: normalizes wrapped Rust manifest_handler RecordingEnvelope, prelude_segment, decimal strings, object entity_map & multi-timeline bounds', async () => {
    const rustWrappedResponse = {
      object: 'theorem.spatial.recording_manifest',
      recordingId: 'rec-rust-live-1',
      expectedHash: 'sha256:merkle-root',
      envelope: {
        schema: 'theorem.rerun.envelope/1',
        pins: {
          rerun_writer: '0.35.0',
          rerun_reader_min: '0.35.0',
          blueprint_schema: '0.35.0',
          rrd_format: 'RRF2',
        },
        total_bytes: '6144',
        segment_byte_limit: '4194304',
        timelines: [
          { name: 'observation', kind: 'sequence', interval_meta: true },
          { name: 'tick', kind: 'sequence' },
        ],
        entity_map: {
          '/branches/main/parts/pin_a': {
            subject_id: 'hinge',
            part_id: 'pin_a',
            source_span: 'drawing.pdf#p1',
            graph_port: 'n1:out',
          },
        },
        prelude_segment: {
          segment_id: 'seg:0',
          digest: 'sha256:0',
          bytes: '1024',
          kind: 'prelude',
        },
        segments: [
          {
            segment_id: 'seg:1',
            index: '0',
            digest: 'sha256:1',
            bytes: '5120',
            timeline_bounds: {
              observation: { min: '1', max: '3' },
              tick: { min: '0', max: '10' },
            },
          },
        ],
      },
    }

    const requestedUrls: Array<string> = []
    const loader = new SegmentedRecordingLoader({
      recordingBaseUrl:
        '/api/spaces/v1/simulations/sim/s1/recordings/rec-rust-live-1',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input)
        requestedUrls.push(url)
        if (url.endsWith('/manifest')) {
          return new Response(JSON.stringify(rustWrappedResponse), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/segments/seg%3A0')) {
          return new Response(new Uint8Array([10, 20]), { status: 200 })
        }
        if (url.endsWith('/segments/seg%3A1')) {
          return new Response(new Uint8Array([30, 40, 50]), { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as unknown as typeof fetch,
    })

    const manifest = await loader.loadManifest()
    expect(manifest.recording_id).toBe('rec-rust-live-1')
    expect(manifest.branch_id).toBe('main')
    expect(manifest.writer_version).toBe('0.35.0')
    expect(manifest.reader_version).toBe('0.35.0')
    expect(manifest.content_digest).toBe('sha256:merkle-root')
    expect(manifest.total_bytes).toBe(6144)
    expect(manifest.max_segment_bytes).toBe(4194304)
    expect(manifest.timelines).toEqual(['observation', 'tick'])

    const resolved = resolveEntityMap(manifest.entity_map, { partId: 'pin_a' })
    expect(resolved).toEqual({
      entity_path: '/branches/main/parts/pin_a',
      subject_id: 'hinge',
      part_id: 'pin_a',
      source_span: 'drawing.pdf#p1',
      graph_port: 'n1:out',
    })

    const preludeBytes = await loader.loadSegment('seg:0')
    expect(Array.from(preludeBytes)).toEqual([10, 20])

    const obsSeek = await loader.seek('observation', 2)
    expect(obsSeek).toHaveLength(1)
    expect(obsSeek[0]?.segment.segment_id).toBe('seg:1')
    expect(Array.from(obsSeek[0]!.bytes)).toEqual([30, 40, 50])

    const tickSeek = await loader.seek('tick', 5)
    expect(tickSeek).toHaveLength(1)
    expect(tickSeek[0]?.segment.segment_id).toBe('seg:1')
    // seg:1 was cached on the observation seek so only manifest + seg:0 + seg:1 were fetched!
    expect(requestedUrls).toEqual([
      '/api/spaces/v1/simulations/sim/s1/recordings/rec-rust-live-1/manifest',
      '/api/spaces/v1/simulations/sim/s1/recordings/rec-rust-live-1/segments/seg%3A0',
      '/api/spaces/v1/simulations/sim/s1/recordings/rec-rust-live-1/segments/seg%3A1',
    ])

    // Also rejects oversized segment_byte_limit or decimal-string segment bytes > 4 MiB
    expect(() =>
      validateRerunEnvelope({
        ...rustWrappedResponse,
        envelope: {
          ...rustWrappedResponse.envelope,
          segment_byte_limit: String(MAX_RERUN_SEGMENT_BYTES + 1),
        },
      }),
    ).toThrow(/4 MiB/)
    expect(() =>
      validateRerunEnvelope({
        ...rustWrappedResponse,
        envelope: {
          ...rustWrappedResponse.envelope,
          segments: [
            {
              segment_id: 'seg:oversized',
              bytes: String(MAX_RERUN_SEGMENT_BYTES + 1),
              timeline_bounds: { tick: { min: '0', max: '1' } },
            },
          ],
        },
      }),
    ).toThrow(/4 MiB/)
  })

  test('Live-wire parity: resolveLocalSimulationAssets accepts Theorem assets.rs inline source/wasmBase64 & Sha256 digest fields', async () => {
    const manifest = await resolveLocalSimulationAssets({
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            version: '0.35.0',
            sourceSha256: 'abc',
            wasmSha256: 'def',
            source: 'export const bridge = true;',
            wasmBase64: 'AGFzbQEAAAA=',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
    })
    expect(manifest.version).toBe('0.35.0')
    expect(manifest.baseUrl).toBe('/api/spaces/v1/simulation-assets/0.35.0/')
    expect(manifest.digest).toBe('def')
    expect(manifest.sourceSha256).toBe('abc')
    expect(manifest.wasmSha256).toBe('def')
    expect(manifest.source).toBe('export const bridge = true;')
    expect(manifest.wasmBase64).toBe('AGFzbQEAAAA=')

    // Prefers explicit baseUrl when present alongside inline bundle fields
    const withExplicitBase = await resolveLocalSimulationAssets({
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            version: '0.47.0',
            baseUrl: '/api/spaces/v1/simulation-assets/0.47.0/',
            sourceSha256: 'src-hash',
            wasmSha256: 'wasm-hash',
            source: 'export const bridge = 2;',
            wasmBase64: 'AGFzbQEAAAA=',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
    })
    expect(withExplicitBase.baseUrl).toBe('/api/spaces/v1/simulation-assets/0.47.0/')
    expect(withExplicitBase.digest).toBe('wasm-hash')
    expect(withExplicitBase.wasmBase64).toBe('AGFzbQEAAAA=')

    // mountTimeline falls back deterministically to mountTraceFallback with zero hang if viewer boot fails
    const host = document.createElement('div')
    document.body.append(host)
    const model = fakeModel([
      { cycle: 0, cause: 'boot failure fallback', values: { pin: { x: 1 } } },
    ])
    const timeline = mountTimeline(host, model, {
      hostProbeEnv: {
        createCanvas: () => ({
          getContext: (id: string) => (id === 'webgl2' ? {} : null),
        }),
        hasWebGpu: false,
      },
      fetchImpl: (async () =>
        new Response('unavailable', { status: 503 })) as unknown as typeof fetch,
    })
    await timeline.ready
    expect(timeline.mode).toBe('fallback')
    expect(host.querySelector('[data-slot="spatial-trace-fallback"]')).not.toBeNull()
    timeline.dispose()
  })
})
