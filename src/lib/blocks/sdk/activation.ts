// SOURCING: none: the boundary at which a staged edit is activated against a
// runtime that kept running (SPEC 5.3/5.4, TR-08, AC-08). It draws on three
// owners and adds no fourth: the basis of an edit is `prepared.ts`'s — the
// construction revision it was prepared at, its `conflictOf`, its
// `applyPrepared` through the one validated path, and its `forkRun` for the
// branch record a fork writes — and the input an intervention applies is the
// runtime's own `Intervention`.
//
// What it adds is only what none of those answers. A runtime keeps moving while
// an edit is staged: a person selects something, the run advances, a timer
// fires. When the edit is activated, this says which basis the running runtime
// continues on and proves what it kept; a callback the retired runtime still
// holds cannot reach its successor; and an input handed over at the boundary
// lands in one run, once.
//
// It is a seam, not an engine. `RuntimePort` is four members a runtime already
// has — `RunCoordinator` answers all four today (`run`, `observations`,
// `interventions`, `apply`), and an adapter's world or the shell answers them the
// same way — so one boundary moves any runtime kind, and nothing here names one.
import type { IntegerText, ObservationRef, RunRef } from '@theorem/runtime'
import type { Intervention } from './adapters/contract'
import type { Construction } from './construction'
import { applyPrepared, conflictOf, forkRun } from './prepared'
import type { Conflict, PreparedEdit, PreparedOutcome } from './prepared'
import { refuse } from './refusal'
import type { ObjectRef } from './types'

/**
 * What an activation moves: one running runtime, as the members the boundary
 * reads and the one it asks it to do. Structural on purpose — a runtime that
 * answers these is moved by this code without an adapter of its own, and nothing
 * here names an engine.
 */
export interface RuntimePort {
  /** The run it is driving now: the original, or the newest branch. */
  readonly run: RunRef
  /** Every moment it has sampled, oldest first. */
  observations: () => ReadonlyArray<{ at: ObservationRef }>
  /** Every input it has recorded, in order: the run's own history. */
  interventions: () => ReadonlyArray<Intervention>
  /** Applies one input inside the run at the moment it stands. */
  apply: (object: ObjectRef, input: unknown) => Promise<Intervention>
}

/** What a boundary opened at: the basis a staged edit is resolved against. */
export interface ActivationBasis {
  /** The construction revision the preparation was made against. */
  revision: IntegerText
  /** The run the runtime was driving when the boundary opened. */
  run: RunRef
  /** The moment it stood at then, when it had sampled one. */
  at?: ObservationRef
}

/** What a runtime kept across the boundary. */
export interface Preserved {
  /** The construction revision it continues on. */
  revision: IntegerText
  /** The run it keeps driving: the same run when preserved, the branch when forked. */
  run: RunRef
  /** The moment it stands at, when it has sampled one: what a branch forks at. */
  at?: ObservationRef
  /** How many moments the run recorded: a restart would lose them, this did not. */
  observations: IntegerText
  /** How many inputs the run recorded: nothing applied is dropped or reapplied. */
  interventions: IntegerText
}

/**
 * A callback a runtime still holds — a queued input, a debounced commit, a timer.
 * It belongs to the runtime generation it was issued against, so the boundary can
 * refuse it by name once that runtime is retired.
 */
export interface Held {
  /** Its own name: what a refusal says was stale. */
  readonly name: string
  /** The generation it was issued against, which is the runtime that holds it. */
  readonly generation: IntegerText
  /** Whether the runtime that issued it is still the one in force. */
  readonly live: boolean
  /**
   * Runs what the callback would do, or refuses it once its runtime was retired:
   * the act is never called, so nothing reaches the successor through it.
   */
  run: <T>(act: () => T | Promise<T>) => Promise<T>
}

