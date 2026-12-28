// SOURCING: bun:test verifying the deterministic progressive-artifact invariants
// from PROGRESSIVE-ARTIFACTS-PLAN-REVIEW.md §3–§8:
// - AuthorityGate write/effect fencing during standby & revocation after swap
// - VisibleActivationReceipt never misreporting hidden/collapsed mounts
// - Standby boot crash & incompatible state migration aborting cleanly
// - Candidate supersession (N+2 ready discards slow N+1)
// - Safe swap deferral across active user drag + surviving user edit
// - Cancellation fencing late standby promotions & late writes
// - RunWriter head hydration at N > 0 & cross-revision child-run lineage
// - Workspace collapse persistence across Rev 1 -> Rev 2 (keyed by artifactId)
import { describe, expect, test } from 'bun:test'
import { backend } from '../../../test/blocks/artifact-backend'
import {
  ARTIFACT_RUNTIME_SCHEMA,
  digestBytes,
} from '@/lib/blocks/artifact-runtime'
import type { RunRef } from '@/lib/blocks/artifact-runtime'
import {
  BridgeDenied,
  createAuthoritativeHost,
} from '@/lib/blocks/bridge'
import type { BridgeHost } from '@/lib/blocks/bridge'
import { appArtifacts } from '@/lib/theorem/app-artifacts'
import {
  ArtifactRefused,
  RunWriter,
  reopenRun,
} from '@/lib/theorem/artifact-store'
import { Construction } from '@/lib/blocks/sdk/construction'
import type { StateCodec } from '@/lib/blocks/sdk/codec'
import {
  DurableConstruction,
  constructionRun,
  reopenConstruction,
} from '@/lib/blocks/sdk/durable'
import { MASS_DEFINITION, massMove } from '@/lib/blocks/sdk/mass'
import {
  takeWorkspaceOnArrival,
  useArtifactRuntimes,
} from '@/components/artifacts/artifact-runtime'
import type { TheoremArtifact } from '@/components/artifacts/artifact-model'
import { StandbySwapController } from './standby-swap-controller'
import type {
  StandbyFailure,
  VisibleActivationReceipt,
} from './standby-swap-controller'
import {
  detectExplicitReadinessPolicy,
  handoffStandbyState,
} from './block-frame'
import { APP_CONTROL, answerAppRequest } from '@/lib/blocks/app-operations'
import { ProceduralWorld } from '@/lib/blocks/procedural/world'
import { rpcOver, serve } from '@/lib/blocks/sandbox/protocol'
import type {
  FrameHandoffSnapshot,
  SandboxMethods,
} from '@/lib/blocks/sandbox/protocol'
import type { FrameConnection } from '@/lib/blocks/executor'

function mockHost() {
  const stateMap = new Map<string, Record<string, unknown>>()
  const listeners = new Map<string, Set<(v: Record<string, unknown>) => void>>()
  const calls: Array<string> = []

  const host: BridgeHost = {
    client: {
      read: async (path) => {
        calls.push(`files.read:${path}`)
        return {
          bytes: new TextEncoder().encode('hello'),
          hash: 'h1',
          size: 5,
          mtimeMs: 1,
        }
      },
      tree: async () => {
        calls.push('files.tree')
        return []
      },
      write: async (path, text) => {
        calls.push(`files.write:${path}:${text}`)
        return { hash: 'h2' }
      },
    },
    state: {
      snapshot: (name) => ({ ...(stateMap.get(name) ?? {}) }),
      set: async (name, key, value) => {
        calls.push(`state.set:${name}:${key}`)
        const next = { ...(stateMap.get(name) ?? {}), [key]: value }
        stateMap.set(name, next)
        for (const l of listeners.get(name) ?? []) l(next)
      },
      delete: async (name, key) => {
        calls.push(`state.delete:${name}:${key}`)
        const next = { ...(stateMap.get(name) ?? {}) }
        delete next[key]
        stateMap.set(name, next)
        for (const l of listeners.get(name) ?? []) l(next)
      },
      subscribe: (name, listener) => {
        const set = listeners.get(name) ?? new Set()
        set.add(listener)
        listeners.set(name, set)
        return () => set.delete(listener)
      },
    },
    db: {
      call: async (name, method) => {
        calls.push(`db.${method}:${name}`)
        return { ok: true }
      },
      subscribe: () => () => {},
    },
    run: async (target) => {
      calls.push(`run:${target}`)
      return { status: 'queued', target, message: 'ok' }
    },
    dossier: {
      ask: async (text) => {
        calls.push(`dossier.ask:${text}`)
      },
      state: () => ({ available: true, running: false, messages: [] }),
      subscribe: () => () => {},
      source: () => true,
    },
    recording: async () => {
      calls.push('trace.recording')
      return new Uint8Array([1, 2, 3])
    },
    artifacts: {
      record: async () => {
        calls.push('artifacts.record')
        return { through: '0', source: {} }
      },
      result: async () => {
        calls.push('artifacts.result')
        return { id: 'sha256:0' }
      },
      resolve: async () => {
        calls.push('artifacts.resolve')
        return { status: 'available' }
      },
      source: () => ({ kind: 'document' }),
      open: async () => {
        calls.push('artifacts.open')
        return { result: {}, bytes: new Uint8Array() }
      },
      run: async () => {
        calls.push('artifacts.run')
        return { run: {} as RunRef, observations: [], checkpoints: [] }
      },
    },
    capability: {
      scope: [{ instanceId: 'cap-1', methods: ['describe', 'query', 'invoke'], actions: ['go'] }],
      describe: async () => {
        calls.push('capability.describe')
        return {}
      },
      query: async () => {
        calls.push('capability.query')
        return {}
      },
      invoke: async () => {
        calls.push('capability.invoke')
        return {}
      },
    },
    compute: {
      call: async (req) => {
        calls.push(`compute.call:${JSON.stringify(req)}`)
        return { status: 'ok' }
      },
      output: async () => {
        calls.push('compute.output')
        return { bytes: new Uint8Array(), mediaType: 'application/octet-stream' }
      },
    },
    onSelection: (sel) => {
      calls.push(`selection:${sel.text}`)
    },
    onSnapshot: (html) => {
      calls.push(`snapshot:${html}`)
    },
  }
  return { host, calls, stateMap }
}

