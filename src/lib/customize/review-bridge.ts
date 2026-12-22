// SOURCING: scoped read-only Review/SCM bridge host & zero-effect preview sandbox
// (v1-wire-contract.md §3.2–3.3, V1-04, V1-07, V1-08, V1-09, V1-10, BS-005, BS-007, BS-011).
import { canonicalJson } from '@/lib/blocks/artifact-runtime'
import { sha256Hex } from './contracts'
import type { ComposerReference } from '@/components/chat/composer-references'
import type { ParsedDiffFile } from '@/components/code/unified-diff-parser'
import { parseUnifiedDiff } from '@/components/code/unified-diff-parser'
import type { Scm } from '@/lib/workbench/scm/scm'

export type ReviewSourceKindWire = 'working' | 'staged' | 'branch' | 'run'

export interface ScopedReviewLine {
  readonly kind: 'context' | 'add' | 'del'
  readonly oldLine?: number
  readonly newLine?: number
  readonly text: string
}

export interface ScopedReviewHunk {
  readonly oldStart: number
  readonly oldLines: number
  readonly newStart: number
  readonly newLines: number
  readonly lines: readonly ScopedReviewLine[]
}

export interface ScopedReviewFile {
  readonly path: string
  readonly status: 'added' | 'modified' | 'deleted' | 'renamed'
  readonly additions: number
  readonly deletions: number
  readonly hunks: readonly ScopedReviewHunk[]
}

export interface ScopedReviewProjection {
  readonly projectId: string
  readonly workspaceId: string
  readonly repoId: string
  readonly worktreeId: string
  readonly headOid: string
  readonly sourceKind: ReviewSourceKindWire
  readonly attribution: {
    readonly attributed: boolean
    readonly runId?: string
  } | null
  readonly files: readonly ScopedReviewFile[]
}

export type ReviewBridgeOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly code:
        | 'access_revoked'
        | 'permission_denied'
        | 'preview_isolated'
        | 'request_id_payload_mismatch'
        | 'invalid_path'
        | 'unavailable'
        | 'scm_error'
      readonly message: string
      readonly simulated?: boolean
    }

export interface AttachReferenceRequest {
  readonly requestId: string
  readonly targetDraftId: string
  readonly path: string
  readonly startLine: number
  readonly endLine: number
  readonly side: 'additions' | 'deletions' | 'file'
  readonly snippet: string
  readonly headOid?: string
}

export interface AttachReferenceReceipt {
  readonly requestId: string
  readonly payloadDigest: string
  readonly targetDraftId: string
  readonly deduplicated: boolean
  readonly attached: boolean
  readonly simulated?: boolean
}

export interface PreviewJournalEntry {
  readonly timestamp: number
  readonly action: string
  readonly blocked: boolean
  readonly simulated: boolean
  readonly reason: string
  readonly detail?: Record<string, unknown>
}

export const FORBIDDEN_GUEST_ACTIONS = [
  'stage',
  'unstage',
  'discard',
  'commit',
  'writeFile',
  'sendChat',
  'publishTeamRule',
  'startJob',
  'externalFetch',
  'mutateLayout',
  'bindingSet',
] as const

export type ForbiddenGuestAction = (typeof FORBIDDEN_GUEST_ACTIONS)[number]

export interface ReviewBridgeHost {
  refresh: (params?: {
    sourceKind?: ReviewSourceKindWire
    baseRef?: string
  }) => Promise<ReviewBridgeOutcome<ScopedReviewProjection>>
  showDiff: (params?: {
    sourceKind?: ReviewSourceKindWire
    baseRef?: string
    runId?: string
  }) => Promise<ReviewBridgeOutcome<ScopedReviewProjection>>
  selectFile: (params: {
    path: string
    line?: number
  }) => Promise<
    ReviewBridgeOutcome<{
      workspaceId: string
      worktreeId: string
      path: string
      line?: number
    }>
  >
  openLine: (params: {
    path: string
    line: number
  }) => Promise<
    ReviewBridgeOutcome<{
      workspaceId: string
      worktreeId: string
      path: string
      line: number
    }>
  >
  inspectHistorical: (params: {
    path: string
    line?: number
    revision?: string
  }) => Promise<
    ReviewBridgeOutcome<{
      path: string
      revisionLabel: string
      readOnly: true
      line?: number
    }>
  >
  attachReference: (
    params: AttachReferenceRequest,
  ) => Promise<ReviewBridgeOutcome<AttachReferenceReceipt>>
  forbidden: (
    action: string,
    detail?: Record<string, unknown>,
  ) => Promise<ReviewBridgeOutcome<never>>
}

