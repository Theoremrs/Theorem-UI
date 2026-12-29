// SOURCING: bun:test over block-frame.tsx, with the frame's end of its bridge
// driven as a real page drives it (test/blocks/app-frame.ts).
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import type { BridgeHost } from '@/lib/blocks/bridge'
import { createAuthoritativeHost, frameWrites } from '@/lib/blocks/bridge'
import { inlineFillHeight } from '@/lib/blocks/presentation'
import { call, rpcOver, serve } from '@/lib/blocks/sandbox/protocol'
import type {
  FrameHandoffSnapshot,
  PageMethods,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import { FrameConnection } from '@/lib/blocks/executor'
import { StateReplica } from '@/lib/blocks/state'
import type {
  FrameRoom,
  StandbyFailure,
  SwapStatusSnapshot,
} from './block-frame'
import { BlockFrame, handoffStandbyState } from './block-frame'
import { StandbySwapController } from './standby-swap-controller'
import { holdRestoreWrites } from '@/lib/blocks/sandbox/restore-writes'
import { connectAppFrame } from '../../../test/blocks/app-frame'
import { memoryWorkspace } from '../../../test/blocks/memory-workspace'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

/** A bridge the frame may reach: nothing it asks for here needs a server. */
function host(): BridgeHost {
  return {
    client: memoryWorkspace({}),
    state: new StateReplica({
      load: async () => null,
      push: async () => {},
      subscribe: () => () => {},
    }),
    run: async (target) => ({ status: 'not-wired', target, message: '' }),
  }
}

/** The holder's room, with the height this test says the browser gave it. */
function room(height: number) {
  const element = document.createElement('div')
  Object.defineProperty(element, 'clientHeight', {
    value: height,
    configurable: true,
  })
  return element
}

/** The height the frame is given, as it is laid out. */
async function resized(
  container: HTMLElement,
  params: { height: number; fills?: boolean },
) {
  const frame = await connectAppFrame(container)
  await act(() =>
    call<PageMethods, 'frame.resize'>(frame.rpc, 'frame.resize', params),
  )
  return frame
}

const iframeOf = (container: HTMLElement) =>
  container.querySelector('iframe') as HTMLIFrameElement

test('a frame a panel shows fills the room it is given, and its content cannot grow past it (D2)', async () => {
  const held = room(480)
  const presentation: FrameRoom = { mode: 'panel', room: held }
  const { container } = await render(
    <BlockFrame
      src="https://blocks.test/app.html"
      host={host()}
      title="App"
      presentation={presentation}
    />,
  )
  await waitFor(() => iframeOf(container))
  // The page says its content needs far more than the room: the holder's
  // rectangle still decides, so the document scrolls inside its own frame.
  const frame = await resized(container, { height: 5000 })
  expect(iframeOf(container).style.height).toBe('480px')
  await act(() =>
    call<PageMethods, 'frame.resize'>(frame.rpc, 'frame.resize', {
      height: 900,
      fills: true,
    }),
  )
  expect(iframeOf(container).style.height).toBe('480px')
  frame.close()
})

test('an inline App keeps the height it has always had: its content, or the clamp when it fills (D2)', async () => {
  const { container } = await render(
    <BlockFrame
      src="https://blocks.test/app.html"
      host={host()}
      title="App"
      presentation={{ mode: 'inline', room: room(480) }}
    />,
  )
  await waitFor(() => iframeOf(container))
  const frame = await resized(container, { height: 300 })
  expect(iframeOf(container).style.height).toBe('300px')
  await act(() =>
    call<PageMethods, 'frame.resize'>(frame.rpc, 'frame.resize', {
      height: 5000,
      fills: true,
    }),
  )
  expect(iframeOf(container).style.height).toBe(`${inlineFillHeight()}px`)
  frame.close()
})

test('a frame drawn in place still finds the room it is drawn in (D1)', async () => {
  const { container } = await render(
    <div data-presentation-room="" style={{ height: '300px' }}>
      <BlockFrame
        src="https://blocks.test/app.html"
        host={host()}
        title="App"
      />
    </div>,
  )
  // happy-dom does no layout: the room is given the height a browser would.
  const drawn = container.querySelector<HTMLElement>(
    '[data-presentation-room]',
  )!
  Object.defineProperty(drawn, 'clientHeight', {
    value: 620,
    configurable: true,
  })
  await waitFor(() => iframeOf(container))
  const frame = await resized(container, { height: 200, fills: true })
  // The module-level context says `inline`, so the frame keeps the clamp; the
  // room decides only where a surface says the frame fills it.
  expect(iframeOf(container).style.height).toBe(`${inlineFillHeight()}px`)
  frame.close()
})

test('a holder that publishes after the frame has loaded still decides its rectangle (D1)', async () => {
  const bridge = host()
  const held = room(520)
  const { container, rerender } = await render(
    <BlockFrame src="https://blocks.test/app.html" host={bridge} title="App" />,
  )
  await waitFor(() => iframeOf(container))
  const frame = await resized(container, { height: 300 })
  // Drawn in place, with no holder: its own content is its height.
  expect(iframeOf(container).style.height).toBe('300px')
  await rerender(
    <BlockFrame
      src="https://blocks.test/app.html"
      host={bridge}
      title="App"
      presentation={{ mode: 'panel', room: held }}
    />,
  )
  await waitFor(() => iframeOf(container).style.height === '520px')
  frame.close()
})

test('revision-fenced state handoff succeeds when active stateGeneration matches after adoption (Spec §3.2)', async () => {
  const activeCh = new MessageChannel()
  const standbyCh = new MessageChannel()
  const activeHostRpc = rpcOver(activeCh.port1)
  const activeFrameRpc = rpcOver(activeCh.port2)
  const standbyHostRpc = rpcOver(standbyCh.port1)
  const standbyFrameRpc = rpcOver(standbyCh.port2)

  let adoptedSnapshot: FrameHandoffSnapshot | undefined
  serve<SandboxMethods, 'frame.export_state'>(
    activeFrameRpc,
    'frame.export_state',
    () => ({
      hasExporter: true,
      stateGeneration: 4,
      schemaVersion: 2,
      state: {
        schema: 'thermal-sim/2',
        schemaVersion: 2,
        stateGeneration: 4,
        payload: { wallThicknessMm: 240 },
      },
    }),
  )
  serve<SandboxMethods, 'frame.state_generation'>(
    activeFrameRpc,
    'frame.state_generation',
    () => ({ stateGeneration: 4 }),
  )
  serve<SandboxMethods, 'frame.adopt_state'>(
    standbyFrameRpc,
    'frame.adopt_state',
    ({ snapshot }) => {
      adoptedSnapshot = snapshot
      return { adopted: true, migrated: false }
    },
  )

  try {
    const outcome = await handoffStandbyState(
      {
        connected: Promise.resolve(standbyHostRpc),
      } as unknown as FrameConnection,
      {
        connected: Promise.resolve(activeHostRpc),
      } as unknown as FrameConnection,
    )
    expect(outcome).toEqual({ ok: true })
    expect(adoptedSnapshot?.payload).toEqual({ wallThicknessMm: 240 })
  } finally {
    activeCh.port1.close()
    activeCh.port2.close()
    standbyCh.port1.close()
    standbyCh.port2.close()
  }
})

test('concurrent mutation during adoption retries with fresh stateGeneration so no user edit is lost (Spec §3.2)', async () => {
  const activeCh = new MessageChannel()
  const standbyCh = new MessageChannel()
  const activeHostRpc = rpcOver(activeCh.port1)
  const activeFrameRpc = rpcOver(activeCh.port2)
  const standbyHostRpc = rpcOver(standbyCh.port1)
  const standbyFrameRpc = rpcOver(standbyCh.port2)

  let generation = 1
  let wallThicknessMm = 180
  let exportCount = 0
  const adoptedPayloads: Array<Record<string, unknown>> = []

  serve<SandboxMethods, 'frame.export_state'>(
    activeFrameRpc,
    'frame.export_state',
    () => {
      exportCount += 1
      return {
        hasExporter: true,
        stateGeneration: generation,
        state: {
          schema: 'thermal-sim/1',
          stateGeneration: generation,
          payload: { wallThicknessMm },
        },
      }
    },
  )
  serve<SandboxMethods, 'frame.state_generation'>(
    activeFrameRpc,
    'frame.state_generation',
    () => ({ stateGeneration: generation }),
  )
  serve<SandboxMethods, 'frame.adopt_state'>(
    standbyFrameRpc,
    'frame.adopt_state',
    ({ snapshot }) => {
      adoptedPayloads.push(snapshot.payload)
      // Simulate user dragging the wall handle during the first adoption!
      if (adoptedPayloads.length === 1) {
        generation = 2
        wallThicknessMm = 260
      }
      return { adopted: true }
    },
  )

  try {
    const outcome = await handoffStandbyState(
      {
        connected: Promise.resolve(standbyHostRpc),
      } as unknown as FrameConnection,
      {
        connected: Promise.resolve(activeHostRpc),
      } as unknown as FrameConnection,
    )
    expect(outcome).toEqual({ ok: true })
    expect(exportCount).toBe(2)
    expect(adoptedPayloads).toEqual([
      { wallThicknessMm: 180 },
      { wallThicknessMm: 260 },
    ])
  } finally {
    activeCh.port1.close()
    activeCh.port2.close()
    standbyCh.port1.close()
    standbyCh.port2.close()
  }
})

test('failed or incompatible adopt_state (adopted: false) aborts swap and keeps active frame alive (Spec §3.2)', async () => {
  const activeCh = new MessageChannel()
  const standbyCh = new MessageChannel()
  const activeHostRpc = rpcOver(activeCh.port1)
  const activeFrameRpc = rpcOver(activeCh.port2)
  const standbyHostRpc = rpcOver(standbyCh.port1)
  const standbyFrameRpc = rpcOver(standbyCh.port2)

  serve<SandboxMethods, 'frame.export_state'>(
    activeFrameRpc,
    'frame.export_state',
    () => ({
      hasExporter: true,
      stateGeneration: 7,
      schemaVersion: 1,
      state: {
        schema: 'thermal-sim/1',
        schemaVersion: 1,
        stateGeneration: 7,
        payload: { wallThicknessMm: 220 },
      },
    }),
  )
  serve<SandboxMethods, 'frame.adopt_state'>(
    standbyFrameRpc,
    'frame.adopt_state',
    () => ({
      adopted: false,
      conflictReason: 'Incompatible state schema v2 cannot migrate v1',
    }),
  )

  const disposed: string[] = []
  const aborted: StandbyFailure[] = []
  let resolveAborted!: () => void
  const abortedPromise = new Promise<void>((resolve) => {
    resolveAborted = resolve
  })

  const controller = new StandbySwapController<{ connection: FrameConnection }>(
    {
      documentId: 'doc-thermal',
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
      onSwapAborted: (failure) => {
        aborted.push(failure)
        resolveAborted()
      },
    },
  )

  try {
    const activeConn = {
      connected: Promise.resolve(activeHostRpc),
    } as unknown as FrameConnection
    const standbyConn = {
      connected: Promise.resolve(standbyHostRpc),
    } as unknown as FrameConnection

    const r1 = controller.beginCandidate(
      {
        src: 'blob:rev1',
        revision: 1,
        handle: { connection: activeConn },
        dispose: () => disposed.push('rev1'),
      },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)

    const r2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: { connection: standbyConn },
      dispose: () => disposed.push('rev2'),
      verifyReady: (_signal, active) =>
        handoffStandbyState(standbyConn, active?.handle.connection),
    })!
    controller.markConnected(r2.slotId)
    controller.markReadySignal(r2.slotId, {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    })

    await abortedPromise
    expect(aborted).toHaveLength(1)
    expect(aborted[0]!.reason).toContain('Incompatible state schema v2')
    expect(disposed).toEqual(['rev2'])
    expect(controller.active?.src).toBe('blob:rev1')
    expect(controller.standby).toBeUndefined()
  } finally {
    controller.dispose()
    activeCh.port1.close()
    activeCh.port2.close()
    standbyCh.port1.close()
    standbyCh.port2.close()
  }
})