/** One input handed over at the boundary: the intervention effect, named. */
export interface BoundaryInput {
  /** Its own name: how the same input handed over twice is recognised. */
  name: string
  /** The object it names, as the operation's request names it. */
  object: ObjectRef
  /** What is applied, in the operation's own argument shape. */
  input: unknown
}

/** What activating a staged edit at the boundary answered. */
export type ActivationOutcome =
  | {
      /** The runtime keeps its basis: the same run, further on. Nothing restarted. */
      migration: 'preserved'
      /** What it kept across the boundary, as it stood at the crossing. */
      preserved: Preserved
      /**
       * What the staged edit did, when one was staged: applied whole, or
       * superseded by a change that arrived between the check and the act — in
       * which case the runtime is still preserved and the edit is answered by
       * `prepared.ts`'s own conflict, whose alternatives are `retry` and `fork`.
       */
      prepared?: PreparedOutcome
    }
  | {
      /** The scene moved under the edit: the successor is an explicit branch. */
      migration: 'forked'
      /** The branch record: a run whose `parent` names the run and the moment. */
      branch: RunRef
      /** The construction revision the preparation named, and the one in force. */
      moved: { from: IntegerText; to: IntegerText }
      /** Every change that moved under the edit, when a prepared edit was staged. */
      conflict?: Conflict
      /** What the retired runtime still holds: it keeps every moment it recorded. */
      retired: Preserved
    }

/** What an activation is opened with. */
export interface ActivationOptions {
  /** The scene the staged edit is resolved against: its revision is the basis. */
  construction: Construction
  /** The runtime being moved: the one in force until the boundary is crossed. */
  runtime: RuntimePort
  /** The prepared edit being resolved, when one is staged. */
  prepared?: PreparedEdit
  /**
   * The construction revision the preparation was made against, when no prepared
   * edit is staged (a strategy change). Defaults to the prepared edit's own `at`,
   * and then to the construction's revision now.
   */
  basis?: IntegerText
  /**
   * What a fork of this runtime carries and its own branch name, when a fork is
   * the answer. Said once here because a caller cannot know which answer it will
   * get; a fork that has to happen without them is refused, never named by this
   * module on the caller's behalf.
   */
  fork?: { change: string; branch: string }
}

/**
 * One boundary: a staged edit, and the running runtime it is activated against.
 *
 * The decision, and why it is this one. While the edit still names what is here
 * — `conflictOf` finds nothing, which is the basis rule `prepared.ts` already
 * states: the construction revision plus the identities the edit names — nothing
 * in the model moved, and a presentation change or a run advancing is not a
 * change to what the edit does. So the runtime is PRESERVED: the same run, every
 * moment it recorded, the moment it stands at, and the edit lands through the one
 * validated path. Once the model has moved, the edit names a scene that is no
 * longer here, so the successor is an EXPLICIT FORK: a branch whose `parent`
 * names the run and the moment it forked at, and nothing of the edit is applied
 * in place. A migration that cannot name the moment it forks at, or has no branch
 * words, is refused with the run, the revision and the moment it has — never
 * restarted in place, never dropped.
 *
 * "Retire" here is the runtime generation, not `Construction.retire`, which
 * takes an object identity out of the scene.
 */
export class Activation {
  private readonly construction: Construction
  private readonly opening: RuntimePort
  private readonly prepared: PreparedEdit | undefined
  private readonly forkWords: { change: string; branch: string } | undefined
  private readonly opened: ActivationBasis
  /** The runtime in force once the boundary is crossed; none until then. */
  private successor: RuntimePort | undefined
  /** What the crossing recorded, once it happened: a boundary is crossed once. */
  private crossedAt:
    { revision: IntegerText; branch?: RunRef; retired: Preserved } | undefined
  /** The crossing in progress, when one is. */
  private crossing: Promise<ActivationOutcome> | undefined
  /** Inputs whose landing is in flight: a crossing waits for them. */
  private readonly landing = new Set<Promise<unknown>>()
  /** Every input applied through the boundary, by its own name and where it landed. */
  private readonly counted = new Map<
    string,
    { runId: string; at: ObservationRef } | 'landing'
  >()

