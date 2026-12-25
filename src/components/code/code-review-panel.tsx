// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/components/DiffPanelShell.tsx and DiffPanel.tsx (MIT License,
// Copyright (c) 2026 T3 Tools Inc.; see docs/plans/theorem-code-1.0/LICENSE-T3CODE
// and LEDGER.md row C04). Re-expressed over Theorem native Scm, Delegations, and
// Documents owners with Theorem appearance tokens, container queries, non-color +/-
// markers, explicit run-attribution unavailable states, and host-enforced SCM guards.
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  GitCommitHorizontal,
  MessageSquare,
  Minus,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
} from 'lucide-react'
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useComposer } from '@/components/canvas/composer-state'
import type { Delegations } from '@/lib/workbench/delegations/delegations'
import type {
  BranchInfo,
  IndexReview,
  Scm,
  ScmStatusResult,
} from '@/lib/workbench/scm/scm'
import { Button } from '@/components/ui/button'
import { DropdownSelect } from '@/components/ui/dropdown-select'
import type { DropdownSelectOption } from '@/components/ui/dropdown-select'
import { theorem } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { UNGROUPED_LABEL } from '@/lib/customize/grouping'
import type { ReviewGroup } from '@/lib/customize/grouping'
import { ReviewHostViewContext } from './code-review-panel-host'
import type { ReviewGrouping } from './code-review-panel-host'
import { DiffStatLabel } from './diff-stat-label'
import {
  buildReviewFeedbackItem,
  snapshotDigest,
  toComposerReference,
  useReviewFeedback,
} from './review-comments'
import type { ReviewFeedbackItem, ReviewSourceIdentity } from './review-comments'
import {
  changedRange,
  diffSnapshotTexts,
  parseUnifiedDiff,
} from './unified-diff-parser'
import type { ParsedDiffFile } from './unified-diff-parser'
import type { ComposerReference } from '@/components/chat/composer-references'

import type { ReviewContinuity } from '@/lib/workbench/workspace-runtime'

const EMPTY_FEEDBACK: readonly ReviewFeedbackItem[] = []

export type ReviewSourceKind = ReviewContinuity['source']

const REVIEW_SOURCE_OPTIONS: ReadonlyArray<
  DropdownSelectOption<ReviewSourceKind>
> = [
  { value: 'working', label: 'Working tree' },
  { value: 'staged', label: 'Staged' },
  { value: 'branch', label: 'Branch' },
  { value: 'run', label: 'Agent run' },
]

export type ActiveRunTarget = Readonly<
  NonNullable<ReviewContinuity['runTarget']>
>

export interface CodeReviewPanelProps {
  workspaceId: string
  draftKey: string
  scm: Scm | undefined
  delegations: Delegations | undefined
  /** Active thread's run/delegation target when reviewing exact agent changes. */
  runTarget?: ActiveRunTarget
  /** Controlled review source when navigated via reveal intent. */
  source?: ReviewSourceKind
  onSourceChange?: (source: ReviewSourceKind) => void
  /** Incremented whenever the user saves a file in CodeEditorPane to refresh live diffs. */
  refreshSignal?: number
  /** Paths currently holding unsaved edits in CodeEditorPane (never conflated with saved Git diffs). */
  unsavedPaths?: ReadonlySet<string>
  /** Opens the writable file in the native editor while preserving this review target. */
  onEditFile: (path: string, line?: number) => void
  /** Opens a read-only historical/immutable snapshot in the editor pane. */
  onInspectHistorical?: (input: {
    path: string
    revisionLabel: string
    text: string
    line?: number
  }) => void
  /** Attaches a typed reference to the originating thread's draft (never auto-sends). */
  onAttachToDraft: (draftKey: string, reference: ComposerReference) => void
  /** Publishes truthful status summary back to the Code status bar. */
  onStatusSummary?: (summary: {
    branch: string | null
    head: string
    dirtyCount: number
  }) => void
}

interface DiffTextSelection {
  readonly filePath: string
  readonly startLine: number
  readonly endLine: number
  readonly side: 'additions' | 'deletions'
  readonly excerpt: string
  readonly fileHash: string
  readonly rect: {
    readonly left: number
    readonly right: number
    readonly top: number
    readonly bottom: number
  }
}

function closestElement(node: Node | null): HTMLElement | null {
  if (!node) return null
  return node instanceof HTMLElement ? node : node.parentElement
}

const RUN_UNATTRIBUTED =
  'Run attribution unavailable: this turn has no recorded delegation or change-set snapshot. Switch to Working tree or Branch comparison to inspect checkout edits.'

/** A part of a run Review could not read, named so it is never shown as an empty file. */
interface ReviewGap {
  readonly subject: string
  readonly code: string
  readonly reason: string
}

/** One load's answer and what it was read for. */
interface LoadedReview {
  readonly identity: string
  readonly status: ScmStatusResult | null
  readonly indexReview: IndexReview | null
  readonly files: readonly ParsedDiffFile[]
  readonly patchHashes: ReadonlyMap<string, string>
  readonly snapshots: ReadonlyMap<string, { before: string; after: string }>
  readonly error: string | null
  readonly unavailable: string | null
  readonly partial: readonly ReviewGap[]
}

const NO_FILES: readonly ParsedDiffFile[] = []
const NO_HASHES: ReadonlyMap<string, string> = new Map()
const NO_SNAPSHOTS: ReadonlyMap<string, { before: string; after: string }> =
  new Map()
const NO_PARTIAL: readonly ReviewGap[] = []

const ownerIds = new WeakMap<object, number>()
let nextOwnerId = 0
/** A stable id per owner object, so another workspace's owner never matches this one's identity. */
function ownerId(owner: object | undefined): string {
  if (!owner) return '-'
  let id = ownerIds.get(owner)
  if (id === undefined) {
    id = ++nextOwnerId
    ownerIds.set(owner, id)
  }
  return String(id)
}

