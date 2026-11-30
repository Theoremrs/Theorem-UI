// IMP-COR-015: participation and intervention commands are explicit. A pause
// during an atomic native effect is pending until the effect settles, then
// held, and the completed effect is kept and recoverable. Cancel applies the
// owner's child policy. Stopping a run preserves responsibility for its work;
// only an explicit abandon releases it, as its own work-owner transition with a
// recorded actor. Nothing the control shows promises an instant reversal.
//
// The owners below are TypeScript stand-ins for the Rust owners
// (agent-runtime `host::intervention`, harness-core `work_graph`), which have
// their own integration tests under the same AT ids. What this file proves is
// the UI half: the reader refuses what no owner could have produced, the
// projection says what the owner reported, and a control offers only what is
// supported. Every refusal below has a positive control: the same flow, with
// the fault removed, is accepted.
import { describe, expect, test } from 'bun:test'
import {
  CONSEQUENCE_TABLE,
  authorityFor,
  consequenceLines,
  consequencesOf,
  offeredBoundaries,
  offersFor,
  participationProblem,
  projectDelivery,
  projectStatus,
  readParticipationCommand,
  readParticipationStatus,
  requestFor,
} from '../../theorem/work-participation'
import type {
  CommandKind,
  CommandOffer,
  CommandTarget,
  DeliveryStatus,
  DeliveryView,
  EffectStatus,
  ParticipationCommand,
  ParticipationStatus,
  TargetKind,
} from '../../theorem/work-participation'

// ── Stand-in owners ─────────────────────────────────────────────────────────

/** What the owner puts on the wire for each outcome, written out here and not taken from the UI's table. */
const NOTHING_DONE = {
  step: 'unchanged',
  children: 'unchanged',
  assignment: 'preserved',
  durableState: 'retained',
}
const HELD = { ...NOTHING_DONE, step: 'held_at_boundary' }
const STOPPED = { ...NOTHING_DONE, step: 'ends_at_boundary' }
const CANCELLED = {
  ...NOTHING_DONE,
  step: 'ends_at_boundary',
  children: 'policy_applied',
}
const DECLINED = { ...NOTHING_DONE, step: 'not_dispatched' }
const RELEASED = {
  step: 'unchanged',
  children: 'unchanged',
  assignment: 'released',
  durableState: 'responsibility_released',
}

type Json = Record<string, unknown>
type ChildPolicy = 'cancel_with_parent' | 'leave_running'

/** Everything crosses the wire as JSON, and the reader sees only that. */
const overWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

function read(value: unknown): ParticipationCommand {
  const parsed = readParticipationCommand(value)
  if (!parsed)
    throw new Error('the owner produced a command the reader refuses')
  return parsed
}

function readStatus(value: unknown): ParticipationStatus {
  const parsed = readParticipationStatus(value)
  if (!parsed) throw new Error('the owner produced a status the reader refuses')
  return parsed
}

/**
 * Owns the work item. It records every responsibility transition it makes, so
 * "stopping released nothing" is a recorded absence and the abandon in the same
 * file is the positive case the recorder demonstrably sees.
 */
class FixtureWorkOwner {
  responsible: string | undefined
  readonly transitions: Array<{
    change: 'assigned' | 'abandoned'
    actor: string
  }> = []
  readonly runExits: string[] = []

  assign(assignee: string, by: string): void {
    this.responsible = assignee
    this.transitions.push({ change: 'assigned', actor: by })
  }

  /** The run owner reports how the run ended. This is not a responsibility change. */
  recordRunExit(exit: 'stopped' | 'cancelled'): void {
    this.runExits.push(exit)
  }

  abandon(request: ParticipationCommand, actor: string): unknown {
    if (this.responsible === undefined) {
      return overWire({
        ...request,
        settlement: {
          actor,
          delivery: 'refused',
          consequences: NOTHING_DONE,
          refusal: 'participation_refused',
        },
      })
    }
    this.responsible = undefined
    this.transitions.push({ change: 'abandoned', actor })
    return overWire({
      ...request,
      settlement: { actor, delivery: 'abandoned', consequences: RELEASED },
    })
  }
}

/**
 * Owns the run. A native effect is atomic: once started it finishes, and a
 * pause that arrives meanwhile waits for it. The document holds what completed
 * effects wrote; the receipts are what a restart would recover by effect id.
 */
class FixtureRunOwner {
  phase: 'active' | 'held' | 'stopped' | 'cancelled' = 'active'
  readonly document = new Map<string, string>()
  readonly receipts = new Map<string, EffectStatus>()
  readonly dispatched: string[] = []
  children: Array<{ runId: string; charge: string; disposition: string }>

  private inFlight: { id: string; key: string; value: string } | undefined
  private waiting: ParticipationCommand[] = []
  private last: { effectId: string; status: EffectStatus } | undefined
  private uncertain: string[] = []
  private declined: string[] = []
  private heldCalls = 0
  private uncertainCalls = 0
  private readonly latest = new Map<string, unknown>()

  constructor(
    readonly runId: string,
    private readonly work: FixtureWorkOwner,
    private readonly policy: ChildPolicy = 'cancel_with_parent',
    children: string[] = [],
    readonly actor = 'travis',
  ) {
    this.children = children.map((id) => ({
      runId: id,
      charge: 'open',
      disposition: 'continuing',
    }))
  }

