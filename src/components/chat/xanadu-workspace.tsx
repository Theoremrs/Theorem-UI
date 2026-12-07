// SOURCING: @tanstack/react-query, @tanstack/react-router, @assistant-ui/react, lib/theorem/xanadu (native /api/xanadu/v1/*), and components/chat/xanadu-surface
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useAuiState } from '@assistant-ui/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FC, PropsWithChildren } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { bootstrap, mutateThread, theorem } from '@/lib/theorem/client'
import {
  primaryProjectId,
  useOrganization,
  useOrganizedViews,
} from '@/lib/theorem/organization'
import {
  getThreadRoster,
  handoffTerminal,
  listBlockTraces,
  listThreadPlacements,
  listThreadTerminals,
  moveChatBlockPlacement,
  placeChatBlock,
  relocateTerminal,
  startDiscussionFromSeeds,
  toActiveParticipant,
  toBlockTraceLink,
  toExpressiveTerminalView,
  toLineageNavItem,
  toMarginPlacement,
  traverseLineage,
  undoChatBlockPlacement,
  updateParticipantState,
  updateTerminalSignalAttention,
  xanaduKeys,
} from '@/lib/theorem/xanadu'
import type {
  ActivityParticipantRecord,
  ChatBlockPlacementRecord,
  ThreadTerminalItem,
} from '@/lib/theorem/xanadu'
import { extractAllBlocks } from './response-blocks'
import type { ResponseBlock, ResponseBlockKind } from './response-blocks'
import {
  ExpressiveTerminalCard,
  XanaduMarginPanel,
  XanaduParticipantBar,
  XanaduSurfaceProvider,
} from './xanadu-surface'
import type {
  BlockTraceLink,
  LineageNavItem,
  MarginPlacement,
  SideThreadMessage,
  SideThreadView,
} from './xanadu-surface'

const EMPTY_SEEDS: ReadonlyMap<string, ResponseBlock> = new Map()
const EMPTY_PLACEMENTS: readonly ChatBlockPlacementRecord[] = []
const EMPTY_PARTICIPANTS: readonly ActivityParticipantRecord[] = []
const EMPTY_TERMINALS: readonly ThreadTerminalItem[] = []

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

export type XanaduThreadWorkspaceViewProps = PropsWithChildren<{
  threadId?: string
  threadTitle?: string
  projectId?: string
  currentPrincipal?: string
  settledBlocks: readonly ResponseBlock[]
  titleLookup?: (threadId: string) => string | undefined
  onNavigateThread?: (threadId: string) => void
}>

/**
 * Connected Xanadu 1.0 thread surface backed by `/api/xanadu/v1/*`.
 *
 * When a thread has no placements, lineage, peer participants, terminals, or
 * selected seeds, it renders only `<XanaduSurfaceProvider>` around `children`
 * so ordinary single-agent chat keeps its exact uncluttered layout.
 */
