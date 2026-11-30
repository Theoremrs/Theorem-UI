// SOURCING: none — bun:test over ./run-view and ./fixture-stepper with a scripted owner (SIM-004..009, SIM-030, SIM-031). The owner is a fake: nothing here proves a real run owner, host or browser.
import { describe, expect, test } from 'bun:test'
import type {
  AcceptedInput,
  ControlRequest,
  FeedSink,
  InputValue,
  OperationAnswer,
  OwnerOutcome,
  RunControlPort,
  RunDelta,
  RunEvent,
  RunFeed,
  RunSnapshot,
  RunState,
  RunView,
} from './run-view'
import { answerOf, cancelThrough, createRunViewStore } from './run-view'
import { createStepper } from './fixture-stepper'
import type { Runner } from '../run/run'

const RUN = 'run-1'

/** A scripted run owner: the test says what it reports and how it answers. */
function fakeOwner(
  caps = { pause: true, step: { max: 10 }, cancel: true, scheduleInput: true },
) {
  const sinks = new Map<string, FeedSink>()
  const subscribed: string[] = []
  const released: string[] = []
  const resyncs: Array<{
    runId: string
    from?: { epoch: number; seq: number }
  }> = []
  const calls: Array<{
    op: string
    request: ControlRequest & { n?: number; path?: string; value?: InputValue }
  }> = []
  const answers: Record<string, OperationAnswer | 'throw'> = {}
  let seq = 0
  let epoch = 1
  const feed: RunFeed = {
    subscribe(runId, sink) {
      subscribed.push(runId)
      sinks.set(runId, sink)
      return () => {
        released.push(runId)
        sinks.delete(runId)
      }
    },
    resync(runId, from) {
      resyncs.push({ runId, ...(from ? { from } : {}) })
    },
  }
  const answer = async (
    op: string,
    request: ControlRequest & { n?: number; path?: string; value?: InputValue },
  ) => {
    calls.push({ op, request })
    const scripted = answers[op] ?? { outcome: 'accepted' as const }
    if (scripted === 'throw') throw new Error('connection closed')
    return scripted
  }
  const control: RunControlPort = {
    pause: (r) => answer('pause', r),
    resume: (r) => answer('resume', r),
    step: (r) => answer('step', r),
    cancel: (r) => answer('cancel', r),
    submitInput: (r) => answer('input', r),
  }
  let ids = 0
  const store = createRunViewStore({
    feed,
    control: () => control,
    requestId: () => `req-${++ids}`,
    capabilities: () => caps,
  })
  const sink = () => sinks.get(RUN)!
  const snap = (over: Partial<RunSnapshot> = {}, at = 0): RunEvent => ({
    runId: RUN,
    kind: 'snapshot',
    epoch,
    seq: ++seq,
    at,
    snapshot: {
      state: 'running',
      tick: '0',
      accepted: [],
      artifacts: [],
      ...over,
    },
  })
  const change = (delta: RunDelta, at = 0): RunEvent => ({
    runId: RUN,
    kind: 'change',
    epoch,
    seq: ++seq,
    at,
    delta,
  })
  return {
    store,
    sink,
    feed,
    calls,
    answers,
    resyncs,
    subscribed,
    released,
    snap,
    change,
    send: (e: RunEvent) => sink().event(e),
    skip: () => void ++seq,
    newEpoch: () => void ((epoch += 1), (seq = 0)),
    state: (
      s: RunState,
      extra: { tick?: string; outcome?: OwnerOutcome } = {},
    ) => change({ type: 'lifecycle', state: s, ...extra }),
  }
}

const input = (
  n: number,
  path: string,
  value: InputValue,
  tick: string,
  requestId = `req-${n}`,
): AcceptedInput => ({
  sequence: String(n),
  requestId,
  path,
  value,
  effectiveTick: tick,
  at: n,
})

