// SOURCING: phaser@4.2.1 — a game runtime as an execution adapter (TR-12). The
// game is Phaser's: its `TimeStep` is the clock the rules run on, its scene is
// where a round is applied, and its teardown is what stops both. What the rules
// ARE is the caller's (`GameRules`): this file knows a round from a tick and
// nothing about what a participant, a strategy or a trust amount is, so the toy
// in `reference/trust-rule.ts` is one rules object among any.
//
// DR-02 holds exactly as it does for the Rapier world: the engine's readings are
// ephemeral and reconstructible from the checkpoint's bytes, they reach the
// model only through `Construction.dispatch` (`commit`), and the objects'
// durable identity and acknowledged state stay the construction's. The one clock
// has one driver at a time — Phaser's own loop while the run is playing, the
// caller's `advance` while it is paused — never both, and never a second timer.
import type * as PhaserLib from 'phaser'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  digestBytes,
  digestOf,
} from '@theorem/runtime'
import type {
  Digest,
  EngineCapability,
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
  TimeAxis,
  TimeDomain,
} from '@theorem/runtime'
import type { Construction } from '../construction'
import type { Receipt } from '../operations'
import { refuse } from '../refusal'
import { sameObject } from '../types'
import type { DefinitionRef, ObjectRef } from '../types'
import { ADAPTER_SCHEMA, requireCapability } from './contract'
import type {
  AdapterCheckpoint,
  AdapterLimits,
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  Sample,
  SampledState,
} from './contract'
import { destroyGame, loadPhaser } from './phaser-game'
import type { PhaserKind, PhaserNamespace } from './phaser-game'

/** What the counts of a game run's time are: the rounds the engine played. */
export const PHASER_GAME_DOMAIN: TimeDomain = 'physical-time'

/** The codec a checkpoint's bytes are written by. */
export const PHASER_GAME_CODEC = 'theorem.phaser-game-snapshot'

/** What one object's reading is written as, in a run's observations. */
export const PHASER_GAME_STATE_SCHEMA = 'theorem.phaser-reading/1'

/**
 * What this adapter keeps. Each entry has a method that asks for it before it
 * runs, so a capability taken off this list stops its method rather than being
 * performed anyway; nothing on it is claimed and unimplemented.
 */
export const PHASER_GAME_CAPABILITIES: ReadonlyArray<EngineCapability> = [
  'reset',
  'step',
  'inspect',
  'schedule-input',
  'checkpoint',
  'restore',
]

/** The engine a game run is produced by, as a run reference names it. */
export const PHASER_GAME_ENGINE: EngineRef = {
  kind: 'theorem.phaser.game',
  version: '1',
  adapter: { schema: ADAPTER_SCHEMA, version: '1' },
  observation: { schema: PHASER_GAME_STATE_SCHEMA, version: '1' },
  checkpoint: { name: PHASER_GAME_CODEC, version: '1' },
  capabilities: [...PHASER_GAME_CAPABILITIES],
}

/** What a static export of a game run cannot carry (TR-12). */
export const PHASER_GAME_LIMITS: AdapterLimits = {
  staticExport:
    'A run exports as the rounds it saw, not as a game: continuing needs a checkpoint, and a checkpoint needs the seeded state and the rules code that reads it. A page that closed cannot be resumed from its observations.',
  sessionOnly: [],
}

/**
 * What one definition is to the engine: what a reading of it opens as, what its
 * state looks like from that reading, and the act that writes the reading back
 * to the model. A definition with no binding is refused rather than guessed at.
 */
export interface GameBinding {
  /** The engine's reading of one object, from the state the model holds. */
  open: (state: unknown) => unknown
  /** Its state now, in the definition's own shape. */
  state: (given: { model: unknown; reading: unknown }) => unknown
  /** The act that writes the reading back, and the arguments it takes. */
  write: { operation: string; args: (reading: unknown) => unknown }
}

