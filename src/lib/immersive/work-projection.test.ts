import { describe, expect, test } from 'bun:test'
import { deepFreeze } from './bounds'
import { parseImmersiveEvent } from './events'
import type { ImmersiveEvent } from './events'
import {
  EMPTY_VISITOR_WORK,
  createVisitorWorkProjector,
  reduceVisitorWork,
  workMetrics,
} from './work-projection'
import type { VisitorWorkProjection } from './work-projection'

let nextSeq = 1
const event = (
  kind: string,
  refs: Record<string, string>,
  data: Record<string, unknown> = {},
  at: { epoch?: number; seq?: number; origin?: string } = {},
): ImmersiveEvent => {
  const parsed = parseImmersiveEvent({
    v: 1,
    workspace: 'ws-a',
    epoch: at.epoch ?? 0,
    seq: at.seq ?? nextSeq++,
    kind,
    origin: at.origin ?? 'agent',
    refs,
    data,
  })
  if (!parsed.ok) throw new Error(parsed.issues.join('\n'))
  return parsed.event
}

const fold = (
  events: ReadonlyArray<ImmersiveEvent>,
  from = EMPTY_VISITOR_WORK,
) => events.reduce(reduceVisitorWork, from)

describe('visitor work projection', () => {
  test('branches are listed once, in creation order', () => {
    const work = fold([
      event('branch.created', { branch: 'b-2' }),
      event('branch.created', { branch: 'b-1' }),
      event('branch.created', { branch: 'b-2' }),
    ])
    expect(work.branches).toEqual(['b-2', 'b-1'])
  })

  test('a message is admitted and settled, and never reverts', () => {
    const work = fold([
      event('message.admitted', { message: 'm-1' }),
      event('message.settled', { message: 'm-1' }),
      event('message.admitted', { message: 'm-1' }),
      event('message.settled', { message: 'm-2' }),
    ])
    expect(work.messages).toEqual({
      'm-1': { admitted: true, settled: true },
      'm-2': { admitted: false, settled: true },
    })
    expect(workMetrics(work)).toMatchObject({ admitted: 1, settled: 2 })
  })

  test('the latest status of a run wins by epoch and seq, whatever order it is folded in', () => {
    const running = event(
      'run.status',
      { run: 'r-1' },
      { status: 'running' },
      { seq: 4 },
    )
    const completed = event(
      'run.status',
      { run: 'r-1' },
      { status: 'completed' },
      { seq: 9 },
    )
    const nextEpoch = event(
      'run.status',
      { run: 'r-1' },
      { status: 'cancelled' },
      { epoch: 1, seq: 1 },
    )
    expect(fold([running, completed]).runs['r-1']?.status).toBe('completed')
    expect(fold([completed, running]).runs['r-1']?.status).toBe('completed')
    expect(fold([nextEpoch, completed]).runs['r-1']?.status).toBe('cancelled')
  })

  test('artifact changes are counted with the last named revision', () => {
    const work = fold([
      event('artifact.changed', { artifact: 'a-1', revision: 'rev-1' }),
      event('artifact.changed', { artifact: 'a-1' }),
      event('artifact.changed', { artifact: 'a-1', revision: 'rev-3' }),
    ])
    expect(work.artifact).toEqual({ changes: 3, lastRevision: 'rev-3' })
  })

  test('selection follows the latest object, and no object clears it', () => {
    const selected = fold([event('object.selected', { object: 'o-1' })])
    expect(selected.selectedObject).toBe('o-1')
    expect(
      fold([event('object.selected', {})], selected).selectedObject,
    ).toBeNull()
  })

  test('an event whose kind-specific fields are unreadable changes only the unreadable count', () => {
    const work = fold([
      event('run.status', { run: 'r-1' }, { status: 'exploded' }),
      event('branch.created', { thread: 't-1' }),
      event('artifact.changed', {}),
    ])
    expect(work).toEqual({ ...EMPTY_VISITOR_WORK, unreadable: 3 })
  })

  test('the reducer never mutates its input', () => {
    const before = deepFreeze(
      fold([
        event('branch.created', { branch: 'b-1' }),
        event('message.admitted', { message: 'm-1' }),
      ]),
    )
    const copy = structuredClone(before)
    const after = fold(
      [
        event('branch.created', { branch: 'b-2' }),
        event('message.settled', { message: 'm-1' }),
        event('run.status', { run: 'r-1' }, { status: 'pending' }),
        event('object.selected', { object: 'o-1' }),
        event('artifact.changed', { artifact: 'a-1', revision: 'rev-1' }),
      ],
      before,
    )
    expect(before).toEqual(copy)
    expect(after).not.toBe(before)
  })

  test('ref names that collide with Object.prototype are ordinary refs', () => {
    const work: VisitorWorkProjection = fold([
      event('message.settled', { message: 'constructor' }),
      event('run.status', { run: 'toString' }, { status: 'running' }),
    ])
    expect(work.messages['constructor' as string]).toEqual({
      admitted: false,
      settled: true,
    })
    expect(workMetrics(work)).toMatchObject({ settled: 1, runs: 1 })
  })

  test('a visitor work projector folds envelopes from the wire', () => {
    const projector = createVisitorWorkProjector({ workspace: 'ws-a' })
    projector.apply({
      v: 1,
      workspace: 'ws-a',
      epoch: 0,
      seq: 1,
      kind: 'branch.created',
      origin: 'user',
      refs: { branch: 'b-1' },
      data: {},
    })
    expect(projector.read().state.branches).toEqual(['b-1'])
  })
})