test('a replacement with no readiness tag takes over only once its document has loaded', async () => {
  const app = (src: string) => (
    <BlockFrame src={src} host={bridge} title="App" doubleBuffer />
  )
  const bridge = host()
  const { container, rerender } = await render(
    app('https://blocks.test/v1.html'),
  )
  const first = await resized(container, { height: 300 })
  const old = iframeOf(container)

  await rerender(app('https://blocks.test/v2.html'))
  const standby = '[data-slot=block-frame-standby] iframe'
  const next = await connectAppFrame(container, standby)
  await act(() =>
    call<PageMethods, 'frame.resize'>(next.rpc, 'frame.resize', {
      height: 300,
    }),
  )
  // Its bridge and layout report first; its scripts may not have run yet.
  const settled = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 400)))
  await settled()
  expect(old.isConnected).toBe(true)

  await act(async () => {
    container.querySelector(standby)!.dispatchEvent(new Event('load'))
  })
  await waitFor(() => !old.isConnected)
  first.close()
  next.close()
})

for (const mode of [
  'rejected',
  'missing',
  'partial',
  'timeout',
  'confirmed',
  'unsupported',
  'slow adopter',
]) {
  test(`standby handoff with ${mode} delta support`, async () => {
    const a = new MessageChannel()
    const b = new MessageChannel()
    const old = rpcOver(a.port2)
    const next = rpcOver(b.port2)
    const connection = (port: MessagePort) =>
      ({
        connected: Promise.resolve(rpcOver(port)),
      }) as unknown as FrameConnection
    let calls = 0
    let camera = 1
    const adopted: Array<unknown> = []
    serve<SandboxMethods, 'frame.export_state'>(
      old,
      'frame.export_state',
      () => ({
        hasExporter: true,
        stateGeneration: camera,
        state: {
          schema: 'world',
          payload: { camera, deltaSeqWatermark: camera },
        },
      }),
    )
    serve<SandboxMethods, 'frame.state_generation'>(
      old,
      'frame.state_generation',
      () => ({ stateGeneration: camera }),
    )
    if (mode !== 'unsupported')
      serve<SandboxMethods, 'frame.export_deltas_since'>(
        old,
        'frame.export_deltas_since',
        ({ sinceSeq }) =>
          sinceSeq < camera ? [{ deltaId: 'd' }, { deltaId: 'e' }] : [],
      )
    serve<SandboxMethods, 'frame.adopt_state'>(
      next,
      'frame.adopt_state',
      ({ snapshot }) => {
        adopted.push(snapshot.payload.camera)
        // The two journalled edits coincide with a camera move outside the journal.
        if (mode !== 'unsupported') camera = 3
        return mode === 'slow adopter'
          ? new Promise<never>(() => {})
          : { ok: true }
      },
    )
    serve<SandboxMethods, 'frame.apply_deltas'>(
      next,
      'frame.apply_deltas',
      () => {
        calls++
        if (mode === 'rejected') throw new Error('conflict')
        if (mode === 'timeout') return new Promise<never>(() => {})
        return {
          appliedDeltaIds:
            mode === 'confirmed' ? ['d', 'e'] : mode === 'partial' ? ['d'] : [],
        }
      },
    )
    try {
      const start = performance.now()
      const result = await handoffStandbyState(
        connection(b.port1),
        connection(a.port1),
      )
      const elapsed = performance.now() - start
      if (mode === 'slow adopter') {
        expect(result).toMatchObject({
          ok: false,
          reason: 'Standby state adoption timed out.',
        })
        expect(adopted).toHaveLength(1)
        expect(elapsed).toBeGreaterThanOrEqual(2900)
        expect(elapsed).toBeLessThan(4500)
      } else {
        if (mode === 'confirmed') expect(adopted).toEqual([1, 3])
        expect(calls).toBe(mode === 'unsupported' ? 0 : 1)
        expect(result.ok).toBe(mode === 'confirmed' || mode === 'unsupported')
        if (mode === 'timeout') expect(elapsed).toBeLessThan(3000)
      }
    } finally {
      a.port1.close()
      a.port2.close()
      b.port1.close()
      b.port2.close()
    }
  })
}

