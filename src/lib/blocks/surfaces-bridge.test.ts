// SOURCING: bun:test, a MessageChannel standing in for a frame's port (as
// capability-bridge.test.ts does), the block protocol's call and serve. The
// frame calls surfaces.declare/update/release and immersive.watch the way
// `window.theorem` does; the host lends a real broker (immersive/surfaces.ts)
// and a real event adapter (immersive/host-events.ts), and records what
// reached them, so a refused call is seen to reach nothing.
import { describe, expect, test } from 'bun:test'
import { createHostEventAdapter } from '@/lib/immersive/host-events'
import { createSurfaceBroker } from '@/lib/immersive/surfaces'
import { memoryWorkspace } from '../../../test/blocks/memory-workspace'
import { createAuthoritativeHost, serveBridge } from './bridge'
import type {
  BridgeHost,
  ImmersiveEventSource,
  ImmersiveSurfacesHost,
} from './bridge'
import { noCapabilities } from './declarations'
import { call, rpcOver, serve } from './sandbox/protocol'
import type {
  ImmersiveEventEnvelope,
  PageMethods,
  SandboxMethods,
  SlotDeclaration,
  SurfacesState,
} from './sandbox/protocol'

const state: BridgeHost['state'] = {
  snapshot: () => ({}),
  set: () => {},
  delete: () => {},
  subscribe: () => () => {},
}