describe('SIM-004 rapid input', () => {
  test('pending is shown distinct from acknowledged, accepted history is ordered, frames name their revision', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v1')
    o.send(o.snap())
    for (let i = 1; i <= 50; i++) view.setPending('gain', i)
    let p = view.state().parameters.find((x) => x.path === 'gain')!
    expect(p.pending).toEqual({ value: 50, changes: 50 })
    expect(p.acknowledged).toBeUndefined()
    expect(view.state().accepted).toEqual([])

    const sent = await view.submitInput('gain')
    expect(sent).toEqual({ outcome: 'accepted' })
    // Admitted by the call is not accepted by the owner: no history, nothing in force.
    p = view.state().parameters.find((x) => x.path === 'gain')!
    expect(p.pending).toBeUndefined()
    expect(p.inFlight).toEqual([
      { requestId: 'req-1', path: 'gain', value: 50, phase: 'awaiting_owner' },
    ])
    expect(p.acknowledged).toBeUndefined()
    expect(view.state().accepted).toEqual([])
    expect(o.calls[0]!.request.expected).toEqual({ epoch: 1, seq: 1 })

    // A newer pending value coexists with the acknowledged one until it takes effect.
    view.setPending('gain', 51)
    o.send(
      o.change({ type: 'input', input: input(7, 'gain', 50, '10', 'req-1') }),
    )
    p = view.state().parameters.find((x) => x.path === 'gain')!
    expect(p.pending?.value).toBe(51)
    expect(p.acknowledged).toEqual({
      value: 50,
      sequence: '7',
      effectiveTick: '10',
    })
    expect(p.effective).toBeUndefined() // tick 0: not in force yet
    expect(p.inFlight).toEqual([])

    o.send(
      o.change({
        type: 'frame',
        frame: { id: '1', tick: '4', revision: null },
      }),
    )
    o.send(
      o.change({ type: 'input', input: input(9, 'gain', 3, '12', 'req-x') }),
    )
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '2', tick: '11', revision: '7' },
      }),
    )
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '3', tick: '12', revision: '9' },
      }),
    )
    const s = view.state()
    expect(s.accepted.map((a) => a.sequence)).toEqual(['7', '9'])
    expect(s.frame).toMatchObject({ id: '3', revision: '9', derived: false })
    expect(s.parameters[0]!.effective).toEqual({ value: 3, sequence: '9' })
  })

  test('a frame with no stated revision gets one derived from the accepted history, and says so', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v1')
    o.send(o.snap({ accepted: [input(2, 'a', 1, '5'), input(1, 'a', 0, '0')] }))
    o.send(o.change({ type: 'frame', frame: { id: '1', tick: '6' } }))
    expect(view.state().accepted.map((a) => a.sequence)).toEqual(['1', '2'])
    expect(view.state().frame).toMatchObject({ revision: '2', derived: true })
  })

  test('a rejected submit is recorded, a lost answer stays unacknowledged and is not sent again', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v1')
    o.send(o.snap())
    o.answers.input = { outcome: 'rejected', reason: 'out of range' }
    view.setPending('gain', 1)
    await view.submitInput('gain')
    expect(view.state().rejected).toEqual([
      { requestId: 'req-1', reason: 'out of range' },
    ])
    expect(view.state().accepted).toEqual([])

    o.answers.input = 'throw'
    view.setPending('gain', 2)
    await view.submitInput('gain')
    const flight = view.state().parameters[0]!.inFlight
    expect(flight).toMatchObject([{ phase: 'uncertain', value: 2 }])
    expect(view.state().accepted).toEqual([])
    expect(o.calls.filter((c) => c.op === 'input')).toHaveLength(2)
  })

  test('input is not offered without the provider declaring it, or off a current stream', async () => {
    const none = fakeOwner({} as never)
    const view = none.store.open(RUN, 'v1')
    none.send(none.snap())
    expect(view.state().controls.input).toEqual({
      enabled: false,
      reason: 'unsupported',
    })
    view.setPending('x', 1)
    expect(await view.submitInput('x')).toEqual({
      enabled: false,
      reason: 'unsupported',
    })
    expect(none.calls).toEqual([])
  })
})

