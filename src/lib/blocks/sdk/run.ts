// SOURCING: none: the run a person watches and steers (AC-07, TR-07). An
// `ExecutionAdapter` owns a world that advances, samples and resumes; this is the
// small vocabulary over it that a page, a test or an agent needs to say four
// things — how many declared steps a run has taken, where it stands now, "stop
// there", and "go back to that moment and try something else".
//
// It adds no authority. The step count is the newest observation's own `time`, in
// the run's own domain, so drawing the run never moves it and a dropped frame
// cannot lose a step. A seek is `forkRun` — `artifact-runtime`'s own branch record,
// a run whose `parent` names the run and the moment it forked at — and it resumes
// in a world of its own, so the run it forked from keeps every moment it recorded.
// The checkpoints it can retain are the adapters' own bytes with their references;
// nothing here is a second history, clock or store.
import type {
  EngineRef,
  IntegerText,
  ObservationRef,
  RunRef,
} from '@theorem/runtime'
import type {
  Checkpoint,
  ExecutionAdapter,
  Intervention,
  ModelView,
  Sample,
} from './adapters/contract'
import { keeps, requireCapability } from './adapters/contract'
import { forkRun } from './prepared'
import { refuse } from './refusal'
import type { ObjectRef } from './types'

/** Decimal integer text, which is how every count, index and time is written. */
const COUNT = /^\d+$/

const countOf = (text: IntegerText): bigint => {
  if (!COUNT.test(text))
    throw refuse(
      'invalid-interval',
      `${text} is not a count: a count is decimal integer text, never a number.`,
      { count: text },
    )
  return BigInt(text)
}

/** What this coordinator was given: the world, and how to open one for a branch. */
export interface RunOptions {
  /** The world being watched and steered. */
  adapter: ExecutionAdapter
  /** What a checkpoint is taken of: the construction's read side, and nothing that writes. */
  model: ModelView
  /**
   * Opens a world over a branch's run. A seek is a new run, so it resumes in a
   * world of its own rather than rewinding the one that recorded a future; this
   * is the adapter's own constructor, given the run to open (as `rapier.ts`
   * takes one), so a branch is as real as the run it forked from.
   */
  open?: (run: RunRef) => Promise<ExecutionAdapter>
}

/**
 * What a provider can actually do, read from its own claims (TR-09: an unclaimed
 * capability is unsupported). A provider without `seek` offers `restart`: the
 * playback it really has, rather than a rewind it would silently fake.
 */
export interface RunSupport {
  /** It advances by counts. */
  step: boolean
  /** An input can be applied inside the run. */
  input: boolean
  /** It can be put back where it was bound. */
  restart: boolean
  /** It can capture a coherent state to resume from. */
  checkpoint: boolean
  /** It can be put back at an earlier moment: by `restore` or by `replay`. */
  seek: boolean
  /** It reproduces a stretch of its own recorded run. */
  replay: boolean
}

/** What a seek answered: the branch, and where it stands. */
export interface Continuation {
  /** The branch's run: its `parent` names the run and the moment it forked at. */
  run: RunRef
  /** What the branch's world shows at that moment, re-sampled from the restored world. */
  at: Sample
  /** The world the branch continues in: what this coordinator now drives. */
  adapter: ExecutionAdapter
}

/** What a seek is for, and where it resumes from. */
export interface SeekOptions {
  /** What the branch is for, in a sentence: the edit or input it carries. */
  change: string
  /** Its own name, under the run it forked from. */
  branch: string
  /**
   * The checkpoint the moment was taken at, when the caller holds it (an artifact
   * store's). Used by the restore path; left out, the coordinator uses the one it
   * took at that moment. A replay seek needs none.
   */
  checkpoint?: Checkpoint
}

/**
 * One run, watched and steered. It advances by declared discrete steps, stops at
 * a declared count, and seeks by branching: every world it has driven is kept, so
 * a fork never costs the future the run it forked from already recorded.
 */
export class RunCoordinator {
  private readonly worlds: Array<ExecutionAdapter>
  /** The checkpoints this page took, by the moment they name: the adapter's bytes. */
  private readonly held = new Map<string, Checkpoint>()
  private disposed = false

  constructor(private readonly options: RunOptions) {
    this.worlds = [options.adapter]
  }

  /** The run this coordinator is driving now: the original, or the newest branch. */
  get run(): RunRef {
    return this.current.run
  }

  /** The world it is driving now. */
  get adapter(): ExecutionAdapter {
    return this.current
  }

  get engine(): EngineRef {
    return this.current.engine
  }

