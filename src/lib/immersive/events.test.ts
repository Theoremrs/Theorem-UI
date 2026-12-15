import { describe, expect, test } from 'bun:test'
import {
  MAX_EVENT_DATA_BYTES,
  MAX_EVENT_REFS_BYTES,
  createEventProjector,
  intentsFor,
  parseImmersiveEvent,
} from './events'
import type { ImmersiveEvent } from './events'

const envelope = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  v: 1,
  workspace: 'ws-a',
  epoch: 0,
  seq: 1,
  kind: 'message.admitted',
  origin: 'user',
  refs: { message: 'm-1' },
  data: {},
  ...overrides,
})

/** A projector whose state is the list of `seq`s it applied, in order. */
const seqProjector = (options: { maxHeld?: number; epoch?: number } = {}) =>
  createEventProjector<ReadonlyArray<string>, string>({
    workspace: 'ws-a',
    initial: [],
    reduce: (state, event) => [...state, `${event.epoch}:${event.seq}`],
    intents: (event) => [`follow-${event.seq}`],
    ...options,
  })

describe('envelope parsing', () => {
  test('a valid envelope parses to a fresh frozen object', () => {
    const raw = envelope({ operationId: 'op-1', causationId: 'cause-1' })
    const parsed = parseImmersiveEvent(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.event).toEqual(raw as unknown as ImmersiveEvent)
    expect(parsed.event).not.toBe(raw as unknown as ImmersiveEvent)
    expect(Object.isFrozen(parsed.event)).toBe(true)
    expect(Object.isFrozen(parsed.event.refs)).toBe(true)
  })

  test('another version is refused as unsupported, not as malformed', () => {
    const parsed = parseImmersiveEvent(envelope({ v: 2 }))
    expect(parsed).toMatchObject({ ok: false, reason: 'unsupported_version' })
  })

  test.each([
    ['an unlisted key', envelope({ threadId: 't-1' })],
    ['an unknown kind', envelope({ kind: 'message.deleted' })],
    ['an unknown origin', envelope({ origin: 'system' })],
    ['a zero seq', envelope({ seq: 0 })],
    ['a fractional epoch', envelope({ epoch: 1.5 })],
    [
      'a ref that is not an opaque handle',
      envelope({ refs: { message: 'has space' } }),
    ],
    ['a ref that is not text', envelope({ refs: { message: 7 } })],
    ['a non-JSON data value', envelope({ data: { when: new Date(0) } })],
    ['no workspace', envelope({ workspace: undefined })],
    ['an array', [envelope()]],
    ['null', null],
  ])('%s is an invalid envelope', (_label, raw) => {
    expect(parseImmersiveEvent(raw)).toMatchObject({
      ok: false,
      reason: 'invalid_envelope',
    })
  })

  test('refs and data are each bounded at 8 KiB of JSON', () => {
    const refs: Record<string, string> = {}
    for (let i = 0; i < 40; i++) refs[`r${i}`] = 'x'.repeat(250)
    expect(JSON.stringify(refs).length).toBeGreaterThan(MAX_EVENT_REFS_BYTES)
    expect(parseImmersiveEvent(envelope({ refs }))).toMatchObject({
      ok: false,
      reason: 'invalid_envelope',
    })

    const data = { text: 'y'.repeat(MAX_EVENT_DATA_BYTES) }
    expect(parseImmersiveEvent(envelope({ data }))).toMatchObject({
      ok: false,
      reason: 'invalid_envelope',
    })
    const fits = { text: 'y'.repeat(MAX_EVENT_DATA_BYTES - 20) }
    expect(parseImmersiveEvent(envelope({ data: fits })).ok).toBe(true)
  })

  test('a cyclic or BigInt value is refused without throwing', () => {
    const cyclic: Record<string, unknown> = envelope()
    cyclic.data = { self: cyclic }
    expect(parseImmersiveEvent(cyclic)).toMatchObject({
      ok: false,
      reason: 'invalid_envelope',
    })
    expect(parseImmersiveEvent(envelope({ seq: 1n }))).toMatchObject({
      ok: false,
      reason: 'invalid_envelope',
    })
  })
})

