// SOURCING: Zustand store for Customize drawer, durable draft reopening (independent
// of originating chat), active role resolutions, settings cache, compare preview state,
// and out-of-guest session recovery (`RecoverSession`).
import { create } from 'zustand'
import {
  ArrangementController,
  createDefaultCodeArrangement,
} from './arrangement-layout'
import type {
  BindingDelta,
  CustomizeArtifactBundle,
  CustomizationDraft,
  EvaluationReport,
  HostActivationReceipt,
  PreviewMode,
  ResolutionResult,
  SyncCursor,
  VariantRevision,
} from './contracts'
import { GENESIS_CURSOR, REVIEW_ROLE_ID } from './contracts'
import type { PreviewJournalEntry, ScopedReviewProjection } from './review-bridge'

const DRAFTS_STORAGE_KEY = 'theorem:customize:drafts:v1'

export interface StoredCustomizeDraft {
  readonly draft: CustomizationDraft
  readonly bundle: CustomizeArtifactBundle
  readonly revision: VariantRevision
  readonly evaluation?: EvaluationReport
  readonly installed?: boolean
  readonly updatedAt: number
}

export interface ComparePreviewState {
  readonly sessionId: string
  readonly surfaceId: string
  readonly mode: PreviewMode
  readonly draftId: string
  readonly bundle: CustomizeArtifactBundle
  readonly revision: VariantRevision
  readonly journal: readonly PreviewJournalEntry[]
}

export interface MountedReviewHandle {
  readonly instanceId: string
  readonly roleId: string
  readonly workspaceId: string
  readonly projectId?: string
  readonly refresh: () => Promise<ScopedReviewProjection | null>
  readonly getActiveModuleId: () => string
}

function readPersistedDrafts(): Record<string, StoredCustomizeDraft> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(DRAFTS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as Record<string, StoredCustomizeDraft>
  } catch {
    return {}
  }
}

function persistDrafts(drafts: Record<string, StoredCustomizeDraft>): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    window.localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(drafts))
    return null
  } catch (err: unknown) {
    return err instanceof Error ? err.message : 'Unable to persist customize draft.'
  }
}

interface CustomizeStoreState {
  drawerOpen: boolean
  activeRoleId: string
  activeInstanceId: string
  activeProjectId?: string
  activeProjectName?: string
  activeWorkspaceId?: string
  activeOwner: string
  root: SyncCursor
  /** When true (`RecoverSession`), all customized views immediately render shipped original without needing server/storage writes. */
  sessionRecoveryActive: boolean
  storageWarning: string | null
  resolutions: Record<string, ResolutionResult>
  hostReceiptsByInstance: Record<string, readonly HostActivationReceipt[]>
  bundlesByDigest: Record<string, CustomizeArtifactBundle>
  settingsByRef: Record<string, Record<string, unknown>>
  lastReverseDeltaByInstance: Record<string, BindingDelta>
  drafts: Record<string, StoredCustomizeDraft>
  activeDraftId: string | null
  preview: ComparePreviewState | null
  mountedReviewHandles: Record<string, MountedReviewHandle>
  resolutionVersion: number
  arrangementController: ArrangementController
  arrangementVersion: number

  openDrawer: (target: {
    roleId?: string
    instanceId: string
    projectId?: string
    projectName?: string
    workspaceId?: string
    owner?: string
    draftId?: string
  }) => void
  closeDrawer: () => void
  setRoot: (root: SyncCursor) => void
  setResolution: (instanceId: string, resolution: ResolutionResult) => void
  setHostReceipts: (
    instanceId: string,
    receipts: readonly HostActivationReceipt[],
  ) => void
  cacheBundle: (bundle: CustomizeArtifactBundle) => void
  setSettingsValues: (settingsRef: string, values: Record<string, unknown>) => void
  recordReverseDelta: (instanceId: string, delta: BindingDelta) => void
  saveDraft: (record: StoredCustomizeDraft) => void
  selectDraft: (draftId: string | null) => void
  reloadDraftsFromStorage: () => void
  startComparePreview: (preview: ComparePreviewState) => void
  appendPreviewJournal: (entry: PreviewJournalEntry) => void
  stopComparePreview: () => void
  setSessionRecovery: (active: boolean) => void
  triggerResolutionRefresh: () => void
  resetArrangement: () => void
  registerMountedReview: (handle: MountedReviewHandle) => () => void
  reset: () => void
}

