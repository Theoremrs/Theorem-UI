// SOURCING: @tanstack/react-query, @tanstack/react-router, @assistant-ui/react, lib/theorem/xanadu (native /api/xanadu/v1/*), and components/chat/xanadu-surface
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useAui, useAuiState } from '@assistant-ui/react'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { DragEvent, FC, PropsWithChildren } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { toastManager } from '@/components/coss/toast'
import { useScopedCdfProfile } from '@/components/ui/cdf-profile-scope'
import {
  useRegisterCdfSurfaceCommand,
} from '@/lib/cdf/surface-commands'
import {
  bootstrap,
  describeError,
  theorem,
} from '@/lib/theorem/client'
import { placeSettledSeedOnSpace } from '@/lib/theorem/spatial-placements'
import {
  primaryProjectId,
  useOrganization,
  useOrganizedViews,
} from '@/lib/theorem/organization'
import {
  cancelExecutionLane,
  getThreadRoster,
  handoffTerminal,
  listActivityEvents,
  listBlockTraces,
  listThreadLanes,
  listThreadPlacements,
  listThreadTerminals,
  moveChatBlockPlacement,
  placeChatBlock,
  postActivityContribution,
  relocateTerminal,
  requestParticipantReply,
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
  XanaduActivityGap,
  XanaduActivityProjector,
  xanaduKeys,
} from '@/lib/theorem/xanadu'
import type {
  ActivityParticipantRecord,
  ChatBlockPlacementRecord,
  ExecutionLaneRecord,
  TerminalSurfaceRecord,
  ThreadTerminalItem,
} from '@/lib/theorem/xanadu'
import { AdjacentDiscussion } from './adjacent-discussion'
import { PinnedComments } from './pinned-comments'
import { extractAllBlocks, parseSettledBlocksPayload } from './response-blocks'
import type { ResponseBlock } from './response-blocks'
import {
  curvilinearTracePath,
  ExpressiveTerminalCard,
  XANADU_DRAG_MIME,
  XanaduMarginPanel,
  XanaduParticipantBar,
  XanaduSurfaceProvider,
} from './xanadu-surface'
import type {
  ActiveExecutionLaneView,
  BlockTraceLink,
  DraggingBlockState,
  LineageNavItem,
  MarginPlacement,
} from './xanadu-surface'

const DRAG_ACTIVATION_PX = 6

function dragGhostExcerpt(markdown: string): string {
  const plain = markdown
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '• ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > 110 ? `${plain.slice(0, 107).trimEnd()}…` : plain
}