describe('SIM-005 two views of one run', () => {
  test('share one subscription; closing either leaves the run and the other view intact and sends nothing', () => {
    const o = fakeOwner()
    const a = o.store.open(RUN, 'a')
    const b = o.store.open(RUN, 'b')
    expect(o.subscribed).toEqual([RUN])
    expect(o.store.views(RUN)).toBe(2)
    o.send(o.snap())
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '1', tick: '3', revision: null },
      }),
    )
    expect(a.state().frame?.id).toBe('1')

    a.close()
    expect(o.store.views(RUN)).toBe(1)
    expect(o.released).toEqual([])
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '2', tick: '4', revision: null },
      }),
    )
    expect(b.state().state).toBe('running')
    expect(b.state().frame?.id).toBe('2')
    expect(o.calls).toEqual([])

    b.close()
    expect(o.released).toEqual([RUN])
    expect(o.calls).toEqual([]) // closing never stops, cancels or pauses
  })

  test('closing the other view first is the same', () => {
    const o = fakeOwner()
    const a = o.store.open(RUN, 'a')
    const b = o.store.open(RUN, 'b')
    o.send(o.snap())
    b.close()
    o.send(o.state('paused'))
    expect(a.state().state).toBe('paused')
    expect(o.calls).toEqual([])
  })
})

describe('SIM-006 hiding a view or disabling animation', () => {
  /** An owner that runs the stepper by acknowledged ticks only, and reports each. */
  function drive(presentation: (view: RunView, tickNo: number) => void) {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    const stepper = createStepper({ seed: 42n, gain: 3n })
    o.send(o.snap({ state: 'paused' }))
    let steps = 0
    for (let acked = 1; acked <= 20; acked++) {
      presentation(view, acked)
      stepper.step(2)
      steps += 2
      o.send(
        o.change({
          type: 'step',
          requested: 2,
          applied: 2,
          tick: String(stepper.tick),
        }),
      )
      o.send(
        o.change({
          type: 'frame',
          frame: {
            id: String(acked),
            tick: String(stepper.tick),
            revision: null,
          },
        }),
      )
      view.take()
    }
    return {
      digest: stepper.digest(),
      tick: view.state().tick,
      steps,
      frames: view.state().frames,
      state: view.state().state,
    }
  }

  test('the same ticks give the same digest, step count and state whatever the presentation does', () => {
    const base = drive(() => {})
    expect(base.tick).toBe('40')
    const hidden = drive((v, n) => v.setPresentation({ visible: n % 5 !== 0 }))
    const noAnim = drive((v) =>
      v.setPresentation({ animation: 'off', reducedMotion: true }),
    )
    const alwaysHidden = drive((v) => v.setPresentation({ visible: false }))
    expect(hidden).toEqual(base)
    expect(noAnim).toEqual(base)
    expect(alwaysHidden).toEqual(base)
  })

  test('presentation changes send nothing to the owner', () => {
    const o = fakeOwner()
    const v = o.store.open(RUN, 'v')
    o.send(o.snap())
    v.setPresentation({ visible: false, animation: 'off' })
    v.setPresentation({ visible: true })
    expect(o.calls).toEqual([])
    expect(v.state().state).toBe('running')
  })

  test('the stepper depends on acknowledged ticks only', () => {
    const a = createStepper({ seed: 1n, gain: 2n })
    const b = createStepper({ seed: 1n, gain: 2n })
    a.step(30)
    for (let i = 0; i < 30; i++) b.step(1)
    expect(a.digest()).toBe(b.digest())
    b.step(1)
    expect(a.digest()).not.toBe(b.digest())
  })
})