describe('AuthorityGate single-owner write/effect fencing (Failure Mode #9)', () => {
  test('standby frame can read snapshot/state but is fenced from every write & external effect; swap atomically transfers authority', async () => {
    const { host, calls } = mockHost()
    let activeOwner: 'rev1' | 'rev2' = 'rev1'

    const rev1Host = createAuthoritativeHost(host, {
      isAuthoritative: () => activeOwner === 'rev1',
    })
    const rev2Host = createAuthoritativeHost(host, {
      isAuthoritative: () => activeOwner === 'rev2',
    })

    // Rev 1 (active) can write.
    await rev1Host.state.set('sim', 'mass', 42)
    expect(rev1Host.state.snapshot('sim')).toEqual({ mass: 42 })

    // Rev 2 (standby) can read the live state & read-only endpoints.
    expect(rev2Host.state.snapshot('sim')).toEqual({ mass: 42 })
    await expect(rev2Host.client.read('a.txt')).resolves.toBeDefined()
    await expect(rev2Host.db!.call('g', 'query', {})).resolves.toBeDefined()
    await expect(rev2Host.artifacts!.resolve({})).resolves.toBeDefined()
    await expect(
      rev2Host.compute!.call({ action: 'status' }),
    ).resolves.toBeDefined()

    // Rev 2 (standby) is fenced from EVERY shared write & external effect.
    expect(() => rev2Host.state.set('sim', 'mass', 99)).toThrow(BridgeDenied)
    expect(() => rev2Host.state.delete('sim', 'mass')).toThrow(BridgeDenied)
    expect(() => rev2Host.client.write('a.txt', 'bad')).toThrow(BridgeDenied)
    expect(() => rev2Host.db!.call('g', 'mutate', {})).toThrow(BridgeDenied)
    expect(() => rev2Host.run('agent')).toThrow(BridgeDenied)
    expect(() => rev2Host.dossier!.ask('hi', { subject: 's' } as never)).toThrow(
      BridgeDenied,
    )
    expect(() => rev2Host.recording!({} as never)).toThrow(BridgeDenied)
    expect(() => rev2Host.artifacts!.record({}, 'd', [])).toThrow(BridgeDenied)
    expect(() =>
      rev2Host.artifacts!.result({}, new Uint8Array()),
    ).toThrow(BridgeDenied)
    expect(() =>
      rev2Host.capability!.invoke({
        instanceId: 'cap-1',
        actionKey: 'go',
        inputs: {},
      }),
    ).toThrow(BridgeDenied)
    expect(() =>
      rev2Host.compute!.call({ action: 'submit', code: '1+1' }),
    ).toThrow(BridgeDenied)

    // Standby selection/snapshot callbacks are silently dropped.
    rev2Host.onSelection?.({ text: 'standby-leak' })
    rev2Host.onSnapshot?.('<p>standby</p>')
    expect(calls.some((c) => c.includes('standby'))).toBe(false)
    expect(rev1Host.state.snapshot('sim')).toEqual({ mass: 42 })

    // Atomic ownership transfer: Rev 1 is immediately revoked, Rev 2 becomes authoritative.
    activeOwner = 'rev2'
    expect(() => rev1Host.state.set('sim', 'mass', 1)).toThrow(BridgeDenied)
    await rev2Host.state.set('sim', 'mass', 55)
    expect(rev2Host.state.snapshot('sim')).toEqual({ mass: 55 })
  })
})