  constructor(given: ActivationOptions) {
    this.construction = given.construction
    this.opening = given.runtime
    this.prepared = given.prepared
    this.forkWords = given.fork
    const revision =
      given.basis ?? given.prepared?.at ?? given.construction.revision
    const at = given.runtime.observations().at(-1)?.at
    this.opened = {
      revision,
      run: structuredClone(given.runtime.run),
      ...(at && { at: structuredClone(at) }),
    }
  }

  /** The basis this boundary opened at: what the edit was resolved against. */
  get basis(): ActivationBasis {
    return structuredClone(this.opened)
  }

  /**
   * Issues a ticket for one callback the runtime in force holds, so that a
   * callback outliving its runtime is refused by name rather than applied.
   */
  hold(name: string): Held {
    if (!name)
      throw refuse(
        'callback-unnamed',
        'A held callback names itself: a refusal says which one was stale.',
      )
    const activation = this
    const generation = this.generation
    return {
      name,
      generation,
      get live() {
        return generation === activation.generation
      },
      async run<T>(act: () => T | Promise<T>): Promise<T> {
        if (generation === activation.generation) return act()
        throw refuse(
          'stale-callback',
          `${name} belongs to the runtime retired at revision ${activation.crossedAt?.revision ?? 'the boundary'}; it is not applied to the one in force.`,
          {
            callback: name,
            generation,
            runId: activation.opening.run.id,
            ...(activation.crossedAt && {
              retiredAt: activation.crossedAt.revision,
            }),
            ...(activation.crossedAt?.branch && {
              branch: activation.crossedAt.branch.id,
            }),
          },
        )
      },
    }
  }

  /**
   * Crosses the boundary once: preserves the runtime when the edit still names
   * what is here, forks it explicitly when the model moved, and applies the
   * staged edit only in the first case. `open` is the adapter's own constructor
   * for a branch's world, as `RunCoordinator.seek` takes one.
   */
  async activate(
    given: { open?: (run: RunRef) => Promise<RuntimePort> } = {},
  ): Promise<ActivationOutcome> {
    if (this.crossing) await this.crossing.catch(() => undefined)
    if (this.crossedAt)
      throw refuse(
        'already-activated',
        `This boundary was crossed at revision ${this.crossedAt.revision}; a staged edit is activated once.`,
        {
          revision: this.crossedAt.revision,
          runId: this.crossedAt.retired.run.id,
        },
      )
    const crossing = this.cross(given)
    this.crossing = crossing
    return crossing
  }

  /**
   * Applies one input inside the run in force, once. Before the crossing that is
   * the runtime the edit was staged against; during it the input waits and lands
   * after it, in the successor; after it, only the successor takes inputs — a
   * runtime that was retired never does.
   */
  async intervene(given: BoundaryInput): Promise<Intervention> {
    if (!given.name)
      throw refuse(
        'input-unnamed',
        'An input at the boundary names itself: a second application is recognised by its name, not by its shape.',
      )
    // An input handed over while the boundary is being crossed waits for it: it
    // lands in the successor, or nowhere — never in the run being retired. The
    // wait is before the count, so two of one name handed over during a crossing
    // are still seen as two.
    if (this.crossing) await this.crossing.catch(() => undefined)
    const landed = this.counted.get(given.name)
    if (landed === 'landing')
      throw refuse(
        'already-applied',
        `${given.name} is being applied now; an input at the boundary is counted once.`,
        { name: given.name },
      )
    if (landed)
      throw refuse(
        'already-applied',
        `${given.name} already landed in ${landed.runId} at ${landed.at.index}; an input at the boundary is counted once.`,
        { name: given.name, runId: landed.runId, at: landed.at },
      )
    const runtime =
      this.successor ?? (this.crossedAt ? undefined : this.opening)
    if (!runtime)
      throw refuse(
        'no-successor',
        `This boundary was crossed at revision ${this.crossedAt?.revision ?? '?'} and no runtime drives ${this.crossedAt?.branch?.id ?? 'its successor'}: ${given.name} is not applied to the runtime that was retired.`,
        {
          name: given.name,
          ...(this.crossedAt?.branch && {
            branch: this.crossedAt.branch.id,
          }),
        },
      )
    this.counted.set(given.name, 'landing')
    const landing = (async () => {
      const intervention = await runtime.apply(given.object, given.input)
      this.counted.set(given.name, {
        runId: intervention.at.runId,
        at: structuredClone(intervention.at),
      })
      return intervention
    })()
    this.landing.add(landing)
    try {
      return await landing
    } finally {
      this.landing.delete(landing)
    }
  }