describe('SIM-007 pause and step', () => {
  test('pause is shown as paused only when the owner acknowledges the boundary', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap({ state: 'running', tick: '5' }))
    expect(view.state().controls.pause.enabled).toBe(true)
    expect(view.state().controls.step).toEqual({
      enabled: false,
      reason: 'state',
    })

    await view.pause()
    // The owner took the request: still running as far as we may say.
    expect(view.state().state).toBe('running')
    expect(view.state().requests.pause?.phase).toBe('awaiting_owner')
    expect(view.state().controls.pause).toEqual({
      enabled: false,
      reason: 'pending',
    })

    o.send(o.state('pause_requested'))
    expect(view.state().state).toBe('pause_requested')
    o.send(o.state('paused', { tick: '8' }))
    expect(view.state().state).toBe('paused')
    expect(view.state().tick).toBe('8')
    expect(view.state().requests.pause).toBeUndefined()
  })

  test('a pause the provider declines is shown as declined, never paused', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    await view.pause()
    o.send(o.state('pause_requested'))
    o.send(o.state('running'))
    expect(view.state().state).toBe('running')
    expect(view.state().requests.pause?.phase).toBe('declined')

    o.answers.pause = { outcome: 'rejected', reason: 'no safe boundary' }
    await view.pause()
    expect(view.state().requests.pause).toMatchObject({
      phase: 'declined',
      outcome: 'rejected',
      reason: 'no safe boundary',
    })
    expect(view.state().state).toBe('running')
  })

  test('a provider that declares no pause or step offers neither', async () => {
    const o = fakeOwner({ cancel: true } as never)
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    expect(view.state().controls.pause).toEqual({
      enabled: false,
      reason: 'unsupported',
    })
    expect(await view.pause()).toEqual({
      enabled: false,
      reason: 'unsupported',
    })
    expect(await view.step(1)).toEqual({
      enabled: false,
      reason: 'unsupported',
    })
    expect(o.calls).toEqual([])
    expect(view.state().controls.cancel.enabled).toBe(true)
  })

  test('step needs a paused run and a bounded whole number; the ack states what applied', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap({ state: 'running' }))
    expect(await view.step(3)).toEqual({ enabled: false, reason: 'state' })
    o.send(o.state('paused'))
    for (const bad of [0, -1, 1.5, 11, Number.NaN]) {
      expect(await view.step(bad)).toEqual({ enabled: false, reason: 'state' })
    }
    expect(o.calls).toEqual([])

    await view.step(3)
    expect(o.calls[0]).toMatchObject({ op: 'step', request: { n: 3 } })
    expect(view.state().tick).toBe('0') // nothing advanced until the owner says so
    expect(view.state().controls.step).toEqual({
      enabled: false,
      reason: 'pending',
    })
    o.send(o.change({ type: 'step', requested: 3, applied: 3, tick: '3' }))
    expect(view.state().tick).toBe('3')
    expect(view.state().lastStep).toEqual({
      requested: 3,
      applied: 3,
      exact: true,
      tick: '3',
    })
    expect(view.state().requests.step).toBeUndefined()
    expect(view.state().controls.step.enabled).toBe(true)

    await view.step(2)
    o.send(o.change({ type: 'step', requested: 2, applied: 1, tick: '4' }))
    expect(view.state().lastStep).toMatchObject({ exact: false, applied: 1 })
  })

  test('an ended run cannot come back, and the refusal is noted', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    o.send(o.state('completed'))
    o.send(o.state('running'))
    expect(view.state().state).toBe('completed')
    expect(view.state().anomalies).toEqual(['completed -> running'])
    expect(view.state().controls.pause).toEqual({
      enabled: false,
      reason: 'ended',
    })
  })
})