describe('StandbySwapController deterministic failure modes (#1–#6)', () => {
  test('Failure Mode #1: collapsed/hidden activation reports visibleActive=false & collapsedOrHidden=true', () => {
    const receipts: Array<VisibleActivationReceipt> = []
    let visible = false
    const controller = new StandbySwapController<string>({
      artifactId: 'art-1',
      documentId: 'doc-1',
      isVisible: () => visible,
      isHidden: () => false,
      onPromote: (_next, _prev, receipt) => receipts.push(receipt),
    })

    const r1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: 'f1', dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)
    expect(receipts).toHaveLength(1)
    expect(receipts[0]!.visibleActive).toBe(false)
    expect(receipts[0]!.collapsedOrHidden).toBe(true)

    // When visible, Rev 2 promotion reports visibleActive=true & collapsedOrHidden=false.
    visible = true
    const r2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: 'f2',
      dispose: () => {},
    })!
    controller.markConnected(r2.slotId)
    controller.markReadySignal(r2.slotId, {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    })
    expect(receipts).toHaveLength(2)
    expect(receipts[1]!.visibleActive).toBe(true)
    expect(receipts[1]!.collapsedOrHidden).toBe(false)
    expect(receipts[1]!.sourceRevision).toBe(2)
  })

  test('Failure Mode #2: candidate boot crash disposes standby and leaves Rev 1 live & authoritative', () => {
    const disposed: Array<string> = []
    const failures: Array<StandbyFailure> = []
    const controller = new StandbySwapController<string>({
      documentId: 'doc-crash',
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
      onStandbyFailed: (f) => failures.push(f),
    })

    const r1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: 'f1', dispose: () => disposed.push('f1') },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)
    const gate1 = controller.authorityGateFor(r1.slotId)
    expect(gate1.isAuthoritative()).toBe(true)

    const r2 = controller.beginCandidate({
      src: 'blob:rev2-crash',
      revision: 2,
      handle: 'f2',
      dispose: () => disposed.push('f2'),
    })!
    const gate2 = controller.authorityGateFor(r2.slotId)
    expect(gate2.isAuthoritative()).toBe(false)

    // Standby crashes on startup -> aborted immediately, Rev 1 stays live.
    expect(controller.reportError(r2.slotId, { message: 'ReferenceError: boom' })).toBe(true)
    expect(disposed).toEqual(['f2'])
    expect(failures).toHaveLength(1)
    expect(failures[0]!.reason).toContain('boom')
    expect(controller.active?.src).toBe('blob:rev1')
    expect(controller.standby).toBeUndefined()
    expect(gate1.isAuthoritative()).toBe(true)
    expect(gate2.isAuthoritative()).toBe(false)
  })

  test('Failure Mode #3: incompatible state migration aborts standby and keeps Rev 1 + persisted store intact', async () => {
    const fake = backend()
    const rev1Source = {
      kind: 'document' as const,
      documentId: 'doc-migrate',
      position: '1',
      contentDigest: 'sha256:rev1',
    }
    const rev2Source = {
      kind: 'document' as const,
      documentId: 'doc-migrate',
      position: '2',
      contentDigest: 'sha256:rev2',
    }
    const storeRev1 = appArtifacts(
      { documentId: 'doc-migrate', revision: { position: 1, contentDigest: 'sha256:rev1' } },
      fake.store,
    )
    const storeRev2 = appArtifacts(
      { documentId: 'doc-migrate', revision: { position: 2, contentDigest: 'sha256:rev2' } },
      fake.store,
    )

    // Save Rev 1 scene state.
    const c1 = new Construction({ definitions: [MASS_DEFINITION], source: rev1Source })
    c1.define(massMove)
    c1.instantiate({
      id: 'mass/1',
      definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
    })
    const durable1 = new DurableConstruction({
      construction: c1,
      store: storeRev1,
      artifact: 'art-migrate',
    })
    await c1.dispatch('mass.move', {
      target: { id: 'mass/1', definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version } },
      args: { x: 2.5, y: 1.5 },
      entry: 'pointer',
    })
    await durable1.commit()
    durable1.dispose()

    // Rev 2 defines an incompatible v2 codec (no migrate from v1 -> readState refuses).
    const incompatibleCodec: StateCodec<{ position: { x: number; y: number } }> = {
      name: 'mass-v2',
      version: '2',
      encode: (s) => s,
      decode: () => {
        throw new Error('cannot read v1')
      },
    }
    const rev2Definition = {
      ...MASS_DEFINITION,
      version: '2',
      state: { ...MASS_DEFINITION.state, codec: incompatibleCodec },
    }

    const disposed: Array<string> = []
    const failures: Array<StandbyFailure> = []
    let resolveFailed!: () => void
    const failedPromise = new Promise<void>((resolve) => {
      resolveFailed = resolve
    })
    const controller = new StandbySwapController<string>({
      documentId: 'doc-migrate',
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
      onStandbyFailed: (f) => {
        failures.push(f)
        resolveFailed()
      },
    })

    const r1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: 'f1', dispose: () => disposed.push('f1') },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)

    const r2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: 'f2',
      dispose: () => disposed.push('f2'),
      verifyReady: async () => {
        const check = await reopenConstruction({
          store: storeRev2,
          runId: constructionRun({ artifact: 'art-migrate' }).id,
          definitions: [rev2Definition],
          source: rev2Source,
        })
        return check.status === 'opened'
          ? { ok: true }
          : { ok: false, reason: check.reason.message }
      },
    })!
    controller.markConnected(r2.slotId)
    controller.markLayoutReady(r2.slotId)
    await failedPromise

    expect(disposed).toEqual(['f2'])
    expect(failures).toHaveLength(1)
    expect(controller.active?.src).toBe('blob:rev1')
    // Persisted Rev 1 state is still untouched and readable under Rev 1's codec.
    const stillGood = await reopenConstruction({
      store: storeRev1,
      runId: constructionRun({ artifact: 'art-migrate' }).id,
      definitions: [MASS_DEFINITION],
      source: rev1Source,
    })
    expect(stillGood.status).toBe('opened')
    if (stillGood.status === 'opened') {
      expect(stillGood.construction.state('mass/1')).toEqual({
        position: { x: 2.5, y: 1.5 },
      })
    }
  })

  test('Failure Mode #4: supersession — N+2 ready discards slow N+1 with bounded standby slots', () => {
    const disposed: Array<string> = []
    const promoted: Array<string> = []
    const controller = new StandbySwapController<string>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: (next) => promoted.push(next.handle),
    })

    const r1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: 'rev1', dispose: () => disposed.push('rev1') },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)

    // Slow Rev 2 enters standby.
    const r2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: 'rev2',
      dispose: () => disposed.push('rev2'),
    })!
    // Newer Rev 3 arrives before Rev 2 finishes -> immediately disposes Rev 2!
    const r3 = controller.beginCandidate({
      src: 'blob:rev3',
      revision: 3,
      handle: 'rev3',
      dispose: () => disposed.push('rev3'),
    })!
    expect(disposed).toEqual(['rev2'])

    // Late completion from superseded Rev 2 is ignored.
    controller.markConnected(r2.slotId)
    controller.markLayoutReady(r2.slotId)
    expect(controller.active?.handle).toBe('rev1')

    // Rev 3 becomes ready -> swaps directly from Rev 1 to Rev 3 and retires Rev 1.
    controller.markConnected(r3.slotId)
    controller.markLayoutReady(r3.slotId)
    expect(controller.active?.handle).toBe('rev3')
    expect(disposed).toEqual(['rev2', 'rev1'])
    expect(promoted).toEqual(['rev1', 'rev3'])
  })

  test('Failure Mode #5: user edit during standby preparation defers swap across drag and survives into Rev 2', async () => {
    const { host } = mockHost()
    const controller = new StandbySwapController<string>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
    })

    const r1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: 'rev1', dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)
    const rev1Host = createAuthoritativeHost(host, controller.authorityGateFor(r1.slotId))

    // Rev 2 starts preparing in standby while user begins dragging.
    const r2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: 'rev2',
      dispose: () => {},
    })!
    const rev2Host = createAuthoritativeHost(host, controller.authorityGateFor(r2.slotId))
    const rev2Observed: Array<Record<string, unknown>> = []
    rev2Host.state.subscribe('sim', (snap) => rev2Observed.push(snap))

    controller.setUserInteracting(true)
    // User edits shared state on Rev 1 during standby preparation.
    await rev1Host.state.set('sim', 'angle', 37.5)

    // Rev 2 finishes preparing while user is still dragging -> swap MUST defer!
    controller.markConnected(r2.slotId)
    controller.markLayoutReady(r2.slotId)
    expect(controller.active?.handle).toBe('rev1')
    expect(controller.standby?.handle).toBe('rev2')

    // User releases pointer -> swap completes atomically, Rev 2 already holds the live edit!
    controller.setUserInteracting(false)
    expect(controller.active?.handle).toBe('rev2')
    expect(rev2Host.state.snapshot('sim')).toEqual({ angle: 37.5 })
    expect(rev2Observed.at(-1)).toEqual({ angle: 37.5 })
    // Late write from retired Rev 1 is fenced!
    expect(() => rev1Host.state.set('sim', 'angle', 0)).toThrow(BridgeDenied)
  })

  test('Failure Mode #6: user cancellation fences late standby completion and late old-owner writes', () => {
    const { host } = mockHost()
    const disposed: Array<string> = []
    const controller = new StandbySwapController<string>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
    })

    const r1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: 'rev1', dispose: () => disposed.push('rev1') },
      { initialActive: true },
    )!
    controller.markConnected(r1.slotId)
    controller.markLayoutReady(r1.slotId)
    const rev1Host = createAuthoritativeHost(host, controller.authorityGateFor(r1.slotId))

    const r2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: 'rev2',
      dispose: () => disposed.push('rev2'),
    })!
    const rev2Host = createAuthoritativeHost(host, controller.authorityGateFor(r2.slotId))

    controller.cancel()
    expect(disposed).toEqual(['rev2'])
    expect(controller.standby).toBeUndefined()

    // Late standby completion cannot promote after cancellation.
    controller.markConnected(r2.slotId)
    controller.markLayoutReady(r2.slotId)
    expect(controller.active?.handle).toBe('rev1')
    expect(controller.beginCandidate({ src: 'blob:rev3', revision: 3, handle: 'rev3', dispose: () => disposed.push('rev3') })).toBeNull()
    expect(disposed).toEqual(['rev2', 'rev3'])

    // Both old and standby hosts are fenced after cancellation.
    expect(() => rev1Host.state.set('sim', 'k', 1)).toThrow(BridgeDenied)
    expect(() => rev2Host.state.set('sim', 'k', 2)).toThrow(BridgeDenied)
  })
})