for (const ending of ['timer', 'cancel', 'dispose', 'supersede', 'error']) {
  test(`a completed tap allows one new verification before ${ending}`, async () => {
    const promoted: Array<string> = []
    const failed: Array<string> = []
    const controller = new StandbySwapController<string>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: ({ src }) => promoted.push(src),
      onStandbyFailed: ({ reason }) => failed.push(reason),
    })
    const spec = (src: string) => ({ src, handle: src, dispose: () => {} })
    const first = controller.beginCandidate(spec('old'), {
      initialActive: true,
    })!
    const concurrent = {
      ok: false as const,
      concurrent: true as const,
      reason: 'timer moved',
    }
    const held = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    let checks = 0
    const signals: Array<boolean | undefined> = []
    const next = controller.beginCandidate({
      ...spec('new'),
      verifyReady: async (signal) => {
        checks++
        signals.push(signal?.hydrated)
        if (checks === 1) {
          controller.setIframeInteraction(first.slotId, {
            kind: 'pointer',
            active: true,
          })
          controller.setIframeInteraction(first.slotId, {
            kind: 'pointer',
            active: false,
          })
          return concurrent
        }
        if (checks > 2) return { ok: false, reason: 'extra verification' }
        started.resolve()
        await held.promise
        return ending === 'timer' ? concurrent : { ok: true }
      },
    })!
    try {
      controller.markConnected(next.slotId)
      controller.markReadySignal(next.slotId, { hydrated: true })
      await Promise.resolve()
      expect(checks).toBe(1)
      await started.promise
      controller.markLayoutReady(next.slotId)
      // A press outside the App and events from the restoring standby cannot
      // supply another edit to justify retrying an autonomous change.
      controller.setUserInteracting(true)
      controller.setUserInteracting(false)
      controller.setIframeInteraction(next.slotId, {
        kind: 'editing',
        active: true,
      })
      controller.setIframeInteraction(next.slotId, {
        kind: 'editing',
        active: false,
      })
      expect(controller.currentInteractionEpoch).toBe(1)
      expect(signals).toEqual([true, true])
      if (ending === 'cancel') controller.cancel()
      if (ending === 'dispose') controller.dispose()
      if (ending === 'supersede') controller.beginCandidate(spec('latest'))
      if (ending === 'error')
        controller.reportError(next.slotId, { message: 'crash' })
      held.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(checks).toBe(2)
      expect(promoted).toEqual([])
      expect(controller.standby?.src).toBe(
        ending === 'supersede' ? 'latest' : undefined,
      )
      expect(failed).toEqual(
        ending === 'timer'
          ? ['timer moved']
          : ending === 'error'
            ? ['Standby candidate threw during startup: crash']
            : [],
      )
    } finally {
      held.resolve()
      controller.dispose()
    }
  })
}