type SelectedSeed = {
  kind: 'chat_block'
  threadId: string
  messageId: string
  blockId: string
  revisionId: string
}
const EMPTY_SEEDS: ReadonlyMap<string, SelectedSeed> = new Map()
const EMPTY_PLACEMENTS: readonly ChatBlockPlacementRecord[] = []
const EMPTY_PARTICIPANTS: readonly ActivityParticipantRecord[] = []
const EMPTY_LANES: readonly ExecutionLaneRecord[] = []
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
  onActivityTranscriptChange?: () => void
  onReintroduceIdea?: (markdown: string, blockId: string, revisionId: string) => void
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
  onActivityTranscriptChange,
  onReintroduceIdea,
  children,
}) => {
  const queryClient = useQueryClient()
  const cdfProfile = useScopedCdfProfile()
  const reducedMotion = usePrefersReducedMotion()
  const seedKey = useMemo(
    () => ['xanadu-selected-seeds', currentPrincipal, projectId],
    [currentPrincipal, projectId],
  )
  const { data: selectedSeeds = EMPTY_SEEDS } = useQuery({
    queryKey: seedKey,
    queryFn: () => EMPTY_SEEDS,
    initialData: EMPTY_SEEDS,
    staleTime: Infinity,
  })
  const [traceState, setTraceState] = useState<{
    threadId?: string
    blockId: string | null
  }>({ threadId, blockId: null })
  const [addressedState, setAddressedState] = useState<{
    threadId?: string
    participantId: string | null
  }>({ threadId, participantId: null })
  const [directDraft, setDirectDraft] = useState('')
  const [directNotice, setDirectNotice] = useState<string | null>(null)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const directInputId = useId()
  const [sideThreadState, setSideThreadState] = useState<{
    parentThreadId?: string
    sideThreadId: string | null
  }>({ parentThreadId: threadId, sideThreadId: null })
  const [isDraggingBlock, setIsDraggingBlock] = useState(false)
  const [draggingBlock, setDraggingBlock] = useState<DraggingBlockState | null>(
    null,
  )
  const [overlayDragOver, setOverlayDragOver] = useState(false)
  const [lineageRailPinned, setLineageRailPinned] = useState(false)
  const workspaceRef = useRef<HTMLDivElement | null>(null)
  useRegisterCdfSurfaceCommand({
    surfaceKey: 'chat',
    commandId: 'chat.toggle-lineage-rail',
    shortcut: 'Alt+Shift+L',
    bindShortcut: true,
    toggleValue: lineageRailPinned,
    onSetToggle: setLineageRailPinned,
    // Only a conversation on screen takes the shortcut.
    isAvailable: () => (workspaceRef.current?.offsetParent ?? null) !== null,
    scopeRef: workspaceRef,
  })
  const [traceCurve, setTraceCurve] = useState<{
    blockId: string
    d: string
    fromX: number
    fromY: number
    toX: number
    toY: number
  } | null>(null)
  const sideRailRef = useRef<HTMLDivElement | null>(null)
  const dropOverlayRef = useRef<HTMLDivElement | null>(null)
  const pendingDragRef = useRef<{
    block: ResponseBlock
    startX: number
    startY: number
    active: boolean
  } | null>(null)

  const activeTraceBlockId =
    traceState.threadId === threadId ? traceState.blockId : null
  const addressedParticipantId =
    addressedState.threadId === threadId ? addressedState.participantId : null
  const setAddressedParticipantId = useCallback(
    (participantId: string | null) => {
      setAddressedState({ threadId, participantId })
      setDirectNotice(null)
    },
    [threadId],
  )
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
            blocks.push(...parseSettledBlocksPayload(part.payload))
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

  const lanesQuery = useQuery({
    queryKey: xanaduKeys.lanes(threadId ?? ''),
    queryFn: () => listThreadLanes(threadId!),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 3_000,
    refetchInterval: (query) => {
      const lanes = query.state.data ?? EMPTY_LANES
      return lanes.some((l) => l.state === 'running') ? 1_200 : false
    },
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
          queryKey: xanaduKeys.lanes(threadId),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.events(threadId),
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

  const projectorRef = useRef<XanaduActivityProjector | null>(null)
  const hasCollaborativeActivity =
    (rosterQuery.data?.participants.length ?? 0) > 0 ||
    (lanesQuery.data?.length ?? 0) > 0

  useQuery({
    queryKey: xanaduKeys.events(threadId ?? ''),
    enabled: Boolean(threadId) && hasCollaborativeActivity,
    retry: false,
    staleTime: 1_200,
    refetchInterval: () => {
      const lanes = lanesQuery.data ?? EMPTY_LANES
      return lanes.some((l) => l.state === 'running') ? 1_200 : 8_000
    },
    queryFn: async () => {
      if (!threadId) return null
      if (!projectorRef.current || projectorRef.current.threadId !== threadId) {
        projectorRef.current = new XanaduActivityProjector(threadId)
      }
      const projector = projectorRef.current
      const prevTouches = projector.transcriptTouches
      const page = await listActivityEvents(threadId, projector.cursor, 100)
      try {
        projector.applyBatch(page.events)
      } catch (err) {
        if (err instanceof XanaduActivityGap) {
          const full = await listActivityEvents(threadId, 0, 200)
          projector.resnapshot(full.events)
        } else {
          throw err
        }
      }
      if (projector.transcriptTouches > prevTouches) {
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.lanes(threadId),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.roster(threadId),
        })
        onActivityTranscriptChange?.()
      }
      return { cursor: projector.cursor }
    },
  })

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
      setLiveAnnouncement(
        result.openedThreadId
          ? 'Passage added to side discussion.'
          : 'Passage placed in margin.',
      )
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
    onSuccess: (_data, vars) => {
      setLiveAnnouncement('Passage order updated in margin.')
      if (
        vars.placement.destinationThreadId &&
        vars.placement.destinationThreadId !== threadId
      ) {
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.placements(vars.placement.destinationThreadId),
        })
      }
      invalidateThreadXanadu(vars.placement.blockId)
    },
  })

  const undoMutation = useMutation({
    mutationFn: (placement: MarginPlacement) =>
      undoChatBlockPlacement(placement.placementId, placement.revision),
    onSuccess: (_data, vars) => {
      setLiveAnnouncement('Placement removed from margin.')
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
      const seeds = Array.from(selectedSeeds.values())
      return startDiscussionFromSeeds({
        projectId,
        seeds,
      })
    },
    onSuccess: (envelope) => {
      const createdThreadId = envelope.record.thread.threadId
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      queryClient.setQueryData(seedKey, EMPTY_SEEDS)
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

  const directRequestMutation = useMutation({
    mutationFn: ({
      membershipId,
      text,
    }: {
      membershipId: string
      text: string
    }) => {
      if (!threadId) throw new Error('No active thread')
      return requestParticipantReply(threadId, membershipId, text)
    },
    onSuccess: () => {
      setDirectDraft('')
      setDirectNotice('Direct request sent on participant lane.')
      invalidateThreadXanadu()
    },
    onError: (err) => {
      setDirectNotice(
        err instanceof Error ? err.message : 'Direct request could not start.',
      )
    },
  })

  const contributionMutation = useMutation({
    mutationFn: ({
      text,
      participantId,
    }: {
      text: string
      participantId?: string
    }) => {
      if (!threadId) throw new Error('No active thread')
      return postActivityContribution(threadId, text, participantId)
    },
    onSuccess: () => {
      setDirectDraft('')
      setDirectNotice('Note posted to conversation.')
      invalidateThreadXanadu()
      onActivityTranscriptChange?.()
    },
    onError: (err) => {
      setDirectNotice(
        err instanceof Error ? err.message : 'Note could not be posted.',
      )
    },
  })

  const cancelLaneMutation = useMutation({
    mutationFn: (laneId: string) =>
      cancelExecutionLane(laneId, 'stopped by user'),
    onSuccess: () => {
      setDirectNotice('Participant lane stopped.')
      invalidateThreadXanadu()
    },
  })

  const relocateTerminalMutation = useMutation({
    mutationFn: ({
      item,
      destination,
    }: {
      item: ThreadTerminalItem
      destination?: 'main_thread' | 'margin' | 'discussion' | 'workspace'
    }) => {
      if (!threadId) throw new Error('No active thread')
      const dest = destination ?? 'margin'
      const surface: TerminalSurfaceRecord =
        dest === 'workspace'
          ? { kind: 'workspace' }
          : dest === 'discussion' && openSideThreadId
            ? { kind: 'discussion', threadId: openSideThreadId }
            : dest === 'main_thread'
              ? { kind: 'main_thread', threadId }
              : { kind: 'margin', threadId }
      return relocateTerminal(
        item.presence.presenceId,
        item.presence.revision,
        surface,
      )
    },
    onSuccess: (_data, vars) => {
      const destLabel =
        vars.destination === 'main_thread'
          ? 'main thread'
          : vars.destination === 'discussion'
            ? 'side thread'
            : vars.destination === 'workspace'
              ? 'workspace'
              : 'margin'
      setLiveAnnouncement(`Terminal moved to ${destLabel}.`)
      invalidateThreadXanadu()
    },
  })

  const handoffTerminalMutation = useMutation({
    mutationFn: (item: ThreadTerminalItem) =>
      handoffTerminal(
        item.presence.presenceId,
        item.presence.revision,
        currentPrincipal,
      ),
    onSuccess: () => {
      setLiveAnnouncement('Terminal input control transferred.')
      invalidateThreadXanadu()
    },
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

  const tracesByBlockId = useMemo(() => {
    const map = new Map<string, BlockTraceLink[]>()
    if (!threadId) return map
    blockIds.forEach((blockId, idx) => {
      const data = traceQueries[idx]?.data
      if (data && data.length > 0) {
        map.set(
          blockId,
          data.map((rec) => toBlockTraceLink(rec, threadId, blocksById)),
        )
      }
    })
    return map
  }, [blockIds, blocksById, threadId, traceQueries])

  const focusedTracePreviews = useMemo<BlockTraceLink[]>(() => {
    if (!activeTraceBlockId) return []
    const traces = tracesByBlockId.get(activeTraceBlockId)
    if (!traces || traces.length === 0) return []
    return traces.filter((t) => !t.mountedInMargin)
  }, [activeTraceBlockId, tracesByBlockId])

  const focusedTracePreview = focusedTracePreviews[0] ?? null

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

  const laneRecords = lanesQuery.data ?? EMPTY_LANES
  const runningLanes = useMemo<ActiveExecutionLaneView[]>(
    () =>
      laneRecords
        .filter((l) => l.state === 'running')
        .map((l) => {
          const match = participantRecords.find(
            (p) => p.participantId === l.participantId,
          )
          return {
            laneId: l.laneId,
            participantId: l.participantId,
            displayName: match?.displayName ?? l.participantId,
            modelId: l.modelId,
            state: l.state,
          }
        }),
    [laneRecords, participantRecords],
  )

  const terminalItems = terminalsQuery.data ?? EMPTY_TERMINALS
  const terminalViews = useMemo(
    () =>
      terminalItems.map((item) =>
        toExpressiveTerminalView(item, currentPrincipal),
      ),
    [terminalItems, currentPrincipal],
  )
  const mainThreadTerminals = useMemo(
    () =>
      terminalViews
        .map((view, idx) => ({ view, raw: terminalItems[idx] }))
        .filter(({ view }) => view.surface === 'main_thread'),
    [terminalItems, terminalViews],
  )
  const sideRailTerminals = useMemo(
    () =>
      terminalViews
        .map((view, idx) => ({ view, raw: terminalItems[idx] }))
        .filter(({ view }) => view.surface !== 'main_thread'),
    [terminalItems, terminalViews],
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

  const placeInSpatialMutation = useMutation({
    mutationFn: async (block: ResponseBlock) => {
      if (!threadId || !projectId) {
        throw new Error('Active thread and project are required to place on Space')
      }
      return placeSettledSeedOnSpace({
        queryClient,
        projectId,
        sourceThreadId: threadId,
        sourceMessageId: block.messageId,
        blockId: block.blockId,
        objectId: block.blockId,
        pinnedRevision: block.revisionId,
        sourceSha256: block.contentDigest || undefined,
        markdown: block.markdown,
        followPolicy: 'pinned',
        recordXanaduDiscussion: true,
      })
    },
    onSuccess: () => {
      toastManager.add({
        title: 'Placed settled passage on 3D Space',
        type: 'success',
      })
    },
    onError: (error) => {
      toastManager.add({
        type: 'error',
        title: 'The passage was not placed on 3D Space',
        description: describeError(error),
      })
    },
  })

  const handlePlaceInSpatial = useCallback(
    (block: ResponseBlock) => {
      if (!threadId || !projectId) return
      placeInSpatialMutation.mutate(block)
    },
    [placeInSpatialMutation, projectId, threadId],
  )

  const handleToggleSelectSeed = useCallback(
    (block: ResponseBlock) => {
      if (!threadId) return
      queryClient.setQueryData<ReadonlyMap<string, SelectedSeed>>(
        seedKey,
        (previous) => {
          const next = new Map(previous)
          if (next.has(block.blockId)) next.delete(block.blockId)
          else
            next.set(block.blockId, {
              kind: 'chat_block',
              threadId,
              messageId: block.messageId,
              blockId: block.blockId,
              revisionId: block.revisionId,
            })
          return next
        },
      )
    },
    [threadId, seedKey, queryClient],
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

  const originKey = useMemo(
    () => ['xanadu-source-focus', currentPrincipal, projectId],
    [currentPrincipal, projectId],
  )
  const { data: origin } = useQuery<SelectedSeed | null>({
    queryKey: originKey,
    queryFn: () => null,
    initialData: null,
    staleTime: Infinity,
  })
  useEffect(() => {
    if (!origin || origin.threadId !== threadId) return
    const nodes = workspaceRef.current?.querySelectorAll<HTMLElement>(
      '[data-block-state="settled"]',
    )
    const source =
      nodes &&
      Array.from(nodes).find(
        (node) =>
          node.dataset.blockId === origin.blockId &&
          (!origin.revisionId ||
            node.dataset.blockRevision === origin.revisionId) &&
          (!origin.messageId ||
            node.dataset.blockMessage === origin.messageId),
      )
    if (source) {
      source.tabIndex = -1
      source.focus({ preventScroll: true })
      source.scrollIntoView({ block: 'center', behavior: 'instant' })
      queryClient.setQueryData(originKey, null)
    }
  }, [origin, threadId, settledBlocks, queryClient, originKey])
  const openSource = (placement: MarginPlacement) => {
    queryClient.setQueryData(originKey, {
      kind: 'chat_block',
      threadId: placement.sourceThreadId,
      messageId: placement.sourceMessageId,
      blockId: placement.blockId,
      revisionId: placement.revisionId,
    })
    if (placement.sourceThreadId !== threadId)
      onNavigateThread?.(placement.sourceThreadId)
  }

  const handleNavigateLineage = useCallback(
    (item: LineageNavItem) => {
      if (item.blockId) {
        queryClient.setQueryData(originKey, {
          kind: 'chat_block',
          threadId: item.threadId,
          messageId: '',
          blockId: item.blockId,
          revisionId: item.revisionId ?? '',
        })
      }
      if (item.threadId && item.threadId !== threadId) {
        onNavigateThread?.(item.threadId)
      }
    },
    [onNavigateThread, originKey, queryClient, threadId],
  )

  const handleDropTerminal = useCallback(
    (presenceId: string) => {
      const item = terminalItems.find(
        (t) => t.presence.presenceId === presenceId,
      )
      if (item) {
        relocateTerminalMutation.mutate({ item, destination: 'margin' })
      }
    },
    [relocateTerminalMutation, terminalItems],
  )

  const handleRelocateTerminalSurface = useCallback(
    (
      presenceId: string,
      destination: 'main_thread' | 'margin' | 'discussion' | 'workspace',
    ) => {
      const item = terminalItems.find(
        (t) => t.presence.presenceId === presenceId,
      )
      if (item) {
        relocateTerminalMutation.mutate({ item, destination })
      }
    },
    [relocateTerminalMutation, terminalItems],
  )

  const isPointInDropZone = useCallback((clientX: number, clientY: number) => {
    const targetEl = sideRailRef.current ?? dropOverlayRef.current
    if (targetEl) {
      const rect = targetEl.getBoundingClientRect()
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return true
      }
    }
    const workspace = workspaceRef.current
    if (workspace) {
      const rect = workspace.getBoundingClientRect()
      if (
        rect.width > 0 &&
        clientX >= rect.right - Math.min(340, rect.width * 0.36) &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom
      ) {
        return true
      }
    }
    return false
  }, [])

  const pullBlockRef = useRef(pullBlockToSideMutation.mutate)
  useEffect(() => {
    pullBlockRef.current = pullBlockToSideMutation.mutate
  }, [pullBlockToSideMutation.mutate])

  const handleStartPointerDrag = useCallback(
    (block: ResponseBlock, startX: number, startY: number) => {
      if (!threadId) return
      pendingDragRef.current = { block, startX, startY, active: false }

      const prevUserSelect = document.body.style.userSelect
      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown)
        document.body.style.userSelect = prevUserSelect
        pendingDragRef.current = null
        setDraggingBlock(null)
        setIsDraggingBlock(false)
      }

      const onPointerMove = (event: PointerEvent) => {
        const pending = pendingDragRef.current
        if (!pending) return
        if (!pending.active) {
          const dx = event.clientX - pending.startX
          const dy = event.clientY - pending.startY
          if (Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) return
          pending.active = true
          document.body.style.userSelect = 'none'
          setIsDraggingBlock(true)
        }
        const overDropZone = isPointInDropZone(event.clientX, event.clientY)
        setDraggingBlock({
          block: pending.block,
          clientX: event.clientX,
          clientY: event.clientY,
          overDropZone,
        })
      }

      const onPointerUp = (event: PointerEvent) => {
        const pending = pendingDragRef.current
        const shouldDrop =
          pending?.active && isPointInDropZone(event.clientX, event.clientY)
        const droppedBlock = pending?.block
        cleanup()
        if (shouldDrop && droppedBlock) {
          pullBlockRef.current({
            blockId: droppedBlock.blockId,
            revisionId: droppedBlock.revisionId,
            messageId: droppedBlock.messageId,
          })
        }
      }

      const onPointerCancel = () => {
        cleanup()
      }

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          cleanup()
        }
      }

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('keydown', onKeyDown)
    },
    [isPointInDropZone, threadId],
  )

  const handleOverlayDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setOverlayDragOver(true)
    },
    [],
  )

  const handleOverlayDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault()
      setOverlayDragOver(false)
      setIsDraggingBlock(false)
      const raw = event.dataTransfer.getData(XANADU_DRAG_MIME)
      if (!raw) return
      try {
        const parsed = JSON.parse(raw) as {
          blockId?: string
          revisionId?: string
          messageId?: string
        }
        if (parsed.blockId && parsed.revisionId && parsed.messageId) {
          pullBlockToSideMutation.mutate({
            blockId: parsed.blockId,
            revisionId: parsed.revisionId,
            messageId: parsed.messageId,
          })
        }
      } catch {
        // Ignore malformed payloads.
      }
    },
    [pullBlockToSideMutation],
  )

  const isDraggingAny = isDraggingBlock || draggingBlock !== null

  const showSideRail =
    lineageRailPinned ||
    openSideThreadId !== null ||
    placements.length > 0 ||
    ancestors.length > 0 ||
    descendants.length > 0 ||
    selectedSeeds.size > 0 ||
    focusedTracePreviews.length > 0 ||
    sideRailTerminals.length > 0

  const showParticipants =
    participants.some(
      (p) =>
        p.state === 'active' || p.state === 'muted' || p.state === 'paused',
    ) || runningLanes.length > 0

  const focusedTracePlacementId = focusedTracePreview?.placementId ?? null
  const placementCount = placements.length

  // Measure live DOM rects of the hovered/focused source block and its
  // destination block/preview on the right, and draw a real curved SVG line
  // connecting them across the workspace canvas.
  useEffect(() => {
    if (!activeTraceBlockId || !showSideRail) {
      return
    }
    const ws = workspaceRef.current
    if (!ws) {
      return
    }

    let rafId = 0
    const measure = () => {
      const originEl = ws.querySelector<HTMLElement>(
        `[data-block-id="${CSS.escape(activeTraceBlockId)}"][data-block-state="settled"]`,
      )
      const targetEl =
        ws.querySelector<HTMLElement>(
          `[data-slot="xanadu-margin-item"][data-block-id="${CSS.escape(activeTraceBlockId)}"]`,
        ) ??
        ws.querySelector<HTMLElement>(
          '[data-slot="xanadu-destination-preview"]',
        )

      if (!originEl || !targetEl) {
        setTraceCurve((prev) => (prev === null ? prev : null))
        return
      }
      const wsRect = ws.getBoundingClientRect()
      const oRect = originEl.getBoundingClientRect()
      const tRect = targetEl.getBoundingClientRect()
      if (oRect.width === 0 || tRect.width === 0) {
        setTraceCurve((prev) => (prev === null ? prev : null))
        return
      }
      const originBox = {
        x: oRect.left - wsRect.left,
        y: oRect.top - wsRect.top,
        width: oRect.width,
        height: oRect.height,
      }
      const targetBox = {
        x: tRect.left - wsRect.left,
        y: tRect.top - wsRect.top,
        width: tRect.width,
        height: tRect.height,
      }
      // Anchor at the actual rendered text glyph extent of the passage so the
      // curvilinear highlight line springs directly from the words themselves
      // rather than an invisible full-width block column edge.
      const collectTextRects = (root: HTMLElement): DOMRect[] => {
        if (
          typeof document.createRange !== 'function' ||
          typeof document.createTreeWalker !== 'function'
        ) {
          return []
        }
        const out: DOMRect[] = []
        try {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
          const range = document.createRange()
          let node = walker.nextNode()
          while (node) {
            if (node.textContent && node.textContent.trim().length > 0) {
              range.selectNodeContents(node)
              for (const r of Array.from(range.getClientRects())) {
                if (r.width > 1 && r.height > 1) out.push(r)
              }
            }
            node = walker.nextNode()
          }
        } catch {
          return []
        }
        return out
      }
      let fromX = originBox.x + originBox.width + 10
      let fromY = originBox.y + originBox.height / 2
      const originProse =
        originEl.querySelector<HTMLElement>('.aui-md') ?? originEl
      const originTextRects = collectTextRects(originProse)
      if (originTextRects.length > 0) {
        const lastRect = originTextRects[originTextRects.length - 1]!
        const firstRect = originTextRects[0]!
        const maxRight = Math.min(
          oRect.right,
          Math.max(...originTextRects.map((r) => r.right)),
        )
        fromX = maxRight - wsRect.left + 12
        fromY = (firstRect.top + lastRect.bottom) / 2 - wsRect.top
      }
      let toY = targetBox.y + Math.min(20, targetBox.height / 2)
      const targetProse =
        targetEl.querySelector<HTMLElement>('.aui-md') ?? targetEl
      const targetTextRects = collectTextRects(targetProse)
      if (targetTextRects.length > 0) {
        const firstRect = targetTextRects[0]!
        toY = (firstRect.top + firstRect.bottom) / 2 - wsRect.top
      }
      const from: [number, number] = [fromX, fromY]
      const to: [number, number] = [targetBox.x - 10, toY]
      const d = curvilinearTracePath(from, to)
      setTraceCurve((prev) =>
        prev &&
        prev.blockId === activeTraceBlockId &&
        prev.d === d &&
        prev.fromX === from[0] &&
        prev.fromY === from[1] &&
        prev.toX === to[0] &&
        prev.toY === to[1]
          ? prev
          : {
              blockId: activeTraceBlockId,
              d,
              fromX: from[0],
              fromY: from[1],
              toX: to[0],
              toY: to[1],
            },
      )
    }

    const scheduleMeasure = () => {
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(measure)
    }

    scheduleMeasure()
    ws.addEventListener('scroll', scheduleMeasure, true)
    window.addEventListener('resize', scheduleMeasure)
    const sideRailEl = ws.querySelector<HTMLElement>(
      '[data-slot="xanadu-side-rail"]',
    )
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure)
      ro.observe(ws)
      if (sideRailEl) ro.observe(sideRailEl)
    }
    let mo: MutationObserver | null = null
    if (typeof MutationObserver !== 'undefined' && sideRailEl) {
      mo = new MutationObserver(scheduleMeasure)
      mo.observe(sideRailEl, {
        childList: true,
        subtree: true,
      })
    }
    return () => {
      cancelAnimationFrame(rafId)
      ws.removeEventListener('scroll', scheduleMeasure, true)
      window.removeEventListener('resize', scheduleMeasure)
      ro?.disconnect()
      mo?.disconnect()
    }
  }, [
    activeTraceBlockId,
    focusedTracePlacementId,
    openSideThreadId,
    placementCount,
    selectedSeeds.size,
    showSideRail,
  ])

  const visibleTraceCurve =
    activeTraceBlockId &&
    showSideRail &&
    traceCurve?.blockId === activeTraceBlockId
      ? traceCurve
      : null

  return (
    <XanaduSurfaceProvider
      tracesByBlockId={tracesByBlockId}
      selectedBlockIds={selectedBlockIds}
      activeTraceBlockId={activeTraceBlockId}
      setActiveTraceBlockId={setActiveTraceBlockId}
      isDraggingBlock={isDraggingAny}
      setIsDraggingBlock={setIsDraggingBlock}
      draggingBlock={draggingBlock}
      onStartPointerDrag={threadId ? handleStartPointerDrag : undefined}
      onMoveToMargin={threadId ? handleMoveToMargin : undefined}
      onPlaceInSpatial={
        threadId && projectId ? handlePlaceInSpatial : undefined
      }
      onToggleSelectSeed={threadId ? handleToggleSelectSeed : undefined}
      onNavigateDestination={handleOpenDestinationAlongside}
    >
      <div
        ref={workspaceRef}
        data-slot="xanadu-workspace"
        data-cdf-surface="chat-transcript-and-xanadu"
        data-cdf-role-surface="chat"
        data-cdf-role="surface"
        data-surface-role="assistant-reading"
        data-cdf-profile={cdfProfile.profileId}
        data-cdf-profile-revision={cdfProfile.profileRevision}
        className="relative flex h-full min-h-0 w-full flex-col"
      >
        <div
          data-slot="xanadu-live-announcer"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {liveAnnouncement}
        </div>
        {showParticipants && (
          <div className="shrink-0 px-4 pt-2 pb-1">
            <XanaduParticipantBar
              participants={participants}
              runningLanes={runningLanes}
              addressedParticipantId={addressedParticipantId}
              onAddressParticipant={setAddressedParticipantId}
              onCancelLane={(laneId) => cancelLaneMutation.mutate(laneId)}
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
            {addressedParticipantId &&
              (() => {
                const target = participantRecords.find(
                  (p) =>
                    p.participantId === addressedParticipantId &&
                    p.state === 'active',
                )
                if (!target) return null
                const busy =
                  directRequestMutation.isPending ||
                  contributionMutation.isPending
                return (
                  <form
                    data-slot="xanadu-direct-request"
                    data-participant-id={target.participantId}
                    onSubmit={(event) => {
                      event.preventDefault()
                      const text = directDraft.trim()
                      if (!text || busy) return
                      directRequestMutation.mutate({
                        membershipId: target.membershipId,
                        text,
                      })
                    }}
                    className="mt-2 flex flex-wrap items-center gap-2 text-xs"
                  >
                    <label htmlFor={directInputId} className="sr-only">
                      Direct request to {target.displayName}
                    </label>
                    <input
                      id={directInputId}
                      name="directRequest"
                      type="text"
                      placeholder={`Ask @${target.displayName} directly…`}
                      value={directDraft}
                      disabled={busy}
                      onChange={(e) => setDirectDraft(e.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'Enter' &&
                          (event.nativeEvent.isComposing ||
                            event.keyCode === 229)
                        ) {
                          event.preventDefault()
                        }
                      }}
                      className="min-h-6 min-w-[14rem] flex-1 rounded-md border border-separator bg-surface-raised/60 px-2.5 py-1 text-xs text-ink placeholder:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    />
                    <button
                      type="submit"
                      data-slot="xanadu-send-direct-request"
                      data-appearance-recipe="ui.label"
                      disabled={!directDraft.trim() || busy}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-1 font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:font-normal disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Ask @{target.displayName}
                    </button>
                    <button
                      type="button"
                      data-slot="xanadu-post-contribution"
                      data-appearance-recipe="ui.label"
                      disabled={!directDraft.trim() || busy}
                      onClick={() => {
                        const text = directDraft.trim()
                        if (!text || busy) return
                        contributionMutation.mutate({
                          text,
                          participantId: target.participantId,
                        })
                      }}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      Post note
                    </button>
                    <button
                      type="button"
                      aria-label="Clear direct recipient"
                      onClick={() => setAddressedParticipantId(null)}
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1.5 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                    {directNotice && (
                      <span
                        role="status"
                        data-slot="xanadu-direct-status"
                        data-appearance-recipe="metadata"
                        className="w-full text-xs text-ink-muted"
                      >
                        {directNotice}
                      </span>
                    )}
                  </form>
                )
              })()}
          </div>
        )}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="min-h-0 min-w-0 flex-1">{children}</div>
            {mainThreadTerminals.length > 0 && (
              <div
                data-slot="xanadu-main-terminals"
                className="mx-auto flex w-full max-w-3xl shrink-0 flex-col gap-2.5 px-4 pb-3"
              >
                {mainThreadTerminals.map(({ view, raw }) => (
                  <ExpressiveTerminalCard
                    key={view.presenceId}
                    terminal={view}
                    reducedMotion={reducedMotion}
                    canRelocateToDiscussion={openSideThreadId !== null}
                    onRelocateSurface={handleRelocateTerminalSurface}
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
                ))}
              </div>
            )}
          </div>
          {showSideRail && (
            <div
              ref={sideRailRef}
              data-slot="xanadu-side-rail"
              className="flex max-h-[38dvh] w-full shrink-0 flex-col gap-5 overflow-y-auto border-t border-separator px-4 py-3 md:max-h-none md:w-80 md:border-0 md:px-5 md:pt-14 md:pb-10"
            >
              <XanaduMarginPanel
                placements={placements}
                commentsForPlacement={(placement) => (
                  <PinnedComments
                    placement={placement}
                    principal={currentPrincipal}
                  />
                )}
                sideThread={
                  openSideThreadId
                    ? {
                        threadId: openSideThreadId,
                        title:
                          titleLookup?.(openSideThreadId) ?? 'Side discussion',
                      }
                    : null
                }
                discussion={
                  openSideThreadId && projectId ? (
                    <AdjacentDiscussion
                      key={openSideThreadId}
                      threadId={openSideThreadId}
                      projectId={projectId}
                    />
                  ) : null
                }
                isDraggingBlock={isDraggingAny}
                pointerDragOver={Boolean(draggingBlock?.overDropZone)}
                activeTraceBlockId={activeTraceBlockId}
                focusedTracePreview={focusedTracePreview}
                focusedTracePreviews={focusedTracePreviews}
                ancestors={ancestors}
                descendants={descendants}
                selectedSeedCount={selectedSeeds.size}
                onDropBlock={(payload) =>
                  pullBlockToSideMutation.mutate(payload)
                }
                onDropTerminal={handleDropTerminal}
                onUndoPlacement={(placement) => undoMutation.mutate(placement)}
                onOpenSource={openSource}
                onReintroducePlacement={
                  onReintroduceIdea
                    ? (placement) =>
                        onReintroduceIdea(
                          placement.markdown,
                          placement.blockId,
                          placement.revisionId,
                        )
                    : undefined
                }
                onContinuePlacement={
                  projectId
                    ? (placement) => continuePlacementMutation.mutate(placement)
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
                onHoverBlockId={setActiveTraceBlockId}
              />
              {sideRailTerminals.map(({ view, raw }) => (
                <ExpressiveTerminalCard
                  key={view.presenceId}
                  terminal={view}
                  reducedMotion={reducedMotion}
                  canRelocateToDiscussion={openSideThreadId !== null}
                  onRelocateSurface={handleRelocateTerminalSurface}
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
              ))}
            </div>
          )}
          {!showSideRail && isDraggingAny && (
            <div
              ref={dropOverlayRef}
              data-slot="xanadu-drop-overlay"
              data-drag-over={
                overlayDragOver || draggingBlock?.overDropZone
                  ? 'true'
                  : 'false'
              }
              onDragOver={handleOverlayDragOver}
              onDragLeave={() => setOverlayDragOver(false)}
              onDrop={handleOverlayDrop}
              className={
                overlayDragOver || draggingBlock?.overDropZone
                  ? 'absolute inset-y-4 end-4 z-30 flex w-72 flex-col items-center justify-center rounded-2xl border border-dashed border-ochre/75 bg-ochre-container/25 px-6 text-center backdrop-blur-[2px] transition-colors'
                  : 'absolute inset-y-4 end-4 z-30 flex w-72 flex-col items-center justify-center rounded-2xl border border-dashed border-ochre/40 bg-sheet/50 px-6 text-center backdrop-blur-[1px] transition-colors'
              }
            >
              <p
                data-slot="xanadu-drop-hint"
                data-appearance-recipe="ui.label"
                className={
                  overlayDragOver || draggingBlock?.overDropZone
                    ? 'text-xs font-medium text-ochre-ink'
                    : 'text-xs text-ink-muted'
                }
              >
                {overlayDragOver || draggingBlock?.overDropZone
                  ? 'Release to place in margin here'
                  : 'Drop here to place in the margin'}
              </p>
            </div>
          )}
        </div>
        {visibleTraceCurve && (
          <svg
            data-slot="xanadu-trace-leader"
            data-for-block={visibleTraceCurve.blockId}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 hidden h-full w-full overflow-visible text-ochre md:block"
          >
            <path
              d={visibleTraceCurve.d}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeOpacity="0.9"
              strokeLinecap="round"
              style={{
                filter:
                  'drop-shadow(0 0 3px color-mix(in oklab, currentColor 45%, transparent))',
              }}
            />
            <circle
              cx={visibleTraceCurve.fromX}
              cy={visibleTraceCurve.fromY}
              r="2.5"
              fill="currentColor"
              fillOpacity="0.8"
            />
            <circle
              cx={visibleTraceCurve.toX}
              cy={visibleTraceCurve.toY}
              r="3"
              fill="currentColor"
            />
          </svg>
        )}
        {draggingBlock && (
          <div
            data-slot="xanadu-drag-ghost"
            aria-hidden="true"
            style={{
              left: `${draggingBlock.clientX + 14}px`,
              top: `${draggingBlock.clientY - 18}px`,
            }}
            className={
              draggingBlock.overDropZone
                ? 'pointer-events-none fixed z-50 max-w-xs rounded-xl border border-ochre/75 bg-surface-raised/95 px-3.5 py-2.5 text-xs text-ink shadow-lg backdrop-blur-md'
                : 'pointer-events-none fixed z-50 max-w-xs rounded-xl border border-separator bg-surface-raised/95 px-3.5 py-2.5 text-xs text-ink/90 shadow-lg backdrop-blur-md'
            }
          >
            <p className="line-clamp-2 leading-relaxed">
              {dragGhostExcerpt(draggingBlock.block.markdown)}
            </p>
            <p
              data-appearance-recipe="metadata"
              className="mt-1 text-xs text-ochre-ink"
            >
              {draggingBlock.overDropZone
                ? openSideThreadId
                  ? 'Release to add to thread'
                  : 'Release to place in margin'
                : 'Move to margin'}
            </p>
          </div>
        )}
      </div>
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
  const aui = useAui()
  const { data: organization } = useOrganization()
  const views = useOrganizedViews()
  const messages = useAuiState((s) => s.thread.messages)
  const isThreadRunning = useAuiState((s) => s.thread.isRunning)
  const pendingTranscriptRefreshRef = useRef(false)

  useEffect(() => {
    if (!isThreadRunning && pendingTranscriptRefreshRef.current) {
      pendingTranscriptRefreshRef.current = false
      void aui.threads().reloadMainThread()
    }
  }, [aui, isThreadRunning])

  const handleActivityTranscriptChange = useCallback(() => {
    if (aui.thread().getState().isRunning) {
      pendingTranscriptRefreshRef.current = true
      return
    }
    void aui.threads().reloadMainThread()
  }, [aui])

  const handleReintroduceIdea = useCallback(
    (markdown: string, _blockId: string, _revisionId: string) => {
      const current = aui.thread().composer().getState().text
      const quote = markdown
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
      const next = current.trim().length > 0 ? `${current.trimEnd()}\n\n${quote}\n\n` : `${quote}\n\n`
      aui.thread().composer().setText(next)
    },
    [aui],
  )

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
      onActivityTranscriptChange={handleActivityTranscriptChange}
      onReintroduceIdea={handleReintroduceIdea}
    >
      {children}
    </XanaduThreadWorkspaceView>
  )
}
