import { describe, expect, test } from 'bun:test'
import { memoryWorkspace } from '../../../test/blocks/memory-workspace'
import { BridgeDenied, createAuthoritativeHost, serveBridge } from './bridge'
import type { BridgeHost, StateCollections } from './bridge'
import { noCapabilities } from './declarations'
import {
  call,
  createObservationDispatcher,
  rpcOver,
} from './sandbox/protocol'
import type {
  PageMethods,
  SandboxExperimentInput,
  SandboxExperimentRecord,
  SandboxObservation,
} from './sandbox/protocol'
import { StateReplica } from './state'

function memoryState(): StateCollections {
  return new StateReplica({
    load: async () => null,
    push: async () => {},
    subscribe: () => () => {},
  })
}

const client = memoryWorkspace({})

describe('frame.observe sandbox bridge', () => {
  test('validates SandboxObservation payloads and rejects oversized or malformed fields', async () => {
    const received: SandboxObservation[] = []
    const channel = new MessageChannel()
    const host: BridgeHost = {
      client,
      capabilities: noCapabilities(),
      state: memoryState(),
      run: () => Promise.reject(new Error('unused')),
      onObservation: (obs) => {
        received.push(obs)
      },
    }
    const stop = serveBridge(rpcOver(channel.port1), host)
    const frame = rpcOver(channel.port2)

    try {
      const ok = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'Adjusted concrete wall thickness to 240 mm',
          state: { wallThicknessMm: 240, peakDelayHours: 4.8 },
          coalescingKey: 'thermal:wall',
          delivery: 'safe_checkpoint',
          anchorId: 'wallThicknessMm',
        },
      )
      expect(ok).toEqual({ accepted: true })
      expect(received).toHaveLength(1)
      expect(received[0]!.summary).toBe(
        'Adjusted concrete wall thickness to 240 mm',
      )

      const tooLongSummary = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'x'.repeat(1001),
        },
      ).then(
        () => false,
        () => true,
      )
      expect(tooLongSummary).toBe(true)

      const tooBigState = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'Oversized state',
          state: { blob: 'x'.repeat(4200) },
        },
      ).then(
        () => false,
        () => true,
      )
      expect(tooBigState).toBe(true)

      const tooLongKey = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'Oversized key',
          coalescingKey: 'k'.repeat(121),
        },
      ).then(
        () => false,
        () => true,
      )
      expect(tooLongKey).toBe(true)

      const blankSummary = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'finding_preserved',
          summary: '   ',
        },
      ).then(
        () => false,
        () => true,
      )
      expect(blankSummary).toBe(true)

      expect(received).toHaveLength(1)
    } finally {
      stop()
      channel.port1.close()
      channel.port2.close()
    }
  })

  test('coalesces rapid parameter_change/selection ticks per coalescingKey and dispatches finding_preserved/constraint_violation immediately', async () => {
    const sent: SandboxObservation[] = []
    const dispatch = createObservationDispatcher(async (obs) => {
      sent.push(obs)
      return { accepted: true }
    }, 30)

    // Rapid slider ticks on same coalescingKey collapse to the last value.
    const p1 = dispatch({
      kind: 'parameter_change',
      summary: 'Thickness 120 mm',
      state: { wallThicknessMm: 120 },
      coalescingKey: 'thermal:wall',
    })
    const p2 = dispatch({
      kind: 'parameter_change',
      summary: 'Thickness 180 mm',
      state: { wallThicknessMm: 180 },
      coalescingKey: 'thermal:wall',
    })
    const p3 = dispatch({
      kind: 'parameter_change',
      summary: 'Thickness 240 mm',
      state: { wallThicknessMm: 240 },
      coalescingKey: 'thermal:wall',
    })

    // Immediate constraint violation dispatches with zero debounce without waiting for timer.
    const violation = await dispatch({
      kind: 'constraint_violation',
      summary: 'Indoor peak exceeded 32 C comfort threshold',
      state: { peakIndoorC: 32.6 },
    })
    expect(violation).toEqual({ accepted: true })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.kind).toBe('constraint_violation')

    // Immediate finding_preserved also dispatches immediately.
    const finding = await dispatch({
      kind: 'finding_preserved',
      summary: '240 mm concrete delays peak by 4.8 h',
      state: { wallThicknessMm: 240, peakDelayHours: 4.8 },
    })
    expect(finding).toEqual({ accepted: true })
    expect(sent).toHaveLength(2)
    expect(sent[1]!.kind).toBe('finding_preserved')

    // Wait for debounced parameter_change to flush once with the final value.
    const results = await Promise.all([p1, p2, p3])
    expect(results).toEqual([
      { accepted: true },
      { accepted: true },
      { accepted: true },
    ])
    expect(sent).toHaveLength(3)
    expect(sent[2]).toMatchObject({
      kind: 'parameter_change',
      summary: 'Thickness 240 mm',
      state: { wallThicknessMm: 240 },
      coalescingKey: 'thermal:wall',
    })
  })

  test('AuthorityGate blocks standby frames from emitting observations until activated', async () => {
    let active = false
    const received: SandboxObservation[] = []
    const channel = new MessageChannel()
    const baseHost: BridgeHost = {
      client,
      capabilities: noCapabilities(),
      state: memoryState(),
      run: () => Promise.reject(new Error('unused')),
      onObservation: (obs) => {
        received.push(obs)
      },
    }
    const authoritativeHost = createAuthoritativeHost(baseHost, {
      isAuthoritative: () => active,
      reason: () => 'standby frame preparing',
    })
    const stop = serveBridge(rpcOver(channel.port1), authoritativeHost)
    const frame = rpcOver(channel.port2)

    try {
      const blocked = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'Spurious standby init tick',
          state: { wallThicknessMm: 100 },
        },
      )
      expect(blocked).toEqual({ accepted: false })
      expect(received).toHaveLength(0)

      // Activate frame -> subsequent observations are accepted and forwarded.
      active = true
      const accepted = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'Committed active slider move',
          state: { wallThicknessMm: 240 },
        },
      )
      expect(accepted).toEqual({ accepted: true })
      expect(received).toHaveLength(1)
      expect(received[0]!.summary).toBe('Committed active slider move')
    } finally {
      stop()
      channel.port1.close()
      channel.port2.close()
    }
  })

  test('clamps proactive_turn from untrusted sandbox iframes down to safe_checkpoint and tags fromSandbox', async () => {
    const received: SandboxObservation[] = []
    const channel = new MessageChannel()
    const host: BridgeHost = {
      client,
      capabilities: noCapabilities(),
      state: memoryState(),
      run: () => Promise.reject(new Error('unused')),
      onObservation: (obs) => {
        received.push(obs)
      },
    }
    const stop = serveBridge(rpcOver(channel.port1), host)
    const frame = rpcOver(channel.port2)

    try {
      const ok = await call<PageMethods, 'frame.observe'>(
        frame,
        'frame.observe',
        {
          kind: 'parameter_change',
          summary: 'Sandbox tried to force proactive LLM turn',
          delivery: 'proactive_turn',
          stratum: 'computational_result',
          evidence: {
            inputSnapshot: { wallThicknessMm: 300 },
            units: { wallThicknessMm: 'mm', lagHours: 'h' },
            assumptions: ['1D sinusoidal ambient cycle'],
            result: { lagHours: 5.4 },
            hypothesisId: 'xanhyp_1',
            stance: 'supports',
          },
        },
      )
      expect(ok).toEqual({ accepted: true })
      expect(received).toHaveLength(1)
      expect(received[0]!.delivery).toBe('safe_checkpoint')
      expect(received[0]!.fromSandbox).toBe(true)
      expect(received[0]!.stratum).toBe('computational_result')
      expect(received[0]!.evidence?.units).toEqual({
        wallThicknessMm: 'mm',
        lagHours: 'h',
      })
    } finally {
      stop()
      channel.port1.close()
      channel.port2.close()
    }
  })

  test('never coalesces or drops constraint_violation, finding_preserved, or computational_result with evidence even on shared coalescingKey', async () => {
    const sent: SandboxObservation[] = []
    const dispatch = createObservationDispatcher(async (obs) => {
      sent.push(obs)
      return { accepted: true }
    }, 30)

    const p1 = dispatch({
      kind: 'parameter_change',
      stratum: 'human_interaction',
      summary: 'Drag tick 1',
      coalescingKey: 'shared:key',
    })
    const comp1 = await dispatch({
      kind: 'parameter_change',
      stratum: 'computational_result',
      summary: 'Run 1 computed lag 4.1 h',
      coalescingKey: 'shared:key',
      evidence: {
        inputSnapshot: { wallMm: 200 },
        result: { lagHours: 4.1 },
      },
    })
    const comp2 = await dispatch({
      kind: 'parameter_change',
      stratum: 'computational_result',
      summary: 'Run 2 computed lag 5.2 h',
      coalescingKey: 'shared:key',
      evidence: {
        inputSnapshot: { wallMm: 260 },
        result: { lagHours: 5.2 },
      },
    })
    const viol = await dispatch({
      kind: 'constraint_violation',
      summary: 'Winter sun blocked',
      coalescingKey: 'shared:key',
    })
    const finding = await dispatch({
      kind: 'finding_preserved',
      summary: 'Diminishing lag past 260 mm',
      coalescingKey: 'shared:key',
    })

    expect([comp1, comp2, viol, finding]).toEqual([
      { accepted: true },
      { accepted: true },
      { accepted: true },
      { accepted: true },
    ])
    // All 4 durable records dispatched immediately without overwriting one another.
    expect(sent).toHaveLength(4)
    expect(sent.map((item) => item.summary)).toEqual([
      'Run 1 computed lag 4.1 h',
      'Run 2 computed lag 5.2 h',
      'Winter sun blocked',
      'Diminishing lag past 260 mm',
    ])

    // The transient drag tick still flushes cleanly after debounce.
    expect(await p1).toEqual({ accepted: true })
    expect(sent).toHaveLength(5)
  })

  test('window.theorem.experiments validates entries, lists records, and fences experiments.record behind AuthorityGate', async () => {
    let active = false
    const ledger: SandboxExperimentRecord[] = []
    const channel = new MessageChannel()
    const baseHost: BridgeHost = {
      client,
      capabilities: noCapabilities(),
      state: memoryState(),
      run: () => Promise.reject(new Error('unused')),
      onRecordExperiments: (entries: Array<SandboxExperimentInput>) => {
        for (const entry of entries) {
          ledger.push({
            ...entry,
            experimentId: `exp_${ledger.length + 1}`,
            createdAtMs: Date.now(),
          })
        }
        return entries.length
      },
      onListExperiments: () => [...ledger],
    }
    const authoritativeHost = createAuthoritativeHost(baseHost, {
      isAuthoritative: () => active,
      reason: () => 'standby frame preparing',
    })
    const stop = serveBridge(rpcOver(channel.port1), authoritativeHost)
    const frame = rpcOver(channel.port2)

    try {
      // Read-only experiments.list is allowed even while standby prepares.
      expect(await call<PageMethods, 'experiments.list'>(frame, 'experiments.list', {})).toEqual({
        experiments: [],
      })

      // Standby frame is fenced from recording into the experiment ledger.
      let deniedError: unknown
      try {
        await call<PageMethods, 'experiments.record'>(frame, 'experiments.record', {
          entries: [
            {
              label: 'Standby leak',
              inputs: { wallMm: 200 },
              outputs: { lagHours: 4.1 },
            },
          ],
        })
      } catch (err) {
        deniedError = err
      }
      expect(deniedError).toBeDefined()
      expect(String(deniedError)).toContain('fenced')
      expect(ledger).toHaveLength(0)

      // Direct BridgeDenied check on authoritativeHost wrapper.
      expect(() =>
        authoritativeHost.onRecordExperiments?.([
          { inputs: { x: 1 }, outputs: { y: 2 } },
        ]),
      ).toThrow(BridgeDenied)

      // Once active, experiments.record persists entries and experiments.list returns them.
      active = true
      const res = await call<PageMethods, 'experiments.record'>(
        frame,
        'experiments.record',
        {
          entries: [
            {
              label: 'Brick 240mm',
              inputs: { material: 'brick', wallMm: 240 },
              outputs: { lagHours: 4.8, peakIndoorC: 26.1 },
              units: { wallMm: 'mm', lagHours: 'h', peakIndoorC: 'degC' },
              assumptions: ['1D Fourier harmonic model'],
              executorKind: 'deterministic_program',
            },
          ],
        },
      )
      expect(res).toEqual({ recorded: 1 })
      const listed = await call<PageMethods, 'experiments.list'>(
        frame,
        'experiments.list',
        {},
      )
      expect(listed.experiments).toHaveLength(1)
      expect(listed.experiments[0]!.label).toBe('Brick 240mm')
    } finally {
      stop()
      channel.port1.close()
      channel.port2.close()
    }
  })
})
