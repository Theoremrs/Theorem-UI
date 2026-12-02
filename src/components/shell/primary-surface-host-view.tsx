// SOURCING: Base UI Menu via components/coss/menu (keyboard-accessible surface
// selector with Arrow/Enter/Escape and trigger focus restoration), React Error
// Boundary isolating generated surfaces from host recovery chrome,
// PrimarySurfaces (lib/blocks/primary-surface-host.ts) and authenticated
// scoped preferences (lib/theorem/primary-surface-preferences.ts).
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ComponentType, ErrorInfo, ReactNode, RefObject } from 'react'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  DOCUMENT_HOST_PROFILE,
  PrimarySurface,
  describeFinding,
  describeSkippedPlacement,
  packageKey,
  primarySurfaces,
  resolveRegistration,
} from '@/lib/blocks/primary-surface-host'
import type {
  CompatibilityFinding,
  HostProfile,
  PrimarySurfaceOwner,
  PrimarySurfaceProps,
  PrimarySurfaces,
  SkippedPlacement,
  SurfacePackage,
  SurfaceRegistration,
  SurfaceRole,
} from '@/lib/blocks/primary-surface-host'
import type { SurfaceViewStateOutcome } from '@/lib/blocks/primary-surface-view-state'
import {
  primarySurfaceOwnerKey,
  primarySurfaceScopeKey,
  selectPrimarySurfacePreference,
  usePrimarySurfacePreferences,
} from '@/lib/theorem/primary-surface-preferences'
import type { PrimarySurfaceSyncStatus } from '@/lib/theorem/primary-surface-preferences'
import { cn } from '@/lib/utils'
import {
  getPrimarySurfaceMeta,
  usePrimarySurfaceCatalogRevision,
} from './generated-primary-surface'
import { useSessionIdentity } from './projects'

interface SurfaceDisclosure {
  readonly id: string
  readonly tone: 'alert' | 'status'
  readonly message: string
  readonly dismissible?: boolean
}

interface CandidateSurface {
  readonly registration: SurfaceRegistration
  readonly key: string
  readonly title: string
  readonly isFallback: boolean
  readonly findings: ReadonlyArray<CompatibilityFinding>
}

interface ErrorBoundaryProps {
  surfacePackage: SurfacePackage | undefined
  isFallback: boolean
  onCrash: (detail: { package: SurfacePackage; message: string }) => void
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | undefined
}

/**
 * Isolates failures inside a generated primary surface so the host's
 * independent shipping-shell recovery chrome outside this boundary always
 * remains mounted, visible, and keyboard-operable.
 */
class PrimarySurfaceErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: undefined }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    if (this.props.surfacePackage) {
      this.props.onCrash({
        package: this.props.surfacePackage,
        message: error.message || String(error),
      })
    }
  }

  render() {
    const { error } = this.state
    const { surfacePackage, isFallback, children } = this.props
    if (!error) return children
    const label = surfacePackage
      ? `${getPrimarySurfaceMeta(surfacePackage)?.title ?? surfacePackage.id} (${packageKey(surfacePackage)})`
      : 'Primary surface'
    return (
      <div
        role="alert"
        data-slot="primary-surface-crash-fallback"
        className="flex h-full w-full flex-col items-center justify-center gap-3 bg-sheet px-6 text-center text-ink"
      >
        <p className="font-heading text-base font-medium">
          {label} stopped unexpectedly
        </p>
        <p className="max-w-lg text-sm text-ink-muted">
          {error.message || 'An unexpected error occurred while rendering this surface.'}
        </p>
        <p className="max-w-lg text-xs text-ink-faint">
          {isFallback
            ? 'Your project documents and edits remain stored in Theorem.'
            : 'Your project documents and edits remain intact. Use “Return to shipping shell” in the host bar above to recover.'}
        </p>
      </div>
    )
  }
}

function surfaceLabel(pkg: SurfacePackage): string {
  const meta = getPrimarySurfaceMeta(pkg)
  return meta?.title ?? pkg.id
}