describe('RunWriter nonzero head hydration & cross-revision DurableConstruction lineage (Failure Mode #7)', () => {
  test('RunWriter hydrates head when reopening an existing run at N > 0 without artifact_chunk_out_of_order', async () => {
    const fake = backend()
    const runRef: RunRef = {
      schema: ARTIFACT_RUNTIME_SCHEMA,
      id: 'construction:hydrate-demo',
      source: {
        kind: 'document',
        documentId: 'doc-h',
        position: '1',
        contentDigest: 'sha256:h1',
      },
      engine: {
        kind: 'theorem.construction-log',
        version: '1',
        adapter: { schema: 'theorem.artifact-sdk/1', version: '1' },
        observation: { schema: 'theorem.construction/1', version: '1' },
        capabilities: [],
      },
      domains: ['x-construction'],
      reproducibility: 'recorded',
    }

    const mkObs = async (i: number) => {
      const state = JSON.stringify({ step: i })
      const stateDigest = await digestBytes(new TextEncoder().encode(state))
      return { index: String(i), time: String(i), stateDigest, state }
    }

    // First session writes observations 0, 1, 2.
    const w1 = new RunWriter(fake.store, runRef)
    await w1.append('x-construction', [await mkObs(0), await mkObs(1), await mkObs(2)])
    await w1.settled()
    expect(w1.through).toBe(2n)

    // Second session creates a fresh RunWriter (next = 0n initially) and appends index 3.
    const w2 = new RunWriter(fake.store, runRef)
    await w2.append('x-construction', [await mkObs(3)])
    await w2.settled()
    expect(w2.through).toBe(3n)

    // Reopen verifies contiguous observations 0..3 across both sessions.
    const reopened = await reopenRun(fake.store, runRef.id)
    expect(reopened.observations.map((o) => o.index)).toEqual(['0', '1', '2', '3'])

    // Attempting to append under a different ArtifactSourceRef to the same run id is refused.
    const mutatedRunRef: RunRef = {
      ...runRef,
      source: {
        kind: 'document',
        documentId: 'doc-h',
        position: '2',
        contentDigest: 'sha256:h2',
      },
    }
    const wConflict = new RunWriter(fake.store, mutatedRunRef)
    await expect(
      wConflict.append('x-construction', [await mkObs(4)]),
    ).rejects.toBeInstanceOf(ArtifactRefused)
  })

  test('DurableConstruction forks a parent-linked revision-scoped child run on Rev 1 -> Rev 2 swap', async () => {
    const fake = backend()
    const rev1Source = {
      kind: 'document' as const,
      documentId: 'doc-lineage',
      position: '1',
      contentDigest: 'sha256:aaaaaaaaaaaaaaaa',
    }
    const rev2Source = {
      kind: 'document' as const,
      documentId: 'doc-lineage',
      position: '2',
      contentDigest: 'sha256:bbbbbbbbbbbbbbbb',
    }
    const storeRev1 = appArtifacts(
      { documentId: 'doc-lineage', revision: { position: 1, contentDigest: 'sha256:aaaaaaaaaaaaaaaa' } },
      fake.store,
    )
    const storeRev2 = appArtifacts(
      { documentId: 'doc-lineage', revision: { position: 2, contentDigest: 'sha256:bbbbbbbbbbbbbbbb' } },
      fake.store,
    )

    // Rev 1: create and edit scene (observations 0, 1, 2).
    const c1 = new Construction({ definitions: [MASS_DEFINITION], source: rev1Source })
    c1.define(massMove)
    c1.instantiate({
      id: 'mass/a',
      definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version },
    })
    const d1 = new DurableConstruction({
      construction: c1,
      store: storeRev1,
      artifact: 'orbital-lab',
    })
    await d1.saved()
    await c1.dispatch('mass.move', {
      target: { id: 'mass/a', definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version } },
      args: { x: 1, y: 2 },
      entry: 'pointer',
    })
    await d1.saved()
    const r1Receipt = await d1.commit()
    expect(r1Receipt.at.runId).toBe('construction:orbital-lab')
    d1.dispose()

    // Same-revision reopen (Rev 1 reload): continues the SAME run via RunWriter head hydration!
    const sameRevReopen = await reopenConstruction({
      store: storeRev1,
      runId: r1Receipt.at.runId,
      definitions: [MASS_DEFINITION],
      register: (c) => void c.define(massMove),
      source: rev1Source,
    })
    expect(sameRevReopen.status).toBe('opened')
    if (sameRevReopen.status !== 'opened') return
    expect(sameRevReopen.resume.requiresChildRun).toBe(false)
    const d1Reload = new DurableConstruction({
      construction: sameRevReopen.construction,
      store: storeRev1,
      artifact: 'orbital-lab',
      resume: sameRevReopen.resume,
    })
    await sameRevReopen.construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version } },
      args: { x: 2, y: 3 },
      entry: 'pointer',
    })
    const reloadReceipt = await d1Reload.commit()
    expect(reloadReceipt.at.runId).toBe('construction:orbital-lab')
    expect(reloadReceipt.at.index).toBe('2')
    d1Reload.dispose()

    // Cross-revision swap (Rev 1 -> Rev 2): forks a revision-scoped child run with immutable Rev 2 source!
    const rev2Reopen = await reopenConstruction({
      store: storeRev2,
      runId: 'construction:orbital-lab',
      definitions: [MASS_DEFINITION],
      register: (c) => void c.define(massMove),
      source: rev2Source,
    })
    expect(rev2Reopen.status).toBe('opened')
    if (rev2Reopen.status !== 'opened') return
    expect(rev2Reopen.resume.requiresChildRun).toBe(true)
    expect(rev2Reopen.resume.logicalObservations).toBe('3')

    const d2 = new DurableConstruction({
      construction: rev2Reopen.construction,
      store: storeRev2,
      artifact: 'orbital-lab',
      resume: rev2Reopen.resume,
      source: rev2Source,
    })
    await d2.saved()
    expect(d2.runId).toBe('construction:orbital-lab:rev-2:bbbbbbbbbbbb')
    expect(d2.lineage).toEqual({
      artifact: 'orbital-lab',
      parentRunId: 'construction:orbital-lab',
      parentObservationIndex: '2',
      parentStateDigest: rev2Reopen.at.stateDigest,
      logicalObservationOffset: '3',
      parentSource: rev1Source,
    })
    expect(d2.logicalIndexOf(0n)).toBe('3')
    expect(d2.localIndexOf(3n)).toBe('0')
    expect(d2.localIndexOf(2n)).toBeUndefined()

    // User makes a new edit in Rev 2 -> writes local index 1 (logical index 4).
    await rev2Reopen.construction.dispatch('mass.move', {
      target: { id: 'mass/a', definition: { id: MASS_DEFINITION.id, version: MASS_DEFINITION.version } },
      args: { x: 5, y: -1 },
      entry: 'pointer',
    })
    const rev2Edit = await d2.commit()
    expect(rev2Edit.at.runId).toBe(d2.runId)
    expect(rev2Edit.at.index).toBe('1')
    expect(rev2Edit.logicalIndex).toBe('4')
    d2.dispose()

    // Verify both runs are independently readable with immutable source refs!
    const parentRun = await reopenRun(fake.store, 'construction:orbital-lab')
    const childRun = await reopenRun(fake.store, d2.runId)
    expect(parentRun.run.source).toEqual(rev1Source)
    expect(parentRun.observations.map((o) => o.index)).toEqual(['0', '1', '2'])
    expect(childRun.run.source).toEqual(rev2Source)
    expect(childRun.observations.map((o) => o.index)).toEqual(['0', '1'])
  })
})