describe('projection order', () => {
  test('applies in seq order and advances the cursor', () => {
    const projector = seqProjector()
    expect(projector.apply(envelope({ seq: 1 }))).toMatchObject({
      status: 'applied',
      applied: 1,
    })
    expect(projector.apply(envelope({ seq: 2 }))).toMatchObject({
      status: 'applied',
      applied: 1,
    })
    expect(projector.read()).toMatchObject({
      state: ['0:1', '0:2'],
      epoch: 0,
      cursor: 2,
      needsSnapshot: false,
      held: 0,
    })
  })

  test('a duplicate seq is ignored, whether applied or held', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 1 }))
    expect(projector.apply(envelope({ seq: 1 }))).toEqual({
      status: 'ignored',
      reason: 'duplicate',
    })
    projector.apply(envelope({ seq: 3 }))
    expect(projector.apply(envelope({ seq: 3 }))).toEqual({
      status: 'ignored',
      reason: 'duplicate',
    })
    expect(projector.read().state).toEqual(['0:1'])
    expect(projector.read().counts.duplicate).toBe(2)
  })

  test('a gap holds later events and asks for a snapshot until it fills', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 1 }))
    expect(projector.apply(envelope({ seq: 3 }))).toEqual({
      status: 'held',
      reason: 'gap',
    })
    expect(projector.apply(envelope({ seq: 4 }))).toEqual({
      status: 'held',
      reason: 'gap',
    })
    expect(projector.read()).toMatchObject({
      cursor: 1,
      needsSnapshot: true,
      held: 2,
    })

    const filled = projector.apply(envelope({ seq: 2 }))
    expect(filled).toMatchObject({ status: 'applied', applied: 3 })
    expect(projector.read()).toMatchObject({
      state: ['0:1', '0:2', '0:3', '0:4'],
      cursor: 4,
      needsSnapshot: false,
      held: 0,
    })
  })

  test('a full hold buffer drops the event and asks for a snapshot until the loss is covered', () => {
    const overflowed = () => {
      const projector = seqProjector({ maxHeld: 2 })
      projector.apply(envelope({ seq: 3 }))
      projector.apply(envelope({ seq: 4 }))
      expect(projector.apply(envelope({ seq: 5 }))).toEqual({
        status: 'dropped',
        reason: 'buffer_full',
      })
      projector.apply(envelope({ seq: 1 }))
      projector.apply(envelope({ seq: 2 }))
      // The gap filled, but seq 5 was dropped: nothing held says what it was.
      expect(projector.read()).toMatchObject({
        cursor: 4,
        held: 0,
        needsSnapshot: true,
      })
      expect(projector.read().counts.overflow).toBe(1)
      return projector
    }

    const bySnapshot = overflowed()
    bySnapshot.applySnapshot({
      epoch: 0,
      cursor: 5,
      state: ['0:1', '0:2', '0:3', '0:4', '0:5'],
    })
    expect(bySnapshot.read()).toMatchObject({ cursor: 5, needsSnapshot: false })

    const byRedelivery = overflowed()
    byRedelivery.apply(envelope({ seq: 5 }))
    expect(byRedelivery.read()).toMatchObject({
      cursor: 5,
      needsSnapshot: false,
    })

    const snapshotShort = overflowed()
    snapshotShort.applySnapshot({
      epoch: 0,
      cursor: 4,
      state: ['0:1', '0:2', '0:3', '0:4'],
    })
    expect(snapshotShort.read()).toMatchObject({
      cursor: 4,
      needsSnapshot: true,
    })
  })

  test('a snapshot resets position and state, then drains held events past its cursor', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 1 }))
    for (const seq of [3, 4, 6, 7]) projector.apply(envelope({ seq }))
    const result = projector.applySnapshot({
      epoch: 0,
      cursor: 5,
      state: ['snap'],
    })
    // 3 and 4 are inside the snapshot and are forgotten; 6 and 7 follow it.
    expect(result).toMatchObject({ status: 'applied', applied: 2 })
    expect(projector.read()).toMatchObject({
      state: ['snap', '0:6', '0:7'],
      cursor: 7,
      needsSnapshot: false,
      held: 0,
    })
  })

  test('a snapshot behind the projection is refused and changes nothing', () => {
    const projector = seqProjector()
    for (const seq of [1, 2, 3]) projector.apply(envelope({ seq }))
    expect(
      projector.applySnapshot({ epoch: 0, cursor: 2, state: ['old'] }),
    ).toMatchObject({
      status: 'rejected',
      reason: 'stale_snapshot',
    })
    expect(projector.read()).toMatchObject({
      state: ['0:1', '0:2', '0:3'],
      cursor: 3,
    })
  })

  test('a malformed snapshot is refused without throwing', () => {
    const projector = seqProjector()
    expect(
      projector.applySnapshot({ epoch: -1, cursor: 0, state: [] }),
    ).toMatchObject({
      status: 'rejected',
      reason: 'invalid_snapshot',
    })
    const unclonable = [() => 1] as unknown as ReadonlyArray<string>
    expect(
      projector.applySnapshot({ epoch: 0, cursor: 0, state: unclonable }),
    ).toMatchObject({
      status: 'rejected',
      reason: 'invalid_snapshot',
    })
  })
})

