// SOURCING: @tanstack/react-query, @tanstack/react-router, @assistant-ui/react, lib/theorem/xanadu (native /api/xanadu/v1/*), lib/theorem/xanadu-expansion (POST /api/xanadu/v1/expansions, C1), and components/chat/xanadu-surface and xanadu-expand
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useNavigate, useParams } from '@tanstack/react-router'
import { useAuiState } from '@assistant-ui/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, FC, PropsWithChildren, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useShell } from '@/components/shell/shell-state'
import {
  bootstrap,
  describeError,
  mutateThread,
  theorem,
} from '@/lib/theorem/client'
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
import {
  cancelExpansionRun,
  discardPendingExpansion,
  expandIntoBranch,
  findPendingExpansion,
  listPendingExpansions,
  mintExpansionOperationId,
  resumeExpansion,
  XanaduExpansionRefused,
} from '@/lib/theorem/xanadu-expansion'
import type {
  ExpansionInput,
  ExpansionOutcome,
  ExpansionSeed,
  PendingExpansion,
} from '@/lib/theorem/xanadu-expansion'
import { connectorPath } from '@/lib/blocks/annotate/paths'
import { extractAllBlocks } from './response-blocks'
import type { ResponseBlock, ResponseBlockKind } from './response-blocks'
import { XanaduExpandTarget, XanaduExpansionStatus } from './xanadu-expand'
import type { ExpansionStatusView } from './xanadu-expand'
import {
  ExpressiveTerminalCard,
  XANADU_DRAG_MIME,
  XanaduMarginPanel,
  XanaduParticipantBar,
  XanaduSurfaceProvider,
} from './xanadu-surface'
import type {
  BlockTraceLink,
  DraggingBlockState,
  ExpandableMessage,
  LineageNavItem,
  MarginPlacement,
  SideThreadMessage,
  SideThreadView,
} from './xanadu-surface'

const DRAG_ACTIVATION_PX = 6

/** What a pointer drag carries: a settled block, or a sent message (expand only). */
type DragSubject =
  | { kind: 'chat_block'; block: ResponseBlock }
  | { kind: 'chat_message'; message: ExpandableMessage }

type DragState = {
  subject: DragSubject
  clientX: number
  clientY: number
  overDropZone: boolean
  overExpandTarget: boolean
}

/** One deliberate expansion, or a resume of one saved for replay. */
type ExpansionAction = {
  /** The seed's identity: the same seed is one action until it settles. */
  key: string
  sourceThreadId: string
} & (
  | { kind: 'expand'; input: ExpansionInput }
  | { kind: 'resume'; operationId: string }
)

const seedKey = (seed: ExpansionSeed) =>
  JSON.stringify(
    seed.kind === 'chat_block'
      ? [
          seed.kind,
          seed.threadId,
          seed.messageId,
          seed.blockId,
          seed.revisionId,
        ]
      : [seed.kind, seed.threadId, seed.messageId],
  )

const EMPTY_PENDING_EXPANSIONS: readonly PendingExpansion[] = []
const EMPTY_KEYS: ReadonlySet<string> = new Set()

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
  /**
   * An embedding page's own regions, such as an immersive publication's
   * "Expand here" slot: the side rail and the Expand here target render there
   * through a portal instead of beside the conversation. The state and the
   * operations are this workspace's either way; only the place changes.
   */
  outside?: XanaduOutsideRegions
  /** Related discussions verified by the host when it reopens a study. */
  savedDiscussions?: readonly {
    threadId: string
    title: string
    readOnly: boolean
  }[]
  /** Each expansion that dispatched or stayed pending, as Theorem answered it: for a host's scene events. */
  onExpansion?: (outcome: ExpansionOutcome) => void
}>

/** Where an embedding page wants the side rail and the Expand here target. */
export type XanaduOutsideRegions = {
  rail?: HTMLElement | null
  expandTarget?: HTMLElement | null
}