  /** The dispatch gate. Returns the refusal code, or undefined when the effect started. */
  dispatch(
    effectId: string,
    key = 'title',
    value = 'edited',
  ): string | undefined {
    if (this.inFlight) throw new Error('the fixture runs one effect at a time')
    if (this.phase === 'held') return 'run_held'
    if (this.phase === 'stopped') return 'run_stopped'
    if (this.phase === 'cancelled') return 'run_cancelled'
    if (this.declined.includes(effectId)) return 'step_declined'
    this.dispatched.push(effectId)
    this.inFlight = { id: effectId, key, value }
    this.heldCalls += 1
    return undefined
  }

  /** The in-flight effect ends; every command that was waiting on it settles. */
  finishEffect(outcome: EffectStatus): unknown[] {
    const flight = this.inFlight
    if (!flight) throw new Error('no effect is in flight')
    this.inFlight = undefined
    if (outcome === 'completed') this.document.set(flight.key, flight.value)
    this.receipts.set(flight.id, outcome)
    this.last = { effectId: flight.id, status: outcome }
    if (outcome === 'unknown') {
      this.uncertain.push(flight.id)
      this.uncertainCalls += 1
    }
    const waiting = this.waiting
    this.waiting = []
    return waiting.map((request) => this.settle(request))
  }

  /** What a restart finds for an effect, by the id it was dispatched under. */
  recover(effectId: string): EffectStatus | undefined {
    return this.receipts.get(effectId)
  }

  release(): void {
    if (this.phase === 'held') this.phase = 'active'
  }

  request(request: ParticipationCommand): unknown {
    if (request.requestedBoundary === 'immediate')
      return this.refuse(request, 'participation_boundary_unsupported')
    if (this.phase === 'cancelled')
      return this.refuse(request, 'participation_refused')
    if (this.inFlight && request.command !== 'decline') {
      this.waiting.push(request)
      return this.keep(request, {
        actor: this.actor,
        delivery: 'pending',
        inFlightEffect: this.inFlight.id,
        lastEffect: this.last,
        consequences: NOTHING_DONE,
      })
    }
    return this.settle(request)
  }

  status(): unknown {
    const filled = <T>(list: T[]): T[] | undefined =>
      list.length > 0 ? list : undefined
    return overWire({
      runId: this.runId,
      phase: this.phase,
      supportedBoundaries: ['after_current_effect'],
      declinedSteps: filled(this.declined),
      lastEffect: this.last,
      uncertainEffects: filled(this.uncertain),
      children: filled(this.children),
      budget: this.budget(),
      pending: filled(this.waiting.map((request) => request.commandId)),
      commands: filled([...this.latest.values()]),
    })
  }

  private settle(request: ParticipationCommand): unknown {
    switch (request.command) {
      case 'pause':
        this.phase = 'held'
        return this.settled(request, 'held', HELD)
      case 'stop':
        this.phase = 'stopped'
        this.work.recordRunExit('stopped')
        return this.settled(request, 'stopped', STOPPED)
      case 'cancel':
        this.phase = 'cancelled'
        if (this.policy === 'cancel_with_parent')
          this.children = this.children.map((child) => ({
            ...child,
            disposition: 'cancel_propagating',
          }))
        this.work.recordRunExit('cancelled')
        return this.settled(request, 'cancelled', CANCELLED)
      case 'decline':
        this.declined.push(request.target.id)
        return this.settled(request, 'declined', DECLINED)
      default:
        // Releasing responsibility is the work owner's command, never the run's.
        return this.refuse(request, 'participation_unsupported')
    }
  }

  private settled(
    request: ParticipationCommand,
    delivery: DeliveryStatus,
    consequences: Json,
  ) {
    return this.keep(request, {
      actor: this.actor,
      delivery,
      lastEffect: this.last,
      consequences,
      children: this.children.length > 0 ? this.children : undefined,
      budget: this.budget(),
      uncertainEffects: this.uncertain.length > 0 ? this.uncertain : undefined,
    })
  }

  private refuse(request: ParticipationCommand, refusal: string): unknown {
    return this.keep(request, {
      actor: this.actor,
      delivery: 'refused',
      consequences: NOTHING_DONE,
      refusal,
    })
  }

  private keep(request: ParticipationCommand, settlement: Json): unknown {
    const wire = overWire({ ...request, settlement })
    this.latest.set(request.commandId, wire)
    return wire
  }

  private budget(): Json {
    const open = this.children
      .filter((child) => child.charge === 'open')
      .map((c) => c.runId)
    const ended = this.phase === 'stopped' || this.phase === 'cancelled'
    return {
      phase: ended
        ? open.length > 0
          ? 'awaiting_children'
          : 'closed'
        : 'open',
      held: { hostCalls: this.heldCalls },
      released: {},
      uncertain:
        this.uncertainCalls > 0 ? { hostCalls: this.uncertainCalls } : {},
      openChildren: ended && open.length > 0 ? open : undefined,
    }
  }
}

const RUN: CommandTarget = { kind: 'run', id: 'run-1' }
const WORK_ITEM: CommandTarget = { kind: 'work_item', id: 'implement-export' }

function offerFor(
  target: CommandTarget,
  command: CommandKind,
  status?: ParticipationStatus,
) {
  const offer = offersFor(target, status).find(
    (entry) => entry.command === command,
  )
  if (!offer) throw new Error(`no ${command} offer at ${target.kind}`)
  return offer
}