  /**
   * The run's declared step count: its newest observation's `time`, in the run's
   * own domain. Not the number of observations (one is sampled per advance) and
   * not the number of times anything was drawn.
   */
  get steps(): IntegerText {
    return this.latest()?.at.time ?? '0'
  }

  /** The moment the run stands at, or nothing before it has sampled one. */
  latest(): Sample | undefined {
    return this.current.observations().at(-1)
  }

  observations(): ReadonlyArray<Sample> {
    return this.current.observations()
  }

  interventions(): ReadonlyArray<Intervention> {
    return this.current.interventions()
  }

  /** What this run's provider keeps, said before a caller asks for it. */
  supported(): RunSupport {
    const engine = this.engine
    return {
      step: keeps(engine, 'step'),
      input: keeps(engine, 'schedule-input'),
      restart: keeps(engine, 'reset'),
      checkpoint: keeps(engine, 'checkpoint'),
      seek: keeps(engine, 'restore') || keeps(engine, 'replay'),
      replay: keeps(engine, 'replay'),
    }
  }

  /**
   * Every world this coordinator has driven, oldest first, with the moments each
   * recorded. The observations are the adapters' own, read now: a branch that
   * left a world behind left its record where it was.
   */
  generations(): ReadonlyArray<{
    run: RunRef
    observations: ReadonlyArray<Sample>
  }> {
    return this.worlds.map((world) => ({
      run: world.run,
      observations: world.observations(),
    }))
  }

  /**
   * Advances the run by `count` declared steps of its own domain and answers the
   * moment it reached. This is the only thing that moves a run: drawing it, asking
   * its count or reading its observations are reads.
   */
  async step(count: IntegerText = '1'): Promise<Sample> {
    requireCapability(this.engine, 'step')
    if (countOf(count) < 1n)
      throw refuse(
        'invalid-interval',
        `One advance is at least one step; ${count} is not.`,
        { count },
      )
    return this.current.advance(count)
  }

  /** Applies an input inside the run at the moment it now stands. */
  async apply(object: ObjectRef, input: unknown): Promise<Intervention> {
    requireCapability(this.engine, 'schedule-input')
    return this.current.intervene(object, input)
  }

  /**
   * Advances to exactly `at` counts and stops there — no observation sampled past
   * it, and none at all when the run already stands there. A count already behind
   * the run is refused: going back is a `seek` or a `restart`, never a step.
   */
  async stop(at: IntegerText): Promise<Sample> {
    const target = countOf(at)
    const here = this.latest()
    if (!here)
      throw refuse(
        'no-observation',
        'A run stops at a moment, and this one has sampled none.',
      )
    const now = countOf(here.at.time)
    if (target < now)
      throw refuse(
        'past-the-moment',
        `The run is at ${here.at.time}; ${at} is behind it. Going back is a seek or a restart.`,
        { at, time: here.at.time },
      )
    if (target === now) return here
    const reached = await this.step(String(target - now))
    if (reached.at.time !== at)
      throw refuse(
        'missed-the-moment',
        `Stepping ${target - now} from ${here.at.time} reached ${reached.at.time}, not ${at}.`,
        { at, time: reached.at.time },
      )
    return reached
  }

  /** Captures the moment the run stands at, and keeps it for a later seek. */
  async capture(): Promise<Checkpoint> {
    requireCapability(this.engine, 'checkpoint')
    const checkpoint = await this.current.capture(this.options.model)
    this.held.set(momentOf(checkpoint.ref), checkpoint)
    return checkpoint
  }

  /**
   * Puts the world back where it was bound (the one rewind a provider without
   * `restore` or `replay` still keeps) and answers where it starts again.
   */
  async restart(): Promise<Sample> {
    requireCapability(this.engine, 'reset')
    return this.current.reset()
  }

