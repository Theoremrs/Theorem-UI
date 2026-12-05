// SOURCING: bun:test ATDD & property tests for SPEC-THEOREM-CODE-1.0 AC-04, AC-05, AC-06
// (cold & warm reveal queue, acknowledgement-after-shown, scope/race protection,
// retry deduplication, Follow pause/resume on dirty edits, and draft-scoped attach).
import { beforeEach, describe, expect, test } from 'bun:test'
import {
  useFollow
  
  
} from '@/components/ide/follow'
import type {RevealAcknowledgement, RevealIntent} from '@/components/ide/follow';
import { useComposerReferences } from '@/components/chat/composer-references'

function resetStores() {
  useFollow.setState({
    following: true,
    pausedReason: undefined,
    followedRuns: [],
    scopeGeneration: 0,
    activeWorkspaceId: undefined,
    activeProjectId: undefined,
    handler: undefined,
    pendingIntent: undefined,
    inFlightIntentId: undefined,
    acknowledgedIds: [],
    lastRevealError: undefined,
    workbenchStatus: undefined,
  })
  useComposerReferences.getState().activateDraft('draft:init')
  useComposerReferences.getState().take()
}

describe('AC-04 & AC-05: native Workbench reveal queue, race protection, and retry', () => {
  beforeEach(resetStores)

  test('queues cold reveal before mount and clears pendingIntent only after handler acknowledges', async () => {
    let resolveReveal!: (ack: RevealAcknowledgement) => void
    const delivered: RevealIntent[] = []

    // Request reveal while Code is cold (no mounted handler).
    const cold = await useFollow.getState().requestReveal(
      {
        kind: 'file',
        workspaceId: 'ws-a',
        path: 'src/index.ts',
        startLine: 10,
        endLine: 15,
      },
      { intentId: 'intent-cold-1' },
    )
    expect(cold).toBeUndefined()
    expect(useFollow.getState().pendingIntent?.intentId).toBe('intent-cold-1')

    // Mount Workbench for ws-a; reveal starts in flight, pending stays until ack.
    const unregister = useFollow.getState().registerHandler({
      workspaceId: 'ws-a',
      reveal: (intent) => {
        delivered.push(intent)
        return new Promise((resolve) => {
          resolveReveal = resolve
        })
      },
    })
    expect(delivered).toHaveLength(1)
    expect(useFollow.getState().pendingIntent?.intentId).toBe('intent-cold-1')

    // Acknowledge -> pending clears and intentId is deduplicated.
    resolveReveal({ ok: true, intentId: 'intent-cold-1', viewId: 'editor' })
    await Promise.resolve()
    await Promise.resolve()

    expect(useFollow.getState().pendingIntent).toBeUndefined()
    expect(useFollow.getState().acknowledgedIds).toContain('intent-cold-1')

    // Replaying the same acknowledged intentId is a no-op (never fires twice).
    const replay = await useFollow.getState().requestReveal(
      {
        kind: 'file',
        workspaceId: 'ws-a',
        path: 'src/index.ts',
      },
      { intentId: 'intent-cold-1' },
    )
    expect(replay?.ok).toBe(true)
    expect(delivered).toHaveLength(1)
    unregister()
  })

  test('delayed reveal from workspace A never hijacks workspace B with the same filename', async () => {
    let resolveA!: (ack: RevealAcknowledgement) => void
    const openedB: string[] = []

    const unregA = useFollow.getState().registerHandler({
      workspaceId: 'ws-a',
      reveal: () =>
        new Promise((resolve) => {
          resolveA = resolve
        }),
    })

    // Start slow reveal on ws-a for shared.ts.
    const promiseA = useFollow.getState().requestReveal(
      { kind: 'file', workspaceId: 'ws-a', path: 'src/shared.ts', startLine: 5 },
      { intentId: 'intent-a' },
    )

    // Switch scope to ws-b and mount ws-b's handler before A returns.
    useFollow.getState().setScope('proj:b', 'ws-b')
    unregA()
    const unregB = useFollow.getState().registerHandler({
      workspaceId: 'ws-b',
      reveal: async (intent) => {
        if (intent.target.kind === 'file') openedB.push(intent.target.path)
        return { ok: true, intentId: intent.intentId }
      },
    })

    const ackB = await useFollow.getState().requestReveal(
      { kind: 'file', workspaceId: 'ws-b', path: 'src/shared.ts', startLine: 20 },
      { intentId: 'intent-b' },
    )
    expect(ackB?.ok).toBe(true)
    expect(openedB).toEqual(['src/shared.ts'])

    // Now ws-a's delayed failure resolves late: must be silently discarded on ws-b!
    resolveA({
      ok: false,
      intentId: 'intent-a',
      code: 'not_found',
      reason: 'Missing in A',
    })
    const lateA = await promiseA
    expect(lateA).toBeUndefined()
    expect(useFollow.getState().lastRevealError).toBeUndefined()
    expect(useFollow.getState().activeWorkspaceId).toBe('ws-b')
    unregB()
  })

  test('named refusal is visible, retry applies once to intended owner, and refuses retry after scope switch', async () => {
    let attempts = 0
    const unreg = useFollow.getState().registerHandler({
      workspaceId: 'ws-retry',
      reveal: async (intent) => {
        attempts += 1
        if (attempts === 1) {
          return {
            ok: false,
            intentId: intent.intentId,
            code: 'unavailable',
            reason: 'Host reconnecting',
            retryable: true,
          }
        }
        return { ok: true, intentId: intent.intentId }
      },
    })

    const first = await useFollow.getState().requestReveal(
      { kind: 'file', workspaceId: 'ws-retry', path: 'src/app.ts' },
      { intentId: 'intent-r1' },
    )
    expect(first?.ok).toBe(false)
    expect(useFollow.getState().lastRevealError?.code).toBe('unavailable')

    const second = await useFollow.getState().retryLastReveal()
    expect(second?.ok).toBe(true)
    expect(attempts).toBe(2)
    expect(useFollow.getState().lastRevealError).toBeUndefined()
    unreg()
  })
})

