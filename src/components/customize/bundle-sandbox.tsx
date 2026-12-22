// SOURCING: isolated sandboxed iframe host (`sandbox="allow-scripts"`, CSP `connect-src 'none'`,
// framed by guest-wrapper so it cannot navigate away either)
// for any authored `CustomizeArtifactBundle` (v1-wire-contract.md §3.1–3.3).
// Never hardcodes a review-specific grouping component: runs whatever HTML/JS bundle
// was authored through the public customize lifecycle with zero network or model calls.
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BlockFrame } from '@/components/blocks/block-frame'
import { BlockMessage } from '@/components/blocks/block-status'
import type { BridgeHost, StateCollections } from '@/lib/blocks/bridge'
import { followTheme, hostedAppDocument } from '@/lib/blocks/hosted-app'
import type {
  FrameError,
  FrameInteractionState,
  FrameReadySignal,
  Rpc,
} from '@/lib/blocks/sandbox/protocol'
import { composeBundleDocumentHtml } from '@/lib/customize/authoring'
import type { CustomizeArtifactBundle } from '@/lib/customize/contracts'
import { wrapGuestDocument } from '@/lib/customize/guest-wrapper'
import type { ReviewBridgeHost } from '@/lib/customize/review-bridge'
import { sendAction, sendValues, serveModule } from '@/lib/modules/sandbox'
import type { PortSpec } from '@/lib/modules/contract'

const EMPTY_STATE: StateCollections = {
  snapshot: () => ({}),
  set: () => {
    throw new Error(
      'Customized review guest has no workspace state write permission.',
    )
  },
  delete: () => {
    throw new Error(
      'Customized review guest has no workspace state write permission.',
    )
  },
  subscribe: () => () => {},
}

const EMPTY_CLIENT = {
  read: async () => {
    throw new Error(
      'Customized review guest has no vault file read permission.',
    )
  },
  tree: async () => [],
  write: async () => {
    throw new Error(
      'Customized review guest has no vault file write permission.',
    )
  },
}

const REVIEW_GUEST_OUTPUTS: readonly PortSpec[] = [
  { name: 'selectedFile', label: 'Selected file', type: 'item' },
]

const REVIEW_GUEST_EVENTS: readonly PortSpec[] = [
  { name: 'added', label: 'Added to chat', type: 'reference' },
  { name: 'editFile', label: 'Edit file', type: 'item' },
  { name: 'inspectHistorical', label: 'Inspect historical', type: 'json' },
]

export interface BundleSandboxedViewProps {
  readonly bundle: CustomizeArtifactBundle
  readonly reviewBridge: ReviewBridgeHost
  readonly settings: Readonly<Record<string, unknown>>
  readonly inputs?: Readonly<Record<string, unknown>>
  readonly previewMode?: boolean
  readonly revokedReason?: string | null
  readonly refreshNonce?: number
  readonly onOutput?: (name: string, value: unknown) => void
  readonly onEmit?: (name: string, payload: unknown) => void
  readonly onReady?: (signal: FrameReadySignal) => void
  readonly onGuestError?: (error: FrameError) => void
  readonly onInteractionState?: (state: FrameInteractionState) => void
  readonly onReauthorize?: () => void
}

