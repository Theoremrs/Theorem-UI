// SOURCING: Generic role-resolution wrapper for customizable ModuleInstances
// (v1-wire-contract.md §3). Stock `theorem.code.review` AND any user/agent-authored
// variant resolve through the SAME `theorem-customize` role resolution path.
// Mounts the trusted Host Customize & Recovery Bar OUTSIDE any guest iframe and
// OUTSIDE the guest ErrorBoundary so keyboard recovery survives guest crashes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ReviewHostViewContext } from '@/components/code/code-review-panel-host'
import type {
  ReviewGrouping,
  ReviewHostView,
} from '@/components/code/code-review-panel-host'
import { useComposerReferences } from '@/components/chat/composer-references'
import { useReviewFeedback } from '@/components/code/review-comments'
import { workspaceIdOf } from '@/components/ide/follow'
import {
  InstanceProvider,
  useHasEventRoute,
  useModuleAction,
} from '@/components/pages/page-runtime'
import { useActiveProject } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { useWorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import { useBlockReuseStore } from '@/lib/blocks/reuse/store'
import {
  activateCustomizeBinding,
  evaluateCustomizeDraft,
  executeBundleExportPure,
  installCustomizeVariant,
  restoreCustomizeRole,
  runBundleGrouping,
} from '@/lib/customize/authoring'
import { getCustomizeClient } from '@/lib/customize/client'
import {
  BROWSER_TARGET_PROFILE,
  CustomizeRefusalError,
  REVIEW_ROLE_ID,
  REVIEW_SHIPPED_ARTIFACT_DIGEST,
  reviewInstanceId,
  validateBundleAgainstRole,
} from '@/lib/customize/contracts'
import type {
  CustomizeArtifactBundle,
  ResolutionResult,
  ScopeKey,
} from '@/lib/customize/contracts'
import { SafeBoundarySwapController } from '@/lib/customize/controller'
import type { SafeBoundaryStatus } from '@/lib/customize/controller'
import { isHostDrawn } from '@/lib/customize/grouping'
import {
  createScopedReviewBridge,
  projectAuthorizedReview,
} from '@/lib/customize/review-bridge'
import type { ScopedReviewProjection } from '@/lib/customize/review-bridge'
import { useCustomizeStore } from '@/lib/customize/store'
import type { ModuleDefinition, ModuleViewProps } from '@/lib/modules/registry'
import { BundleSandboxedView } from './bundle-sandbox'
import { ComparePreview } from './compare-preview'
import { CustomizeDrawer } from './customize-drawer'
import { CustomizeHostBar } from './customize-host-bar'

const CUSTOMIZABLE_ROLES: ReadonlySet<string> = new Set([REVIEW_ROLE_ID])

export function isCustomizableRole(moduleId: string): boolean {
  return CUSTOMIZABLE_ROLES.has(moduleId)
}

export interface RoleModuleHostProps {
  readonly definition: ModuleDefinition
  readonly view: ModuleViewProps
  readonly renderStock: () => ReactNode
}

const NO_SETTINGS: Record<string, unknown> = {}

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err)

/**
 * Registered only while a framed guest stands in for the stock module, so it
 * never takes `refresh` from the module that is on screen.
 */
function GuestRefreshAction({ onRefresh }: { onRefresh: () => void }) {
  useModuleAction('refresh', onRefresh)
  return null
}

/** The stable instance this Review in this project workspace is (contract §4). */
function useReviewInstance(
  projectId: string | undefined,
  workspaceId: string | undefined,
): string | null {
  const [held, setHeld] = useState<{ key: string; id: string } | null>(null)
  const key = `${projectId ?? ''}\n${workspaceId ?? ''}`
  useEffect(() => {
    let active = true
    void reviewInstanceId(projectId, workspaceId).then((id) => {
      if (active) setHeld({ key, id })
    })
    return () => {
      active = false
    }
  }, [projectId, workspaceId, key])
  return held?.key === key ? held.id : null
}