  /** Which generation is in force: the opening runtime's, or its successor's. */
  private get generation(): IntegerText {
    return this.crossedAt ? '1' : '0'
  }

  /** One crossing: the decision, the branch it may write, and the edit it may apply. */
  private async cross(given: {
    open?: (run: RunRef) => Promise<RuntimePort>
  }): Promise<ActivationOutcome> {
    // Every input already handed over lands first: the moment a branch forks at
    // has to include it, and it cannot be in two runs.
    await Promise.allSettled([...this.landing])
    const revision = this.construction.revision
    const conflict = this.prepared
      ? conflictOf(this.prepared, this.construction)
      : undefined
    // The basis rule is `prepared.ts`'s, not a second one: an edit whose conflict
    // is empty still names what is here, and a staged strategy change names the
    // revision alone.
    const moved =
      conflict !== undefined ||
      (!this.prepared && revision !== this.opened.revision)
    const preserved = this.preservedOf(revision)
    if (!moved) {
      this.crossedAt = { revision, retired: preserved }
      this.successor = this.opening
      const prepared = this.prepared
        ? await applyPrepared({
            prepared: this.prepared,
            construction: this.construction,
          })
        : undefined
      return {
        migration: 'preserved',
        preserved,
        ...(prepared && { prepared }),
      }
    }
    if (!preserved.at)
      throw refuse(
        'no-boundary-moment',
        `A fork names the moment it branches from, and ${preserved.run.id} has sampled none: nothing is applied in place.`,
        { runId: preserved.run.id, revision, basis: this.opened.revision },
      )
    if (!this.forkWords)
      throw refuse(
        'no-branch',
        'A fork names what it carries and its own branch, and this boundary was opened without them: nothing is applied in place.',
        { at: preserved.at, revision, basis: this.opened.revision },
      )
    const branch = forkRun({
      from: preserved.run,
      at: preserved.at,
      change: this.forkWords.change,
      branch: this.forkWords.branch,
    })
    const successor = given.open ? await given.open(branch) : undefined
    if (successor && successor.run.id !== branch.id)
      throw refuse(
        'branch-moved',
        `The successor was opened at ${successor.run.id}, and the branch is ${branch.id}: a fork continues in the branch it names.`,
        { branch: branch.id, runId: successor.run.id },
      )
    this.crossedAt = { revision, branch, retired: preserved }
    this.successor = successor
    return {
      migration: 'forked',
      branch,
      moved: { from: this.opened.revision, to: revision },
      ...(conflict && { conflict }),
      retired: preserved,
    }
  }

  /** What the runtime holds now, as the boundary crossed: read, never restarted. */
  private preservedOf(revision: IntegerText): Preserved {
    const observations = this.opening.observations()
    const at = observations.at(-1)?.at
    return {
      revision,
      run: structuredClone(this.opening.run),
      ...(at && { at: structuredClone(at) }),
      observations: String(observations.length),
      interventions: String(this.opening.interventions().length),
    }
  }
}