for (const change of ['generation', 'gesture', 'two taps'])
  test(`the new revision keeps the last state after ${change} during place restore`, async () => {
    const bridge = host()
    const app = (rev: number) => (
      <BlockFrame
        src={`https://blocks.test/v${rev}.html`}
        host={bridge}
        title="App"
        doubleBuffer
        candidateRevision={rev}
      />
    )
    const { container, rerender } = await render(app(1))
    const old = await resized(container, { height: 300 })
    const edits = change === 'two taps' ? 2 : 1
    let gen = 1
    let adopted = 0
    try {
      serve<SandboxMethods, 'frame.read_place'>(
        old.rpc,
        'frame.read_place',
        () => ({ fields: [] }),
      )
      serve<SandboxMethods, 'frame.export_state'>(
        old.rpc,
        'frame.export_state',
        () => ({
          hasExporter: true,
          stateGeneration: change === 'gesture' ? 1 : gen,
          state: { schema: 'canvas', payload: { pos: gen } },
        }),
      )
      serve<SandboxMethods, 'frame.state_generation'>(
        old.rpc,
        'frame.state_generation',
        () => ({ stateGeneration: change === 'gesture' ? 1 : gen }),
      )
      await rerender(app(2))
      const next = await connectAppFrame(
        container,
        '[data-slot=block-frame-standby] iframe',
      )
      try {
        serve<SandboxMethods, 'frame.adopt_state'>(
          next.rpc,
          'frame.adopt_state',
          ({ snapshot }) => {
            adopted = Number(snapshot.payload.pos)
            return { ok: true, adopted: true }
          },
        )
        serve<SandboxMethods, 'frame.restore_place'>(
          next.rpc,
          'frame.restore_place',
          async () => {
            if (gen <= edits) {
              if (change !== 'generation')
                await call<PageMethods, 'frame.interaction_state'>(
                  old.rpc,
                  'frame.interaction_state',
                  { kind: 'pointer', active: true },
                )
              gen++
              if (change !== 'generation')
                await call<PageMethods, 'frame.interaction_state'>(
                  old.rpc,
                  'frame.interaction_state',
                  { kind: 'pointer', active: false },
                )
            }
            return null
          },
        )
        await act(() =>
          call<PageMethods, 'frame.ready'>(next.rpc, 'frame.ready', {
            hydrated: true,
            subjectRendered: true,
            interactionReady: true,
          }),
        )
        await waitFor(() =>
          container
            .querySelector('[data-slot=block-frame-active] iframe')
            ?.getAttribute('src')
            ?.endsWith('v2.html'),
        )
        expect(gen).toBe(edits + 1)
        expect(adopted).toBe(gen)
      } finally {
        next.close()
      }
    } finally {
      old.close()
    }
  })

