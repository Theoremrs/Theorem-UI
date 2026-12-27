// SOURCING: none — bun:test over lib/program's media behaviour, with test/media-theorem's
// fixtures answering the SDK's own requests.
import { TheoremError } from '@theoremharness/sdk'
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import {
  ASSET,
  installMediaFake,
  problem,
  settledStream,
} from '../../../test/media-theorem'
import { Route as mediaProxy } from '@/routes/api/media/v1/$'
import { proxyHandlers } from '@/server/theorem-proxy'
import { describeError } from '@/lib/theorem/client'
import {
  approveProposal,
  forkProgram,
  issueGrant,
  loadProgram,
  runPointer,
} from './api'
import type { CatalogEntry, ProgramDefinition } from './contracts'
import {
  blockedBy,
  downloadFilename,
  mediaValue,
  mixedValue,
  unsupportedMediaType,
  videoValue,
} from './media-contracts'
import type { OperationDescriptor } from './media-contracts'
import { needsApproval, requiringApproval, sinkEffect } from './operations'
import type { Operations } from './operations'
import { outputsOfReceipt } from './outputs'
import { declaredParameters } from './parameters'
import {
  RUN_PROGRESS_POLL,
  followRunEvents,
  reattachProgramRun,
  startProgramRun,
} from './run'
import { useProgramDoc } from './store'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000/'))

let fake: ReturnType<typeof installMediaFake> | undefined
afterEach(() => {
  fake?.restore()
  fake = undefined
  useProgramDoc.getState().close()
})

const contract = (schema: Record<string, unknown>, sideEffects = false) => ({
  id: 'c',
  name: 'c',
  version: '1',
  description: '',
  capabilities: [
    {
      name: 'c',
      description: '',
      input_schema: schema,
      has_side_effects: sideEffects,
    },
  ],
})

const entry = (
  id: string,
  extra: Partial<OperationDescriptor> = {},
  sideEffects = false,
) =>
  ({
    id,
    contract: contract({}, sideEffects),
    ...extra,
  }) as unknown as OperationDescriptor

const starter = (authority: 'advisory' | 'authorization_commit') =>
  ({
    name: 'Courtyard',
    authority,
    approval: { mode: 'require_each_run', grant_ids: [] },
    metadata: {},
    nodes: [
      {
        id: 'generate',
        block_id: 'theorem.media.image_generate',
        inputs: [],
        outputs: [],
        kind: 'sink',
        effect: 'advisory',
        muted: false,
      },
    ],
    edges: [],
  }) as unknown as ProgramDefinition

const catalog = (effect: 'external' | 'local'): Operations =>
  new Map([
    [
      'theorem.media.image_generate',
      entry('theorem.media.image_generate', { effect }),
    ],
  ])

describe('effect and availability come from the server descriptor', () => {
  test("a new sink's effect is the descriptor's, over the contract's flag", () => {
    // The catalog says generate has no side effect; the descriptor says it is external.
    expect(sinkEffect(entry('g', { effect: 'external' }) as CatalogEntry)).toBe(
      'external',
    )
    expect(
      sinkEffect(entry('g', { effect: 'local' }, true) as CatalogEntry),
    ).toBe('advisory')
    // A server that reports no effect yet is read as before.
    expect(sinkEffect(entry('g', {}, true) as CatalogEntry)).toBe('external')
  })

  test('an external operation cannot run as advice, and approval fixes the sink too', () => {
    const operations = catalog('external')
    const program = starter('advisory')
    expect(needsApproval(program, operations)).toBe(true)
    const fixed = requiringApproval(program, operations)
    expect(fixed.authority).toBe('authorization_commit')
    expect(fixed.approval.mode).toBe('require_side_effects')
    expect((fixed.nodes[0] as { effect: string }).effect).toBe('external')
    expect(needsApproval(fixed, operations)).toBe(false)
    // Control: the same graph with a local operation needs nothing.
    expect(needsApproval(program, catalog('local'))).toBe(false)
  })

  test('each unavailable state is blocked with its reason; executable is not', () => {
    const state = (availability: OperationDescriptor['availability']) =>
      blockedBy(entry('g', { availability }))
    expect(state({ state: 'executable' })).toBeUndefined()
    expect(blockedBy(entry('g'))).toBeUndefined()
    expect(
      state({ state: 'dependency_unavailable', reason: 'Add a key.' }),
    ).toEqual({ label: 'Unavailable', reason: 'Add a key.' })
    expect(state({ state: 'not_authorized' })?.label).toBe('Not allowed')
    expect(state({ state: 'authorable_only' })?.label).toBe('Not runnable')
  })

  test('an image upload and a long prompt have controls; an unknown one keeps its type', () => {
    const node = {
      contract: contract({
        properties: {
          assetId: { type: 'string', 'x-control': 'image_upload' },
          prompt: { type: 'string', 'x-control': 'textarea' },
          other: { type: 'string', 'x-control': 'something_new' },
        },
      }),
    } as never
    expect(declaredParameters(node).map((found) => found.control)).toEqual([
      'image_upload',
      'textarea',
      'text',
    ])
  })
})