describe('Workspace collapse persistence across revisions (Failure Mode #10)', () => {
  test('workspace collapsed by user on Rev 1 stays collapsed when Rev 2 arrives for the same artifactId', () => {
    const store = useArtifactRuntimes.getState()
    store.reset()

    const rev1Artifact: TheoremArtifact = {
      artifactId: 'art-progressive',
      partId: 'part-rev-1',
      documentId: 'doc-prog',
      title: 'Progressive App',
      kind: 'html-app',
      revision: 1,
      payload: { documentId: 'doc-prog', revision: { position: 1 } },
    } as unknown as TheoremArtifact

    const rev2Artifact: TheoremArtifact = {
      ...rev1Artifact,
      partId: 'part-rev-2',
      revision: 2,
      payload: { documentId: 'doc-prog', revision: { position: 2 } },
    } as unknown as TheoremArtifact

    // Rev 1 arrives under Follow -> expands workspace.
    const runtimeId = store.attach({
      viewId: 'inline:part-rev-1',
      surface: 'inline',
      artifactId: rev1Artifact.artifactId,
      documentId: 'doc-prog',
      artifact: rev1Artifact,
      renderer: 'theorem-app',
      title: 'Progressive App',
    })
    takeWorkspaceOnArrival('inline:part-rev-1', true, rev1Artifact.artifactId)
    expect(useArtifactRuntimes.getState().expanded).toBe(runtimeId)

    // User explicitly collapses workspace.
    useArtifactRuntimes.getState().restore(runtimeId)
    expect(useArtifactRuntimes.getState().expanded).toBeUndefined()

    // Rev 2 arrives with a NEW partId/viewId for the SAME artifactId -> stays collapsed!
    useArtifactRuntimes.getState().attach({
      viewId: 'inline:part-rev-2',
      surface: 'inline',
      artifactId: rev2Artifact.artifactId,
      documentId: 'doc-prog',
      artifact: rev2Artifact,
      renderer: 'theorem-app',
      title: 'Progressive App',
    })
    takeWorkspaceOnArrival('inline:part-rev-2', true, rev2Artifact.artifactId)
    expect(useArtifactRuntimes.getState().expanded).toBeUndefined()

    useArtifactRuntimes.getState().reset()
  })
})

describe('Explicit 3D/procedural scene readiness policy (Gap 1)', () => {
  test('detects explicit scene readiness statically from procedural/3D imports and meta tags', () => {
    expect(
      detectExplicitReadinessPolicy(
        '<script type="text/theorem-source">import { ProceduralStageView } from "@theorem/procedural"</script>',
      ),
    ).toEqual({
      explicitOnly: true,
      kind: 'procedural',
      requireSceneEvidence: true,
    })
    expect(
      detectExplicitReadinessPolicy(
        '<script type="text/theorem-source">import * as THREE from "@theorem/three"</script>',
      ),
    ).toEqual({
      explicitOnly: true,
      kind: '3d',
      requireSceneEvidence: true,
    })
    expect(
      detectExplicitReadinessPolicy(
        '<meta name="theorem:readiness" content="scene" />',
      ),
    ).toEqual({
      explicitOnly: true,
      kind: 'scene',
      requireSceneEvidence: true,
    })
    expect(
      detectExplicitReadinessPolicy(
        '<meta name="theorem:readiness" content="explicit" />',
      ),
    ).toEqual({
      explicitOnly: true,
      kind: 'app',
      requireSceneEvidence: false,
    })
    expect(
      detectExplicitReadinessPolicy('<!doctype html><div>Plain app</div>'),
    ).toBeUndefined()
  })

  test('layout fallback and incomplete ready signals never promote a scene requiring explicit evidence', () => {
    const receipts: Array<VisibleActivationReceipt> = []
    const controller = new StandbySwapController<{ label: string }>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: (_next, _prev, receipt) => receipts.push(receipt),
    })

    // Initial active frame (ordinary app)
    const rev1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: { label: 'rev1' }, dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(rev1.slotId)
    controller.markLayoutReady(rev1.slotId)
    expect(receipts).toHaveLength(1)
    expect(receipts[0]!.readinessSource).toBe('layout-fallback')

    // Standby 3D scene requiring explicit scene evidence
    const rev2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: { label: 'rev2' },
      dispose: () => {},
      readinessPolicy: {
        explicitOnly: true,
        kind: 'procedural',
        requireSceneEvidence: true,
      },
    })!
    controller.markConnected(rev2.slotId)
    // Layout resize MUST NOT promote
    controller.markLayoutReady(rev2.slotId)
    expect(controller.active?.src).toBe('blob:rev1')
    expect(controller.standby?.src).toBe('blob:rev2')

    // Bare ready signal missing stateRestored & firstSubjectRendered MUST NOT promote
    controller.markReadySignal(rev2.slotId, {
      hydrated: true,
      subjectRendered: true,
      interactionReady: true,
    })
    expect(controller.active?.src).toBe('blob:rev1')

    // Complete scene evidence DOES promote and records readinessSource: 'explicit-scene'
    controller.markReadySignal(rev2.slotId, {
      kind: 'procedural',
      hydrated: true,
      stateRestored: true,
      subjectRendered: true,
      firstSubjectRendered: true,
      shadersReady: true,
      drawnPrimitives: 420,
      interactionReady: true,
    })
    expect(controller.active?.src).toBe('blob:rev2')
    expect(receipts).toHaveLength(2)
    expect(receipts[1]!.readinessSource).toBe('explicit-scene')
    expect(receipts[1]!.stateRestored).toBe(true)
    expect(receipts[1]!.firstSubjectRendered).toBe(true)
  })
})

