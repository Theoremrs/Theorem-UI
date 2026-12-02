// SOURCING: AppDocument (lib/theorem/apps.ts), documentAppHost & useDocumentReplica
// (lib/blocks/document-app.ts), BlockFrame (components/blocks/block-frame.tsx),
// hostedAppDocument & followTheme (lib/blocks/hosted-app.ts), and PrimarySurfaces /
// primaryBridgeHost / bridgeHostProfile (lib/blocks/primary-surface-host.ts).
// A generated primary surface runs inside the existing restricted BLOCK_SANDBOX
// iframe over a narrowed BridgeHost backed by the native AppDocument owner —
// never bypassing BLOCK_SANDBOX and never creating a second data store.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ComponentType } from 'react'
import { BlockFrame } from '@/components/blocks/block-frame'
import { BlockMessage } from '@/components/blocks/block-status'
import { appDeclarations } from '@/components/blocks/html-app-handler'
import { documentAppDatabases } from '@/lib/blocks/app-db'
import { AppBuildError } from '@/lib/blocks/app-source'
import type { AppDatabases } from '@/lib/blocks/bridge'
import type { Capabilities } from '@/lib/blocks/declarations'
import { documentAppHost, useDocumentReplica } from '@/lib/blocks/document-app'
import type { FrameConnection } from '@/lib/blocks/executor'
import * as hosted from '@/lib/blocks/hosted-app'
import {
  DOCUMENT_APP_OFFER,
  HOST_SERVICES,
  PINNED_APP_OFFER,
  SHIPPING_SHELL,
  bridgeHostProfile,
  describeFinding,
  packageKey,
  parseRegistration,
  primaryBridgeHost,
  resolveRegistration,
} from '@/lib/blocks/primary-surface-host'
import type {
  BridgeOffer,
  PrimarySurfaceProps,
  PrimarySurfaces,
  SurfacePackage,
  SurfaceRegistration,
  SurfaceRegistrationWire,
} from '@/lib/blocks/primary-surface-host'
import {
  restoreSurfaceViewState,
  saveSurfaceViewState,
  viewStateStorageKey,
} from '@/lib/blocks/primary-surface-view-state'
import type {
  SurfaceViewStateHandlers,
  SurfaceViewStateOutcome,
  SurfaceViewStateStorage,
} from '@/lib/blocks/primary-surface-view-state'
import type { AppSelection, FrameError } from '@/lib/blocks/sandbox/protocol'
import { appDocumentFor } from '@/lib/theorem/apps'
import type { AppDocument, AppSnapshot } from '@/lib/theorem/apps'
import { describeError } from '@/lib/theorem/client'

/** Display and document metadata kept alongside (never inside) a SurfaceRegistration. */
export interface PrimarySurfaceMeta {
  readonly title: string
  readonly documentId?: string
}

const catalogEntries = new Map<string, PrimarySurfaceMeta>([
  [packageKey(SHIPPING_SHELL.package), { title: 'Theorem Shell' }],
])
const catalogListeners = new Set<() => void>()
let catalogRevision = 0

function notifyCatalog() {
  catalogRevision += 1
  for (const listener of [...catalogListeners]) listener()
}

export function setPrimarySurfaceMeta(
  pkg: SurfacePackage,
  meta: PrimarySurfaceMeta,
): void {
  catalogEntries.set(packageKey(pkg), meta)
  notifyCatalog()
}

export function deletePrimarySurfaceMeta(pkg: SurfacePackage): void {
  if (catalogEntries.delete(packageKey(pkg))) notifyCatalog()
}

export function getPrimarySurfaceMeta(
  pkg: SurfacePackage,
): PrimarySurfaceMeta | undefined {
  return catalogEntries.get(packageKey(pkg))
}

export function usePrimarySurfaceCatalogRevision(): number {
  return useSyncExternalStore(
    (listener) => {
      catalogListeners.add(listener)
      return () => {
        catalogListeners.delete(listener)
      }
    },
    () => catalogRevision,
    () => 0,
  )
}

/**
 * Extracts and validates a `SurfaceRegistration` embedded in an App HTML
 * document via `<script type="application/json" data-theorem-primary-surface>`.
 * Returns `undefined` when no declaration is present; throws
 * `SurfaceRegistrationInvalid` if a malformed declaration is present.
 */
