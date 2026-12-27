import { expect, test } from 'bun:test'
import { carryPlace, focusPlace, readPlace } from './carried-place'
import type { FrameConnection } from './executor'
import { rpcOver, serve } from './sandbox/protocol'
import type { PlaceView, SandboxMethods } from './sandbox/protocol'

function peer(
  handlers: Partial<{
    read: () => unknown
    restore: (params: SandboxMethods['frame.restore_place']['params']) => void
    focus: (params: SandboxMethods['frame.focus_place']['params']) => void
  }>,
): FrameConnection {
  const channel = new MessageChannel()
  const frameRpc = rpcOver(channel.port1)
  const pageRpc = rpcOver(channel.port2)
  serve<SandboxMethods, 'frame.read_place'>(
    frameRpc,
    'frame.read_place',
    () => handlers.read?.() as PlaceView,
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
    (params) => {
      handlers.focus?.(params)
      return null
    },
  )
  return {
    connected: Promise.resolve(pageRpc),
  } as FrameConnection
}

test('readPlace validates uncommitted and unsaved booleans on carried fields', async () => {
  const valid = peer({
    read: () => ({
      fields: [
        {
          keys: ['id:query'],
          kind: 'input:text',
          changed: true,
          value: 'invoice 7',
          uncommitted: true,
          unsaved: true,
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
        unsaved: true,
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

  const badUnsaved = peer({
    read: () => ({
      fields: [
        {
          keys: ['id:query'],
          kind: 'input:text',
          changed: true,
          value: 'invoice 7',
          unsaved: 1,
        },
      ],
    }),
  })
  expect(await readPlace(badUnsaved)).toBeUndefined()
})

test('carryPlace marks standby restore and focusPlace passes the focus flag', async () => {
  const restored: Array<SandboxMethods['frame.restore_place']['params']> = []
  const focused: Array<SandboxMethods['frame.focus_place']['params']> = []
  const from = peer({
    read: () => ({
      fields: [
        {
          keys: ['id:query'],
          kind: 'input:text',
          changed: true,
          value: 'invoice 7',
          uncommitted: true,
          unsaved: true,
        },
      ],
    }),
  })
  const to = peer({
    restore: (params) => restored.push(params),
    focus: (params) => focused.push(params),
  })

  await carryPlace(from, to)
  focusPlace(to, false)
  focusPlace(to, true)
  await new Promise((resolve) => setTimeout(resolve, 20))

  expect(restored).toHaveLength(1)
  expect(restored[0]?.standby).toBe(true)
  expect(restored[0]?.place.fields[0]?.uncommitted).toBe(true)
  expect(restored[0]?.place.fields[0]?.unsaved).toBe(true)
  expect(focused).toEqual([{ focus: false }, { focus: true }])
})