describe('epochs', () => {
  test('a newer epoch without a snapshot is held and asks for one', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 1 }))
    expect(projector.apply(envelope({ epoch: 1, seq: 1 }))).toEqual({
      status: 'held',
      reason: 'future_epoch',
    })
    expect(projector.read()).toMatchObject({
      epoch: 0,
      cursor: 1,
      needsSnapshot: true,
    })

    projector.applySnapshot({ epoch: 1, cursor: 0, state: ['reset'] })
    expect(projector.read()).toMatchObject({
      state: ['reset', '1:1'],
      epoch: 1,
      cursor: 1,
      needsSnapshot: false,
    })
  })

  test('an envelope from an older epoch is dropped and counted', () => {
    const projector = seqProjector({ epoch: 2 })
    expect(projector.apply(envelope({ epoch: 1, seq: 1 }))).toEqual({
      status: 'dropped',
      reason: 'stale_epoch',
    })
    expect(projector.read()).toMatchObject({ state: [], epoch: 2, cursor: 0 })
    expect(projector.read().counts.stale).toBe(1)
  })

  test('a snapshot into a new epoch forgets what older epochs held', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 5 }))
    projector.applySnapshot({ epoch: 1, cursor: 0, state: [] })
    expect(projector.read()).toMatchObject({ held: 0, needsSnapshot: false })
  })
})

describe('workspace scope', () => {
  test("another workspace's envelope is refused", () => {
    const projector = seqProjector()
    expect(projector.apply(envelope({ workspace: 'ws-b' }))).toEqual({
      status: 'rejected',
      reason: 'workspace_mismatch',
    })
    expect(projector.read().state).toEqual([])
  })

  test('an invalid envelope is a typed refusal, never a throw', () => {
    const projector = seqProjector()
    expect(projector.apply({ v: 1, kind: 'nope' })).toMatchObject({
      status: 'rejected',
      reason: 'invalid_envelope',
    })
    expect(projector.apply(undefined)).toMatchObject({ status: 'rejected' })
    expect(projector.read().counts.rejected).toBe(2)
  })
})

describe('intents', () => {
  test('a replayed event updates the projection and asks for nothing', () => {
    const projector = seqProjector()
    const replay = envelope({ origin: 'replay' })
    expect(projector.intentsFor(replay)).toEqual([])
    expect(projector.apply(replay)).toEqual({
      status: 'applied',
      applied: 1,
      intents: [],
    })
    expect(projector.read().state).toEqual(['0:1'])
  })

  test('a live event asks for what the binding returns, once, when it is applied', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 2, origin: 'agent' }))
    const result = projector.apply(envelope({ seq: 1, origin: 'user' }))
    expect(result).toEqual({
      status: 'applied',
      applied: 2,
      intents: ['follow-1', 'follow-2'],
    })
    expect(projector.apply(envelope({ seq: 1, origin: 'user' }))).toMatchObject(
      { status: 'ignored' },
    )
  })

  test('replayed events drained after a snapshot ask for nothing', () => {
    const projector = seqProjector()
    projector.apply(envelope({ seq: 2, origin: 'replay' }))
    projector.apply(envelope({ seq: 3, origin: 'user' }))
    expect(projector.applySnapshot({ epoch: 0, cursor: 1, state: [] })).toEqual(
      {
        status: 'applied',
        applied: 2,
        intents: ['follow-3'],
      },
    )
  })

  test('a binding that throws asks for nothing', () => {
    const event = parseImmersiveEvent(envelope())
    if (!event.ok) throw new Error('fixture')
    expect(
      intentsFor(event.event, () => {
        throw new Error('author bug')
      }),
    ).toEqual([])
    expect(intentsFor(event.event, undefined)).toEqual([])
    expect(seqProjector().intentsFor({ junk: true })).toEqual([])
  })
})

describe('reducer boundary', () => {
  test('a reducer receives only the state and a frozen event', () => {
    const seen: Array<number> = []
    const projector = createEventProjector<number>({
      workspace: 'ws-a',
      initial: 0,
      reduce: (...args: Array<unknown>) => {
        seen.push(args.length)
        expect(Object.isFrozen(args[1])).toBe(true)
        return (args[0] as number) + 1
      },
    })
    projector.apply(envelope())
    expect(seen).toEqual([2])
  })

  test('the projected state is frozen; a reducer cannot change it in place', () => {
    const projector = createEventProjector<{ count: number }>({
      workspace: 'ws-a',
      initial: { count: 0 },
      reduce: (state) => {
        state.count += 1
        return state
      },
    })
    expect(projector.apply(envelope())).toEqual({
      status: 'rejected',
      reason: 'reducer_failed',
    })
    expect(projector.read()).toMatchObject({
      state: { count: 0 },
      cursor: 0,
      needsSnapshot: true,
    })
    expect(projector.read().counts.failed).toBe(1)
  })
})
