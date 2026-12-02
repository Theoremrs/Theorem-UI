// SOURCING: bun:test over a Phaser game runtime (TR-12, DR-02): a REAL Phaser
// game as an execution adapter — its own clock playing the trust toy's rounds,
// its readings sampled into a run, inputs applied inside that run, a checkpoint a
// replaced scene resumes from, and a teardown that stops every clock it started.
// Phaser runs `HEADLESS` here because happy-dom draws nothing; the browser run
// (`scripts/e2e/immersive-trust-phaser.mjs`) is where the same game has pixels.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mockCanvas } from '../../../../../test/canvas'
import {
  PARTICIPANT,
  PARTICIPANT_STRATEGY,
  participantBinding,
  participantRef,
  participantRules,
  startTrustChain,
} from '@/stories/fixtures/reference/trust-rule'
import type { ParticipantState } from '@/stories/fixtures/reference/trust-rule'
import { CONSTRUCTION_ACTS } from '../construction-ops'
import { reasonOf } from '../refusal'
import { keeps, modelView, objectAnchor } from './contract'
import type { ModelView } from './contract'
import {
  PHASER_GAME_CAPABILITIES,
  PHASER_GAME_CODEC,
  phaserExecution,
} from './phaser-execution'
import type { GameRules, PhaserRun } from './phaser-execution'

let undoCanvas: () => void = () => {}
beforeAll(() => {
  undoCanvas = mockCanvas()
})

const open: Array<PhaserRun> = []
const close = () => {
  for (const run of open.splice(0)) run.dispose()
}

afterAll(async () => {
  close()
  await new Promise((done) => setTimeout(done, 150))
  undoCanvas()
})

/** The reference chain, with a count of the rounds its own rules were asked for. */
function bench(given: { participants?: number; seed?: number } = {}) {
  const chain = startTrustChain(given)
  const ticks = { rounds: 0 }
  const inner = participantRules(chain.construction)
  const rules: GameRules = {
    ...inner,
    tick: (round) => {
      ticks.rounds++
      return inner.tick(round)
    },
  }
  return { chain, ticks, rules, view: modelView(chain.construction) }
}

async function opened(
  given: ReturnType<typeof bench>,
  more: Partial<Parameters<typeof phaserExecution>[0]> = {},
): Promise<PhaserRun> {
  const run = await phaserExecution({
    model: given.view,
    run: { id: 'run/trust' },
    bindings: { [PARTICIPANT]: participantBinding },
    rules: given.rules,
    seed: given.chain.seed,
    periodMs: given.chain.periodMs,
    renderer: 'HEADLESS',
    paused: true,
    ...more,
  })
  open.push(run)
  return run
}

const refusal = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    return reasonOf(error)
  }
  throw new Error('expected a refusal, and the call went through')
}

const readingOf = (run: PhaserRun, id: string) =>
  run
    .observations()
    .at(-1)!
    .state.objects.find((one) => one.id === id)!.state as ParticipantState

const digestsOf = (run: PhaserRun) =>
  run.observations().map((sample) => sample.at.stateDigest)