function requestOf(
  offer: CommandOffer,
  commandId: string,
): ParticipationCommand {
  const request = requestFor(offer, commandId)
  if (!request) throw new Error('the offer could not be turned into a request')
  return request
}

/** The text a person reads for a view. Ids belong to `details` only. */
function primaryText(view: DeliveryView): string[] {
  return [
    view.headline,
    view.detail,
    ...view.consequences,
    ...view.children.map((child) => child.text),
    ...(view.budget ? [view.budget] : []),
  ]
}

/** Words that would promise a reversal or an instant effect. */
const REVERSAL_WORDING =
  /\b(undo|undone|revert(ed)?|roll(ed)?[- ]?back|instant(ly)?|immediate(ly)?)\b/i

// ── AT-COR-015-01 ───────────────────────────────────────────────────────────

describe('AT-COR-015-01: pause and cancel are explicit at a boundary', () => {
  test('a pause during an atomic edit is pending, then held; the completed edit is kept and recoverable', () => {
    const work = new FixtureWorkOwner()
    const run = new FixtureRunOwner('run-1', work)
    expect(
      run.dispatch('effect-edit-1', 'title', 'Quarterly report'),
    ).toBeUndefined()

    const before = readStatus(run.status())
    const pause = requestOf(offerFor(RUN, 'pause', before), 'cmd-pause-1')
    expect(pause.requestedBoundary).toBe('after_current_effect')

    // The edit is mid-flight: the pause is pending and names what it waits on.
    const pending = projectDelivery(read(run.request(pause)), {
      label: (id) => (id === 'effect-edit-1' ? 'the title edit' : undefined),
    })
    expect(pending.state).toBe('pending')
    expect(pending.headline).toBe('Pause requested')
    expect(pending.waitingOn).toBe('effect-edit-1')
    expect(pending.detail).toContain('Waiting for the title edit to finish')
    expect(pending.consequences).toEqual([])
    expect(pending.lastEffect).toBeUndefined()
    expect(run.document.get('title')).toBeUndefined()
    const mid = projectStatus(readStatus(run.status()))
    expect(mid.phase).toBe('active')
    expect(mid.headline).toBe('Running')
    expect(mid.pending).toEqual(['cmd-pause-1'])

    // The edit completes, then the pause takes hold: held, and the edit is kept.
    const [settledWire] = run.finishEffect('completed')
    const held = projectDelivery(read(settledWire), {
      label: (id) => (id === 'effect-edit-1' ? 'the title edit' : undefined),
    })
    expect(held.state).toBe('held')
    expect(held.waitingOn).toBeUndefined()
    expect(held.lastEffect).toEqual({
      id: 'effect-edit-1',
      status: 'completed',
      kept: true,
    })
    expect(held.detail).toBe(
      'Held after the title edit completed. That step is kept.',
    )
    expect(held.consequences).toEqual([
      'Step: held at the next boundary',
      'Child runs: unchanged',
      'Assignment: stays where it is',
      'Stored work: kept',
    ])
    expect(run.document.get('title')).toBe('Quarterly report')
    expect(run.recover('effect-edit-1')).toBe('completed')
    const after = projectStatus(readStatus(run.status()))
    expect(after.phase).toBe('held')
    expect(after.lastEffect).toEqual({
      id: 'effect-edit-1',
      status: 'completed',
      kept: true,
    })
    expect(after.pending).toEqual([])
  })

  test('a held run takes no new effect, and releasing it dispatches again', () => {
    const run = new FixtureRunOwner('run-1', new FixtureWorkOwner())
    run.dispatch('effect-1')
    run.request(requestOf(offerFor(RUN, 'pause'), 'cmd-pause'))
    run.finishEffect('completed')

    expect(run.dispatch('effect-2')).toBe('run_held')
    expect(run.dispatched).toEqual(['effect-1'])
    // Positive control: the same dispatch is accepted once the hold is released.
    run.release()
    expect(run.dispatch('effect-2')).toBeUndefined()
    expect(run.dispatched).toEqual(['effect-1', 'effect-2'])
  })

  test('pause during an atomic edit, then cancel once it completes: the edit stays and children follow the owner policy', () => {
    for (const [policy, childText] of [
      [
        'cancel_with_parent',
        'takes no new work; its own owner settles what it holds',
      ],
      ['leave_running', 'keeps running'],
    ] as const) {
      const work = new FixtureWorkOwner()
      const run = new FixtureRunOwner('run-1', work, policy, ['child-run-1'])
      run.dispatch('effect-edit-1', 'title', 'Quarterly report')

      const pause = requestOf(
        offerFor(RUN, 'pause', readStatus(run.status())),
        'cmd-pause',
      )
      expect(projectDelivery(read(run.request(pause))).state).toBe('pending')
      const [heldWire] = run.finishEffect('completed')
      expect(projectDelivery(read(heldWire)).state).toBe('held')

      const cancel = requestOf(
        offerFor(RUN, 'cancel', readStatus(run.status())),
        'cmd-cancel',
      )
      const cancelled = projectDelivery(read(run.request(cancel)))
      expect(cancelled.state).toBe('cancelled')
      // The completed edit is retained, and it is still the last acknowledged effect.
      expect(run.document.get('title')).toBe('Quarterly report')
      expect(run.recover('effect-edit-1')).toBe('completed')
      expect(cancelled.lastEffect).toEqual({
        id: 'effect-edit-1',
        status: 'completed',
        kept: true,
      })
      // Future work does not run, and the child follows the owner's policy.
      expect(run.dispatch('effect-later')).toBe('run_cancelled')
      expect(run.dispatched).toEqual(['effect-edit-1'])
      expect(cancelled.children).toEqual([
        { runId: 'child-run-1', text: childText },
      ])
      // The earlier pause is still on record as held, not rewritten by the cancel.
      const status = projectStatus(readStatus(run.status()))
      expect(status.phase).toBe('cancelled')
      expect(status.commands.map((view) => view.state)).toEqual([
        'held',
        'cancelled',
      ])
    }
  })

  test('a held run is not offered a second pause; stop and cancel stay open', () => {
    const run = new FixtureRunOwner('run-1', new FixtureWorkOwner())
    const active = offersFor(RUN, readStatus(run.status())).map(
      (offer) => offer.command,
    )
    expect(active).toEqual(['pause', 'stop', 'cancel'])

    run.request(requestOf(offerFor(RUN, 'pause'), 'cmd-pause'))
    const held = offersFor(RUN, readStatus(run.status())).map(
      (offer) => offer.command,
    )
    expect(held).toEqual(['stop', 'cancel'])

    run.request(
      requestOf(
        offerFor(RUN, 'cancel', readStatus(run.status())),
        'cmd-cancel',
      ),
    )
    expect(offersFor(RUN, readStatus(run.status()))).toEqual([])
  })

  test('cancel applies the owner child policy and the run takes no new effect', () => {
    const outcomes = new Map<ChildPolicy, DeliveryView>()
    for (const policy of ['cancel_with_parent', 'leave_running'] as const) {
      const work = new FixtureWorkOwner()
      const run = new FixtureRunOwner('run-1', work, policy, ['child-run-1'])
      run.dispatch('effect-1')
      run.finishEffect('completed')
      const cancel = requestOf(
        offerFor(RUN, 'cancel', readStatus(run.status())),
        'cmd-cancel',
      )
      const view = projectDelivery(read(run.request(cancel)))
      outcomes.set(policy, view)

      expect(view.state).toBe('cancelled')
      expect(view.headline).toBe('Cancelled')
      expect(view.consequences[1]).toBe("Child runs: follow the owner's policy")
      expect(view.budget).toBe(
        'The run’s budget stays open until its child runs settle.',
      )
      expect(run.dispatch('effect-2')).toBe('run_cancelled')
      expect(run.dispatched).toEqual(['effect-1'])
      expect(work.runExits).toEqual(['cancelled'])
    }
    expect(outcomes.get('cancel_with_parent')?.children).toEqual([
      {
        runId: 'child-run-1',
        text: 'takes no new work; its own owner settles what it holds',
      },
    ])
    // Positive control: the other policy reads differently, so the view reflects the owner.
    expect(outcomes.get('leave_running')?.children).toEqual([
      { runId: 'child-run-1', text: 'keeps running' },
    ])
  })

  test('stop leaves child runs alone; cancel is the command that applies their policy', () => {
    const run = new FixtureRunOwner(
      'run-1',
      new FixtureWorkOwner(),
      'cancel_with_parent',
      ['c-1'],
    )
    const stop = projectDelivery(
      read(
        run.request(
          requestOf(
            offerFor(RUN, 'stop', readStatus(run.status())),
            'cmd-stop',
          ),
        ),
      ),
    )
    expect(stop.state).toBe('stopped')
    expect(stop.consequences[1]).toBe('Child runs: unchanged')
    expect(stop.children).toEqual([{ runId: 'c-1', text: 'keeps running' }])
    // A stopped run can still be cancelled, which then applies the policy.
    const cancel = projectDelivery(
      read(
        run.request(
          requestOf(
            offerFor(RUN, 'cancel', readStatus(run.status())),
            'cmd-cancel',
          ),
        ),
      ),
    )
    expect(cancel.children).toEqual([
      {
        runId: 'c-1',
        text: 'takes no new work; its own owner settles what it holds',
      },
    ])
  })

  test('an immediate boundary is never offered, never requested, and refused when sent', () => {
    const run = new FixtureRunOwner('run-1', new FixtureWorkOwner())
    const status = readStatus(run.status())
    expect(offeredBoundaries(status)).toEqual(['after_current_effect'])

    // An owner that listed `immediate` would still not have it offered.
    const listsImmediate = readStatus({
      ...(run.status() as Json),
      supportedBoundaries: ['after_current_effect', 'immediate'],
    })
    expect(offeredBoundaries(listsImmediate)).toEqual(['after_current_effect'])
    // An owner that supports nothing else leaves a run nothing to offer.
    const onlyImmediate = readStatus({
      ...(run.status() as Json),
      supportedBoundaries: ['immediate'],
    })
    expect(offersFor(RUN, onlyImmediate)).toEqual([])

    // A request for an immediate boundary is not built from an offer.
    const pause = offerFor(RUN, 'pause', status)
    expect(
      requestFor({ ...pause, boundary: 'immediate' }, 'cmd-1'),
    ).toBeUndefined()
    expect(requestFor(pause, 'cmd-1')?.requestedBoundary).toBe(
      'after_current_effect',
    )

    // Sent anyway, the owner refuses it and nothing changed.
    const forged: ParticipationCommand = {
      commandId: 'cmd-2',
      command: 'pause',
      target: RUN,
      requestedBoundary: 'immediate',
    }
    const refused = projectDelivery(read(run.request(forged)))
    expect(refused.state).toBe('refused')
    expect(refused.refusal).toBe('participation_boundary_unsupported')
    expect(refused.consequences).toEqual([])
    expect(refused.detail).toContain('not supported')
    expect(run.phase).toBe('active')
    // Positive control: the supported boundary settles the same command.
    const accepted = projectDelivery(
      read(
        run.request({ ...forged, requestedBoundary: 'after_current_effect' }),
      ),
    )
    expect(accepted.state).toBe('held')
    expect(run.phase).toBe('held')
  })

  test('an effect whose outcome is unknown is shown as unknown, kept out of "kept", and its cost is not refunded', () => {
    const run = new FixtureRunOwner('run-1', new FixtureWorkOwner())
    run.dispatch('effect-sync-9', 'synced', 'yes')
    run.request(requestOf(offerFor(RUN, 'pause'), 'cmd-pause'))
    const [wire] = run.finishEffect('unknown')

    const view = projectDelivery(read(wire))
    expect(view.state).toBe('held')
    expect(view.lastEffect).toEqual({
      id: 'effect-sync-9',
      status: 'unknown',
      kept: false,
    })
    expect(view.uncertain).toEqual(['effect-sync-9'])
    expect(view.detail).toContain('whose outcome is not known yet')
    expect(view.detail).not.toContain('is kept')
    expect(view.budget).toContain('It is not refunded')
    expect(run.document.get('synced')).toBeUndefined()
    expect(run.recover('effect-sync-9')).toBe('unknown')
    const status = projectStatus(readStatus(run.status()))
    expect(status.uncertain).toEqual(['effect-sync-9'])

    // A report that gives the uncertain cost back is not one the owner can make.
    const refunded = JSON.parse(JSON.stringify(wire)) as {
      settlement: { budget: Json }
    }
    refunded.settlement.budget.held = {}
    expect(readParticipationCommand(refunded)).toBeUndefined()
    // Positive control: the same report with the cost held is accepted.
    expect(readParticipationCommand(wire)).toBeDefined()
  })

  test('declining a step stops it being dispatched without touching the run', () => {
    const run = new FixtureRunOwner('run-1', new FixtureWorkOwner())
    const step: CommandTarget = { kind: 'step', id: 'effect-7' }
    const status = readStatus(run.status())
    expect(offersFor(step, status).map((offer) => offer.command)).toEqual([
      'decline',
    ])
    const view = projectDelivery(
      read(run.request(requestOf(offerFor(step, 'decline', status), 'cmd-d'))),
    )
    expect(view.state).toBe('declined')
    expect(view.consequences[0]).toBe('Step: not dispatched')
    expect(run.phase).toBe('active')
    expect(run.dispatch('effect-7')).toBe('step_declined')
    // Positive control: another step still dispatches.
    expect(run.dispatch('effect-8')).toBeUndefined()
    // A declined step is not offered again.
    expect(offersFor(step, readStatus(run.status()))).toEqual([])
  })

  test('nothing a control says promises an undo or an instant effect', () => {
    // Positive control: the pattern catches the wording it exists to catch.
    for (const promise of [
      'Rolled back instantly',
      'Undo',
      'reverted',
      'takes effect immediately',
    ]) {
      expect(REVERSAL_WORDING.test(promise)).toBe(true)
    }

    const pairs: ReadonlyArray<readonly [CommandKind, TargetKind]> =
      CONSEQUENCE_TABLE.map(([command, target]) => [command, target] as const)
    const effects: Array<
      { effectId: string; status: EffectStatus } | undefined
    > = [
      undefined,
      { effectId: 'effect-1', status: 'completed' },
      { effectId: 'effect-1', status: 'failed' },
      { effectId: 'effect-1', status: 'unknown' },
    ]
    const views: DeliveryView[] = []
    for (const [command, target] of pairs) {
      const base = {
        commandId: 'cmd-1',
        command,
        target: { kind: target, id: 'x-1' },
      }
      views.push(projectDelivery(base))
      for (const lastEffect of effects) {
        const own = consequencesOf(command, target)!
        const settled = (delivery: DeliveryStatus, extra: Json = {}) =>
          read({
            ...base,
            settlement: {
              actor: 'travis',
              delivery,
              lastEffect,
              consequences:
                delivery === 'pending' || delivery === 'refused'
                  ? NOTHING_DONE
                  : own,
              ...extra,
            },
          })
        views.push(
          projectDelivery(settled('pending', { inFlightEffect: 'effect-2' })),
        )
        views.push(projectDelivery(settled('pending')))
        const final: DeliveryStatus = {
          pause: 'held',
          stop: 'stopped',
          cancel: 'cancelled',
          decline: 'declined',
          abandon: 'abandoned',
        }[command] as DeliveryStatus
        views.push(
          projectDelivery(
            settled(final, {
              children: [
                {
                  runId: 'c-1',
                  charge: 'open',
                  disposition: 'cancel_propagating',
                },
                {
                  runId: 'c-2',
                  charge: 'uncertain',
                  disposition: 'uncertain_held',
                },
              ],
              budget: {
                phase: 'awaiting_children',
                held: { hostCalls: 2 },
                released: {},
                uncertain: { hostCalls: 1 },
              },
            }),
          ),
        )
        for (const refusal of [
          'participation_boundary_unsupported',
          'participation_unsupported',
          'participation_command_conflict',
          'participation_refused',
          'run_owner_mismatch',
        ])
          views.push(projectDelivery(settled('refused', { refusal })))
      }
    }
    expect(views.length).toBeGreaterThan(100)
    for (const view of views)
      for (const line of primaryText(view))
        expect(line).not.toMatch(REVERSAL_WORDING)
    // The control's own labels and consequence lines are held to the same rule.
    for (const [, target] of pairs)
      for (const offer of offersFor({ kind: target, id: 'x-1' })) {
        expect(offer.label).not.toMatch(REVERSAL_WORDING)
        for (const line of offer.consequences)
          expect(line).not.toMatch(REVERSAL_WORDING)
      }
  })

  test('ids stay in the details and out of the sentences a person reads', () => {
    const run = new FixtureRunOwner(
      'run-9f3a',
      new FixtureWorkOwner(),
      'cancel_with_parent',
      ['child-77b'],
    )
    run.dispatch('effect-4c21')
    const pending = projectDelivery(
      read(
        run.request(
          requestOf(
            offerFor({ kind: 'run', id: 'run-9f3a' }, 'pause'),
            'cmd-8d02',
          ),
        ),
      ),
    )
    const [wire] = run.finishEffect('completed')
    const held = projectDelivery(read(wire))
    for (const view of [pending, held]) {
      for (const line of primaryText(view))
        for (const id of ['effect-4c21', 'cmd-8d02', 'run-9f3a'])
          expect(line).not.toContain(id)
    }
    // Positive control: the ids are reachable, in the inspection details.
    const detail = (view: DeliveryView) =>
      view.details.map((entry) => entry.value).join('\n')
    expect(detail(pending)).toContain('cmd-8d02')
    expect(detail(pending)).toContain('effect-4c21')
    expect(detail(held)).toContain('effect-4c21 (completed)')
  })
})