describe('In-iframe pointer drag and IME composition deferral (Gap 2)', () => {
  test('defers verification and swap during active in-iframe pointer drag and IME composition, ignoring standby events', async () => {
    let handoffCalls = 0
    const statuses: Array<{ deferringForInteraction: boolean }> = []
    const controller = new StandbySwapController<{ label: string }>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: () => {},
      onStatusChange: (status) => statuses.push({ deferringForInteraction: status.deferringForInteraction }),
    })

    const rev1 = controller.beginCandidate(
      { src: 'blob:rev1', revision: 1, handle: { label: 'rev1' }, dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(rev1.slotId)
    controller.markLayoutReady(rev1.slotId)

    // User begins dragging inside the active iframe
    controller.setIframeInteraction(rev1.slotId, { kind: 'pointer', active: true })

    const rev2 = controller.beginCandidate({
      src: 'blob:rev2',
      revision: 2,
      handle: { label: 'rev2' },
      dispose: () => {},
      verifyReady: async () => {
        handoffCalls += 1
        return { ok: true }
      },
    })!
    controller.markConnected(rev2.slotId)
    controller.markReadySignal(rev2.slotId, { hydrated: true, subjectRendered: true, interactionReady: true })

    // Swap AND live handoff verification must remain deferred until pointer release!
    expect(controller.active?.src).toBe('blob:rev1')
    expect(controller.standby?.src).toBe('blob:rev2')
    expect(handoffCalls).toBe(0)
    expect(statuses.at(-1)?.deferringForInteraction).toBe(true)

    // Standby slot trying to clear interaction is ignored (non-authoritative)
    controller.setIframeInteraction(rev2.slotId, { kind: 'pointer', active: false })
    expect(controller.active?.src).toBe('blob:rev1')

    // User starts IME composition before releasing pointer -> still deferred when pointer ends
    controller.setIframeInteraction(rev1.slotId, { kind: 'composition', active: true })
    controller.setIframeInteraction(rev1.slotId, { kind: 'pointer', active: false })
    expect(controller.active?.src).toBe('blob:rev1')
    expect(handoffCalls).toBe(0)

    // IME composition ends -> handoff verification runs once with final state and swaps cleanly!
    controller.setIframeInteraction(rev1.slotId, { kind: 'composition', active: false })
    await Promise.resolve()
    await Promise.resolve()
    expect(handoffCalls).toBe(1)
    expect(controller.active?.src).toBe('blob:rev2')
  })
})