describe('a Phaser game as an execution adapter (TR-12)', () => {
  test('opens a game and samples the moment it starts', async () => {
    const given = bench()
    const run = await opened(given)
    const observations = run.observations()
    expect(observations).toHaveLength(1)
    expect(observations[0]!.at.index).toBe('0')
    expect(observations[0]!.at.time).toBe('0')
    expect(observations[0]!.at.runId).toBe('run/trust')
    expect(observations[0]!.at.domain).toBe('physical-time')
    // Identity order, and each reading in its definition's own shape.
    expect(observations[0]!.state.objects.map((one) => one.id)).toEqual([
      'participant/a',
      'participant/b',
      'participant/c',
    ])
    expect(readingOf(run, 'participant/b').strategy).toBe('guarded')
    // The run names the axis its counts are on and the seed it plays.
    expect(run.run.axes?.['physical-time']?.scale.denominator).toBe(
      String(Math.round(1000 / given.chain.periodMs)),
    )
    expect(run.seed).toBe(given.chain.seed)
    expect(run.run.inputs?.seed).toMatch(/^sha256:/)
    expect(run.playing()).toBe(false)
  })

  test("plays one round per count on the engine's own clock", async () => {
    const given = bench()
    const run = await opened(given)
    const played = await run.advance('3')
    expect(given.ticks.rounds).toBe(3)
    expect(run.roundsPlayed()).toBe('3')
    expect(played.at.time).toBe('3')
    // One observation per round, plus the one it opened with.
    expect(run.observations()).toHaveLength(4)
    expect(run.observations().map((one) => one.at.time)).toEqual([
      '0',
      '1',
      '2',
      '3',
    ])
    // Every observation names a different state: the rounds moved the chain.
    expect(new Set(digestsOf(run)).size).toBe(4)
    expect(await refusal(run.advance('0'))).toMatchObject({
      code: 'invalid-interval',
    })
  })

  test('one clock at a time: a playing run refuses to be stepped, a paused one is stepped', async () => {
    const given = bench()
    const playing = await opened(given, { paused: false })
    expect(playing.playing()).toBe(true)
    const refused = await refusal(playing.advance('1'))
    expect(refused.code).toBe('engine-running')
    expect(refused.message).toContain('pause')
    playing.pause()
    expect(playing.playing()).toBe(false)
    // The rounds the engine played while it was running are its own; what a
    // paused run does is move one round further, exactly.
    const before = Number(playing.roundsPlayed())
    const played = await playing.advance('1')
    expect(Number(played.at.time)).toBe(before + 1)
    // Stopping it is the engine's own stop, and starting it again its own start.
    playing.resume()
    expect(playing.playing()).toBe(true)
    playing.pause()
  })

  test('the same seed plays the same rounds; another seed plays different ones', async () => {
    const first = bench()
    const second = bench()
    const other = bench({ seed: 7 })
    const one = await opened(first)
    const two = await opened(second)
    const three = await opened(other)
    await one.advance('5')
    await two.advance('5')
    await three.advance('5')
    expect(digestsOf(two)).toEqual(digestsOf(one))
    expect(one.run.inputs?.seed).toBe(two.run.inputs?.seed)
    expect(digestsOf(three)).not.toEqual(digestsOf(one))
    expect(three.run.inputs?.seed).not.toBe(one.run.inputs?.seed)
  })

  test('an arrangement changed mid-run takes effect at the next round, and the round says which', async () => {
    const given = bench({ participants: 4 })
    const run = await opened(given)
    await run.advance('1')
    const played = digestsOf(run)
    const definition = { id: PARTICIPANT, version: '1' }
    // Take c's payer away, and give it a different one: two acts, the person
    // or the agent's, on the running scene.
    const taken = await given.chain.construction.dispatch(
      CONSTRUCTION_ACTS.disconnect,
      {
        target: { id: 'participant/b', definition },
        args: {
          relationship: given.chain.construction
            .connections()
            .find((one) => one.id === 'link/2')!,
        },
        entry: 'pointer',
      },
    )
    expect(taken.outcome).toBe('accepted')
    const joined = await given.chain.construction.dispatch(
      CONSTRUCTION_ACTS.connect,
      {
        target: { id: 'participant/a', definition },
        args: {
          relationship: {
            kind: 'signal-connection',
            id: 'link/a-c',
            from: {
              object: { id: 'participant/a', definition },
              port: 'hand',
            },
            to: { object: { id: 'participant/c', definition }, port: 'trust' },
          },
        },
        entry: 'agent',
      },
    )
    expect(joined.outcome).toBe('accepted')
    await run.advance('1')
    const after = readingOf(run, 'participant/c')
    const handed = (id: string) => readingOf(run, id).entrusted
    // c is paid by a's hand now: its return tracks a within the band, and
    // cannot be a fraction of b's hand (which is a tenth of a's here).
    expect(after.received / handed('participant/a')).toBeGreaterThanOrEqual(0.3)
    expect(after.received / handed('participant/a')).toBeLessThanOrEqual(1)
    expect(after.received / handed('participant/b')).toBeGreaterThan(1)
    // The run kept both rounds: the change is a new consequence, not a rewrite.
    expect(run.observations()).toHaveLength(3)
    expect(digestsOf(run).slice(0, 2)).toEqual(played)
  })

  test('a participant added mid-run plays from the next round, and a removed one leaves the run', async () => {
    const given = bench()
    const run = await opened(given)
    await run.advance('1')
    const definition = { id: PARTICIPANT, version: '1' }
    const made = await given.chain.construction.dispatch(
      CONSTRUCTION_ACTS.create,
      {
        target: { id: 'participant/d', definition },
        args: { seat: 3, strategy: 'open' },
        entry: 'keyboard',
      },
    )
    expect(made.outcome).toBe('accepted')
    given.chain.construction.relate({
      kind: 'signal-connection',
      id: 'link/c-d',
      from: { object: { id: 'participant/c', definition }, port: 'hand' },
      to: { object: { id: 'participant/d', definition }, port: 'trust' },
    })
    await run.advance('1')
    expect(run.observations().at(-1)!.state.objects).toHaveLength(4)
    // It played its first round: an open participant hands out its own amount.
    expect(readingOf(run, 'participant/d').entrusted).toBe(0.8)
    await given.chain.construction.dispatch(CONSTRUCTION_ACTS.delete, {
      target: { id: 'participant/d', definition },
      args: {},
      entry: 'keyboard',
    })
    await run.advance('1')
    expect(
      run
        .observations()
        .at(-1)!
        .state.objects.map((one) => one.id),
    ).toEqual(['participant/a', 'participant/b', 'participant/c'])
  })

  test('a strategy changed in the model plays from the next round, and the rounds before it stand', async () => {
    const given = bench()
    const run = await opened(given)
    await run.advance('2')
    const before = digestsOf(run)
    const guarded = readingOf(run, 'participant/c').entrusted
    await given.chain.construction.dispatch(PARTICIPANT_STRATEGY, {
      target: participantRef('participant/c'),
      args: { strategy: 'open' },
      entry: 'keyboard',
    })
    await run.advance('1')
    const after = digestsOf(run)
    // What the run played before the edit is exactly what it played before.
    expect(after.slice(0, before.length)).toEqual(before)
    expect(readingOf(run, 'participant/c').entrusted).toBe(0.8)
    expect(readingOf(run, 'participant/c').entrusted).not.toBe(guarded)
    expect(readingOf(run, 'participant/c').strategy).toBe('open')
  })

  test('an input applied inside the run lands in one round, and is kept in order', async () => {
    const given = bench()
    const run = await opened(given)
    await run.advance('1')
    const applied = await run.intervene(participantRef('participant/b'), {
      entrust: 0.9,
    })
    expect(applied.object.id).toBe('participant/b')
    expect(applied.input).toEqual({ entrust: 0.9 })
    expect(applied.at.runId).toBe('run/trust')
    await run.intervene(participantRef('participant/c'), { entrust: 0.1 })
    expect(run.interventions().map((one) => one.input)).toEqual([
      { entrust: 0.9 },
      { entrust: 0.1 },
    ])
    await run.advance('1')
    expect(readingOf(run, 'participant/b').entrusted).toBe(0.9)
    expect(readingOf(run, 'participant/c').entrusted).toBe(0.1)
    // One round's hand, not a new strategy: the next round plays the strategy
    // on what the override left b paid.
    const paid = readingOf(run, 'participant/b').received
    await run.advance('1')
    expect(readingOf(run, 'participant/b').entrusted).toBe(
      Math.round(Math.max(0.2, paid / 2) * 1000) / 1000,
    )
    expect(readingOf(run, 'participant/b').entrusted).not.toBe(0.9)
  })

  test('an input the toy cannot take is refused, and never enters the run', async () => {
    const given = bench()
    const run = await opened(given)
    const refused = await refusal(
      run.intervene(participantRef('participant/a'), { entrust: 2 }),
    )
    expect(refused.code).toBe('out-of-range')
    expect(run.interventions()).toHaveLength(0)
    const wrong = await refusal(
      run.intervene(participantRef('participant/a'), { nope: 1 }),
    )
    expect(wrong.code).toBe('invalid-input')
  })

  test('a paused run saves, is replaced by another scene, and continues where it stood', async () => {
    const given = bench()
    const original = await opened(given)
    await original.advance('3')
    const checkpoint = await original.capture(given.view)
    expect(checkpoint.ref.verified).toBe('restored')
    expect(checkpoint.ref.codec.name).toBe(PHASER_GAME_CODEC)
    expect(checkpoint.ref.construction).toBe(given.chain.construction.revision)
    expect(checkpoint.ref.objects.map((one) => one.id)).toEqual([
      'participant/a',
      'participant/b',
      'participant/c',
    ])
    const continued = [
      (await original.advance('2')).at.stateDigest,
      (await original.advance('2')).at.stateDigest,
    ]
    const savedAt = digestsOf(original)[3]
    original.dispose()

    // A new scene, a new game, and the same run resumed in it.
    const reopened = await opened(given)
    const resumed = await reopened.restore(checkpoint)
    expect(resumed.at.index).toBe(checkpoint.ref.index)
    expect(resumed.at.time).toBe(checkpoint.ref.time)
    expect(resumed.at.stateDigest).toBe(savedAt!)
    expect((await reopened.advance('2')).at.stateDigest).toBe(continued[0]!)
    expect((await reopened.advance('2')).at.stateDigest).toBe(continued[1]!)
  })

  test('a checkpoint taken against another seed is refused, not resumed', async () => {
    const given = bench()
    const run = await opened(given)
    await run.advance('1')
    const checkpoint = await run.capture(given.view)
    const elsewhere = await opened(given, { seed: 99 })
    const refused = await refusal(elsewhere.restore(checkpoint))
    expect(refused.code).toBe('checkpoint-incompatible')
    // Bytes that are not this codec are refused as bytes, before any state is read.
    const bytes = new Uint8Array([1, 2, 3])
    const tampered = await refusal(elsewhere.restore({ ...checkpoint, bytes }))
    expect(tampered.code).toBe('checkpoint-mismatch')
  })

  test('a round reaches the model only through the act it names, keeping the strategy', async () => {
    const given = bench()
    const run = await opened(given)
    await run.advance('2')
    const receipt = await run.commit(
      given.chain.construction,
      participantRef('participant/b'),
    )
    expect(receipt.outcome).toBe('accepted')
    expect(receipt.operation.name).toBe('participant.record')
    const state = given.chain.construction.state(
      'participant/b',
    ) as ParticipantState
    const shown = readingOf(run, 'participant/b')
    expect(state.entrusted).toBe(shown.entrusted)
    expect(state.gain).toBe(shown.gain)
    // The run never writes the strategy: it is the model's, and it survives.
    expect(state.strategy).toBe('guarded')
    expect(given.chain.construction.revision).not.toBe('0')
  })

  test('replacing the scene stops every clock the old one started', async () => {
    const given = bench()
    const run = await opened(given, { paused: false })
    const played = given.ticks.rounds
    run.dispose()
    // A stopped runtime answers nothing: not a step, not an input, not a resume.
    expect(run.playing()).toBe(false)
    expect(run.observations()).toEqual([])
    expect((await refusal(run.advance('1'))).code).toBe('disposed')
    expect(
      (
        await refusal(
          run.intervene(participantRef('participant/a'), { entrust: 0.5 }),
        )
      ).code,
    ).toBe('disposed')
    expect(() => run.resume()).toThrow()
    // Nothing ticks after it: the engine's loop and its timers went with it.
    await new Promise((done) => setTimeout(done, 300))
    expect(given.ticks.rounds).toBe(played)
    // A second teardown is not a second teardown.
    run.dispose()
  })

  test('advertises the capabilities it keeps, and names the ones it does not', async () => {
    const given = bench()
    const run = await opened(given)
    expect([...run.engine.capabilities].sort()).toEqual(
      [...PHASER_GAME_CAPABILITIES].sort(),
    )
    expect(run.engine.kind).toBe('theorem.phaser.game')
    expect(run.engine.checkpoint?.name).toBe(PHASER_GAME_CODEC)
    for (const unkept of ['replay', 'run-until'] as const)
      expect(keeps(run.engine, unkept)).toBe(false)
    expect(run.limits.staticExport).toContain('checkpoint')
    // The adapter holds no writer: `commit` is the model's own dispatch.
    for (const writing of ['dispatch', 'preview', 'undo', 'relate', 'retire'])
      expect(writing in run).toBe(false)
  })

  test('refuses a definition it is given no binding for, rather than playing it', async () => {
    const given = bench()
    const failed = await refusal(opened(given, { bindings: {} }))
    expect(failed.code).toBe('unknown-binding')
    expect(failed.message).toContain(PARTICIPANT)
  })

  test('is a view of one model: the objects and anchors it draws are the construction’s', async () => {
    const given = bench()
    const run = await opened(given)
    await run.advance('1')
    const view: ModelView = given.view
    expect(view.objects().map((one) => one.id)).toEqual(
      run
        .observations()
        .at(-1)!
        .state.objects.map((one) => one.id),
    )
    // The anchor name every renderer and annotation shares is the object's own.
    expect(objectAnchor('participant/a')).toBe('object:participant/a')
  })
})
