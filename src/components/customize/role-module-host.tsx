// SOURCING: Generic role-resolution wrapper for customizable ModuleInstances
// (v1-wire-contract.md §3). Stock `theorem.code.review` AND any user/agent-authored
// variant resolve through the SAME `theorem-customize` role resolution path.
// Mounts the trusted Host Customize & Recovery Bar OUTSIDE any guest iframe and
// OUTSIDE the guest ErrorBoundary so keyboard recovery survives guest crashes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useComposerReferences } from '@/components/chat/composer-references'
import { useCodeWorkspace } from '@/components/pages/code-modules'
import { useHasEventRoute, useModuleAction } from '@/components/pages/page-runtime'
import { useShell } from '@/components/shell/shell-state'
import {
  activateCustomizeBinding,
  installCustomizeVariant,
  restoreCustomizeRole,
} from '@/lib/customize/authoring'
import { getCustomizeClient } from '@/lib/customize/client'
import {
  BROWSER_TARGET_PROFILE,
  REVIEW_ROLE_ID,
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
  const { projectId, projectTitle, workspaceId, runtime } = useCodeWorkspace()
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
  const [revokedReason, setRevokedReason] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [swapStatus, setSwapStatus] = useState<SafeBoundaryStatus | null>(null)
  const hostRootRef = useRef<HTMLDivElement | null>(null)

  const settingsRef = `settings:${instanceId}`
  const settingsValues = customizeState.settingsByRef[settingsRef] ?? {}

  const owner = runtime?.account ?? customizeState.activeOwner ?? 'local'
  const repoId = workspaceId ?? 'default-repo'
  const worktreeId = runtime?.key ?? workspaceId ?? 'default-worktree'

  // Safe-boundary swap controller with epoch fencing and startup reconciliation.
  const swapController = useMemo(
    () =>
      new SafeBoundarySwapController({
        targetInstance: instanceId,
        client: getCustomizeClient(),
        onStatusChange: setSwapStatus,
        onFallback: (_candidate, _reason, message) => {
          setStatusMessage(
            `Custom view unavailable (${message}); fell back to original.`,
          )
          setActiveBundle(null)
        },
      }),
    [instanceId],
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
        await client
          .ensureInstance({ instance: instanceId, role: roleId, settingsRef })
          .catch(() => {})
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
        setResolution(described.resolution)
        useCustomizeStore.getState().setResolution(instanceId, described.resolution)

        const eff = described.resolution.effective
        if (eff.moduleId === roleId) {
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
        try {
          const settingsRes = await client.getSettings(settingsRef)
          if (active) {
            useCustomizeStore
              .getState()
              .setSettingsValues(settingsRef, settingsRes.values)
          }
        } catch {
          // Use manifest defaults if no custom settings saved yet.
        }

        setActiveBundle(bundle)
        setStatusMessage(null)
      } catch {
        // Offline or customize service not configured: fall back cleanly to stock original.
        if (active) {
          setActiveBundle(null)
        }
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
        onAccessRevoked: (reason) => {
          if (!previewMode) setRevokedReason(reason)
        },
        onSelectFile: (target) => {
          view.output('selectedFile', {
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
          view.output('selectedFile', item)
          if (hasEditFileRoute()) {
            view.emit('editFile', item)
          }
        },
        onInspectHistorical: (input) => {
          if (hasInspectHistoricalRoute()) {
            view.emit('inspectHistorical', input)
          }
        },
        onAttachToDraft: (targetDraftId, reference) => {
          if (hasAddedRoute()) {
            view.emit('added', reference)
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
      view,
      hasEditFileRoute,
      hasInspectHistoricalRoute,
      hasAddedRoute,
      defaultDraftKey,
      swapController,
    ],
  )

  const liveBridgeController = useMemo(
    () => buildReviewBridge(false),
    [buildReviewBridge],
  )
  useEffect(() => () => liveBridgeController.dispose(), [liveBridgeController])

  const previewBridgeController = useMemo(
    () => (activePreview ? buildReviewBridge(true) : null),
    [activePreview, buildReviewBridge],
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
              journal={previewBridgeController.previewJournal}
              projectName={projectTitle}
              projectId={projectId}
              installable={Boolean(
                customizeState.drafts[activePreview.draftId]?.evaluation
                  ?.failed.length === 0 ||
                  !customizeState.drafts[activePreview.draftId]?.evaluation,
              )}
              onSaveForLater={() => {
                const draft = customizeState.drafts[activePreview.draftId]
                if (!draft?.evaluation) return
                void installCustomizeVariant(getCustomizeClient(), {
                  expectedRoot: useCustomizeStore.getState().root,
                  revision: draft.revision,
                  evaluation: draft.evaluation,
                  fromDraft: {
                    draftId: draft.draft.draftId,
                    draftRevision: draft.draft.draftRevision,
                  },
                }).then((res) => {
                  useCustomizeStore.getState().setRoot(res.root)
                  useCustomizeStore.getState().stopComparePreview()
                  setStatusMessage(
                    'Saved for later (installed without activating).',
                  )
                })
              }}
              onUseHere={() => {
                void activateCustomizeBinding(getCustomizeClient(), {
                  expectedRoot: useCustomizeStore.getState().root,
                  owner,
                  instance: instanceId,
                  roleId,
                  projectId,
                  scopeChoice: 'use_here',
                  revision: {
                    variant: activePreview.revision.variantId,
                    revision: activePreview.revision.revisionId,
                  },
                }).then((res) => {
                  useCustomizeStore.getState().setRoot(res.root)
                  if (res.delta) {
                    useCustomizeStore
                      .getState()
                      .recordReverseDelta(instanceId, res.delta)
                  }
                  useCustomizeStore.getState().stopComparePreview()
                  useCustomizeStore.getState().triggerResolutionRefresh()
                })
              }}
              onUseInProject={() => {
                if (!projectId) return
                void activateCustomizeBinding(getCustomizeClient(), {
                  expectedRoot: useCustomizeStore.getState().root,
                  owner,
                  instance: instanceId,
                  roleId,
                  projectId,
                  scopeChoice: 'my_project',
                  revision: {
                    variant: activePreview.revision.variantId,
                    revision: activePreview.revision.revisionId,
                  },
                }).then((res) => {
                  useCustomizeStore.getState().setRoot(res.root)
                  if (res.delta) {
                    useCustomizeStore
                      .getState()
                      .recordReverseDelta(instanceId, res.delta)
                  }
                  useCustomizeStore.getState().stopComparePreview()
                  useCustomizeStore.getState().triggerResolutionRefresh()
                })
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
              onReauthorize={() => setRevokedReason(null)}
            />
          ) : (
            renderStock()
          )}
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