export function readEmbeddedSurfaceRegistration(
  html: string,
): SurfaceRegistration | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const tag = doc.querySelector(
    'script[type="application/json"][data-theorem-primary-surface]',
  )
  if (!tag?.textContent?.trim()) return undefined
  const parsed: unknown = JSON.parse(tag.textContent)
  return parseRegistration(parsed)
}

function injectInitialViewState(html: string, state: unknown): string {
  if (state === undefined) return html
  const json = JSON.stringify(state).replaceAll('<', '\\u003c')
  const tag = `<script type="application/json" data-theorem-surface-view-state="">${json}</script>`
  const headClose = html.search(/<\/head>/i)
  if (headClose >= 0) {
    return `${html.slice(0, headClose)}${tag}${html.slice(headClose)}`
  }
  return `${tag}${html}`
}

/** Descriptor for installing a generated App document as a primary surface. */
export interface GeneratedPrimarySurfaceDescriptor {
  registration: SurfaceRegistrationWire
  documentId: string
  title?: string
  /** Optional native AppDocument owner; defaults to `appDocumentFor(documentId)`. */
  app?: AppDocument
  /** Optional bridge offer override; defaults to `DOCUMENT_APP_OFFER` (or `PINNED_APP_OFFER` if `readOnly`). */
  offer?: BridgeOffer
  /** Marks the document read-only so `PINNED_APP_OFFER` applies (`documents:revise` unavailable). */
  readOnly?: boolean
  /** Optional databases service exposed to surfaces declaring `theorem.databases`. */
  databases?: AppDatabases
  /** Optional module capability limit enforced by the bridge on top of registration narrowing. */
  capabilities?: Capabilities
  /** Runs the frame under `LIMITED_SANDBOX` (`allow-scripts` only) instead of `BLOCK_SANDBOX`. Neither grants `allow-same-origin`. */
  limited?: boolean
  /** Admitted view-state migration and recovery handlers for this surface package. */
  viewStateHandlers?: SurfaceViewStateHandlers
  /** Optional view-state storage override (defaults to safe `localStorage`). */
  viewStateStorage?: SurfaceViewStateStorage
  /** Optional hook run whenever the frame establishes its bridge connection. */
  onFrameConnected?: (connection: FrameConnection) => (() => void) | void
}

interface BuiltFrame {
  html: string
  src: string
  snapshot: AppSnapshot
}

function useSurfaceDocument(app: AppDocument) {
  const snapshot = useSyncExternalStore(
    app.subscribe,
    app.getSnapshot,
    () => null,
  )
  const [loadError, setLoadError] = useState<string>()
  useEffect(() => {
    let active = true
    setLoadError(undefined)
    void app.load().catch((failure: unknown) => {
      if (active) setLoadError(describeError(failure, 'document'))
    })
    return () => {
      active = false
    }
  }, [app])
  return { snapshot, loadError }
}

function useHostedSurfaceFrame(
  snapshot: AppSnapshot | null,
  ready: Promise<void> | undefined,
  initialViewState: unknown,
  viewStateSeedKey: string,
) {
  const html = snapshot?.html
  const latestSnapshot = useRef(snapshot)
  useEffect(() => {
    latestSnapshot.current = snapshot
  })
  const initialStateRef = useRef(initialViewState)
  useEffect(() => {
    initialStateRef.current = initialViewState
  }, [viewStateSeedKey, initialViewState])
  const [state, setState] = useState<{
    shown?: BuiltFrame
    error?: string
  }>({})
  const urls = useRef(new Set<string>())

  useEffect(() => {
    if (html === undefined || !ready) return
    let active = true
    const withState = injectInitialViewState(html, initialStateRef.current)
    void Promise.all([hosted.hostedAppDocument(withState), ready]).then(
      ([page]) => {
        if (!active || !latestSnapshot.current) return
        const src = URL.createObjectURL(new Blob([page], { type: 'text/html' }))
        for (const url of urls.current) URL.revokeObjectURL(url)
        urls.current.clear()
        urls.current.add(src)
        setState({ shown: { html, src, snapshot: latestSnapshot.current } })
      },
      (failure: unknown) => {
        if (!active) return
        const message =
          failure instanceof AppBuildError
            ? failure.problems.map((p) => p.message).join('; ') || failure.message
            : describeError(failure, 'document')
        setState({ error: message })
      },
    )
    return () => {
      active = false
    }
  }, [html, ready, viewStateSeedKey])

  useEffect(() => {
    const made = urls.current
    return () => {
      for (const url of made) URL.revokeObjectURL(url)
      made.clear()
    }
  }, [])

  const shown =
    state.shown && html !== undefined && state.shown.html === html
      ? state.shown
      : undefined
  return { shown, error: state.error }
}