function buildSampleProceduralWorld(extraBox = false): ProceduralWorld {
  const nodes = [
    { id: 'clock', opType: 'time.clock', family: 'TIMING' as const, label: 'Clock', params: {}, position: { x: 0, y: 0 } },
    {
      id: 'box',
      opType: 'geom.box',
      family: 'GEOMETRY' as const,
      label: 'Pavilion',
      params: { width: 4, height: 2.5, depth: 3, center: [0, 1.25, 0], color: '#38bdf8' },
      position: { x: 160, y: 0 },
    },
    ...(extraBox
      ? [
          {
            id: 'canopy',
            opType: 'geom.box',
            family: 'GEOMETRY' as const,
            label: 'Canopy',
            params: { width: 5, height: 0.4, depth: 4, center: [0, 3.1, 0], color: '#fbbf24' },
            position: { x: 160, y: 120 },
          },
          {
            id: 'merge',
            opType: 'geom.merge',
            family: 'GEOMETRY' as const,
            label: 'Merge',
            params: {},
            position: { x: 340, y: 40 },
          },
        ]
      : []),
    {
      id: 'camera',
      opType: 'camera.rig',
      family: 'CAMERA' as const,
      label: 'Camera',
      params: {
        offset: [0, 0, 0],
        waypoints: [
          { t: 0, position: [6, 5, 9], target: [0, 1.5, 0], fovDeg: 46, orthoBlend: 0, orthoHeight: 16 },
        ],
      },
      position: { x: 340, y: 180 },
    },
    {
      id: 'render',
      opType: 'render.lineScene',
      family: 'RENDER' as const,
      label: 'Render',
      params: { showHiddenLines: true },
      position: { x: 540, y: 80 },
    },
    {
      id: 'comp',
      opType: 'comp.imageBlend',
      family: 'COMP' as const,
      label: 'Composite',
      params: { opacity: 0, mode: 'crossfade' },
      position: { x: 740, y: 80 },
    },
  ]
  const edges = extraBox
    ? [
        { id: 'e1', fromNode: 'box', fromPort: 'geometry', toNode: 'merge', toPort: 'g0' },
        { id: 'e2', fromNode: 'canopy', fromPort: 'geometry', toNode: 'merge', toPort: 'g1' },
        { id: 'e3', fromNode: 'merge', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' },
        { id: 'e4', fromNode: 'camera', fromPort: 'camera', toNode: 'render', toPort: 'camera' },
        { id: 'e5', fromNode: 'render', fromPort: 'render', toNode: 'comp', toPort: 'scene' },
      ]
    : [
        { id: 'e1', fromNode: 'box', fromPort: 'geometry', toNode: 'render', toPort: 'geometry' },
        { id: 'e2', fromNode: 'camera', fromPort: 'camera', toNode: 'render', toPort: 'camera' },
        { id: 'e3', fromNode: 'render', fromPort: 'render', toNode: 'comp', toPort: 'scene' },
      ]
  return new ProceduralWorld({
    id: 'pavilion-world',
    title: 'Pavilion',
    timeline: { duration: 10, fps: 30, currentTime: 0, playing: false, seed: 7 },
    nodes,
    edges,
    outputNodeId: 'comp',
  })
}

describe('Procedural state handoff and live world app.control route (Gap 3)', () => {
  test('ProceduralWorld.adoptHandoff preserves timeline, camera, and node edits onto an expanded replacement and refuses invalid schemas', () => {
    const rev1 = buildSampleProceduralWorld(false)
    rev1.seek(3.4)
    rev1.setPlaying(true)
    rev1.setNodeParams('box', { width: 6.5, height: 3.2 }, 'Human resized pavilion')
    rev1.setNodeParams('camera', { offset: [1.25, 0.5, -0.75] }, 'Human panned camera')

    const snapshot: FrameHandoffSnapshot = {
      schema: 'theorem.procedural-handoff/1',
      required: true,
      revision: rev1.revision,
      stateDigest: rev1.getLatestEvaluation().stateDigest,
      payload: { package: rev1.exportPackage() },
    }

    // Rev 2 adds a new `canopy` node & `merge` node, then adopts Rev 1 live state
    const rev2 = buildSampleProceduralWorld(true)
    const adopted = rev2.adoptHandoff(snapshot)
    expect(adopted.ok).toBe(true)
    expect(rev2.getTimeline().currentTime).toBeCloseTo(3.4, 3)
    expect(rev2.getTimeline().playing).toBe(true)
    expect(rev2.getNode('box')?.params.width).toBe(6.5)
    expect(rev2.getNode('box')?.params.height).toBe(3.2)
    expect(rev2.getNode('camera')?.params.offset).toEqual([1.25, 0.5, -0.75])
    // Rev 2's new `canopy` node is preserved alongside Rev 1's live state, and real 3D geometry evaluates!
    expect(rev2.getNode('canopy')).toBeDefined()
    const meshes = rev2.getLatestEvaluation().composite?.scene?.geometry.meshes ?? []
    expect(meshes.length).toBeGreaterThanOrEqual(2)
    expect(meshes.reduce((total, m) => total + m.triangles.length, 0)).toBeGreaterThan(0)

    // Incompatible schema is refused cleanly without mutating live world
    const bad = rev2.adoptHandoff({
      schema: 'theorem.procedural-handoff/999',
      payload: {},
    })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.reason).toContain('Incompatible procedural handoff schema')
    expect(rev2.getNode('box')?.params.width).toBe(6.5)
  })

  test('handoffStandbyState exports from active RPC, adopts on standby RPC, and aborts when standby rejects', async () => {
    const activeWorld = buildSampleProceduralWorld(false)
    activeWorld.seek(4.5)
    activeWorld.setNodeParams('box', { width: 7.25 })

    const activeCh = new MessageChannel()
    const activeHostRpc = rpcOver(activeCh.port1)
    const activeFrameRpc = rpcOver(activeCh.port2)
    serve<SandboxMethods, 'frame.export_state'>(activeFrameRpc, 'frame.export_state', () => ({
      schema: 'theorem.procedural-handoff/1',
      required: true,
      revision: activeWorld.revision,
      payload: { package: activeWorld.exportPackage() },
    }))

    const standbyWorld = buildSampleProceduralWorld(true)
    const standbyCh = new MessageChannel()
    const standbyHostRpc = rpcOver(standbyCh.port1)
    const standbyFrameRpc = rpcOver(standbyCh.port2)
    serve<SandboxMethods, 'frame.adopt_state'>(
      standbyFrameRpc,
      'frame.adopt_state',
      ({ snapshot }) => standbyWorld.adoptHandoff(snapshot),
    )

    const okOutcome = await handoffStandbyState(
      { connected: Promise.resolve(standbyHostRpc) } as unknown as FrameConnection,
      { connected: Promise.resolve(activeHostRpc) } as unknown as FrameConnection,
    )
    expect(okOutcome).toEqual({ ok: true })
    expect(standbyWorld.getTimeline().currentTime).toBeCloseTo(4.5, 3)
    expect(standbyWorld.getNode('box')?.params.width).toBe(7.25)

    // Standby that rejects adoption aborts swap cleanly
    const badStandbyCh = new MessageChannel()
    const badHostRpc = rpcOver(badStandbyCh.port1)
    const badFrameRpc = rpcOver(badStandbyCh.port2)
    serve<SandboxMethods, 'frame.adopt_state'>(badFrameRpc, 'frame.adopt_state', () => ({
      ok: false,
      reason: 'Incompatible simulation state version',
    }))
    const failOutcome = await handoffStandbyState(
      { connected: Promise.resolve(badHostRpc) } as unknown as FrameConnection,
      { connected: Promise.resolve(activeHostRpc) } as unknown as FrameConnection,
    )
    expect(failOutcome).toEqual({
      ok: false,
      reason: 'Incompatible simulation state version',
    })
  })

  test('the state is read again when the standby took a while to register its adopter', async () => {
    const activeCh = new MessageChannel()
    let clicks = 0
    serve<SandboxMethods, 'frame.export_state'>(
      rpcOver(activeCh.port2),
      'frame.export_state',
      () => ({ schema: 'clicks/1', payload: { clicks: ++clicks } }),
    )
    const standbyCh = new MessageChannel()
    const standby = rpcOver(standbyCh.port2)
    const adopted: Array<unknown> = []
    serve<SandboxMethods, 'frame.await_adopter'>(
      standby,
      'frame.await_adopter',
      () => ({ waited: true }),
    )
    serve<SandboxMethods, 'frame.adopt_state'>(
      standby,
      'frame.adopt_state',
      ({ snapshot }) => {
        adopted.push(snapshot.payload)
        return { ok: true }
      },
    )

    const outcome = await handoffStandbyState(
      { connected: Promise.resolve(rpcOver(standbyCh.port1)) } as unknown as FrameConnection,
      { connected: Promise.resolve(rpcOver(activeCh.port1)) } as unknown as FrameConnection,
    )

    expect(outcome).toEqual({ ok: true })
    expect(adopted).toEqual([{ clicks: 2 }])
  })

  /** An active frame whose person edits during each of the first `edits` handoffs. */
  function editedDuring(edits: number) {
    const activeCh = new MessageChannel()
    const active = rpcOver(activeCh.port2)
    let generation = 1
    serve<SandboxMethods, 'frame.export_state'>(active, 'frame.export_state', () => ({
      hasExporter: true,
      stateGeneration: generation,
      state: { schema: 'text/1', payload: { text: generation } },
    }))
    serve<SandboxMethods, 'frame.state_generation'>(active, 'frame.state_generation', () => ({
      stateGeneration: generation,
    }))
    const standbyCh = new MessageChannel()
    const adopted: Array<unknown> = []
    serve<SandboxMethods, 'frame.adopt_state'>(
      rpcOver(standbyCh.port2),
      'frame.adopt_state',
      ({ snapshot }) => {
        adopted.push(snapshot.payload.text)
        if (adopted.length <= edits) generation += 1
        return { ok: true }
      },
    )
    const connection = (port: MessagePort) =>
      ({ connected: Promise.resolve(rpcOver(port)) }) as unknown as FrameConnection
    const promoted: Array<string> = []
    const failures: Array<string> = []
    const controller = new StandbySwapController<FrameConnection>({
      isVisible: () => true,
      isHidden: () => false,
      onPromote: (next) => promoted.push(next.src),
      onStandbyFailed: (failure) => failures.push(failure.reason),
    })
    const first = controller.beginCandidate(
      { src: 'v1', revision: 1, handle: connection(activeCh.port1), dispose: () => {} },
      { initialActive: true },
    )!
    controller.markConnected(first.slotId)
    controller.markLayoutReady(first.slotId)
    const standby = connection(standbyCh.port1)
    const outcomes: Array<unknown> = []
    const next = controller.beginCandidate({
      src: 'v2',
      revision: 2,
      handle: standby,
      dispose: () => {},
      verifyReady: async (_signal, from) => {
        const outcome = await handoffStandbyState(standby, from?.handle)
        // The person's typing reaches the page before the handoff's answer does.
        if (adopted.length <= edits && typing) editing(true)
        outcomes.push(outcome)
        return outcome
      },
    })!
    let typing = false
    const editing = (active: boolean) =>
      controller.setIframeInteraction(first.slotId, { kind: 'editing', active })
    return {
      adopted,
      promoted,
      failures,
      outcomes,
      editing,
      start: (whileTyping: boolean) => {
        typing = whileTyping
        controller.markConnected(next.slotId)
        controller.markLayoutReady(next.slotId)
      },
    }
  }
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++)
      await new Promise((resolve) => setTimeout(resolve, 5))
    expect(done()).toBe(true)
  }

  test('typing through a whole handoff puts the swap off, and the last text is handed over', async () => {
    const swap = editedDuring(2)
    swap.start(true)
    await until(() => swap.outcomes.length === 1)
    expect(swap.outcomes[0]).toMatchObject({ ok: false, concurrent: true })
    expect(swap.promoted).toEqual(['v1'])
    expect(swap.failures).toEqual([])

    swap.editing(false)
    await until(() => swap.promoted.length === 2)
    expect(swap.promoted).toEqual(['v1', 'v2'])
    expect(swap.adopted).toEqual([1, 2, 3])
    expect(swap.failures).toEqual([])
  })

  test('a state that keeps changing with nobody typing still ends the swap', async () => {
    const swap = editedDuring(2)
    swap.start(false)
    await until(() => swap.failures.length === 1)
    expect(swap.failures[0]).toContain('Concurrent state mutation')
    expect(swap.promoted).toEqual(['v1'])
  })

  test('app.control reaches an already-running ProceduralWorld through the real product path, preserving unrelated human edits and detecting conflicts', async () => {
    const world = buildSampleProceduralWorld(false)
    const ch = new MessageChannel()
    const hostRpc = rpcOver(ch.port1)
    const frameRpc = rpcOver(ch.port2)

    serve<SandboxMethods, 'world.operate'>(frameRpc, 'world.operate', (req) => {
      switch (req.action) {
        case 'inspect':
          return {
            ok: true,
            status: 'ok',
            worldId: world.worldId,
            instanceId: world.instanceId,
            revision: world.revision,
            activeBindingRevision: world.activeBindingRevision,
            stateDigest: world.getLatestEvaluation().stateDigest,
            data: { nodes: world.listNodes() },
          }
        case 'prepare': {
          const handle = world.prepareExtension(req.plan as never)
          return {
            ok: true,
            status: 'prepared',
            worldId: world.worldId,
            preparedId: handle.preparedId,
            revision: handle.expectedConstructionRevision,
            activeBindingRevision: handle.expectedActiveBindingRevision,
          }
        }
        case 'activate': {
          const outcome = world.activateExtension(req.preparedId!)
          return {
            ok: outcome.status === 'applied',
            status: outcome.status,
            worldId: world.worldId,
            revision: outcome.constructionRevision,
            activeBindingRevision: outcome.activeBindingRevision,
            preservedConcurrentEdits: [...outcome.preservedConcurrentEdits],
            ...(outcome.reason ? { reason: outcome.reason } : {}),
          }
        }
        default:
          return { ok: false, status: 'invalid', reason: 'unsupported' }
      }
    })

    const fakeHost = {
      running: {
        list: () => [{ documentId: 'doc-live-world', title: 'Live Pavilion' }],
        app: (id: string) => (id === 'doc-live-world' ? hostRpc : undefined),
      },
    } as never

    // 1. Agent inspects the already-running world through app.control
    const inspected = await answerAppRequest(
      {
        runId: 'run-1',
        requestRef: 'req-1',
        operation: APP_CONTROL,
        args: { action: 'world.inspect', documentId: 'doc-live-world' },
        expectedRevision: 1,
      },
      fakeHost,
    )
    expect(inspected.outcome).toBe('applied')
    expect((inspected.result as { world: { worldId: string } }).world.worldId).toBe(world.worldId)

    // 2. Agent prepares an extension targeting a new node while human edits unrelated `camera`
    const prepared = await answerAppRequest(
      {
        runId: 'run-1',
        requestRef: 'req-2',
        operation: APP_CONTROL,
        args: {
          action: 'world.prepare',
          documentId: 'doc-live-world',
          plan: {
            addNodes: [
              {
                id: 'spire',
                opType: 'geom.cylinder',
                family: 'GEOMETRY',
                label: 'Spire',
                params: { radiusTop: 0.5, radiusBottom: 0.5, height: 4 },
                position: { x: 160, y: 240 },
              },
            ],
            touchedNodeIds: ['spire'],
          },
        },
        expectedRevision: 1,
      },
      fakeHost,
    )
    expect(prepared.outcome).toBe('applied')
    const preparedId = (prepared.result as { world: { preparedId: string } }).world.preparedId

    // Concurrent unrelated human edit to `camera`
    world.setNodeParams('camera', { offset: [2, 1, 0] }, 'Human camera edit')

    const activated = await answerAppRequest(
      {
        runId: 'run-1',
        requestRef: 'req-3',
        operation: APP_CONTROL,
        args: {
          action: 'world.activate',
          documentId: 'doc-live-world',
          preparedId,
        },
        expectedRevision: 1,
      },
      fakeHost,
    )
    expect(activated.outcome).toBe('applied')
    const actWorld = (
      activated.result as {
        world: { ok: boolean; status: string; preservedConcurrentEdits: Array<string> }
      }
    ).world
    expect(actWorld.ok).toBe(true)
    expect(actWorld.status).toBe('applied')
    expect(actWorld.preservedConcurrentEdits).toContain('camera')
    expect(world.getNode('spire')).toBeDefined()
    expect(world.getNode('camera')?.params.offset).toEqual([2, 1, 0])

    // 3. Overlapping human edit on `box` produces an explicit conflict without overwriting human work
    const prepConflict = await answerAppRequest(
      {
        runId: 'run-1',
        requestRef: 'req-4',
        operation: APP_CONTROL,
        args: {
          action: 'world.prepare',
          documentId: 'doc-live-world',
          plan: { touchedNodeIds: ['box'] },
        },
        expectedRevision: 1,
      },
      fakeHost,
    )
    const conflictPrepId = (prepConflict.result as { world: { preparedId: string } }).world.preparedId
    world.setNodeParams('box', { width: 9.5 }, 'Human edit on overlapping target')

    const conflicted = await answerAppRequest(
      {
        runId: 'run-1',
        requestRef: 'req-5',
        operation: APP_CONTROL,
        args: {
          action: 'world.activate',
          documentId: 'doc-live-world',
          preparedId: conflictPrepId,
        },
        expectedRevision: 1,
      },
      fakeHost,
    )
    expect(conflicted.outcome).toBe('applied')
    const conflictWorld = (
      conflicted.result as { world: { ok: boolean; status: string; reason: string } }
    ).world
    expect(conflictWorld.ok).toBe(false)
    expect(conflictWorld.status).toBe('conflict')
    expect(conflictWorld.reason).toContain('box')
    expect(world.getNode('box')?.params.width).toBe(9.5)
  })
})