test('a superseded standby stops after await in verifyReady and never restores place into a stale frame', async () => {
  let releaseCheck!: () => void
  let checkStarted = false
  let v2Restores = 0
  let v3Restores = 0
  const bridge = host()
  const app = (src: string, verify?: () => Promise<{ ok: true }>) => (
    <BlockFrame
      src={src}
      host={bridge}
      title="App"
      doubleBuffer
      verifyStandbyReady={verify}
    />
  )
  const { container, rerender } = await render(
    app('https://blocks.test/v1.html'),
  )
  const v1 = await resized(container, { height: 300 })
  serve<SandboxMethods, 'frame.read_place'>(v1.rpc, 'frame.read_place', () => ({
    fields: [
      { keys: ['id:q'], kind: 'input:text', changed: true, value: 'invoice 7' },
    ],
  }))

  await rerender(
    app('https://blocks.test/v2.html', async () => {
      checkStarted = true
      await new Promise<void>((resolve) => {
        releaseCheck = resolve
      })
      return { ok: true }
    }),
  )
  const standby = '[data-slot=block-frame-standby] iframe'
  const v2 = await connectAppFrame(container, standby)
  serve<SandboxMethods, 'frame.restore_place'>(
    v2.rpc,
    'frame.restore_place',
    () => {
      v2Restores++
      return null
    },
  )
  await act(() =>
    call<PageMethods, 'frame.ready'>(v2.rpc, 'frame.ready', {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    }),
  )
  await waitFor(() => checkStarted)

  // Supersede v2 with v3 while v2's verifyReady is awaiting.
  await rerender(app('https://blocks.test/v3.html'))
  const v3 = await connectAppFrame(container, standby)
  serve<SandboxMethods, 'frame.restore_place'>(
    v3.rpc,
    'frame.restore_place',
    () => {
      v3Restores++
      return null
    },
  )
  releaseCheck()
  await act(() =>
    call<PageMethods, 'frame.ready'>(v3.rpc, 'frame.ready', {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    }),
  )
  await waitFor(() => v3Restores > 0)
  expect(v2Restores).toBe(0)
  v1.close()
  v2.close()
  v3.close()
})

test('open anyway during a running check stops the stale check so the new frame keeps working and saves later writes', async () => {
  let releaseCheck!: () => void
  let checkStarted = false
  let v2Restores = 0
  let v2Restoring = false
  let status: SwapStatusSnapshot | undefined
  const pushed: Array<number> = []
  const state = new StateReplica({
    load: async () => null,
    push: async (update) => {
      pushed.push(update.byteLength)
    },
    subscribe: () => () => {},
  })
  const bridge: BridgeHost = {
    client: memoryWorkspace({}),
    state,
    run: async (target) => ({ status: 'not-wired', target, message: '' }),
  }
  const app = (src: string, verify?: () => Promise<{ ok: true }>) => (
    <BlockFrame
      src={src}
      host={bridge}
      title="App"
      doubleBuffer
      stallAfterMs={25}
      verifyStandbyReady={verify}
      onSwapStatus={(next) => {
        status = next
      }}
    />
  )
  const { container, rerender } = await render(
    app('https://blocks.test/v1.html'),
  )
  const v1 = await resized(container, { height: 300 })
  serve<SandboxMethods, 'frame.read_place'>(v1.rpc, 'frame.read_place', () => ({
    fields: [
      { keys: ['id:q'], kind: 'input:text', changed: true, value: 'before' },
    ],
  }))

  await rerender(
    app('https://blocks.test/v2.html', async () => {
      checkStarted = true
      await new Promise<void>((resolve) => {
        releaseCheck = resolve
      })
      return { ok: true }
    }),
  )
  const standby = '[data-slot=block-frame-standby] iframe'
  const v2 = await connectAppFrame(container, standby)
  const abandoned = container.querySelector(standby)!
  await act(() =>
    call<PageMethods, 'frame.ready'>(v2.rpc, 'frame.ready', {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    }),
  )
  await waitFor(() => checkStarted && Boolean(status?.stalled))

  // Person clicks "Open the new version anyway" while the first verifyReady is running.
  await act(async () => {
    status!.stalled!.openAnyway()
  })
  expect(abandoned.isConnected).toBe(false)
  const fresh = await connectAppFrame(container, standby)
  holdRestoreWrites(fresh.rpc, () => v2Restoring)
  serve<SandboxMethods, 'frame.restore_place'>(
    fresh.rpc,
    'frame.restore_place',
    () => {
      v2Restores++
      v2Restoring = true
      return null
    },
  )
  await waitFor(() => status?.preparing === false)
  // Forced swap restored v2 once; simulate the person now using v2 (hold ended).
  expect(v2Restores).toBe(1)
  v2Restoring = false

  // Now the stale first verifyReady resolves: it must NOT call restore_place again.
  releaseCheck()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(v2Restores).toBe(1)
  expect(v2Restoring).toBe(false)

  // Later writes from the active v2 frame are saved cleanly.
  await call<PageMethods, 'state.set'>(fresh.rpc, 'state.set', {
    name: 'recent',
    key: 'last',
    value: 'after open anyway',
  })
  expect(state.snapshot('recent')).toEqual({ last: 'after open anyway' })
  expect(pushed.length).toBeGreaterThanOrEqual(1)
  v1.close()
  v2.close()
  fresh.close()
})