function createGeneratedPrimarySurfaceMount(
  registration: SurfaceRegistration,
  descriptor: GeneratedPrimarySurfaceDescriptor,
): ComponentType<PrimarySurfaceProps> {
  const pkgKey = packageKey(registration.package)
  const declaredDatabases =
    registration.requiredServices.includes(HOST_SERVICES.databases) ||
    registration.optionalServices.includes(HOST_SERVICES.databases)

  return function GeneratedAppPrimarySurface({
    projectId,
    identity,
    resourceType = 'project',
    onViewStateEvent,
    onSkippedPlacement,
    onSurfaceFailure,
  }: PrimarySurfaceProps) {
    const app = useMemo(
      () => descriptor.app ?? appDocumentFor(descriptor.documentId),
      [],
    )
    const { snapshot, loadError } = useSurfaceDocument(app)
    const { state: replica, error: replicaError } = useDocumentReplica(app)
    const [frameErrors, setFrameErrors] = useState<string[]>([])
    const [room, setRoom] = useState<HTMLDivElement | null>(null)

    const viewStateKey = useMemo(
      () =>
        identity
          ? viewStateStorageKey({
              tenantId: identity.tenantId,
              principalId: identity.principalId,
              projectId,
              packageId: registration.package.id,
            })
          : undefined,
      [identity, projectId],
    )

    // Restore, migrate, or recover presentation view state strictly separated
    // from native AppDocument data whenever identity/project/package changes.
    const viewStateOutcome = useMemo<SurfaceViewStateOutcome>(() => {
      if (!viewStateKey) {
        return {
          kind: 'fresh',
          version: registration.viewState.version,
          state: descriptor.viewStateHandlers?.initial?.() ?? {},
        }
      }
      return restoreSurfaceViewState(
        registration.viewState,
        viewStateKey,
        descriptor.viewStateHandlers,
        descriptor.viewStateStorage,
      )
    }, [viewStateKey])

    const lastReportedOutcome = useRef<SurfaceViewStateOutcome | undefined>(
      undefined,
    )
    useEffect(() => {
      if (lastReportedOutcome.current === viewStateOutcome) return
      lastReportedOutcome.current = viewStateOutcome
      if (
        viewStateOutcome.kind === 'migrated' ||
        viewStateOutcome.kind === 'recovered'
      ) {
        onViewStateEvent?.(viewStateOutcome)
      }
    }, [viewStateOutcome, onViewStateEvent])

    const viewStateSeedKey = `${pkgKey}:${viewStateKey ?? 'ephemeral'}`
    const preview = useHostedSurfaceFrame(
      snapshot,
      replica?.ready,
      viewStateOutcome.state,
      viewStateSeedKey,
    )
    const { shown } = preview

    const shownHtml = shown?.html
    const declarations = useMemo(
      () => (shownHtml === undefined ? undefined : appDeclarations(shownHtml)),
      [shownHtml],
    )

    const ownedDatabases = useMemo(() => {
      if (descriptor.databases) return undefined
      if (!declaredDatabases || !declarations?.capabilities.db.length)
        return undefined
      return documentAppDatabases(app.documentId)
    }, [app.documentId, declarations])

    useEffect(() => () => ownedDatabases?.dispose(), [ownedDatabases])
    useEffect(() => {
      if (ownedDatabases && declarations) {
        ownedDatabases.setHistoryDays(declarations.dbHistoryDays)
      }
    }, [ownedDatabases, declarations])

    const databases = descriptor.databases ?? ownedDatabases

    const onFrameError = useCallback(
      (failure: FrameError) => {
        setFrameErrors((previous) =>
          previous.includes(failure.message)
            ? previous
            : [...previous.slice(-4), failure.message],
        )
        onSurfaceFailure?.({
          package: registration.package,
          message: failure.message,
        })
      },
      [onSurfaceFailure],
    )

    const onSelection = useCallback(
      (selection: AppSelection) => {
        if (!viewStateKey || selection.state === undefined) return
        saveSurfaceViewState(
          registration.viewState,
          viewStateKey,
          selection.state,
          descriptor.viewStateStorage,
        )
      },
      [viewStateKey],
    )

    const runtimeBridge = useMemo(() => {
      if (!replica || !shown) return undefined
      const base = {
        ...documentAppHost(app, shown.snapshot, replica.state, databases),
        ...(descriptor.capabilities && { capabilities: descriptor.capabilities }),
        onError: onFrameError,
        onSelection,
      }
      const offer: BridgeOffer =
        descriptor.offer ??
        (descriptor.readOnly ? PINNED_APP_OFFER : DOCUMENT_APP_OFFER)
      const runtimeProfile = bridgeHostProfile(base, offer)
      const resolution = resolveRegistration(
        registration,
        runtimeProfile,
        resourceType,
      )
      if (!resolution.ok) {
        return { ok: false as const, findings: resolution.findings }
      }
      return {
        ok: true as const,
        host: primaryBridgeHost(base, resolution.surface),
        surface: resolution.surface,
      }
    }, [
      app,
      replica,
      shown,
      databases,
      resourceType,
      onFrameError,
      onSelection,
    ])

    const runtimeFindingsKey =
      runtimeBridge && !runtimeBridge.ok
        ? runtimeBridge.findings.map(describeFinding).join('|')
        : ''
    useEffect(() => {
      if (runtimeBridge && !runtimeBridge.ok) {
        onSkippedPlacement?.({
          package: registration.package,
          findings: runtimeBridge.findings,
        })
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runtimeFindingsKey, onSkippedPlacement])

    const onConnection = useCallback(
      (connection: FrameConnection) => {
        const unfollow = hosted.followTheme(connection)
        const extra = descriptor.onFrameConnected?.(connection)
        return () => {
          extra?.()
          unfollow()
        }
      },
      [],
    )

    const title = descriptor.title ?? snapshot?.title ?? registration.package.id
    const failure = loadError || replicaError || preview.error

    return (
      <section
        aria-label={title}
        data-slot="generated-primary-surface"
        data-primary-surface-package={pkgKey}
        data-primary-surface-document={descriptor.documentId}
        data-view-state-status={viewStateOutcome.kind}
        className="relative flex h-full min-h-0 w-full flex-col bg-sheet text-ink"
      >
        {failure && (
          <div className="p-3">
            <BlockMessage tone="error">
              {title} could not load: {failure}
            </BlockMessage>
          </div>
        )}
        {runtimeBridge && !runtimeBridge.ok && (
          <div className="p-3">
            <BlockMessage tone="error">
              {pkgKey} is incompatible with this document host:{' '}
              {runtimeBridge.findings.map(describeFinding).join('; ')}.
            </BlockMessage>
          </div>
        )}
        {frameErrors.length > 0 && (
          <div className="px-3 pt-2">
            <BlockMessage tone="error">
              Surface runtime error: {frameErrors[frameErrors.length - 1]}
            </BlockMessage>
          </div>
        )}
        {!shown && !failure && (
          <p role="status" className="p-4 text-sm text-ink-muted">
            Loading {title}…
          </p>
        )}
        <div ref={setRoom} className="relative min-h-0 flex-1">
          {shown && runtimeBridge?.ok && (
            <BlockFrame
              src={shown.src}
              host={runtimeBridge.host}
              title={title}
              limited={descriptor.limited}
              onConnection={onConnection}
              presentation={{ mode: 'expanded', room }}
              className="absolute inset-0 h-full w-full"
            />
          )}
        </div>
      </section>
    )
  }
}

/**
 * Installs a generated App document into `registry` behind the exact
 * `SurfaceRegistration` contract and restricted `BLOCK_SANDBOX` bridge.
 */
export function registerGeneratedPrimarySurface(
  registry: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>,
  descriptor: GeneratedPrimarySurfaceDescriptor,
): { registration: SurfaceRegistration; unregister: () => void } {
  const parsed = parseRegistration(descriptor.registration)
  const mount = createGeneratedPrimarySurfaceMount(parsed, descriptor)
  const registration = registry.register(descriptor.registration, mount)
  setPrimarySurfaceMeta(registration.package, {
    title: descriptor.title ?? registration.package.id,
    documentId: descriptor.documentId,
  })
  return {
    registration,
    unregister: () => unregisterPrimarySurface(registry, registration.package),
  }
}

/** Removes or revokes a registered primary surface from `registry` and display metadata. */
export function unregisterPrimarySurface(
  registry: PrimarySurfaces<ComponentType<PrimarySurfaceProps>>,
  pkg: SurfacePackage,
): ReturnType<PrimarySurfaces<ComponentType<PrimarySurfaceProps>>['unregister']> {
  deletePrimarySurfaceMeta(pkg)
  return registry.unregister(pkg)
}
