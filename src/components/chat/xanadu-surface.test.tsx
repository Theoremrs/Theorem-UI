import { afterEach, expect, test } from 'bun:test'
import { act, useState } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toAssistantMessages } from '@theoremharness/sdk/assistant-ui'
import type { ThreadMessageLike } from '@assistant-ui/react'
import type { Theorem } from '@/lib/theorem/client'
import { Thread } from '../assistant-ui/elements/thread.aui'
import { TheoremPartRenderers } from './theorem-parts'
import {
  conciseModelLabel,
  curvilinearTracePath,
  ExpressiveTerminalCard,
  humanizePrincipalLabel,
  XanaduMarginPanel,
  XanaduParticipantBar,
  XanaduSurfaceProvider,
  traceConnectorSvgPath,
} from './xanadu-surface'
import type {
  ActiveParticipant,
  BlockTraceLink,
  ExpressiveTerminalView,
  MarginPlacement,
} from './xanadu-surface'
import type { ResponseBlock } from './response-blocks'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'

// Xanadu 1.0 M2/M4/M5 mounted UI cases (X18, X19, X20, X23/X27, X34/X35/X47).

const queryClient = new QueryClient()
afterEach(cleanup)

function settledMessage(id = 'chatmsg_a'): Theorem.Message {
  return {
    schema: 'theorem-chat/1',
    messageId: id,
    tenantId: 'tenant',
    threadId: 'thread-a',
    originBranchId: 'branch-a',
    role: 'assistant',
    runId: 'run-a',
    createdAtMs: 1,
    parts: [
      {
        partId: 'p1',
        type: 'text',
        payload: {
          text: 'Idea one.\n\nIdea two.',
          segment: 0,
          purpose: 'answer',
          status: 'complete',
        },
      },
      {
        partId: `${id}:response_blocks`,
        type: 'response_blocks',
        payload: {
          status: 'complete',
          messageId: id,
          encoding: 'theorem-chat-block/1',
          blocks: [
            {
              blockId: 'chatblock_1',
              revisionId: 'chatblockrev_1',
              contentDigest: 'sha256:1',
              encoding: 'theorem-chat-block/1',
              kind: 'paragraph',
              markdown: 'Idea one.',
              threadId: 'thread-a',
              messageId: id,
              partId: 'p1',
              ordinal: 0,
              purpose: 'answer',
              author: { role: 'assistant', runId: 'run-a' },
              position: 0,
            },
            {
              blockId: 'chatblock_2',
              revisionId: 'chatblockrev_2',
              contentDigest: 'sha256:2',
              encoding: 'theorem-chat-block/1',
              kind: 'paragraph',
              markdown: 'Idea two.',
              threadId: 'thread-a',
              messageId: id,
              partId: 'p1',
              ordinal: 1,
              purpose: 'answer',
              author: { role: 'assistant', runId: 'run-a' },
              position: 1,
            },
          ],
        },
      },
    ],
  }
}

