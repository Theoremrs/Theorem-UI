// SOURCING: Generic role-resolution wrapper for customizable ModuleInstances
// (v1-wire-contract.md §3). Stock `theorem.code.review` AND any user/agent-authored
// variant resolve through the SAME `theorem-customize` role resolution path.
// Mounts the trusted Host Customize & Recovery Bar OUTSIDE any guest iframe and
// OUTSIDE the guest ErrorBoundary so keyboard recovery survives guest crashes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useComposerReferences } from '@/components/chat/composer-references'
import { useReviewFeedback } from '@/components/code/review-comments'
import { workspaceIdOf } from '@/components/ide/follow'
import { useHasEventRoute, useModuleAction } from '@/components/pages/page-runtime'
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
} from '@/lib/customize/authoring'
import { getCustomizeClient } from '@/lib/customize/client'
import {
  BROWSER_TARGET_PROFILE,
  CustomizeRefusalError,
  REVIEW_ROLE_ID,
  REVIEW_SHIPPED_ARTIFACT_DIGEST,
  validateBundleAgainstRole,
} from '@/lib/customize/contracts'
import type {
  CustomizeArtifactBundle,
  ResolutionResult,
  ScopeKey,
} from '@/lib/customize/contracts'
import { SafeBoundarySwapController } from '@/lib/customize/controller'
import type { SafeBoundaryStatus } from '@/lib/customize/controller'
import { createScopedReviewBridge } from '@/lib/customize/review-bridge'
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

export function RoleModuleHost({
  definition,
  view,
  renderStock,
}: RoleModuleHostProps) {
  const roleId = definition.id
  const instanceId = view.instanceId
  const { output: viewOutput, emit: viewEmit } = view
  const { project } = useActiveProject()
  const { runtime } = useWorkspaceRuntime(project?.projectId)
  const projectId = runtime?.projectId ?? project?.projectId
  const workspaceId =
    runtime?.workspaceId ?? (projectId ? workspaceIdOf(projectId) : undefined)
  const projectTitle = project?.title ?? 'Workspace'
  const threadId = useShell((s) => s.chatThreadId)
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
  const activeAttemptByInstanceRef = useRef<string | null>(null)

  const settingsRef = `settings:${instanceId}`
  const settingsValues = customizeState.settingsByRef[settingsRef] ?? {}

  const owner = runtime?.account ?? customizeState.activeOwner ?? 'local'
  const repoId = workspaceId ?? 'default-repo'
  const worktreeId = runtime?.key ?? workspaceId ?? 'default-worktree'

  // Safe-boundary swap controller with epoch fencing, draft checkpointing, and startup reconciliation.
  const swapController = useMemo(
    () =>
      new SafeBoundarySwapController({
        targetInstance: instanceId,
        client: getCustomizeClient(),
        onStatusChange: setSwapStatus,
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
      }),
    [instanceId, roleId],
  )

  useEffect(() => {
    const rootEl = hostRootRef.current
    const detach = rootEl
      ? swapController.attachDomListeners(rootEl)
      : undefined
    void swapController.reconcileOnStartup([instanceId]).catch(() => {})
    return () => {
      detach?.()
      swapController.dispose()
    }
  }, [swapController, instanceId])

  // Resolve this role instance through `theorem-customize` (same path for stock AND authored variants!).
  useEffect(() => {
    if (view.arranging || sessionRecoveryActive) return
    let active = true
    const client = getCustomizeClient()
    const wsId = workspaceId ?? 'workspace'

    void (async () => {
      try {
        const ensured = await client
          .ensureInstance({ instance: instanceId, role: roleId, settingsRef })
          .catch(() => null)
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
        } catch {
          // Use manifest defaults if no custom settings saved yet.
        }

        if (!active) return
        pendingBundlesRef.current.set(eff.artifactDigest, bundle)
        const attemptId =
          activeAttemptByInstanceRef.current ??
          `resolve-${instanceId}-${eff.artifactDigest.slice(-12)}`
        await swapController.stageSwap({
          attemptId,
          requestId: `swap-${attemptId}`,
          targetInstance: instanceId,
          implementation: eff,
          revision: described.resolution.effectiveRevision ?? null,
          verifyReady: async () => {
            if (!bundle.exportFunction) return { ok: true }
            const dry = await executeBundleExportPure(
              bundle,
              {
                projectId: projectId ?? 'default',
                workspaceId: wsId,
                repoId,
                worktreeId,
                headOid: '0000000000000000000000000000000000000000',
                sourceKind: 'working',
                attribution: null,
                files: [],
              },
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
        // Offline or customize service not configured: fall back cleanly to stock original.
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
        onAttachToDraft: (targetDraftId, reference) => {
          if (hasAddedRoute()) {
            viewEmit('added', reference)
            return
          }
          useComposerReferences
            .getState()
            .addForDraft(targetDraftId || defaultDraftKey, reference)
        },
        onVerifiedRefresh: () => {
          void swapController.markVerifiedOperation(
            swapController.currentEpoch,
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
      defaultDraftKey,
      swapController,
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
        return res.ok ? res.value : null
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

  // Forward PageRuntime `refresh` / `showDiff` actions to guest when customized.
  useModuleAction('refresh', () => {
    setRefreshNonce((n) => n + 1)
  })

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
      .catch(() => {})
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
      activeAttemptByInstanceRef.current = res.attemptId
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

  return (
    <div
      ref={hostRootRef}
      data-slot="role-module-host"
      data-role-id={roleId}
      data-active-module-id={activeModuleId}
      className="flex h-full min-h-0 flex-col overflow-hidden"
    >
      {/* Trusted Host Customize & Recovery Bar OUTSIDE any guest iframe */}
      {!view.arranging && (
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

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {activePreview && previewBridgeController ? (
            <ComparePreview
              stockView={renderStock()}
              candidateBundle={activePreview.bundle}
              candidateBridge={previewBridgeController.host}
              candidateSettings={settingsValues}
              journal={activePreview.journal}
              projectName={projectTitle}
              projectId={projectId}
              installable={Boolean(
                customizeState.drafts[activePreview.draftId]?.evaluation
                  ?.failed.length === 0 ||
                  !customizeState.drafts[activePreview.draftId]?.evaluation,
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
                void getCustomizeClient()
                  .previewStop({
                    sessionId: activePreview.sessionId,
                    released: [activePreview.surfaceId],
                  })
                  .catch(() => {})
                useCustomizeStore.getState().stopComparePreview()
              }}
            />
          ) : unknownRoleError && !sessionRecoveryActive ? (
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
          ) : isCustomized && activeBundle ? (
            <BundleSandboxedView
              bundle={activeBundle}
              reviewBridge={liveBridgeController.host}
              settings={settingsValues}
              inputs={view.inputs}
              revokedReason={revokedReason}
              refreshNonce={refreshNonce}
              onOutput={view.output}
              onEmit={view.emit}
              onInteractionState={(state) =>
                swapController.setIframeInteraction(state)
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
          ) : (
            renderStock()
          )}
        </div>

        {drawerOpenForMe && (
          <CustomizeDrawer
            open={drawerOpenForMe}
            onClose={() => useCustomizeStore.getState().closeDrawer()}
            onRecoverLayout={handleRecoverSession}
          />
        )}
      </div>
    </div>
  )
}