// ── AT-COR-015-02 ───────────────────────────────────────────────────────────

describe('AT-COR-015-02: stopping preserves responsibility; abandoning releases it', () => {
  function assigned() {
    const work = new FixtureWorkOwner()
    work.assign('claude', 'travis')
    const run = new FixtureRunOwner('run-1', work)
    run.dispatch('effect-1')
    run.finishEffect('completed')
    return { work, run }
  }

  test('the run offers stop and never abandon; the assignment offers abandon and never stop', () => {
    const run = offersFor(RUN).map((offer) => offer.command)
    expect(run).toContain('stop')
    expect(run).not.toContain('abandon')
    for (const target of [
      WORK_ITEM,
      { kind: 'assignment', id: 'assignment-1' } as CommandTarget,
    ]) {
      expect(offersFor(target).map((offer) => offer.command)).toEqual([
        'abandon',
      ])
    }
    // Each offer states its own consequence before the person chooses.
    expect(offerFor(RUN, 'stop').consequences).toContain(
      'Assignment: stays where it is',
    )
    expect(offerFor(WORK_ITEM, 'abandon').consequences).toEqual([
      'Step: unchanged',
      'Child runs: unchanged',
      'Assignment: released',
      'Stored work: kept; responsibility released and who released it recorded',
    ])
    // An abandon at a run target is a request no owner defines, so none is built.
    expect(
      requestFor({ ...offerFor(WORK_ITEM, 'abandon'), target: RUN }, 'cmd-x'),
    ).toBeUndefined()
    // Positive control: the same offer at its own target builds a request.
    expect(requestFor(offerFor(WORK_ITEM, 'abandon'), 'cmd-x')).toBeDefined()
  })

  test('stopping a run leaves the assignment preserved and the work owner records no abandonment', () => {
    const { work, run } = assigned()
    const stop = requestOf(
      offerFor(RUN, 'stop', readStatus(run.status())),
      'cmd-stop',
    )
    const view = projectDelivery(read(run.request(stop)))

    expect(view.state).toBe('stopped')
    expect(view.consequences).toEqual([
      'Step: ends at the next boundary',
      'Child runs: unchanged',
      'Assignment: stays where it is',
      'Stored work: kept',
    ])
    // The work owner heard the run end, and recorded no change of responsibility.
    expect(work.runExits).toEqual(['stopped'])
    expect(work.responsible).toBe('claude')
    expect(work.transitions.map((entry) => entry.change)).toEqual(['assigned'])
  })

  test('an explicit abandon is its own command, settled by the work owner with a recorded actor', () => {
    const { work, run } = assigned()
    run.request(
      requestOf(offerFor(RUN, 'stop', readStatus(run.status())), 'cmd-stop'),
    )
    expect(work.transitions.map((entry) => entry.change)).toEqual(['assigned'])

    const abandon = requestOf(offerFor(WORK_ITEM, 'abandon'), 'cmd-abandon')
    const view = projectDelivery(read(work.abandon(abandon, 'travis')))

    expect(view.state).toBe('abandoned')
    expect(view.headline).toBe('Responsibility released')
    expect(view.detail).toBe('Released by travis.')
    expect(view.consequences).toEqual([
      'Step: unchanged',
      'Child runs: unchanged',
      'Assignment: released',
      'Stored work: kept; responsibility released and who released it recorded',
    ])
    // The recorder sees the abandonment the stop did not make.
    expect(work.responsible).toBeUndefined()
    expect(work.transitions).toEqual([
      { change: 'assigned', actor: 'travis' },
      { change: 'abandoned', actor: 'travis' },
    ])
    expect(view.details).toContainEqual({ label: 'Acted for', value: 'travis' })
  })

  test('the run owner does not release responsibility even when asked to', () => {
    const { work, run } = assigned()
    const asked: ParticipationCommand = {
      commandId: 'cmd-abandon',
      command: 'abandon',
      target: WORK_ITEM,
    }
    const view = projectDelivery(read(run.request(asked)))
    expect(view.state).toBe('refused')
    expect(view.refusal).toBe('participation_unsupported')
    expect(work.responsible).toBe('claude')
    // Positive control: the work owner settles the same command.
    expect(projectDelivery(read(work.abandon(asked, 'travis'))).state).toBe(
      'abandoned',
    )
  })

  test('the reader refuses a settlement that claims the wrong consequence for its command', () => {
    const { work, run } = assigned()
    const stopWire = run.request(
      requestOf(offerFor(RUN, 'stop', readStatus(run.status())), 'cmd-stop'),
    )
    const abandonWire = work.abandon(
      requestOf(offerFor(WORK_ITEM, 'abandon'), 'cmd-abandon'),
      'travis',
    )
    // Positive controls: what the owners actually wrote is accepted.
    expect(readParticipationCommand(stopWire)).toBeDefined()
    expect(readParticipationCommand(abandonWire)).toBeDefined()

    const tamper = (wire: unknown, change: (settlement: Json) => void) => {
      const copy = JSON.parse(JSON.stringify(wire)) as { settlement: Json }
      change(copy.settlement)
      return readParticipationCommand(copy)
    }
    // A stop that releases the assignment.
    expect(
      tamper(stopWire, (s) => {
        s.consequences = { ...(s.consequences as Json), assignment: 'released' }
      }),
    ).toBeUndefined()
    // A stop that reports responsibility released in the stored work.
    expect(
      tamper(stopWire, (s) => {
        s.consequences = {
          ...(s.consequences as Json),
          durableState: 'responsibility_released',
        }
      }),
    ).toBeUndefined()
    // An abandon that leaves the assignment preserved.
    expect(
      tamper(abandonWire, (s) => {
        s.consequences = {
          ...(s.consequences as Json),
          assignment: 'preserved',
        }
      }),
    ).toBeUndefined()
    // An abandon that settles as a stop.
    expect(
      tamper(abandonWire, (s) => {
        s.delivery = 'stopped'
      }),
    ).toBeUndefined()
    // A refusal that claims a consequence, and a settlement with a refusal code but no refusal.
    expect(
      tamper(stopWire, (s) => {
        s.delivery = 'refused'
        s.refusal = 'participation_refused'
      }),
    ).toBeUndefined()
    expect(
      tamper(stopWire, (s) => {
        s.refusal = 'participation_refused'
      }),
    ).toBeUndefined()
    // A command pair no owner defines, and a boundary on a command that takes none.
    expect(
      readParticipationCommand({
        commandId: 'c',
        command: 'abandon',
        target: RUN,
      }),
    ).toBeUndefined()
    expect(
      readParticipationCommand({
        commandId: 'c',
        command: 'abandon',
        target: WORK_ITEM,
        requestedBoundary: 'after_current_effect',
      }),
    ).toBeUndefined()
  })

  test('the consequence table is the one the Rust owners pin', () => {
    // The same six rows as SHARED_TABLE in theorem-surface-contracts and the
    // consequence-table test in theorem-agent-runtime.
    const shared: Array<[string, string, string, string, string, string]> = [
      [
        'pause',
        'run',
        'held_at_boundary',
        'unchanged',
        'preserved',
        'retained',
      ],
      ['stop', 'run', 'ends_at_boundary', 'unchanged', 'preserved', 'retained'],
      [
        'cancel',
        'run',
        'ends_at_boundary',
        'policy_applied',
        'preserved',
        'retained',
      ],
      [
        'decline',
        'step',
        'not_dispatched',
        'unchanged',
        'preserved',
        'retained',
      ],
      [
        'abandon',
        'assignment',
        'unchanged',
        'unchanged',
        'released',
        'responsibility_released',
      ],
      [
        'abandon',
        'work_item',
        'unchanged',
        'unchanged',
        'released',
        'responsibility_released',
      ],
    ]
    const here = CONSEQUENCE_TABLE.map(
      ([command, target, c]): [
        string,
        string,
        string,
        string,
        string,
        string,
      ] => [command, target, c.step, c.children, c.assignment, c.durableState],
    )
    expect(here.slice().sort()).toEqual(shared.slice().sort())
    // Pairs outside the table have no consequences, so no command is defined there.
    expect(consequencesOf('pause', 'work_item')).toBeUndefined()
    expect(consequencesOf('abandon', 'run')).toBeUndefined()
    expect(consequencesOf('stop', 'step')).toBeUndefined()
    // The lines shown are derived from the same entries.
    expect(consequenceLines(consequencesOf('cancel', 'run')!)[1]).toBe(
      "Child runs: follow the owner's policy",
    )
  })
})