/** A broker for one frame, with the calls that reached it and a way to start a new epoch. */
function lentSurfaces() {
  const broker = createSurfaceBroker({
    grants: {
      surfaces: ['thread', 'composer', 'xanadu-branch'],
      operations: ['xanadu.expand'],
    },
    epoch: 0,
  })
  const reached: Array<string> = []
  const listeners = new Set<(state: SurfacesState) => void>()
  const surfaces: ImmersiveSurfacesHost = {
    declare: (params) => {
      reached.push('declare')
      return broker.declare(params)
    },
    update: (params) => {
      reached.push('update')
      return broker.update(params)
    },
    release: (params) => {
      reached.push('release')
      return broker.release(params)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const nextEpoch = () => {
    const epoch = broker.nextEpoch()
    for (const listener of listeners) listener({ epoch, slots: [] })
  }
  return { broker, surfaces, reached, listeners, nextEpoch }
}

function connected(
  lent: Partial<Pick<BridgeHost, 'surfaces' | 'immersiveEvents'>> = {},
  wrap = (host: BridgeHost) => host,
) {
  const channel = new MessageChannel()
  const page = rpcOver(channel.port1)
  const frame = rpcOver(channel.port2)
  const host: BridgeHost = {
    client: memoryWorkspace({}),
    capabilities: noCapabilities(),
    state,
    run: () => {
      throw new Error('no runs')
    },
    ...lent,
  }
  const stop = serveBridge(page, wrap(host))
  const close = () => {
    stop()
    channel.port1.close()
    channel.port2.close()
  }
  return { frame, close }
}

const bounds = {
  x: 0,
  y: 0,
  width: 0.4,
  height: 0.6,
  unit: 'viewport',
} as const
const LAYOUT: Array<SlotDeclaration> = [
  { name: 'thread', kind: 'thread', bounds },
  {
    name: 'composer',
    kind: 'composer',
    bounds: { ...bounds, y: 0.6, height: 0.2 },
  },
  {
    name: 'expand-here',
    kind: 'xanadu-branch',
    bounds: { ...bounds, x: 0.6 },
    requires: ['xanadu.expand'],
  },
  { name: 'inspect', kind: 'artifact-inspect', bounds },
]

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

describe('surfaces over the bridge', () => {
  test('a frame declares its layout, moves a slot and gives one back', async () => {
    const lent = lentSurfaces()
    const { frame, close } = connected({ surfaces: lent.surfaces })
    try {
      const declared = await call<PageMethods, 'surfaces.declare'>(
        frame,
        'surfaces.declare',
        { version: 1, slots: LAYOUT },
      )
      if (!declared.ok) throw new Error(declared.message)
      expect(declared.result.epoch).toBe(0)
      expect(
        declared.result.slots.map((slot) => [
          slot.name,
          slot.status,
          slot.reason,
        ]),
      ).toEqual([
        ['thread', 'mounted', undefined],
        ['composer', 'mounted', undefined],
        ['expand-here', 'mounted', undefined],
        ['inspect', 'refused', 'surface_not_granted'],
      ])
      const thread = declared.result.slots[0]!
      expect(thread.handle).toMatch(/^surf_[0-9a-f]{32}$/)
      // The handle is the host's to resolve: the frame holds only the opaque string.
      expect(lent.broker.resolve(thread.handle!)).toMatchObject({
        name: 'thread',
        kind: 'thread',
      })

      const moved = await call<PageMethods, 'surfaces.update'>(
        frame,
        'surfaces.update',
        {
          epoch: 0,
          name: 'thread',
          bounds: { x: 10, y: 20, width: 300, height: 400, unit: 'px' },
        },
      )
      expect(moved).toEqual({ ok: true, result: { status: 'updated' } })
      expect(lent.broker.resolve(thread.handle!)?.bounds).toMatchObject({
        x: 10,
        unit: 'px',
      })
      expect(
        await call<PageMethods, 'surfaces.release'>(frame, 'surfaces.release', {
          epoch: 0,
          name: 'composer',
        }),
      ).toEqual({ ok: true, result: { status: 'released' } })
      expect(lent.broker.mounted().map((slot) => slot.name)).toEqual([
        'thread',
        'expand-here',
      ])
    } finally {
      close()
    }
    // Stopping the bridge stops listening for the host's changes.
    expect(lent.listeners.size).toBe(0)
  })

  test("the host's own changes reach a frame that declared, and an old epoch is stale", async () => {
    const lent = lentSurfaces()
    const { frame, close } = connected({ surfaces: lent.surfaces })
    const told: Array<SurfacesState> = []
    serve<SandboxMethods, 'surfaces.changed'>(
      frame,
      'surfaces.changed',
      (changed) => {
        told.push(changed)
        return null
      },
    )
    try {
      // Nothing is told before the frame has declared.
      expect(lent.listeners.size).toBe(0)
      await call<PageMethods, 'surfaces.declare'>(frame, 'surfaces.declare', {
        version: 1,
        slots: LAYOUT.slice(0, 1),
      })
      lent.nextEpoch()
      await settle()
      expect(told).toEqual([{ epoch: 1, slots: [] }])
      const stale = await call<PageMethods, 'surfaces.update'>(
        frame,
        'surfaces.update',
        { epoch: 0, name: 'thread', bounds },
      )
      expect(stale).toMatchObject({ ok: false, code: 'surface_epoch_stale' })
      const released = await call<PageMethods, 'surfaces.release'>(
        frame,
        'surfaces.release',
        { epoch: 0, name: 'thread' },
      )
      expect(released).toMatchObject({ ok: false, code: 'surface_epoch_stale' })
      // Declaring again in the new epoch mounts afresh.
      const again = await call<PageMethods, 'surfaces.declare'>(
        frame,
        'surfaces.declare',
        { version: 1, slots: LAYOUT.slice(0, 1) },
      )
      expect(again).toMatchObject({
        ok: true,
        result: { epoch: 1, slots: [{ name: 'thread', status: 'mounted' }] },
      })
    } finally {
      close()
    }
  })

  test('where the host lends no surfaces, every call is surface_unavailable', async () => {
    const { frame, close } = connected()
    try {
      for (const outcome of [
        await call<PageMethods, 'surfaces.declare'>(frame, 'surfaces.declare', {
          version: 1,
          slots: LAYOUT,
        }),
        await call<PageMethods, 'surfaces.update'>(frame, 'surfaces.update', {
          epoch: 0,
          name: 'thread',
          bounds,
        }),
        await call<PageMethods, 'surfaces.release'>(frame, 'surfaces.release', {
          epoch: 0,
          name: 'thread',
        }),
      ])
        expect(outcome).toMatchObject({
          ok: false,
          code: 'surface_unavailable',
        })
    } finally {
      close()
    }
  })

  test('an oversize message is refused before the broker reads it', async () => {
    const lent = lentSurfaces()
    const { frame, close } = connected({ surfaces: lent.surfaces })
    try {
      const padded = { version: 1, slots: LAYOUT, note: 'x'.repeat(17 * 1024) }
      const declared = await call<PageMethods, 'surfaces.declare'>(
        frame,
        'surfaces.declare',
        padded,
      )
      expect(declared).toMatchObject({
        ok: false,
        code: 'surface_message_invalid',
      })
      const moved = await call<PageMethods, 'surfaces.update'>(
        frame,
        'surfaces.update',
        {
          epoch: 0,
          name: 'thread',
          bounds: { ...bounds, pad: 'x'.repeat(17 * 1024) } as never,
        },
      )
      expect(moved).toMatchObject({
        ok: false,
        code: 'surface_message_invalid',
      })
      // What has no JSON form at all is refused the same way.
      const bytes = await call<PageMethods, 'surfaces.release'>(
        frame,
        'surfaces.release',
        { epoch: 0n, name: 'thread' } as never,
      )
      expect(bytes).toMatchObject({
        ok: false,
        code: 'surface_message_invalid',
      })
      expect(lent.reached).toEqual([])
    } finally {
      close()
    }
  })

  test('a frame cannot name a thread, branch, workspace, tenant or principal', async () => {
    const lent = lentSurfaces()
    const { frame, close } = connected({ surfaces: lent.surfaces })
    try {
      const attempts: Array<Record<string, unknown>> = [
        { version: 1, slots: [{ ...LAYOUT[0], threadId: 'thread_8f2d' }] },
        { version: 1, slots: [{ ...LAYOUT[2], branchId: 'branch_51aa' }] },
        { version: 1, slots: LAYOUT.slice(0, 1), workspaceId: 'ws_1' },
        {
          version: 1,
          slots: LAYOUT.slice(0, 1),
          tenantId: 't_1',
          principalId: 'p_1',
        },
        {
          version: 1,
          slots: [
            {
              ...LAYOUT[0],
              anchor: { mode: 'pinned', threadId: 'thread_8f2d' },
            },
          ],
        },
      ]
      for (const attempt of attempts) {
        const outcome = await call<PageMethods, 'surfaces.declare'>(
          frame,
          'surfaces.declare',
          attempt as never,
        )
        expect(outcome).toMatchObject({
          ok: false,
          code: 'surface_message_invalid',
        })
      }
      const moved = await call<PageMethods, 'surfaces.update'>(
        frame,
        'surfaces.update',
        {
          epoch: 0,
          name: 'thread',
          bounds,
          branchId: 'branch_51aa',
        } as never,
      )
      expect(moved).toMatchObject({
        ok: false,
        code: 'surface_message_invalid',
      })
      expect(lent.broker.mounted()).toEqual([])
      expect(
        await call<PageMethods, 'surfaces.declare'>(frame, 'surfaces.declare', {
          version: 2,
          slots: [],
        }),
      ).toMatchObject({ ok: false, code: 'surface_version_unsupported' })
    } finally {
      close()
    }
  })

  test("a standby frame may not declare, move or release the active frame's surfaces", async () => {
    const lent = lentSurfaces()
    let authoritative = false
    const { frame, close } = connected({ surfaces: lent.surfaces }, (host) =>
      createAuthoritativeHost(host, {
        isAuthoritative: () => authoritative,
        reason: () => 'this revision is a standby candidate',
      }),
    )
    try {
      const refused = (promise: Promise<unknown>) =>
        promise.then(
          () => '',
          (error: Error) => error.message,
        )
      expect(
        await refused(
          call<PageMethods, 'surfaces.declare'>(frame, 'surfaces.declare', {
            version: 1,
            slots: LAYOUT,
          }),
        ),
      ).toContain(
        'surfaces.declare fenced: this revision is a standby candidate',
      )
      expect(
        await refused(
          call<PageMethods, 'surfaces.update'>(frame, 'surfaces.update', {
            epoch: 0,
            name: 'thread',
            bounds,
          }),
        ),
      ).toContain('surfaces.update fenced')
      expect(
        await refused(
          call<PageMethods, 'surfaces.release'>(frame, 'surfaces.release', {
            epoch: 0,
            name: 'thread',
          }),
        ),
      ).toContain('surfaces.release fenced')
      expect(lent.reached).toEqual([])
      // Promoted at the swap, the same frame declares.
      authoritative = true
      expect(
        await call<PageMethods, 'surfaces.declare'>(frame, 'surfaces.declare', {
          version: 1,
          slots: LAYOUT.slice(0, 1),
        }),
      ).toMatchObject({ ok: true })
      expect(lent.listeners.size).toBe(1)
    } finally {
      close()
    }
  })
})

describe('scene events over the bridge', () => {
  /** An event source over the adapter, and a way to push anything through it. */
  function lentEvents() {
    const adapter = createHostEventAdapter()
    const listeners = new Set<(event: unknown) => void>()
    const source: ImmersiveEventSource = {
      workspace: adapter.workspace,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    const push = (event: unknown) => {
      for (const listener of listeners) listener(event)
    }
    return { adapter, source, listeners, push }
  }

  test("only a valid envelope for the frame's own workspace is forwarded", async () => {
    const lent = lentEvents()
    const { frame, close } = connected({ immersiveEvents: lent.source })
    const told: Array<ImmersiveEventEnvelope> = []
    serve<SandboxMethods, 'immersive.event'>(
      frame,
      'immersive.event',
      (event) => {
        told.push(event)
        return null
      },
    )
    try {
      expect(lent.listeners.size).toBe(0)
      expect(
        await call<PageMethods, 'immersive.watch'>(
          frame,
          'immersive.watch',
          {},
        ),
      ).toEqual({ available: true })
      // Watching twice keeps one subscription.
      await call<PageMethods, 'immersive.watch'>(frame, 'immersive.watch', {})
      expect(lent.listeners.size).toBe(1)

      const [settled] = lent.adapter.settled({ messageId: 'msg_reply_9' })
      const valid = settled!
      const other = createHostEventAdapter().settled({
        messageId: 'msg_reply_9',
      })[0]!
      // The schema bounds a ref's shape; that a ref is opaque is the adapter's guarantee (host-events.test.ts).
      lent.push({ ...valid, refs: { message: 'threads/8f2d/messages/9' } })
      lent.push({ ...valid, refs: { message: 42 } })
      lent.push({ ...valid, threadId: 'thread_8f2d' })
      lent.push({ ...valid, v: 2 })
      lent.push({ ...valid, origin: 'system' })
      lent.push({ ...valid, data: { text: 'x'.repeat(9 * 1024) } })
      lent.push(other)
      lent.push('not an envelope')
      lent.push(valid)
      await settle()
      expect(told).toEqual([valid as ImmersiveEventEnvelope])
    } finally {
      close()
    }
    expect(lent.listeners.size).toBe(0)
  })

  test('where the host has no events, watching says so', async () => {
    const { frame, close } = connected()
    try {
      expect(
        await call<PageMethods, 'immersive.watch'>(
          frame,
          'immersive.watch',
          {},
        ),
      ).toEqual({ available: false })
    } finally {
      close()
    }
  })
})
