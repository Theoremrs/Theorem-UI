// Who has the wheel (AC-19, TR-19): a person's input pauses an agent's next step
// on the same object, an interruption outlives the gesture that made it, a lease
// never outlives the person, a step that read an older revision is refused rather
// than applied, and asking about something is not permission to change it. Each
// test below fails in the way that matters: the agent keeps stepping, a committed
// effect is rolled back, the lease is stuck, a stale step lands, a question edits.
import { describe, expect, test } from 'bun:test'
import { Construction } from './construction'
import { beginGesture } from './gesture'
import { SharedControl } from './interaction'
import type { AgentStep } from './interaction'
import { MASS_BOUNDS, MASS_DEFINITION, MASS_MOVE, massMove } from './mass'
import type { Point } from './mass'
import { reasonOf } from './refusal'
import type { Reason } from './refusal'
import type { ObjectRef } from './types'

const source = {
  kind: 'document' as const,
  documentId: 'interaction',
  position: '1',
  contentDigest: 'sha256:interaction',
}

const definition = { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version }
const A: ObjectRef = { id: 'mass/a', definition }
const B: ObjectRef = { id: 'mass/b', definition }

/** Two masses: one the person and the agent argue over, one they do not. */
const scene = () => {
  const construction = new Construction({
    definitions: [MASS_DEFINITION],
    source,
  })
  construction.define(massMove)
  construction.instantiate({ id: A.id, definition, args: { x: 1, y: 1 } })
  construction.instantiate({ id: B.id, definition, args: { x: 2, y: 2 } })
  return construction
}

const at = (construction: Construction, object: ObjectRef) =>
  construction.object(object.id)?.revision

/** One step an agent asks for, at the revision it read. */
const step = (
  construction: Construction,
  object: ObjectRef,
  place: Point,
): AgentStep => ({
  operation: MASS_MOVE,
  request: {
    target: object,
    args: place,
    expectedRevision: at(construction, object),
  },
})

const place = (construction: Construction, object: ObjectRef) =>
  (construction.state(object.id) as { position: Point }).position

/** The refusal a call made, so a test asserts the code a caller branches on. */
const refused = (call: () => unknown): Reason => {
  try {
    call()
  } catch (error) {
    return reasonOf(error)
  }
  throw new Error('the call was expected to be refused')
}

describe('a person taking the wheel pauses the agent, and undoes nothing', () => {
  test('the next conflicting step does not run; what already landed stays', async () => {
    const construction = scene()
    const clock = 0n
    const control = new SharedControl({
      construction,
      now: () => String(clock),
    })

    // The agent's first step lands.
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('applied')
    const revision = construction.revision
    expect(place(construction, A)).toEqual({ x: 3, y: 3 })

    // The person puts a hand on the same mass: pointer down holds it.
    const lease = control.take(A)
    const paused = await control.act(step(construction, A, { x: 4, y: 4 }))
    expect(paused).toMatchObject({ outcome: 'paused', because: 'human' })
    expect(construction.revision).toBe(revision)
    expect(place(construction, A)).toEqual({ x: 3, y: 3 })

    // A step on another object is not the same conflict, and is not paused.
    expect(
      (await control.act(step(construction, B, { x: 5, y: 5 }))).outcome,
    ).toBe('applied')

    // The person's own edit commits through the one validated path.
    await construction.dispatch(MASS_MOVE, {
      target: A,
      args: { x: 6, y: 6 },
      entry: 'pointer',
    })
    expect(place(construction, A)).toEqual({ x: 6, y: 6 })

    // Ending the gesture rolls back nothing: not the agent's step, not theirs.
    expect(control.end(lease, 'committed')).toBe(true)
    expect(place(construction, A)).toEqual({ x: 6, y: 6 })
    expect(place(construction, B)).toEqual({ x: 5, y: 5 })
    // The interruption outlives the gesture: the agent still waits.
    expect(
      (await control.act(step(construction, A, { x: 7, y: 7 }))).outcome,
    ).toBe('paused')
  })

  test('a sequence of conflicting steps runs none of them while paused', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const lease = control.take(A)
    const sequence: Array<Point> = [
      { x: 3, y: 3 },
      { x: 4, y: 4 },
      { x: 5, y: 5 },
    ]
    const outcomes: Array<string> = []
    for (const move of sequence)
      outcomes.push((await control.act(step(construction, A, move))).outcome)
    expect(outcomes).toEqual(['paused', 'paused', 'paused'])
    expect(construction.revision).toBe('0')
    expect(place(construction, A)).toEqual({ x: 1, y: 1 })
    control.end(lease, 'escape')
  })
})