function InteractiveXanaduHarness({
  onStartDiscussion,
  unmountedPreview,
}: {
  onStartDiscussion?: (ids: string[]) => void
  unmountedPreview?: BlockTraceLink | null
}) {
  const [placements, setPlacements] = useState<MarginPlacement[]>([])
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [activeTrace, setActiveTrace] = useState<string | null>(null)
  const [messages] = useState<ThreadMessageLike[]>(() =>
    toAssistantMessages([settledMessage()]),
  )

  const tracesByBlockId = new Map<string, BlockTraceLink[]>()
  for (const p of placements) {
    const existing = tracesByBlockId.get(p.blockId) ?? []
    existing.push({
      placementId: p.placementId,
      destinationThreadId: p.destinationThreadId,
      destinationTitle: p.destinationTitle,
      blockId: p.blockId,
      revisionId: p.revisionId,
      mountedInMargin: true,
    })
    tracesByBlockId.set(p.blockId, existing)
  }
  if (unmountedPreview) {
    const existing = tracesByBlockId.get(unmountedPreview.blockId) ?? []
    existing.push(unmountedPreview)
    tracesByBlockId.set(unmountedPreview.blockId, existing)
  }

  const moveBlock = (block: ResponseBlock) => {
    setPlacements((prev) => [
      ...prev,
      {
        placementId: `place-${block.blockId}-${prev.length}`,
        blockId: block.blockId,
        revisionId: block.revisionId,
        sourceThreadId: 'thread-a',
        sourceMessageId: block.messageId,
        destinationThreadId: 'thread-a',
        destinationTitle: 'Margin',
        markdown: block.markdown,
        kind: block.kind,
        ordinal: prev.length,
        revision: 1,
      },
    ])
  }

  const toggleSeed = (block: ResponseBlock) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(block.blockId)) next.delete(block.blockId)
      else next.add(block.blockId)
      return next
    })
  }

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (m: ThreadMessageLike) => m,
    adapters: {
      threadList: {
        threadId: 'thread-a',
        threads: [{ status: 'regular', id: 'thread-a', remoteId: 'thread-a' }],
      },
    },
  })

  return (
    <QueryClientProvider client={queryClient}>
      <AssistantRuntimeProvider runtime={runtime}>
        <TheoremPartRenderers />
        <XanaduSurfaceProvider
          tracesByBlockId={tracesByBlockId}
          selectedBlockIds={selected}
          activeTraceBlockId={activeTrace}
          setActiveTraceBlockId={setActiveTrace}
          onMoveToMargin={moveBlock}
          onToggleSelectSeed={toggleSeed}
        >
          <Thread autoFocus={false} />
          <XanaduMarginPanel
            placements={placements}
            activeTraceBlockId={activeTrace}
            originBox={{ x: 0, y: 24, width: 120, height: 32 }}
            destinationBox={{ x: 220, y: 24, width: 200, height: 48 }}
            focusedTracePreview={
              unmountedPreview && activeTrace === unmountedPreview.blockId
                ? unmountedPreview
                : null
            }
            selectedSeedCount={selected.size}
            onUndoPlacement={(target) =>
              setPlacements((prev) =>
                prev.filter((p) => p.placementId !== target.placementId),
              )
            }
            onStartDiscussionFromSeeds={() =>
              onStartDiscussion?.(Array.from(selected))
            }
            ancestors={[
              {
                nodeKey: 'a#b1',
                threadId: 'thread-a',
                title: 'Conversation A',
                relation: 'recorded_derivation',
                depth: 2,
              },
            ]}
            descendants={[
              {
                nodeKey: 'c',
                threadId: 'thread-c',
                title: 'Discussion C',
                relation: 'seed_pin',
                depth: 1,
              },
            ]}
          />
        </XanaduSurfaceProvider>
      </AssistantRuntimeProvider>
    </QueryClientProvider>
  )
}

