// Property tests: seeded random interleavings (shuffle, duplicate, drop then
// snapshot, epoch bump, small hold buffers) always converge on the in-order
// projection, and at every step the projection equals the in-order projection
// at the projector's own cursor.
import { describe, expect, test } from 'bun:test'
import { parseImmersiveEvent } from './events'
import type { ImmersiveEvent } from './events'
import { createRng } from './testing/prng'
import type { Rng } from './testing/prng'
import {
  EMPTY_VISITOR_WORK,
  createVisitorWorkProjector,
  reduceVisitorWork,
} from './work-projection'
import type { VisitorWorkProjection } from './work-projection'

const SEEDS = 300

type Wire = Record<string, unknown>

interface Stream {
  workspace: string
  /** Every envelope in server order: epoch-major, seq-minor. */
  events: Array<Wire>
  /** Events per epoch, by epoch. */
  lengths: Map<number, number>
  epochs: Array<number>
  /** The server's state at `${epoch}:${cursor}`. */
  states: Map<string, VisitorWorkProjection>
}

function randomEvent(
  rng: Rng,
  workspace: string,
  epoch: number,
  seq: number,
): Wire {
  const ref = (prefix: string, count: number) =>
    `${workspace}-${prefix}${rng.int(1, count)}`
  const origin = rng.pick(['user', 'agent', 'replay'])
  const base = { v: 1, workspace, epoch, seq, origin, data: {} }
  switch (rng.int(0, 6)) {
    case 0:
      return { ...base, kind: 'branch.created', refs: { branch: ref('b', 5) } }
    case 1:
      return {
        ...base,
        kind: 'message.admitted',
        refs: { message: ref('m', 8) },
      }
    case 2:
      return {
        ...base,
        kind: 'message.settled',
        refs: { message: ref('m', 8) },
      }
    case 3:
      return {
        ...base,
        kind: 'run.status',
        refs: { run: ref('r', 4) },
        data: {
          status: rng.pick([
            'pending',
            'running',
            'completed',
            'failed',
            'cancelled',
            'bogus',
          ]),
        },
      }
    case 4:
      return {
        ...base,
        kind: 'artifact.changed',
        refs: rng.chance(0.7)
          ? { artifact: ref('a', 2), revision: ref('rev', 9) }
          : { artifact: ref('a', 2) },
      }
    case 5:
      return {
        ...base,
        kind: 'object.selected',
        refs: rng.chance(0.8) ? { object: ref('o', 3) } : {},
      }
    default:
      return { ...base, kind: 'branch.created', refs: { thread: ref('t', 2) } }
  }
}

function parse(wire: Wire): ImmersiveEvent {
  const parsed = parseImmersiveEvent(wire)
  if (!parsed.ok) throw new Error(parsed.issues.join('\n'))
  return parsed.event
}

function randomStream(rng: Rng, workspace: string): Stream {
  const events: Array<Wire> = []
  const lengths = new Map<number, number>()
  const epochs: Array<number> = []
  const states = new Map<string, VisitorWorkProjection>()
  let state = EMPTY_VISITOR_WORK
  let epoch = 0
  const epochCount = rng.int(1, 3)
  for (let e = 0; e < epochCount; e++) {
    if (e > 0) epoch += rng.int(1, 2)
    epochs.push(epoch)
    const length = rng.int(1, 30)
    lengths.set(epoch, length)
    states.set(`${epoch}:0`, state)
    for (let seq = 1; seq <= length; seq++) {
      const wire = randomEvent(rng, workspace, epoch, seq)
      events.push(wire)
      state = reduceVisitorWork(state, parse(wire))
      states.set(`${epoch}:${seq}`, state)
    }
  }
  return { workspace, events, lengths, epochs, states }
}

/** The order the network delivers in: some dropped, some duplicated, then shuffled a little or a lot. */
function deliveries(rng: Rng, events: ReadonlyArray<Wire>): Array<Wire> {
  const drop = rng.pick([0, 0.05, 0.2])
  const duplicate = rng.pick([0, 0.1, 0.4])
  const out: Array<Wire> = []
  for (const event of events) {
    if (rng.chance(drop)) continue
    out.push(event)
    if (rng.chance(duplicate)) out.push(event)
  }
  switch (rng.pick(['in-order', 'jitter', 'shuffle'])) {
    case 'in-order':
      return out
    case 'jitter': {
      for (let i = 0; i < out.length - 1; i++) {
        if (rng.chance(0.3)) {
          const j = Math.min(out.length - 1, i + rng.int(1, 4))
          const swap = out[i] as Wire
          out[i] = out[j] as Wire
          out[j] = swap
        }
      }
      return out
    }
    default:
      return rng.shuffle(out)
  }
}

type Projector = ReturnType<typeof createVisitorWorkProjector>

/** A server snapshot at or ahead of the projector's position, as a real host's read-back is. */
function snapshotAhead(
  rng: Rng,
  stream: Stream,
  projector: Projector,
  epoch?: number,
) {
  const view = projector.read()
  const candidates = stream.epochs.filter((e) => e >= view.epoch)
  const target = epoch ?? rng.pick(candidates)
  const length = stream.lengths.get(target) ?? 0
  const cursor = rng.int(target === view.epoch ? view.cursor : 0, length)
  const state = stream.states.get(`${target}:${cursor}`)
  if (!state) throw new Error(`no server state at ${target}:${cursor}`)
  return { epoch: target, cursor, state, length }
}

/** The projection must always equal the server's in-order projection at the projector's own position. */
function expectConsistent(stream: Stream, projector: Projector) {
  const view = projector.read()
  const expected = stream.states.get(`${view.epoch}:${view.cursor}`)
  expect(expected).toBeDefined()
  expect(view.state).toEqual(expected as VisitorWorkProjection)
}

