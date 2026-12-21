// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/reviewCommentContext.ts (MIT License, Copyright (c) 2026 T3 Tools Inc.;
// see docs/plans/theorem-code-1.0/LICENSE-T3CODE and LEDGER.md row C03).
// Adapted to Theorem native ComposerReference / TheoremContextReference types with
// explicit source identity, durable owner- and worktree-scoped local persistence
// (BS-006, BS-008, BS-009, V1-07, V1-12, V1-13, V1-15), rename/edit/line-digest
// staleness detection, and non-destructive storage-failure handling.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { create } from 'zustand'
import type { ComposerReference } from '@/components/chat/composer-references'
import type { DelegationReference } from '@/lib/theorem/delegations'

export const REVIEW_DRAFTS_STORAGE_PREFIX = 'theorem:review-feedback:v1'

export interface ReviewDraftScopeKey {
  readonly accountId: string
  readonly projectId: string
  readonly repoId: string
  readonly worktreeRoot: string
  readonly draftId: string
}

/**
 * Deterministic key distinguishing two worktrees with identical basename and
 * HEAD under different parents, as well as distinct accounts, projects, and drafts.
 */
export function scopedReviewDraftKey(scope: ReviewDraftScopeKey): string {
  return [
    encodeURIComponent(scope.accountId),
    encodeURIComponent(scope.projectId),
    encodeURIComponent(scope.repoId),
    encodeURIComponent(scope.worktreeRoot),
    encodeURIComponent(scope.draftId),
  ].join('|')
}

export type ReviewSourceIdentity =
  | {
      readonly kind: 'working'
      readonly workspaceId: string
      readonly revision?: string
      readonly repoId?: string
      readonly worktreeRoot?: string
      readonly headOid?: string
    }
  | {
      readonly kind: 'staged'
      readonly workspaceId: string
      readonly indexTree?: string
      readonly repoId?: string
      readonly worktreeRoot?: string
      readonly headOid?: string
    }
  | {
      readonly kind: 'branch'
      readonly workspaceId: string
      readonly baseRef: string
      readonly baseCommit?: string
      readonly repoId?: string
      readonly worktreeRoot?: string
      readonly headOid?: string
    }
  | {
      readonly kind: 'run'
      readonly workspaceId: string
      readonly runId: string
      readonly delegationId: string
      readonly repoId?: string
      readonly worktreeRoot?: string
      readonly headOid?: string
    }
  | {
      readonly kind: 'file'
      readonly workspaceId: string
      readonly revision?: string
      readonly repoId?: string
      readonly worktreeRoot?: string
      readonly headOid?: string
    }

export type ReviewCommentSide = 'additions' | 'deletions' | 'file'

export interface ReviewCommentStaleness {
  readonly reason: 'renamed' | 'modified' | 'deleted' | 'source-changed'
  readonly detail: string
}

export interface ReviewFeedbackItem {
  readonly id: string
  readonly draftKey: string
  readonly accountId?: string
  readonly projectId?: string
  readonly repoId?: string
  readonly worktreeRoot?: string
  readonly headOid?: string
  readonly source: ReviewSourceIdentity
  readonly sourceLabel: string
  readonly filePath: string
  readonly startLine: number
  readonly endLine: number
  readonly side: ReviewCommentSide
  readonly rangeLabel: string
  readonly text: string
  readonly excerpt: string
  readonly fenceLanguage: string
  readonly snapshotHash: string
  /** Exact digest of the anchored line(s) so edits visibly mark the anchor stale. */
  readonly lineContentDigest: string
  readonly createdAt: number
  readonly stale?: ReviewCommentStaleness
}

export function inferFenceLanguage(filePath: string): string {
  const normalized = filePath.replaceAll('\\', '/')
  const fileName = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
  const dot = fileName.lastIndexOf('.')
  if (dot > 0 && dot < fileName.length - 1) return fileName.slice(dot + 1)
  if (fileName.startsWith('.') && fileName.length > 1) return fileName.slice(1)
  return 'text'
}

