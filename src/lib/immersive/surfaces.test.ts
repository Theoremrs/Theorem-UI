import { describe, expect, test } from 'bun:test'
import { createSurfaceBroker, mintSurfaceHandle } from './surfaces'
import type { DeclareOutcome, SurfaceBroker, SurfaceKind } from './surfaces'

const bounds = {
  x: 0,
  y: 0,
  width: 0.4,
  height: 0.6,
  unit: 'viewport' as const,
}
const slot = (
  name: string,
  kind: string,
  extra: Record<string, unknown> = {},
) => ({ name, kind, bounds, ...extra })

const broker = (
  surfaces: ReadonlyArray<SurfaceKind> = [
    'thread',
    'composer',
    'xanadu-branch',
  ],
  operations?: ReadonlyArray<string>,
): SurfaceBroker => {
  let next = 0
  return createSurfaceBroker({
    grants: { surfaces, ...(operations ? { operations } : {}) },
    epoch: 3,
    mint: () => `handle-${++next}`,
  })
}

const mounted = (outcome: DeclareOutcome) => {
  if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.message}`)
  return outcome.result
}

describe('surfaces.declare', () => {
  test('granted slots mount with opaque handles in the current epoch', () => {
    const host = broker()
    const result = mounted(
      host.declare({
        version: 1,
        slots: [
          slot('main', 'thread', {
            anchor: { mode: 'scene', worldPoint: [1, 2, 3] },
          }),
          slot('ask', 'composer'),
        ],
      }),
    )
    expect(result).toEqual({
      epoch: 3,
      slots: [
        { name: 'main', handle: 'handle-1', status: 'mounted' },
        { name: 'ask', handle: 'handle-2', status: 'mounted' },
      ],
    })
    expect(host.resolve('handle-1')).toMatchObject({
      name: 'main',
      kind: 'thread',
      epoch: 3,
      anchor: { mode: 'scene', worldPoint: [1, 2, 3] },
    })
    expect(host.mounted().map((record) => record.name)).toEqual(['main', 'ask'])
  })

  test('a kind the grants do not list is refused as not granted', () => {
    const result = mounted(
      broker(['thread']).declare({
        version: 1,
        slots: [slot('inspect', 'artifact-inspect')],
      }),
    )
    expect(result.slots).toEqual([
      { name: 'inspect', status: 'refused', reason: 'surface_not_granted' },
    ])
  })

  test('an operation the grants do not list refuses the slot', () => {
    const requires = { requires: ['xanadu.expand'] }
    const none = mounted(
      broker().declare({
        version: 1,
        slots: [slot('branch', 'xanadu-branch', requires)],
      }),
    )
    expect(none.slots[0]).toMatchObject({
      status: 'refused',
      reason: 'surface_not_granted',
    })
    const granted = broker(['xanadu-branch'], ['xanadu.expand'])
    expect(
      mounted(
        granted.declare({
          version: 1,
          slots: [slot('branch', 'xanadu-branch', requires)],
        }),
      ).slots[0],
    ).toMatchObject({
      status: 'mounted',
    })
  })

  test('a part slot names its part, and only a part slot does', () => {
    const host = broker(['thread', 'cad-part'])
    const result = mounted(
      host.declare({
        version: 1,
        slots: [
          slot('flange', 'cad-part', { part: 'flange' }),
          slot('nameless', 'cad-part'),
          slot('main', 'thread', { part: 'flange' }),
        ],
      }),
    )
    expect(result.slots).toEqual([
      { name: 'flange', handle: 'handle-1', status: 'mounted' },
      { name: 'nameless', status: 'refused', reason: 'surface_message_invalid' },
      { name: 'main', status: 'refused', reason: 'surface_message_invalid' },
    ])
    expect(host.resolve('handle-1')).toMatchObject({
      kind: 'cad-part',
      part: 'flange',
    })
  })

  test('an unknown kind refuses that slot and mounts the rest', () => {
    const result = mounted(
      broker().declare({
        version: 1,
        slots: [slot('who', 'presence'), slot('main', 'thread')],
      }),
    )
    expect(result.slots).toEqual([
      { name: 'who', status: 'refused', reason: 'surface_kind_unsupported' },
      { name: 'main', handle: 'handle-1', status: 'mounted' },
    ])
  })

  test('another version is refused as unsupported', () => {
    expect(broker().declare({ version: 2, slots: [] })).toMatchObject({
      ok: false,
      code: 'surface_version_unsupported',
    })
  })

  const tooMany = Array.from({ length: 17 }, (_, i) => slot(`s${i}`, 'thread'))
  const segment = (letter: string) => letter.repeat(32)
  const longOperation = ['a', 'b', 'c', 'd'].map(segment).join('.')
  const padded = Array.from({ length: 16 }, (_, i) =>
    slot(`s${i}`, 'thread', {
      requires: Array.from({ length: 8 }, () => longOperation),
    }),
  )
  test.each([
    ['more than 16 slots', { version: 1, slots: tooMany }],
    ['more than 16 KiB', { version: 1, slots: padded }],
    ['a non-object', 'surfaces please'],
    ['an array', [{ version: 1, slots: [] }]],
    ['a missing version', { slots: [] }],
    [
      'a duplicate name',
      { version: 1, slots: [slot('main', 'thread'), slot('main', 'composer')] },
    ],
    ['a bad name', { version: 1, slots: [slot('Main Thread', 'thread')] }],
    [
      'negative bounds',
      {
        version: 1,
        slots: [{ ...slot('main', 'thread'), bounds: { ...bounds, x: -1 } }],
      },
    ],
    [
      'infinite bounds',
      {
        version: 1,
        slots: [
          { ...slot('main', 'thread'), bounds: { ...bounds, width: Infinity } },
        ],
      },
    ],
    [
      'NaN bounds',
      {
        version: 1,
        slots: [
          {
            ...slot('main', 'thread'),
            bounds: { ...bounds, height: Number.NaN },
          },
        ],
      },
    ],
    [
      'an unknown unit',
      {
        version: 1,
        slots: [
          { ...slot('main', 'thread'), bounds: { ...bounds, unit: 'em' } },
        ],
      },
    ],
    [
      'a two-point world anchor',
      {
        version: 1,
        slots: [
          slot('main', 'thread', {
            anchor: { mode: 'scene', worldPoint: [1, 2] },
          }),
        ],
      },
    ],
  ])('%s is an invalid message', (_label, params) => {
    expect(broker().declare(params)).toMatchObject({
      ok: false,
      code: 'surface_message_invalid',
    })
  })

  test.each(['threadId', 'workspaceId', 'tenantId', 'principalId', 'branchId'])(
    'a frame naming a %s is refused, wherever it puts it',
    (key) => {
      const host = broker()
      const id = { [key]: 'raw-id-123' }
      expect(host.declare({ version: 1, slots: [], ...id })).toMatchObject({
        code: 'surface_message_invalid',
      })
      expect(
        host.declare({ version: 1, slots: [slot('main', 'thread', id)] }),
      ).toMatchObject({
        code: 'surface_message_invalid',
      })
      expect(
        host.declare({
          version: 1,
          slots: [{ ...slot('main', 'thread'), bounds: { ...bounds, ...id } }],
        }),
      ).toMatchObject({ code: 'surface_message_invalid' })
      mounted(host.declare({ version: 1, slots: [slot('main', 'thread')] }))
      expect(
        host.update({ epoch: 3, name: 'main', bounds, ...id }),
      ).toMatchObject({ code: 'surface_message_invalid' })
      expect(host.release({ epoch: 3, name: 'main', ...id })).toMatchObject({
        code: 'surface_message_invalid',
      })
      expect(host.resolve('raw-id-123')).toBeUndefined()
    },
  )

  test('the size bound is checked before the shape', () => {
    const refused = broker().declare({ version: 1, slots: padded })
    expect(refused).toMatchObject({
      ok: false,
      code: 'surface_message_invalid',
    })
    expect(refused.ok ? '' : refused.message).toContain('bytes')
    const fits = mounted(
      broker().declare({ version: 1, slots: padded.slice(0, 8) }),
    )
    expect(
      fits.slots.every((declared) => declared.reason === 'surface_not_granted'),
    ).toBe(true)
  })

  test('a cyclic message is refused without throwing', () => {
    const cyclic: Record<string, unknown> = { version: 1, slots: [] }
    cyclic.self = cyclic
    expect(broker().declare(cyclic)).toMatchObject({
      ok: false,
      code: 'surface_message_invalid',
    })
  })

  test('declaring again keeps the handle of a slot that kept its kind and releases what was left out', () => {
    const host = broker()
    mounted(
      host.declare({
        version: 1,
        slots: [slot('main', 'thread'), slot('ask', 'composer')],
      }),
    )
    const again = mounted(
      host.declare({
        version: 1,
        slots: [
          { ...slot('main', 'thread'), bounds: { ...bounds, x: 0.5 } },
          slot('ask', 'thread'),
        ],
      }),
    )
    expect(again.slots).toEqual([
      { name: 'main', handle: 'handle-1', status: 'mounted' },
      { name: 'ask', handle: 'handle-3', status: 'mounted' },
    ])
    expect(host.resolve('handle-1')?.bounds.x).toBe(0.5)
    expect(host.resolve('handle-2')).toBeUndefined()
    mounted(host.declare({ version: 1, slots: [] }))
    expect(host.mounted()).toEqual([])
  })
})

describe('surfaces.update and surfaces.release', () => {
  test('update moves a mounted slot; release removes it', () => {
    const host = broker()
    mounted(host.declare({ version: 1, slots: [slot('main', 'thread')] }))
    const moved = { ...bounds, x: 100, y: 40, unit: 'px' as const }
    expect(host.update({ epoch: 3, name: 'main', bounds: moved })).toEqual({
      ok: true,
      result: { status: 'updated' },
    })
    expect(host.resolve('handle-1')?.bounds).toEqual(moved)
    expect(host.release({ epoch: 3, name: 'main' })).toEqual({
      ok: true,
      result: { status: 'released' },
    })
    expect(host.resolve('handle-1')).toBeUndefined()
    expect(host.release({ epoch: 3, name: 'main' })).toEqual({
      ok: true,
      result: { status: 'not-mounted' },
    })
    expect(host.update({ epoch: 3, name: 'main', bounds })).toEqual({
      ok: true,
      result: { status: 'not-mounted' },
    })
  })

  test('a request carrying any epoch but the current one is stale', () => {
    const host = broker()
    mounted(host.declare({ version: 1, slots: [slot('main', 'thread')] }))
    expect(host.nextEpoch()).toBe(4)
    expect(host.update({ epoch: 3, name: 'main', bounds })).toMatchObject({
      ok: false,
      code: 'surface_epoch_stale',
    })
    expect(host.release({ epoch: 3, name: 'main' })).toMatchObject({
      ok: false,
      code: 'surface_epoch_stale',
    })
    expect(host.update({ epoch: 9, name: 'main', bounds })).toMatchObject({
      ok: false,
      code: 'surface_epoch_stale',
    })
  })

  test('malformed update and release params are invalid messages', () => {
    const host = broker()
    expect(
      host.update({ epoch: 3, name: 'main', bounds: { ...bounds, width: -2 } }),
    ).toMatchObject({
      code: 'surface_message_invalid',
    })
    expect(
      host.update({
        epoch: 3,
        name: 'main',
        bounds,
        anchor: { mode: 'pinned' },
      }),
    ).toMatchObject({
      code: 'surface_message_invalid',
    })
    expect(host.release({ epoch: '3', name: 'main' })).toMatchObject({
      code: 'surface_message_invalid',
    })
    expect(host.release(null)).toMatchObject({
      code: 'surface_message_invalid',
    })
  })
})

describe('handles', () => {
  test('a new epoch invalidates every handle', () => {
    const host = broker()
    mounted(
      host.declare({
        version: 1,
        slots: [slot('main', 'thread'), slot('ask', 'composer')],
      }),
    )
    host.nextEpoch()
    expect(host.resolve('handle-1')).toBeUndefined()
    expect(host.resolve('handle-2')).toBeUndefined()
    expect(host.mounted()).toEqual([])
    const fresh = mounted(
      host.declare({ version: 1, slots: [slot('main', 'thread')] }),
    )
    expect(fresh).toEqual({
      epoch: 4,
      slots: [{ name: 'main', handle: 'handle-3', status: 'mounted' }],
    })
  })

  test('a handle is never issued twice, even by a mint that repeats itself', () => {
    const minted = ['same', 'same', 'other']
    const host = createSurfaceBroker({
      grants: { surfaces: ['thread'] },
      epoch: 0,
      mint: () => minted.shift() ?? 'same',
    })
    mounted(host.declare({ version: 1, slots: [slot('a', 'thread')] }))
    host.nextEpoch()
    expect(
      mounted(host.declare({ version: 1, slots: [slot('a', 'thread')] }))
        .slots[0]?.handle,
    ).toBe('other')
    host.nextEpoch()
    expect(() =>
      host.declare({ version: 1, slots: [slot('a', 'thread')] }),
    ).toThrow()
  })

  test('default handles are 128 random bits, unique, and derived from nothing the frame sent', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 2000; i++) {
      const handle = mintSurfaceHandle()
      expect(handle).toMatch(/^surf_[0-9a-f]{32}$/)
      seen.add(handle)
    }
    expect(seen.size).toBe(2000)

    const host = createSurfaceBroker({
      grants: { surfaces: ['thread'] },
      epoch: 12,
    })
    const [declared] = mounted(
      host.declare({ version: 1, slots: [slot('thread', 'thread')] }),
    ).slots
    expect(declared?.handle).toMatch(/^surf_[0-9a-f]{32}$/)
    expect(declared?.handle).not.toContain('thread')
    expect(host.resolve(declared?.handle ?? '')).toMatchObject({
      name: 'thread',
      epoch: 12,
    })
  })

  test('the host configuration is checked when the broker is made', () => {
    expect(() =>
      createSurfaceBroker({
        grants: { surfaces: ['presence' as SurfaceKind] },
        epoch: 0,
      }),
    ).toThrow()
    expect(() =>
      createSurfaceBroker({ grants: { surfaces: [] }, epoch: -1 }),
    ).toThrow()
  })
})