/**
 * A reconnect, as a host does it while the projector still needs one: a
 * snapshot into the last epoch, then what follows it redelivered, shuffled
 * and duplicated. A small hold buffer can drop some of that again, so it repeats.
 */
function reconnect(rng: Rng, stream: Stream, projector: Projector) {
  const last = stream.epochs[stream.epochs.length - 1] as number
  const done = () => {
    const view = projector.read()
    return (
      view.epoch === last &&
      view.cursor === stream.lengths.get(last) &&
      !view.needsSnapshot
    )
  }
  for (let attempt = 0; attempt < 100 && !done(); attempt++) {
    const snapshot = snapshotAhead(rng, stream, projector, last)
    projector.applySnapshot(snapshot)
    expectConsistent(stream, projector)
    const rest = stream.events.filter(
      (wire) => wire.epoch === last && (wire.seq as number) > snapshot.cursor,
    )
    for (const wire of rng.shuffle([
      ...rest,
      ...rest.filter(() => rng.chance(0.3)),
    ])) {
      projector.apply(structuredClone(wire))
      expectConsistent(stream, projector)
    }
  }
}

function expectConverged(stream: Stream, projector: Projector) {
  const last = stream.epochs[stream.epochs.length - 1] as number
  const length = stream.lengths.get(last) as number
  expect(projector.read()).toMatchObject({
    epoch: last,
    cursor: length,
    needsSnapshot: false,
    held: 0,
  })
  expect(projector.read().state).toEqual(
    stream.states.get(`${last}:${length}`) as VisitorWorkProjection,
  )
}

describe('event projection properties', () => {
  test(`${SEEDS} random interleavings converge on the in-order projection`, () => {
    const exercised = {
      duplicate: 0,
      stale: 0,
      overflow: 0,
      held: 0,
      midSnapshots: 0,
      epochBumps: 0,
    }
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rng = createRng(seed)
      const stream = randomStream(rng, 'ws-a')
      const projector = createVisitorWorkProjector({
        workspace: 'ws-a',
        maxHeld: rng.pick([2, 8, 256]),
      })
      if (stream.epochs.length > 1) exercised.epochBumps += 1
      try {
        for (const wire of deliveries(rng, stream.events)) {
          projector.apply(structuredClone(wire))
          expectConsistent(stream, projector)
          if (projector.read().held > 0) exercised.held += 1
          if (projector.read().needsSnapshot && rng.chance(0.25)) {
            const snapshot = projector.applySnapshot(
              snapshotAhead(rng, stream, projector),
            )
            if (snapshot.status === 'applied') exercised.midSnapshots += 1
            expectConsistent(stream, projector)
          }
        }
        reconnect(rng, stream, projector)
        expectConverged(stream, projector)
      } catch (error) {
        throw new Error(
          `seed ${seed}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      const { counts } = projector.read()
      exercised.duplicate += counts.duplicate
      exercised.stale += counts.stale
      exercised.overflow += counts.overflow
    }
    // The interleavings really did shuffle, duplicate, overflow, bump epochs and snapshot mid-stream.
    for (const [path, count] of Object.entries(exercised)) {
      expect({ path, exercised: count > 0 }).toEqual({ path, exercised: true })
    }
  })

  test(`${SEEDS} interleavings of two workspaces never cross-contaminate`, () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rng = createRng(seed * 7919)
      const a = randomStream(rng, 'ws-a')
      const b = randomStream(rng, 'ws-b')
      const projectA = createVisitorWorkProjector({ workspace: 'ws-a' })
      const projectB = createVisitorWorkProjector({ workspace: 'ws-b' })
      const fromA = deliveries(rng, a.events)
      const fromB = deliveries(rng, b.events)
      const mixed = rng.shuffle([...fromA, ...fromB])
      try {
        for (const wire of mixed) {
          projectA.apply(structuredClone(wire))
          projectB.apply(structuredClone(wire))
          expectConsistent(a, projectA)
          expectConsistent(b, projectB)
        }
        expect(projectA.read().counts.rejected).toBe(fromB.length)
        expect(projectB.read().counts.rejected).toBe(fromA.length)
        reconnect(rng, a, projectA)
        reconnect(rng, b, projectB)
        expectConverged(a, projectA)
        expectConverged(b, projectB)
        expect(JSON.stringify(projectA.read().state)).not.toContain('ws-b')
        expect(JSON.stringify(projectB.read().state)).not.toContain('ws-a')
      } catch (error) {
        throw new Error(
          `seed ${seed}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
  })

  test(`${SEEDS} replayed histories ask for no intents however they are delivered`, () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const rng = createRng(seed * 104729)
      const stream = randomStream(rng, 'ws-a')
      const asked: Array<string> = []
      const projector = createVisitorWorkProjector<string>({
        workspace: 'ws-a',
        intents: (event) => [`${event.epoch}:${event.seq}`],
      })
      const collect = (intents: ReadonlyArray<string>) => asked.push(...intents)
      for (const wire of deliveries(rng, stream.events)) {
        const result = projector.apply(structuredClone(wire))
        if (result.status === 'applied') collect(result.intents)
        if (projector.read().needsSnapshot && rng.chance(0.25)) {
          const snapshot = projector.applySnapshot(
            snapshotAhead(rng, stream, projector),
          )
          if (snapshot.status === 'applied') collect(snapshot.intents)
        }
      }
      const replayed = new Set(
        stream.events
          .filter((wire) => wire.origin === 'replay')
          .map((wire) => `${wire.epoch}:${wire.seq}`),
      )
      expect(asked.filter((intent) => replayed.has(intent))).toEqual([])
      // No live event asks twice, whatever was duplicated.
      expect(new Set(asked).size).toBe(asked.length)
    }
  })
})
