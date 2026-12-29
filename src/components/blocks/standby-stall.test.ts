// SOURCING: bun:test over StandbySwapController: a replacement that does not
// report ready is said to be stalled, and only the person can swap it in.
import { afterEach, describe, expect, jest, test } from 'bun:test'
import {
  STANDBY_STALL_MS,
  StandbySwapController,
} from './standby-swap-controller'
import type {
  SwapStatusSnapshot,
  VisibleActivationReceipt,
} from './standby-swap-controller'

const pause = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

afterEach(() => {
  jest.useRealTimers()
})

function swap() {
  const promoted: Array<VisibleActivationReceipt> = []
  const failures: Array<string> = []
  const disposed: Array<string> = []
  let status: SwapStatusSnapshot | undefined
  const controller = new StandbySwapController<string>({
    stallAfterMs: 5,
    isVisible: () => true,
    isHidden: () => false,
    onPromote: (_next, _previous, receipt) => promoted.push(receipt),
    onStandbyFailed: (failure) => failures.push(failure.reason),
    onStatusChange: (next) => {
      status = next
    },
  })
  const begin = (
    revision: number,
    extra: Partial<
      Parameters<StandbySwapController<string>['beginCandidate']>[0]
    > = {},
  ) =>
    controller.beginCandidate(
      {
        src: `blob:${revision}`,
        revision,
        handle: `frame-${revision}`,
        dispose: () => disposed.push(`frame-${revision}`),
        ...extra,
      },
      { initialActive: revision === 1 },
    )!
  const first = begin(1)
  controller.markConnected(first.slotId)
  controller.markLayoutReady(first.slotId)
  return {
    controller,
    begin,
    promoted,
    failures,
    disposed,
    status: () => status!,
  }
}

const SCENE = {
  explicitOnly: true,
  kind: 'scene' as const,
  requireSceneEvidence: true,
}