function PrimarySurfaceChrome({
  activePackage,
  isFallbackActive,
  candidates,
  disclosure,
  syncStatus,
  onSelect,
  onRecoverToShippingShell,
  onDismissDisclosure,
  selectorTriggerRef,
  recoveryButtonRef,
}: {
  activePackage: SurfacePackage | undefined
  isFallbackActive: boolean
  candidates: ReadonlyArray<CandidateSurface>
  disclosure: SurfaceDisclosure | undefined
  syncStatus: PrimarySurfaceSyncStatus
  onSelect: (pkg: SurfacePackage) => void
  onRecoverToShippingShell: () => void
  onDismissDisclosure: () => void
  selectorTriggerRef: RefObject<HTMLButtonElement | null>
  recoveryButtonRef: RefObject<HTMLButtonElement | null>
}) {
  const activeKey = activePackage ? packageKey(activePackage) : ''
  const activeTitle = activePackage
    ? surfaceLabel(activePackage)
    : 'Theorem Shell'

  return (
    <div
      data-slot="primary-surface-chrome"
      role="region"
      aria-label="Primary surface controls"
      className="z-30 flex shrink-0 flex-col border-b border-separator bg-rail text-ink"
    >
      <div className="flex min-h-9 items-center gap-2 px-3 py-1 text-xs">
        <Menu>
          <MenuTrigger
            ref={selectorTriggerRef}
            data-slot="primary-surface-selector"
            aria-label="Primary surface"
            className={cn(
              'inline-flex min-h-7 items-center gap-1.5 rounded-md border border-separator bg-popover/80 px-2.5 py-1 text-xs font-medium text-ink transition-colors outline-none',
              'hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11',
            )}
          >
            <Icon.Apps aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
            <span className="truncate">{activeTitle}</span>
            {activePackage && !isFallbackActive && (
              <span className="text-[11px] text-ink-faint">
                v{activePackage.version}
              </span>
            )}
            <Icon.ChevronDown
              aria-hidden
              className="size-3.5 shrink-0 text-ink-muted"
            />
          </MenuTrigger>
          <MenuPopup align="start" className="min-w-64 max-w-80">
            <MenuGroup>
              <MenuGroupLabel>Primary surface</MenuGroupLabel>
              <MenuRadioGroup
                value={activeKey}
                onValueChange={(nextKey) => {
                  const match = candidates.find(
                    (candidate) => candidate.key === nextKey,
                  )
                  if (match) onSelect(match.registration.package)
                }}
              >
                {candidates.map((candidate) => {
                  const incompatible = candidate.findings.length > 0
                  const reasonText = incompatible
                    ? candidate.findings.map(describeFinding).join('; ')
                    : undefined
                  return (
                    <MenuRadioItem
                      key={candidate.key}
                      value={candidate.key}
                      closeOnClick
                      data-surface-option={candidate.key}
                      data-surface-incompatible={incompatible || undefined}
                      aria-description={reasonText}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate">{candidate.title}</span>
                          <span className="text-[11px] text-ink-faint">
                            {candidate.isFallback
                              ? 'Default'
                              : `v${candidate.registration.package.version}`}
                          </span>
                          {incompatible && (
                            <span className="text-[11px] text-ink-muted">
                              Incompatible
                            </span>
                          )}
                        </span>
                        {reasonText && (
                          <span className="truncate text-[11px] text-ink-faint">
                            {reasonText}
                          </span>
                        )}
                      </span>
                    </MenuRadioItem>
                  )
                })}
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>

        {!isFallbackActive && (
          <Button
            ref={recoveryButtonRef}
            type="button"
            size="xs"
            variant="outline"
            data-slot="primary-surface-recovery"
            onClick={onRecoverToShippingShell}
            className="min-h-7 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:min-h-11"
          >
            Return to shipping shell
          </Button>
        )}

        <div className="ms-auto flex items-center gap-2 text-[11px] text-ink-faint">
          {syncStatus === 'saving' && (
            <span role="status" aria-live="polite">
              Saving surface preference…
            </span>
          )}
        </div>
      </div>

      {disclosure && (
        <div
          role={disclosure.tone === 'alert' ? 'alert' : 'status'}
          aria-live={disclosure.tone === 'alert' ? 'assertive' : 'polite'}
          data-slot="primary-surface-disclosure"
          data-disclosure-tone={disclosure.tone}
          className="flex items-center gap-2 border-t border-separator bg-popover/90 px-3 py-1.5 text-xs text-ink"
        >
          <span className="min-w-0 flex-1">{disclosure.message}</span>
          {disclosure.dismissible && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label="Dismiss surface notice"
              onClick={onDismissDisclosure}
              className="shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Dismiss
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export interface PrimarySurfaceShellHostProps {
  role: SurfaceRole
  projectId: string
  threadId: string | undefined
  resourceType?: string
  profile?: HostProfile
  registry?: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>
  /** Optional explicit owner identity; defaults to authenticated session bootstrap identity. */
  identity?: PrimarySurfaceOwner
}

/**
 * Product primary-surface host: reconciles authenticated `(tenantId, principalId,
 * projectId, role)` preferences with `PrimarySurfaces`, exposes a calm keyboard-
 * accessible surface selector, wraps the active surface in an error boundary,
 * surfaces every skipped-placement / revocation / view-state disclosure, and
 * keeps an independent shipping-shell recovery control mounted outside the
 * generated surface's error boundary and sandbox.
 */
export function PrimarySurfaceShellHost({
  role,
  projectId,
  threadId,
  resourceType = 'project',
  profile = DOCUMENT_HOST_PROFILE,
  registry = primarySurfaces,
  identity: explicitIdentity,
}: PrimarySurfaceShellHostProps) {
  const sessionIdentity = useSessionIdentity()
  const activeIdentity = explicitIdentity ?? sessionIdentity

  const registryRevision = useSyncExternalStore(
    registry.subscribe,
    registry.revision,
  )
  usePrimarySurfaceCatalogRevision()

  const prefState = usePrimarySurfacePreferences()
  const scope = useMemo(
    () =>
      activeIdentity
        ? {
            tenantId: activeIdentity.tenantId,
            principalId: activeIdentity.principalId,
            projectId,
            role,
          }
        : undefined,
    [activeIdentity, projectId, role],
  )
  const scopeKey = scope ? primarySurfaceScopeKey(scope) : undefined
  const ownerKey = activeIdentity
    ? primarySurfaceOwnerKey(activeIdentity)
    : undefined
  const savedPreference = selectPrimarySurfacePreference(prefState, scope)
  const preferencesLoadedForOwner =
    ownerKey !== undefined && prefState.loadedOwnerKey === ownerKey

  useEffect(() => {
    if (explicitIdentity) {
      usePrimarySurfacePreferences.getState().activateOwner(explicitIdentity)
    }
  }, [explicitIdentity])

  const [revokedDisclosure, setRevokedDisclosure] = useState<string>()
  const [selectionRefusal, setSelectionRefusal] = useState<string>()
  const [runtimeSkipped, setRuntimeSkipped] = useState<SkippedPlacement>()
  const [crashed, setCrashed] = useState<{
    package: SurfacePackage
    message: string
  }>()
  const [viewStateNotice, setViewStateNotice] = useState<SurfaceDisclosure>()
  const [statusNotice, setStatusNotice] = useState<string>()
  const [boundaryGeneration, setBoundaryGeneration] = useState(0)

  const selectorTriggerRef = useRef<HTMLButtonElement | null>(null)
  const recoveryButtonRef = useRef<HTMLButtonElement | null>(null)
  const previousScopeKeyRef = useRef<string | undefined>(scopeKey)

  // Clear scope-bound transient notices/crash state whenever project or tenant/principal switches.
  useEffect(() => {
    if (previousScopeKeyRef.current === scopeKey) return
    previousScopeKeyRef.current = scopeKey
    setRevokedDisclosure(undefined)
    setSelectionRefusal(undefined)
    setRuntimeSkipped(undefined)
    setCrashed(undefined)
    setViewStateNotice(undefined)
    setStatusNotice(undefined)
    setBoundaryGeneration((n) => n + 1)
    if (scopeKey === undefined) {
      registry.clearSelection(role)
    }
  }, [scopeKey, registry, role])

  // Reconcile the authenticated saved preference for `(tenantId, principalId, projectId, role)`
  // against `registry`. Missing/removed/revoked saved surfaces fall back cleanly to the shipped
  // surface with explicit disclosure and without modifying native project data.
  useEffect(() => {
    if (!scopeKey) return
    if (!preferencesLoadedForOwner && savedPreference === undefined) return
    if (!savedPreference) {
      setRevokedDisclosure(undefined)
      if (registry.selectedFor(role) !== undefined) {
        registry.clearSelection(role)
      }
      return
    }
    const target: SurfacePackage = {
      id: savedPreference.packageId,
      version: savedPreference.version,
    }
    if (
      runtimeSkipped &&
      packageKey(runtimeSkipped.package) === packageKey(target)
    ) {
      if (registry.selectedFor(role) !== undefined) {
        registry.clearSelection(role)
      }
      return
    }
    const currentSelected = registry.selectedFor(role)
    if (
      currentSelected &&
      packageKey(currentSelected) === packageKey(target) &&
      registry.has(target)
    ) {
      setRevokedDisclosure(undefined)
      return
    }
    const dropped = registry.restoreSelection([{ role, package: target }])
    if (dropped.length > 0) {
      registry.clearSelection(role)
      setRevokedDisclosure(
        `Saved surface ${packageKey(target)} is unavailable (removed or revoked). Fell back to the Theorem shipping shell; your project documents and edits were preserved.`,
      )
    } else {
      setRevokedDisclosure(undefined)
    }
  }, [
    scopeKey,
    preferencesLoadedForOwner,
    savedPreference,
    registry,
    registryRevision,
    role,
    runtimeSkipped,
  ])

  const placement = registry.defaultFor(role, resourceType, profile)
  const fallbackReg = registry.fallbackFor(role)
  const activePackage = placement?.ok ? placement.surface.package : undefined
  const isFallbackActive =
    activePackage !== undefined &&
    fallbackReg !== undefined &&
    packageKey(activePackage) === packageKey(fallbackReg.package)
  const staticSkipped = placement?.ok ? placement.skipped : undefined

  const candidates = useMemo<CandidateSurface[]>(() => {
    const entries = registry
      .registrations()
      .filter((reg) => reg.role === role)
      .map((reg) => {
        const key = packageKey(reg.package)
        const isFallback =
          fallbackReg !== undefined && key === packageKey(fallbackReg.package)
        const resolved = resolveRegistration(reg, profile, resourceType)
        return {
          registration: reg,
          key,
          title: surfaceLabel(reg.package),
          isFallback,
          findings: resolved.ok ? [] : resolved.findings,
        }
      })
    entries.sort((a, b) => {
      if (a.isFallback !== b.isFallback) return a.isFallback ? -1 : 1
      return a.title.localeCompare(b.title) || a.key.localeCompare(b.key)
    })
    return entries
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registry, registryRevision, role, fallbackReg, profile, resourceType])

  const focusSelector = useCallback(() => {
    queueMicrotask(() => {
      selectorTriggerRef.current?.focus()
    })
  }, [])

  const handleRecoverToShippingShell = useCallback(() => {
    setCrashed(undefined)
    setRuntimeSkipped(undefined)
    setRevokedDisclosure(undefined)
    setSelectionRefusal(undefined)
    setViewStateNotice(undefined)
    setBoundaryGeneration((n) => n + 1)
    registry.clearSelection(role)
    if (scope) {
      usePrimarySurfacePreferences.getState().clearSelection(scope)
    }
    setStatusNotice(
      'Returned to the Theorem shipping shell. Your project documents and edits were preserved.',
    )
    focusSelector()
  }, [registry, role, scope, focusSelector])

  const handleSelect = useCallback(
    (pkg: SurfacePackage) => {
      const isChoosingFallback =
        fallbackReg !== undefined &&
        packageKey(pkg) === packageKey(fallbackReg.package)
      if (isChoosingFallback) {
        handleRecoverToShippingShell()
        return
      }
      const result = registry.select(pkg, resourceType, profile)
      if (!result.ok) {
        setSelectionRefusal(
          `Could not switch to ${packageKey(pkg)}: ${result.findings.map(describeFinding).join('; ')}.`,
        )
        return
      }
      setCrashed(undefined)
      setRuntimeSkipped(undefined)
      setRevokedDisclosure(undefined)
      setSelectionRefusal(undefined)
      setViewStateNotice(undefined)
      setStatusNotice(undefined)
      setBoundaryGeneration((n) => n + 1)
      if (scope) {
        const meta = getPrimarySurfaceMeta(pkg)
        usePrimarySurfacePreferences.getState().setSelection(scope, {
          packageId: pkg.id,
          version: pkg.version,
          ...(meta?.documentId !== undefined && { documentId: meta.documentId }),
        })
      }
    },
    [fallbackReg, handleRecoverToShippingShell, registry, resourceType, profile, scope],
  )

  const handleRuntimeSkipped = useCallback(
    (skipped: SkippedPlacement) => {
      setRuntimeSkipped(skipped)
      registry.clearSelection(role)
    },
    [registry, role],
  )

  const handleSurfaceCrash = useCallback(
    (detail: { package: SurfacePackage; message: string }) => {
      setCrashed(detail)
    },
    [],
  )

  const handleViewStateEvent = useCallback(
    (outcome: SurfaceViewStateOutcome) => {
      if (!activePackage) return
      const name = packageKey(activePackage)
      if (outcome.kind === 'recovered') {
        setViewStateNotice({
          id: `vs-recover:${name}:${outcome.detail}`,
          tone: 'status',
          message: `Reset corrupted view state for ${name} (${outcome.detail}). Your project documents and edits were preserved.`,
          dismissible: true,
        })
      } else if (outcome.kind === 'migrated') {
        setViewStateNotice({
          id: `vs-migrate:${name}:${outcome.from}->${outcome.to}`,
          tone: 'status',
          message: `Migrated view state for ${name} from v${outcome.from} to v${outcome.to}.`,
          dismissible: true,
        })
      }
    },
    [activePackage],
  )

  const disclosure: SurfaceDisclosure | undefined = useMemo(() => {
    if (crashed) {
      return {
        id: `crash:${packageKey(crashed.package)}`,
        tone: 'alert',
        message: `${packageKey(crashed.package)} failed: ${crashed.message}. Use “Return to shipping shell” to recover without losing project edits.`,
      }
    }
    if (selectionRefusal) {
      return {
        id: `refusal:${selectionRefusal}`,
        tone: 'alert',
        message: selectionRefusal,
        dismissible: true,
      }
    }
    if (runtimeSkipped) {
      return {
        id: `runtime-skipped:${packageKey(runtimeSkipped.package)}`,
        tone: 'alert',
        message: describeSkippedPlacement(runtimeSkipped),
        dismissible: true,
      }
    }
    if (staticSkipped) {
      return {
        id: `static-skipped:${packageKey(staticSkipped.package)}`,
        tone: 'alert',
        message: describeSkippedPlacement(staticSkipped),
      }
    }
    if (revokedDisclosure) {
      return {
        id: `revoked:${revokedDisclosure}`,
        tone: 'alert',
        message: revokedDisclosure,
        dismissible: true,
      }
    }
    if (viewStateNotice) return viewStateNotice
    if (prefState.syncError) {
      return {
        id: `sync-error:${prefState.syncError}`,
        tone: 'alert',
        message: `Could not sync surface preference: ${prefState.syncError}`,
        dismissible: true,
      }
    }
    if (statusNotice) {
      return {
        id: `status:${statusNotice}`,
        tone: 'status',
        message: statusNotice,
        dismissible: true,
      }
    }
    return undefined
  }, [
    crashed,
    selectionRefusal,
    runtimeSkipped,
    staticSkipped,
    revokedDisclosure,
    viewStateNotice,
    prefState.syncError,
    statusNotice,
  ])

  const handleDismissDisclosure = useCallback(() => {
    setSelectionRefusal(undefined)
    setRuntimeSkipped(undefined)
    setRevokedDisclosure(undefined)
    setViewStateNotice(undefined)
    setStatusNotice(undefined)
    focusSelector()
  }, [focusSelector])

  const showHostChrome =
    candidates.length > 1 ||
    !isFallbackActive ||
    crashed !== undefined ||
    disclosure !== undefined

  return (
    <div
      data-slot="primary-surface-host"
      data-primary-surface-role={role}
      data-active-surface-package={
        activePackage ? packageKey(activePackage) : undefined
      }
      data-primary-surface-fallback={isFallbackActive ? 'true' : 'false'}
      className="relative flex h-dvh w-full flex-col overflow-hidden bg-rail text-ink"
    >
      {showHostChrome && (
        <PrimarySurfaceChrome
          activePackage={crashed?.package ?? activePackage}
          isFallbackActive={isFallbackActive && !crashed}
          candidates={candidates}
          disclosure={disclosure}
          syncStatus={prefState.syncStatus}
          onSelect={handleSelect}
          onRecoverToShippingShell={handleRecoverToShippingShell}
          onDismissDisclosure={handleDismissDisclosure}
          selectorTriggerRef={selectorTriggerRef}
          recoveryButtonRef={recoveryButtonRef}
        />
      )}

      <div
        data-slot="primary-surface-stage"
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        <PrimarySurfaceErrorBoundary
          key={`${boundaryGeneration}:${activePackage ? packageKey(activePackage) : 'none'}:${projectId}`}
          surfacePackage={activePackage}
          isFallback={isFallbackActive}
          onCrash={handleSurfaceCrash}
        >
          <PrimarySurface
            role={role}
            projectId={projectId}
            threadId={threadId}
            resourceType={resourceType}
            profile={profile}
            registry={registry}
            identity={activeIdentity}
            suppressSkippedDisclosure={showHostChrome}
            onViewStateEvent={handleViewStateEvent}
            onSkippedPlacement={handleRuntimeSkipped}
            onSurfaceFailure={handleSurfaceCrash}
          />
        </PrimarySurfaceErrorBoundary>
      </div>
    </div>
  )
}