/** Validates a repository-relative path preserving spaces and Unicode while rejecting traversal. */
export function isSafeRepoRelativePath(path: string): boolean {
  if (
    !path ||
    path.startsWith('/') ||
    path.includes('\0') ||
    path.includes('\\')
  ) {
    return false
  }
  const segments = path.split('/')
  return segments.every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

function normalizeFileStatus(
  status: ParsedDiffFile['status'],
): ScopedReviewFile['status'] {
  if (status === 'added' || status === 'deleted' || status === 'renamed') {
    return status
  }
  return 'modified'
}

/**
 * Strict data-minimization projection (V1-09): copies ONLY allowlisted checkout
 * fields onto fresh objects so unauthorized fields, tokens, other worktrees,
 * and canary markers can NEVER cross the host->guest bridge.
 */
export function projectAuthorizedReview(input: {
  projectId: string
  workspaceId: string
  repoId: string
  worktreeId: string
  headOid: string
  sourceKind: ReviewSourceKindWire
  attribution: { attributed: boolean; runId?: string } | null
  files: readonly ParsedDiffFile[]
}): ScopedReviewProjection {
  const projectedFiles: ScopedReviewFile[] = []
  for (const file of input.files) {
    if (!isSafeRepoRelativePath(file.path)) continue
    const hunks: ScopedReviewHunk[] = file.hunks.map((hunk) => ({
      oldStart: hunk.oldStart,
      oldLines: hunk.oldCount,
      newStart: hunk.newStart,
      newLines: hunk.newCount,
      lines: hunk.lines.map((line) => {
        const kind: ScopedReviewLine['kind'] =
          line.kind === 'add'
            ? 'add'
            : line.kind === 'delete'
              ? 'del'
              : 'context'
        return {
          kind,
          ...(line.oldLineNumber !== null
            ? { oldLine: line.oldLineNumber }
            : {}),
          ...(line.newLineNumber !== null
            ? { newLine: line.newLineNumber }
            : {}),
          text: String(line.content),
        }
      }),
    }))
    projectedFiles.push({
      path: String(file.path),
      status: normalizeFileStatus(file.status),
      additions: Number(file.additions) || 0,
      deletions: Number(file.deletions) || 0,
      hunks,
    })
  }
  return {
    projectId: String(input.projectId),
    workspaceId: String(input.workspaceId),
    repoId: String(input.repoId),
    worktreeId: String(input.worktreeId),
    headOid: String(input.headOid),
    sourceKind: input.sourceKind,
    attribution: input.attribution
      ? {
          attributed: Boolean(input.attribution.attributed),
          ...(input.attribution.runId !== undefined
            ? { runId: String(input.attribution.runId) }
            : {}),
        }
      : null,
    files: projectedFiles,
  }
}

export interface ScopedReviewBridgeConfig {
  readonly projectId: string
  readonly workspaceId: string
  readonly repoId: string
  readonly worktreeId: string
  readonly scm?: Scm
  /** Optional direct read provider (used when SCM projection is already loaded or in tests). */
  readonly loadProjection?: (params: {
    sourceKind: ReviewSourceKindWire
    baseRef?: string
    runId?: string
  }) => Promise<ScopedReviewProjection>
  /** Live authorization check invoked before AND after every read/delivery (V1-10, BS-011). */
  readonly checkReadAccess?: () => Promise<
    | { authorized: true }
    | { authorized: false; status?: 401 | 403; reason: string }
  >
  readonly onAccessRevoked?: (reason: string) => void
  readonly onSelectFile?: (target: {
    workspaceId: string
    worktreeId: string
    path: string
    line?: number
  }) => void
  readonly onOpenLine?: (target: {
    workspaceId: string
    worktreeId: string
    path: string
    line: number
  }) => void
  readonly loadHistoricalBytes?: (params: {
    path: string
    revision?: string
  }) => Promise<
    | { ok: true; revisionLabel: string; text: string }
    | { ok: false; reason: string }
  >
  readonly onInspectHistorical?: (input: {
    path: string
    revisionLabel: string
    text: string
    line?: number
  }) => void
  readonly onAttachToDraft?: (
    targetDraftId: string,
    reference: ComposerReference,
  ) => void
  /**
   * Set by a host that runs authored code. The attach then lands in this
   * draft whatever the guest named, and must quote lines of a diff this bridge
   * served.
   */
  readonly attachDraft?: () => string
  /** Called after a real non-preview `refresh` succeeds, for `last_working` promotion. */
  readonly onVerifiedRefresh?: (projection: ScopedReviewProjection) => void
  /**
   * When true, ALL mutating or cross-panel effects are intercepted before any
   * owner store or network call and recorded in `previewJournal` (`ownerEffectCount === 0`).
   */
  readonly previewMode?: boolean
  readonly previewJournal?: PreviewJournalEntry[]
  readonly onPreviewJournalEntry?: (entry: PreviewJournalEntry) => void
  readonly auditLog?: PreviewJournalEntry[]
}

export interface ScopedReviewBridgeController {
  readonly host: ReviewBridgeHost
  readonly previewJournal: readonly PreviewJournalEntry[]
  readonly auditLog: readonly PreviewJournalEntry[]
  /** Immediately fences all in-flight responses as revoked (V1-10 / BS-011). */
  revokeAccess: (reason?: string) => void
  isRevoked: () => boolean
  /** Clears session-local caches without touching durable owner stores. */
  dispose: () => void
}

function isAuthError(error: unknown): { revoked: boolean; reason: string } {
  if (!error || typeof error !== 'object') {
    return { revoked: false, reason: String(error) }
  }
  const rec = error as {
    status?: unknown
    statusCode?: unknown
    code?: unknown
    message?: unknown
    reason?: unknown
  }
  const status =
    typeof rec.status === 'number'
      ? rec.status
      : typeof rec.statusCode === 'number'
        ? rec.statusCode
        : undefined
  const detail =
    typeof rec.message === 'string' && rec.message
      ? rec.message
      : typeof rec.reason === 'string' && rec.reason
        ? rec.reason
        : undefined
  if (
    status === 401 ||
    status === 403 ||
    rec.code === 'unauthorized' ||
    rec.code === 'signed_out' ||
    rec.code === 'forbidden' ||
    rec.code === 'access_revoked'
  ) {
    return {
      revoked: true,
      reason:
        detail ??
        `Read access revoked (${status ?? String(rec.code)}). Reauthorize to inspect this checkout.`,
    }
  }
  return {
    revoked: false,
    reason: detail ?? String(error),
  }
}

/** Whether the quoted snippet is exactly these lines of this file's diff. */
function quotesDiff(
  files: readonly ScopedReviewFile[],
  quote: AttachReferenceRequest,
): boolean {
  const file = files.find((f) => f.path === quote.path)
  if (!file) return false
  const byNumber = new Map<number, string>()
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      const number = quote.side === 'deletions' ? line.oldLine : line.newLine
      if (number !== undefined) byNumber.set(number, line.text)
    }
  }
  const first = Math.min(quote.startLine, quote.endLine)
  const last = Math.max(quote.startLine, quote.endLine)
  const quoted = quote.snippet.replace(/\n$/, '').split('\n')
  if (quoted.length !== last - first + 1) return false
  return quoted.every((text, index) => {
    const shown = byNumber.get(first + index)
    if (shown === undefined) return false
    return text === shown || (/^[+ -]/.test(text) && text.slice(1) === shown)
  })
}

