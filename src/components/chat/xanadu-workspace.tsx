import { useReportScope } from '@/lib/theorem/use-report-scope'
// SOURCING: @tanstack/react-query, @tanstack/react-router, @assistant-ui/react, lib/theorem/xanadu (native /api/xanadu/v1/*), and components/chat/xanadu-surface
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useAui, useAuiState } from '@assistant-ui/react'
import { approvalChoice, sendApprovalDecision } from '@/lib/theorem/approval'
import type { TheoremApproval } from '@/lib/theorem/approval'
import type { TheoremContextReference } from '@theoremharness/sdk'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { DragEvent, FC, PropsWithChildren } from 'react'
import { useThreadArtifacts } from '@/components/artifacts/artifact-model'
import { useArtifactRuntimes } from '@/components/artifacts/artifact-runtime'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { askAbout } from '@/components/chat/composer-references'
import { useShell } from '@/components/shell/shell-state'
import { toastManager } from '@/components/coss/toast'
import { useScopedCdfProfile } from '@/components/ui/cdf-profile-scope'
import {
  useRegisterCdfSurfaceCommand,
} from '@/lib/cdf/surface-commands'
import {
  bootstrap,
  reportScope,
  subscribeReportOwnerChange,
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
  linkPlacementInstrument,
  listActivityEvents,
  listBlockTraces,
  listThreadExperiments,
  listThreadHypotheses,
  listLaneApprovals,
  listThreadLanes,
  listThreadObservations,
  listThreadPlacements,
  listThreadTerminals,
  moveChatBlockPlacement,
  placeChatBlock,
  describeRequestRefusal,
  MAX_REQUEST_RESPONDENTS,
  postActivityRequest,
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
  XanaduActivityGap,
  XanaduActivityProjector,
  subscribeProactiveRuns,
  xanaduKeys,
} from '@/lib/theorem/xanadu'
import type {
  ActivityParticipantRecord,
  ChatBlockPlacementRecord,
  EnvironmentObservationRecord,
  ExecutableHypothesisRecord,
  ExecutionLaneRecord,
  ExperimentRunRecord,
  ResourceLocationRecord,
  TerminalSurfaceRecord,
  ThreadTerminalItem,
} from '@/lib/theorem/xanadu'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import { useXanaduInstrumentLinks } from '@/lib/theorem/xanadu-instruments'
import { AdjacentDiscussion } from './adjacent-discussion'
import { PinnedComments } from './pinned-comments'
import { extractAllBlocks, parseSettledBlocksPayload } from './response-blocks'
import type { ResponseBlock } from './response-blocks'
import {
  XanaduInviteButton,
  XanaduInviteDialog,
  XanaduLaneList,
  XanaduParticipantInspect,
} from './xanadu-participants'
import type { InviteMarginPlacement } from './xanadu-participants'
import {
  appReportLabel,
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
  XanaduObservationItem,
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
const EMPTY_OBSERVATIONS: readonly EnvironmentObservationRecord[] = []
const EMPTY_HYPOTHESES: readonly ExecutableHypothesisRecord[] = []
const EMPTY_EXPERIMENTS: readonly ExperimentRunRecord[] = []
const EMPTY_PARTICIPANTS: readonly ActivityParticipantRecord[] = []
const EMPTY_LANES: readonly ExecutionLaneRecord[] = []
/** How often a running lane's run is asked for approvals it awaits. */
const LANE_APPROVAL_POLL_MS = 2_000
const EMPTY_TERMINALS: readonly ThreadTerminalItem[] = []

export type XanaduLayoutProposal = {
  artifactId: string
  documentId?: string
  title: string
}

function instrumentObjectId(
  location?: ResourceLocationRecord,
): string | undefined {
  if (!location || location.resource.kind !== 'graph-object') return undefined
  const objectId = location.resource.objectId
  return typeof objectId === 'string' && objectId.length > 0
    ? objectId
    : undefined
}

function placementContextReference(
  placement: MarginPlacement,
): TheoremContextReference {
  const resLoc = placement.resourceLocation
  if (
    resLoc &&
    resLoc.resource.kind === 'graph-object' &&
    typeof resLoc.resource.objectId === 'string'
  ) {
    return {
      label:
        placement.selectionSnapshot?.label ||
        placement.selectionSnapshot?.title ||
        'Pinned instrument',
      location: {
        resource: {
          kind: 'graph-object',
          objectId: resLoc.resource.objectId,
          objectType:
            typeof resLoc.resource.objectType === 'string'
              ? resLoc.resource.objectType
              : 'theorem.app',
        },
        ...(resLoc.revision !== undefined
          ? { revision: String(resLoc.revision) }
          : {}),
      },
      excerpt: JSON.stringify({
        placementId: placement.placementId,
        ...(placement.selectionSnapshot
          ? { selection: placement.selectionSnapshot }
          : { excerpt: placement.markdown.slice(0, 1500) }),
      }),
    }
  }
  const snippet = dragGhostExcerpt(placement.markdown).slice(0, 48)
  return {
    label: snippet ? `Passage: ${snippet}` : `Passage (${placement.blockId})`,
    location: {
      resource: {
        kind: 'message',
        threadId: placement.sourceThreadId,
        messageId: placement.sourceMessageId,
      },
      revision: placement.revisionId,
    },
    excerpt: JSON.stringify({
      xanaduBlock: {
        blockId: placement.blockId,
        revisionId: placement.revisionId,
        placementId: placement.placementId,
      },
      markdown: placement.markdown.slice(0, 2000),
    }),
  }
}

function observationContextReference(
  obs: XanaduObservationItem,
  threadId: string,
): TheoremContextReference {
  const kind =
    appReportLabel(obs) ??
    (obs.kind === 'finding_preserved' ? 'Finding' : 'Observation')
  const label = `${kind}: ${obs.summary.slice(0, 48)}`
  const res = obs.source.resource
  if (res.kind === 'graph-object' && typeof res.objectId === 'string') {
    return {
      label,
      location: {
        resource: {
          kind: 'graph-object',
          objectId: res.objectId,
          objectType:
            typeof res.objectType === 'string' ? res.objectType : 'theorem.app',
        },
        ...(obs.source.revision !== undefined
          ? { revision: String(obs.source.revision) }
          : {}),
      },
      excerpt: JSON.stringify({
        observationId: obs.observationId,
        kind: obs.kind,
        summary: obs.summary,
        ...(obs.state ? { state: obs.state } : {}),
      }),
    }
  }
  return {
    label,
    location: {
      resource: {
        kind: 'message',
        threadId:
          res.kind === 'message' && typeof res.threadId === 'string'
            ? res.threadId
            : threadId,
        messageId:
          res.kind === 'message' && typeof res.messageId === 'string'
            ? res.messageId
            : obs.observationId,
      },
      ...(obs.source.revision !== undefined
        ? { revision: String(obs.source.revision) }
        : {}),
    },
    excerpt: JSON.stringify({
      observationId: obs.observationId,
      kind: obs.kind,
      summary: obs.summary,
      ...(obs.state ? { state: obs.state } : {}),
    }),
  }
}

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

subscribeReportOwnerChange(() => {
  const dock = useXanaduDock.getState()
  for (const threadId of Object.keys(dock.openDiscussions)) dock.closeDiscussion(threadId)
  useXanaduDock.setState({ attentionMode: 'balanced' })
})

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
  onExploreIdea?: (placement: MarginPlacement) => void
  onOpenInstrument?: (objectId: string) => void
  layoutProposal?: XanaduLayoutProposal | null
  onAcceptLayoutProposal?: (proposal: XanaduLayoutProposal) => void
  onDismissLayoutProposal?: () => void
}>