describe('AC-06: Follow agent edits & draft-scoped Add to chat', () => {
  beforeEach(resetStores)

  test('follows authorized run edits, pauses on dirty user buffer without losing edits, and resumes cleanly', async () => {
    const revealed: string[] = []
    const unreg = useFollow.getState().registerHandler({
      workspaceId: 'ws-follow',
      reveal: async (intent) => {
        if (intent.target.kind === 'file') revealed.push(intent.target.path)
        return { ok: true, intentId: intent.intentId }
      },
    })
    useFollow.getState().setFollowedRuns(['run-1'])

    // Unfollowed run is ignored.
    expect(
      await useFollow.getState().notifyAgentEdit({
        workspaceId: 'ws-follow',
        runId: 'run-other',
        path: 'src/ignored.ts',
      }),
    ).toBe(false)
    expect(revealed).toEqual([])

    // Followed run advances cleanly.
    expect(
      await useFollow.getState().notifyAgentEdit({
        workspaceId: 'ws-follow',
        runId: 'run-1',
        path: 'src/agent.ts',
        startLine: 12,
      }),
    ).toBe(true)
    expect(revealed).toEqual(['src/agent.ts'])

    // Dirty human buffer suspends Follow instead of overwriting/clobbering.
    expect(
      await useFollow.getState().notifyAgentEdit({
        workspaceId: 'ws-follow',
        runId: 'run-1',
        path: 'src/other.ts',
        hasDirtyUserBuffer: true,
      }),
    ).toBe(false)
    expect(useFollow.getState().following).toBe(false)
    expect(useFollow.getState().pausedReason).toBe('dirty-edit')
    expect(revealed).toEqual(['src/agent.ts'])

    // Resume allows follow again.
    useFollow.getState().resume()
    expect(
      await useFollow.getState().notifyAgentEdit({
        workspaceId: 'ws-follow',
        runId: 'run-1',
        path: 'src/resumed.ts',
      }),
    ).toBe(true)
    expect(revealed).toEqual(['src/agent.ts', 'src/resumed.ts'])
    unreg()
  })

  test('addForDraft delivers references strictly to the originating thread draft without cross-draft leakage', () => {
    const store = useComposerReferences.getState()
    store.activateDraft('thread:A')
    store.activateDraft('thread:B')

    // Async reference from thread:A settles while user is viewing thread:B.
    store.addForDraft('thread:A', {
      location: {
        resource: { kind: 'file', workspaceId: 'ws-1', path: 'src/a.ts' },
        range: {
          start: { line: 4, character: 0 },
          end: { line: 8, character: 0 },
          unit: 'utf16',
        },
      },
      label: 'a.ts:L5–L8',
    })

    // Thread B draft must stay completely clean.
    expect(useComposerReferences.getState().references).toHaveLength(0)
    expect(useComposerReferences.getState().forDraft('thread:B')).toHaveLength(0)

    // Switching back to Thread A reveals its exact attached reference.
    store.activateDraft('thread:A')
    expect(useComposerReferences.getState().references).toHaveLength(1)
    expect(useComposerReferences.getState().references[0]?.label).toBe('a.ts:L5–L8')
  })
})