describe('SIM-008 cancel', () => {
  test('pending, confirmed and uncertain are three different views, and unknown is never stopped', async () => {
    // pending: the owner took the request
    const a = fakeOwner()
    const va = a.store.open(RUN, 'v')
    a.send(a.snap())
    expect(va.state().cancel).toBe('none')
    await va.cancel()
    expect(va.state().cancel).toBe('pending')
    a.send(a.state('cancel_requested'))
    expect(va.state().cancel).toBe('pending')
    a.send(a.state('cancelled'))
    expect(va.state().cancel).toBe('confirmed')

    // uncertain: the answer was lost
    const b = fakeOwner()
    const vb = b.store.open(RUN, 'v')
    b.send(b.snap())
    b.answers.cancel = 'throw'
    await vb.cancel()
    expect(vb.state().cancel).toBe('uncertain')
    expect(vb.state().state).toBe('running')
    expect(hasStopped(vb)).toBe(false)
    // not sent again, even asked
    expect(await vb.cancel()).toEqual({ enabled: false, reason: 'uncertain' })
    expect(b.calls.filter((c) => c.op === 'cancel')).toHaveLength(1)

    // the owner losing track of the run is uncertain, not stopped
    const c = fakeOwner()
    const vc = c.store.open(RUN, 'v')
    c.send(c.snap())
    await vc.cancel()
    c.send(c.state('unknown'))
    expect(vc.state().cancel).toBe('uncertain')
    expect(hasStopped(vc)).toBe(false)
  })

  function hasStopped(view: RunView) {
    return (
      view.state().cancel === 'confirmed' ||
      ['cancelled', 'completed', 'failed'].includes(view.state().state ?? '')
    )
  }

  test('cancel through the run owner reads its refused and uncertain completions', async () => {
    const stop = (
      outcome: 'accepted' | 'refused' | 'uncertain',
    ): Pick<Runner, 'stop'> => ({
      stop: async ({ requestId }) =>
        outcome === 'accepted'
          ? { workspaceId: 'w', requestId, outcome, value: { handle: 'h' } }
          : outcome === 'refused'
            ? {
                workspaceId: 'w',
                requestId,
                outcome,
                code: 'not_found',
                reason: 'no such run',
              }
            : { workspaceId: 'w', requestId, outcome, reason: 'timed out' },
    })
    const req = { runId: RUN, requestId: 'r' }
    expect(await cancelThrough(stop('accepted'), 'h')(req)).toEqual({
      outcome: 'accepted',
    })
    expect(await cancelThrough(stop('refused'), 'h')(req)).toEqual({
      outcome: 'rejected',
      reason: 'no such run',
    })
    expect(await cancelThrough(stop('uncertain'), 'h')(req)).toEqual({
      outcome: 'uncertain',
      reason: 'timed out',
    })
    expect(
      answerOf({
        workspaceId: 'w',
        requestId: 'r',
        outcome: 'failed',
        reason: 'x',
      }),
    ).toEqual({ outcome: 'failed', reason: 'x' })
  })

  test('a refused cancel is declined and the run keeps its state', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    o.answers.cancel = { outcome: 'conflict', reason: 'generation moved' }
    await view.cancel()
    expect(view.state().cancel).toBe('declined')
    expect(view.state().state).toBe('running')
  })
})

describe('SIM-009 disconnect and reconnect', () => {
  test('connecting before a snapshot; a change with no snapshot shows nothing and asks for one', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    expect(view.state().observation).toBe('connecting')
    expect(o.resyncs).toEqual([{ runId: RUN }])
    o.send(o.change({ type: 'lifecycle', state: 'paused' }))
    expect(view.state().state).toBeUndefined()
  })

  test('a lost stream is stale, wall time does not advance ticks, and reconnect restores from a snapshot at the cursor', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap({ tick: '10' }))
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '1', tick: '12', revision: null },
      }),
    )
    expect(view.state().observation).toBe('current')
    expect(view.state().cursor).toEqual({ epoch: 1, seq: 2 })

    o.sink().lost()
    const lostAt = view.state()
    expect(lostAt.observation).toBe('stale')
    expect(lostAt.tick).toBe('12')
    expect(lostAt.controls.pause).toEqual({
      enabled: false,
      reason: 'not_current',
    })
    // however long it was away, nothing ran here
    expect(view.state().tick).toBe('12')

    o.resyncs.length = 0
    o.sink().reconnected()
    expect(view.state().observation).toBe('recovering')
    expect(o.resyncs).toEqual([{ runId: RUN, from: { epoch: 1, seq: 2 } }])
    // a change before the snapshot is held, not applied
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '9', tick: '99', revision: null },
      }),
    )
    expect(view.state().tick).toBe('12')

    o.send(o.snap({ tick: '30', state: 'paused' }))
    expect(view.state().observation).toBe('current')
    expect(view.state()).toMatchObject({
      tick: '30',
      state: 'paused',
      resyncing: false,
    })
    o.send(o.state('running', { tick: '31' }))
    expect(view.state()).toMatchObject({ tick: '31', state: 'running' })
  })

  test('a gap holds the view and asks for a snapshot once; nothing is invented across it', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    o.resyncs.length = 0
    o.skip()
    o.send(o.state('completed')) // seq 3 arrives after 1: seq 2 never did
    expect(view.state().state).toBe('running')
    expect(view.state().observation).toBe('recovering')
    expect(view.state().resyncing).toBe(true)
    o.send(o.state('failed'))
    expect(view.state().state).toBe('running')
    expect(o.resyncs).toEqual([{ runId: RUN, from: { epoch: 1, seq: 1 } }])
    o.send(o.snap({ state: 'completed', tick: '7' }))
    expect(view.state()).toMatchObject({
      state: 'completed',
      observation: 'current',
      resyncing: false,
    })
  })

  test('a late epoch is ignored, and a new epoch is never merged into the old run', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap({ accepted: [input(1, 'a', 1, '0')], tick: '50' }))
    o.send({ ...o.state('failed'), epoch: 0 })
    expect(view.state().state).toBe('running')
    o.newEpoch()
    o.send(o.state('paused')) // epoch 2 change with no snapshot of epoch 2
    expect(view.state().state).toBe('running')
    expect(view.state().observation).toBe('recovering')
    o.send(o.snap({ state: 'paused', tick: '0', accepted: [] }))
    expect(view.state()).toMatchObject({
      state: 'paused',
      tick: '0',
      accepted: [],
      observation: 'current',
    })
  })

  test('a snapshot returns a request the owner never took to pending, and clears pause waits', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    view.setPending('gain', 5)
    await view.submitInput('gain')
    await view.pause()
    o.sink().lost()
    o.sink().reconnected()
    o.send(o.snap({ state: 'running' }))
    const s = view.state()
    expect(s.parameters[0]).toMatchObject({
      pending: { value: 5 },
      inFlight: [],
    })
    expect(s.requests.pause).toBeUndefined()
  })
})