  /**
   * Seeks to a moment this coordinator recorded: a new run whose `parent` names the
   * run and the moment it forked at, resumed from that moment's checkpoint when the
   * provider can restore one, or by replaying the run's own recorded inputs when it
   * can only replay. The run it forked from is not touched, and keeps every moment
   * it recorded.
   */
  async seek(at: ObservationRef, given: SeekOptions): Promise<Continuation> {
    const from = this.worlds.find((world) => world.run.id === at.runId)
    if (!from)
      throw refuse(
        'unknown-run',
        `This coordinator has not driven ${at.runId}; it has ${this.worlds.map((world) => world.run.id).join(', ') || 'none'}.`,
        { runId: at.runId },
      )
    const recorded = from
      .observations()
      .find((sample) => sample.at.index === at.index)
    if (!recorded)
      throw refuse(
        'unknown-observation',
        `${at.runId} has no observation ${at.index}; it has ${from.observations().length}.`,
        { at },
      )
    const open = this.options.open
    if (!open)
      throw refuse(
        'no-engine-factory',
        'A seek resumes in a world of its own, and this coordinator was given no way to open one.',
      )
    const restore = keeps(from.engine, 'restore')
    const replay = keeps(from.engine, 'replay')
    if (!restore && !replay)
      throw refuse(
        'unsupported-capability',
        `${from.engine.kind} cannot seek: it keeps ${from.engine.capabilities.join(', ') || 'none'}, and a seek needs restore or replay.`,
        { capability: 'restore', keeps: [...from.engine.capabilities] },
      )
    const checkpoint = restore
      ? (given.checkpoint ?? this.held.get(momentOf(at)))
      : undefined
    if (restore && !checkpoint)
      throw refuse(
        'no-checkpoint',
        `Seeking to ${at.runId} at ${at.index} needs a checkpoint taken at that moment: no rewind without one.`,
        { at },
      )
    if (checkpoint && momentOf(checkpoint.ref) !== momentOf(at))
      throw refuse(
        'checkpoint-moment',
        `This checkpoint names ${checkpoint.ref.runId} at ${checkpoint.ref.index}, and the branch says ${at.runId} at ${at.index}.`,
        { at, checkpoint: momentOf(checkpoint.ref) },
      )

    const run = forkRun({
      from: from.run,
      at: structuredClone(at),
      change: given.change,
      branch: given.branch,
    })
    const branch = await open(run)
    let sample: Sample
    try {
      sample = checkpoint
        ? await branch.restore(checkpoint)
        : await this.replay(from, at, branch)
    } catch (error) {
      branch.dispose()
      throw error
    }
    // What the branch shows must be the moment the original recorded: the same
    // index, time and state digest. A seek that lands somewhere else is refused,
    // not renamed — the branch record would otherwise name a moment it is not at.
    if (
      sample.at.index !== at.index ||
      sample.at.time !== at.time ||
      sample.at.stateDigest !== at.stateDigest
    ) {
      branch.dispose()
      throw refuse(
        'checkpoint-mismatch',
        `The branch shows ${sample.at.runId} at ${sample.at.index} time ${sample.at.time}, ${sample.at.stateDigest}; the original recorded ${at.index} time ${at.time}, ${at.stateDigest}.`,
        { at: sample.at, expected: at },
      )
    }
    this.worlds.push(branch)
    return { run, at: sample, adapter: branch }
  }

  /** Stops every world it opened. Call it once, when the page is done with the run. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const world of this.worlds) world.dispose()
    this.held.clear()
  }

  private get current(): ExecutionAdapter {
    return this.worlds[this.worlds.length - 1]!
  }

  /**
   * Reproduces a stretch of a run in another world, from the run's own record: each
   * recorded input is applied again at the index it was applied at, and the counts
   * between one observation and the next are stepped. It is the one seek a provider
   * that keeps `replay` but not `restore` can honestly make — and the digest check
   * in `seek` is what says whether it reproduced.
   */
  private async replay(
    from: ExecutionAdapter,
    at: ObservationRef,
    branch: ExecutionAdapter,
  ): Promise<Sample> {
    const applied = from.interventions()
    const target = countOf(at.index)
    let time = '0'
    for (const recorded of from.observations()) {
      const index = countOf(recorded.at.index)
      // The world opened at the first moment already; from here on only the counts
      // between moments are stepped, and the run's own time is what they are
      // measured in — a world that opened mid-run starts from its own time, not 0.
      if (index === 0n) {
        time = recorded.at.time
        continue
      }
      if (index > target) break
      const input = applied.find((one) => one.at.index === recorded.at.index)
      if (input) await branch.intervene(input.object, input.input)
      else {
        const delta = countOf(recorded.at.time) - countOf(time)
        if (delta > 0n) await branch.advance(String(delta))
      }
      time = recorded.at.time
    }
    const landed = branch.observations().at(-1)
    if (!landed || landed.at.index !== at.index)
      throw refuse(
        'replay-diverged',
        `Replaying to ${at.index} reached ${landed?.at.index ?? 'nothing'}.`,
        { at, reached: landed?.at.index },
      )
    return landed
  }
}

/** The moment a checkpoint or an observation names, run and index together: how one is found again. */
const momentOf = (ref: { runId: string; index: IntegerText }): string =>
  `${ref.runId}#${ref.index}`