for (const ending of [
  'timeout',
  'deadline',
  'cancel',
  'dispose',
  'supersede',
  'success',
]) {
  test(`opening during adoption isolates old callbacks through ${ending}`, async () => {
    let status: SwapStatusSnapshot | undefined
    const bridge = host()
    const app = (rev: number, cancelled = false) => (
      <BlockFrame
        src={`https://blocks.test/v${rev}.html`}
        host={bridge}
        title="App"
        doubleBuffer
        stallAfterMs={10}
        cancelled={cancelled}
        onSwapStatus={(next) => {
          status = next
        }}
      />
    )
    const { container, rerender, unmount } = await render(app(1))
    const old = await resized(container, { height: 300 })
    const standby = '[data-slot=block-frame-standby] iframe'
    const active = '[data-slot=block-frame-active] iframe'
    const first = container.querySelector(active)
    const release = Promise.withResolvers<void>()
    const blocked = Promise.withResolvers<void>()
    const forced = Promise.withResolvers<void>()
    const frames = [old]
    try {
      serve<SandboxMethods, 'frame.export_state'>(
        old.rpc,
        'frame.export_state',
        () => ({
          hasExporter: true,
          stateGeneration: 1,
          state: { schema: 'scene', payload: { pos: 1 } },
        }),
      )
      serve<SandboxMethods, 'frame.state_generation'>(
        old.rpc,
        'frame.state_generation',
        () => ({ stateGeneration: 1 }),
      )
      await rerender(app(2))
      const original = container.querySelector<HTMLIFrameElement>(standby)!
      const next = await connectAppFrame(container, standby)
      frames.push(next)
      serve<SandboxMethods, 'frame.adopt_state'>(
        next.rpc,
        'frame.adopt_state',
        async () => {
          blocked.resolve()
          await release.promise
          original.dataset.position = '1'
          return { ok: true }
        },
      )
      await act(() =>
        call<PageMethods, 'frame.ready'>(next.rpc, 'frame.ready', {
          hydrated: true,
        }),
      )
      await blocked.promise
      await waitFor(() => status?.stalled)
      const start = performance.now()
      await act(async () => status!.stalled!.openAnyway())
      expect(original.isConnected).toBe(false)
      const fresh = container.querySelector<HTMLIFrameElement>(standby)!
      expect(fresh.src).toBe(original.src)
      const replacement = await connectAppFrame(container, standby)
      frames.push(replacement)
      if (ending === 'deadline')
        serve<SandboxMethods, 'frame.await_adopter'>(
          replacement.rpc,
          'frame.await_adopter',
          async () => {
            await new Promise((resolve) => setTimeout(resolve, 2200))
            return { waited: true }
          },
        )
      serve<SandboxMethods, 'frame.adopt_state'>(
        replacement.rpc,
        'frame.adopt_state',
        async () => {
          forced.resolve()
          if (ending !== 'success') await release.promise
          fresh.dataset.position = '1'
          return { ok: true }
        },
      )
      await forced.promise
      if (ending === 'cancel') await rerender(app(2, true))
      if (ending === 'dispose') await unmount()
      if (ending === 'supersede') await rerender(app(3))
      if (
        ending === 'timeout' ||
        ending === 'deadline' ||
        ending === 'success'
      ) {
        await waitFor(() => status?.preparing === false, 5500)
        if (ending === 'deadline')
          expect(performance.now() - start).toBeLessThan(4900)
        const shown = container.querySelector<HTMLIFrameElement>(active)!
        expect(shown.src).toBe(original.src)
        expect(shown === fresh).toBe(ending === 'success')
        shown.dataset.position = '99'
        release.resolve()
        await waitFor(() => original.dataset.position === '1')
        expect(shown.dataset.position).toBe('99')
      } else {
        release.resolve()
        await waitFor(() => fresh.dataset.position === '1')
        expect(fresh.isConnected).toBe(false)
        expect(container.querySelector(active) === first).toBe(
          ending !== 'dispose',
        )
        if (ending === 'supersede')
          expect(
            container.querySelector<HTMLIFrameElement>(standby)?.src,
          ).toContain('v3.html')
      }
    } finally {
      release.resolve()
      for (const frame of frames) frame.close()
    }
  }, 10000)
}

test('a queued state.open cannot subscribe after frame disposal', async () => {
  const bridge = host()
  const subscribed: Array<string> = []
  const stopped: Array<string> = []
  bridge.state.subscribe = (name) => {
    subscribed.push(name)
    return () => {
      stopped.push(name)
    }
  }
  const parent = document.createElement('div')
  const frame = document.createElement('iframe')
  parent.append(frame)
  const connection = new FrameConnection(frame, bridge)
  const child = await connectAppFrame(parent)
  try {
    await call<PageMethods, 'state.open'>(child.rpc, 'state.open', {
      name: 'live',
    })
    void call<PageMethods, 'state.open'>(child.rpc, 'state.open', {
      name: 'queued',
    }).catch(() => {})
    connection.dispose()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(subscribed).toEqual(['live'])
    expect(stopped).toEqual(['live'])
  } finally {
    child.close()
  }
})

test('a presentation change cannot restart a cancelled standby observer', async () => {
  const original = globalThis.ResizeObserver
  const active = new Set<ResizeObserver>()
  globalThis.ResizeObserver = class {
    observe() {
      active.add(this)
    }
    unobserve() {
      active.delete(this)
    }
    disconnect() {
      active.delete(this)
    }
  }
  try {
    const bridge = host()
    const app = (rev: number, cancelled = false, presentation?: FrameRoom) => (
      <BlockFrame
        src={`https://blocks.test/v${rev}.html`}
        host={bridge}
        title="App"
        doubleBuffer
        cancelled={cancelled}
        presentation={presentation}
      />
    )
    const { container, rerender, unmount } = await render(app(1))
    const count = active.size
    expect(count).toBeGreaterThan(0)
    await rerender(app(2))
    expect(active.size).toBeGreaterThan(count)
    await rerender(app(2, true))
    expect(active.size).toBe(count)
    await rerender(app(2, true, { mode: 'panel', room: container }))
    expect(active.size).toBe(count)
    await unmount()
    expect(active.size).toBe(0)
  } finally {
    globalThis.ResizeObserver = original
  }
})