export function createScopedReviewBridge(
  config: ScopedReviewBridgeConfig,
): ScopedReviewBridgeController {
  const previewJournal = config.previewJournal ?? []
  const auditLog = config.auditLog ?? []
  const recordPreviewEntry = (entry: PreviewJournalEntry) => {
    previewJournal.push(entry)
    config.onPreviewJournalEntry?.(entry)
  }
  let revoked = false
  let revokedReason = ''
  let authGeneration = 0
  let lastKnownFiles = new Set<string>()
  const served = new Map<ReviewSourceKindWire, readonly ScopedReviewFile[]>()
  const attachLedger = new Map<
    string,
    { payloadDigest: string; receipt: AttachReferenceReceipt }
  >()

  const triggerRevocation = (reason: string) => {
    revoked = true
    revokedReason = reason
    authGeneration += 1
    lastKnownFiles.clear()
    served.clear()
    config.onAccessRevoked?.(reason)
  }

  const verifyAuthorized = async (): Promise<
    { ok: true; generation: number } | { ok: false; reason: string }
  > => {
    if (revoked) {
      return {
        ok: false,
        reason: revokedReason || 'Checkout read access has been revoked.',
      }
    }
    const gen = authGeneration
    if (config.checkReadAccess) {
      const check = await config.checkReadAccess()
      if (!check.authorized) {
        triggerRevocation(check.reason)
        return { ok: false, reason: check.reason }
      }
    }
    if (revoked || gen !== authGeneration) {
      return {
        ok: false,
        reason:
          revokedReason || 'Checkout read access was revoked while in flight.',
      }
    }
    return { ok: true, generation: gen }
  }

  const readProjection = async (params: {
    sourceKind: ReviewSourceKindWire
    baseRef?: string
    runId?: string
  }): Promise<ReviewBridgeOutcome<ScopedReviewProjection>> => {
    const preAuth = await verifyAuthorized()
    if (!preAuth.ok) {
      return { ok: false, code: 'access_revoked', message: preAuth.reason }
    }

    let raw: ScopedReviewProjection
    try {
      if (config.loadProjection) {
        const loaded = await config.loadProjection(params)
        // Re-project through strict allowlist so no extra canary fields can sneak in.
        raw = {
          projectId: String(loaded.projectId),
          workspaceId: String(loaded.workspaceId),
          repoId: String(loaded.repoId),
          worktreeId: String(loaded.worktreeId),
          headOid: String(loaded.headOid),
          sourceKind: loaded.sourceKind,
          attribution: loaded.attribution
            ? {
                attributed: Boolean(loaded.attribution.attributed),
                ...(loaded.attribution.runId !== undefined
                  ? { runId: String(loaded.attribution.runId) }
                  : {}),
              }
            : null,
          files: loaded.files
            .filter((f) => isSafeRepoRelativePath(f.path))
            .map((f) => ({
              path: String(f.path),
              status: f.status,
              additions: Number(f.additions) || 0,
              deletions: Number(f.deletions) || 0,
              hunks: f.hunks.map((h) => ({
                oldStart: h.oldStart,
                oldLines: h.oldLines,
                newStart: h.newStart,
                newLines: h.newLines,
                lines: h.lines.map((l) => ({
                  kind: l.kind,
                  ...(l.oldLine !== undefined ? { oldLine: l.oldLine } : {}),
                  ...(l.newLine !== undefined ? { newLine: l.newLine } : {}),
                  text: String(l.text),
                })),
              })),
            })),
        }
      } else if (config.scm) {
        const reqId = `review-bridge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const statusRes = await config.scm.status({
          requestId: `${reqId}:status`,
        })
        if (statusRes.outcome !== 'accepted') {
          const authCheck = isAuthError(statusRes)
          if (authCheck.revoked) {
            triggerRevocation(authCheck.reason)
            return {
              ok: false,
              code: 'access_revoked',
              message: authCheck.reason,
            }
          }
          return {
            ok: false,
            code: 'scm_error',
            message: statusRes.reason || 'Unable to read SCM status.',
          }
        }
        const diffRes = await config.scm.diff({
          requestId: `${reqId}:diff`,
          staged: params.sourceKind === 'staged',
          ...(params.sourceKind === 'branch' && params.baseRef
            ? { base: params.baseRef }
            : {}),
        })
        if (diffRes.outcome !== 'accepted') {
          const authCheck = isAuthError(diffRes)
          if (authCheck.revoked) {
            triggerRevocation(authCheck.reason)
            return {
              ok: false,
              code: 'access_revoked',
              message: authCheck.reason,
            }
          }
          return {
            ok: false,
            code: 'scm_error',
            message: diffRes.reason || 'Unable to read SCM diff.',
          }
        }
        const parsed = parseUnifiedDiff(diffRes.value.text)
        raw = projectAuthorizedReview({
          projectId: config.projectId,
          workspaceId: config.workspaceId,
          repoId: config.repoId,
          worktreeId: config.worktreeId,
          headOid: statusRes.value.headOid ?? statusRes.value.head ?? '',
          sourceKind: params.sourceKind,
          attribution:
            params.sourceKind === 'run'
              ? {
                  attributed: Boolean(params.runId),
                  ...(params.runId ? { runId: params.runId } : {}),
                }
              : null,
          files: parsed,
        })
      } else {
        return {
          ok: false,
          code: 'unavailable',
          message: 'SCM service is unavailable for this workspace.',
        }
      }
    } catch (error: unknown) {
      const authCheck = isAuthError(error)
      if (authCheck.revoked) {
        triggerRevocation(authCheck.reason)
        return { ok: false, code: 'access_revoked', message: authCheck.reason }
      }
      return { ok: false, code: 'scm_error', message: authCheck.reason }
    }

    // Post-read authorization check: fence responses that were in flight during revocation!
    const postAuth = await verifyAuthorized()
    if (!postAuth.ok || postAuth.generation !== preAuth.generation) {
      return {
        ok: false,
        code: 'access_revoked',
        message: !postAuth.ok
          ? postAuth.reason
          : 'Read access revoked while response was in flight.',
      }
    }

    lastKnownFiles = new Set(raw.files.map((f) => f.path))
    served.set(params.sourceKind, raw.files)
    if (!config.previewMode) {
      config.onVerifiedRefresh?.(raw)
    }
    return { ok: true, value: raw }
  }

  const host: ReviewBridgeHost = {
    refresh: (params) =>
      readProjection({
        sourceKind: params?.sourceKind ?? 'working',
        baseRef: params?.baseRef,
      }),

    showDiff: (params) =>
      readProjection({
        sourceKind: params?.sourceKind ?? 'working',
        baseRef: params?.baseRef,
        runId: params?.runId,
      }),

    selectFile: async (params) => {
      const auth = await verifyAuthorized()
      if (!auth.ok) {
        return { ok: false, code: 'access_revoked', message: auth.reason }
      }
      if (!isSafeRepoRelativePath(params.path)) {
        return {
          ok: false,
          code: 'invalid_path',
          message: `Refused invalid repository-relative path "${params.path}".`,
        }
      }
      const target = {
        workspaceId: config.workspaceId,
        worktreeId: config.worktreeId,
        path: params.path,
        ...(params.line !== undefined
          ? { line: Math.max(1, Math.trunc(params.line)) }
          : {}),
      }
      if (config.previewMode) {
        recordPreviewEntry({
          timestamp: Date.now(),
          action: 'selectFile',
          blocked: false,
          simulated: true,
          reason: 'Simulated file selection inside isolated preview.',
          detail: target,
        })
        return { ok: true, value: target }
      }
      config.onSelectFile?.(target)
      return { ok: true, value: target }
    },

    openLine: async (params) => {
      const auth = await verifyAuthorized()
      if (!auth.ok) {
        return { ok: false, code: 'access_revoked', message: auth.reason }
      }
      if (!isSafeRepoRelativePath(params.path)) {
        return {
          ok: false,
          code: 'invalid_path',
          message: `Refused invalid repository-relative path "${params.path}".`,
        }
      }
      const line = Math.max(1, Math.trunc(params.line))
      const target = {
        workspaceId: config.workspaceId,
        worktreeId: config.worktreeId,
        path: params.path,
        line,
      }
      if (config.previewMode) {
        recordPreviewEntry({
          timestamp: Date.now(),
          action: 'openLine',
          blocked: true,
          simulated: true,
          reason: 'Preview mode blocked cross-panel editor navigation.',
          detail: target,
        })
        return {
          ok: false,
          code: 'preview_isolated',
          simulated: true,
          message:
            'Preview mode isolated openLine without mutating editor state.',
        }
      }
      config.onOpenLine?.(target)
      return { ok: true, value: target }
    },

    inspectHistorical: async (params) => {
      const auth = await verifyAuthorized()
      if (!auth.ok) {
        return { ok: false, code: 'access_revoked', message: auth.reason }
      }
      if (!isSafeRepoRelativePath(params.path)) {
        return {
          ok: false,
          code: 'invalid_path',
          message: `Refused invalid repository-relative path "${params.path}".`,
        }
      }
      let loaded:
        | { ok: true; revisionLabel: string; text: string }
        | { ok: false; reason: string }
      try {
        if (config.loadHistoricalBytes) {
          loaded = await config.loadHistoricalBytes({
            path: params.path,
            revision: params.revision,
          })
        } else if (config.scm) {
          if (params.revision === 'unattributed') {
            loaded = { ok: false, reason: 'Run attribution unavailable.' }
          } else {
            const ref = params.revision?.trim() || 'head'
            const showRes = await config.scm.show({
              requestId: `review-hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              path: params.path,
              reference: ref,
            })
            if (showRes.outcome !== 'accepted') {
              const authCheck = isAuthError(showRes)
              if (authCheck.revoked) {
                triggerRevocation(authCheck.reason)
                return {
                  ok: false,
                  code: 'access_revoked',
                  message: authCheck.reason,
                }
              }
              loaded = {
                ok: false,
                reason: showRes.reason || 'Historical revision unavailable.',
              }
            } else if (!showRes.value.exists) {
              loaded = {
                ok: false,
                reason: `File "${params.path}" does not exist at revision "${showRes.value.reference || ref}".`,
              }
            } else {
              loaded = {
                ok: true,
                revisionLabel: showRes.value.reference || ref,
                text: showRes.value.text,
              }
            }
          }
        } else {
          return {
            ok: false,
            code: 'unavailable',
            message:
              'Historical revision unavailable: no attributed snapshot or base revision provider.',
          }
        }
      } catch (error: unknown) {
        const authCheck = isAuthError(error)
        if (authCheck.revoked) {
          triggerRevocation(authCheck.reason)
          return {
            ok: false,
            code: 'access_revoked',
            message: authCheck.reason,
          }
        }
        return { ok: false, code: 'scm_error', message: authCheck.reason }
      }
      const postAuth = await verifyAuthorized()
      if (!postAuth.ok || postAuth.generation !== auth.generation) {
        return {
          ok: false,
          code: 'access_revoked',
          message: !postAuth.ok
            ? postAuth.reason
            : 'Read access revoked while historical read was in flight.',
        }
      }
      if (!loaded.ok) {
        return { ok: false, code: 'unavailable', message: loaded.reason }
      }
      if (config.previewMode) {
        recordPreviewEntry({
          timestamp: Date.now(),
          action: 'inspectHistorical',
          blocked: true,
          simulated: true,
          reason:
            'Preview mode blocked opening historical revision in host editor.',
          detail: { path: params.path, revisionLabel: loaded.revisionLabel },
        })
        return {
          ok: false,
          code: 'preview_isolated',
          simulated: true,
          message: 'Preview mode isolated inspectHistorical.',
        }
      }
      config.onInspectHistorical?.({
        path: params.path,
        revisionLabel: loaded.revisionLabel,
        text: loaded.text,
        ...(params.line !== undefined
          ? { line: Math.max(1, Math.trunc(params.line)) }
          : {}),
      })
      return {
        ok: true,
        value: {
          path: params.path,
          revisionLabel: loaded.revisionLabel,
          readOnly: true,
          ...(params.line !== undefined
            ? { line: Math.max(1, Math.trunc(params.line)) }
            : {}),
        },
      }
    },

    attachReference: async (params) => {
      const auth = await verifyAuthorized()
      if (!auth.ok) {
        return { ok: false, code: 'access_revoked', message: auth.reason }
      }
      if (!params.requestId.trim()) {
        return {
          ok: false,
          code: 'permission_denied',
          message: 'attachReference requires a non-empty requestId.',
        }
      }
      if (!isSafeRepoRelativePath(params.path)) {
        return {
          ok: false,
          code: 'invalid_path',
          message: `Refused invalid repository-relative path "${params.path}".`,
        }
      }

      if (config.attachDraft) {
        if (served.size === 0) await readProjection({ sourceKind: 'working' })
        if (![...served.values()].some((files) => quotesDiff(files, params))) {
          return {
            ok: false,
            code: 'invalid_path',
            message: `Refused: "${params.path}" lines ${params.startLine} to ${params.endLine} are not what this diff shows.`,
          }
        }
      }

      const canonicalPayload = canonicalJson({
        targetDraftId: params.targetDraftId,
        path: params.path,
        startLine: Math.max(1, Math.trunc(params.startLine)),
        endLine: Math.max(1, Math.trunc(params.endLine)),
        side: params.side,
        snippet: params.snippet,
        headOid: params.headOid ?? '',
      })
      const payloadDigest = `sha256:${await sha256Hex(canonicalPayload)}`

      if (config.previewMode) {
        recordPreviewEntry({
          timestamp: Date.now(),
          action: 'attachReference',
          blocked: true,
          simulated: true,
          reason:
            'Preview mode intercepted attachReference before mutating any composer draft.',
          detail: {
            requestId: params.requestId,
            targetDraftId: params.targetDraftId,
            path: params.path,
            payloadDigest,
          },
        })
        return {
          ok: false,
          code: 'preview_isolated',
          simulated: true,
          message:
            'Preview mode simulated attachReference with zero owner effects.',
        }
      }

      // Idempotency & payload-mismatch guard (V1-08, BS-007).
      const prior = attachLedger.get(params.requestId)
      if (prior) {
        if (prior.payloadDigest !== payloadDigest) {
          return {
            ok: false,
            code: 'request_id_payload_mismatch',
            message: `request_id_payload_mismatch: requestId "${params.requestId}" was already used with a different payload digest.`,
          }
        }
        return {
          ok: true,
          value: {
            ...prior.receipt,
            deduplicated: true,
          },
        }
      }

      const targetDraftId = config.attachDraft?.() ?? params.targetDraftId
      const startLine = Math.max(1, Math.min(params.startLine, params.endLine))
      const endLine = Math.max(
        startLine,
        Math.max(params.startLine, params.endLine),
      )
      const prefix =
        params.side === 'additions'
          ? '+'
          : params.side === 'deletions'
            ? '-'
            : 'L'
      const rangeLabel =
        startLine === endLine
          ? `${prefix}${startLine}`
          : `${prefix}${startLine}–${prefix}${endLine}`
      const shortName = params.path.split('/').at(-1) || params.path

      const reference: ComposerReference = {
        location: {
          resource: {
            kind: 'file',
            workspaceId: config.workspaceId,
            path: params.path,
          },
          range: {
            start: { line: startLine - 1, character: 0 },
            end: { line: endLine, character: 0 },
            unit: 'utf16',
          },
          ...(params.headOid ? { revision: params.headOid } : {}),
        },
        label: `${shortName}:${rangeLabel} (${config.worktreeId})`,
        excerpt: params.snippet,
      }

      config.onAttachToDraft?.(targetDraftId, reference)

      const receipt: AttachReferenceReceipt = {
        requestId: params.requestId,
        payloadDigest,
        targetDraftId,
        deduplicated: false,
        attached: true,
      }
      attachLedger.set(params.requestId, { payloadDigest, receipt })
      return { ok: true, value: receipt }
    },

    forbidden: async (action, detail) => {
      const entry: PreviewJournalEntry = {
        timestamp: Date.now(),
        action,
        blocked: true,
        simulated: Boolean(config.previewMode),
        reason: config.previewMode
          ? `Preview mode refused "${action}" with zero owner effects.`
          : `Guest review module is not granted "${action}" capability (permission_denied).`,
        ...(detail ? { detail } : {}),
      }
      if (config.previewMode) {
        recordPreviewEntry(entry)
      }
      auditLog.push(entry)
      return {
        ok: false,
        code: config.previewMode ? 'preview_isolated' : 'permission_denied',
        ...(config.previewMode ? { simulated: true } : {}),
        message: entry.reason,
      }
    },
  }

  return {
    host,
    previewJournal,
    auditLog,
    revokeAccess: (reason = 'Access revoked by host or workspace policy.') => {
      triggerRevocation(reason)
    },
    isRevoked: () => revoked,
    dispose: () => {
      lastKnownFiles.clear()
      attachLedger.clear()
    },
  }
}