/** One object as one round is handed it: the model's reads, and the engine's reading. */
export interface GameEntry {
  id: string
  definition: DefinitionRef
  /** What the model says the object is now: its strategy, its place, its name. */
  model: unknown
  /** What the engine holds of it: the last round it played. */
  reading: unknown
}

/**
 * The game's own rules, as one round (TR-12). It is handed the model (through
 * `view` and the entries' `model`) so an edit plays from the next round, the
 * readings it left last round, and the inputs applied since; it answers the
 * readings after this round. It must be a pure function of those: a rule that
 * keeps state of its own cannot be checkpointed, so the engine's memory is the
 * only state it has.
 */
export interface GameRules {
  tick: (given: {
    view: ModelView
    entries: ReadonlyArray<GameEntry>
    /** The inputs applied since the last round, in the order they were applied. */
    input: ReadonlyMap<string, unknown>
    /** The run's seeded source. Two runs from one seed draw the same numbers. */
    random: () => number
    round: IntegerText
  }) => Record<string, unknown>
  /** Reads an input the person applied, or refuses it with the domain's own words. */
  input?: (input: unknown) => unknown
}

/** The most rounds one advance may ask for, so a typo cannot spin forever. */
const MOST_ROUNDS = 100_000n

const countsOf = (text: IntegerText): bigint => {
  if (!/^\d+$/.test(text))
    throw refuse('invalid-interval', `${text} is not a count of rounds.`, {
      text,
    })
  return BigInt(text)
}

/**
 * The run's seeded source, with the state a checkpoint can write: an xorshift
 * over 32 bits, so the whole of it is one number and two runs from one seed draw
 * the same numbers in the same order.
 */
class Seeded {
  private value: number

  constructor(seed: number, state?: number) {
    if (!Number.isInteger(seed))
      throw refuse(
        'invalid-argument',
        `A seed is a whole number; ${seed} is not.`,
      )
    this.value = (state ?? seed) >>> 0
    if (this.value === 0) this.value = 0x9e3779b9
  }

  /** What the source is now: the whole of its state, for a checkpoint. */
  state(): number {
    return this.value >>> 0
  }

  /** The next draw in [0, 1). */
  next(): number {
    let value = this.value
    value ^= value << 13
    value >>>= 0
    value ^= value >>> 17
    value ^= value << 5
    value >>>= 0
    this.value = value
    return value / 2 ** 32
  }
}

/** What a checkpoint's bytes are: the engine's whole ephemeral state, as JSON. */
export interface GameSnapshot {
  codec: string
  version: '1'
  /** The seed the run started at. */
  seed: number
  /** Where the seeded source had got to. */
  random: number
  /** How many rounds it has played. */
  round: IntegerText
  /** The observations it had made. */
  index: IntegerText
  /** One reading per object, in identity order. */
  memory: Array<{ id: string; reading: unknown }>
}

/**
 * A Phaser game as an execution adapter (TR-12): one game, one scene, one clock,
 * and one reading per durable identity.
 */