describe('results', () => {
  const receipt = (values: Record<string, unknown>) =>
    ({
      inspections: Object.fromEntries(
        Object.entries(values).map(([id, value]) => [
          id,
          { node_id: id, outputs: { storage: 'inline', value } },
        ]),
      ),
    }) as never
  const program = {
    metadata: {},
    nodes: [
      { id: 'upload', kind: 'source' },
      { id: 'transform', kind: 'rule' },
      { id: 'artifact', kind: 'sink' },
    ],
  } as unknown as ProgramDefinition
  const values = {
    upload: { assetId: ASSET, mediaType: 'image/png' },
    transform: { assetId: ASSET, mediaType: 'image/png' },
    artifact: { artifactId: 'mixed:1', revision: 2 },
  }

  test('a run without declared outputs shows what it made, not what it read', () => {
    expect(
      outputsOfReceipt(receipt(values), program).map((o) => [o.name, o.kind]),
    ).toEqual([
      ['transform', 'media'],
      ['artifact', 'mixed_artifact'],
    ])
  })

  test('declared outputs are named and come in their order', () => {
    const declared = {
      ...program,
      metadata: {
        outputs: [
          { name: 'print', nodeId: 'artifact', port: 'artifact', kind: 'x' },
          { name: 'missing', nodeId: 'nothing', port: 'asset', kind: 'media' },
        ],
      },
    } as unknown as ProgramDefinition
    expect(
      outputsOfReceipt(receipt(values), declared).map((o) => o.name),
    ).toEqual(['print'])
  })

  test('only an image asset is a media value', () => {
    expect(mediaValue({ assetId: ASSET })?.assetId).toBe(ASSET)
    expect(mediaValue({ assetId: ASSET, mediaType: 'image/png' })?.assetId).toBe(
      ASSET,
    )
    // A video is never returned by mediaValue (callers draw <img>).
    expect(
      mediaValue({ assetId: ASSET, mediaType: 'video/mp4' }),
    ).toBeUndefined()
    expect(
      mediaValue({ assetId: ASSET, mediaType: 'text/html' }),
    ).toBeUndefined()
    expect(mediaValue({ artifactId: 'a' })).toBeUndefined()
    expect(mixedValue({ artifactId: 'a' })?.artifactId).toBe('a')
  })

  test('videoValue reads full and minimal video wire shapes and refuses images or unknown types', () => {
    const full = videoValue({
      assetId: ASSET,
      mediaType: 'video/mp4',
      width: 1920,
      height: 1080,
      durationS: 28.5,
      fps: 24,
      frameCount: 684,
      codec: 'h264',
      byteLength: 123456,
      posterAssetId: 'asset:sha256:poster',
      contactSheetAssetId: 'asset:sha256:sheet',
      sources: [
        {
          label: 'Blender scene',
          assetId: 'asset:sha256:blend',
          mediaType: 'application/x-blender',
          byteLength: 123,
        },
        { label: 'Raw notes', assetId: 'asset:sha256:raw' },
      ],
    })
    expect(full).toMatchObject({
      assetId: ASSET,
      mediaType: 'video/mp4',
      width: 1920,
      height: 1080,
      durationS: 28.5,
      fps: 24,
      frameCount: 684,
      codec: 'h264',
      byteLength: 123456,
      posterAssetId: 'asset:sha256:poster',
      contactSheetAssetId: 'asset:sha256:sheet',
    })
    expect(full?.sources).toHaveLength(2)

    // Tolerates absent optional fields.
    expect(
      videoValue({ assetId: ASSET, mediaType: 'video/webm' }),
    ).toEqual({
      assetId: ASSET,
      mediaType: 'video/webm',
      width: undefined,
      height: undefined,
      durationS: undefined,
      fps: undefined,
      frameCount: undefined,
      codec: undefined,
      byteLength: undefined,
      posterAssetId: undefined,
      contactSheetAssetId: undefined,
      modelId: undefined,
      prompt: undefined,
      originAssetId: undefined,
    })

    // Rejects images, absent mediaType, and unknown types.
    expect(videoValue({ assetId: ASSET })).toBeUndefined()
    expect(videoValue({ assetId: ASSET, mediaType: 'image/png' })).toBeUndefined()
    expect(
      videoValue({ assetId: ASSET, mediaType: 'application/x-unknown' }),
    ).toBeUndefined()

    // Unknown media type is surfaced by name.
    expect(
      unsupportedMediaType({ assetId: ASSET, mediaType: 'application/x-unknown' }),
    ).toBe('application/x-unknown')
    expect(unsupportedMediaType({ assetId: ASSET, mediaType: 'image/png' })).toBeUndefined()
    expect(unsupportedMediaType({ assetId: ASSET, mediaType: 'video/mp4' })).toBeUndefined()
    expect(unsupportedMediaType({ assetId: ASSET })).toBeUndefined()

    // Download filenames cover expected extensions and absent mediaType.
    expect(downloadFilename('Render', 'video/mp4')).toBe('Render.mp4')
    expect(downloadFilename('Blender scene', 'application/x-blender')).toBe(
      'Blender-scene.blend',
    )
    expect(downloadFilename('Camera rig', 'application/json')).toBe(
      'Camera-rig.json',
    )
    expect(downloadFilename('Mesh', 'model/gltf-binary')).toBe('Mesh.glb')
    expect(downloadFilename('Poster', 'image/png')).toBe('Poster.png')
    expect(downloadFilename('scene.blend', 'application/x-blender')).toBe(
      'scene.blend',
    )
    expect(downloadFilename('Raw export', undefined)).toBe('Raw-export')
  })

  test('outputsOfReceipt includes video outputs', () => {
    const videoProgram = {
      metadata: {},
      nodes: [{ id: 'render', kind: 'rule' }],
    } as unknown as ProgramDefinition
    expect(
      outputsOfReceipt(
        receipt({ render: { assetId: ASSET, mediaType: 'video/mp4' } }),
        videoProgram,
      ).map((o) => [o.name, o.kind]),
    ).toEqual([['render', 'media']])
  })

  test('polls run_result progress at ~3s while a run is live and clears it once settled', async () => {
    expect(RUN_PROGRESS_POLL.live).toBe(3000)
    const prevPoll = RUN_PROGRESS_POLL.live
    RUN_PROGRESS_POLL.live = 20
    let polls = 0
    let releaseStream!: () => void
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        releaseStream = () => {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ settlement: { status: 'finished' } })}\n\n`,
            ),
          )
          controller.close()
        }
      },
    })
    fake = installMediaFake({
      tools: {
        run_result: () => {
          polls += 1
          return {
            run_id: 'run-prog',
            program_id: 'content-1',
            status: 'running',
            outputs: [],
            effects: [],
            progress: {
              nodeId: 'generate',
              done: polls * 100,
              total: 684,
              note: `frame ${polls * 100} of 684`,
              atMs: 1767000000000,
            },
          }
        },
        run_receipt: () => ({
          run_id: 'run-prog',
          program_id: 'content-1',
          inspections: {},
          events: [],
          final_liveness: {},
        }),
      },
      routes: {
        [`GET ${EVENTS}`]: () =>
          new Response(stream, {
            headers: { 'content-type': 'text/event-stream' },
          }),
      },
    })
    try {
      open({ last_run_id: 'run-prog' })
      const running = reattachProgramRun('run-prog')
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(polls).toBeGreaterThanOrEqual(1)
      expect(useProgramDoc.getState().runProgress?.nodeId).toBe('generate')
      expect(useProgramDoc.getState().runProgress?.note).toContain('of 684')
      releaseStream()
      await running
      expect(useProgramDoc.getState().runProgress).toBeNull()
      const pollsAfterSettle = polls
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(polls).toBe(pollsAfterSettle)
    } finally {
      RUN_PROGRESS_POLL.live = prevPoll
    }
  })
})

describe("a person's approvals and grants are routes, not tools", () => {
  test('approval and grant carry CSRF and an idempotency key', async () => {
    fake = installMediaFake({
      routes: {
        'POST /api/environment/v1/program-approvals': () => ({
          approval_receipt_id: 'r1',
          proposal_id: 'p1',
        }),
        'POST /api/environment/v1/program-grants': () => ({ grant_id: 'g1' }),
      },
    })
    await approveProposal('p1', 10)
    await issueGrant({
      proposalId: 'p1',
      maximumFrequency: 3,
      maximumCostMicroUsd: 150_000,
      expiresAtMs: 20,
    })
    const [approval] = fake.at('POST', '/api/environment/v1/program-approvals')
    expect(approval!.body).toEqual({ proposal_id: 'p1', expires_at_ms: 10 })
    expect(approval!.headers.get('x-csrf-token')).toBe('csrf-fixture')
    expect(approval!.headers.get('idempotency-key')).toBeTruthy()
    const [grant] = fake.at('POST', '/api/environment/v1/program-grants')
    expect(grant!.body).toEqual({
      proposal_id: 'p1',
      maximum_frequency: 3,
      maximum_cost_micro_usd: 150_000,
      expires_at_ms: 20,
    })
    // No agency tool was called.
    expect(fake.actions()).toEqual([])
  })
})

const open = (layout: Record<string, unknown>) =>
  useProgramDoc.getState().open(
    {
      node_id: 'graph-1',
      content_id: 'content-1',
      program: starter('authorization_commit'),
      layout: layout,
    },
    {},
  )

const EVENTS = '/api/environment/v1/runs/:runId/program-events/stream'

describe('following the original run', () => {
  test('a lost connection keeps the run pointer and starts nothing', async () => {
    fake = installMediaFake({
      routes: {
        [`GET ${EVENTS}`]: () => problem(503, 'unavailable', 'store is down'),
      },
    })
    open({ last_run_id: 'run-1' })
    await reattachProgramRun('run-1')
    const doc = useProgramDoc.getState()
    expect(doc.layout.last_run_id).toBe('run-1')
    expect(doc.run?.detached).toBe(true)
    expect(doc.run?.failure).toContain('Lost contact with the run')
    expect(fake.at('POST', '/api/environment/v1/program-runs')).toEqual([])
  })

  // The proxy ends a stream this way when Theorem drops it (server/theorem-proxy.ts).
  const cutStream = (events: Array<Record<string, unknown>>) =>
    new Response(
      events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    )

  test('a stream cut before its closing frame is not the end of the run', async () => {
    let reads = 0
    fake = installMediaFake({
      tools: {
        run_result: () => ({
          run_id: 'run-9',
          program_id: 'content-1',
          status: 'running',
          outputs: [],
          effects: [],
        }),
        // As the engine does: a run that is going has no receipt yet.
        run_receipt: () =>
          reads > 1
            ? {
                run_id: 'run-9',
                program_id: 'content-1',
                inspections: {},
                events: [],
                final_liveness: {},
              }
            : problem(404, 'program_run_not_found', 'no receipt'),
      },
      routes: {
        [`GET ${EVENTS}`]: () =>
          ++reads > 1 ? settledStream([]) : cutStream([]),
      },
    })
    open({ last_run_id: 'run-9' })
    await reattachProgramRun('run-9')
    expect(reads).toBe(2)
    expect(useProgramDoc.getState().receipt?.run_id).toBe('run-9')
    expect(useProgramDoc.getState().run?.active).toBe(false)
  })

  const gapStream = (
    code: 'stream_idle_timeout' | 'stream_poll_failed',
    nextCursor: number,
    message: string,
  ) =>
    new Response(
      `event: program_run_unavailable\ndata: ${JSON.stringify({
        run_id: 'run-gap',
        terminal: false,
        retryable: true,
        code,
        next_cursor: nextCursor,
        message,
      })}\n\n`,
      { headers: { 'content-type': 'text/event-stream' } },
    )

  test('three idle gaps in a row on a live run still settle as finished with no failure', async () => {
    let reads = 0
    fake = installMediaFake({
      tools: {
        run_result: () => ({
          run_id: 'run-idle',
          program_id: 'content-1',
          status: 'running',
          outputs: [],
          effects: [],
        }),
        run_receipt: () => ({
          run_id: 'run-idle',
          program_id: 'content-1',
          inspections: {},
          events: [],
          final_liveness: {},
        }),
      },
      routes: {
        [`GET ${EVENTS}`]: () => {
          reads += 1
          if (reads <= 3) {
            return gapStream(
              'stream_idle_timeout',
              0,
              'stream closed after idle timeout',
            )
          }
          return settledStream(
            [
              {
                sequence: 1,
                node_id: 'generate',
                kind: 'node_finished',
                cached: false,
              },
            ],
            { status: 'finished' },
          )
        },
      },
    })
    open({ last_run_id: 'run-idle' })
    await reattachProgramRun('run-idle')
    const doc = useProgramDoc.getState()
    expect(reads).toBe(4)
    expect(doc.receipt?.run_id).toBe('run-idle')
    expect(doc.run?.active).toBe(false)
    expect(doc.run?.detached).toBeFalsy()
    expect(doc.run?.failure).toBeUndefined()
    expect(doc.run?.events.map((event) => event.sequence)).toEqual([1])
  })

  test('an idle gap on an interrupted run returns its interrupted status', async () => {
    fake = installMediaFake({
      tools: {
        run_result: () => ({
          run_id: 'run-int',
          program_id: 'content-1',
          status: 'interrupted',
          outputs: [],
          effects: [],
        }),
      },
      routes: {
        [`GET ${EVENTS}`]: () =>
          gapStream('stream_idle_timeout', 0, 'stream closed after idle timeout'),
      },
    })
    const settlement = await followRunEvents(
      'run-int',
      new AbortController().signal,
      () => {},
    )
    expect(settlement).toEqual({ status: 'interrupted' })
  })

  test('a repeated stream_poll_failed gap still throws the server message', async () => {
    fake = installMediaFake({
      routes: {
        [`GET ${EVENTS}`]: () =>
          gapStream('stream_poll_failed', 0, 'event log read failed'),
      },
    })
    await expect(
      followRunEvents('run-err', new AbortController().signal, () => {}),
    ).rejects.toThrow('event log read failed')
  })

  test('a start refused for capacity is retried as the same run', async () => {
    let starts = 0
    fake = installMediaFake({
      tools: {
        run_receipt: () => ({
          run_id: 'run-10',
          program_id: 'content-1',
          inspections: {},
          events: [],
          final_liveness: {},
        }),
      },
      routes: {
        'POST /api/environment/v1/program-runs': () =>
          ++starts > 1
            ? { run_id: 'run-10' }
            : problem(503, 'program_run_busy', 'at capacity'),
        [`GET ${EVENTS}`]: () => settledStream([]),
      },
    })
    open({})
    await startProgramRun({})
    const sent = fake.at('POST', '/api/environment/v1/program-runs')
    expect(sent).toHaveLength(2)
    expect(sent[1]!.headers.get('idempotency-key')).toBe(
      sent[0]!.headers.get('idempotency-key'),
    )
    expect(sent[1]!.body.options.invocation_id).toBe(
      sent[0]!.body.options.invocation_id,
    )
    expect(useProgramDoc.getState().receipt?.run_id).toBe('run-10')
  })

  test('a run that started and then cannot be watched is not called settled', async () => {
    fake = installMediaFake({
      routes: {
        'POST /api/environment/v1/program-runs': () => ({ run_id: 'run-11' }),
        [`GET ${EVENTS}`]: () => problem(503, 'unavailable', 'store is down'),
      },
    })
    open({})
    await startProgramRun({})
    const { run } = useProgramDoc.getState()
    expect(run?.detached).toBe(true)
    expect(run?.failure).toContain('Lost contact with the run')
  })

  test('capacity is said in words a person can act on', () => {
    const busy = new TheoremError({
      statusCode: 503,
      body: {
        code: 'program_run_busy',
        title: 'retry later with the same Idempotency-Key',
      },
    })
    expect(describeError(busy)).toContain('Run it again in a moment')
  })

  test('a failed run names its cause, not the node that fell after it', async () => {
    const failed = (more: object) => ({ cached: false, ...more })
    fake = installMediaFake({
      tools: {
        run_receipt: () => problem(404, 'program_run_not_found', 'no receipt'),
      },
      routes: {
        'POST /api/environment/v1/program-runs': () => ({ run_id: 'run-13' }),
        [`GET ${EVENTS}`]: () =>
          settledStream(
            [
              failed({
                sequence: 1,
                node_id: 'generate',
                kind: 'node_error',
                refusal_code: 'refused_by_policy',
                message: 'invalid provider image response',
              }),
              failed({
                sequence: 2,
                node_id: 'artifact',
                kind: 'node_refused',
                refusal_code: 'upstream_refused',
                message: 'upstream node(s) generate refused or failed',
              }),
            ],
            { status: 'failed' },
          ),
      },
    })
    open({})
    await startProgramRun({})
    const { run } = useProgramDoc.getState()
    expect(run?.failure).toBe(
      'generate: The provider would not make this under its content policy.',
    )
    expect(run?.failureNode).toBe('generate')
  })

  test('only a run Theorem does not have drops the pointer', async () => {
    fake = installMediaFake({
      routes: {
        [`GET ${EVENTS}`]: () =>
          problem(404, 'program_run_not_found', 'no such run'),
      },
    })
    open({ last_run_id: 'run-gone' })
    await reattachProgramRun('run-gone')
    expect(useProgramDoc.getState().layout.last_run_id).toBeUndefined()
  })

  test('a graph closed before the start answers is found again from Theorem', async () => {
    let release = () => {}
    const answered = new Promise<void>((resolve) => (release = resolve))
    // As the server does (contracts.md C8.3): the record has the run before the 202.
    let latest: unknown = null
    fake = installMediaFake({
      tools: {
        load: () => ({
          node_id: 'graph-1',
          content_id: 'content-1',
          program: starter('authorization_commit'),
          layout: null,
          latest_run: latest,
        }),
      },
      routes: {
        'POST /api/environment/v1/program-runs': async (_, request) => {
          const body = await request.clone().json()
          if (body.node_id === 'graph-1')
            latest = {
              run_id: 'run-7',
              program_id: 'content-1',
              started_at_ms: 1,
            }
          await answered
          return { run_id: 'run-7' }
        },
      },
    })
    open({})
    const starting = startProgramRun({})
    useProgramDoc.getState().close()
    release()
    await starting
    expect(runPointer(await loadProgram('graph-1'))).toBe('run-7')
    // The graph was never written just to keep the pointer.
    expect(fake.actions()).not.toContain('save')
  })

  test('only a graph saved before latest_run is read from its layout', () => {
    const loaded = (extra: object) =>
      ({ layout: { last_run_id: 'old' }, ...extra }) as never
    expect(runPointer(loaded({}))).toBe('old')
    expect(runPointer(loaded({ latest_run: { run_id: 'new' } }))).toBe('new')
  })

  test('an open graph follows the run it started and writes nothing for it', async () => {
    fake = installMediaFake({
      tools: {
        run_receipt: () => ({
          run_id: 'run-8',
          program_id: 'content-1',
          inspections: {},
          events: [],
          final_liveness: {},
        }),
      },
      routes: {
        'POST /api/environment/v1/program-runs': () => ({ run_id: 'run-8' }),
        [`GET ${EVENTS}`]: () => settledStream([]),
      },
    })
    open({})
    await startProgramRun({})
    const [started] = fake.at('POST', '/api/environment/v1/program-runs')
    expect(started!.body.node_id).toBe('graph-1')
    expect(useProgramDoc.getState().receipt?.run_id).toBe('run-8')
    expect(useProgramDoc.getState().revision).toBe(0)
    expect(fake.actions()).not.toContain('save')
  })
})

test('media bytes and uploads are proxied to Theorem', () => {
  expect(mediaProxy.options.server?.handlers).toBe(proxyHandlers as never)
})

test('a fork is the program, whether or not the server leaves its result around it', async () => {
  const copy = { tenant_id: 't', name: 'Print fork', nodes: [] }
  let answer: unknown = { Ok: copy }
  fake = installMediaFake({ tools: { fork: () => answer } })
  const fork = () => forkProgram({} as never, 'Print fork', 'why')
  expect(await fork()).toEqual(copy as never)
  answer = copy
  expect(await fork()).toEqual(copy as never)
  answer = { Err: { code: 'fork_refused', message: 'This cannot be forked.' } }
  await expect(fork()).rejects.toThrow('This cannot be forked.')
})