test('a removed single frame cannot announce activation on a later animation frame', async () => {
  const saved = globalThis.requestAnimationFrame
  const callbacks: Array<FrameRequestCallback> = []
  const activated: Array<number | undefined> = []
  const bridge = host()
  const app = (rev: number) => (
    <BlockFrame
      src={`https://blocks.test/v${rev}.html`}
      host={bridge}
      title="App"
      candidateRevision={rev}
      onActivated={(receipt) => activated.push(receipt.sourceRevision)}
    />
  )
  const { container, rerender } = await render(app(1))
  globalThis.requestAnimationFrame = (callback) => callbacks.push(callback)
  try {
    const old = await connectAppFrame(container)
    await rerender(app(2))
    const next = await connectAppFrame(container)
    await Promise.resolve()
    for (const callback of callbacks.splice(0)) callback(0)
    expect(activated).toEqual([2])
    old.close()
    next.close()
  } finally {
    globalThis.requestAnimationFrame = saved
  }
})

for (const doubleBuffer of [false, true]) {
  test(`panel close keeps the last active save (doubleBuffer=${doubleBuffer})`, async () => {
    const bridge = host()
    const app = (rev: number) => (
      <BlockFrame
        src={`https://blocks.test/${rev}`}
        host={bridge}
        title="App"
        doubleBuffer={doubleBuffer}
        candidateRevision={rev}
      />
    )
    const { container, unmount, rerender } = await render(app(1))
    const old = await connectAppFrame(container)
    const entry = { name: 'notes', key: 'draft' }
    const save = (frame: typeof old, value: string) =>
      call<PageMethods, 'state.set'>(frame.rpc, 'state.set', {
        ...entry,
        value,
      })
    let pending: typeof old | undefined
    try {
      await save(old, 'first')
      if (doubleBuffer) {
        await rerender(app(2))
        pending = await connectAppFrame(
          container,
          '[data-slot=block-frame-standby] iframe',
        )
        await expect(save(pending, 'denied')).rejects.toThrow('fenced')
      }
      void save(old, 'last').catch(() => {})
      if (pending) void save(pending, 'never active').catch(() => {})
      await unmount()
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(bridge.state.snapshot('notes').draft).toBe('last')
    } finally {
      old.close()
      pending?.close()
    }
  })
}

test('a remounted App wins over an older drain only for keys it changed', () => {
  const bridge = host()
  const owner = {}
  const first = frameWrites({ ...bridge.state, owner })
  const next = frameWrites({ ...bridge.state, owner })
  const denied = frameWrites(
    createAuthoritativeHost(
      { ...bridge, state: { ...bridge.state, owner } },
      { isAuthoritative: () => false },
    ).state,
  )
  expect(first.startDrain()).toBe(true)
  try {
    expect(denied.startDrain()).toBe(false)
    expect(() =>
      denied.write('notes', 'other', (state) =>
        state.set('notes', 'other', 'denied'),
      ),
    ).toThrow('fenced')
    void next.write('notes', 'draft', (state) =>
      state.set('notes', 'draft', 'new'),
    )
    expect(() =>
      first.write('notes', 'draft', (state) => state.delete('notes', 'draft')),
    ).toThrow('newer frame')
    void first.write('notes', 'other', (state) =>
      state.set('notes', 'other', 'queued'),
    )
    expect(bridge.state.snapshot('notes')).toEqual({
      draft: 'new',
      other: 'queued',
    })
  } finally {
    first.stopDrain()
  }
})

for (const mode of ['timeout', 'failure', 'legacy']) {
  test(`generation verification on ${mode}`, async () => {
    const a = new MessageChannel(),
      b = new MessageChannel()
    const old = rpcOver(a.port2),
      next = rpcOver(b.port2)
    try {
      serve<SandboxMethods, 'frame.export_state'>(
        old,
        'frame.export_state',
        () =>
          mode === 'legacy'
            ? { schema: 'canvas', payload: { pos: 1 } }
            : {
                hasExporter: true,
                stateGeneration: 1,
                state: { schema: 'canvas', payload: { pos: 1 } },
              },
      )
      if (mode !== 'legacy')
        serve<SandboxMethods, 'frame.state_generation'>(
          old,
          'frame.state_generation',
          async () => {
            if (mode === 'timeout')
              await new Promise((resolve) => setTimeout(resolve, 1100))
            throw new Error('generation unavailable')
          },
        )
      serve<SandboxMethods, 'frame.adopt_state'>(
        next,
        'frame.adopt_state',
        () => ({ ok: true, adopted: true }),
      )
      const result = await handoffStandbyState(
        { connected: Promise.resolve(rpcOver(b.port1)) } as FrameConnection,
        { connected: Promise.resolve(rpcOver(a.port1)) } as FrameConnection,
      )
      expect(result.ok).toBe(mode === 'legacy')
      if (!result.ok) expect(result.reason).toContain('generation')
    } finally {
      for (const port of [a.port1, a.port2, b.port1, b.port2]) port.close()
    }
  })
}