// ── The wire ────────────────────────────────────────────────────────────────

describe('participation wire reader', () => {
  const valid = {
    commandId: 'cmd-1',
    command: 'pause',
    target: { kind: 'run', id: 'run-1' },
    requestedBoundary: 'after_current_effect',
    reason: 'reviewing the draft',
  }

  test('reads a request and refuses unknown fields, unknown words and blank ids', () => {
    expect(readParticipationCommand(valid)).toEqual(
      valid as ParticipationCommand,
    )
    expect(readParticipationCommand({ ...valid, extra: true })).toBeUndefined()
    expect(
      readParticipationCommand({ ...valid, command: 'undo' }),
    ).toBeUndefined()
    expect(
      readParticipationCommand({ ...valid, command: 'resume' }),
    ).toBeUndefined()
    expect(
      readParticipationCommand({ ...valid, requestedBoundary: 'soon' }),
    ).toBeUndefined()
    expect(
      readParticipationCommand({ ...valid, commandId: '  ' }),
    ).toBeUndefined()
    expect(
      readParticipationCommand({ ...valid, target: { kind: 'run', id: '' } }),
    ).toBeUndefined()
    expect(readParticipationCommand(null)).toBeUndefined()
    expect(readParticipationCommand('pause')).toBeUndefined()
  })

  test('reads a status and refuses one that carries a contradicting command', () => {
    const run = new FixtureRunOwner('run-1', new FixtureWorkOwner())
    run.request(requestOf(offerFor(RUN, 'pause'), 'cmd-pause'))
    const status = run.status() as {
      commands: Array<{ settlement: { consequences: Json } }>
    }
    expect(readParticipationStatus(status)).toBeDefined()

    const tampered = JSON.parse(JSON.stringify(status)) as typeof status
    const first = tampered.commands[0]!
    first.settlement.consequences = {
      ...first.settlement.consequences,
      assignment: 'released',
    }
    expect(readParticipationStatus(tampered)).toBeUndefined()
    expect(
      readParticipationStatus({ ...(status as Json), phase: 'paused' }),
    ).toBeUndefined()
  })

  test('a problem is named for the first thing wrong with a command', () => {
    expect(participationProblem(read(valid))).toBeUndefined()
    const approvalForStop = {
      ...valid,
      approval: {
        approvalId: 'a-1',
        action: 'stop',
        target: { kind: 'run', id: 'run-1' },
        scope: 'run run-1',
        effect: 'ends the run at its next boundary',
      },
    }
    // The approval names another action than the command, so the schema reads it but the rules do not.
    expect(readParticipationCommand(approvalForStop)).toBeUndefined()
    expect(
      readParticipationCommand({
        ...approvalForStop,
        approval: { ...approvalForStop.approval, action: 'pause' },
      }),
    ).toBeDefined()
  })
})