describe('the agent goes on only when it is told to', () => {
  test('committing the gesture leaves the sequence paused until it is resumed', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const lease = control.take(A)
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('paused')
    control.end(lease, 'committed')
    expect(control.holding(A)).toBeUndefined()
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('paused')

    expect(control.interrupted(A)).toEqual({ by: 'human', at: '0' })
    expect(control.resume(A)).toBe(true)
    expect(control.interrupted(A)).toBeUndefined()
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('applied')
    expect(place(construction, A)).toEqual({ x: 3, y: 3 })
    // Nothing is left to resume a second time.
    expect(control.resume(A)).toBe(false)
  })

  test('cancelling the gesture leaves the sequence paused the same way', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const lease = control.take(A)
    control.end(lease, 'pointer-cancel')
    expect(control.holding(A)).toBeUndefined()
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('paused')
    control.resume(A)
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('applied')
  })
})

describe('a lease never outlives the person who took it', () => {
  test('a gesture that ends gives the lease back, exactly once', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const lease = control.take(A)
    // The gesture owns the transaction and gives back what it took, as
    // `gesture.ts` already does for pointer capture: this is the same release.
    const gesture = beginGesture<Point>({
      construction,
      operation: MASS_MOVE,
      target: A,
      entry: 'pointer',
      args: { x: 2, y: 2 },
      release: () => control.end(lease, gesture.end ?? 'escape'),
    })
    gesture.cancel('escape')
    expect(control.holding(A)).toBeUndefined()
    // A second end of the same lease is a no-op, not a second release.
    expect(control.end(lease, 'escape')).toBe(false)
    control.resume(A)
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('applied')
  })

  test('a connection that drops releases the hold, and no lease is stuck', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const lease = control.take(A)
    control.take(B)
    expect(control.holding(A)?.id).toBe(lease.id)

    const released = control.disconnect()
    expect(released.map((one) => one.subject.id).sort()).toEqual([
      'mass/a',
      'mass/b',
    ])
    expect(control.holding(A)).toBeUndefined()
    expect(control.holding(B)).toBeUndefined()
    // The person is gone, so nobody may wait on them: the host resumes the
    // agent deliberately, and only after that is a step allowed.
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('paused')
    control.resume(A)
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('applied')
  })

  test('a lease taken for a window lapses, and is released as it is read', () => {
    const construction = scene()
    let clock = 0n
    const control = new SharedControl({
      construction,
      now: () => String(clock),
    })
    const lease = control.take(A, { for: '2' })
    expect(lease.until).toBe('2')
    expect(control.holding(A)?.id).toBe(lease.id)
    clock = 2n
    expect(control.holding(A)).toBeUndefined()
    // A hold that lapsed is not released a second time.
    expect(control.end(lease, 'escape')).toBe(false)
    // A window needs a clock; without one it is refused rather than guessed.
    const placed = scene()
    const timeless = new SharedControl({ construction: placed })
    expect(refused(() => timeless.take(A, { for: '2' })).code).toBe('no-clock')
  })
})

describe('a step that read an older revision is refused, and can be re-asked', () => {
  test("the person's edit stands and the agent re-reads before it acts", async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const stale = step(construction, B, { x: 8, y: 8 })

    await construction.dispatch(MASS_MOVE, {
      target: B,
      args: { x: 4, y: 4 },
      entry: 'pointer',
    })

    const answer = await control.act(stale)
    expect(answer.outcome).toBe('refused')
    if (answer.outcome !== 'refused') throw new Error('unreachable')
    expect(answer.reason.code).toBe('stale-revision')
    expect(answer.receipt.outcome).toBe('superseded')
    // Nothing stale was written over what the person did.
    expect(place(construction, B)).toEqual({ x: 4, y: 4 })

    // Reconciling is re-reading the subject and asking again, explicitly.
    const reasked = control.restate(stale)
    expect(reasked.request.expectedRevision).toBe(
      at(construction, B) ?? 'missing',
    )
    expect(reasked.request.expectedRevision).toBe('1')
    expect((await control.act(reasked)).outcome).toBe('applied')
    expect(place(construction, B)).toEqual({ x: 8, y: 8 })
  })
})