test('X18/X19: moving a settled block to margin leaves a legible gray trace, reveals leader connector, and supports placement-only undo', async () => {
  let startedWith: string[] = []
  const { container } = await render(
    <InteractiveXanaduHarness
      onStartDiscussion={(ids) => {
        startedWith = ids
      }}
    />,
  )

  await waitFor(
    () =>
      container.querySelectorAll('[data-block-state="settled"]').length === 2,
  )

  // Pull block 1 out via keyboard-accessible drag handle (equivalent to drag).
  const dragHandles = container.querySelectorAll<HTMLElement>(
    '[data-drag-handle="response-block"]',
  )
  expect(dragHandles).toHaveLength(2)
  expect(dragHandles[0]!.tagName).toBe('BUTTON')
  await act(async () => {
    dragHandles[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })

  // Block 1 now shows a legible grayscale trace at its original location AND appears in margin with exact revision!
  await waitFor(
    () => container.querySelector('[data-block-trace="moved"]') !== null,
  )
  const traceEl = container.querySelector<HTMLElement>(
    '[data-block-id="chatblock_1"]',
  )!
  expect(traceEl.dataset.blockTrace).toBe('moved')
  expect(traceEl.textContent).toContain('Idea one.')

  const marginItem = container.querySelector<HTMLElement>(
    '[data-slot="xanadu-margin-item"]',
  )!
  expect(marginItem.dataset.blockId).toBe('chatblock_1')
  expect(marginItem.dataset.blockRevision).toBe('chatblockrev_1')

  // Focus the grayscale origin trace -> reveals curvilinear highlight connector to the mounted margin destination (X19).
  await act(async () => {
    traceEl.focus()
  })
  await waitFor(
    () => container.querySelector('[data-slot="xanadu-trace-leader"]') !== null,
  )
  expect(traceEl.dataset.traceActive).toBe('true')
  const leaderD = container
    .querySelector('[data-slot="xanadu-trace-leader"] path')
    ?.getAttribute('d')
  expect(leaderD).toContain('M')
  expect(leaderD).toContain('C')

  // Placement-only undo removes the margin item and clears the trace without altering the transcript (X18).
  const undoBtn = container.querySelector<HTMLButtonElement>(
    '[data-slot="xanadu-undo-placement"]',
  )!
  await click(undoBtn)
  await waitFor(
    () => container.querySelector('[data-slot="xanadu-margin-item"]') === null,
  )
  expect(traceEl.dataset.blockTrace).toBeUndefined()
  expect(traceEl.textContent).toContain('Idea one.')

  // Multi-block seed selection via Shift+Click on drag handles -> Combine (X12/X20).
  const handles = container.querySelectorAll<HTMLElement>(
    '[data-drag-handle="response-block"]',
  )
  await act(async () => {
    handles[0]!.dispatchEvent(
      new MouseEvent('click', { shiftKey: true, bubbles: true }),
    )
    handles[1]!.dispatchEvent(
      new MouseEvent('click', { shiftKey: true, bubbles: true }),
    )
  })
  const startBtn = await waitFor(() =>
    container.querySelector<HTMLButtonElement>(
      '[data-slot="xanadu-start-discussion"]',
    ),
  )
  await click(startBtn)
  expect(startedWith).toEqual(['chatblock_1', 'chatblock_2'])

  // Lineage nav renders ancestors and descendants (X20).
  expect(
    container.querySelector('[data-slot="xanadu-lineage-ancestor"]')
      ?.textContent,
  ).toContain('Conversation A')
  expect(
    container.querySelector('[data-slot="xanadu-lineage-descendant"]')
      ?.textContent,
  ).toContain('Discussion C')
})

test('X19: focusing a trace whose destination is not mounted resolves a destination preview with Open alongside', async () => {
  const { container } = await render(
    <InteractiveXanaduHarness
      unmountedPreview={{
        placementId: 'place-remote',
        destinationThreadId: 'thread-c',
        destinationTitle: 'Discussion C',
        blockId: 'chatblock_2',
        revisionId: 'chatblockrev_2',
        mountedInMargin: false,
        previewExcerpt: 'Combined synthesis referencing Idea two.',
      }}
    />,
  )
  await waitFor(
    () => container.querySelector('[data-block-trace="moved"]') !== null,
  )
  const traced = container.querySelector<HTMLElement>(
    '[data-block-id="chatblock_2"]',
  )!
  await act(async () => {
    traced.focus()
  })
  const preview = await waitFor(() =>
    container.querySelector('[data-slot="xanadu-destination-preview"]'),
  )
  expect(preview.textContent).toContain('Discussion C')
  expect(preview.textContent).toContain('Combined synthesis')
  expect(
    container.querySelector('[data-slot="xanadu-trace-leader"]'),
  ).toBeNull()
})

test('X23/X27: participant bar shows same-family counts, distinct identities, direct addressing and mute/leave', async () => {
  const toggled: string[] = []
  const participants: ActiveParticipant[] = [
    {
      membershipId: 'm1',
      participantId: 'agent:p',
      displayName: 'Peer P',
      modelFamily: 'Claude',
      modelId: 'claude-sonnet',
      state: 'active',
      audience: 'margin_only',
      placementId: 'pl_p',
    },
    {
      membershipId: 'm2',
      participantId: 'agent:q',
      displayName: 'Peer Q',
      modelFamily: 'Claude',
      modelId: 'claude-sonnet',
      state: 'active',
      audience: 'whole_activity',
    },
    {
      membershipId: 'm3',
      participantId: 'agent:w',
      displayName: 'Worker W',
      modelFamily: 'GPT',
      modelId: 'gpt-5',
      state: 'muted',
      audience: 'whole_activity',
    },
  ]
  const { container } = await render(
    <XanaduParticipantBar
      participants={participants}
      selectedParticipantIds={['agent:q']}
      scopePlacementId="pl_p"
      onToggleParticipant={(id) => toggled.push(id)}
    />,
  )
  const claudeBadge = container.querySelector<HTMLElement>(
    '[data-model-family="Claude"]',
  )!
  expect(claudeBadge.textContent).toBe('Claude ×2')
  expect(container.querySelector('[data-model-family="GPT"]')).toBeNull()
  const pBtn = container.querySelector<HTMLButtonElement>(
    '[data-participant-id="agent:p"] button',
  )!
  await click(pBtn)
  expect(toggled).toEqual(['agent:p'])
  expect(pBtn.getAttribute('aria-pressed')).toBe('false')
  const qBtn = container.querySelector<HTMLButtonElement>(
    '[data-participant-id="agent:q"] button',
  )!
  expect(qBtn.getAttribute('aria-pressed')).toBe('true')
  const wBtn = container.querySelector<HTMLButtonElement>(
    '[data-participant-id="agent:w"] button',
  )!
  expect(wBtn.disabled).toBe(true)
})

test('a muted participant can be unmuted or removed from the bar; an active one offers mute', async () => {
  const calls: string[] = []
  const participants: ActiveParticipant[] = [
    {
      membershipId: 'm_active',
      participantId: 'agent:a',
      displayName: 'Peer A',
      modelFamily: 'Claude',
      modelId: 'claude-sonnet',
      state: 'active',
      audience: 'whole_activity',
    },
    {
      membershipId: 'm_muted',
      participantId: 'agent:w',
      displayName: 'Worker W',
      modelFamily: 'GPT',
      modelId: 'gpt-5',
      state: 'muted',
      audience: 'whole_activity',
    },
  ]
  const { container } = await render(
    <XanaduParticipantBar
      participants={participants}
      onMuteParticipant={(id) => calls.push(`mute:${id}`)}
      onUnmuteParticipant={(id) => calls.push(`unmute:${id}`)}
      onLeaveParticipant={(id) => calls.push(`leave:${id}`)}
    />,
  )
  expect(container.querySelector('[aria-label="Unmute Peer A"]')).toBeNull()
  expect(container.querySelector('[aria-label="Mute Worker W"]')).toBeNull()
  await click(container.querySelector('[aria-label="Mute Peer A"]')!)
  await click(container.querySelector('[aria-label="Unmute Worker W"]')!)
  await click(container.querySelector('[aria-label="Remove Worker W"]')!)
  expect(calls).toEqual(['mute:m_active', 'unmute:m_muted', 'leave:m_muted'])
})

test('participant bar disables unselected chips once the cap is reached and says why', async () => {
  const people: ActiveParticipant[] = ['a', 'b', 'c'].map((id) => ({
    membershipId: `m_${id}`,
    participantId: id,
    displayName: id.toUpperCase(),
    modelFamily: 'Claude',
    modelId: 'claude-sonnet',
    state: 'active' as const,
    audience: 'whole_activity' as const,
  }))
  const { container } = await render(
    <XanaduParticipantBar
      participants={people}
      selectedParticipantIds={['a', 'b']}
      maxSelected={2}
      onToggleParticipant={() => {}}
    />,
  )
  const chip = (id: string) =>
    container.querySelector<HTMLButtonElement>(
      `[data-participant-id="${id}"] button`,
    )!
  expect(chip('a').disabled).toBe(false)
  expect(chip('b').disabled).toBe(false)
  expect(chip('c').disabled).toBe(true)
  expect(chip('c').getAttribute('title') ?? '').toMatch(/at most 2/i)
})

test('X34/X35/X47: expressive terminal keeps runtime truth orthogonal to agent signal, respects reduced motion and explicit handoff', async () => {
  let handoffRequested = ''
  let resolvedSignal = ''
  const term: ExpressiveTerminalView = {
    presenceId: 'chatterm_1',
    sessionId: 'sess-42',
    ptyId: 'pty-42',
    cwd: '/repo',
    surface: 'margin',
    activeController: 'agent:w',
    currentPrincipal: 'human:h',
    runtimeLabel: 'Exited 0 (unverified)',
    runtimeIcon: 'check',
    signalLabel: 'Suspected concern: race in lock',
    signalIcon: 'alert-triangle',
    signalId: 'sig-1',
    tone: 'warning',
    persistentAttention: true,
    shouldPulse: true,
    accessibleLabel:
      'Terminal (Exited 0 (unverified)) — Suspected concern: race in lock',
    outputTail: 'ok 12 tests',
  }
  const { container } = await render(
    <ExpressiveTerminalCard
      terminal={term}
      reducedMotion
      onRequestHandoff={(id) => {
        handoffRequested = id
      }}
      onResolveSignal={(_, sigId) => {
        resolvedSignal = sigId
      }}
    />,
  )
  const card = container.querySelector<HTMLElement>(
    '[data-slot="expressive-terminal"]',
  )!
  expect(card.dataset.sessionId).toBe('sess-42')
  expect(card.dataset.ptyId).toBe('pty-42')
  expect(card.dataset.persistentAttention).toBe('true')
  // Reduced motion disables pulse while preserving non-color accessible label and concern banner!
  expect(card.dataset.pulse).toBe('false')
  expect(card.getAttribute('aria-label')).toContain('Exited 0 (unverified)')
  expect(card.getAttribute('aria-label')).toContain('Suspected concern')
  expect(
    container.querySelector('[data-slot="terminal-runtime-badge"]')
      ?.textContent,
  ).toBe('Exited 0 (unverified)')

  await click(
    container.querySelector<HTMLButtonElement>(
      '[data-slot="terminal-request-handoff"]',
    )!,
  )
  expect(handoffRequested).toBe('chatterm_1')

  const resolveBtn = Array.from(container.querySelectorAll('button')).find(
    (b) => b.textContent === 'Resolve',
  )!
  await click(resolveBtn)
  expect(resolvedSignal).toBe('sig-1')

  // Curvilinear connector stays curved (non-collinear control points) even when
  // origin and destination sit at the same vertical level.
  const levelPath = curvilinearTracePath([100, 200], [420, 200])
  expect(levelPath).toMatch(/^M100,200C/)
  expect(levelPath).not.toContain(',200 ')
  const offsetPath = curvilinearTracePath([100, 120], [420, 320])
  expect(offsetPath).toBe('M100,120C260,120 260,320 420,320')
  expect(
    traceConnectorSvgPath(
      { x: 0, y: 0, width: 100, height: 20 },
      { x: 200, y: 0, width: 100, height: 20 },
    ),
  ).toMatch(/^M.*C/)
})

test('X19/X25/X34: multi-destination previews omit nested rules, active lanes support targeted Stop, and terminals expose keyboard/click surface relocation', async () => {
  let stoppedLane = ''
  let relocatedTo = ''

  const { container } = await render(
    <div>
      <XanaduMarginPanel
        placements={[]}
        focusedTracePreviews={[
          {
            placementId: 'p-1',
            destinationThreadId: 'thread-alpha',
            destinationTitle: 'Alpha Synthesis',
            blockId: 'b-1',
            revisionId: 'r-1',
            mountedInMargin: false,
            previewExcerpt: 'Shade cools the eastern wall.',
          },
          {
            placementId: 'p-2',
            destinationThreadId: 'thread-beta',
            destinationTitle: 'Beta Synthesis',
            blockId: 'b-1',
            revisionId: 'r-1',
            mountedInMargin: false,
            previewExcerpt: 'Night breeze carries heat away.',
          },
        ]}
        onOpenAlongside={() => {}}
        onPromoteSideThread={() => {}}
      />
      <XanaduParticipantBar
        participants={[
          {
            membershipId: 'mem-a',
            participantId: 'peer-alpha',
            displayName: 'Alpha',
            modelFamily: 'Anthropic',
            modelId: 'claude-sonnet',
            state: 'active',
            audience: 'whole_activity',
          },
        ]}
        runningLanes={[
          {
            laneId: 'lane-alpha-1',
            participantId: 'peer-alpha',
            displayName: 'Alpha',
            modelId: 'claude-sonnet',
            state: 'running',
          },
        ]}
        onCancelLane={(id) => {
          stoppedLane = id
        }}
      />
      <ExpressiveTerminalCard
        terminal={{
          presenceId: 'chatterm_2',
          sessionId: 'sess-99',
          ptyId: 'pty-99',
          cwd: '/workspace',
          surface: 'main_thread',
          activeController: 'human:h',
          currentPrincipal: 'human:h',
          runtimeLabel: 'Running',
          runtimeIcon: 'terminal',
          tone: 'discovery',
          persistentAttention: false,
          shouldPulse: false,
          accessibleLabel: 'Terminal (Running)',
          outputTail: 'streaming...',
        }}
        canRelocateToDiscussion
        onRelocateSurface={(_id, dest) => {
          relocatedTo = dest
        }}
      />
    </div>,
  )

  const previews = container.querySelectorAll(
    '[data-slot="xanadu-destination-preview"]',
  )
  expect(previews).toHaveLength(2)
  expect(previews[0]!.tagName).toBe('ARTICLE')
  expect(
    container.querySelector('[data-slot="expressive-terminal"]')?.tagName,
  ).toBe('ARTICLE')
  expect(container.querySelector('hr')).toBeNull()
  expect(container.textContent).not.toContain('Derived conversation')

  expect(humanizePrincipalLabel('agent:courtyard-peer')).toBe('courtyard-peer')
  expect(humanizePrincipalLabel('CourtyardPeer')).toBe('CourtyardPeer')
  expect(
    conciseModelLabel('openrouter/deepseek/deepseek-v4-flash-0731'),
  ).toBe('deepseek-v4-flash-0731')

  await click(
    container.querySelector<HTMLButtonElement>(
      '[data-slot="xanadu-cancel-lane"]',
    )!,
  )
  expect(stoppedLane).toBe('lane-alpha-1')

  await click(
    container.querySelector<HTMLButtonElement>(
      '[data-slot="terminal-relocate-margin"]',
    )!,
  )
  expect(relocatedTo).toBe('margin')
})

test('XanaduParticipantBar hides departed left and revoked historical records at rest', async () => {
  const { container } = await render(
    <XanaduParticipantBar
      participants={[
        {
          membershipId: 'mem-revoked',
          participantId: 'agent:peer',
          displayName: 'Peer',
          modelFamily: 'DeepSeek',
          modelId: 'deepseek-v4',
          state: 'revoked',
          audience: 'margin_only',
        },
        {
          membershipId: 'mem-left',
          participantId: 'agent:gone',
          displayName: 'Gone',
          modelFamily: 'Claude',
          modelId: 'claude-sonnet',
          state: 'left',
          audience: 'whole_activity',
        },
      ]}
    />,
  )
  expect(container.querySelector('[data-slot="xanadu-participants"]')).toBeNull()
})

test('Xanadu 1.1: margin panel exposes Explore interactively, Open in split, Open instrument, and collapsible Findings & observations without left-hand side rails', async () => {
  let exploredId = ''
  let splitPlacementId = ''
  let openedInstrumentId = ''
  let citedObsId = ''

  const { container } = await render(
    <XanaduMarginPanel
      placements={[
        {
          placementId: 'place_thermal',
          blockId: 'blk_thermal',
          revisionId: 'rev_thermal',
          sourceThreadId: 'thread-a',
          sourceMessageId: 'msg-1',
          destinationThreadId: 'thread-a',
          destinationTitle: 'Thermal inquiry',
          markdown: 'Thermal mass delays the indoor temperature peak.',
          kind: 'paragraph',
          ordinal: 0,
          revision: 1,
          linkedInstrument: {
            resource: {
              kind: 'graph-object',
              objectId: 'app_thermal_1',
              objectType: 'theorem.app',
            },
            revision: '2',
          },
          selectionSnapshot: {
            title: 'Thermal model',
            state: { wallThicknessMm: 240 },
          },
        },
      ]}
      observations={[
        {
          observationId: 'obs_param',
          kind: 'parameter_change',
          summary: 'Moved slider to 180 mm',
          state: { wallThicknessMm: 180 },
          instrumentObjectId: 'app_thermal_1',
          source: {
            resource: {
              kind: 'graph-object',
              objectId: 'app_thermal_1',
              objectType: 'theorem.app',
            },
            revision: '2',
          },
          createdAtMs: 200,
        },
        {
          observationId: 'obs_finding',
          kind: 'finding_preserved',
          summary: '240 mm concrete delays peak by 4.8 h',
          state: { wallThicknessMm: 240, peakDelayHours: 4.8 },
          instrumentObjectId: 'app_thermal_1',
          source: {
            resource: {
              kind: 'graph-object',
              objectId: 'app_thermal_1',
              objectType: 'theorem.app',
            },
            revision: '2',
          },
          createdAtMs: 100,
        },
      ]}
      onExplorePlacement={(p) => {
        exploredId = p.placementId
      }}
      onOpenPlacementInSplit={(p) => {
        splitPlacementId = p.placementId
      }}
      onOpenLinkedInstrument={(objectId) => {
        openedInstrumentId = objectId
      }}
      onCiteObservation={(obs) => {
        citedObsId = obs.observationId
      }}
    />,
  )

  await click(
    container.querySelector<HTMLButtonElement>(
      '[data-action="explore-interactively"]',
    )!,
  )
  expect(exploredId).toBe('place_thermal')

  await click(
    container.querySelector<HTMLButtonElement>(
      '[data-action="open-discussion-split"]',
    )!,
  )
  expect(splitPlacementId).toBe('place_thermal')

  await click(
    container.querySelector<HTMLButtonElement>(
      '[data-action="open-linked-instrument"]',
    )!,
  )
  expect(openedInstrumentId).toBe('app_thermal_1')

  // Findings & observations renders preserved findings first and supports Cite in reply.
  const obsItems = container.querySelectorAll<HTMLElement>(
    '[data-slot="xanadu-observation-item"]',
  )
  expect(obsItems).toHaveLength(2)
  expect(obsItems[0]!.dataset.observationId).toBe('obs_finding')
  expect(obsItems[0]!.textContent).toContain('240 mm concrete delays peak')

  await click(
    obsItems[0]!.querySelector<HTMLButtonElement>(
      '[data-action="cite-observation"]',
    )!,
  )
  expect(citedObsId).toBe('obs_finding')

  // Guard against forbidden left-hand side rail classes (`border-l`).
  expect(container.innerHTML).not.toContain('border-l')
})