describe('a replacement that does not report ready', () => {
  test('is said to be stalled and never replaces the running revision by itself', async () => {
    const view = swap()
    const next = view.begin(2, { readinessPolicy: SCENE })
    view.controller.markConnected(next.slotId)
    expect(view.status().stalled).toBeUndefined()
    await pause()
    expect(view.status().stalled).toMatchObject({
      revision: 2,
      opening: false,
    })
    expect(view.controller.active?.revision).toBe(1)
    expect(view.disposed).toEqual([])
    expect(view.promoted).toHaveLength(1)
    view.controller.dispose()
  })

  test('opens when the person asks, claiming no readiness it did not show', async () => {
    const view = swap()
    const next = view.begin(2, { readinessPolicy: SCENE })
    view.controller.markConnected(next.slotId)
    await pause()
    view.status().stalled!.openAnyway()
    expect(view.controller.active?.revision).toBe(2)
    expect(view.disposed).toEqual(['frame-1'])
    expect(view.status().stalled).toBeUndefined()
    expect(view.promoted[1]).toMatchObject({
      sourceRevision: 2,
      interactionReady: false,
      stateRestored: false,
      subjectRendered: false,
    })
    view.controller.dispose()
  })

  test('swaps as usual if it reports ready after all', async () => {
    const view = swap()
    const next = view.begin(2)
    view.controller.markConnected(next.slotId)
    await pause()
    expect(view.status().stalled).toBeDefined()
    view.controller.markReadySignal(next.slotId, {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    })
    expect(view.controller.active?.revision).toBe(2)
    expect(view.status().stalled).toBeUndefined()
    expect(view.promoted[1]!.interactionReady).toBe(true)
    view.controller.dispose()
  })

  test('is forgotten when a newer revision, a cancel or a failure replaces it', async () => {
    const view = swap()
    view.begin(2)
    await pause()
    const old = view.status().stalled!
    const third = view.begin(3)
    expect(view.status().stalled).toBeUndefined()
    // The button of the superseded candidate does nothing.
    old.openAnyway()
    expect(view.controller.active?.revision).toBe(1)
    await pause()
    expect(view.status().stalled?.revision).toBe(3)
    view.controller.reportError(third.slotId, { message: 'boom' })
    expect(view.status().stalled).toBeUndefined()
    view.begin(4)
    view.controller.cancel()
    await pause()
    expect(view.status().stalled).toBeUndefined()
    view.controller.dispose()
  })

  test('is not called stalled while it only waits for a drag to end', async () => {
    const view = swap()
    const next = view.begin(2)
    view.controller.setUserInteracting(true)
    view.controller.markConnected(next.slotId)
    view.controller.markLayoutReady(next.slotId)
    await pause()
    expect(view.status().stalled).toBeUndefined()
    view.controller.setUserInteracting(false)
    expect(view.controller.active?.revision).toBe(2)
    view.controller.dispose()
  })

  test('keeps what an earlier ready signal showed when a bare one follows', () => {
    const view = swap()
    const next = view.begin(2, { readinessPolicy: SCENE })
    view.controller.markReadySignal(next.slotId, {
      stateRestored: true,
      subjectRendered: true,
      firstSubjectRendered: true,
    })
    // `readyForInteraction()` with no detail, as the bridge sends it.
    view.controller.markReadySignal(next.slotId, {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    })
    view.controller.markConnected(next.slotId)
    expect(view.controller.active?.revision).toBe(2)
    view.controller.dispose()
  })

  test('opens past a handoff that never answers, and a late refusal changes nothing', async () => {
    const view = swap()
    let refuse!: (outcome: { ok: false; reason: string }) => void
    const asked: Array<boolean> = []
    const next = view.begin(2, {
      reopen: () => {
        const fresh = view.begin(2, {
          verifyReady: async (_signal, _active, options) => {
            asked.push(options!.forced)
            return { ok: false, reason: 'refused again' }
          },
        })
        view.controller.openAnyway(fresh.generation)
      },
      verifyReady: (_signal, _active, options) => {
        asked.push(options!.forced)
        return new Promise((resolve) => {
          refuse = resolve
        })
      },
    })
    view.controller.markConnected(next.slotId)
    view.controller.markLayoutReady(next.slotId)
    await pause()
    view.status().stalled!.openAnyway()
    expect(view.status().stalled?.opening).toBe(true)
    await pause()
    refuse({ ok: false, reason: 'late' })
    await pause()
    expect(asked).toEqual([false, true])
    expect(view.disposed).toEqual(['frame-2', 'frame-1'])
    expect(view.controller.active?.revision).toBe(2)
    expect(view.failures).toEqual([])
    view.controller.dispose()
  })

  test('continuous typing for 20 s does not trigger the 10 s stall notice, and pauses/resumes the stall clock', () => {
    jest.useFakeTimers()
    let now = 0
    const advance = (ms: number) => {
      now += ms
      jest.advanceTimersByTime(ms)
    }
    let status: SwapStatusSnapshot | undefined
    const controller = new StandbySwapController<string>({
      now: () => now,
      stallAfterMs: STANDBY_STALL_MS,
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
      onStatusChange: (next) => {
        status = next
      },
    })
    const s1 = controller.beginCandidate(
      { src: 'blob:1', revision: 1, handle: 'v1', dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(s1.slotId)
    controller.markLayoutReady(s1.slotId)

    const s2 = controller.beginCandidate({
      src: 'blob:2',
      revision: 2,
      handle: 'v2',
      dispose: () => {},
      readinessPolicy: SCENE,
    })!
    controller.markConnected(s2.slotId)

    // 4 s pass before person starts typing.
    advance(4000)
    expect(status?.stalled).toBeUndefined()

    // Person types continuously for 20 s (editing stays active the whole time).
    controller.setIframeInteraction(s1.slotId, {
      kind: 'editing',
      active: true,
    })
    advance(20_000)
    expect(status?.stalled).toBeUndefined()

    // Editing settles: only the remaining 6 s count toward the 10 s stall notice.
    controller.setIframeInteraction(s1.slotId, {
      kind: 'editing',
      active: false,
    })
    advance(5999)
    expect(status?.stalled).toBeUndefined()
    advance(1)
    expect(status?.stalled).toMatchObject({ revision: 2, opening: false })
    controller.dispose()
  })

  test('openAnyway swaps immediately even while editing is active', () => {
    jest.useFakeTimers()
    let now = 0
    const advance = (ms: number) => {
      now += ms
      jest.advanceTimersByTime(ms)
    }
    let status: SwapStatusSnapshot | undefined
    const controller = new StandbySwapController<string>({
      now: () => now,
      stallAfterMs: 50,
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
      onStatusChange: (next) => {
        status = next
      },
    })
    const s1 = controller.beginCandidate(
      { src: 'blob:1', revision: 1, handle: 'v1', dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(s1.slotId)
    controller.markLayoutReady(s1.slotId)

    const s2 = controller.beginCandidate({
      src: 'blob:2',
      revision: 2,
      handle: 'v2',
      dispose: () => {},
      readinessPolicy: SCENE,
    })!
    controller.markConnected(s2.slotId)
    advance(50)
    expect(status?.stalled).toBeDefined()

    // Even if the person typed recently, choosing Open anyway swaps at once.
    controller.setIframeInteraction(s1.slotId, {
      kind: 'editing',
      active: true,
    })
    status!.stalled!.openAnyway()
    expect(controller.active?.revision).toBe(2)
    expect(status?.stalled).toBeUndefined()
    controller.dispose()
  })
})