describe('who a hold belongs to', () => {
  test("an agent cannot take what a person's hands are on", () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const human = control.take(A)
    expect(refused(() => control.take(A, { holder: 'agent' })).code).toBe(
      'held-by-person',
    )
    // Taking it again is the same hold, not a second one.
    expect(control.take(A).id).toBe(human.id)
    control.disconnect()
  })

  test("a person's control takes over an agent's claim on the same subject", async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const claimed = control.take(A, { holder: 'agent' })
    const taken = control.take(A)
    expect(taken.id).not.toBe(claimed.id)
    expect(control.holding(A)?.holder).toBe('human')

    // A claim does not get an interrupted sequence going again: only `resume`
    // does, whoever holds the subject.
    control.end(taken, 'committed')
    const again = control.take(A, { holder: 'agent' })
    expect(control.holding(A)?.id).toBe(again.id)
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('paused')
    control.resume(A)
    expect(
      (await control.act(step(construction, A, { x: 3, y: 3 }))).outcome,
    ).toBe('applied')
  })
})

describe('asking is not authorizing', () => {
  test('a question and a selection change nothing and pause nobody', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const before = {
      revision: construction.revision,
      scene: await construction.digest(),
      definitions: await construction.definitionDigest(),
      object: await construction.objectDigest(A.id),
    }

    const answer = control.ask(A)
    expect(answer.at).toBe('0')
    expect(answer.subject?.kind).toBe('object')
    if (answer.subject?.kind !== 'object') throw new Error('unreachable')
    expect(answer.subject.object.state?.value).toEqual({
      position: { x: 1, y: 1 },
    })
    expect(answer.operations.map((one) => one.name)).toContain(MASS_MOVE)

    const selected = control.select(A)
    expect(selected?.kind).toBe('object')
    expect(control.holding(A)).toBeUndefined()
    expect(control.interrupted(A)).toBeUndefined()

    // Nothing the question or the selection *started* may land later either: one
    // turn of the event loop is enough for a read that secretly wrote to show.
    await new Promise((resolve) => setTimeout(resolve, 0))

    // Nothing moved: the scene, its definitions, the object and its revision.
    expect(construction.revision).toBe(before.revision)
    expect(await construction.digest()).toBe(before.scene)
    expect(await construction.definitionDigest()).toBe(before.definitions)
    expect(await construction.objectDigest(A.id)).toBe(before.object)

    // And the agent is not paused by a question about what it is about to
    // change: reading a subject is not permission and not refusal.
    expect(
      (await control.act(step(construction, A, { x: 7, y: 7 }))).outcome,
    ).toBe('applied')
  })

  test('a question about a subject that is gone answers as deleted', () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    construction.retire(A.id)
    const answer = control.ask(A)
    expect(answer.subject).toBeUndefined()
    expect(answer.at).toBe(construction.revision)
    expect(answer.operations).toEqual([])
  })
})

describe('what a step may claim', () => {
  test("an agent step cannot name itself a human's", async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const applied = await control.act(step(construction, A, { x: 3, y: 3 }))
    expect(applied.outcome).toBe('applied')
    if (applied.outcome !== 'applied') throw new Error('unreachable')
    expect(applied.receipt.entry).toBe('agent')
  })

  test('a refused step keeps its receipt, so a host shows why', async () => {
    const construction = scene()
    const control = new SharedControl({ construction })
    const refusedStep = step(construction, A, {
      x: MASS_BOUNDS + 1,
      y: 0,
    })
    const answer = await control.act(refusedStep)
    expect(answer.outcome).toBe('refused')
    if (answer.outcome !== 'refused') throw new Error('unreachable')
    expect(answer.receipt.outcome).toBe('rejected')
    expect(answer.reason.code).toBe('out-of-range')
    expect(place(construction, A)).toEqual({ x: 1, y: 1 })
  })
})