/** What a Review load is read for: the workspace, the owners, the source and the run or base it names. */
export function reviewLoadIdentity(input: {
  workspaceId: string
  source: ReviewSourceKind
  runId?: string
  delegationId?: string
  baseBranch: string
  scm?: object
  delegations?: object
}): string {
  const scope =
    input.source === 'run'
      ? `${input.runId ?? ''}/${input.delegationId ?? ''}/${ownerId(input.delegations)}`
      : `${ownerId(input.scm)}/${input.source === 'branch' ? input.baseBranch : ''}`
  return `${input.workspaceId}\u0000${input.source}\u0000${scope}`
}

export function CodeReviewPanel({
  workspaceId,
  draftKey,
  scm,
  delegations,
  runTarget,
  source: controlledSource,
  onSourceChange,
  refreshSignal = 0,
  unsavedPaths,
  onEditFile,
  onInspectHistorical,
  onAttachToDraft,
  onStatusSummary,
}: CodeReviewPanelProps) {
  const [internalSource, setInternalSource] = useState<ReviewSourceKind>(
    runTarget?.delegationId ? 'run' : 'working',
  )
  const source = controlledSource ?? internalSource
  const setSource = useCallback(
    (next: ReviewSourceKind) => {
      setInternalSource(next)
      onSourceChange?.(next)
    },
    [onSourceChange],
  )

  const [baseBranch, setBaseBranch] = useState<string>('main')
  const [branches, setBranches] = useState<BranchInfo[]>([])
  const targetRunId = runTarget?.runId
  const targetDelegationId = runTarget?.delegationId
  // What Review shows is one load's answer, tagged with what it was read for (TR-I04-03). It is shown,
  // and its actions offered, only while Review still shows that source, run, base and owner; a load
  // that finishes after the person moved on writes nothing.
  const loadIdentity = useMemo(
    () =>
      reviewLoadIdentity({
        workspaceId,
        source,
        runId: targetRunId,
        delegationId: targetDelegationId,
        baseBranch,
        scm,
        delegations,
      }),
    [workspaceId, source, targetRunId, targetDelegationId, baseBranch, scm, delegations],
  )
  const [loaded, setLoaded] = useState<LoadedReview | null>(null)
  const [loadingIdentity, setLoadingIdentity] = useState<string | null>(null)
  const loadGeneration = useRef(0)
  const shown = loaded?.identity === loadIdentity ? loaded : null
  const status = shown?.status ?? null
  const indexReview = shown?.indexReview ?? null
  const files = shown?.files ?? NO_FILES
  const patchHashes = shown?.patchHashes ?? NO_HASHES
  const historicalSnapshots = shown?.snapshots ?? NO_SNAPSHOTS
  const error = shown?.error ?? null
  const unavailableReason = shown?.unavailable ?? null
  const partial = shown?.partial ?? NO_PARTIAL
  const loading = !shown || loadingIdentity === loadIdentity
  const [scmNotice, setScmNotice] = useState<{
    tone: 'error' | 'info'
    message: string
  } | null>(null)
  const [commitMessage, setCommitMessage] = useState('')
  const [committing, setCommitting] = useState(false)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [selectedFile, setSelectedFile] = useState<{
    identity: string
    path: string
  } | null>(null)
  const selectedFilePath =
    selectedFile?.identity === loadIdentity ? selectedFile.path : null
  const setSelectedFilePath = useCallback(
    (path: string) => setSelectedFile({ identity: loadIdentity, path }),
    [loadIdentity],
  )
  const [heldSelection, setHeldSelection] = useState<{
    identity: string
    selection: DiffTextSelection
  } | null>(null)
  const textSelection =
    heldSelection?.identity === loadIdentity ? heldSelection.selection : null
  const setTextSelection = useCallback(
    (selection: DiffTextSelection | null) =>
      setHeldSelection(selection ? { identity: loadIdentity, selection } : null),
    [loadIdentity],
  )
  const [copiedPath, setCopiedPath] = useState<string | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)

  const hostView = useContext(ReviewHostViewContext)
  const grouping = hostView.grouping ?? null
  const readOnly = hostView.readOnly ?? false
  const hostRefresh = hostView.refreshNonce ?? 0
  const headOid = status?.headOid ?? status?.head ?? ''
  const [grouped, setGrouped] = useState<{
    grouping: ReviewGrouping
    groups: readonly ReviewGroup[] | null
    error: string | null
  } | null>(null)
  useEffect(() => {
    if (!grouping || files.length === 0) return
    let active = true
    grouping
      .group({
        files,
        sourceKind: source,
        headOid,
        ...(targetRunId ? { runId: targetRunId } : {}),
      })
      .then(
        (groups) => active && setGrouped({ grouping, groups, error: null }),
        (caught: unknown) =>
          active &&
          setGrouped({
            grouping,
            groups: null,
            error: caught instanceof Error ? caught.message : String(caught),
          }),
      )
    return () => {
      active = false
    }
  }, [grouping, files, source, headOid, targetRunId])
  const answer = grouping && grouped?.grouping === grouping ? grouped : null

  const feedbackItems = useReviewFeedback(
    (state) => state.byDraft[draftKey] ?? EMPTY_FEEDBACK,
  )
  const feedbackStorageError = useReviewFeedback((state) => state.storageError)

  // Load branches once per scm owner so Branch comparison uses real repository refs.
  useEffect(() => {
    if (!scm) return
    let active = true
    void scm.branches({ requestId: `code-branches-${Date.now()}` }).then((res) => {
      if (!active || res.outcome !== 'accepted') return
      setBranches(res.value)
      const preferred =
        res.value.find((b) => !b.current && (b.name === 'main' || b.name === 'master')) ??
        res.value.find((b) => !b.current)
      if (preferred) setBaseBranch(preferred.name)
    })
    return () => {
      active = false
    }
  }, [scm])

  const loadReview = useCallback(async () => {
    const generation = ++loadGeneration.current
    const identity = loadIdentity
    const current = () => generation === loadGeneration.current
    const settle = (answer: Omit<LoadedReview, 'identity'>) => {
      if (current()) setLoaded({ identity, ...answer })
    }
    const empty = {
      status: null,
      indexReview: null,
      files: NO_FILES,
      patchHashes: NO_HASHES,
      snapshots: NO_SNAPSHOTS,
      error: null,
      unavailable: null,
      partial: NO_PARTIAL,
    } satisfies Omit<LoadedReview, 'identity'>
    setLoadingIdentity(identity)
    try {
      if (source === 'run') {
        if (!targetRunId || !delegations) {
          settle({ ...empty, unavailable: RUN_UNATTRIBUTED })
          return
        }
        let delegationIds: string[] = targetDelegationId
          ? [targetDelegationId]
          : []
        if (delegationIds.length === 0) {
          try {
            const listed = await theorem().chat.runs.delegations({
              runId: targetRunId,
            })
            delegationIds = listed.delegations
              .filter((d) => d.receipt !== undefined || d.fileScope.length > 0)
              .map((d) => d.delegationId)
          } catch {
            delegationIds = []
          }
          if (!current()) return
        }
        if (delegationIds.length === 0) {
          settle({ ...empty, unavailable: RUN_UNATTRIBUTED })
          return
        }
        const parsed: ParsedDiffFile[] = []
        const snaps = new Map<string, { before: string; after: string }>()
        const gaps: ReviewGap[] = []
        for (const delegationId of delegationIds) {
          const listRes = await delegations.changes({
            runId: targetRunId,
            delegationId,
          })
          if (!current()) return
          if (listRes.outcome !== 'accepted') {
            const code =
              listRes.outcome === 'refused' ? listRes.code : listRes.outcome
            if (delegationIds.length === 1) {
              settle({
                ...empty,
                unavailable: `Run attribution unavailable (${code}): ${listRes.reason}`,
              })
              return
            }
            gaps.push({ subject: `delegation ${delegationId}`, code, reason: listRes.reason })
            continue
          }
          for (const entry of listRes.value) {
            const change =
              entry.change === 'add'
                ? 'added'
                : entry.change === 'delete'
                  ? 'deleted'
                  : 'modified'
            if (entry.binary) {
              parsed.push(
                diffSnapshotTexts({
                  path: entry.path,
                  status: change,
                  before: '',
                  after: '',
                  binary: true,
                }),
              )
              continue
            }
            const side = async (which: 'before' | 'after', present: boolean) => {
              if (!present) return ''
              const read = await delegations.content({
                runId: targetRunId,
                delegationId,
                path: entry.path,
                side: which,
              })
              if (read.outcome === 'accepted') return read.value.text
              gaps.push({
                subject: `${entry.path} (${which})`,
                code: read.outcome === 'refused' ? read.code : read.outcome,
                reason: read.reason,
              })
              return null
            }
            const beforeText = await side('before', entry.hasBefore)
            const afterText = await side('after', entry.hasAfter)
            if (!current()) return
            // A side that could not be read is named in the gaps, never diffed as an empty file.
            if (beforeText === null || afterText === null) continue
            snaps.set(entry.path, { before: beforeText, after: afterText })
            parsed.push(
              diffSnapshotTexts({
                path: entry.path,
                status: change,
                before: beforeText,
                after: afterText,
              }),
            )
          }
        }
        settle({ ...empty, files: parsed, snapshots: snaps, partial: gaps })
        return
      }

      if (!scm) {
        settle({ ...empty, unavailable: 'SCM owner is not connected for this workspace.' })
        return
      }

      const statusRes = await scm.status({
        requestId: `code-status-${Date.now()}`,
      })
      if (!current()) return
      if (statusRes.outcome !== 'accepted') {
        settle({ ...empty, error: statusRes.reason })
        return
      }
      const dirtyCount =
        statusRes.value.staged.length +
        statusRes.value.unstaged.length +
        statusRes.value.untracked.length +
        statusRes.value.conflicted.length
      onStatusSummary?.({
        branch: statusRes.value.branch,
        head: statusRes.value.head,
        dirtyCount,
      })

      let reviewed: IndexReview | null = null
      if (source === 'staged') {
        const rev = await scm.review({
          requestId: `code-review-${Date.now()}`,
          status: statusRes.value,
        })
        if (!current()) return
        if (rev.outcome === 'accepted') reviewed = rev.value
      }

      const diffRes = await scm.diff({
        requestId: `code-diff-${Date.now()}`,
        staged: source === 'staged',
        ...(source === 'branch' && baseBranch
          ? { base: baseBranch, mergeBase: true }
          : {}),
      })
      if (!current()) return
      if (diffRes.outcome !== 'accepted') {
        settle({ ...empty, status: statusRes.value, indexReview: reviewed, error: diffRes.reason })
        return
      }
      const parsed = parseUnifiedDiff(diffRes.value.text)

      // Capture per-file unstaged patch digests for atomic discard preconditions (CODE-07).
      const hashes = new Map<string, string>()
      if (source === 'working' && diffRes.value.patchSha256 && parsed.length === 1) {
        hashes.set(parsed[0]!.path, diffRes.value.patchSha256)
      }
      settle({
        ...empty,
        status: statusRes.value,
        indexReview: reviewed,
        files: parsed,
        patchHashes: hashes,
      })

      // Reconcile staleness on any collected feedback items for this draft/source (AC-09).
      if (readOnly) return
      const liveMap = new Map<
        string,
        { snapshotHash: string; renamedFrom?: string }
      >()
      for (const file of parsed) {
        liveMap.set(file.path, {
          snapshotHash: snapshotDigest(file.rawPatch),
          ...(file.oldPath ? { renamedFrom: file.oldPath } : {}),
        })
      }
      useReviewFeedback
        .getState()
        .reconcile(draftKey, source, workspaceId, { files: liveMap })
    } catch (caught) {
      settle({ ...empty, error: caught instanceof Error ? caught.message : String(caught) })
    } finally {
      if (current()) setLoadingIdentity(null)
    }
  }, [
    loadIdentity,
    source,
    targetRunId,
    targetDelegationId,
    delegations,
    scm,
    baseBranch,
    draftKey,
    workspaceId,
    onStatusSummary,
    readOnly,
  ])

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void loadReview()
    })
    return () => {
      cancelled = true
    }
  }, [loadReview, refreshSignal, hostRefresh])

  const currentSourceIdentity = useMemo((): ReviewSourceIdentity => {
    if (source === 'run' && runTarget?.runId && runTarget.delegationId) {
      return {
        kind: 'run',
        workspaceId,
        runId: runTarget.runId,
        delegationId: runTarget.delegationId,
      }
    }
    if (source === 'staged') {
      return {
        kind: 'staged',
        workspaceId,
        indexTree: status?.indexTree ?? indexReview?.indexTree,
      }
    }
    if (source === 'branch') {
      return {
        kind: 'branch',
        workspaceId,
        baseRef: baseBranch,
        baseCommit: status?.headOid ?? status?.head,
      }
    }
    return {
      kind: 'working',
      workspaceId,
      revision: status?.headOid ?? status?.head,
    }
  }, [source, runTarget, workspaceId, status, indexReview, baseBranch])

  const filesByPath = useMemo(
    () => new Map(files.map((file) => [file.path, file])),
    [files],
  )

  const handleStage = async (path: string) => {
    if (!scm || readOnly) return
    setScmNotice(null)
    const res = await scm.stage({
      requestId: `code-stage-${Date.now()}`,
      paths: [path],
    })
    if (res.outcome !== 'accepted') {
      setScmNotice({ tone: 'error', message: res.reason })
      return
    }
    setScmNotice({ tone: 'info', message: `Staged ${path}.` })
    await loadReview()
  }

  const handleUnstage = async (path: string) => {
    if (!scm || readOnly) return
    setScmNotice(null)
    const res = await scm.unstage({
      requestId: `code-unstage-${Date.now()}`,
      paths: [path],
    })
    if (res.outcome !== 'accepted') {
      setScmNotice({ tone: 'error', message: res.reason })
      return
    }
    setScmNotice({ tone: 'info', message: `Unstaged ${path}.` })
    await loadReview()
  }

  const handleDiscard = async (path: string) => {
    if (!scm || readOnly) return
    setScmNotice(null)
    // Read fresh path-specific patch digest if not already cached so the host enforces atomicity.
    let expectedPatchSha256 = patchHashes.get(path)
    if (!expectedPatchSha256) {
      const pathDiff = await scm.diff({
        requestId: `code-discard-pre-${Date.now()}`,
        path,
        staged: false,
      })
      if (pathDiff.outcome === 'accepted') {
        expectedPatchSha256 = pathDiff.value.patchSha256
      }
    }
    const res = await scm.discard({
      requestId: `code-discard-${Date.now()}`,
      path,
      ...(expectedPatchSha256 ? { expectedPatchSha256 } : {}),
    })
    if (res.outcome !== 'accepted') {
      setScmNotice({ tone: 'error', message: res.reason })
      return
    }
    setScmNotice({
      tone: 'info',
      message: `Discarded working changes in ${path} (recoverable id: ${res.value.restoreId}).`,
    })
    await loadReview()
  }

  const handleCommit = async () => {
    if (!scm || readOnly || !commitMessage.trim() || committing) return
    setCommitting(true)
    setScmNotice(null)
    try {
      const reviewed = indexReview ?? undefined
      if (!reviewed) {
        setScmNotice({
          tone: 'error',
          message:
            'Refresh Staged changes and review them before committing.',
        })
        return
      }
      const res = await scm.commit({
        requestId: `code-commit-${Date.now()}`,
        message: commitMessage.trim(),
        reviewed,
      })
      if (res.outcome !== 'accepted') {
        setScmNotice({ tone: 'error', message: res.reason })
        return
      }
      setCommitMessage('')
      setScmNotice({ tone: 'info', message: 'Committed staged changes.' })
      await loadReview()
    } finally {
      setCommitting(false)
    }
  }

  const captureSelection = useCallback(() => {
    const root = panelRef.current
    if (!root || typeof window === 'undefined') return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setTextSelection(null)
      return
    }
    const excerpt = sel.toString().trim()
    if (!excerpt) {
      setTextSelection(null)
      return
    }
    const range = sel.getRangeAt(0)
    const startEl = closestElement(range.startContainer)
    const endEl = closestElement(range.endContainer)
    if (!startEl || !endEl || !root.contains(startEl) || !root.contains(endEl)) {
      setTextSelection(null)
      return
    }
    const startArticle = startEl.closest<HTMLElement>('[data-diff-file]')
    const endArticle = endEl.closest<HTMLElement>('[data-diff-file]')
    const filePath = startArticle?.getAttribute('data-diff-file')
    if (!filePath || startArticle !== endArticle) {
      setTextSelection(null)
      return
    }
    const startLineEl = startEl.closest<HTMLElement>('[data-diff-line]')
    const endLineEl = endEl.closest<HTMLElement>('[data-diff-line]')
    if (!startLineEl && !endLineEl) {
      setTextSelection(null)
      return
    }
    const a = Number(startLineEl?.getAttribute('data-diff-line') ?? endLineEl?.getAttribute('data-diff-line') ?? 1)
    const b = Number(endLineEl?.getAttribute('data-diff-line') ?? startLineEl?.getAttribute('data-diff-line') ?? a)
    const startLine = Number.isFinite(a) && Number.isFinite(b) ? Math.min(a, b) : 1
    const endLine = Number.isFinite(a) && Number.isFinite(b) ? Math.max(a, b) : startLine
    const startSide = startLineEl?.getAttribute('data-diff-side')
    const endSide = endLineEl?.getAttribute('data-diff-side')
    const side: 'additions' | 'deletions' =
      startSide === 'deletions' && (endSide === 'deletions' || !endSide)
        ? 'deletions'
        : 'additions'
    const file = filesByPath.get(filePath)
    const fileHash = snapshotDigest(file?.rawPatch ?? '')
    const rawRect = range.getBoundingClientRect()
    const fallbackRect = (startLineEl ?? startArticle)!.getBoundingClientRect()
    const rect =
      rawRect.width > 0 || rawRect.height > 0 ? rawRect : fallbackRect
    setTextSelection({
      filePath,
      startLine,
      endLine,
      side,
      excerpt,
      fileHash,
      rect: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      },
    })
  }, [filesByPath, setTextSelection])

  useEffect(() => {
    if (typeof document === 'undefined') return
    let frame = 0
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        captureSelection()
      })
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTextSelection(null)
    }
    document.addEventListener('selectionchange', schedule)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', schedule)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [captureSelection, setTextSelection])

  const referenceFromSelection = (
    sel: Omit<DiffTextSelection, 'rect'>,
  ): ComposerReference => {
    const item = buildReviewFeedbackItem({
      draftKey,
      source: currentSourceIdentity,
      filePath: sel.filePath,
      startLine: sel.startLine,
      endLine: sel.endLine,
      side: sel.side,
      text: '',
      excerpt: sel.excerpt,
      snapshotHash: sel.fileHash,
    })
    return toComposerReference(item)
  }

  const quoteSelectionToChat = () => {
    if (!textSelection) return
    const reference = referenceFromSelection(textSelection)
    onAttachToDraft(draftKey, reference)
    window.getSelection()?.removeAllRanges()
    setTextSelection(null)
  }

  const quoteHunkToChat = (
    file: ParsedDiffFile,
    range: NonNullable<ReturnType<typeof changedRange>>,
  ) =>
    onAttachToDraft(
      draftKey,
      referenceFromSelection({
        ...range,
        filePath: file.path,
        fileHash: snapshotDigest(file.rawPatch),
      }),
    )

  const askSelectionInSideChat = () => {
    if (!textSelection) return
    const reference = referenceFromSelection(textSelection)
    const anchor = {
      x: Math.round((textSelection.rect.left + textSelection.rect.right) / 2),
      y: Math.round(textSelection.rect.bottom),
    }
    window.getSelection()?.removeAllRanges()
    setTextSelection(null)
    useComposer.getState().open({
      anchor,
      sources: [],
      references: [reference],
      place: false,
    })
  }

  const attachAllFeedback = () => {
    if (readOnly) return
    const items = useReviewFeedback.getState().forDraft(draftKey)
    for (const item of items) {
      onAttachToDraft(draftKey, toComposerReference(item))
    }
    useReviewFeedback.getState().clearDraft(draftKey)
  }

  const copyPath = (path: string) => {
    if (typeof navigator !== 'undefined' && 'clipboard' in navigator) {
      void navigator.clipboard.writeText(path)
    }
    setCopiedPath(path)
    setTimeout(() => setCopiedPath((prev) => (prev === path ? null : prev)), 1500)
  }

  const jumpToFile = (filePath: string) => {
    const target = files.find((f) => f.path === filePath)
    if (!target) return
    setSelectedFilePath(target.path)
    setCollapsed((prev) => {
      if (!prev.has(target.key)) return prev
      const next = new Set(prev)
      next.delete(target.key)
      return next
    })
    const root = panelRef.current
    if (root) {
      const escaped =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(target.path)
          : target.path.replace(/["\\]/g, '\\$&')
      root
        .querySelector(`[data-diff-file="${escaped}"]`)
        ?.scrollIntoView({ block: 'start' })
    }
  }

  const multipleFiles = files.length > 1

  // The file rows, under the host's group headers when it draws groups. A file
  // the groups leave out goes under its own header, so nothing is hidden.
  let sections: {
    key: string
    label: string | null
    files: readonly ParsedDiffFile[]
  }[] = [{ key: 'all', label: null, files }]
  if (answer?.groups && files.length > 0) {
    const placed = new Set<string>()
    sections = answer.groups.map((group, index) => ({
      key: `${index}:${group.id}`,
      label: group.label,
      files: group.paths.flatMap((path) => {
        const file = filesByPath.get(path)
        if (!file) return []
        placed.add(path)
        return [file]
      }),
    }))
    const rest = files.filter((file) => !placed.has(file.path))
    if (rest.length > 0) {
      sections.push({ key: 'ungrouped', label: UNGROUPED_LABEL, files: rest })
    }
  }
  // Source switching and refresh ride in the first row shown.
  const primarySection = sections.find((section) => section.files.length > 0)

  const sourceControl = (
    <>
      <DropdownSelect
        ariaLabel="Review source"
        value={source}
        onValueChange={setSource}
        options={REVIEW_SOURCE_OPTIONS}
        variant="outline"
        size="xs"
        className="shrink-0"
      />

      {source === 'branch' && (
        <div className="flex min-w-0 shrink-0 items-center gap-1 text-xs tracking-normal text-ink-muted">
          <span className="sr-only">Base branch</span>
          <span aria-hidden="true">vs</span>
          <DropdownSelect
            ariaLabel="Compare against branch"
            value={baseBranch}
            onValueChange={setBaseBranch}
            options={
              branches.length === 0
                ? [{ value: baseBranch, label: baseBranch }]
                : branches.map((branch) => ({
                    value: branch.name,
                    label: branch.name,
                  }))
            }
            variant="outline"
            size="xs"
            className="min-w-0 max-w-28"
          />
        </div>
      )}
    </>
  )

  const refreshControl = (
    <button
      type="button"
      aria-label="Refresh diff"
      title="Refresh diff"
      onClick={() => void loadReview()}
      className="flex size-6 items-center justify-center rounded-md text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
    >
      <RefreshCw
        aria-hidden="true"
        className={cn(
          'size-3.5',
          loading && 'animate-spin motion-reduce:animate-none',
        )}
      />
    </button>
  )

  const floatingToolbar =
    textSelection && !readOnly && typeof document !== 'undefined'
      ? createPortal(
          (() => {
            const vw =
              typeof window !== 'undefined' ? window.innerWidth : 1024
            const centerX =
              (textSelection.rect.left + textSelection.rect.right) / 2
            const clampedX = Math.max(110, Math.min(vw - 110, centerX))
            const showBelow = textSelection.rect.top < 48
            const top = showBelow
              ? textSelection.rect.bottom + 6
              : textSelection.rect.top - 40
            return (
              <div
                role="toolbar"
                aria-label="Selection actions"
                data-slot="selection-toolbar"
                style={{
                  left: clampedX,
                  top: Math.max(8, top),
                  transform: 'translateX(-50%)',
                }}
                className="fixed z-[60] flex items-center gap-1 rounded-lg border border-separator bg-popover px-1 py-1 text-popover-foreground shadow-md tracking-normal"
              >
                <button
                  type="button"
                  data-slot="selection-toolbar-quote"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={quoteSelectionToChat}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs tracking-normal text-popover-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <Quote aria-hidden="true" className="size-3.5" />
                  Quote
                </button>
                <button
                  type="button"
                  data-slot="selection-toolbar-side-chat"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={askSelectionInSideChat}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs tracking-normal text-popover-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <MessageSquare aria-hidden="true" className="size-3.5" />
                  Side chat
                </button>
              </div>
            )
          })(),
          document.body,
        )
      : null

  return (
    <section
      ref={panelRef}
      aria-label="Code review"
      data-slot="code-review-panel"
      data-review-source={source}
      data-review-run={runTarget?.runId}
      onMouseUp={() => captureSelection()}
      onKeyUp={() => captureSelection()}
      className="@container/review flex h-full min-h-0 flex-col bg-sheet tracking-normal text-ink"
    >
      {/* When no files are displayed, keep a single 32px control bar so source switching and refresh remain reachable. */}
      {files.length === 0 && (
        <div className="flex h-8 shrink-0 items-center gap-1 border-b border-separator px-2 text-xs tracking-normal">
          {sourceControl}
          <div className="ms-auto flex shrink-0 items-center gap-0.5">
            {refreshControl}
          </div>
        </div>
      )}

      {/* Commit bar when reviewing Staged changes */}
      {source === 'staged' && files.length > 0 && (
        <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-separator bg-raised/40 px-2">
          <label htmlFor="code-commit-msg" className="sr-only">
            Commit message
          </label>
          <input
            id="code-commit-msg"
            type="text"
            placeholder="Commit message…"
            value={commitMessage}
            onChange={(event) => setCommitMessage(event.target.value)}
            className="h-6 min-w-0 flex-1 rounded-md border border-separator bg-sheet px-2 text-xs tracking-normal text-ink outline-none focus-visible:outline-2 focus-visible:outline-focus"
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={readOnly || !commitMessage.trim() || committing}
            onClick={() => void handleCommit()}
          >
            <GitCommitHorizontal aria-hidden="true" className="size-3.5" />
            {committing ? 'Committing…' : 'Commit staged'}
          </Button>
        </div>
      )}

      {scmNotice && (
        <div
          role={scmNotice.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'flex items-center justify-between gap-2 border-b border-separator px-2 py-1 text-xs tracking-normal',
            scmNotice.tone === 'error'
              ? 'bg-error-container text-error-ink'
              : 'bg-raised text-ink-muted',
          )}
        >
          <span className="min-w-0 flex-1 truncate">{scmNotice.message}</span>
          <button
            type="button"
            onClick={() => setScmNotice(null)}
            className="shrink-0 underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {feedbackStorageError && (
        <div
          role="alert"
          data-slot="review-draft-storage-warning"
          className="flex items-center justify-between gap-2 border-b border-separator bg-ochre-container px-2 py-1 text-xs tracking-normal text-ochre-ink"
        >
          <span className="min-w-0 flex-1 truncate">{feedbackStorageError}</span>
          <button
            type="button"
            onClick={() => useReviewFeedback.getState().clearStorageError()}
            className="shrink-0 underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Collected multi-file / multi-source feedback tray (AC-09) */}
      {feedbackItems.length > 0 && (
        <div
          data-slot="review-feedback-tray"
          className="shrink-0 border-b border-separator bg-raised/60 px-2 py-1.5 text-xs tracking-normal"
        >
          <div className="flex items-center justify-between gap-2 pb-1">
            <span className="font-medium text-ink">
              Queued feedback ({feedbackItems.length})
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={attachAllFeedback}
              disabled={readOnly}
            >
              <Send aria-hidden="true" className="size-3" />
              Attach all to draft
            </Button>
          </div>
          <ul className="flex flex-col gap-1">
            {feedbackItems.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-2 rounded-md border border-separator bg-sheet px-2 py-1"
              >
                <span className="min-w-0 flex-1 truncate font-mono tracking-normal">
                  {item.filePath}:{item.rangeLabel}{' '}
                  <span className="font-sans text-ink-muted">
                    ({item.sourceLabel})
                  </span>
                  {item.text ? ` — ${item.text}` : ''}
                </span>
                {item.stale && (
                  <span
                    role="status"
                    title={item.stale.detail}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-ochre-container px-1.5 py-0.5 text-[11px] text-ochre-ink"
                  >
                    <AlertTriangle aria-hidden="true" className="size-3" />
                    Stale ({item.stale.reason})
                  </span>
                )}
                <button
                  type="button"
                  disabled={readOnly}
                  aria-label={`Remove feedback for ${item.filePath}`}
                  onClick={() =>
                    useReviewFeedback.getState().remove(draftKey, item.id)
                  }
                  className="text-ink-muted hover:text-ink"
                >
                  <Trash2 aria-hidden="true" className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Flush edge-to-edge review body: wide side rail only for multi-file diffs, zero nested cards */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {multipleFiles && (
          <nav
            aria-label="Changed files"
            className="hidden w-52 shrink-0 overflow-auto overscroll-contain border-e border-separator @[760px]/review:block"
          >
            <ul className="flex flex-col py-1">
              {files.map((file) => {
                const active = selectedFilePath === file.path
                return (
                  <li key={file.key}>
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => jumpToFile(file.path)}
                      className={cn(
                        'flex h-7 w-full min-w-0 items-center gap-1.5 px-2 text-start text-xs tracking-normal outline-none transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                        active ? 'bg-selected text-ink' : 'text-ink-muted',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="w-3 shrink-0 font-mono text-[10px] uppercase"
                      >
                        {file.status[0]}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono tracking-normal">
                        {file.path}
                      </span>
                      <DiffStatLabel
                        additions={file.additions}
                        deletions={file.deletions}
                        layout="inline"
                        className="shrink-0 text-[11px]"
                      />
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
        )}

        <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
          {loading && files.length === 0 && !error && !unavailableReason && (
            <div
              role="status"
              className="flex h-full items-center justify-center p-6 text-xs tracking-normal text-ink-muted"
            >
              Loading review…
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="m-3 rounded-lg border border-separator bg-error-container p-3 text-xs tracking-normal text-error-ink"
            >
              {error}
            </div>
          )}

          {unavailableReason && (
            <div
              data-slot="review-attribution-unavailable"
              role="status"
              className="m-3 rounded-lg border border-separator bg-raised p-4 text-xs tracking-normal text-ink-muted"
            >
              <p className="font-medium text-ink">Attribution unavailable</p>
              <p className="mt-1">{unavailableReason}</p>
            </div>
          )}

          {partial.length > 0 && (
            <div
              data-slot="review-partial"
              role="status"
              className="m-3 rounded-lg border border-separator bg-raised p-3 text-xs tracking-normal text-ink-muted"
            >
              <p className="font-medium text-ink">Part of this run could not be read</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {partial.map((gap) => (
                  <li key={gap.subject}>
                    <span className="font-mono">{gap.subject}</span>: {gap.code}, {gap.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {!loading && !error && !unavailableReason && files.length === 0 && (
            <div
              role="status"
              className="flex h-full items-center justify-center p-6 text-center text-xs tracking-normal text-ink-muted"
            >
              No differences in{' '}
              {source === 'working'
                ? 'working tree'
                : source === 'staged'
                  ? 'staged index'
                  : source === 'branch'
                    ? `branch comparison vs ${baseBranch}`
                    : 'this agent run'}
              .
            </div>
          )}

          {answer?.error && files.length > 0 && (
            <p
              role="alert"
              data-slot="review-grouping-error"
              className="border-b border-separator bg-error-container px-2 py-1 text-xs tracking-normal text-error-ink"
            >
              Grouping unavailable, showing the original list: {answer.error}
            </p>
          )}

          <div className="flex flex-col">
            {sections.map((section) => (
              <Fragment key={section.key}>
                {section.label !== null && (
                  <h3
                    data-review-group={section.label}
                    className="border-b border-separator bg-raised px-2 py-1 text-xs font-medium tracking-normal text-ink"
                  >
                    {section.label}{' '}
                    <span className="text-ink-muted tabular-nums">
                      {section.files.length}
                    </span>
                  </h3>
                )}
                {section.files.map((file, fileIndex) => {
              const isPrimary = section === primarySection && fileIndex === 0
              const isCollapsed = collapsed.has(file.key)
              const hasUnsaved = unsavedPaths?.has(file.path) ?? false
              const firstChangedLine =
                file.hunks[0]?.lines.find((l) => l.kind === 'add')
                  ?.newLineNumber ??
                file.hunks[0]?.newStart ??
                1
              const snapshot = historicalSnapshots.get(file.path)
              return (
                <article
                  key={file.key}
                  data-diff-file={file.path}
                  className="border-b border-separator bg-sheet last:border-b-0"
                >
                  <header className="sticky top-0 z-10 flex h-8 items-center gap-1 border-b border-separator/80 bg-sheet/95 px-2 text-xs tracking-normal backdrop-blur-xs">
                    {isPrimary && (
                      <>
                        {sourceControl}
                        <span
                          aria-hidden="true"
                          className="mx-0.5 h-3.5 w-px shrink-0 bg-separator"
                        />
                      </>
                    )}
                    {multipleFiles && (
                      <button
                        type="button"
                        aria-expanded={!isCollapsed}
                        aria-label={
                          isCollapsed
                            ? `Expand ${file.path}`
                            : `Collapse ${file.path}`
                        }
                        onClick={() =>
                          setCollapsed((prev) => {
                            const next = new Set(prev)
                            if (next.has(file.key)) next.delete(file.key)
                            else next.add(file.key)
                            return next
                          })
                        }
                        className="flex size-5 shrink-0 items-center justify-center rounded text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        {isCollapsed ? (
                          <ChevronRight aria-hidden="true" className="size-3.5" />
                        ) : (
                          <ChevronDown aria-hidden="true" className="size-3.5" />
                        )}
                      </button>
                    )}
                    {isPrimary && multipleFiles ? (
                      <>
                        <DropdownSelect
                          ariaLabel="Changed files"
                          value={selectedFilePath ?? file.path}
                          onValueChange={jumpToFile}
                          options={files.map((entry) => ({
                            value: entry.path,
                            triggerLabel: entry.path,
                            label: `${entry.path} (+${entry.additions} -${entry.deletions})`,
                          }))}
                          variant="outline"
                          size="xs"
                          className="min-w-0 flex-1 font-mono @[760px]/review:hidden"
                          contentClassName="max-w-72"
                          itemClassName="font-mono"
                        />
                        <span
                          className="hidden min-w-0 flex-1 truncate font-mono tracking-normal text-ink @[760px]/review:inline"
                          title={
                            file.oldPath
                              ? `${file.oldPath} → ${file.path}`
                              : file.path
                          }
                        >
                          {file.oldPath
                            ? `${file.oldPath} → ${file.path}`
                            : file.path}
                        </span>
                      </>
                    ) : (
                      <span
                        className="min-w-0 flex-1 truncate font-mono tracking-normal text-ink"
                        title={
                          file.oldPath
                            ? `${file.oldPath} → ${file.path}`
                            : file.path
                        }
                      >
                        {file.oldPath
                          ? `${file.oldPath} → ${file.path}`
                          : file.path}
                      </span>
                    )}
                    {hasUnsaved && (
                      <span
                        title="Unsaved editor buffer"
                        className="size-1.5 shrink-0 rounded-full bg-attention"
                        aria-label="Unsaved editor buffer"
                      />
                    )}
                    <DiffStatLabel
                      additions={file.additions}
                      deletions={file.deletions}
                      layout="inline"
                      className="shrink-0 text-[11px] tracking-normal"
                    />

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={`Copy path ${file.path}`}
                        title={`Copy path ${file.path}`}
                        onClick={() => copyPath(file.path)}
                        className="flex size-6 items-center justify-center rounded-md text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        {copiedPath === file.path ? (
                          <Check aria-hidden="true" className="size-3.5 text-teal-ink" />
                        ) : (
                          <Copy aria-hidden="true" className="size-3.5" />
                        )}
                      </button>

                      {source === 'run' ? (
                        <>
                          {snapshot && onInspectHistorical && (
                            <button
                              type="button"
                              title="View read-only run snapshot"
                              onClick={() =>
                                onInspectHistorical({
                                  path: file.path,
                                  revisionLabel: `Run ${runTarget?.runId.slice(0, 8) ?? ''}`,
                                  text: snapshot.after,
                                  line: firstChangedLine,
                                })
                              }
                              className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tracking-normal text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                            >
                              <Eye aria-hidden="true" className="size-3.5" />
                              <span className="sr-only @[560px]/review:not-sr-only">
                                View snapshot
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            title="Opens the live working copy (may differ from this immutable run snapshot)"
                            onClick={() => onEditFile(file.path, firstChangedLine)}
                            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tracking-normal text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                          >
                            <Pencil aria-hidden="true" className="size-3.5" />
                            <span className="sr-only @[560px]/review:not-sr-only">
                              Edit current file
                            </span>
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            title={`Edit ${file.path}`}
                            onClick={() => onEditFile(file.path, firstChangedLine)}
                            className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tracking-normal text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                          >
                            <Pencil aria-hidden="true" className="size-3.5" />
                            <span className="sr-only @[520px]/review:not-sr-only">
                              Edit file
                            </span>
                          </button>
                          {source === 'working' && (
                            <>
                              <button
                                type="button"
                                title={`Stage ${file.path}`}
                                onClick={() => void handleStage(file.path)}
                                disabled={readOnly}
                                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tracking-normal text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                              >
                                <Plus aria-hidden="true" className="size-3.5" />
                                <span className="sr-only @[580px]/review:not-sr-only">
                                  Stage
                                </span>
                              </button>
                              <button
                                type="button"
                                aria-label={`Discard changes in ${file.path}`}
                                title={`Discard changes in ${file.path}`}
                                onClick={() => void handleDiscard(file.path)}
                                disabled={readOnly}
                                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tracking-normal text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                              >
                                <Undo2 aria-hidden="true" className="size-3.5" />
                                <span className="sr-only @[640px]/review:not-sr-only">
                                  Discard
                                </span>
                              </button>
                            </>
                          )}
                          {source === 'staged' && (
                            <button
                              type="button"
                              title={`Unstage ${file.path}`}
                              onClick={() => void handleUnstage(file.path)}
                                disabled={readOnly}
                              className="flex h-6 items-center gap-1 rounded-md px-1.5 text-xs tracking-normal text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                            >
                              <Minus aria-hidden="true" className="size-3.5" />
                              <span className="sr-only @[580px]/review:not-sr-only">
                                Unstage
                              </span>
                            </button>
                          )}
                        </>
                      )}

                      {isPrimary && refreshControl}
                    </div>
                  </header>

                  {!isCollapsed && (
                    <div className="overflow-x-auto font-mono text-xs leading-5 tracking-normal">
                      {file.binary ? (
                        <p className="p-3 font-sans text-ink-muted">
                          Binary file changed; diff preview unavailable.
                        </p>
                      ) : (
                        file.hunks.map((hunk, hunkIdx) => {
                          const range = readOnly ? null : changedRange(hunk)
                          return (
                          <div
                            key={`${file.key}-hunk-${hunkIdx}`}
                            className={cn(
                              'group/hunk relative',
                              hunkIdx > 0 && 'border-t border-separator/40',
                            )}
                          >
                            {/* Selecting text needs a pointer; this does not. */}
                            {range && (
                              <button
                                type="button"
                                aria-label={`Quote change at ${file.path} ${
                                  range.startLine === range.endLine
                                    ? `line ${range.startLine}`
                                    : `lines ${range.startLine} to ${range.endLine}`
                                }`}
                                title="Quote this change in the chat"
                                onClick={() => quoteHunkToChat(file, range)}
                                className="absolute end-1 top-0.5 z-[1] flex size-6 items-center justify-center rounded-md border border-separator bg-sheet text-ink-muted opacity-0 outline-none transition-opacity group-hover/hunk:opacity-100 hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus motion-reduce:transition-none pointer-coarse:opacity-100"
                              >
                                <Quote aria-hidden="true" className="size-3.5" />
                              </button>
                            )}
                            <div
                              role="list"
                              aria-label={`Diff lines for ${file.path}`}
                            >
                              {hunk.lines.map((line, lineIdx) => {
                                const num =
                                  line.kind === 'delete'
                                    ? line.oldLineNumber
                                    : (line.newLineNumber ?? line.oldLineNumber)
                                return (
                                  <div
                                    key={lineIdx}
                                    role="listitem"
                                    data-diff-line={num ?? undefined}
                                    data-diff-side={
                                      line.kind === 'delete'
                                        ? 'deletions'
                                        : 'additions'
                                    }
                                    className={cn(
                                      'flex w-full items-baseline gap-1.5 px-1.5 py-px hover:bg-hover/60',
                                      line.kind === 'add' &&
                                        'bg-teal-container/50 text-ink',
                                      line.kind === 'delete' &&
                                        'bg-error-container/50 text-ink',
                                    )}
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="w-[3ch] shrink-0 select-none text-right text-ink-faint tabular-nums"
                                    >
                                      {line.oldLineNumber ?? ''}
                                    </span>
                                    <span
                                      aria-hidden="true"
                                      className="w-[3ch] shrink-0 select-none text-right text-ink-faint tabular-nums"
                                    >
                                      {line.newLineNumber ?? ''}
                                    </span>
                                    <span
                                      aria-label={
                                        line.kind === 'add'
                                          ? 'Added line'
                                          : line.kind === 'delete'
                                            ? 'Removed line'
                                            : 'Context line'
                                      }
                                      className={cn(
                                        'w-2.5 shrink-0 select-none font-bold',
                                        line.kind === 'add' && 'text-teal-ink',
                                        line.kind === 'delete' &&
                                          'text-error-ink',
                                        line.kind === 'context' &&
                                          'text-ink-faint',
                                      )}
                                    >
                                      {line.kind === 'add'
                                        ? '+'
                                        : line.kind === 'delete'
                                          ? '-'
                                          : ' '}
                                    </span>
                                    <span className="min-w-0 flex-1 select-text whitespace-pre">
                                      {line.content}
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                          )
                        })
                      )}
                    </div>
                  )}
                </article>
              )
                })}
              </Fragment>
            ))}
          </div>
        </div>
      </div>
      {floatingToolbar}
    </section>
  )
}
