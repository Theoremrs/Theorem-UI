/**
 * Domain-agnostic Ordinary Theorem App Host (`/story/live-app-host`).
 *
 * Compiles and mounts ANY ordinary Theorem App HTML document
 * (`<!doctype html> ... <script type="text/theorem-source">`) through Theorem's
 * real `hostedAppDocument` (esbuild-wasm + bundled `@theorem/*` libraries) and
 * real `PinnedAppFrame` inside `ArtifactWorkspace` behind the stable floating
 * glass composer.
 *
 * Supplies `FramePresentation.Provider value="expanded"` + `data-presentation-room`
 * so `BlockFrame` measures and delivers live composer exclusions (`hostExclusions`)
 * over the real App bridge without hardcoded offsets, and registers interactive
 * frames with `runningApps` so `app.control` reaches them directly.
 *
 * `?same` gives both slots one document, for a request that has to name one of two views of it.
 *
 * Supports optional secondary App slot (`?app2=…` or `__LOAD_SECOND_THEOREM_APP_HTML__`)
 * for dual-artifact focus/instance-isolation testing (`AIC-06`), with ZERO domain-
 * or demo-specific code.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { PinnedAppFrame } from '@/components/artifacts/app-revision-frame'
import type {
  StandbyFailure,
  SwapStatusSnapshot,
  VisibleActivationReceipt,
} from '@/components/blocks/block-frame'
import type { TheoremArtifact } from '@/components/artifacts/artifact-model'
import { answerAppRequest, APP_CHECK, APP_CONTROL, APP_OPERATIONS } from '@/lib/blocks/app-operations'
import { FramePresentation } from '@/lib/blocks/presentation'
import { runningApps } from '@/lib/blocks/running-apps'
import { ArtifactWorkspace } from './artifact-workspace'

interface AppSlotState {
  html: string | null
  title: string
  revision: number
  error: string | null
}

export function LiveAppHostStory() {
  const [slotA, setSlotA] = useState<AppSlotState>({
    html: null,
    title: 'Theorem Live App',
    revision: 1,
    error: null,
  })
  const [slotB, setSlotB] = useState<AppSlotState>({
    html: null,
    title: 'Theorem Secondary App',
    revision: 1,
    error: null,
  })
  const [activeSlot, setActiveSlot] = useState<'a' | 'b'>('a')
  const [sameDocument] = useState(() => new URLSearchParams(window.location.search).has('same'))
  const activationReceiptsRef = useRef<Array<VisibleActivationReceipt>>([])
  const standbyFailuresRef = useRef<Array<StandbyFailure>>([])
  const swapStatusRef = useRef<SwapStatusSnapshot | null>(null)
  const onActivatedA = useCallback((receipt: VisibleActivationReceipt) => {
    activationReceiptsRef.current.push(receipt)
  }, [])
  const onStandbyFailedA = useCallback((failure: StandbyFailure) => {
    standbyFailuresRef.current.push(failure)
  }, [])
  const onSwapStatusA = useCallback((status: SwapStatusSnapshot) => {
    swapStatusRef.current = status
  }, [])

  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    win.__LOAD_THEOREM_APP_HTML__ = (html: string, title?: string) => {
      setSlotA((prev) => ({
        html,
        title: title ?? prev.title,
        revision: prev.revision + 1,
        error: null,
      }))
    }
    win.__LOAD_SECOND_THEOREM_APP_HTML__ = (html: string, title?: string) => {
      setSlotB((prev) => ({
        html,
        title: title ?? prev.title,
        revision: prev.revision + 1,
        error: null,
      }))
    }
    win.__SET_ACTIVE_APP_SLOT__ = (slot: 'a' | 'b') => {
      setActiveSlot(slot)
    }
    win.__THEOREM_HOST_INSPECT__ = {
      operations: () => APP_OPERATIONS.map((op) => op.name),
      runningApps: () => runningApps(),
      activationReceipts: () => [...activationReceiptsRef.current],
      standbyFailures: () => [...standbyFailuresRef.current],
      swapStatus: () => swapStatusRef.current,
      control: (args: Record<string, unknown>) =>
        answerAppRequest({
          runId: 'host-inspect',
          requestRef: `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          operation: APP_CONTROL,
          args,
          expectedRevision: 1,
        }),
      check: (args: Record<string, unknown>) =>
        answerAppRequest({
          runId: 'host-inspect',
          requestRef: `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          operation: APP_CHECK,
          args,
          expectedRevision: 1,
        }),
    }

    const params = new URLSearchParams(window.location.search)
    const src = params.get('app')
    const src2 = params.get('app2')
    const titleParam = params.get('title')
    const title2Param = params.get('title2')
    if (titleParam) setSlotA((prev) => ({ ...prev, title: titleParam }))
    if (title2Param) setSlotB((prev) => ({ ...prev, title: title2Param }))

    let cancelled = false
    const loadUrl = (url: string, setter: typeof setSlotA) => {
      void fetch(url)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`)
          return res.text()
        })
        .then((text) => {
          if (!cancelled) {
            setter((prev) => ({
              ...prev,
              html: text,
              revision: prev.revision + 1,
              error: null,
            }))
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setter((prev) => ({
              ...prev,
              error: err instanceof Error ? err.message : String(err),
            }))
          }
        })
    }

    if (src) loadUrl(src, setSlotA)
    if (src2) loadUrl(src2, setSlotB)

    return () => {
      cancelled = true
      delete win.__LOAD_THEOREM_APP_HTML__
      delete win.__LOAD_SECOND_THEOREM_APP_HTML__
      delete win.__SET_ACTIVE_APP_SLOT__
      delete win.__THEOREM_HOST_INSPECT__
    }
  }, [])

  const artifactA = useMemo<TheoremArtifact | null>(() => {
    if (!slotA.html) return null
    return {
      artifactId: `live-app-host-a`,
      documentId: `live-app-host-a`,
      title: slotA.title,
      format: 'html-app',
      content: slotA.html,
      revision: slotA.revision,
      kind: 'html-app',
      status: 'ready',
    } as unknown as TheoremArtifact
  }, [slotA])

  const artifactB = useMemo<TheoremArtifact | null>(() => {
    if (!slotB.html) return null
    return {
      artifactId: `live-app-host-b:${slotB.revision}`,
      documentId: sameDocument ? `live-app-host-a` : `live-app-host-b`,
      title: slotB.title,
      format: 'html-app',
      content: slotB.html,
      revision: slotB.revision,
      kind: 'html-app',
      status: 'ready',
    } as unknown as TheoremArtifact
  }, [slotB, sameDocument])

  const activeTitle = activeSlot === 'a' ? slotA.title : slotB.title
  const messages = useMemo<Array<ThreadMessageLike>>(
    () => [
      {
        id: 'live-app-host-msg',
        role: 'assistant',
        status: { type: 'complete', reason: 'stop' },
        content: [
          {
            type: 'text',
            text: activeTitle,
          },
        ],
      },
    ],
    [activeTitle],
  )

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: false,
    onNew: async () => {},
    convertMessage: (m: ThreadMessageLike) => m,
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <TheoremPartRenderers />
      <FramePresentation.Provider value="expanded">
        <ArtifactWorkspace
          scene={
            <div
              data-presentation-room=""
              data-live-app-host="ready"
              data-active-slot={activeSlot}
              className="relative h-full w-full bg-[#050507]"
            >
              {slotA.error ? (
                <div className="flex h-full items-center justify-center p-6 text-sm text-rose-400">
                  App load error: {slotA.error}
                </div>
              ) : artifactA ? (
                <div
                  data-app-slot="a"
                  data-visible={activeSlot === 'a' ? 'true' : 'false'}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    visibility: activeSlot === 'a' ? 'visible' : 'hidden',
                    pointerEvents: activeSlot === 'a' ? 'auto' : 'none',
                  }}
                >
                  <PinnedAppFrame
                    artifact={artifactA}
                    interactive={activeSlot === 'a' || sameDocument}
                    onActivated={onActivatedA}
                    onStandbyFailed={onStandbyFailedA}
                    onSwapStatus={onSwapStatusA}
                    className="h-dvh w-full border-0 [&_iframe]:!h-dvh [&_iframe]:!w-full"
                  />
                </div>
              ) : (
                <div className="flex h-full items-center justify-center p-6 text-xs text-zinc-400">
                  Waiting for ordinary Theorem App document (?app=… or __LOAD_THEOREM_APP_HTML__)…
                </div>
              )}

              {artifactB && (
                <div
                  data-app-slot="b"
                  data-visible={activeSlot === 'b' ? 'true' : 'false'}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    visibility: activeSlot === 'b' ? 'visible' : 'hidden',
                    pointerEvents: activeSlot === 'b' ? 'auto' : 'none',
                  }}
                >
                  <PinnedAppFrame
                    artifact={artifactB}
                    interactive={activeSlot === 'b' || sameDocument}
                    className="h-dvh w-full border-0 [&_iframe]:!h-dvh [&_iframe]:!w-full"
                  />
                </div>
              )}
            </div>
          }
        />
      </FramePresentation.Provider>
    </AssistantRuntimeProvider>
  )
}
