// SOURCING: zustand store preserving stable output view identity, resolved
// ArtifactSourceRef/ResultRef/run provenance, and user selection across
// close/reopen or navigation, and projecting them onto existing
// TheoremContextReference (via viewReference in src/lib/generative/view-reference.ts).
import type { TheoremContextReference } from '@theoremharness/sdk'
import { create } from 'zustand'
import type { ResultRef } from '@/lib/blocks/artifact-runtime/context'
import type {
  ArtifactSourceRef,
  Digest,
} from '@/lib/blocks/artifact-runtime/types'
import { viewReference } from '@/lib/generative/view-reference'
import type {
  BindingMode,
  DependencyRole,
  OutputExecutionModel,
  OutputViewMediaType,
} from './spec'

export interface OutputViewSourceRecord {
  name: string
  role: DependencyRole
  mode: BindingMode
  canonicalId: string
  digest: Digest
  revision: string
  mediaType: string
  sourceRef?: ArtifactSourceRef
  resultRef?: ResultRef
}

export interface OutputViewSelection {
  label: string
  entityId?: string
  summary?: string
  data?: Record<string, unknown>
}

export interface OutputViewRecord {
  /** Stable view/placement ID separate from iframe mount lifetime. */
  viewId: string
  title: string
  mediaType: OutputViewMediaType
  executionModel: OutputExecutionModel
  pinSummary: 'follow' | 'pin' | 'mixed' | 'static'
  runId?: string
  artifactId?: string
  artifactRevision?: string
  sources: ReadonlyArray<OutputViewSourceRecord>
  selection?: OutputViewSelection
}

interface OutputViewStoreState {
  views: Readonly<Record<string, OutputViewRecord>>
  upsert: (record: Omit<OutputViewRecord, 'selection'> & { selection?: OutputViewSelection }) => void
  setSelection: (viewId: string, selection: OutputViewSelection | undefined) => void
  remove: (viewId: string) => void
  clear: () => void
}

// Account membership stays private to this document. View IDs are also
// exposed in the DOM and composer references, so they carry only opaque scopes.
const participantScopes = new Map<string, string>()

export function outputViewParticipantScope(
  tenantId: string,
  principalId: string,
): string {
  const account = JSON.stringify([tenantId, principalId])
  const existing = participantScopes.get(account)
  if (existing) return existing
  const scope = `participant-${participantScopes.size + 1}`
  participantScopes.set(account, scope)
  return scope
}

export const useOutputViewStore = create<OutputViewStoreState>()((set) => ({
  views: {},
  upsert: (record) =>
    set((state) => {
      const existing = state.views[record.viewId]
      const merged: OutputViewRecord = {
        ...record,
        selection:
          record.selection !== undefined ? record.selection : existing?.selection,
      }
      return {
        views: {
          ...state.views,
          [record.viewId]: merged,
        },
      }
    }),
  setSelection: (viewId, selection) =>
    set((state) => {
      const existing = state.views[viewId]
      if (!existing) return state
      return {
        views: {
          ...state.views,
          [viewId]: {
            ...existing,
            selection,
          },
        },
      }
    }),
  remove: (viewId) =>
    set((state) => {
      if (!(viewId in state.views)) return state
      const next = { ...state.views }
      delete next[viewId]
      return { views: next }
    }),
  clear: () => set({ views: {} }),
}))

export function summarizePinModes(
  sources: ReadonlyArray<Pick<OutputViewSourceRecord, 'role' | 'mode'>>,
): OutputViewRecord['pinSummary'] {
  const dataSources = sources.filter(
    (item) => item.role === 'buffer' || item.role === 'file',
  )
  if (dataSources.length === 0) return 'static'
  const hasFollow = dataSources.some((item) => item.mode === 'follow')
  const hasPin = dataSources.some((item) => item.mode === 'pin')
  if (hasFollow && hasPin) return 'mixed'
  return hasFollow ? 'follow' : 'pin'
}

/**
 * Projects a persisted `OutputViewRecord` onto Theorem's existing
 * `TheoremContextReference` contract (`viewReference`) for Ask / composer
 * attachment, carrying viewId, runId, resolved source digests, and selection.
 */
export function outputViewComposerReference(
  record: OutputViewRecord,
  context: { threadId: string; messageId: string },
): TheoremContextReference {
  const revision =
    record.sources.map((s) => `${s.name}:${s.digest.slice(7, 19)}`).join(',') ||
    record.artifactRevision ||
    record.viewId

  return viewReference({
    threadId: context.threadId,
    messageId: context.messageId,
    title: record.title,
    revision,
    selection: {
      text: record.selection?.summary ?? record.selection?.label ?? '',
      entityId: record.selection?.entityId ?? record.viewId,
      entityLabel: record.selection?.label,
      state: {
        viewId: record.viewId,
        mediaType: record.mediaType,
        executionModel: record.executionModel,
        pinSummary: record.pinSummary,
        ...(record.runId && { runId: record.runId }),
        ...(record.artifactId && { artifactId: record.artifactId }),
        sources: record.sources.map((s) => ({
          name: s.name,
          role: s.role,
          mode: s.mode,
          canonicalId: s.canonicalId,
          digest: s.digest,
          revision: s.revision,
        })),
        ...(record.selection?.data && { selection: record.selection.data }),
      },
    },
  })
}