/**
 * Connected Xanadu 1.0 thread surface backed by `/api/xanadu/v1/*`.
 *
 * When a thread has no placements, lineage, peer participants, terminals, or
 * selected seeds, it renders only `<XanaduSurfaceProvider>` around `children`
 * so ordinary single-agent chat keeps its exact uncluttered layout.
 */
export const XanaduThreadWorkspaceView: FC<XanaduThreadWorkspaceViewProps> = (props) => {
  const scope = useReportScope()
  return scope === null ? null : <AccountWorkspaceView key={scope} {...props} />
}

const AccountWorkspaceView: FC<XanaduThreadWorkspaceViewProps> = ({
  threadId,
  threadTitle,
  projectId,
  currentPrincipal = 'human',
  settledBlocks,
  titleLookup,
  onNavigateThread,
  onActivityTranscriptChange,
  onReintroduceIdea,
  onExploreIdea,
  onOpenInstrument,
  layoutProposal = null,
  onAcceptLayoutProposal,
  onDismissLayoutProposal,
  children,
}) => {
  const queryClient = useQueryClient()
  const account = reportScope()
  useEffect(() => subscribeProactiveRuns((target) => {
    if (target === threadId) onActivityTranscriptChange?.()
  }), [threadId, onActivityTranscriptChange])
  const cdfProfile = useScopedCdfProfile()
  const reducedMotion = usePrefersReducedMotion()
  const seedKey = useMemo(
    () => [...xanaduKeys.all, 'selected-seeds', currentPrincipal, projectId],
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
  const [recipientState, setRecipientState] = useState<{
    threadId?: string
    participantIds: readonly string[]
  }>({ threadId, participantIds: [] })
  const [privateRequest, setPrivateRequest] = useState(false)
  // The margin note the recipient control is scoped to; null is the conversation.
  const [placementScopeState, setPlacementScopeState] = useState<{
    threadId?: string
    placementId: string
    label: string
  } | null>(null)
  const [directDraft, setDirectDraft] = useState('')
  // The one submission in flight or last refused: a retry of the SAME
  // submission reuses its key so the server cannot post it twice.
  const submissionRef = useRef<{ signature: string; key: string } | null>(null)
  const requestInFlightRef = useRef(false)
  // The invite dialog: closed, or open for the whole conversation or one margin note.
  const [invite, setInvite] = useState<{
    threadId: string
    marginPlacement?: InviteMarginPlacement
  } | null>(null)
  const [directNotice, setDirectNotice] = useState<string | null>(null)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const directInputId = useId()
  const [sideThreadState, setSideThreadState] = useState<{
    parentThreadId?: string
    sideThreadId: string | null
  }>({ parentThreadId: threadId, sideThreadId: null })
  const [dockedDrawerState, setDockedDrawerState] = useState<{
    threadId?: string
    open: boolean
  }>({ threadId, open: false })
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
    crossPane: boolean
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
  const placementScope =
    placementScopeState?.threadId === threadId ? placementScopeState : null
  const scopeToPlacement = useCallback(
    (scope: { placementId: string; label: string } | null) => {
      setPlacementScopeState(scope ? { threadId, ...scope } : null)
      // Recipients chosen for one scope are not carried into another.
      setRecipientState({ threadId, participantIds: [] })
      setPrivateRequest(false)
      setDirectNotice(null)
      submissionRef.current = null
    },
    [threadId],
  )
  const clearRecipients = useCallback(() => {
    setRecipientState({ threadId, participantIds: [] })
    setPrivateRequest(false)
    setDirectNotice(null)
  }, [threadId])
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
      queryKey: [...xanaduKeys.all, 'source-blocks', srcThreadId] as const,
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

  const observationsQuery = useQuery({
    queryKey: xanaduKeys.observations(threadId ?? ''),
    queryFn: () => listThreadObservations(threadId!),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 5_000,
  })

  const hypothesesQuery = useQuery({
    queryKey: xanaduKeys.hypotheses(threadId ?? ''),
    queryFn: () => listThreadHypotheses(threadId!),
    enabled: Boolean(threadId),
    retry: false,
    staleTime: 5_000,
  })

  const experimentsQuery = useQuery({
    queryKey: xanaduKeys.experiments(threadId ?? ''),
    queryFn: () => listThreadExperiments(threadId!),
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
          queryKey: xanaduKeys.observations(threadId),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.hypotheses(threadId),
        })
        void queryClient.invalidateQueries({
          queryKey: xanaduKeys.experiments(threadId),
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
      if (account === reportScope() && projector.transcriptTouches > prevTouches) {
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
      setTraceState((prev) =>
        prev.blockId === vars.blockId ? { threadId, blockId: null } : prev,
      )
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
          placement.resourceLocation
            ? {
                kind: 'resource' as const,
                location: placement.resourceLocation,
              }
            : {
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

  const openSplitPlacementMutation = useMutation({
    mutationFn: async (placement: MarginPlacement) => {
      if (!projectId) {
        throw new Error('No active project to open split discussion')
      }
      const envelope = await startDiscussionFromSeeds({
        projectId,
        seeds: [
          placement.resourceLocation
            ? {
                kind: 'resource' as const,
                location: placement.resourceLocation,
              }
            : {
                kind: 'chat_block' as const,
                threadId: placement.sourceThreadId,
                messageId: placement.sourceMessageId,
                blockId: placement.blockId,
                revisionId: placement.revisionId,
              },
        ],
      })
      return { envelope, placement }
    },
    onSuccess: ({ envelope, placement }) => {
      if (account !== reportScope()) return
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
      const createdId = envelope.record.thread.threadId
      const docked = useXanaduDock.getState().openDiscussionBeside({
        discussionThreadId: createdId,
        parentThreadId: threadId,
        projectId,
        title:
          envelope.record.thread.title ??
          titleLookup?.(createdId) ??
          'Side discussion',
        seedBlockId: placement.blockId,
      })
      if (!docked) {
        setOpenSideThreadId(createdId)
      }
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
      state: 'active' | 'muted' | 'left'
    }) => updateParticipantState(record.membershipId, record.revision, state),
    onSuccess: (_data, { record, state }) => {
      if (state === 'muted' || state === 'left') {
        setRecipientState((current) => {
          if (current.threadId !== threadId) return current
          if (!current.participantIds.includes(record.participantId)) {
            return current
          }
          return {
            threadId,
            participantIds: current.participantIds.filter(
              (id) => id !== record.participantId,
            ),
          }
        })
      }
      invalidateThreadXanadu()
    },
  })

  const requestMutation = useMutation({
    mutationFn: ({
      text,
      respondents,
      audienceIds,
      placementId,
      key,
    }: {
      text: string
      respondents: readonly string[]
      /** Private: the audience is exactly these participants (the owner is always in). */
      audienceIds: readonly string[] | null
      /** The margin note asked on, when the control is scoped to one. */
      placementId?: string
      key: string
    }) => {
      if (!threadId) throw new Error('No active thread')
      return postActivityRequest(
        threadId,
        {
          text,
          audience: audienceIds
            ? { kind: 'participants', participantIds: audienceIds }
            : { kind: 'activity' },
          respondents,
          ...(placementId ? { placementId } : {}),
        },
        key,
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

  const instrumentLinks = useXanaduInstrumentLinks((s) => s.links)
  const openDockDiscussions = useXanaduDock((s) => s.openDiscussions)
  const hasOpenArtifact = useArtifactView((s) =>
    Boolean(s.openId || Object.keys(s.views).length > 0),
  )

  // Hydrate durable placement -> instrument provenance links across reloads (TE-07).
  useEffect(() => {
    if (!threadId) return
    const store = useXanaduInstrumentLinks.getState()
    for (const record of activePlacementRecords) {
      const appId = instrumentObjectId(record.linkedInstrument)
      if (!appId) continue
      const existing = store.getLink(threadId, appId)
      if (existing?.placementId === record.placementId && existing.blockId === record.blockId) {
        continue
      }
      store.bindInstrument(threadId, appId, {
        blockId: record.blockId,
        placementId: record.placementId,
        derivedFrom: record.resourceLocation ?? {
          resource: {
            kind: 'message',
            threadId: record.sourceThreadId,
            messageId: record.sourceMessageId,
          },
          revision: record.revisionId,
          anchor: { kind: 'block', id: record.blockId },
        },
      })
    }
  }, [activePlacementRecords, threadId])

  const placements = useMemo<MarginPlacement[]>(
    () =>
      activePlacementRecords.map((record) => {
        const base = toMarginPlacement(
          record,
          blocksById,
          titleLookup?.(record.threadId) ?? threadTitle ?? 'Thread',
        )
        if (!base.linkedInstrument && threadId) {
          const liveLink = Object.values(instrumentLinks).find(
            (entry) =>
              entry.threadId === threadId &&
              (entry.placementId === record.placementId ||
                (record.blockId && entry.blockId === record.blockId)),
          )
          if (liveLink) {
            return {
              ...base,
              linkedInstrument: {
                resource: {
                  kind: 'graph-object',
                  objectId: liveLink.appDocumentId,
                  objectType: 'theorem.app',
                },
              },
            }
          }
        }
        return base
      }),
    [activePlacementRecords, blocksById, instrumentLinks, threadId, threadTitle, titleLookup],
  )

  const observations = useMemo<XanaduObservationItem[]>(
    () =>
      (observationsQuery.data ?? EMPTY_OBSERVATIONS).map((record) => ({
        observationId: record.observationId,
        kind: record.kind,
        summary: record.summary,
        ...(record.state ? { state: record.state } : {}),
        ...(record.stratum ? { stratum: record.stratum } : {}),
        ...(record.warrant ? { warrant: record.warrant } : {}),
        ...(record.evidence ? { evidence: record.evidence } : {}),
        instrumentObjectId: instrumentObjectId(record.source),
        source: record.source,
        createdAtMs: record.createdAtMs,
      })),
    [observationsQuery.data],
  )

  const hypotheses = hypothesesQuery.data ?? EMPTY_HYPOTHESES
  const experiments = experimentsQuery.data ?? EMPTY_EXPERIMENTS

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
    for (const link of Object.values(instrumentLinks)) {
      if (link.threadId !== threadId || !link.blockId) continue
      if (!map.has(link.blockId)) {
        map.set(link.blockId, [
          {
            placementId: link.placementId ?? `instrument:${link.appDocumentId}`,
            destinationThreadId: threadId,
            destinationTitle: 'Interactive instrument',
            blockId: link.blockId,
            revisionId: blocksById.get(link.blockId)?.revisionId ?? '',
            mountedInMargin: true,
          },
        ])
      }
    }
    for (const disc of Object.values(openDockDiscussions)) {
      if (!disc.seedBlockId) continue
      if (!map.has(disc.seedBlockId)) {
        map.set(disc.seedBlockId, [
          {
            placementId: `dock:${disc.discussionThreadId}`,
            destinationThreadId: disc.discussionThreadId,
            destinationTitle: disc.title ?? 'Side discussion',
            blockId: disc.seedBlockId,
            revisionId: blocksById.get(disc.seedBlockId)?.revisionId ?? '',
            mountedInMargin: true,
          },
        ])
      }
    }
    return map
  }, [
    blockIds,
    blocksById,
    instrumentLinks,
    openDockDiscussions,
    threadId,
    traceQueries,
  ])

  const focusedTracePreviews = useMemo<BlockTraceLink[]>(() => {
    if (!activeTraceBlockId) return []
    const traces = tracesByBlockId.get(activeTraceBlockId)
    if (!traces || traces.length === 0) return []
    return traces.filter(
      (t) =>
        !t.mountedInMargin && !(t.destinationThreadId in openDockDiscussions),
    )
  }, [activeTraceBlockId, openDockDiscussions, tracesByBlockId])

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
  const scopePlacementId = placementScope?.placementId ?? null
  const addressableRecipientIds = useMemo<ReadonlySet<string> | null>(() => {
    if (!rosterQuery.data) return null
    const ids = new Set<string>()
    for (const rec of participantRecords) {
      if (rec.state !== 'active') continue
      if (
        rec.audience.kind === 'margin_only' &&
        rec.audience.placementId !== scopePlacementId
      ) {
        continue
      }
      ids.add(rec.participantId)
    }
    return ids
  }, [participantRecords, rosterQuery.data, scopePlacementId])
  const selectedRecipientIds = useMemo(() => {
    const raw =
      recipientState.threadId === threadId ? recipientState.participantIds : []
    return addressableRecipientIds
      ? raw.filter((id) => addressableRecipientIds.has(id))
      : raw
  }, [addressableRecipientIds, recipientState, threadId])
  const toggleRecipient = useCallback(
    (participantId: string) => {
      setRecipientState((current) => {
        const raw = current.threadId === threadId ? current.participantIds : []
        const ids = addressableRecipientIds
          ? raw.filter((id) => addressableRecipientIds.has(id))
          : raw
        return {
          threadId,
          participantIds: ids.includes(participantId)
            ? ids.filter((id) => id !== participantId)
            : ids.length >= MAX_REQUEST_RESPONDENTS
              ? ids
              : [...ids, participantId],
        }
      })
      setDirectNotice(null)
    },
    [addressableRecipientIds, threadId],
  )
  const participants = useMemo(
    () => participantRecords.map(toActiveParticipant),
    [participantRecords],
  )

  const participantNames = useMemo(
    () => new Map(participantRecords.map((p) => [p.participantId, p.displayName])),
    [participantRecords],
  )

  const laneRecords = lanesQuery.data ?? EMPTY_LANES
  // A running lane's run may be waiting on you to approve a tool call. Only
  // running lanes are asked, at the lanes' own cadence while they run.
  const runningLaneRunIds = useMemo(
    () => laneRecords.filter((l) => l.state === 'running').map((l) => l.runId),
    [laneRecords],
  )
  const laneApprovalQueries = useQueries({
    queries: runningLaneRunIds.map((runId) => ({
      queryKey: xanaduKeys.laneApprovals(runId),
      queryFn: () => listLaneApprovals(runId),
      retry: false,
      refetchInterval: LANE_APPROVAL_POLL_MS,
    })),
  })
  const laneApprovals: Record<string, TheoremApproval[]> = {}
  runningLaneRunIds.forEach((runId, index) => {
    laneApprovals[runId] = laneApprovalQueries[index]?.data ?? []
  })
  const [pendingApprovalIds, setPendingApprovalIds] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const pendingApprovalsRef = useRef(new Set<string>())
  const [laneApprovalErrorState, setLaneApprovalErrorState] = useState<{
    threadId?: string
    message: string | null
  }>({ threadId, message: null })
  const laneApprovalError =
    laneApprovalErrorState.threadId === threadId
      ? laneApprovalErrorState.message
      : null
  const laneApprovalMutation = useMutation({
    mutationFn: ({
      runId,
      approval,
      allow,
    }: {
      runId: string
      approval: TheoremApproval
      allow: boolean
    }) => {
      const choice = approvalChoice(approval.options, allow)
      if (!choice) throw new Error('This approval offers no answer to send.')
      return sendApprovalDecision(runId, approval, choice)
    },
    onSettled: (_data, _error, { runId, approval }) => {
      pendingApprovalsRef.current.delete(approval.approvalId)
      setPendingApprovalIds(new Set(pendingApprovalsRef.current))
      void queryClient.invalidateQueries({
        queryKey: xanaduKeys.laneApprovals(runId),
      })
    },
    onError: (err) =>
      setLaneApprovalErrorState({
        threadId,
        message:
          err instanceof Error ? err.message : 'The approval was not sent.',
      }),
  })
  const decideLaneApproval = useCallback(
    (
      lane: ExecutionLaneRecord,
      approval: TheoremApproval,
      allow: boolean,
    ) => {
      if (pendingApprovalsRef.current.has(approval.approvalId)) return
      pendingApprovalsRef.current.add(approval.approvalId)
      setPendingApprovalIds(new Set(pendingApprovalsRef.current))
      setLaneApprovalErrorState({ threadId, message: null })
      laneApprovalMutation.mutate({
        runId: lane.runId,
        approval,
        allow,
      })
    },
    [laneApprovalMutation, threadId],
  )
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

  const handleOpenSideThreadInSplit = useCallback(
    (targetSideThreadId: string) => {
      const docked = useXanaduDock.getState().openDiscussionBeside({
        discussionThreadId: targetSideThreadId,
        parentThreadId: threadId,
        projectId,
        title: titleLookup?.(targetSideThreadId) ?? 'Side discussion',
        seedBlockId: placements[0]?.blockId,
      })
      if (docked) {
        setOpenSideThreadId(null)
      }
    },
    [placements, projectId, setOpenSideThreadId, threadId, titleLookup],
  )

  const handleReintroducePlacement = useCallback(
    (placement: MarginPlacement) => {
      askAbout(placementContextReference(placement))
      onReintroduceIdea?.(
        placement.markdown,
        placement.blockId,
        placement.revisionId,
      )
    },
    [onReintroduceIdea],
  )

  const handleExplorePlacement = useCallback(
    (placement: MarginPlacement) => {
      askAbout(placementContextReference(placement))
      if (threadId) {
        useXanaduInstrumentLinks.getState().setPendingProvenance(threadId, {
          threadId,
          blockId: placement.blockId,
          revisionId: placement.revisionId,
          messageId: placement.sourceMessageId,
          placementId: placement.placementId,
          placementRevision: placement.revision,
          derivedFrom: placement.resourceLocation ?? {
            resource: {
              kind: 'message',
              threadId: placement.sourceThreadId,
              messageId: placement.sourceMessageId,
            },
            revision: placement.revisionId,
            anchor: { kind: 'block', id: placement.blockId },
          },
        })
      }
      onExploreIdea?.(placement)
    },
    [onExploreIdea, threadId],
  )

  const handleOpenLinkedInstrument = useCallback(
    (objectId: string) => {
      if (onOpenInstrument) {
        onOpenInstrument(objectId)
        return
      }
      useArtifactView.getState().open(objectId)
    },
    [onOpenInstrument],
  )

  const handleCiteObservation = useCallback(
    (obs: XanaduObservationItem) => {
      if (!threadId) return
      askAbout(observationContextReference(obs, threadId))
      const attribution = appReportLabel(obs)
      onReintroduceIdea?.(
        attribution ? `${attribution}: ${obs.summary}` : obs.summary,
        obs.observationId,
        '',
      )
    },
    [onReintroduceIdea, threadId],
  )

  const originKey = useMemo(
    () => [...xanaduKeys.all, 'source-focus', currentPrincipal, projectId],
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
    observations.length > 0 ||
    hypotheses.length > 0 ||
    experiments.length > 0 ||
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
  const instrumentLinkCount = Object.keys(instrumentLinks).length
  const dockDiscussionCount = Object.keys(openDockDiscussions).length
  const collapseInlineRailForDock = hasOpenArtifact || dockDiscussionCount > 0
  const manualDockedDrawerOpen =
    dockedDrawerState.threadId === threadId && dockedDrawerState.open
  const dockedMarginDrawerOpen =
    manualDockedDrawerOpen ||
    openSideThreadId !== null ||
    selectedSeeds.size > 0
  const showInlineSideRail = showSideRail && !collapseInlineRailForDock
  const showDockedMarginDrawer =
    showSideRail && collapseInlineRailForDock && dockedMarginDrawerOpen
  const marginSummaryCount =
    placements.length +
    hypotheses.length +
    experiments.length +
    observations.length +
    sideRailTerminals.length

  // Measure live DOM rects of the hovered/focused source block and its
  // destination block, docked instrument, docked side discussion, or preview
  // on the right, and draw a curved SVG line connecting them across either the
  // workspace or sibling Dockview panes.
  useEffect(() => {
    if (!activeTraceBlockId) {
      return
    }
    const ws = workspaceRef.current
    if (!ws) {
      return
    }

    const escaped = CSS.escape(activeTraceBlockId)
    let rafId = 0
    let observedTarget: HTMLElement | null = null
    let targetRo: ResizeObserver | null = null

    const measure = () => {
      const originEl = ws.querySelector<HTMLElement>(
        `[data-block-id="${escaped}"][data-block-state="settled"]`,
      )
      const dockedTargetEl = document.querySelector<HTMLElement>(
        `[data-xanadu-instrument-for="${escaped}"], [data-xanadu-discussion-seed-block="${escaped}"]`,
      )
      const targetEl =
        (dockedTargetEl && dockedTargetEl.getBoundingClientRect().width > 0
          ? dockedTargetEl
          : null) ??
        ws.querySelector<HTMLElement>(
          `[data-slot="xanadu-margin-item"][data-block-id="${escaped}"]`,
        ) ??
        dockedTargetEl ??
        ws.querySelector<HTMLElement>(
          '[data-slot="xanadu-destination-preview"]',
        )

      if (!originEl || !targetEl) {
        setTraceCurve((prev) => (prev === null ? prev : null))
        return
      }
      if (targetEl !== observedTarget && typeof ResizeObserver !== 'undefined') {
        targetRo?.disconnect()
        observedTarget = targetEl
        targetRo = new ResizeObserver(scheduleMeasure)
        targetRo.observe(targetEl)
      }
      const crossPane = !ws.contains(targetEl)
      const wsRect = ws.getBoundingClientRect()
      const oRect = originEl.getBoundingClientRect()
      const tRect = targetEl.getBoundingClientRect()
      if (oRect.width === 0 || tRect.width === 0) {
        setTraceCurve((prev) => (prev === null ? prev : null))
        return
      }
      const offsetX = crossPane ? 0 : wsRect.left
      const offsetY = crossPane ? 0 : wsRect.top
      const originBox = {
        x: oRect.left - offsetX,
        y: oRect.top - offsetY,
        width: oRect.width,
        height: oRect.height,
      }
      const targetBox = {
        x: tRect.left - offsetX,
        y: tRect.top - offsetY,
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
        if (crossPane && lastRect.right - offsetX + 40 < targetBox.x) {
          fromX = lastRect.right - offsetX + 8
          fromY = (lastRect.top + lastRect.bottom) / 2 - offsetY
        } else {
          const maxRight = Math.min(
            oRect.right,
            Math.max(...originTextRects.map((r) => r.right)),
          )
          fromX = maxRight - offsetX + 12
          fromY = (firstRect.top + lastRect.bottom) / 2 - offsetY
        }
      }
      if (crossPane) {
        fromX = Math.min(fromX, targetBox.x - 28)
      }
      let toY = crossPane
        ? targetBox.y + Math.min(112, Math.max(44, targetBox.height * 0.24))
        : targetBox.y + Math.min(28, targetBox.height / 2)
      if (!crossPane) {
        const targetProse =
          targetEl.querySelector<HTMLElement>('.aui-md') ?? targetEl
        const targetTextRects = collectTextRects(targetProse)
        if (targetTextRects.length > 0) {
          const firstRect = targetTextRects[0]!
          toY = (firstRect.top + firstRect.bottom) / 2 - offsetY
        }
      }
      const from: [number, number] = [fromX, fromY]
      const to: [number, number] = [
        crossPane ? targetBox.x + 8 : targetBox.x - 10,
        toY,
      ]
      const d = curvilinearTracePath(from, to)
      setTraceCurve((prev) =>
        prev &&
        prev.blockId === activeTraceBlockId &&
        prev.crossPane === crossPane &&
        prev.d === d &&
        prev.fromX === from[0] &&
        prev.fromY === from[1] &&
        prev.toX === to[0] &&
        prev.toY === to[1]
          ? prev
          : {
              blockId: activeTraceBlockId,
              crossPane,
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
    window.addEventListener('scroll', scheduleMeasure, true)
    window.addEventListener('resize', scheduleMeasure)
    const sideRailEl = ws.querySelector<HTMLElement>(
      '[data-slot="xanadu-side-rail"]',
    )
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure)
      ro.observe(ws)
      if (sideRailEl) ro.observe(sideRailEl)
      ro.observe(document.body)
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
      window.removeEventListener('scroll', scheduleMeasure, true)
      window.removeEventListener('resize', scheduleMeasure)
      ro?.disconnect()
      targetRo?.disconnect()
      mo?.disconnect()
    }
  }, [
    activeTraceBlockId,
    collapseInlineRailForDock,
    dockDiscussionCount,
    dockedMarginDrawerOpen,
    focusedTracePlacementId,
    instrumentLinkCount,
    openSideThreadId,
    placementCount,
    selectedSeeds.size,
    showSideRail,
  ])

  const visibleTraceCurve =
    activeTraceBlockId && traceCurve?.blockId === activeTraceBlockId
      ? traceCurve
      : null

  return (
    <XanaduSurfaceProvider
      participantNames={participantNames}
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
        {layoutProposal && (
          <div
            role="status"
            data-slot="xanadu-layout-proposal"
            data-artifact-id={layoutProposal.artifactId}
            className="mx-4 mt-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-raised/85 px-3 py-1.5 text-xs text-ink-muted"
          >
            <span className="min-w-0 flex-1 truncate text-ink">
              Instrument ready: {layoutProposal.title}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-action="accept-layout-proposal"
                onClick={() => onAcceptLayoutProposal?.(layoutProposal)}
                className="inline-flex min-h-6 items-center rounded px-2 py-0.5 font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Open instrument beside
              </button>
              {onDismissLayoutProposal && (
                <button
                  type="button"
                  aria-label="Dismiss layout proposal"
                  onClick={onDismissLayoutProposal}
                  className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink"
                >
                  ×
                </button>
              )}
            </span>
          </div>
        )}
        {(showParticipants || Boolean(threadId)) && (
          <div className="shrink-0 px-4 pt-2 pb-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <XanaduParticipantBar
                participants={participants}
                runningLanes={runningLanes}
                selectedParticipantIds={selectedRecipientIds}
                scopePlacementId={placementScope?.placementId ?? null}
                onToggleParticipant={toggleRecipient}
                maxSelected={MAX_REQUEST_RESPONDENTS}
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
                onUnmuteParticipant={(membershipId) => {
                  const rec = participantRecords.find(
                    (p) => p.membershipId === membershipId,
                  )
                  if (rec) {
                    participantStateMutation.mutate({
                      record: rec,
                      state: 'active',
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
                renderInspect={(participant) => {
                  const rec = participantRecords.find(
                    (p) => p.membershipId === participant.membershipId,
                  )
                  return rec ? (
                    <XanaduParticipantInspect
                      record={rec}
                      lanes={laneRecords}
                      onCancelLane={(laneId) => cancelLaneMutation.mutate(laneId)}
                      onMute={() =>
                        participantStateMutation.mutate({
                          record: rec,
                          state: 'muted',
                        })
                      }
                      onUnmute={() =>
                        participantStateMutation.mutate({
                          record: rec,
                          state: 'active',
                        })
                      }
                      onLeave={() =>
                        participantStateMutation.mutate({
                          record: rec,
                          state: 'left',
                        })
                      }
                    />
                  ) : null
                }}
              />
              {threadId && (
                <XanaduInviteButton
                  onClick={() => setInvite({ threadId })}
                />
              )}
            </div>
            <XanaduLaneList
              lanes={laneRecords}
              participants={participantRecords}
              onCancelLane={(laneId) => cancelLaneMutation.mutate(laneId)}
              approvals={laneApprovals}
              pendingApprovalIds={pendingApprovalIds}
              approvalError={laneApprovalError}
              onDecideApproval={decideLaneApproval}
            />
            {placementScope && (
              <div
                data-slot="xanadu-placement-scope"
                data-placement-id={placementScope.placementId}
                data-appearance-recipe="metadata"
                className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-muted"
              >
                <span>
                  Asking on this note
                  {placementScope.label ? `: ${placementScope.label}` : ''}
                </span>
                <button
                  type="button"
                  data-slot="xanadu-placement-scope-clear"
                  onClick={() => scopeToPlacement(null)}
                  className="inline-flex min-h-6 min-w-6 items-center rounded px-1.5 py-0.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                >
                  Back to conversation
                </button>
              </div>
            )}
            {(() => {
              const targets = selectedRecipientIds
                .map((id) =>
                  participantRecords.find(
                    (p) => p.participantId === id && p.state === 'active',
                  ),
                )
                .filter((p): p is ActivityParticipantRecord => Boolean(p))
              if (targets.length === 0) return null
              const names = targets.map((t) => `@${t.displayName}`)
              const list =
                names.length === 1
                  ? names[0]!
                  : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
              const nameOf = (participantId: string) =>
                participantRecords.find((p) => p.participantId === participantId)
                  ?.displayName ?? participantId
              const busy = requestMutation.isPending
              const send = (asks: boolean) => {
                const text = directDraft.trim()
                if (!text || busy || requestInFlightRef.current) return
                const ids = targets.map((t) => t.participantId)
                const respondents = asks ? ids : []
                const audienceIds = privateRequest ? ids : null
                const placementId = placementScope?.placementId
                const signature = JSON.stringify([
                  text,
                  respondents,
                  audienceIds,
                  placementId ?? null,
                ])
                if (submissionRef.current?.signature !== signature) {
                  submissionRef.current = {
                    signature,
                    key: crypto.randomUUID(),
                  }
                }
                const key = submissionRef.current.key
                const suffix = privateRequest ? ' (private)' : ''
                requestInFlightRef.current = true
                setDirectNotice(null)
                requestMutation.mutate(
                  { text, respondents, audienceIds, placementId, key },
                  {
                    onSuccess: (result) => {
                      const failed = result.requests.filter(
                        (r) => r.status >= 400,
                      )
                      if (failed.length === 0) {
                        submissionRef.current = null
                        setDirectDraft('')
                        setDirectNotice(
                          asks
                            ? `Asked ${list}${suffix}.`
                            : `Note posted for ${list}${suffix}.`,
                        )
                      } else {
                        // The note is on the record; a retry of these words must not post it twice.
                        const accepted = result.requests.filter(
                          (r) => r.status < 400,
                        )
                        const failures = failed
                          .map(
                            (r) =>
                              `@${nameOf(r.participantId)}: ${describeRequestRefusal(r.body)}`,
                          )
                          .join(' ')
                        setDirectNotice(
                          `${
                            accepted.length > 0
                              ? `Asked ${accepted
                                  .map((r) => `@${nameOf(r.participantId)}`)
                                  .join(', ')}${suffix}. `
                              : ''
                          }Not asked: ${failures}`,
                        )
                      }
                      invalidateThreadXanadu()
                      onActivityTranscriptChange?.()
                    },
                    onError: (err) => {
                      setDirectNotice(describeRequestRefusal(err))
                    },
                    onSettled: () => {
                      requestInFlightRef.current = false
                    },
                  },
                )
              }
              return (
                <form
                  data-slot="xanadu-direct-request"
                  data-participant-id={targets[0]!.participantId}
                  onSubmit={(event) => {
                    event.preventDefault()
                    send(true)
                  }}
                  className="mt-2 flex flex-wrap items-center gap-2 text-xs"
                >
                  <span
                    data-slot="xanadu-recipients"
                    data-appearance-recipe="metadata"
                    className="text-ink-muted"
                  >
                    {list}
                  </span>
                  <label htmlFor={directInputId} className="sr-only">
                    Request to {list}
                  </label>
                  <input
                    id={directInputId}
                    name="directRequest"
                    type="text"
                    placeholder={`Ask ${list}…`}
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
                  <label className="inline-flex min-h-6 items-center gap-1.5 text-ink-muted [@media(pointer:coarse)]:min-h-11">
                    <input
                      type="checkbox"
                      data-slot="xanadu-private-request"
                      checked={privateRequest}
                      disabled={busy}
                      onChange={(e) => setPrivateRequest(e.target.checked)}
                    />
                    <span>
                      Private
                      <span className="sr-only">
                        {' '}
                        only the selected participants and you can see it
                      </span>
                    </span>
                  </label>
                  <button
                    type="submit"
                    data-slot="xanadu-send-direct-request"
                    data-appearance-recipe="ui.label"
                    disabled={!directDraft.trim() || busy}
                    className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-1 font-medium text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:font-normal disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                  >
                    Ask
                  </button>
                  <button
                    type="button"
                    data-slot="xanadu-post-contribution"
                    data-appearance-recipe="ui.label"
                    disabled={!directDraft.trim() || busy}
                    onClick={() => send(false)}
                    className="inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 py-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:text-ink-faint disabled:opacity-100 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                  >
                    Post note
                  </button>
                  <button
                    type="button"
                    aria-label="Clear recipients"
                    onClick={clearRecipients}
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
        {showSideRail && collapseInlineRailForDock && (
          <div className="mx-4 mt-2 flex shrink-0 items-center justify-end">
            <button
              type="button"
              data-slot="xanadu-margin-drawer-toggle"
              aria-expanded={dockedMarginDrawerOpen}
              onClick={() => {
                if (dockedMarginDrawerOpen) {
                  setDockedDrawerState({ threadId, open: false })
                  if (openSideThreadId) setOpenSideThreadId(null)
                } else {
                  setDockedDrawerState({ threadId, open: true })
                }
              }}
              className="inline-flex min-h-6 items-center gap-1.5 rounded-md bg-surface-raised/70 px-2.5 py-1 text-xs text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <span>
                {dockedMarginDrawerOpen
                  ? 'Hide margin'
                  : marginSummaryCount > 0
                    ? `Margin (${marginSummaryCount})`
                    : 'Margin'}
              </span>
            </button>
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
          {(showInlineSideRail || showDockedMarginDrawer) && (
            <div
              ref={sideRailRef}
              data-slot="xanadu-side-rail"
              data-rail-presentation={
                showDockedMarginDrawer ? 'drawer' : 'inline'
              }
              className={
                showDockedMarginDrawer
                  ? 'absolute inset-y-0 end-0 z-20 flex w-80 max-w-[90%] shrink-0 flex-col gap-5 overflow-y-auto rounded-s-2xl bg-sheet/95 px-5 pt-4 pb-10 shadow-xl ring-1 ring-separator/60 backdrop-blur-md'
                  : 'flex max-h-[38dvh] w-full shrink-0 flex-col gap-5 overflow-y-auto border-t border-separator px-4 py-3 md:max-h-none md:w-80 md:border-0 md:px-5 md:pt-14 md:pb-10'
              }
            >
              <XanaduMarginPanel
                placements={placements}
                observations={observations}
                hypotheses={hypotheses}
                experiments={experiments}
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
                onReintroducePlacement={handleReintroducePlacement}
                onExplorePlacement={handleExplorePlacement}
                onOpenLinkedInstrument={handleOpenLinkedInstrument}
                onCiteObservation={handleCiteObservation}
                onContinuePlacement={
                  projectId
                    ? (placement) => continuePlacementMutation.mutate(placement)
                    : undefined
                }
                onOpenPlacementInSplit={
                  projectId
                    ? (placement) =>
                        openSplitPlacementMutation.mutate(placement)
                    : undefined
                }
                onInviteToPlacement={
                  threadId
                    ? (placement) =>
                        setInvite({
                          threadId,
                          marginPlacement: {
                            placementId: placement.placementId,
                            label: placement.markdown.slice(0, 80),
                          },
                        })
                    : undefined
                }
                onAddressPlacement={
                  threadId
                    ? (placement) =>
                        scopeToPlacement({
                          placementId: placement.placementId,
                          label: placement.markdown.slice(0, 80),
                        })
                    : undefined
                }
                onOpenSideThreadInSplit={handleOpenSideThreadInSplit}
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
          {!showInlineSideRail && !showDockedMarginDrawer && isDraggingAny && (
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
        {visibleTraceCurve &&
          (() => {
            const traceSvg = (
              <svg
                data-slot="xanadu-trace-leader"
                data-for-block={visibleTraceCurve.blockId}
                data-cross-pane={
                  visibleTraceCurve.crossPane ? 'true' : undefined
                }
                aria-hidden="true"
                className={
                  visibleTraceCurve.crossPane
                    ? 'pointer-events-none fixed inset-0 z-[35] hidden h-screen w-screen overflow-visible text-ochre md:block'
                    : 'pointer-events-none absolute inset-0 z-20 hidden h-full w-full overflow-visible text-ochre md:block'
                }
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
            )
            return visibleTraceCurve.crossPane &&
              typeof document !== 'undefined'
              ? createPortal(traceSvg, document.body)
              : traceSvg
          })()}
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
        {invite && (
          <XanaduInviteDialog
            open
            onOpenChange={(open) => {
              if (!open) setInvite(null)
            }}
            threadId={invite.threadId}
            projectId={projectId}
            marginPlacement={invite.marginPlacement}
            onInvited={() => {
              setLiveAnnouncement('Participant invited.')
              invalidateThreadXanadu()
            }}
          />
        )}
      </div>
    </XanaduSurfaceProvider>
  )
}

export function useTranscriptRefresh(
  threadId: string | undefined,
  isThreadRunning: boolean,
  unavailableNow: () => boolean,
  reload: () => void,
  runtimeId: string | undefined,
) {
  const pending = useRef(new Set<string>())
  const [requests, setRequests] = useState(0)
  useEffect(() => {
    if (
      threadId &&
      pending.current.has(threadId) &&
      runtimeId === threadId &&
      !isThreadRunning &&
      !unavailableNow()
    ) {
      pending.current.delete(threadId)
      reload()
    }
  }, [requests, threadId, runtimeId, reload, isThreadRunning, unavailableNow])

  // A report may finish long after this callback was captured. Keep only its
  // destination and let the current render check the live runtime.
  return useCallback(() => {
    if (!threadId) return
    pending.current.add(threadId)
    setRequests((count) => count + 1)
  }, [threadId])
}

/**
 * Router- and shell-connected wrapper mounted around `<Thread />` in `modes.tsx`.
 */
export const XanaduThreadWorkspace: FC<PropsWithChildren> = (props) => {
  const scope = useReportScope()
  return scope === null ? null : <AccountWorkspace key={scope} {...props} />
}

const AccountWorkspace: FC<PropsWithChildren> = ({ children }) => {
  const { threadId: routeThreadId } = useParams({ strict: false })
  const shellThreadId = useShell((s) => s.chatThreadId)
  const shellProjectId = useShell((s) => s.projectId)
  const navigate = useNavigate()
  const aui = useAui()
  const queryClient = useQueryClient()
  const { data: organization } = useOrganization()
  const views = useOrganizedViews()
  const messages = useAuiState((s) => s.thread.messages)
  const isThreadRunning = useAuiState((s) => s.thread.isRunning)
  const artifacts = useThreadArtifacts()
  const threadId = routeThreadId ?? shellThreadId
  const handleActivityTranscriptChange = useTranscriptRefresh(
    threadId,
    isThreadRunning,
    useCallback(
      () =>
        aui.threadListItem().getState().remoteId !== threadId ||
        aui.thread().getState().isRunning,
      [aui, threadId],
    ),
    useCallback(() => {
      void aui.threads().reloadMainThread()
    }, [aui]),
    useAuiState((s) => s.optional.threadListItem?.remoteId),
  )
  const seenAppDocsRef = useRef<{
    threadId?: string
    hadLiveRun: boolean
    docs: Set<string>
  }>({
    threadId: undefined,
    hadLiveRun: false,
    docs: new Set(),
  })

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

  const handleExploreIdea = useCallback(
    (placement: MarginPlacement) => {
      const quote = placement.markdown
        .trim()
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
      const prompt = `Build an interactive model to explore this idea and let me manipulate its key parameters directly:\n\n${quote}\n`
      aui.thread().composer().setText(prompt)
    },
    [aui],
  )

  const focusDockedRuntime = useCallback((targetArtifactId: string) => {
    useArtifactView.getState().open(targetArtifactId)
    const findDockedView = () => {
      const state = useArtifactRuntimes.getState()
      for (const runtime of Object.values(state.runtimes)) {
        if (
          runtime.primary &&
          (runtime.artifactId === targetArtifactId ||
            runtime.documentId === targetArtifactId)
        ) {
          const docked = runtime.attachments.find((a) => a.surface === 'docked')
          if (docked) {
            return {
              viewId: docked.viewId,
              alreadyHeld: runtime.holder === docked.viewId,
            }
          }
        }
      }
      return null
    }
    const account = reportScope()
    const immediate = findDockedView()
    if (immediate) {
      if (!immediate.alreadyHeld) {
        useArtifactRuntimes.getState().moveHere(immediate.viewId)
      }
      return
    }
    let settled = false
    const unsub = useArtifactRuntimes.subscribe(() => {
      if (settled) return
      const found = findDockedView()
      if (!found) return
      settled = true
      clearTimeout(timer)
      unsub()
      if (!found.alreadyHeld) {
        queueMicrotask(() => {
          if (account === reportScope()) useArtifactRuntimes.getState().moveHere(found.viewId)
        })
      }
    })
    const timer = setTimeout(() => {
      settled = true
      unsub()
    }, 2_500)
  }, [])

  const expandedRuntimeId = useArtifactRuntimes((s) => s.expanded)
  const prevExpandedRuntimeRef = useRef<string | undefined>(expandedRuntimeId)
  useEffect(() => {
    const prevExpanded = prevExpandedRuntimeRef.current
    prevExpandedRuntimeRef.current = expandedRuntimeId
    if (prevExpanded && !expandedRuntimeId) {
      const state = useArtifactRuntimes.getState()
      const restored = state.runtimes[prevExpanded]
      if (!restored) return
      const docked = restored.attachments.find((a) => a.surface === 'docked')
      if (docked && restored.holder !== docked.viewId) {
        state.moveHere(docked.viewId)
      }
    }
  }, [expandedRuntimeId])

  const handleOpenInstrument = useCallback(
    (objectId: string) => {
      for (const [artifactId, versions] of artifacts.entries()) {
        if (
          artifactId === objectId ||
          versions.some((entry) => entry.documentId === objectId)
        ) {
          focusDockedRuntime(artifactId)
          return
        }
      }
      focusDockedRuntime(objectId)
    },
    [artifacts, focusDockedRuntime],
  )

  const layoutProposal = useXanaduInstrumentLinks((s) =>
    threadId ? (s.layoutProposalByThread[threadId] ?? null) : null,
  )

  // Auto-bind and auto-dock newly authored `theorem.app` instruments ONLY when
  // an explicit user "Explore interactively" click created pending provenance;
  // otherwise surface a calm non-committal layout proposal chip (Spec §3.3).
  useEffect(() => {
    if (!threadId) return
    const store = useXanaduInstrumentLinks.getState()
    if (seenAppDocsRef.current.threadId !== threadId) {
      const initial = new Set<string>()
      for (const versions of artifacts.values()) {
        for (const entry of versions) {
          if (entry.documentId) initial.add(entry.documentId)
        }
      }
      seenAppDocsRef.current = {
        threadId,
        hadLiveRun: isThreadRunning,
        docs: initial,
      }
      store.clearLayoutProposal(threadId)
      return
    }
    if (isThreadRunning) {
      seenAppDocsRef.current.hadLiveRun = true
    }
    const pending = store.getPendingProvenance(threadId)
    if (!seenAppDocsRef.current.hadLiveRun && !pending) {
      for (const versions of artifacts.values()) {
        for (const entry of versions) {
          if (entry.documentId) seenAppDocsRef.current.docs.add(entry.documentId)
        }
      }
      return
    }
    const openViews = useArtifactView.getState()
    for (const [artifactId, versions] of artifacts.entries()) {
      const newest = versions.at(-1)
      const docId = newest?.documentId
      if (!docId || seenAppDocsRef.current.docs.has(docId)) continue
      seenAppDocsRef.current.docs.add(docId)
      if (!pending) {
        const alreadyOpen =
          openViews.openId === artifactId || Boolean(openViews.views[artifactId])
        if (!alreadyOpen) {
          store.setLayoutProposal(threadId, {
            artifactId,
            documentId: docId,
            title: newest.title || 'Interactive instrument',
          })
        }
        continue
      }
      store.bindInstrument(threadId, docId, {
        artifactId,
        blockId: pending.blockId,
        placementId: pending.placementId,
        derivedFrom: pending.derivedFrom,
      })
      store.clearPendingProvenance(threadId)
      if (pending.placementId && pending.placementRevision !== undefined) {
        const linkedInstrument: ResourceLocationRecord = {
          resource: {
            kind: 'graph-object',
            objectId: docId,
            objectType: 'theorem.app',
          },
          ...(newest.documentPosition !== undefined
            ? { revision: String(newest.documentPosition) }
            : {}),
        }
        void linkPlacementInstrument(
          pending.placementId,
          pending.placementRevision,
          linkedInstrument,
        )
          .then(() =>
            queryClient.invalidateQueries({
              queryKey: xanaduKeys.placements(threadId),
            }),
          )
          .catch(() => {})
      }
      store.clearLayoutProposal(threadId)
      useArtifactView.getState().open(artifactId)
    }
  }, [artifacts, isThreadRunning, queryClient, threadId])
  const threadEntry = threadId ? views.byId.get(threadId) : undefined
  const projectId =
    (threadEntry && primaryProjectId(threadEntry)) ??
    shellProjectId ??
    organization?.projects.find((p) => p.isInbox)?.projectId ??
    organization?.projects[0]?.projectId

  const sessionQuery = useQuery({
    queryKey: [...xanaduKeys.all, 'principal'] as const,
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
      onExploreIdea={handleExploreIdea}
      onOpenInstrument={handleOpenInstrument}
      layoutProposal={layoutProposal}
      onAcceptLayoutProposal={(proposal) => {
        if (threadId) {
          useXanaduInstrumentLinks.getState().clearLayoutProposal(threadId)
        }
        focusDockedRuntime(proposal.artifactId)
      }}
      onDismissLayoutProposal={() => {
        if (threadId) {
          useXanaduInstrumentLinks.getState().clearLayoutProposal(threadId)
        }
      }}
    >
      {children}
    </XanaduThreadWorkspaceView>
  )
}