class PhaserGame implements ExecutionAdapter {
  readonly engine = PHASER_GAME_ENGINE
  readonly limits = PHASER_GAME_LIMITS
  readonly run: RunRef
  /** The seed the run started at: recorded, so two runs are comparable. */
  readonly seed: number
  private readonly bindings: Record<string, GameBinding>
  private readonly rules: GameRules
  private readonly view: ModelView
  private readonly periodMs: number
  private readonly Phaser: PhaserNamespace
  private game: PhaserLib.Game
  private readonly memory = new Map<string, unknown>()
  /** Objects it has bound, by identity, in the order it bound them. */
  private readonly bound = new Map<
    string,
    { ref: ObjectRef; binding: GameBinding }
  >()
  private readonly pending = new Map<string, unknown>()
  private samples: Array<Sample> = []
  private history: Array<Intervention> = []
  private inputFrom: Digest | null = null
  private random: Seeded
  private rounds = 0n
  private next = 0n
  /** The engine's clock when this adapter last saw it, and what it has accumulated. */
  private last = 0
  private carry = 0
  private disposed = false
  /** Told every observation, so a page can keep the model up with the run. */
  private readonly told?: (sample: Sample) => void
  /** The observations the rules made, in the order they were made: a round's sample is written after it. */
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(given: {
    view: ModelView
    run: RunRef
    bindings: Record<string, GameBinding>
    rules: GameRules
    seed: number
    periodMs: number
    Phaser: PhaserNamespace
    game: PhaserLib.Game
    /** Told every observation, so a page can keep the model up with the run. */
    onSample?: (sample: Sample) => void
  }) {
    this.view = given.view
    this.run = given.run
    this.bindings = given.bindings
    this.rules = given.rules
    this.seed = given.seed
    this.periodMs = given.periodMs
    this.Phaser = given.Phaser
    this.game = given.game
    this.told = given.onSample
    this.random = new Seeded(given.seed)
  }

