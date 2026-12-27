import { expect, test } from 'bun:test'
import { carryPlace, focusPlace, readPlace } from './carried-place'
import type { FrameConnection } from './executor'
import { rpcOver, serve } from './sandbox/protocol'
import type { PlaceView, SandboxMethods } from './sandbox/protocol'

function peer(
  handlers: Partial<{
    read: () => unknown | Promise<unknown>
    restore: (params: SandboxMethods['frame.restore_place']['params']) => void
    focus: () => void
  }>,
): FrameConnection {
  const channel = new MessageChannel()
  const frameRpc = rpcOver(channel.port1)
  const pageRpc = rpcOver(channel.port2)
  serve<SandboxMethods, 'frame.read_place'>(
    frameRpc,
    'frame.read_place',
    async () => (await handlers.read?.()) as PlaceView,
  )
  serve<SandboxMethods, 'frame.restore_place'>(
    frameRpc,
    'frame.restore_place',
    (params) => {
      handlers.restore?.(params)
      return null
    },
  )
  serve<SandboxMethods, 'frame.focus_place'>(
    frameRpc,
    'frame.focus_place',
    () => {
      handlers.focus?.()
      return null
    },
  )
  return {
    connected: Promise.resolve(pageRpc),
  } as FrameConnection
}

test('readPlace validates uncommitted boolean on carried fields', async () => {
  const valid = peer({
    read: () => ({
      fields: [
        {
          keys: ['id:query'],
          kind: 'input:text',
          changed: true,
          value: 'invoice 7',
          uncommitted: true,
        },
      ],
    }),
  })
  expect(await readPlace(valid)).toEqual({
    fields: [
      {
        keys: ['id:query'],
        kind: 'input:text',
        changed: true,
        value: 'invoice 7',
        uncommitted: true,
      },
    ],
  })

  const badUncommitted = peer({
    read: () => ({
      fields: [
        {
          keys: ['id:query'],
          kind: 'input:text',
          changed: true,
          value: 'invoice 7',
          uncommitted: 'yes',
        },
      ],
    }),
  })
  expect(await readPlace(badUncommitted)).toBeUndefined()
})

test('carryPlace stops before writing when stop turns true mid-readPlace', async () => {
  const restored: Array<SandboxMethods['frame.restore_place']['params']> = []
  let focused = 0
  let releaseRead!: () => void
  let stopped = false
  const from = peer({
    read: async () => {
      await new Promise<void>((resolve) => {
        releaseRead = resolve
      })
      return {
        fields: [
          {
            keys: ['id:query'],
            kind: 'input:text',
            changed: true,
            value: 'invoice 7',
            uncommitted: true,
          },
        ],
      }
    },
  })
  const to = peer({
    restore: (params) => restored.push(params),
    focus: () => focused++,
  })

  const carry = carryPlace(from, to, undefined, () => stopped)
  await new Promise((resolve) => setTimeout(resolve, 10))
  stopped = true
  releaseRead()
  await carry
  expect(restored).toEqual([])

  // Normal carry still works when not stopped.
  stopped = false
  const carry2 = carryPlace(from, to, undefined, () => stopped)
  await new Promise((resolve) => setTimeout(resolve, 10))
  releaseRead()
  await carry2
  focusPlace(to)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(restored).toHaveLength(1)
  expect(restored[0]?.place.fields[0]?.uncommitted).toBe(true)
  expect(focused).toBe(1)
})

test('carryPlace does not send frame.restore_place when target connects after timeout or stop', async () => {
  let resolveTo!: (rpc: ReturnType<typeof rpcOver>) => void
  const toConnected = new Promise<ReturnType<typeof rpcOver>>((resolve) => {
    resolveTo = resolve
  })
  const channel = new MessageChannel()
  const frameRpc = rpcOver(channel.port1)
  const pageRpc = rpcOver(channel.port2)
  const restored: Array<SandboxMethods['frame.restore_place']['params']> = []
  serve<SandboxMethods, 'frame.restore_place'>(
    frameRpc,
    'frame.restore_place',
    (params) => {
      restored.push(params)
      return null
    },
  )

  const from = peer({
    read: () => ({
      fields: [
        { keys: ['id:q'], kind: 'input:text', changed: true, value: 'stale' },
      ],
    }),
  })
  const to = { connected: toConnected } as FrameConnection

  // Case 1: stop turns true before target connects.
  let stopped = false
  const carryStopped = carryPlace(from, to, undefined, () => stopped)
  await new Promise((resolve) => setTimeout(resolve, 15))
  stopped = true
  resolveTo(pageRpc)
  await carryStopped
  await new Promise((resolve) => setTimeout(resolve, 15))
  expect(restored).toEqual([])

  // Case 2: ask() times out before target connects, even if stop is not passed.
  let resolveLate!: (rpc: ReturnType<typeof rpcOver>) => void
  const lateConnected = new Promise<ReturnType<typeof rpcOver>>((resolve) => {
    resolveLate = resolve
  })
  const lateTo = { connected: lateConnected } as FrameConnection
  const carryTimeout = carryPlace(from, lateTo)
  await carryTimeout
  resolveLate(pageRpc)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(restored).toEqual([])
})