const pauseDrain = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
function stallDrain(ms: number) {
  const until = performance.now() + ms
  while (performance.now() < until) {
    /* simulate a busy main thread */
  }
}
async function drainFrame(set: BridgeHost['state']['set']) {
  const bridge = host()
  bridge.state.set = set
  const parent = document.createElement('div')
  const frame = document.createElement('iframe')
  parent.append(frame)
  const connection = new FrameConnection(frame, bridge)
  const child = await connectAppFrame(parent)
  const save = (value: number) =>
    call<PageMethods, 'state.set'>(child.rpc, 'state.set', {
      name: 'notes',
      key: 'draft',
      value,
    })
  return { connection, child, save, frame }
}

test('closing an App drains a backlog across many timer intervals', async () => {
  let count = 0,
    last: unknown
  const { child, connection, save } = await drainFrame((_name, _key, value) => {
    stallDrain(0.15)
    count++
    last = value
  })
  try {
    // A removed frame cannot return an end marker.
    serve<SandboxMethods, 'frame.state_generation'>(
      child.rpc,
      'frame.state_generation',
      () => new Promise<never>(() => {}),
    )
    for (let i = 0; i < 1350; i++) void save(i).catch(() => {})
    connection.dispose()
    await waitFor(() => count === 1350, 3000)
    expect(last).toBe(1349)
  } finally {
    child.close()
  }
})

test('a synchronous teardown stall does not consume the quiet interval', async () => {
  let saved: unknown
  const { child, connection, save } = await drainFrame((_name, _key, value) => {
    saved = value
  })
  try {
    void save(7).catch(() => {})
    connection.dispose()
    stallDrain(150)
    await pauseDrain(90)
    expect(saved).toBe(7)
  } finally {
    child.close()
  }
})

test('closing waits for an accepted asynchronous save without accepting later writes', async () => {
  let release!: () => void
  const saving = new Promise<void>((resolve) => {
    release = resolve
  })
  const seen: unknown[] = []
  const { child, connection, save } = await drainFrame(
    async (_name, _key, value) => {
      seen.push(value)
      await saving
    },
  )
  try {
    let replied = false
    void save(1).then(
      () => {
        replied = true
      },
      () => {},
    )
    connection.dispose()
    await pauseDrain(110)
    void save(2).catch(() => {})
    release()
    await pauseDrain(60)
    expect(seen).toEqual([1])
    expect(replied).toBe(true)
  } finally {
    release()
    child.close()
  }
})

test('a live writer cannot extend its own drain indefinitely', async () => {
  let count = 0
  const { child, connection, save } = await drainFrame(() => {
    count++
  })
  void save(0).catch(() => {})
  connection.dispose()
  const timer = setInterval(() => {
    void save(1).catch(() => {})
  }, 5)
  try {
    await pauseDrain(130)
    const stopped = count
    expect(stopped).toBeGreaterThan(0)
    await pauseDrain(90)
    expect(count).toBe(stopped)
  } finally {
    clearInterval(timer)
    child.close()
  }
})

test('navigation revokes the port without a drain', async () => {
  let writes = 0
  const { child, frame, connection, save } = await drainFrame(() => {
    writes++
  })
  try {
    void save(1).catch(() => {})
    frame.dispatchEvent(new Event('load'))
    frame.dispatchEvent(new Event('load'))
    connection.dispose()
    await pauseDrain(80)
    expect(writes).toBe(0)
  } finally {
    child.close()
  }
})

for (const offset of [64, 1024, 2048]) {
  test(`queued saves survive a main-thread stall after ${offset} writes`, async () => {
    const repeated = offset === 64
    const total = repeated ? 1350 : 2600
    let count = 0
    let last: unknown
    const { child, connection, save } = await drainFrame(
      (_name, _key, value) => {
        count++
        last = value
        if (repeated ? count % offset === 0 : count === offset)
          queueMicrotask(() => stallDrain(repeated ? 65 : 120))
      },
    )
    try {
      serve<SandboxMethods, 'frame.state_generation'>(
        child.rpc,
        'frame.state_generation',
        () => new Promise<never>(() => {}),
      )
      for (let i = 0; i < total; i++) void save(i).catch(() => {})
      connection.dispose()
      await pauseDrain(repeated ? 2300 : 750)
      expect(count).toBe(total)
      expect(last).toBe(total - 1)
    } finally {
      child.close()
    }
  })
}

test('overlapping drains preserve newer edits after their writer retires', () => {
  const { state } = host()
  const writers = Array.from({ length: 1000 }, () => frameWrites(state))
  for (const writer of writers) writer.startDrain()
  const save = (index: number, value: string) =>
    writers[index]!.write('notes', 'draft', (to) =>
      to.set('notes', 'draft', value),
    )
  try {
    void save(500, 'middle')
    void save(999, 'new')
    writers[999]!.stopDrain()
    expect(() => save(0, 'old')).toThrow('newer frame')
    expect(() => save(500, 'late')).toThrow('newer frame')
    expect(state.snapshot('notes')).toEqual({ draft: 'new' })
  } finally {
    for (const writer of writers) writer.stopDrain()
  }
  const fresh = frameWrites(state)
  fresh.startDrain()
  try {
    void fresh.write('notes', 'draft', (to) =>
      to.set('notes', 'draft', 'fresh'),
    )
    expect(state.snapshot('notes')).toEqual({ draft: 'fresh' })
  } finally {
    fresh.stopDrain()
  }
})