export function BundleSandboxedView({
  bundle,
  reviewBridge,
  settings,
  inputs = {},
  previewMode = false,
  revokedReason = null,
  refreshNonce = 0,
  onOutput,
  onEmit,
  onReady,
  onGuestError,
  onInteractionState,
  onReauthorize,
}: BundleSandboxedViewProps) {
  const [frameDoc, setFrameDoc] = useState<{ src?: string; error?: string }>({})
  const [guestCrash, setGuestCrash] = useState<string | null>(null)
  const rpcRef = useRef<Rpc | null>(null)

  const latestCallbacks = useRef({
    onOutput,
    onEmit,
    onReady,
    onGuestError,
    onInteractionState,
    settings,
    inputs,
  })
  useLayoutEffect(() => {
    latestCallbacks.current = {
      onOutput,
      onEmit,
      onReady,
      onGuestError,
      onInteractionState,
      settings,
      inputs,
    }
  })

  // Compile bundle document with strict CSP `connect-src 'none'` (`net: []`).
  useEffect(() => {
    if (revokedReason) return
    let active = true
    let objectUrl: string | undefined
    const rawHtml = composeBundleDocumentHtml(bundle, {
      previewMode,
      initialSettings: latestCallbacks.current.settings,
    })
    void hostedAppDocument(rawHtml, undefined, { net: [] })
      .then((page) => {
        if (!active) return
        // The wrapper stops the guest navigating its own frame to send data out.
        const framed = wrapGuestDocument(page)
        objectUrl = URL.createObjectURL(
          new Blob([framed], { type: 'text/html' }),
        )
        setGuestCrash(null)
        setFrameDoc({ src: objectUrl })
      })
      .catch((error: unknown) => {
        if (!active) return
        const message = error instanceof Error ? error.message : String(error)
        setFrameDoc({ error: message })
        latestCallbacks.current.onGuestError?.({ message })
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [bundle, previewMode, revokedReason])

  // Live-push updated settings (e.g. `otherLabel`) to mounted guest with ZERO model calls.
  const valuesKey = JSON.stringify({ settings, inputs })
  useEffect(() => {
    if (rpcRef.current) {
      void sendValues(rpcRef.current, {
        settings: { ...latestCallbacks.current.settings },
        inputs: { ...latestCallbacks.current.inputs },
      }).catch(() => {})
    }
  }, [valuesKey])

  // Forward host refresh requests to guest's `refresh` action.
  useEffect(() => {
    if (refreshNonce > 0 && rpcRef.current) {
      void sendAction(rpcRef.current, 'refresh', { nonce: refreshNonce }).catch(
        () => {},
      )
    }
  }, [refreshNonce])

  const host = useMemo<BridgeHost>(
    () => ({
      client: EMPTY_CLIENT,
      capabilities: {
        read: [],
        write: [],
        state: [],
        net: [],
        run: [],
        db: [],
      },
      state: EMPTY_STATE,
      review: reviewBridge,
      run: () => {
        throw new Error('Customized review guest cannot start agents or jobs.')
      },
      onReady: (signal) => latestCallbacks.current.onReady?.(signal),
      onInteractionState: (state) =>
        latestCallbacks.current.onInteractionState?.(state),
      onError: (error) => {
        setGuestCrash(error.message)
        latestCallbacks.current.onGuestError?.(error)
      },
    }),
    [reviewBridge],
  )

  // Live access revocation (V1-10 / BS-011): immediately withhold guest data and show explicit reauth UI.
  if (revokedReason) {
    return (
      <div
        role="alert"
        data-slot="review-access-revoked"
        className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-error-ink"
      >
        <ShieldAlert aria-hidden="true" className="size-5 shrink-0" />
        <p className="font-medium">Access revoked — checkout data withheld</p>
        <p className="max-w-md text-ink-muted">{revokedReason}</p>
        {onReauthorize && (
          <button
            type="button"
            onClick={onReauthorize}
            className="mt-1 rounded-md border border-separator bg-raised px-2.5 py-1 text-xs text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
          >
            Reauthorize workspace
          </button>
        )}
      </div>
    )
  }

  if (guestCrash) {
    return (
      <div
        role="alert"
        data-slot="customize-guest-error"
        className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-error-ink"
      >
        <AlertTriangle aria-hidden="true" className="size-5 shrink-0" />
        <p className="font-medium">
          Custom view ({bundle.moduleId}) failed to run
        </p>
        <p className="max-w-md font-mono text-[11px] text-ink-muted">
          {guestCrash}
        </p>
        <p className="text-ink-muted">
          Use the host Recovery controls above to switch to Original, Undo, or
          Recover session.
        </p>
      </div>
    )
  }

  if (frameDoc.error) {
    return <BlockMessage tone="error">{frameDoc.error}</BlockMessage>
  }
  if (!frameDoc.src) {
    return <BlockMessage>Loading custom view ({bundle.moduleId})…</BlockMessage>
  }

  return (
    <div
      data-slot="customize-bundle-sandbox"
      data-module-id={bundle.moduleId}
      data-artifact-digest={bundle.artifactDigest}
      data-preview-mode={previewMode ? 'true' : 'false'}
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden"
    >
      <BlockFrame
        src={frameDoc.src}
        host={host}
        title={`${bundle.moduleId}${previewMode ? ' (Preview)' : ''}`}
        className="h-full min-h-0 flex-1 [&>iframe]:min-h-full"
        limited
        onConnection={(connection) => {
          let active = true
          const unfollow = followTheme(connection)
          void connection.connected.then(
            (connected) => {
              if (!active) return
              serveModule(connected, {
                outputs: REVIEW_GUEST_OUTPUTS,
                events: REVIEW_GUEST_EVENTS,
                output: (name, value) =>
                  latestCallbacks.current.onOutput?.(name, value),
                emit: (name, payload) =>
                  latestCallbacks.current.onEmit?.(name, payload),
                used: () => {},
              })
              rpcRef.current = connected
              void sendValues(connected, {
                settings: { ...latestCallbacks.current.settings },
                inputs: { ...latestCallbacks.current.inputs },
              }).catch(() => {})
            },
            () => {},
          )
          return () => {
            active = false
            unfollow()
            rpcRef.current = null
          }
        }}
      />
    </div>
  )
}