export function formatReviewFence(language: string, contents: string): string {
  const longestRun = Math.max(
    0,
    ...Array.from(contents.matchAll(/`+/g), (match) => match[0].length),
  )
  const fence = '`'.repeat(Math.max(3, longestRun + 1))
  return [`${fence}${language}`, contents.trimEnd(), fence].join('\n')
}

export function reviewSourceLabel(source: ReviewSourceIdentity): string {
  switch (source.kind) {
    case 'working':
      return 'Working tree'
    case 'staged':
      return 'Staged'
    case 'branch':
      return `Branch vs ${source.baseRef}`
    case 'run':
      return `Run ${source.runId.slice(0, 8)}`
    case 'file':
      return source.revision ? `File (${source.revision})` : 'File'
  }
}

export function reviewSourceKey(source: ReviewSourceIdentity): string {
  const wt = source.worktreeRoot ? `:${source.worktreeRoot}` : ''
  switch (source.kind) {
    case 'working':
      return `working:${source.workspaceId}${wt}:${source.headOid ?? source.revision ?? ''}`
    case 'staged':
      return `staged:${source.workspaceId}${wt}:${source.indexTree ?? ''}`
    case 'branch':
      return `branch:${source.workspaceId}${wt}:${source.baseRef}:${source.baseCommit ?? ''}`
    case 'run':
      return `run:${source.workspaceId}${wt}:${source.runId}:${source.delegationId}`
    case 'file':
      return `file:${source.workspaceId}${wt}:${source.headOid ?? source.revision ?? ''}`
  }
}

/** Deterministic fast digest for detecting whether the reviewed slice or anchored line drifted. */
export function snapshotDigest(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `fnv1a:${(hash >>> 0).toString(16).padStart(8, '0')}:${text.length}`
}

export function buildReviewFeedbackItem(input: {
  id?: string
  draftKey: string
  accountId?: string
  projectId?: string
  repoId?: string
  worktreeRoot?: string
  headOid?: string
  source: ReviewSourceIdentity
  filePath: string
  startLine: number
  endLine: number
  side: ReviewCommentSide
  text: string
  excerpt: string
  snapshotHash?: string
  lineContentDigest?: string
}): ReviewFeedbackItem {
  const startLine = Math.max(1, Math.min(input.startLine, input.endLine))
  const endLine = Math.max(startLine, Math.max(input.startLine, input.endLine))
  const prefix =
    input.side === 'additions'
      ? '+'
      : input.side === 'deletions'
        ? '-'
        : 'L'
  const rangeLabel =
    startLine === endLine
      ? `${prefix}${startLine}`
      : `${prefix}${startLine}–${prefix}${endLine}`
  const id =
    input.id ??
    `rf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const resolvedHeadOid =
    input.headOid ??
    input.source.headOid ??
    (input.source.kind === 'working' || input.source.kind === 'file'
      ? input.source.revision
      : undefined)
  return {
    id,
    draftKey: input.draftKey,
    ...(input.accountId !== undefined ? { accountId: input.accountId } : {}),
    ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
    ...(input.repoId ?? input.source.repoId
      ? { repoId: input.repoId ?? input.source.repoId }
      : {}),
    ...(input.worktreeRoot ?? input.source.worktreeRoot
      ? { worktreeRoot: input.worktreeRoot ?? input.source.worktreeRoot }
      : {}),
    ...(resolvedHeadOid ? { headOid: resolvedHeadOid } : {}),
    source: input.source,
    sourceLabel: reviewSourceLabel(input.source),
    filePath: input.filePath,
    startLine,
    endLine,
    side: input.side,
    rangeLabel,
    text: input.text.trim(),
    excerpt: input.excerpt,
    fenceLanguage:
      input.side === 'file' ? inferFenceLanguage(input.filePath) : 'diff',
    snapshotHash: input.snapshotHash ?? snapshotDigest(input.excerpt),
    lineContentDigest: input.lineContentDigest ?? snapshotDigest(input.excerpt),
    createdAt: Date.now(),
  }
}

export interface LiveSourceSnapshot {
  readonly worktreeRoot?: string
  readonly headOid?: string
  readonly files: ReadonlyMap<
    string,
    {
      readonly snapshotHash: string
      readonly renamedFrom?: string
      /** Optional line-level content map (1-based line -> text) for exact anchor validation. */
      readonly linesByNumber?: ReadonlyMap<number, string>
    }
  >
}

/**
 * Checks collected feedback items against current source snapshots.
 * Explicitly marks items stale if their file was renamed, deleted, or modified,
 * or if the anchored line content changed; NEVER silently retargets an item to
 * a different path, worktree, or line (CODE-04, AC-09, BS-006, BS-009).
 */
export function reconcileFeedbackStaleness(
  items: readonly ReviewFeedbackItem[],
  sourceKind: ReviewSourceIdentity['kind'],
  workspaceId: string,
  live: LiveSourceSnapshot,
): ReviewFeedbackItem[] {
  const renamedTo = new Map<string, string>()
  for (const [newPath, info] of live.files.entries()) {
    if (info.renamedFrom) renamedTo.set(info.renamedFrom, newPath)
  }

  return items.map((item) => {
    if (
      item.source.workspaceId !== workspaceId ||
      item.source.kind !== sourceKind
    ) {
      return item
    }
    // Distinct worktrees with identical basename & HEAD must never collide.
    const itemWt = item.worktreeRoot ?? item.source.worktreeRoot
    if (itemWt && live.worktreeRoot && itemWt !== live.worktreeRoot) {
      return item
    }
    // Immutable run/delegation snapshots retain their identity and do not drift.
    if (item.source.kind === 'run') return item

    const renamed = renamedTo.get(item.filePath)
    if (renamed) {
      return {
        ...item,
        stale: {
          reason: 'renamed',
          detail: `${item.filePath} was renamed to ${renamed}; review before attaching.`,
        },
      }
    }
    const current = live.files.get(item.filePath)
    if (!current) {
      return {
        ...item,
        stale: {
          reason: 'deleted',
          detail: `${item.filePath} is no longer present in ${item.sourceLabel}.`,
        },
      }
    }
    if (current.linesByNumber && item.lineContentDigest) {
      const sliceLines: string[] = []
      for (let ln = item.startLine; ln <= item.endLine; ln += 1) {
        const lineText = current.linesByNumber.get(ln)
        if (lineText !== undefined) sliceLines.push(lineText)
      }
      if (sliceLines.length === 0) {
        return {
          ...item,
          stale: {
            reason: 'modified',
            detail: `Anchored lines ${item.rangeLabel} in ${item.filePath} no longer exist; anchor was not silently moved.`,
          },
        }
      }
      const currentLineDigest = snapshotDigest(sliceLines.join('\n'))
      if (currentLineDigest !== item.lineContentDigest) {
        return {
          ...item,
          stale: {
            reason: 'modified',
            detail: `Anchored content at ${item.filePath}:${item.rangeLabel} changed; anchor marked stale without moving.`,
          },
        }
      }
    }
    if (current.snapshotHash !== item.snapshotHash) {
      return {
        ...item,
        stale: {
          reason: 'modified',
          detail: `${item.filePath} changed since this selection was captured.`,
        },
      }
    }
    if (!item.stale) return item
    const { stale: _, ...fresh } = item
    return fresh
  })
}

/**
 * Converts a review feedback item into a typed Theorem ComposerReference that
 * carries exact resource, line range, source identity, and optional user note.
 */
export function toComposerReference(
  item: ReviewFeedbackItem,
): ComposerReference {
  const shortName = item.filePath.split('/').at(-1) || item.filePath
  const label = `${shortName}:${item.rangeLabel} (${item.sourceLabel})`
  const range = {
    start: { line: item.startLine - 1, character: 0 },
    end: { line: item.endLine, character: 0 },
    unit: 'utf16' as const,
  }
  const snippet = item.text
    ? `${item.text}\n\n${formatReviewFence(item.fenceLanguage, item.excerpt)}`
    : formatReviewFence(item.fenceLanguage, item.excerpt)

  if (item.source.kind === 'run') {
    const ref: DelegationReference = {
      location: {
        resource: {
          kind: 'delegation-change',
          runId: item.source.runId,
          delegationId: item.source.delegationId,
          side: item.side === 'deletions' ? 'before' : 'after',
          path: item.filePath,
        },
        range,
      },
      label: item.text ? `${label} — ${item.text}` : label,
      excerpt: snippet,
    }
    return ref
  }

  const revision =
    item.headOid ??
    (item.source.kind === 'branch'
      ? (item.source.baseCommit ?? item.source.baseRef)
      : item.source.kind === 'staged'
        ? (item.source.indexTree ?? 'staged')
        : (item.source.revision ?? item.snapshotHash))

  const ref: TheoremContextReference = {
    location: {
      resource: {
        kind: 'file',
        workspaceId: item.source.workspaceId,
        path: item.filePath,
      },
      range,
      ...(revision ? { revision } : {}),
    },
    label,
    excerpt: snippet,
  }
  return ref
}

export interface DurableStorageAdapter {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

let storageOverride: DurableStorageAdapter | null = null

/** Test seam for injecting a custom or fault-injecting Storage adapter (V1-12 control). */
export function setReviewDraftStorage(
  storage: DurableStorageAdapter | null,
): void {
  storageOverride = storage
}

function getStorage(): DurableStorageAdapter | null {
  if (storageOverride) return storageOverride
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage
  }
  return null
}

function storageKeyForAccount(accountId = 'default'): string {
  return `${REVIEW_DRAFTS_STORAGE_PREFIX}:${encodeURIComponent(accountId)}`
}

function readStoredDrafts(
  accountId = 'default',
): Readonly<Record<string, readonly ReviewFeedbackItem[]>> {
  const storage = getStorage()
  if (!storage) return {}
  try {
    const raw = storage.getItem(storageKeyForAccount(accountId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    return parsed as Readonly<Record<string, readonly ReviewFeedbackItem[]>>
  } catch {
    return {}
  }
}

function writeStoredDrafts(
  byDraft: Readonly<Record<string, readonly ReviewFeedbackItem[]>>,
  accountId = 'default',
): string | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    storage.setItem(storageKeyForAccount(accountId), JSON.stringify(byDraft))
    return null
  } catch (err: unknown) {
    return err instanceof Error
      ? `Draft saved in memory only (local storage write failed: ${err.message}).`
      : 'Draft saved in memory only (local storage write failed).'
  }
}

interface ReviewFeedbackState {
  activeAccountId: string
  byDraft: Readonly<Record<string, readonly ReviewFeedbackItem[]>>
  storageError: string | null
  /** Hydrates drafts for a specific local device/browser profile & account. */
  hydrateForAccount: (accountId: string) => void
  /** Persists current in-memory drafts explicitly (used as swap checkpoint). */
  checkpointToStorage: () => { ok: true } | { ok: false; error: string }
  clearStorageError: () => void
  add: (item: ReviewFeedbackItem) => void
  remove: (draftKey: string, id: string) => void
  clearDraft: (draftKey: string) => void
  forDraft: (draftKey: string) => readonly ReviewFeedbackItem[]
  reconcile: (
    draftKey: string,
    sourceKind: ReviewSourceIdentity['kind'],
    workspaceId: string,
    live: LiveSourceSnapshot,
  ) => void
}

export const useReviewFeedback = create<ReviewFeedbackState>()((set, get) => ({
  activeAccountId: 'default',
  byDraft: readStoredDrafts('default'),
  storageError: null,

  hydrateForAccount: (accountId) =>
    set({
      activeAccountId: accountId,
      byDraft: readStoredDrafts(accountId),
      storageError: null,
    }),

  checkpointToStorage: () => {
    const { byDraft, activeAccountId } = get()
    const error = writeStoredDrafts(byDraft, activeAccountId)
    if (error) {
      set({ storageError: error })
      return { ok: false, error }
    }
    set({ storageError: null })
    return { ok: true }
  },

  clearStorageError: () => set({ storageError: null }),

  add: (item) =>
    set((state) => {
      const accountId = item.accountId ?? state.activeAccountId
      const baseByDraft =
        accountId === state.activeAccountId
          ? state.byDraft
          : readStoredDrafts(accountId)
      const existing = baseByDraft[item.draftKey] ?? []
      const nextByDraft = {
        ...baseByDraft,
        [item.draftKey]: [...existing, item],
      }
      const storageError = writeStoredDrafts(nextByDraft, accountId)
      return {
        activeAccountId: accountId,
        byDraft: nextByDraft,
        storageError,
      }
    }),

  remove: (draftKey, id) =>
    set((state) => {
      const existing = state.byDraft[draftKey]
      if (!existing) return {}
      const nextByDraft = {
        ...state.byDraft,
        [draftKey]: existing.filter((item) => item.id !== id),
      }
      const storageError = writeStoredDrafts(nextByDraft, state.activeAccountId)
      return { byDraft: nextByDraft, storageError }
    }),

  clearDraft: (draftKey) =>
    set((state) => {
      const { [draftKey]: _, ...rest } = state.byDraft
      const storageError = writeStoredDrafts(rest, state.activeAccountId)
      return { byDraft: rest, storageError }
    }),

  forDraft: (draftKey) => get().byDraft[draftKey] ?? [],

  reconcile: (draftKey, sourceKind, workspaceId, live) =>
    set((state) => {
      const existing = state.byDraft[draftKey]
      if (!existing?.length) return {}
      const nextByDraft = {
        ...state.byDraft,
        [draftKey]: reconcileFeedbackStaleness(
          existing,
          sourceKind,
          workspaceId,
          live,
        ),
      }
      const storageError = writeStoredDrafts(nextByDraft, state.activeAccountId)
      return { byDraft: nextByDraft, storageError }
    }),
}))