export function RoleModuleHost({
  definition,
  view,
  renderStock,
}: RoleModuleHostProps) {
  const roleId = definition.id
  const { output: viewOutput, emit: viewEmit } = view
  const { project } = useActiveProject()
  const { runtime } = useWorkspaceRuntime(project?.projectId)
  const projectId = runtime?.projectId ?? project?.projectId
  const workspaceId =
    runtime?.workspaceId ?? (projectId ? workspaceIdOf(projectId) : undefined)
  const projectTitle = project?.title ?? 'Workspace'
  const threadId = useShell((s) => s.chatThreadId)
  const derivedInstance = useReviewInstance(projectId, workspaceId)
  const instanceId = derivedInstance ?? ''
  const defaultDraftKey = threadId
    ? `thread:${threadId}`
    : `project:${projectId ?? 'default'}`
  const hasAddedRoute = useHasEventRoute('added')
  const hasEditFileRoute = useHasEventRoute('editFile')
  const hasInspectHistoricalRoute = useHasEventRoute('inspectHistorical')

  const customizeState = useCustomizeStore()
  const sessionRecoveryActive = customizeState.sessionRecoveryActive
  const resolutionVersion = customizeState.resolutionVersion
  const activePreview =
    customizeState.preview?.surfaceId === `compare-${instanceId}`
      ? customizeState.preview
      : null
  const drawerOpenForMe =
    customizeState.drawerOpen && customizeState.activeInstanceId === instanceId

  const [resolution, setResolution] = useState<ResolutionResult | null>(
    () => customizeState.resolutions[instanceId] ?? null,
  )
  const [activeBundle, setActiveBundle] =
    useState<CustomizeArtifactBundle | null>(null)
  const [unknownRoleError, setUnknownRoleError] = useState<string | null>(null)
  const [revokedReason, setRevokedReason] = useState<string | null>(null)
  const [reauthEpoch, setReauthEpoch] = useState(0)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [swapStatus, setSwapStatus] = useState<SafeBoundaryStatus | null>(null)
  const hostRootRef = useRef<HTMLDivElement | null>(null)
  const pendingBundlesRef = useRef<Map<string, CustomizeArtifactBundle>>(
    new Map(),
  )
  const reconciledRef = useRef<SafeBoundarySwapController | null>(null)
  const controllerRef = useRef<SafeBoundarySwapController | null>(null)
  const draftKeyRef = useRef(defaultDraftKey)
  useEffect(() => {
    draftKeyRef.current = defaultDraftKey
  }, [defaultDraftKey])

  // Another account starts from its own drafts, comments and settings.
  const account = runtime?.account
  useEffect(() => {
    if (account) useCustomizeStore.getState().adoptAccount(account)
  }, [account])

  const settingsRef = `settings:${instanceId}`
  const settingsValues =
    customizeState.settingsByRef[settingsRef] ?? NO_SETTINGS

  const owner = account ?? customizeState.activeOwner
  const repoId = workspaceId ?? 'default-repo'
  const worktreeId = runtime?.key ?? workspaceId ?? 'default-worktree'

  const [held, setController] = useState<{
    instanceId: string
    controller: SafeBoundarySwapController
  } | null>(null)
  const swapController = held?.instanceId === instanceId ? held.controller : null
  useEffect(() => {
    if (!instanceId) return
    const controller = new SafeBoundarySwapController({
      targetInstance: instanceId,
      client: getCustomizeClient(),
      onStatusChange: setSwapStatus,
      onObservationError: (message) =>
        setStatusMessage(`Activation was not recorded: ${message}`),
      checkpointPriorState: () => {
        const ckpt = useReviewFeedback.getState().checkpointToStorage()
        if (!ckpt.ok) {
          throw new Error(
            ckpt.error ?? 'Failed to checkpoint local review drafts',
          )
        }
      },
      onApplyImplementation: (candidate) => {
        const isStockCandidate =
          candidate.revision == null &&
          candidate.implementation.artifactDigest ===
            REVIEW_SHIPPED_ARTIFACT_DIGEST
        if (isStockCandidate) {
          setActiveBundle(null)
          return
        }
        const nextBundle =
          pendingBundlesRef.current.get(
            candidate.implementation.artifactDigest,
          ) ??
          useCustomizeStore.getState().bundlesByDigest[
            candidate.implementation.artifactDigest
          ] ??
          null
        setActiveBundle(nextBundle)
        setStatusMessage(null)
      },
      onFallback: (_candidate, _reason, message) => {
        setStatusMessage(
          `Custom view unavailable (${message}); fell back to original.`,
        )
        setActiveBundle(null)
      },
    })
    controllerRef.current = controller
    setController({ instanceId, controller })
    const rootEl = hostRootRef.current
    const detach = rootEl ? controller.attachDomListeners(rootEl) : undefined
    return () => {
      detach?.()
      controller.dispose()
      controllerRef.current = null
    }
  }, [instanceId, roleId])

  // Resolve this role instance through `theorem-customize` (same path for stock AND authored variants!).
  useEffect(() => {
    if (view.arranging || sessionRecoveryActive) return
    if (!swapController) return
    let active = true
    const client = getCustomizeClient()
    const wsId = workspaceId ?? 'workspace'

    void (async () => {
      try {
        const ensured = await client.ensureInstance({
          instance: instanceId,
          role: roleId,
          settingsRef,
        })
        if (active && ensured?.root) {
          useCustomizeStore.getState().setRoot(ensured.root)
        }
        const described = await client.targetDescribe({
          role: roleId,
          instance: instanceId,
          context: {
            workspaceId: wsId,
            projectId: projectId ?? null,
            arrangement: null,
            followsSharedProject: false,
            followsSharedWorkspace: false,
            bindingRoot: useCustomizeStore.getState().root,
          },
          target: BROWSER_TARGET_PROFILE,
        })
        if (!active) return
        setUnknownRoleError(null)
        setStatusMessage(null)
        swapController.adoptFence(described.hostFence?.epoch ?? 0)
        if (reconciledRef.current !== swapController) {
          reconciledRef.current = swapController
          void swapController
            .reconcileOnStartup([instanceId])
            .catch((err: unknown) => {
              if (active) {
                setStatusMessage(
                  `Earlier activations were not reconciled: ${errorText(err)}`,
                )
              }
            })
        }
        useCustomizeStore.getState().setRoot(described.root)
        setResolution(described.resolution)
        useCustomizeStore.getState().setResolution(instanceId, described.resolution)
        if (described.hostReceipts) {
          useCustomizeStore
            .getState()
            .setHostReceipts(instanceId, described.hostReceipts)
        }

        const eff = described.resolution.effective
        const fallbackDigest =
          described.contract?.fallback?.artifactDigest ??
          REVIEW_SHIPPED_ARTIFACT_DIGEST
        const isStockResolution =
          described.resolution.effectiveRevision == null &&
          eff.artifactDigest === fallbackDigest
        if (isStockResolution) {
          swapController.cancelPending('Resolved back to stock implementation.')
          setActiveBundle(null)
          return
        }

        // Load immutable authored bundle by content-addressed digest (works with model disabled!).
        let bundle =
          useCustomizeStore.getState().bundlesByDigest[eff.artifactDigest]
        if (!bundle) {
          bundle = await client.getBundle(eff.artifactDigest)
          useCustomizeStore.getState().cacheBundle(bundle)
        }
        const check = await validateBundleAgainstRole(bundle, {
          expectedRoleId: roleId,
          expectedRoleVersion: described.contract.version,
        })
        if (!active) return
        if (!check.ok) {
          setStatusMessage(
            `Refused incompatible variant (${check.reason}); showing original.`,
          )
          setActiveBundle(null)
          return
        }

        // Load user-scoped typed settings if available.
        let loadedSettings: Record<string, unknown> = {}
        try {
          const settingsRes = await client.getSettings(settingsRef)
          loadedSettings = settingsRes.values
          if (active) {
            useCustomizeStore
              .getState()
              .setSettingsValues(settingsRef, settingsRes.values)
          }
        } catch (err: unknown) {
          if (active) {
            setStatusMessage(
              `Saved settings could not be read (${errorText(err)}); using the defaults.`,
            )
          }
        }

        if (!active) return
        pendingBundlesRef.current.set(eff.artifactDigest, bundle)
        const attemptId = described.currentAttemptId ?? null
        await swapController.stageSwap({
          attemptId,
          requestId: `swap-${attemptId ?? eff.artifactDigest.slice(-12)}-${instanceId}`,
          targetInstance: instanceId,
          implementation: eff,
          revision: described.resolution.effectiveRevision ?? null,
          verifyReady: async () => {
            if (!bundle.exportFunction && !isHostDrawn(bundle)) {
              return { ok: true }
            }
            const empty: ScopedReviewProjection = {
              projectId: projectId ?? 'default',
              workspaceId: wsId,
              repoId,
              worktreeId,
              headOid: '0000000000000000000000000000000000000000',
              sourceKind: 'working',
              attribution: null,
              files: [],
            }
            if (isHostDrawn(bundle)) {
              // A function that names files cannot answer for none of them;
              // the Review reports that when it groups the real ones.
              return bundle.compiled?.[bundle.entryPoint]
                ? { ok: true }
                : { ok: false, reason: 'The bundle has no compiled output.' }
            }
            const dry = await executeBundleExportPure(
              bundle,
              empty,
              loadedSettings,
            )
            return dry.ok ? { ok: true } : { ok: false, reason: dry.error }
          },
        })
      } catch (err: unknown) {
        if (!active) return
        if (
          err instanceof CustomizeRefusalError &&
          err.code === 'role_incompatible'
        ) {
          // V1-01 negative control: when the role declaration is withheld, report the
          // unknown role explicitly and do not render hardcoded success.
          setUnknownRoleError(err.message)
          setActiveBundle(null)
          return
        }
        setStatusMessage(
          `Could not resolve this view (${errorText(err)}); showing the original.`,
        )
        setActiveBundle(null)
      }
    })()

    return () => {
      active = false
    }
  }, [
    view.arranging,
    sessionRecoveryActive,
    resolutionVersion,
    roleId,
    instanceId,
    swapController,
    workspaceId,
    projectId,
    settingsRef,
  ])

  const buildReviewBridge = useCallback(
    (previewMode: boolean) =>
      createScopedReviewBridge({
        projectId: projectId ?? 'default',
        workspaceId: workspaceId ?? 'workspace',
        repoId,
        worktreeId,
        scm: runtime?.scm,
        previewMode,
        onPreviewJournalEntry: (entry) => {
          if (previewMode) {
            useCustomizeStore.getState().appendPreviewJournal(entry)
          }
        },
        onAccessRevoked: (reason) => {
          if (!previewMode) setRevokedReason(reason)
        },
        onSelectFile: (target) => {
          viewOutput('selectedFile', {
            id: target.path,
            label: target.path.split('/').at(-1) ?? target.path,
            kind: 'file',
            resource: {
              kind: 'file',
              workspaceId: target.workspaceId,
              path: target.path,
              ...(target.line !== undefined ? { line: target.line } : {}),
            },
          })
        },
        onOpenLine: (target) => {
          const item = {
            id: target.path,
            label: target.path.split('/').at(-1) ?? target.path,
            kind: 'file',
            resource: {
              kind: 'file',
              workspaceId: target.workspaceId,
              path: target.path,
              line: target.line,
            },
          }
          viewOutput('selectedFile', item)
          if (hasEditFileRoute()) {
            viewEmit('editFile', item)
          }
        },
        onInspectHistorical: (input) => {
          if (hasInspectHistoricalRoute()) {
            viewEmit('inspectHistorical', input)
          }
        },
        // The guest is never told a draft id, so the host names it.
        attachDraft: () => draftKeyRef.current,
        onAttachToDraft: (targetDraftId, reference) => {
          if (hasAddedRoute()) {
            viewEmit('added', reference)
            return
          }
          useComposerReferences
            .getState()
            .addForDraft(targetDraftId, reference)
        },
        onVerifiedRefresh: () => {
          const controller = controllerRef.current
          void controller?.markVerifiedOperation(
            controller.currentEpoch,
            'refresh',
          )
        },
      }),
    [
      projectId,
      workspaceId,
      repoId,
      worktreeId,
      runtime?.scm,
      viewOutput,
      viewEmit,
      hasEditFileRoute,
      hasInspectHistoricalRoute,
      hasAddedRoute,
    ],
  )

  const liveBridgeController = useMemo(() => {
    void reauthEpoch
    return buildReviewBridge(false)
  }, [buildReviewBridge, reauthEpoch])
  useEffect(() => () => liveBridgeController.dispose(), [liveBridgeController])

  const previewSessionId = activePreview?.sessionId ?? null
  const previewBridgeController = useMemo(
    () => (previewSessionId ? buildReviewBridge(true) : null),
    [previewSessionId, buildReviewBridge],
  )
  useEffect(
    () => () => previewBridgeController?.dispose(),
    [previewBridgeController],
  )

  // Register live mounted review handle so `customize.operate` (`refresh_review`) works.
  useEffect(() => {
    if (!instanceId) return
    const activeModuleId =
      !sessionRecoveryActive && activeBundle ? activeBundle.moduleId : roleId
    return useCustomizeStore.getState().registerMountedReview({
      instanceId,
      roleId,
      workspaceId: workspaceId ?? 'workspace',
      projectId,
      getActiveModuleId: () => activeModuleId,
      refresh: async (): Promise<ScopedReviewProjection | null> => {
        setRefreshNonce((n) => n + 1)
        const res = await liveBridgeController.host.refresh({
          sourceKind: 'working',
        })
        if (res.ok) return res.value
        setStatusMessage(`Refresh failed: ${res.message}`)
        return null
      },
    })
  }, [
    instanceId,
    roleId,
    workspaceId,
    projectId,
    sessionRecoveryActive,
    activeBundle,
    liveBridgeController,
  ])

  const groupingFor = useCallback(
    (
      bundle: CustomizeArtifactBundle,
      settings: Record<string, unknown>,
      onGrouped?: () => void,
    ): ReviewGrouping => ({
      group: async ({ files, sourceKind, headOid, runId }) => {
        const outcome = await runBundleGrouping(
          bundle,
          projectAuthorizedReview({
            projectId: projectId ?? 'default',
            workspaceId: workspaceId ?? 'workspace',
            repoId,
            worktreeId,
            headOid,
            sourceKind,
            attribution:
              sourceKind === 'run'
                ? { attributed: Boolean(runId), ...(runId ? { runId } : {}) }
                : null,
            files,
          }),
          settings,
        )
        if (!outcome.ok) throw new Error(outcome.error)
        onGrouped?.()
        return outcome.groups
      },
    }),
    [projectId, workspaceId, repoId, worktreeId],
  )

  const buildResolutionContext = useCallback(
    () => ({
      workspaceId: workspaceId ?? 'workspace',
      projectId: projectId ?? null,
      arrangement: null,
      followsSharedProject: false,
      followsSharedWorkspace: false,
      bindingRoot: useCustomizeStore.getState().root,
    }),
    [workspaceId, projectId],
  )

  const instanceScope: ScopeKey = {
    kind: 'instance',
    owner,
    instance: instanceId,
  }

  const handleUseOriginal = async () => {
    try {
      const res = await restoreCustomizeRole(getCustomizeClient(), {
        expectedRoot: useCustomizeStore.getState().root,
        kind: { kind: 'shipped_default_mask' },
        scope: instanceScope,
        selector: { kind: 'instance', instance: instanceId },
        roleId,
        instance: instanceId,
        context: buildResolutionContext(),
      })
      useCustomizeStore.getState().setRoot(res.root)
      if (res.resolution) {
        setResolution(res.resolution)
        useCustomizeStore.getState().setResolution(instanceId, res.resolution)
      }
      setActiveBundle(null)
      setStatusMessage('Restored original Review view (masked lower overrides).')
      useCustomizeStore.getState().triggerResolutionRefresh()
    } catch (err: unknown) {
      // Even if customize backend/storage fails, host recovery still switches safely.
      useCustomizeStore.getState().setSessionRecovery(true)
      setActiveBundle(null)
      setStatusMessage(
        `Switched to original locally (${err instanceof Error ? err.message : String(err)}).`,
      )
    }
  }

  const handleInherit = async () => {
    try {
      const res = await restoreCustomizeRole(getCustomizeClient(), {
        expectedRoot: useCustomizeStore.getState().root,
        kind: { kind: 'use_inherited' },
        scope: instanceScope,
        selector: { kind: 'instance', instance: instanceId },
        roleId,
        instance: instanceId,
        context: buildResolutionContext(),
      })
      useCustomizeStore.getState().setRoot(res.root)
      if (res.resolution) {
        setResolution(res.resolution)
        useCustomizeStore.getState().setResolution(instanceId, res.resolution)
      }
      setStatusMessage('Cleared instance override; inheriting from broader scope.')
      useCustomizeStore.getState().triggerResolutionRefresh()
    } catch (err: unknown) {
      setStatusMessage(
        `Inherit failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const handleUndo = async () => {
    const reverse =
      useCustomizeStore.getState().lastReverseDeltaByInstance[instanceId]
    if (!reverse) return
    try {
      const res = await restoreCustomizeRole(getCustomizeClient(), {
        expectedRoot: useCustomizeStore.getState().root,
        kind: { kind: 'undo_last_customization', reverse },
        scope: reverse.scope,
        selector: reverse.selector,
        roleId,
        instance: instanceId,
        context: buildResolutionContext(),
      })
      useCustomizeStore.getState().setRoot(res.root)
      if (res.resolution) {
        setResolution(res.resolution)
        useCustomizeStore.getState().setResolution(instanceId, res.resolution)
      }
      setStatusMessage('Undid last customization (user files and drafts preserved).')
      useCustomizeStore.getState().triggerResolutionRefresh()
    } catch (err: unknown) {
      setStatusMessage(
        `Undo refused: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const handleRecoverSession = () => {
    // Pure host recovery: requires ZERO writes to customize store/storage (BS-011, V1-17).
    useCustomizeStore.getState().setSessionRecovery(true)
    useCustomizeStore.getState().stopComparePreview()
    setActiveBundle(null)
    setStatusMessage('Session recovery active: showing shipped original Review.')
  }

  const handleSettingChange = (key: string, value: unknown) => {
    const next = { ...settingsValues, [key]: value }
    useCustomizeStore.getState().setSettingsValues(settingsRef, next)
    void getCustomizeClient()
      .putSettings(settingsRef, {
        requestId: `settings-${settingsRef}-${Date.now()}`,
        expectedRoot: useCustomizeStore.getState().root,
        values: next,
      })
      .then((saved) => {
        useCustomizeStore.getState().setRoot(saved.root)
        useCustomizeStore.getState().setSettingsValues(settingsRef, saved.values)
      })
      .catch((err: unknown) => {
        setStatusMessage(`Setting not saved: ${errorText(err)}`)
      })
  }

  const ensurePreviewVariantInstalled = async () => {
    if (!activePreview) throw new Error('No active preview session.')
    const client = getCustomizeClient()
    const store = useCustomizeStore.getState()
    let currentRoot = store.root
    const draft = store.drafts[activePreview.draftId]
    if (!draft?.installed) {
      const targetBundle = draft?.bundle ?? activePreview.bundle
      const targetRevision = draft?.revision ?? activePreview.revision
      const evalRes = draft?.evaluation
        ? {
            report: draft.evaluation,
            installable: draft.evaluation.failed.length === 0,
            root: currentRoot,
            localEvaluation: { ok: true, errors: [] as string[] },
          }
        : await evaluateCustomizeDraft(client, {
            bundle: targetBundle,
            revision: targetRevision,
          })
      if (!evalRes.installable) {
        throw new Error(
          evalRes.localEvaluation.errors.join('; ') || 'Evaluation failed.',
        )
      }
      const installed = await installCustomizeVariant(client, {
        expectedRoot: evalRes.root,
        revision: targetRevision,
        evaluation: evalRes.report,
        fromDraft: draft
          ? {
              draftId: draft.draft.draftId,
              draftRevision: draft.draft.draftRevision,
            }
          : null,
      })
      currentRoot = installed.root
      useCustomizeStore.getState().setRoot(installed.root)
      if (draft) {
        useCustomizeStore.getState().saveDraft({
          ...draft,
          evaluation: evalRes.report,
          installed: true,
          updatedAt: Date.now(),
        })
      }
    }
    return { client, currentRoot }
  }

  const handleSaveForLaterFromPreview = async () => {
    if (!activePreview) return
    try {
      await ensurePreviewVariantInstalled()
      useCustomizeStore.getState().stopComparePreview()
      setStatusMessage('Saved for later (installed without activating).')
    } catch (err: unknown) {
      setStatusMessage(
        `Save for later refused: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const handleActivateFromPreview = async (
    scopeChoice: 'use_here' | 'my_project',
  ) => {
    if (!activePreview) return
    if (scopeChoice === 'my_project' && !projectId) return
    try {
      const { client, currentRoot } = await ensurePreviewVariantInstalled()

      const res = await activateCustomizeBinding(client, {
        expectedRoot: currentRoot,
        owner,
        instance: instanceId,
        roleId,
        projectId,
        scopeChoice,
        revision: {
          variant: activePreview.revision.variantId,
          revision: activePreview.revision.revisionId,
        },
      })
      useCustomizeStore
        .getState()
        .noteProjectChoice(instanceId, scopeChoice === 'my_project')
      useCustomizeStore.getState().setRoot(res.root)
      const revDelta = res.reverse ?? res.delta
      if (revDelta) {
        useCustomizeStore.getState().recordReverseDelta(instanceId, revDelta)
      }
      useCustomizeStore.getState().stopComparePreview()
      useCustomizeStore.getState().triggerResolutionRefresh()
    } catch (err: unknown) {
      setStatusMessage(
        `Activation refused: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const handleExtractAsBlock = async () => {
    if (!activeBundle) return
    try {
      const extracted = await useBlockReuseStore
        .getState()
        .extractCustomizeBundle({
          bundle: activeBundle,
          settingsOverrides: settingsValues,
        })
      setStatusMessage(
        `Extracted block ${extracted.definitionId}@${extracted.revisionId}.`,
      )
    } catch (err: unknown) {
      setStatusMessage(
        `Extract failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  const isCustomized = !sessionRecoveryActive && activeBundle !== null
  const activeModuleId = isCustomized ? activeBundle.moduleId : roleId
  const framed =
    isCustomized && !isHostDrawn(activeBundle) ? activeBundle : null
  const drawn = isCustomized && isHostDrawn(activeBundle) ? activeBundle : null

  const liveGrouping = useMemo(
    () =>
      drawn
        ? groupingFor(drawn, settingsValues, () => {
            const controller = controllerRef.current
            void controller?.markVerifiedOperation(
              controller.currentEpoch,
              'refresh',
            )
          })
        : null,
    [drawn, settingsValues, groupingFor],
  )
  const previewDrawn =
    activePreview && isHostDrawn(activePreview.bundle)
      ? activePreview.bundle
      : null
  const previewGrouping = useMemo(
    () => (previewDrawn ? groupingFor(previewDrawn, settingsValues) : null),
    [previewDrawn, settingsValues, groupingFor],
  )
  const previewing = Boolean(activePreview && previewBridgeController)
  const liveView = useMemo<ReviewHostView>(
    () => ({
      grouping: liveGrouping,
      readOnly: previewing,
      refreshNonce,
    }),
    [liveGrouping, previewing, refreshNonce],
  )
  const candidateView = useMemo<ReviewHostView>(
    () => ({ grouping: previewGrouping, readOnly: true, refreshNonce }),
    [previewGrouping, refreshNonce],
  )
  const projectStillMasked =
    customizeState.projectChoiceByInstance[instanceId] &&
    resolution?.effectiveScope?.kind === 'instance'

  return (
    <div
      ref={hostRootRef}
      data-slot="role-module-host"
      data-role-id={roleId}
      data-instance-id={instanceId}
      data-active-module-id={activeModuleId}
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      {/* Trusted Host Customize & Recovery Bar OUTSIDE any guest iframe */}
      {!view.arranging && instanceId && (
        <CustomizeHostBar
          roleId={roleId}
          instanceId={instanceId}
          projectName={projectTitle}
          resolution={resolution}
          activeModuleId={activeModuleId}
          isCustomized={isCustomized}
          sessionRecoveryActive={sessionRecoveryActive}
          hasUndoDelta={Boolean(
            customizeState.lastReverseDeltaByInstance[instanceId],
          )}
          pendingSwap={Boolean(swapStatus?.pendingSwap)}
          deferredReason={swapStatus?.deferredReasons[0] ?? null}
          statusMessage={statusMessage}
          settingsSchema={activeBundle?.settingsSchema}
          settingsValues={settingsValues}
          onOpenCustomize={() =>
            useCustomizeStore.getState().openDrawer({
              roleId,
              instanceId,
              projectId,
              projectName: projectTitle,
              workspaceId,
              owner,
            })
          }
          onUseOriginal={() => void handleUseOriginal()}
          onInherit={() => void handleInherit()}
          onUndo={() => void handleUndo()}
          onRecoverSession={handleRecoverSession}
          onExitRecovery={() =>
            useCustomizeStore.getState().setSessionRecovery(false)
          }
          onSettingChange={handleSettingChange}
          onExtractAsBlock={() => void handleExtractAsBlock()}
        />
      )}

      {projectStillMasked && (
        <div
          role="status"
          data-slot="customize-binding-still-wins"
          className="flex items-center justify-between gap-2 border-b border-separator bg-ochre-container px-3 py-1 text-xs text-ochre-ink"
        >
          <span>
            “Use here” still wins for this Review, so the project choice is not
            shown here.
          </span>
          <button
            type="button"
            data-slot="customize-remove-use-here"
            className="shrink-0 underline underline-offset-2"
            onClick={() => void handleInherit()}
          >
            Remove it
          </button>
        </div>
      )}
      {framed && !previewing && (
        <GuestRefreshAction onRefresh={() => setRefreshNonce((n) => n + 1)} />
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* One live Review in one place: preview wraps it without
              remounting it, so what is typed in it stays. */}
          <ComparePreview
            active={previewing}
            stockView={
              <>
                {unknownRoleError && !sessionRecoveryActive && !previewing ? (
                  <div
                    data-slot="customize-unknown-role"
                    role="alert"
                    className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm"
                  >
                    <p className="font-medium">
                      Unknown role: <code>{roleId}</code>
                    </p>
                    <p className="text-muted-foreground">{unknownRoleError}</p>
                  </div>
                ) : null}
                {framed && (
                  <div
                    hidden={previewing}
                    className="flex min-h-0 flex-1 flex-col overflow-hidden"
                  >
                    <BundleSandboxedView
                      bundle={framed}
                      reviewBridge={liveBridgeController.host}
                      settings={settingsValues}
                      inputs={view.inputs}
                      revokedReason={revokedReason}
                      refreshNonce={refreshNonce}
                      onOutput={view.output}
                      onEmit={view.emit}
                      onInteractionState={(state) =>
                        swapController?.setIframeInteraction(state)
                      }
                      onGuestError={(err) =>
                        setStatusMessage(
                          `Custom view failed: ${err.message}. Use Recovery controls above.`,
                        )
                      }
                      onReauthorize={() => {
                        setRevokedReason(null)
                        setReauthEpoch((n) => n + 1)
                      }}
                    />
                  </div>
                )}
                {(!framed || previewing) &&
                  !(unknownRoleError && !sessionRecoveryActive) && (
                    <ReviewHostViewContext value={liveView}>
                      {renderStock()}
                    </ReviewHostViewContext>
                  )}
              </>
            }
            candidateBundle={activePreview?.bundle}
            candidateBridge={previewBridgeController?.host}
            candidateView={
              previewDrawn ? (
                // Its own instance path, so it takes none of the live
                // module's actions.
                <InstanceProvider path={`${view.path}#preview`}>
                  <ReviewHostViewContext value={candidateView}>
                    {renderStock()}
                  </ReviewHostViewContext>
                </InstanceProvider>
              ) : undefined
            }
            candidateSettings={settingsValues}
            journal={activePreview?.journal ?? []}
            projectName={projectTitle}
            projectId={projectId}
            installable={Boolean(
              activePreview &&
                (customizeState.drafts[activePreview.draftId]?.evaluation
                  ?.failed.length === 0 ||
                  !customizeState.drafts[activePreview.draftId]?.evaluation),
            )}
            onSaveForLater={() => {
              void handleSaveForLaterFromPreview()
            }}
            onUseHere={() => {
              void handleActivateFromPreview('use_here')
            }}
            onUseInProject={() => {
              void handleActivateFromPreview('my_project')
            }}
            onCancel={() => {
              if (!activePreview) return
              void getCustomizeClient()
                .previewStop({
                  sessionId: activePreview.sessionId,
                  released: [activePreview.surfaceId],
                })
                .catch((err: unknown) => {
                  setStatusMessage(`Preview not closed: ${errorText(err)}`)
                })
              useCustomizeStore.getState().stopComparePreview()
            }}
          />
        </div>

        {drawerOpenForMe && (
          <CustomizeDrawer
            open={drawerOpenForMe}
            onClose={() => useCustomizeStore.getState().closeDrawer()}
          />
        )}
      </div>
    </div>
  )
}