export const XanaduThreadWorkspaceView: FC<XanaduThreadWorkspaceViewProps> = ({
  threadId,
  threadTitle,
  projectId,
  currentPrincipal = 'human',
  settledBlocks,
  titleLookup,
  onNavigateThread,
  children,
}) => {
  const queryClient = useQueryClient()
  const reducedMotion = usePrefersReducedMotion()
  const [seedState, setSeedState] = useState<{
    threadId?: string
    seeds: ReadonlyMap<string, ResponseBlock>
  }>(() => ({ threadId, seeds: EMPTY_SEEDS }))
  const [traceState, setTraceState] = useState<{
    threadId?: string
    blockId: string | null
  }>({ threadId, blockId: null })
  const [addressedState, setAddressedState] = useState<{
    threadId?: string
    participantId: string | null
  }>({ threadId, participantId: null })
  const [sideThreadState, setSideThreadState] = useState<{
    parentThreadId?: string
    sideThreadId: string | null
  }>({ parentThreadId: threadId, sideThreadId: null })
  const [isDraggingBlock, setIsDraggingBlock] = useState(false)

  const selectedSeeds =
    seedState.threadId === threadId ? seedState.seeds : EMPTY_SEEDS
  const activeTraceBlockId =
    traceState.threadId === threadId ? traceState.blockId : null
  const addressedParticipantId =
    addressedState.threadId === threadId ? addressedState.participantId : null
  const openSideThreadId =
    sideThreadState.parentThreadId === threadId
      ? sideThreadState.sideThreadId
      : null

  const setOpenSideThreadId = useCallback(
    (sideThreadId: string | null) =>
      setSideThreadState({ parentThreadId: threadId, sideThreadId }),
    [threadId],
  )

  const setActiveTraceBlockId = useCallback(
    (blockId: string | null) => setTraceState({ threadId, blockId }),
    [threadId],
  )
  const setAddressedParticipantId = useCallback(
    (participantId: string | null) =>
      setAddressedState({ threadId, participantId }),
    [threadId],
  )

  const localBlocksById = useMemo(() => {
    const map = new Map<string, ResponseBlock>()
    for (const block of settledBlocks) map.set(block.blockId, block)
    return map
  }, [settledBlocks])

  const blockIds = useMemo(
    () => settledBlocks.map((b) => b.blockId),
    [settledBlocks],
  )

  const placementsQuery = useQuery({
    queryKey: xanaduKeys.placements(threadId ?? ''),
    queryFn: () => listThreadPlacements(threadId!),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 10_000,
  })

  const sideThreadSnapshotQuery = useQuery({
    queryKey: ['xanadu', 'side-thread', openSideThreadId ?? ''] as const,
    queryFn: () => theorem().chat.threads.get({ threadId: openSideThreadId! }),
    enabled: Boolean(openSideThreadId),
    retry: false,
    staleTime: 2_000,
    refetchInterval: (query) => {
      const data = query.state.data
      return data?.liveRun ? 1_500 : false
    },
  })

  const sideThreadPlacementsQuery = useQuery({
    queryKey: xanaduKeys.placements(openSideThreadId ?? ''),
    queryFn: () => listThreadPlacements(openSideThreadId!),
    enabled: Boolean(openSideThreadId),
    retry: false,
    staleTime: 5_000,
  })

  const activeSidePlacementsRaw = useMemo(
    () =>
      openSideThreadId
        ? (sideThreadPlacementsQuery.data ?? EMPTY_PLACEMENTS)
        : (placementsQuery.data ?? EMPTY_PLACEMENTS),
    [openSideThreadId, placementsQuery.data, sideThreadPlacementsQuery.data],
  )

  // Resolve settled block content for cross-thread placements (e.g. pulled-out child threads).
  const externalSourceThreadIds = useMemo(() => {
    const ids = new Set<string>()
    for (const p of activeSidePlacementsRaw) {
      if (
        p.state.status === 'active' &&
        p.sourceThreadId !== threadId &&
        !localBlocksById.has(p.blockId)
      ) {
        ids.add(p.sourceThreadId)
      }
    }
    return Array.from(ids).sort()
  }, [activeSidePlacementsRaw, localBlocksById, threadId])

  const sourceThreadQueries = useQueries({
    queries: externalSourceThreadIds.map((srcThreadId) => ({
      queryKey: ['xanadu', 'source-blocks', srcThreadId] as const,
      queryFn: async () => {
        const snap = await theorem().chat.threads.get({ threadId: srcThreadId })
        const blocks: ResponseBlock[] = []
        for (const msg of snap.messages) {
          for (const part of msg.parts) {
            if (part.type !== 'response_blocks') continue
            const payload = part.payload as { blocks?: unknown } | undefined
            if (!Array.isArray(payload?.blocks)) continue
            for (const raw of payload.blocks) {
              if (typeof raw !== 'object' || raw === null) continue
              const b = raw as Record<string, unknown>
              if (
                typeof b.blockId === 'string' &&
                typeof b.revisionId === 'string' &&
                typeof b.partId === 'string' &&
                typeof b.messageId === 'string' &&
                typeof b.markdown === 'string' &&
                typeof b.position === 'number'
              ) {
                blocks.push({
                  blockId: b.blockId,
                  revisionId: b.revisionId,
                  contentDigest:
                    typeof b.contentDigest === 'string' ? b.contentDigest : '',
                  kind: (typeof b.kind === 'string'
                    ? b.kind
                    : 'other') as ResponseBlockKind,
                  markdown: b.markdown,
                  messageId: b.messageId,
                  partId: b.partId,
                  position: b.position,
                })
              }
            }
          }
        }
        return blocks
      },
      retry: false,
      staleTime: 30_000,
    })),
  })

  const blocksById = useMemo(() => {
    if (sourceThreadQueries.length === 0) return localBlocksById
    const map = new Map(localBlocksById)
    for (const q of sourceThreadQueries) {
      for (const block of q.data ?? []) {
        if (!map.has(block.blockId)) map.set(block.blockId, block)
      }
    }
    return map
  }, [localBlocksById, sourceThreadQueries])

  const traceQueries = useQueries({
    queries: blockIds.map((blockId) => ({
      queryKey: xanaduKeys.traces(blockId),
      queryFn: () => listBlockTraces(blockId),
      enabled: Boolean(threadId),
      retry: false,
      staleTime: 10_000,
    })),
  })

  const ancestorsQuery = useQuery({
    queryKey: xanaduKeys.lineage(threadId ?? '', 'ancestors'),
    queryFn: () =>
      traverseLineage({
        seed: { resource: { kind: 'conversation', threadId: threadId! } },
        direction: 'ancestors',
        maxDepth: 6,
        pageSize: 25,
      }),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 30_000,
  })

  const descendantsQuery = useQuery({
    queryKey: xanaduKeys.lineage(threadId ?? '', 'descendants'),
    queryFn: () =>
      traverseLineage({
        seed: { resource: { kind: 'conversation', threadId: threadId! } },
        direction: 'descendants',
        maxDepth: 6,
        pageSize: 25,
      }),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 30_000,
  })

  const rosterQuery = useQuery({
    queryKey: xanaduKeys.roster(threadId ?? ''),
    queryFn: () => getThreadRoster(threadId!),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 15_000,
  })

  const terminalsQuery = useQuery({
    queryKey: xanaduKeys.terminals(threadId ?? ''),
    queryFn: () => listThreadTerminals(threadId!),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 5_000,
  })

  const invalidateThreadXanadu = useCallback(
    (affectedBlockId?: string) => {
      if (threadId) {
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.placements(threadId),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.lineage(threadId, 'ancestors'),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.lineage(threadId, 'descendants'),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.roster(threadId),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.terminals(threadId),
        })
      }
      if (affectedBlockId) {
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.traces(affectedBlockId),
        })
      }
    },
    [queryClient, threadId],
  )

  const pullBlockToSideMutation = useMutation({
    mutationFn: async (block: {
      blockId: string
      revisionId: string
      messageId: string
    }) => {
      if (!threadId) throw new Error('No active thread')
      if (openSideThreadId) {
        await placeChatBlock({
          targetThreadId: openSideThreadId,
          surface: { kind: 'discussion' },
          sourceThreadId: threadId,
          sourceMessageId: block.messageId,
          blockId: block.blockId,
          expectedRevisionId: block.revisionId,
        })
        return { openedThreadId: openSideThreadId }
      }
      if (projectId) {
        const envelope = await startDiscussionFromSeeds({
          projectId,
          seeds: [
            {
              kind: 'chat_block' as const,
              threadId,
              messageId: block.messageId,
              blockId: block.blockId,
              revisionId: block.revisionId,
            },
          ],
        })
        return { openedThreadId: envelope.record.thread.threadId }
      }
      await placeChatBlock({
        targetThreadId: threadId,
        surface: { kind: 'margin', anchorMessageId: block.messageId },
        sourceThreadId: threadId,
        sourceMessageId: block.messageId,
        blockId: block.blockId,
        expectedRevisionId: block.revisionId,
      })
      return { openedThreadId: null }
    },
    onSuccess: (result, vars) => {
      setIsDraggingBlock(false)
      if (result.openedThreadId) {
        setOpenSideThreadId(result.openedThreadId)
      }
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      invalidateThreadXanadu(vars.blockId)
    },
    onError: () => {
      setIsDraggingBlock(false)
    },
  })

  const sendSideMessageMutation = useMutation({
    mutationFn: async (text: string) => {
      if (!openSideThreadId) throw new Error('No adjacent thread open')
      const snap =
        sideThreadSnapshotQuery.data ??
        (await theorem().chat.threads.get({ threadId: openSideThreadId }))
      return mutateThread(openSideThreadId, (headers) =>
        theorem().chat.messages.send({
          ...headers,
          threadId: openSideThreadId,
          branchId: snap.thread.selectedBranchId,
          text,
        }),
      )
    },
    onSuccess: () => {
      if (openSideThreadId) {
        void queryClient.invalidateQueries({
          queryKey: ['xanadu', 'side-thread', openSideThreadId],
        })
      }
    },
  })

  const reorderMutation = useMutation({
    mutationFn: ({
      placement,
      newOrdinal,
    }: {
      placement: MarginPlacement
      newOrdinal: number
    }) =>
      moveChatBlockPlacement(placement.placementId, placement.revision, {
        newOrdinal,
      }),
    onSuccess: (_data, vars) => invalidateThreadXanadu(vars.placement.blockId),
  })

  const undoMutation = useMutation({
    mutationFn: (placement: MarginPlacement) =>
      undoChatBlockPlacement(placement.placementId, placement.revision),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      invalidateThreadXanadu(vars.blockId)
    },
  })

  const continuePlacementMutation = useMutation({
    mutationFn: async (placement: MarginPlacement) => {
      if (!projectId) {
        throw new Error('No active project to continue thread')
      }
      return startDiscussionFromSeeds({
        projectId,
        seeds: [
          {
            kind: 'chat_block' as const,
            threadId: placement.sourceThreadId,
            messageId: placement.sourceMessageId,
            blockId: placement.blockId,
            revisionId: placement.revisionId,
          },
        ],
      })
    },
    onSuccess: (envelope) => {
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      setOpenSideThreadId(envelope.record.thread.threadId)
    },
  })

  const startDiscussionMutation = useMutation({
    mutationFn: async () => {
      if (!threadId || !projectId || selectedSeeds.size === 0) {
        throw new Error('Select at least one block to start a thread')
      }
      const seeds = Array.from(selectedSeeds.values()).map((block) => ({
        kind: 'chat_block' as const,
        threadId,
        messageId: block.messageId,
        blockId: block.blockId,
        revisionId: block.revisionId,
      }))
      return startDiscussionFromSeeds({
        projectId,
        seeds,
      })
    },
    onSuccess: (envelope) => {
      const createdThreadId = envelope.record.thread.threadId
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      setSeedState({ threadId, seeds: EMPTY_SEEDS })
      setOpenSideThreadId(createdThreadId)
    },
  })

  const participantStateMutation = useMutation({
    mutationFn: ({
      record,
      state,
    }: {
      record: ActivityParticipantRecord
      state: 'muted' | 'left'
    }) => updateParticipantState(record.membershipId, record.revision, state),
    onSuccess: () => invalidateThreadXanadu(),
  })

  const relocateTerminalMutation = useMutation({
    mutationFn: (item: ThreadTerminalItem) => {
      if (!threadId) throw new Error('No active thread')
      return relocateTerminal(
        item.presence.presenceId,
        item.presence.revision,
        {
          kind: 'margin',
          threadId,
        },
      )
    },
    onSuccess: () => invalidateThreadXanadu(),
  })

  const handoffTerminalMutation = useMutation({
    mutationFn: (item: ThreadTerminalItem) =>
      handoffTerminal(
        item.presence.presenceId,
        item.presence.revision,
        currentPrincipal,
      ),
    onSuccess: () => invalidateThreadXanadu(),
  })

  const signalAttentionMutation = useMutation({
    mutationFn: ({
      item,
      signalId,
      status,
    }: {
      item: ThreadTerminalItem
      signalId: string
      status: 'acknowledged' | 'resolved'
    }) =>
      updateTerminalSignalAttention(
        item.presence.presenceId,
        signalId,
        item.presence.revision,
        { status, by: currentPrincipal, atMs: Date.now() },
      ),
    onSuccess: () => invalidateThreadXanadu(),
  })

  const activePlacementRecords = useMemo<ChatBlockPlacementRecord[]>(
    () =>
      activeSidePlacementsRaw
        .filter((p) => p.state.status === 'active')
        .sort((a, b) => a.ordinal - b.ordinal),
    [activeSidePlacementsRaw],
  )

  const placements = useMemo<MarginPlacement[]>(
    () =>
      activePlacementRecords.map((record) =>
        toMarginPlacement(
          record,
          blocksById,
          titleLookup?.(record.threadId) ?? threadTitle ?? 'Thread',
        ),
      ),
    [activePlacementRecords, blocksById, threadTitle, titleLookup],
  )

  const sideThreadView = useMemo<SideThreadView | null>(() => {
    if (!openSideThreadId) return null
    const snap = sideThreadSnapshotQuery.data
    const messages: SideThreadMessage[] = []
    for (const msg of snap?.messages ?? []) {
      if (msg.role !== 'user' && msg.role !== 'assistant') continue
      const text = msg.parts
        .filter((part) => part.type === 'text')
        .map((part) => (part.payload as { text?: unknown } | undefined)?.text)
        .filter((t): t is string => typeof t === 'string' && t.length > 0)
        .join('\n\n')
      if (text) {
        messages.push({ id: msg.messageId, role: msg.role, text })
      }
    }
    return {
      threadId: openSideThreadId,
      title:
        snap?.thread.title || titleLookup?.(openSideThreadId) || 'New thread',
      messages,
      isRunning: Boolean(snap?.liveRun),
      sending: sendSideMessageMutation.isPending,
    }
  }, [
    openSideThreadId,
    sendSideMessageMutation.isPending,
    sideThreadSnapshotQuery.data,
    titleLookup,
  ])

  const tracesByBlockId = useMemo(() => {
    const map = new Map<string, BlockTraceLink[]>()
    if (!threadId) return map
    blockIds.forEach((blockId, idx) => {
      const data = traceQueries[idx]?.data
      if (data && data.length > 0) {
        map.set(
          blockId,
          data.map((rec) => toBlockTraceLink(rec, threadId)),
        )
      }
    })
    return map
  }, [blockIds, threadId, traceQueries])

  const focusedTracePreview = useMemo<BlockTraceLink | null>(() => {
    if (!activeTraceBlockId) return null
    const traces = tracesByBlockId.get(activeTraceBlockId)
    if (!traces || traces.length === 0) return null
    return traces.find((t) => !t.mountedInMargin) ?? null
  }, [activeTraceBlockId, tracesByBlockId])

  const ancestors = useMemo<LineageNavItem[]>(() => {
    const seen = new Set<string>()
    const result: LineageNavItem[] = []
    for (const step of ancestorsQuery.data?.steps ?? []) {
      const item = toLineageNavItem(
        step,
        ancestorsQuery.data?.edges ?? [],
        titleLookup,
      )
      if (!item || seen.has(item.threadId)) continue
      seen.add(item.threadId)
      result.push(item)
    }
    return result
  }, [ancestorsQuery.data, titleLookup])

  const descendants = useMemo<LineageNavItem[]>(() => {
    const seen = new Set<string>()
    const result: LineageNavItem[] = []
    for (const step of descendantsQuery.data?.steps ?? []) {
      const item = toLineageNavItem(
        step,
        descendantsQuery.data?.edges ?? [],
        titleLookup,
      )
      if (!item || seen.has(item.threadId)) continue
      seen.add(item.threadId)
      result.push(item)
    }
    return result
  }, [descendantsQuery.data, titleLookup])

  const participantRecords =
    rosterQuery.data?.participants ?? EMPTY_PARTICIPANTS
  const participants = useMemo(
    () => participantRecords.map(toActiveParticipant),
    [participantRecords],
  )

  const terminalItems = terminalsQuery.data ?? EMPTY_TERMINALS
  const terminalViews = useMemo(
    () =>
      terminalItems.map((item) =>
        toExpressiveTerminalView(item, currentPrincipal),
      ),
    [terminalItems, currentPrincipal],
  )

  const selectedBlockIds = useMemo(
    () => new Set(selectedSeeds.keys()),
    [selectedSeeds],
  )

  const handleMoveToMargin = useCallback(
    (block: ResponseBlock) => {
      if (!threadId) return
      pullBlockToSideMutation.mutate({
        blockId: block.blockId,
        revisionId: block.revisionId,
        messageId: block.messageId,
      })
    },
    [pullBlockToSideMutation, threadId],
  )

  const handleToggleSelectSeed = useCallback(
    (block: ResponseBlock) => {
      setSeedState((prev) => {
        const base = prev.threadId === threadId ? prev.seeds : EMPTY_SEEDS
        const next = new Map(base)
        if (next.has(block.blockId)) next.delete(block.blockId)
        else next.set(block.blockId, block)
        return { threadId, seeds: next }
      })
    },
    [threadId],
  )

  const handleReorderPlacement = useCallback(
    (placement: MarginPlacement, direction: 'up' | 'down') => {
      const idx = placements.findIndex(
        (p) => p.placementId === placement.placementId,
      )
      if (idx < 0) return
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1
      const neighbour = placements[targetIdx]
      if (!neighbour) return
      reorderMutation.mutate({
        placement,
        newOrdinal: neighbour.ordinal,
      })
    },
    [placements, reorderMutation],
  )

  const handleOpenDestinationAlongside = useCallback(
    (trace: BlockTraceLink) => {
      if (trace.destinationThreadId && trace.destinationThreadId !== threadId) {
        setOpenSideThreadId(trace.destinationThreadId)
      }
    },
    [setOpenSideThreadId, threadId],
  )

  const handleNavigateLineage = useCallback(
    (item: LineageNavItem) => {
      if (item.threadId && item.threadId !== threadId) {
        onNavigateThread?.(item.threadId)
      }
    },
    [onNavigateThread, threadId],
  )

  const handleDropTerminal = useCallback(
    (presenceId: string) => {
      const item = terminalItems.find(
        (t) => t.presence.presenceId === presenceId,
      )
      if (item) relocateTerminalMutation.mutate(item)
    },
    [relocateTerminalMutation, terminalItems],
  )

  const showSideRail =
    isDraggingBlock ||
    openSideThreadId !== null ||
    placements.length > 0 ||
    ancestors.length > 0 ||
    descendants.length > 0 ||
    selectedSeeds.size > 0 ||
    focusedTracePreview !== null ||
    terminalViews.length > 0

  const showParticipants = participants.length > 0

  return (
    <XanaduSurfaceProvider
      tracesByBlockId={tracesByBlockId}
      selectedBlockIds={selectedBlockIds}
      activeTraceBlockId={activeTraceBlockId}
      setActiveTraceBlockId={setActiveTraceBlockId}
      isDraggingBlock={isDraggingBlock}
      setIsDraggingBlock={setIsDraggingBlock}
      onMoveToMargin={threadId ? handleMoveToMargin : undefined}
      onToggleSelectSeed={threadId ? handleToggleSelectSeed : undefined}
      onNavigateDestination={handleOpenDestinationAlongside}
    >
      {!showSideRail && !showParticipants ? (
        children
      ) : (
        <div
          data-slot="xanadu-workspace"
          className="flex h-full min-h-0 w-full flex-col"
        >
          {showParticipants && (
            <div className="shrink-0 px-4 pt-2 pb-1">
              <XanaduParticipantBar
                participants={participants}
                addressedParticipantId={addressedParticipantId}
                onAddressParticipant={setAddressedParticipantId}
                onMuteParticipant={(membershipId) => {
                  const rec = participantRecords.find(
                    (p) => p.membershipId === membershipId,
                  )
                  if (rec) {
                    participantStateMutation.mutate({
                      record: rec,
                      state: 'muted',
                    })
                  }
                }}
                onLeaveParticipant={(membershipId) => {
                  const rec = participantRecords.find(
                    (p) => p.membershipId === membershipId,
                  )
                  if (rec) {
                    participantStateMutation.mutate({
                      record: rec,
                      state: 'left',
                    })
                  }
                }}
              />
            </div>
          )}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="h-full min-w-0 flex-1">{children}</div>
            {showSideRail && (
              <div
                data-slot="xanadu-side-rail"
                className="xanadu-scroll-hidden flex w-80 shrink-0 flex-col gap-5 overflow-y-auto px-5 pt-14 pb-8"
              >
                <XanaduMarginPanel
                  placements={placements}
                  sideThread={sideThreadView}
                  isDraggingBlock={isDraggingBlock}
                  activeTraceBlockId={activeTraceBlockId}
                  focusedTracePreview={focusedTracePreview}
                  ancestors={ancestors}
                  descendants={descendants}
                  selectedSeedCount={selectedSeeds.size}
                  onDropBlock={(payload) =>
                    pullBlockToSideMutation.mutate(payload)
                  }
                  onDropTerminal={handleDropTerminal}
                  onUndoPlacement={(placement) =>
                    undoMutation.mutate(placement)
                  }
                  onContinuePlacement={
                    projectId
                      ? (placement) =>
                          continuePlacementMutation.mutate(placement)
                      : undefined
                  }
                  onSendSideMessage={
                    openSideThreadId
                      ? (text) => sendSideMessageMutation.mutate(text)
                      : undefined
                  }
                  onPromoteSideThread={
                    onNavigateThread
                      ? (targetId) => {
                          setOpenSideThreadId(null)
                          onNavigateThread(targetId)
                        }
                      : undefined
                  }
                  onCloseSideThread={() => setOpenSideThreadId(null)}
                  onReorderPlacement={handleReorderPlacement}
                  onStartDiscussionFromSeeds={
                    projectId && selectedSeeds.size > 0
                      ? () => startDiscussionMutation.mutate()
                      : undefined
                  }
                  onNavigateLineage={handleNavigateLineage}
                  onOpenAlongside={handleOpenDestinationAlongside}
                />
                {terminalViews.map((view, idx) => {
                  const raw = terminalItems[idx]
                  return (
                    <ExpressiveTerminalCard
                      key={view.presenceId}
                      terminal={view}
                      reducedMotion={reducedMotion}
                      onRequestHandoff={
                        raw
                          ? () => handoffTerminalMutation.mutate(raw)
                          : undefined
                      }
                      onAcknowledgeSignal={
                        raw
                          ? (_presenceId, signalId) =>
                              signalAttentionMutation.mutate({
                                item: raw,
                                signalId,
                                status: 'acknowledged',
                              })
                          : undefined
                      }
                      onResolveSignal={
                        raw
                          ? (_presenceId, signalId) =>
                              signalAttentionMutation.mutate({
                                item: raw,
                                signalId,
                                status: 'resolved',
                              })
                          : undefined
                      }
                    />
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </XanaduSurfaceProvider>
  )
}

/**
 * Router- and shell-connected wrapper mounted around `<Thread />` in `modes.tsx`.
 */
export const XanaduThreadWorkspace: FC<PropsWithChildren> = ({ children }) => {
  const { threadId: routeThreadId } = useParams({ strict: false })
  const shellThreadId = useShell((s) => s.chatThreadId)
  const shellProjectId = useShell((s) => s.projectId)
  const navigate = useNavigate()
  const { data: organization } = useOrganization()
  const views = useOrganizedViews()
  const messages = useAuiState((s) => s.thread.messages)

  const threadId = routeThreadId ?? shellThreadId
  const threadEntry = threadId ? views.byId.get(threadId) : undefined
  const projectId =
    (threadEntry && primaryProjectId(threadEntry)) ??
    shellProjectId ??
    organization?.projects.find((p) => p.isInbox)?.projectId ??
    organization?.projects[0]?.projectId

  const sessionQuery = useQuery({
    queryKey: ['xanadu', 'principal'] as const,
    queryFn: async () => {
      const session = await bootstrap()
      return session.principalId || 'human'
    },
    retry: false,
    staleTime: 60_000,
  })

  const settledBlocks = useMemo(() => {
    const all: ResponseBlock[] = []
    for (const message of messages) {
      all.push(...extractAllBlocks(message.content))
    }
    return all
  }, [messages])

  const titleLookup = useCallback(
    (id: string) => views.byId.get(id)?.title,
    [views],
  )

  const handleNavigateThread = useCallback(
    (targetThreadId: string) => {
      void navigate({
        to: '/c/$threadId',
        params: { threadId: targetThreadId },
      })
    },
    [navigate],
  )

  return (
    <XanaduThreadWorkspaceView
      threadId={threadId}
      threadTitle={threadEntry?.title}
      projectId={projectId}
      currentPrincipal={sessionQuery.data ?? 'human'}
      settledBlocks={settledBlocks}
      titleLookup={titleLookup}
      onNavigateThread={handleNavigateThread}
    >
      {children}
    </XanaduThreadWorkspaceView>
  )
}