// ── Authority (COP-03) ──────────────────────────────────────────────────────

describe('authority for a command asks only for what it needs', () => {
  const approval = {
    approvalId: 'approval-1',
    action: 'cancel' as const,
    target: RUN,
    scope: 'run run-1',
    effect: 'ends run-1 at its next boundary and applies its child policy',
  }
  const cancel: ParticipationCommand = {
    commandId: 'cmd-1',
    command: 'cancel',
    target: RUN,
    requestedBoundary: 'after_current_effect',
    approval,
  }

  test('a command that needs no approval asks nothing', () => {
    const { approval: _omitted, ...bare } = cancel
    expect(authorityFor(bare, [])).toEqual({ kind: 'none' })
  })

  test('an existing grant for the same action, target and scope is reused and nothing is asked', () => {
    const grant = {
      grantId: 'grant-9',
      action: 'cancel' as const,
      target: RUN,
      scope: 'run run-1',
    }
    expect(authorityFor(cancel, [grant])).toEqual({
      kind: 'covered',
      grantId: 'grant-9',
    })
    // Positive control: a grant for another scope or target does not cover it, and the ask is concrete.
    for (const other of [
      { ...grant, scope: 'run run-2' },
      { ...grant, target: { kind: 'run', id: 'run-2' } as CommandTarget },
      { ...grant, action: 'stop' as const },
    ]) {
      expect(authorityFor(cancel, [other])).toEqual({
        kind: 'ask',
        action: 'cancel',
        target: RUN,
        scope: 'run run-1',
        effect: 'ends run-1 at its next boundary and applies its child policy',
      })
    }
  })

  test('an ask that cannot name its scope or effect is not shown', () => {
    const blankEffect = { ...cancel, approval: { ...approval, effect: ' ' } }
    expect(authorityFor(blankEffect, [])).toEqual({
      kind: 'cannot_ask',
      missing: ['effect'],
    })
    const blankBoth = {
      ...cancel,
      approval: { ...approval, scope: '', effect: '' },
    }
    expect(authorityFor(blankBoth, [])).toEqual({
      kind: 'cannot_ask',
      missing: ['scope', 'effect'],
    })
    // The reader refuses the same blanks on the wire.
    expect(readParticipationCommand(blankBoth)).toBeUndefined()
    // Positive control: the concrete ask is shown.
    expect(authorityFor(cancel, []).kind).toBe('ask')
  })
})