export const useCustomizeStore = create<CustomizeStoreState>()((set, get) => ({
  drawerOpen: false,
  activeRoleId: REVIEW_ROLE_ID,
  activeInstanceId: 'review',
  activeOwner: 'local',
  root: GENESIS_CURSOR,
  sessionRecoveryActive: false,
  storageWarning: null,
  resolutions: {},
  hostReceiptsByInstance: {},
  bundlesByDigest: {},
  settingsByRef: {},
  lastReverseDeltaByInstance: {},
  drafts: readPersistedDrafts(),
  activeDraftId: null,
  preview: null,
  mountedReviewHandles: {},
  resolutionVersion: 0,
  arrangementController: new ArrangementController(
    createDefaultCodeArrangement(),
  ),
  arrangementVersion: 0,

  openDrawer: (target) =>
    set((state) => ({
      drawerOpen: true,
      activeRoleId: target.roleId ?? REVIEW_ROLE_ID,
      activeInstanceId: target.instanceId,
      activeProjectId: target.projectId ?? state.activeProjectId,
      activeProjectName: target.projectName ?? state.activeProjectName,
      activeWorkspaceId: target.workspaceId ?? state.activeWorkspaceId,
      activeOwner: target.owner ?? state.activeOwner,
      activeDraftId: target.draftId ?? state.activeDraftId,
    })),

  closeDrawer: () => set({ drawerOpen: false }),

  setRoot: (root) => set({ root }),

  setResolution: (instanceId, resolution) =>
    set((state) => ({
      resolutions: { ...state.resolutions, [instanceId]: resolution },
    })),

  setHostReceipts: (instanceId, receipts) =>
    set((state) => ({
      hostReceiptsByInstance: {
        ...state.hostReceiptsByInstance,
        [instanceId]: [...receipts],
      },
    })),

  cacheBundle: (bundle) =>
    set((state) => ({
      bundlesByDigest: {
        ...state.bundlesByDigest,
        [bundle.artifactDigest]: bundle,
      },
    })),

  setSettingsValues: (settingsRef, values) =>
    set((state) => ({
      settingsByRef: { ...state.settingsByRef, [settingsRef]: { ...values } },
    })),

  recordReverseDelta: (instanceId, delta) =>
    set((state) => ({
      lastReverseDeltaByInstance: {
        ...state.lastReverseDeltaByInstance,
        [instanceId]: delta,
      },
    })),

  saveDraft: (record) =>
    set((state) => {
      const next = {
        ...state.drafts,
        [record.draft.draftId]: record,
      }
      const warning = persistDrafts(next)
      return {
        drafts: next,
        activeDraftId: record.draft.draftId,
        bundlesByDigest: {
          ...state.bundlesByDigest,
          [record.bundle.artifactDigest]: record.bundle,
        },
        storageWarning: warning,
      }
    }),

  selectDraft: (draftId) => set({ activeDraftId: draftId }),

  reloadDraftsFromStorage: () =>
    set({
      drafts: readPersistedDrafts(),
    }),

  startComparePreview: (preview) => set({ preview }),

  appendPreviewJournal: (entry) =>
    set((state) =>
      state.preview
        ? {
            preview: {
              ...state.preview,
              journal: [...state.preview.journal, entry],
            },
          }
        : {},
    ),

  stopComparePreview: () => set({ preview: null }),

  setSessionRecovery: (active) =>
    set((state) => ({
      sessionRecoveryActive: active,
      resolutionVersion: state.resolutionVersion + 1,
    })),

  triggerResolutionRefresh: () =>
    set((state) => ({ resolutionVersion: state.resolutionVersion + 1 })),

  resetArrangement: () =>
    set((state) => ({
      arrangementController: new ArrangementController(
        createDefaultCodeArrangement(),
      ),
      arrangementVersion: state.arrangementVersion + 1,
    })),

  registerMountedReview: (handle) => {
    set((state) => ({
      mountedReviewHandles: {
        ...state.mountedReviewHandles,
        [handle.instanceId]: handle,
      },
    }))
    return () => {
      const current = get().mountedReviewHandles[handle.instanceId]
      if (current === handle) {
        set((state) => {
          const { [handle.instanceId]: _, ...rest } = state.mountedReviewHandles
          return { mountedReviewHandles: rest }
        })
      }
    }
  },

  reset: () =>
    set({
      drawerOpen: false,
      activeRoleId: REVIEW_ROLE_ID,
      activeInstanceId: 'review',
      activeProjectId: undefined,
      activeProjectName: undefined,
      activeWorkspaceId: undefined,
      activeOwner: 'local',
      root: GENESIS_CURSOR,
      sessionRecoveryActive: false,
      storageWarning: null,
      resolutions: {},
      hostReceiptsByInstance: {},
      bundlesByDigest: {},
      settingsByRef: {},
      lastReverseDeltaByInstance: {},
      drafts: {},
      activeDraftId: null,
      preview: null,
      mountedReviewHandles: {},
      resolutionVersion: 0,
      arrangementController: new ArrangementController(
        createDefaultCodeArrangement(),
      ),
      arrangementVersion: 0,
    }),
}))