  /**
   * Opens a game over the model's objects and samples where it starts. The engine
   * boots here, so a caller that gets a runtime has a scene that exists; a boot
   * that fails is refused by name rather than answered with a runtime.
   */
  static async open(given: {
    model: ModelView
    run: RunRef
    bindings: Record<string, GameBinding>
    rules: GameRules
    seed: number
    periodMs: number
    renderer: PhaserKind
    paused: boolean
    onSample?: (sample: Sample) => void
    phaser?: PhaserNamespace
  }): Promise<PhaserGame> {
    const Phaser = given.phaser ?? (await loadPhaser())
    let booted: () => void = () => {}
    const up = new Promise<void>((done) => {
      booted = done
    })
    // A scene per game: the one thing two runtimes never share. Its `create`
    // is what says the game is up, as the renderer's scene says the same.
    const opening = new Phaser.Scene({ key: PHASER_GAME_SCENE })
    Object.assign(opening, { create: () => booted() })
    const game = new Phaser.Game({
      type: Phaser[given.renderer],
      width: 1,
      height: 1,
      scene: [opening],
      banner: false,
      audio: { noAudio: true },
      // A game runtime is the engine's clock, not a picture: nothing clears.
      backgroundColor: 'rgba(0,0,0,0)',
      render: { transparent: true },
      ...(given.renderer === 'HEADLESS' && {
        defaultImage: null,
        missingImage: null,
        whiteImage: null,
      }),
    })
    await Promise.race([
      up,
      new Promise<never>((_done, fail) =>
        setTimeout(
          () =>
            fail(
              refuse('boot-timeout', 'Phaser did not boot a scene in time.'),
            ),
          10_000,
        ),
      ),
    ])
    const scene: PhaserLib.Scene | undefined =
      game.scene.getScene(PHASER_GAME_SCENE)
    // Phaser types a scene as booted once the game is; a boot that failed reads
    // as nothing.
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!scene) {
      destroyGame(game, Phaser)
      throw refuse(
        'boot-failed',
        'Phaser booted without the scene it was given.',
      )
    }
    const runtime = new PhaserGame({
      view: given.model,
      run: given.run,
      bindings: given.bindings,
      rules: given.rules,
      seed: given.seed,
      periodMs: given.periodMs,
      Phaser,
      game,
      ...(given.onSample && { onSample: given.onSample }),
    })
    runtime.bindAll()
    runtime.last = game.loop.now
    // The scene's own update event is where a round is applied: the clock is
    // Phaser's, whichever of the two drivers steps it. The listener goes with
    // the scene, so a replaced game cannot tick this runtime.
    scene.events.on(Phaser.Scenes.Events.UPDATE, (time: number) =>
      runtime.onEngineTime(time),
    )
    if (given.paused) game.loop.sleep()
    await runtime.sample('0')
    return runtime
  }

  observations(): ReadonlyArray<Sample> {
    return this.samples.map((sample) => structuredClone(sample))
  }

  interventions(): ReadonlyArray<Intervention> {
    return structuredClone(this.history)
  }

  /** How many rounds the engine has played. */
  roundsPlayed(): IntegerText {
    return String(this.rounds)
  }

  /** Whether the engine's own loop is advancing this run. */
  playing(): boolean {
    return !this.disposed && this.game.loop.running
  }

  /** Stops the engine's clock where it stands: no round runs until it is resumed. */
  pause(): void {
    if (this.disposed) return
    this.game.loop.sleep()
  }

  /** Lets the engine's own clock run the run again, from where it stood. */
  resume(): void {
    this.live()
    // The engine's own timestamps start arriving again from now: this adapter
    // takes the first one as where it stands rather than counting a gap that
    // never happened.
    this.last = Number.NaN
    this.game.loop.wake(true)
  }

  /** Says why a runtime that was replaced, or stopped, cannot act. */
  private live(): void {
    if (!this.disposed) return
    throw refuse(
      'disposed',
      'This game was stopped; a reopened scene is a new runtime, and its run resumes from a checkpoint.',
      { rounds: String(this.rounds) },
    )
  }

  async advance(count: IntegerText = '1'): Promise<Sample> {
    requireCapability(this.engine, 'step')
    this.live()
    if (this.playing())
      throw refuse(
        'engine-running',
        "Phaser's own clock advances this run; pause it to step it by count, so one clock drives it and not two.",
        { rounds: String(this.rounds) },
      )
    const rounds = countsOf(count)
    if (rounds < 1n || rounds > MOST_ROUNDS)
      throw refuse(
        'invalid-interval',
        `One advance is 1 to ${MOST_ROUNDS} rounds; ${count} is not.`,
        { count },
      )
    const wanted = this.samples.length
    if (!Number.isFinite(this.last)) this.last = this.game.loop.now
    for (let round = 0n; round < rounds; round++) {
      // The engine's own step, with the clock moved on by exactly one round:
      // its update is what applies the rules, as it is when it plays.
      this.game.loop.step(this.last + this.periodMs)
    }
    await this.queue
    if (this.samples.length === wanted)
      throw refuse(
        'no-observation',
        `The engine stepped ${count} times and played no round: ${String(this.rounds)} rounds at a ${this.periodMs} ms cadence.`,
        { count, periodMs: this.periodMs, rounds: String(this.rounds) },
      )
    return structuredClone(this.samples.at(-1)!)
  }

  async intervene(object: ObjectRef, input: unknown): Promise<Intervention> {
    requireCapability(this.engine, 'schedule-input')
    this.live()
    const bound = this.holder(object)
    const applied = this.rules.input ? this.rules.input(input) : input
    // An input is the run's, not the model's: it is applied at this moment, in
    // the engine, and the round it changes is the next one.
    this.pending.set(bound.ref.id, applied)
    const sample = await this.sample()
    const kept: Intervention = {
      object: bound.ref,
      at: sample.at,
      input: applied,
    }
    this.history.push(kept)
    return structuredClone(kept)
  }

  async reset(): Promise<Sample> {
    requireCapability(this.engine, 'reset')
    this.live()
    this.memory.clear()
    this.bound.clear()
    this.bindAll()
    this.pending.clear()
    this.samples = []
    this.history = []
    this.inputFrom = null
    this.random = new Seeded(this.seed)
    this.rounds = 0n
    this.next = 0n
    this.carry = 0
    this.last = this.game.loop.now
    this.queue = Promise.resolve()
    return this.sample('0')
  }

  async capture(model: ModelView): Promise<Checkpoint> {
    requireCapability(this.engine, 'checkpoint')
    this.live()
    const last = this.samples.at(-1)
    if (!last)
      throw refuse(
        'no-observation',
        'A checkpoint names a moment, and this game has sampled none.',
      )
    const snapshot = this.snapshotOf(last)
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot))
    // What the bytes reconstruct must BE the engine state this game holds, or
    // they are bytes, not a checkpoint: the check is the reconstruction itself,
    // compared over the engine's own state — the readings, the round and the
    // seeded source — and never over the model, which a commit may have moved
    // since the moment the checkpoint names.
    const reopened = this.decode(bytes)
    if (
      (await this.engineDigest(reopened)) !==
      (await this.engineDigest(snapshot))
    )
      throw refuse(
        'checkpoint-unverifiable',
        'These bytes reconstruct a game state this one does not hold.',
        { expected: await this.engineDigest(this.snapshotOf(last)) },
      )
    const ref: AdapterCheckpoint = {
      engine: { kind: this.engine.kind, version: this.engine.version },
      codec: { name: PHASER_GAME_CODEC, version: '1' },
      blob: await digestBytes(bytes),
      bytes: String(bytes.length),
      runId: this.run.id,
      index: last.at.index,
      time: last.at.time,
      inputHistory: await this.inputHistory(),
      verified: 'restored',
      construction: model.revision,
      objects: [...this.bound.values()].map((held) => held.ref),
    }
    return { ref, bytes }
  }

  /** The engine's whole ephemeral state, as a checkpoint writes it. */
  private snapshotOf(last: Sample): GameSnapshot {
    return {
      codec: PHASER_GAME_CODEC,
      version: '1',
      seed: this.seed,
      random: this.random.state(),
      round: String(this.rounds),
      index: last.at.index,
      memory: [...this.memory.entries()]
        .map(([id, reading]) => ({ id, reading }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    }
  }

  /** What an engine state IS, apart from when it was written down. */
  private async engineDigest(snapshot: GameSnapshot): Promise<Digest> {
    return digestOf({
      seed: snapshot.seed,
      random: snapshot.random,
      round: snapshot.round,
      memory: snapshot.memory,
    })
  }

  async restore(checkpoint: Checkpoint): Promise<Sample> {
    requireCapability(this.engine, 'restore')
    this.live()
    const { ref, bytes } = checkpoint
    const blob = await digestBytes(bytes)
    if (blob !== ref.blob)
      throw refuse(
        'checkpoint-mismatch',
        `These bytes digest to ${blob}, and the checkpoint names ${ref.blob}.`,
        { digest: blob, expected: ref.blob },
      )
    const here = [...this.bound.values()].map((held) => held.ref)
    const same =
      here.length === ref.objects.length &&
      ref.objects.every((one) => here.some((mine) => sameObject(mine, one)))
    if (!same)
      throw refuse(
        'checkpoint-incompatible',
        `This checkpoint holds ${ref.objects.map((one) => one.id).join(', ') || 'nothing'}; this game holds ${here.map((one) => one.id).join(', ') || 'nothing'}.`,
        { named: ref.objects, here },
      )
    const snapshot = this.decode(bytes)
    if (snapshot.seed !== this.seed)
      throw refuse(
        'checkpoint-incompatible',
        `These bytes are a run seeded at ${snapshot.seed}; this game plays ${this.seed}.`,
        { seed: snapshot.seed, here: this.seed },
      )
    this.memory.clear()
    for (const held of snapshot.memory) this.memory.set(held.id, held.reading)
    this.random = new Seeded(snapshot.seed, snapshot.random)
    this.rounds = BigInt(snapshot.round)
    this.next = BigInt(snapshot.index) + 1n
    this.pending.clear()
    this.samples = []
    this.history = []
    this.inputFrom = ref.inputHistory
    this.carry = 0
    this.last = this.game.loop.now
    this.queue = Promise.resolve()
    return this.moment(ref.index, ref.time)
  }

  async commit(model: Construction, object: ObjectRef): Promise<Receipt> {
    const bound = this.holder(object)
    const last = this.samples.at(-1)
    if (!last)
      throw refuse(
        'no-observation',
        'There is no run state to write to the model yet.',
      )
    const held = last.state.objects.find((one) => one.id === object.id)
    if (!held)
      throw refuse('unbound-object', `${object.id} is not in this game.`, {
        object,
      })
    const instance = model.object(object.id)
    if (!instance)
      throw refuse('unknown-target', `There is no object ${object.id}.`, {
        object,
      })
    return model.dispatch(bound.binding.write.operation, {
      target: bound.ref,
      args: bound.binding.write.args(this.memory.get(object.id)),
      expectedRevision: instance.revision,
      // A program writing to the model is the vocabulary's own word for an
      // agent: it is not a pointer, a key or a precise entry.
      entry: 'agent',
    })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    // The game is stopped, and the listener a replaced scene would tick with it
    // goes as the game does: no round runs after this.
    destroyGame(this.game, this.Phaser)
    this.memory.clear()
    this.bound.clear()
    this.pending.clear()
    this.samples = []
    this.history = []
  }

  /** One observation of the game as it stands, at the moment it names. */
  private async sample(
    index = String(this.next),
    time = String(this.rounds),
  ): Promise<Sample> {
    const state = this.sampled()
    this.next = BigInt(index) + 1n
    const at = await this.momentOf(state, index, time)
    const sample = { at, state }
    this.samples.push(sample)
    return structuredClone(sample)
  }

  private async moment(index: IntegerText, time: IntegerText): Promise<Sample> {
    const state = this.sampled()
    return { at: await this.momentOf(state, index, time), state }
  }

  /** One moment of one state: the digest is over the state the round left. */
  private async momentOf(
    state: SampledState,
    index: IntegerText,
    time: IntegerText,
  ): Promise<ObservationRef> {
    return {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      runId: this.run.id,
      index,
      domain: PHASER_GAME_DOMAIN,
      time,
      stateDigest: await digestOf(state),
    }
  }

  /** The game as it stands, in the definitions' own states, in identity order. */
  private sampled(): SampledState {
    const objects = this.view
      .objects()
      .map((instance) => {
        const binding = this.bindingOf(instance.definition)
        return {
          id: instance.id,
          definition: instance.definition,
          state: binding.state({
            model: instance.state,
            reading: this.memory.get(instance.id),
          }),
        }
      })
      .sort((a, b) => a.id.localeCompare(b.id))
    return { objects }
  }

  /**
   * The engine's own update: what Phaser's clock hands it. It accumulates the
   * time it is given and plays whole rounds, so a frame that arrives late plays
   * the rounds it owed and a frame that arrives early plays none.
   */
  private onEngineTime(time: number): void {
    if (this.disposed) return
    if (!Number.isFinite(this.last)) {
      this.last = time
      return
    }
    const delta = time - this.last
    this.last = time
    if (!Number.isFinite(delta) || delta <= 0) return
    this.carry += delta
    let played = 0
    while (this.carry >= this.periodMs) {
      this.carry -= this.periodMs
      this.play()
      played++
      if (played >= Number(MOST_ROUNDS)) break
    }
  }

  /** One round: the rules over the readings and the inputs, then one observation. */
  private play(): void {
    const entries: Array<GameEntry> = this.view.objects().map((instance) => {
      const binding = this.bindingOf(instance.definition)
      this.adopt(instance.id, instance.state, binding)
      return {
        id: instance.id,
        definition: instance.definition,
        model: instance.state,
        reading: this.memory.get(instance.id),
      }
    })
    // An object the model no longer holds is not in the round: its reading goes
    // with it, so a reading never lands on another identity.
    const held = new Set(entries.map((entry) => entry.id))
    for (const id of [...this.memory.keys()])
      if (!held.has(id)) this.memory.delete(id)
    const input = new Map(this.pending)
    this.pending.clear()
    const after = this.rules.tick({
      view: this.view,
      entries,
      input,
      random: () => this.random.next(),
      round: String(this.rounds + 1n),
    })
    for (const [id, reading] of Object.entries(after))
      this.memory.set(id, reading)
    this.rounds += 1n
    // One observation per round, taken from the state the round left and
    // written in the order the rounds were played: a digest never lands on
    // another round's state, however fast the clock is.
    const index = String(this.next)
    const time = String(this.rounds)
    const state = this.sampled()
    this.next = BigInt(index) + 1n
    this.queue = this.queue.then(async () => {
      const sample = { at: await this.momentOf(state, index, time), state }
      this.samples.push(sample)
      this.told?.(structuredClone(sample))
    })
  }

  /** Binds every object the model holds now, or refuses the definition it cannot. */
  private bindAll(): void {
    for (const instance of this.view.objects()) {
      const binding = this.bindingOf(instance.definition)
      this.adopt(instance.id, instance.state, binding)
      this.bound.set(instance.id, {
        ref: { id: instance.id, definition: instance.definition },
        binding,
      })
    }
  }

  /** One object's reading, opened from its state the first time it is seen. */
  private adopt(id: string, state: unknown, binding: GameBinding): void {
    if (!this.bound.has(id))
      this.bound.set(id, {
        ref: { id, definition: this.view.object(id)!.definition },
        binding,
      })
    if (!this.memory.has(id)) this.memory.set(id, binding.open(state))
  }

  private bindingOf(definition: DefinitionRef): GameBinding {
    const binding = this.bindings[definition.id]
    if (!binding)
      throw refuse(
        'unknown-binding',
        `${definition.id} is a definition this game has no binding for; it binds ${Object.keys(this.bindings).join(', ') || 'nothing'}.`,
        { definition },
      )
    return binding
  }

  /** Who an object is here, or why it is not: identity and version, never a place. */
  private holder(object: ObjectRef) {
    const bound = this.bound.get(object.id)
    if (!bound)
      throw refuse(
        'unbound-object',
        `${object.id} is not in this game; it holds ${[...this.bound.keys()].join(', ') || 'nothing'}.`,
        { object },
      )
    if (!sameObject(bound.ref, object))
      throw refuse(
        'target-moved',
        `${object.id} is here as ${bound.ref.definition.id}@${bound.ref.definition.version}, not ${object.definition.id}@${object.definition.version}.`,
        { object, here: bound.ref },
      )
    return bound
  }

  private decode(bytes: Uint8Array): GameSnapshot {
    let read: GameSnapshot
    try {
      read = JSON.parse(new TextDecoder().decode(bytes)) as GameSnapshot
    } catch {
      throw refuse(
        'checkpoint-mismatch',
        'These bytes are not a game snapshot.',
      )
    }
    if (
      String(read.codec) !== PHASER_GAME_CODEC ||
      String(read.version) !== '1'
    )
      throw refuse(
        'checkpoint-mismatch',
        `These bytes are a ${String(read.codec)}@${String(read.version)}; this game writes ${PHASER_GAME_CODEC}@1.`,
        { codec: read.codec, version: read.version },
      )
    return read
  }

  /** What these bytes say the state was, as a sample is made of it: the digest is the check. */
  private fromBytes(bytes: Uint8Array): SampledState {
    const snapshot = this.decode(bytes)
    const readings = new Map(
      snapshot.memory.map((held) => [held.id, held.reading]),
    )
    const objects = this.view
      .objects()
      .map((instance) => {
        const binding = this.bindingOf(instance.definition)
        return {
          id: instance.id,
          definition: instance.definition,
          state: binding.state({
            model: instance.state,
            reading: readings.get(instance.id),
          }),
        }
      })
      .sort((a, b) => a.id.localeCompare(b.id))
    return { objects }
  }

  /** The inputs applied before now, chained with whatever a restore resumed from. */
  private inputHistory(): Promise<Digest> {
    return digestOf({ from: this.inputFrom, inputs: this.history })
  }
}

/** The key the one scene a game runtime owns is known by. */
const PHASER_GAME_SCENE = 'theorem-adapter-game'

/** One count of the run's time, as the run's axis reads it. */
export const phaserGameAxis = (periodMs: number): TimeAxis => ({
  unit: 's',
  scale: { numerator: '1', denominator: String(Math.round(1000 / periodMs)) },
})

/**
 * A game run as a caller drives it: the execution adapter's own surface, and the
 * three things its CLOCK answers — whether it is playing, and how to stop and
 * start it — plus the seed the run is comparable by.
 */
export interface PhaserRun extends ExecutionAdapter {
  /** How many rounds the engine has played. */
  roundsPlayed: () => IntegerText
  /** Whether the engine's own loop is advancing this run. */
  playing: () => boolean
  /** Stops the engine's clock where it stands. */
  pause: () => void
  /** Lets the engine's own clock run the run again. */
  resume: () => void
  /** The seed the run's random source started at. */
  readonly seed: number
}

/**
 * A Phaser game as an execution adapter: Phaser's own clock plays the rounds,
 * `advance` plays them by count while it is paused, and the readings reach the
 * model only through `commit`.
 */
export async function phaserExecution(given: {
  model: ModelView
  /** The run these observations belong to. */
  run: Pick<RunRef, 'id'> & Partial<Pick<RunRef, 'source' | 'parent'>>
  /** What each definition is to the engine; an object of any other is refused. */
  bindings: Record<string, GameBinding>
  /** The toy's own rules: one round of them. */
  rules: GameRules
  /** The seed the run's random source starts at. Default: 1. */
  seed?: number
  /** How much of the engine's clock is one round, in milliseconds. Default: 250. */
  periodMs?: number
  /** Which of Phaser's renderers: `AUTO`/`CANVAS`/`WEBGL` on a page, `HEADLESS` where there are no pixels. */
  renderer?: PhaserKind
  /** Opens with the engine's clock asleep, so a caller steps it by count. Default: false. */
  paused?: boolean
  /**
   * Told every observation the engine makes, in order. A page uses it to keep
   * the model up with the run (`commit`), so what a person sees is the model and
   * not a second copy of the run.
   */
  onSample?: (sample: Sample) => void
  /** The Phaser module, when the host already has one. Default: loaded here. */
  phaser?: PhaserNamespace
}): Promise<PhaserRun> {
  const seed = given.seed ?? 1
  const periodMs = given.periodMs ?? 250
  if (!(periodMs > 0) || !Number.isFinite(periodMs))
    throw refuse(
      'invalid-argument',
      `A round is a positive length of the engine's clock; ${periodMs} ms is not.`,
      { periodMs },
    )
  const run: RunRef = {
    schema: ARTIFACT_RUNTIME_SCHEMA,
    id: given.run.id,
    ...(given.run.source && { source: given.run.source }),
    ...(given.run.parent && { parent: given.run.parent }),
    engine: PHASER_GAME_ENGINE,
    // The seed is the run's input schedule: two runs are compared by it.
    inputs: { seed: await digestOf({ seed }) },
    domains: [PHASER_GAME_DOMAIN],
    axes: { [PHASER_GAME_DOMAIN]: phaserGameAxis(periodMs) },
    // One seeded source, one engine version, one declared cadence: the run is
    // reproduced from those, which is what `deterministic` claims.
    reproducibility: 'deterministic',
  }
  return PhaserGame.open({
    model: given.model,
    run,
    bindings: given.bindings,
    rules: given.rules,
    seed,
    periodMs,
    renderer: given.renderer ?? 'AUTO',
    paused: given.paused ?? false,
    ...(given.onSample && { onSample: given.onSample }),
    ...(given.phaser && { phaser: given.phaser }),
  })
}