describe('SIM-030 producer outpaces renderer', () => {
  test('frames coalesce to the latest with drop counts; inputs, outcomes and artifacts are lossless', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    let painted = 0
    let coalesced = 0
    const inputs: string[] = []
    const lifecycle: string[] = []
    const artifacts: string[] = []
    const paint = () => {
      const p = view.take()
      if (p.frame) painted += 1
      coalesced += p.coalesced
      inputs.push(...p.accepted.map((a) => a.sequence))
      lifecycle.push(...p.lifecycle.map((l) => l.state))
      artifacts.push(...p.artifacts.map((a) => a.id))
      return p
    }
    paint()
    let n = 0
    for (let i = 1; i <= 1000; i++) {
      o.send(
        o.change({
          type: 'frame',
          frame: { id: String(i), tick: String(i), revision: null },
        }),
      )
      if (i % 100 === 0) {
        n += 1
        o.send(
          o.change({ type: 'input', input: input(n, 'gain', n, String(i)) }),
        )
        o.send(o.change({ type: 'artifact', artifact: { id: `art-${n}` } }))
      }
      if (i % 250 === 0) paint()
    }
    o.send(o.state('completed', { outcome: { reason: 'finished' } }))
    const last = paint()

    expect(painted).toBe(4)
    expect(coalesced).toBe(1000 - painted)
    expect(last.dropped).toBe(1000 - painted)
    expect(view.state().frames).toBe(1000)
    // The model keeps one frame, not a queue.
    expect(view.state().frame?.id).toBe('1000')
    expect(inputs).toEqual(Array.from({ length: 10 }, (_, i) => String(i + 1)))
    expect(artifacts).toEqual(
      Array.from({ length: 10 }, (_, i) => `art-${i + 1}`),
    )
    expect(lifecycle).toEqual(['running', 'completed'])
  })

  test('a hidden view paints nothing and loses nothing; it catches up when shown', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    view.take()
    view.setPresentation({ visible: false })
    for (let i = 1; i <= 50; i++)
      o.send(
        o.change({
          type: 'frame',
          frame: { id: String(i), tick: String(i), revision: null },
        }),
      )
    o.send(o.change({ type: 'input', input: input(1, 'a', 1, '3') }))
    o.send(o.state('completed'))
    expect(view.take()).toEqual({
      coalesced: 0,
      dropped: 0,
      accepted: [],
      lifecycle: [],
      artifacts: [],
    })
    view.setPresentation({ visible: true })
    const p = view.take()
    expect(p.frame?.id).toBe('50')
    expect(p.coalesced).toBe(49)
    expect(p.accepted.map((a) => a.sequence)).toEqual(['1'])
    expect(p.lifecycle.map((l) => l.state)).toEqual(['completed'])
    expect(view.take().frame).toBeUndefined()
  })
})