/** `node` in `element` when the page lends one, else where it stands. */
const placedIn = (node: ReactNode, element: HTMLElement | null | undefined) =>
  element ? createPortal(node, element) : node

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
  outside,
  savedDiscussions,
  onExpansion,
  children,
}) => {
  const queryClient = useQueryClient()
  const onExpansionRef = useRef(onExpansion)
  useEffect(() => {
    onExpansionRef.current = onExpansion
  }, [onExpansion])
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
  const [dragState, setDragState] = useState<DragState | null>(null)
  const draggingBlock = useMemo<DraggingBlockState | null>(
    () =>
      dragState?.subject.kind === 'chat_block'
        ? {
            block: dragState.subject.block,
            clientX: dragState.clientX,
            clientY: dragState.clientY,
            overDropZone: dragState.overDropZone,
          }
        : null,
    [dragState],
  )
  const [expansionState, setExpansionState] = useState<{
    threadId?: string
    status: ExpansionStatusView | null
  }>({ threadId, status: null })
  // The seeds whose expansion is on its way: a second activation is the same action.
  const inflightExpansionsRef = useRef(new Set<string>())
  const [inflightExpansionKeys, setInflightExpansionKeys] =
    useState<ReadonlySet<string>>(EMPTY_KEYS)
  const [overlayDragOver, setOverlayDragOver] = useState(false)
  const [traceCurve, setTraceCurve] = useState<{
    blockId: string
    d: string
    toX: number
    toY: number
  } | null>(null)
  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const sideRailRef = useRef<HTMLDivElement | null>(null)
  const dropOverlayRef = useRef<HTMLDivElement | null>(null)
  const expandTargetRef = useRef<HTMLDivElement | null>(null)
  const pendingDragRef = useRef<{
    subject: DragSubject
    startX: number
    startY: number
    active: boolean
  } | null>(null)

  // Expansion needs a project for the new branch and a thread the seed is in.
  const canExpand = Boolean(threadId && projectId)
  const expansionStatus =
    expansionState.threadId === threadId ? expansionState.status : null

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

  // A user message can seed an expansion only once Theorem has stored it: an
  // optimistic message carries a local id until the conversation reloads.
  const persistedMessagesQuery = useQuery({
    queryKey: ['xanadu', 'persisted-messages', threadId ?? ''] as const,
    queryFn: async () => {
      const snapshot = await theorem().chat.threads.get({
        threadId: threadId!,
      })
      return snapshot.messages
        .filter((message) => message.role === 'user')
        .map((message) => message.messageId)
    },
    enabled: canExpand,
    retry: false,
    staleTime: 30_000,
  })
  const persistedMessageIds = useMemo<ReadonlySet<string>>(
    () => new Set(persistedMessagesQuery.data ?? []),
    [persistedMessagesQuery.data],
  )
  // A reply that settles means its turn is stored: read the stored messages
  // again, so the message just sent can seed an expansion without waiting out
  // the cache or a reload.
  const settledCount = settledBlocks.length
  useEffect(() => {
    if (!threadId || settledCount === 0) return
    void queryClient.invalidateQueries({
      queryKey: ['xanadu', 'persisted-messages', threadId],
    })
  }, [queryClient, settledCount, threadId])

  // Expansions this identity saved for replay (a 202, or no answer at all).
  const pendingExpansionsQuery = useQuery({
    queryKey: ['xanadu', 'pending-expansions', threadId ?? ''] as const,
    queryFn: () => listPendingExpansions(threadId),
    enabled: Boolean(threadId),
    retry: false,
  })
  const pendingExpansions = useMemo(
    () =>
      (pendingExpansionsQuery.data ?? EMPTY_PENDING_EXPANSIONS).filter(
        (pending) => !inflightExpansionKeys.has(seedKey(pending.seed)),
      ),
    [inflightExpansionKeys, pendingExpansionsQuery.data],
  )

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
    onSuccess: (_data, vars) => {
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

  const releaseExpansion = useCallback((key: string) => {
    inflightExpansionsRef.current.delete(key)
    setInflightExpansionKeys(new Set(inflightExpansionsRef.current))
  }, [])

  // States are keyed by the thread the action came from, so an answer that
  // lands after navigating away opens its branch only beside that thread.
  const { mutate: runExpansion } = useMutation({
    mutationFn: async (action: ExpansionAction): Promise<ExpansionOutcome> => {
      if (action.kind === 'resume') return resumeExpansion(action.operationId)
      // The same request still saved for replay is the same action: continue
      // it. Only a new deliberate action mints a new operation.
      const pending = await findPendingExpansion(action.input)
      return expandIntoBranch({
        operationId: pending?.operationId ?? mintExpansionOperationId(),
        ...action.input,
      })
    },
    onMutate: (action) =>
      setExpansionState({
        threadId: action.sourceThreadId,
        status: { phase: 'requesting' },
      }),
    onSuccess: (outcome, action) => {
      onExpansionRef.current?.(outcome)
      if (outcome.status === 'pending') {
        // Listed with Resume, which replays the same operation.
        setExpansionState({ threadId: action.sourceThreadId, status: null })
        return
      }
      setExpansionState({
        threadId: action.sourceThreadId,
        status: { phase: 'running', runId: outcome.record.runId },
      })
      setSideThreadState({
        parentThreadId: action.sourceThreadId,
        sideThreadId: outcome.record.threadId,
      })
      void queryClient.invalidateQueries({ queryKey: xanaduKeys.all })
    },
    onError: (error, action) =>
      setExpansionState({
        threadId: action.sourceThreadId,
        status:
          error instanceof XanaduExpansionRefused
            ? { phase: 'refused', message: error.reason }
            : { phase: 'error', message: describeError(error) },
      }),
    onSettled: (_outcome, _error, action) => {
      releaseExpansion(action.key)
      void queryClient.invalidateQueries({
        queryKey: ['xanadu', 'pending-expansions', action.sourceThreadId],
      })
    },
  })

  /** One deliberate action, one request: a repeat while it is on its way is ignored. */
  const requestExpansion = useCallback(
    (action: ExpansionAction) => {
      if (inflightExpansionsRef.current.has(action.key)) return
      inflightExpansionsRef.current.add(action.key)
      setInflightExpansionKeys(new Set(inflightExpansionsRef.current))
      runExpansion(action)
    },
    [runExpansion],
  )

  const expandSeed = useCallback(
    (seed: ExpansionSeed) => {
      if (!threadId || !projectId) return
      requestExpansion({
        kind: 'expand',
        key: seedKey(seed),
        sourceThreadId: threadId,
        input: { projectId, seed, placement: { surface: 'discussion' } },
      })
    },
    [projectId, requestExpansion, threadId],
  )

  const handleExpandBlock = useCallback(
    (block: Pick<ResponseBlock, 'blockId' | 'revisionId' | 'messageId'>) => {
      if (!threadId) return
      expandSeed({
        kind: 'chat_block',
        threadId,
        messageId: block.messageId,
        blockId: block.blockId,
        revisionId: block.revisionId,
      })
    },
    [expandSeed, threadId],
  )

  const handleExpandMessage = useCallback(
    (message: ExpandableMessage) => {
      // Whole stored messages only; an optimistic one has nothing to resolve.
      if (!threadId || !persistedMessageIds.has(message.messageId)) return
      expandSeed({
        kind: 'chat_message',
        threadId,
        messageId: message.messageId,
      })
    },
    [expandSeed, persistedMessageIds, threadId],
  )

  const handleResumeExpansion = useCallback(
    (operationId: string) => {
      const pending = pendingExpansions.find(
        (item) => item.operationId === operationId,
      )
      if (!pending) return
      requestExpansion({
        kind: 'resume',
        key: seedKey(pending.seed),
        sourceThreadId: pending.seed.threadId,
        operationId,
      })
    },
    [pendingExpansions, requestExpansion],
  )

  const handleDiscardExpansion = useCallback(
    (operationId: string) => {
      discardPendingExpansion(operationId)
      void queryClient.invalidateQueries({
        queryKey: ['xanadu', 'pending-expansions', threadId ?? ''],
      })
    },
    [queryClient, threadId],
  )

  const cancelExpansionMutation = useMutation({
    mutationFn: (runId: string) => cancelExpansionRun(runId),
    onSuccess: () => {
      setExpansionState({ threadId, status: { phase: 'cancelled' } })
      if (openSideThreadId) {
        void queryClient.invalidateQueries({
          queryKey: ['xanadu', 'side-thread', openSideThreadId],
        })
      }
    },
    onError: (error) =>
      setExpansionState({
        threadId,
        status: { phase: 'error', message: describeError(error) },
      }),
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

  const isPointInExpandTarget = useCallback(
    (clientX: number, clientY: number) => {
      const rect = expandTargetRef.current?.getBoundingClientRect()
      return Boolean(
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom,
      )
    },
    [],
  )

  const pullBlockRef = useRef(pullBlockToSideMutation.mutate)
  useEffect(() => {
    pullBlockRef.current = pullBlockToSideMutation.mutate
  }, [pullBlockToSideMutation.mutate])

  const expandSubjectRef = useRef((_subject: DragSubject) => {})
  useEffect(() => {
    expandSubjectRef.current = (subject) =>
      subject.kind === 'chat_block'
        ? handleExpandBlock(subject.block)
        : handleExpandMessage(subject.message)
  }, [handleExpandBlock, handleExpandMessage])

  const beginPointerDrag = useCallback(
    (subject: DragSubject, startX: number, startY: number) => {
      if (!threadId) return
      pendingDragRef.current = { subject, startX, startY, active: false }

      // "Expand here" outranks the move zones; only a block has a place to move to.
      const locate = (clientX: number, clientY: number) => {
        const overExpandTarget = isPointInExpandTarget(clientX, clientY)
        return {
          overExpandTarget,
          overDropZone:
            !overExpandTarget &&
            subject.kind === 'chat_block' &&
            isPointInDropZone(clientX, clientY),
        }
      }

      const prevUserSelect = document.body.style.userSelect
      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerUp)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown)
        document.body.style.userSelect = prevUserSelect
        pendingDragRef.current = null
        setDragState(null)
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
          if (subject.kind === 'chat_block') setIsDraggingBlock(true)
        }
        setDragState({
          subject,
          clientX: event.clientX,
          clientY: event.clientY,
          ...locate(event.clientX, event.clientY),
        })
      }

      // Only the release decides: over "Expand here" it expands, over a move
      // zone it places, anywhere else nothing happens.
      const onPointerUp = (event: PointerEvent) => {
        const where = pendingDragRef.current?.active
          ? locate(event.clientX, event.clientY)
          : null
        cleanup()
        if (where?.overExpandTarget) {
          expandSubjectRef.current(subject)
        } else if (where?.overDropZone && subject.kind === 'chat_block') {
          pullBlockRef.current({
            blockId: subject.block.blockId,
            revisionId: subject.block.revisionId,
            messageId: subject.block.messageId,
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
    [isPointInDropZone, isPointInExpandTarget, threadId],
  )

  const handleStartPointerDrag = useCallback(
    (block: ResponseBlock, startX: number, startY: number) =>
      beginPointerDrag({ kind: 'chat_block', block }, startX, startY),
    [beginPointerDrag],
  )

  const handleStartMessagePointerDrag = useCallback(
    (message: ExpandableMessage, startX: number, startY: number) =>
      beginPointerDrag({ kind: 'chat_message', message }, startX, startY),
    [beginPointerDrag],
  )

  // A native drag of a settled block, dropped on "Expand here".
  const handleExpandTargetDrop = useCallback(
    (payload: { blockId: string; revisionId: string; messageId: string }) => {
      setIsDraggingBlock(false)
      handleExpandBlock(payload)
    },
    [handleExpandBlock],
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
  const showExpandTarget =
    canExpand && (isDraggingAny || dragState?.subject.kind === 'chat_message')

  // The running state names the expansion's run only while it is live.
  const liveExpansionRunId =
    expansionStatus?.phase === 'running' &&
    sideThreadSnapshotQuery.data?.liveRun?.runId === expansionStatus.runId
      ? expansionStatus.runId
      : null
  const shownExpansionStatus =
    expansionStatus?.phase === 'running' && liveExpansionRunId === null
      ? null
      : expansionStatus

  const savedSide = savedDiscussions?.find(
    (d) => d.threadId === openSideThreadId,
  )
  const showSideRail =
    Boolean(savedDiscussions?.length) ||
    openSideThreadId !== null ||
    placements.length > 0 ||
    ancestors.length > 0 ||
    descendants.length > 0 ||
    selectedSeeds.size > 0 ||
    focusedTracePreview !== null ||
    terminalViews.length > 0 ||
    shownExpansionStatus !== null ||
    pendingExpansions.length > 0

  const showParticipants = participants.length > 0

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
      const from: [number, number] = [
        originBox.x + originBox.width + 12,
        originBox.y + originBox.height / 2,
      ]
      const to: [number, number] = [
        targetBox.x - 10,
        targetBox.y + Math.min(28, targetBox.height / 2),
      ]
      const d = connectorPath('curve', from, to)
      setTraceCurve((prev) =>
        prev &&
        prev.blockId === activeTraceBlockId &&
        prev.d === d &&
        prev.toX === to[0] &&
        prev.toY === to[1]
          ? prev
          : {
              blockId: activeTraceBlockId,
              d,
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
    return () => {
      cancelAnimationFrame(rafId)
      ws.removeEventListener('scroll', scheduleMeasure, true)
      window.removeEventListener('resize', scheduleMeasure)
    }
  }, [
    activeTraceBlockId,
    focusedTracePlacementId,
    placementCount,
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
      onToggleSelectSeed={threadId ? handleToggleSelectSeed : undefined}
      onNavigateDestination={handleOpenDestinationAlongside}
      onExpandBlock={canExpand ? handleExpandBlock : undefined}
      onExpandMessage={canExpand ? handleExpandMessage : undefined}
      onStartMessagePointerDrag={
        canExpand ? handleStartMessagePointerDrag : undefined
      }
      persistedMessageIds={persistedMessageIds}
      persistedUserMessageOrder={persistedMessagesQuery.data}
    >
      <div
        ref={workspaceRef}
        data-slot="xanadu-workspace"
        className="relative flex h-full min-h-0 w-full flex-col"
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
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="h-full min-w-0 flex-1">{children}</div>
          {showSideRail &&
            placedIn(
              <div
                ref={sideRailRef}
                data-slot="xanadu-side-rail"
                data-outside={outside?.rail ? 'true' : undefined}
                className={
                  outside?.rail
                    ? 'xanadu-scroll-hidden flex h-full w-full flex-col gap-5 overflow-y-auto rounded-2xl border border-border/60 bg-background/90 px-4 pt-4 pb-6 text-foreground shadow-lg backdrop-blur-md'
                    : 'xanadu-scroll-hidden flex w-80 shrink-0 flex-col gap-5 overflow-y-auto px-5 pt-14 pb-8'
                }
              >
                {Boolean(savedDiscussions?.length) && (
                  <nav aria-label="Saved discussions" className="grid gap-1">
                    <span className="text-xs text-ink-muted">
                      Saved discussions
                    </span>
                    {savedDiscussions?.map((item, index) => (
                      <button
                        key={item.threadId}
                        type="button"
                        aria-pressed={item.threadId === openSideThreadId}
                        onClick={() => setOpenSideThreadId(item.threadId)}
                        className="truncate rounded-md px-2 py-2 text-left text-sm hover:bg-foreground/5 aria-pressed:bg-foreground/10"
                      >
                        {item.title || `Discussion ${index + 1}`}
                      </button>
                    ))}
                    {savedSide?.readOnly && (
                      <span className="text-xs text-ink-muted">
                        Read only in this session
                      </span>
                    )}
                    {savedSide && sideThreadSnapshotQuery.isError && (
                      <span role="alert">Could not open this discussion.</span>
                    )}
                  </nav>
                )}
                <XanaduExpansionStatus
                  status={shownExpansionStatus}
                  pending={pendingExpansions}
                  onResume={handleResumeExpansion}
                  onDiscard={handleDiscardExpansion}
                  onCancelRun={
                    liveExpansionRunId
                      ? () => cancelExpansionMutation.mutate(liveExpansionRunId)
                      : undefined
                  }
                  onDismiss={() =>
                    setExpansionState({ threadId, status: null })
                  }
                />
                <XanaduMarginPanel
                  placements={placements}
                  sideThread={sideThreadView}
                  isDraggingBlock={isDraggingAny}
                  pointerDragOver={Boolean(draggingBlock?.overDropZone)}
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
                    openSideThreadId && !savedSide?.readOnly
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
                  onHoverBlockId={setActiveTraceBlockId}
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
              </div>,
              outside?.rail,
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
                  ? 'absolute inset-y-4 right-4 z-30 flex w-72 flex-col items-center justify-center rounded-2xl border border-dashed border-[#b89b6a]/80 bg-[#b89b6a]/[0.1] px-6 text-center backdrop-blur-[2px] transition-colors'
                  : 'absolute inset-y-4 right-4 z-30 flex w-72 flex-col items-center justify-center rounded-2xl border border-dashed border-[#b89b6a]/40 bg-sheet/50 px-6 text-center backdrop-blur-[1px] transition-colors'
              }
            >
              <p
                data-slot="xanadu-drop-hint"
                className={
                  overlayDragOver || draggingBlock?.overDropZone
                    ? 'text-xs font-medium text-[#e0c48e]'
                    : 'text-xs text-ink-muted'
                }
              >
                {overlayDragOver || draggingBlock?.overDropZone
                  ? 'Release to start a thread here'
                  : 'Drop here to pull into a new thread'}
              </p>
            </div>
          )}
          {showExpandTarget &&
            placedIn(
              <XanaduExpandTarget
                ref={expandTargetRef}
                pointerOver={Boolean(dragState?.overExpandTarget)}
                onDropBlock={handleExpandTargetDrop}
              />,
              outside?.expandTarget,
            )}
        </div>
        {visibleTraceCurve && (
          <svg
            data-slot="xanadu-trace-leader"
            data-for-block={visibleTraceCurve.blockId}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible text-[#b89b6a]"
          >
            <path
              d={visibleTraceCurve.d}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <circle
              cx={visibleTraceCurve.toX}
              cy={visibleTraceCurve.toY}
              r="3.5"
              fill="currentColor"
            />
          </svg>
        )}
        {dragState && (
          <div
            data-slot="xanadu-drag-ghost"
            aria-hidden="true"
            style={{
              left: `${dragState.clientX + 14}px`,
              top: `${dragState.clientY - 18}px`,
            }}
            className={
              dragState.overDropZone || dragState.overExpandTarget
                ? 'pointer-events-none fixed z-50 max-w-xs rounded-xl border border-[#b89b6a]/80 bg-sheet/95 px-3.5 py-2.5 text-xs text-ink shadow-lg backdrop-blur-md'
                : 'pointer-events-none fixed z-50 max-w-xs rounded-xl border border-white/15 bg-sheet/95 px-3.5 py-2.5 text-xs text-ink/90 shadow-lg backdrop-blur-md'
            }
          >
            <p className="line-clamp-2 leading-relaxed">
              {dragGhostExcerpt(
                dragState.subject.kind === 'chat_block'
                  ? dragState.subject.block.markdown
                  : dragState.subject.message.excerpt,
              )}
            </p>
            <p className="mt-1 text-[11px] text-[#d4b67f]">
              {dragState.overExpandTarget
                ? 'Release to expand into a new branch'
                : dragState.overDropZone
                  ? openSideThreadId
                    ? 'Release to add to thread'
                    : 'Release to start a thread'
                  : dragState.subject.kind === 'chat_block'
                    ? 'Drag to right side'
                    : 'Drag onto Expand here'}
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
