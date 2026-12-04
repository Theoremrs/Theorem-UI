/**
 * Domain-agnostic Ordinary Theorem App Host (`/story/live-app-host`).
 *
 * Compiles and mounts ANY ordinary Theorem App HTML document
 * (`<!doctype html> ... <script type="text/theorem-source">`) through Theorem's
 * real `hostedAppDocument` (esbuild-wasm + bundled `@theorem/*` libraries) and
 * real `PinnedAppFrame` inside `ArtifactWorkspace` behind the stable floating
 * glass composer.
 *
 * Contains ZERO domain- or demo-specific scene code: the loaded App HTML owns
 * its own procedural construction, operators, assets, and presentation.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { TheoremPartRenderers } from '@/components/chat/theorem-parts'
import { PinnedAppFrame } from '@/components/artifacts/app-revision-frame'
import type { TheoremArtifact } from '@/components/artifacts/artifact-model'
import { ArtifactWorkspace } from './artifact-workspace'

export function LiveAppHostStory() {
  const [appHtml, setAppHtml] = useState<string | null>(null)
  const [appTitle, setAppTitle] = useState<string>('Theorem Live App')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [revision, setRevision] = useState(1)

  useEffect(() => {
    const win = window as unknown as Record<string, unknown>
    win.__LOAD_THEOREM_APP_HTML__ = (html: string, title?: string) => {
      setLoadError(null)
      if (title) setAppTitle(title)
      setAppHtml(html)
      setRevision((r) => r + 1)
    }

    const params = new URLSearchParams(window.location.search)
    const src = params.get('app')
    const titleParam = params.get('title')
    if (titleParam) setAppTitle(titleParam)
    if (src) {
      let cancelled = false
      void fetch(src)
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${src}`)
          return res.text()
        })
        .then((text) => {
          if (!cancelled) {
            setAppHtml(text)
            setRevision((r) => r + 1)
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setLoadError(err instanceof Error ? err.message : String(err))
          }
        })
      return () => {
        cancelled = true
        delete win.__LOAD_THEOREM_APP_HTML__
      }
    }
    return () => {
      delete win.__LOAD_THEOREM_APP_HTML__
    }
  }, [])

  const artifact = useMemo<TheoremArtifact | null>(() => {
    if (!appHtml) return null
    return {
      artifactId: `live-app-host:${revision}`,
      title: appTitle,
      format: 'html-app',
      content: appHtml,
      revision,
      kind: 'html-app',
      status: 'ready',
    } as unknown as TheoremArtifact
  }, [appHtml, appTitle, revision])

  const messages = useMemo<Array<ThreadMessageLike>>(
    () => [
      {
        id: 'live-app-host-msg',
        role: 'assistant',
        status: { type: 'complete', reason: 'stop' },
        content: [
          {
            type: 'text',
            text: appTitle,
          },
        ],
      },
    ],
    [appTitle],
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
      <ArtifactWorkspace
        scene={
          <div className="relative h-full w-full bg-[#050507]" data-live-app-host="ready">
            {loadError ? (
              <div className="flex h-full items-center justify-center p-6 text-sm text-rose-400">
                App load error: {loadError}
              </div>
            ) : artifact ? (
              <PinnedAppFrame
                artifact={artifact}
                interactive
                className="h-dvh w-full border-0 [&_iframe]:!h-dvh [&_iframe]:!w-full"
              />
            ) : (
              <div className="flex h-full items-center justify-center p-6 text-xs text-zinc-400">
                Waiting for ordinary Theorem App document (?app=… or __LOAD_THEOREM_APP_HTML__)…
              </div>
            )}
          </div>
        }
      />
    </AssistantRuntimeProvider>
  )
}