describe('SDK-011 an effect, then motion off and the view hidden', () => {
  test('the input still ends accepted and recorded once, the final state is the owner\u2019s, and no resource grows with the toggling', async () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    view.take()
    view.setPending('gain', 7)
    expect(await view.submitInput('gain')).toEqual({ outcome: 'accepted' })
    const resyncsBefore = o.resyncs.length
    // Motion is turned off and the view hidden while the owner has not yet answered, many times over.
    for (let i = 0; i < 500; i++)
      view.setPresentation({
        visible: i % 2 === 1,
        animation: i % 2 === 1 ? 'off' : 'on',
        reducedMotion: true,
      })
    view.setPresentation({ visible: false, animation: 'off' })
    o.send(
      o.change({ type: 'input', input: input(1, 'gain', 7, '3', 'req-1') }),
    )
    o.send(
      o.change({
        type: 'frame',
        frame: { id: '9', tick: '9', revision: null },
      }),
    )
    o.send(o.state('completed', { tick: '9' }))
    // Hidden: nothing is painted and nothing is consumed.
    expect(view.take().accepted).toEqual([])
    // The logical state is the owner's, whatever the presentation did.
    expect(view.state()).toMatchObject({ state: 'completed', tick: '9' })
    expect(view.state().accepted.map((a) => a.requestId)).toEqual(['req-1'])
    const gain = view.state().parameters.find((x) => x.path === 'gain')!
    expect(gain.inFlight).toEqual([])
    expect(gain.acknowledged).toMatchObject({ value: 7 })
    // Shown again, the input's receipt is delivered once, and not again.
    view.setPresentation({ visible: true })
    expect(view.take().accepted.map((a) => a.requestId)).toEqual(['req-1'])
    expect(view.take().accepted).toEqual([])
    // Nothing was resent or subscribed again by the presentation changes.
    expect(o.calls.map((call) => call.op)).toEqual(['input'])
    expect(o.subscribed).toEqual([RUN])
    expect(o.resyncs).toHaveLength(resyncsBefore)
    view.close()
    expect(o.released).toEqual([RUN])
  })
})

describe('SIM-031 budget overrun', () => {
  test('the owner reports a budget stop; it is shown as the owner said, with artifacts kept', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    o.send(
      o.change({
        type: 'artifact',
        artifact: { id: 'partial-trace', label: 'trace up to the limit' },
      }),
    )
    o.send(
      o.state('failed', {
        tick: '900',
        outcome: {
          reason: 'budget',
          budget: 'wall_time',
          enforcement: 'terminated',
          detail: 'limit 60s',
        },
      }),
    )
    expect(view.state()).toMatchObject({
      state: 'failed',
      outcome: {
        reason: 'budget',
        budget: 'wall_time',
        enforcement: 'terminated',
      },
    })
    expect(view.state().artifacts.map((a) => a.id)).toEqual(['partial-trace'])
  })

  test('a suspension is the owner’s paused, and a lost enforcement stays unknown', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    o.send(
      o.state('paused', {
        outcome: { reason: 'budget', budget: 'cpu', enforcement: 'suspended' },
      }),
    )
    expect(view.state()).toMatchObject({
      state: 'paused',
      outcome: { enforcement: 'suspended' },
    })

    const p = fakeOwner()
    const v2 = p.store.open(RUN, 'v')
    p.send(p.snap())
    p.send(
      p.state('unknown', {
        outcome: { reason: 'budget', budget: 'memory', enforcement: 'unknown' },
      }),
    )
    expect(v2.state().state).toBe('unknown')
    expect(v2.state().outcome?.enforcement).toBe('unknown')
    expect(v2.state().cancel).toBe('none')
  })

  test('no budget outcome is inferred from a run that merely ran long or ended otherwise', () => {
    const o = fakeOwner()
    const view = o.store.open(RUN, 'v')
    o.send(o.snap())
    o.send(
      o.change(
        { type: 'frame', frame: { id: '1', tick: '1000000', revision: null } },
        10_000_000,
      ),
    )
    o.send(o.state('failed'))
    expect(view.state().outcome).toBeUndefined()
  })
})
