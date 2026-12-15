// SOURCING: translated from pingdotgg/t3code@faa1e25734893046e25bd2838e74dbc9857e4075
// apps/web/src/reviewCommentContext.ts (MIT License, Copyright (c) 2026 T3 Tools Inc.;
// see docs/plans/theorem-code-1.0/LICENSE-T3CODE and LEDGER.md row C03).
// Adapted to Theorem native ComposerReference / TheoremContextReference types with
// explicit source identity, rename/edit staleness detection, and per-draft isolation.
import type { TheoremContextReference } from '@theoremharness/sdk'
import { create } from 'zustand'
import type { ComposerReference } from '@/components/chat/composer-references'
import type { DelegationReference } from '@/lib/theorem/delegations'

export type ReviewSourceIdentity =
  | {
      readonly kind: 'working'
      readonly workspaceId: string
      readonly revision?: string
    }
  | {
      readonly kind: 'staged'
      readonly workspaceId: string
      readonly indexTree?: string
    }
  | {
      readonly kind: 'branch'
      readonly workspaceId: string
      readonly baseRef: string
      readonly baseCommit?: string
    }
  | {
      readonly kind: 'run'
      readonly workspaceId: string
      readonly runId: string
      readonly delegationId: string
    }
  | {
      readonly kind: 'file'
      readonly workspaceId: string
      readonly revision?: string
    }

export type ReviewCommentSide = 'additions' | 'deletions' | 'file'

export interface ReviewCommentStaleness {
  readonly reason: 'renamed' | 'modified' | 'deleted' | 'source-changed'
  readonly detail: string
}

export interface ReviewFeedbackItem {
  readonly id: string
  readonly draftKey: string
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
  switch (source.kind) {
    case 'working':
      return `working:${source.workspaceId}:${source.revision ?? ''}`
    case 'staged':
      return `staged:${source.workspaceId}:${source.indexTree ?? ''}`
    case 'branch':
      return `branch:${source.workspaceId}:${source.baseRef}:${source.baseCommit ?? ''}`
    case 'run':
      return `run:${source.workspaceId}:${source.runId}:${source.delegationId}`
    case 'file':
      return `file:${source.workspaceId}:${source.revision ?? ''}`
  }
}

/** Deterministic fast digest for detecting whether the reviewed slice drifted. */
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
  source: ReviewSourceIdentity
  filePath: string
  startLine: number
  endLine: number
  side: ReviewCommentSide
  text: string
  excerpt: string
  snapshotHash?: string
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
  return {
    id,
    draftKey: input.draftKey,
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
    createdAt: Date.now(),
  }
}

export interface LiveSourceSnapshot {
  readonly files: ReadonlyMap<
    string,
    { readonly snapshotHash: string; readonly renamedFrom?: string }
  >
}

/**
 * Checks collected feedback items against current source snapshots.
 * Explicitly marks items stale if their file was renamed, deleted, or modified;
 * NEVER silently retargets an item to a different path or content (CODE-04, AC-09).
 */
export function reconcileFeedbackStaleness(
  items: readonly ReviewFeedbackItem[],
  sourceKind: ReviewSourceIdentity['kind'],
  workspaceId: string,
  live: LiveSourceSnapshot,
): ReviewFeedbackItem[] {
  // Build reverse map from old path -> new path for rename detection.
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
    item.source.kind === 'branch'
      ? (item.source.baseCommit ?? item.source.baseRef)
      : item.source.kind === 'staged'
        ? (item.source.indexTree ?? 'staged')
        : (item.source.revision ?? item.snapshotHash)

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

interface ReviewFeedbackState {
  byDraft: Readonly<Record<string, readonly ReviewFeedbackItem[]>>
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
  byDraft: {},
  add: (item) =>
    set((state) => {
      const existing = state.byDraft[item.draftKey] ?? []
      return {
        byDraft: {
          ...state.byDraft,
          [item.draftKey]: [...existing, item],
        },
      }
    }),
  remove: (draftKey, id) =>
    set((state) => {
      const existing = state.byDraft[draftKey]
      if (!existing) return {}
      return {
        byDraft: {
          ...state.byDraft,
          [draftKey]: existing.filter((item) => item.id !== id),
        },
      }
    }),
  clearDraft: (draftKey) =>
    set((state) => {
      const { [draftKey]: _, ...rest } = state.byDraft
      return { byDraft: rest }
    }),
  forDraft: (draftKey) => get().byDraft[draftKey] ?? [],
  reconcile: (draftKey, sourceKind, workspaceId, live) =>
    set((state) => {
      const existing = state.byDraft[draftKey]
      if (!existing?.length) return {}
      return {
        byDraft: {
          ...state.byDraft,
          [draftKey]: reconcileFeedbackStaleness(
            existing,
            sourceKind,
            workspaceId,
            live,
          ),
        },
      }
    }),
}))
