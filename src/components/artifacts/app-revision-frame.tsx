// SOURCING: the existing HTML App frame (hostedAppDocument + BlockFrame, an
// origin of its own, with followTheme keeping the page's look current in it), snapshots.ts for
// the off-screen poster, and the platform IntersectionObserver for whether a
// preview is on screen. No library models a pinned App revision's frame.
//
// A message pins an App revision; its part carries that revision's HTML. These
// frames run exactly that source. Its state starts from the saved document when
// the revision is still the current one, and edits stay in the frame: a pinned
// revision is never a write path to the App.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  BlockFrame,
  SnapshotFrame,
  detectExplicitReadinessPolicy,
} from '@/components/blocks/block-frame'
import type {
  StandbyFailure,
  SwapStatusSnapshot,
  VisibleActivationReceipt,
} from '@/components/blocks/block-frame'
import { BlockMessage } from '@/components/blocks/block-status'
import { appDeclarations } from '@/components/blocks/html-app-handler'
import { SOURCE_TYPE } from '@/lib/blocks/app-source'
import { digestBytes } from '@/lib/blocks/artifact-runtime'
import type { FrameConnection } from '@/lib/blocks/executor'
import type { AppSelection } from '@/lib/blocks/sandbox/protocol'
import { documentAppDatabases } from '@/lib/blocks/app-db'
import { pinnedAppHost, pinnedAppState } from '@/lib/blocks/document-app'
import { followTheme, hostedAppDocument } from '@/lib/blocks/hosted-app'
import { trackRunningApp } from '@/lib/blocks/running-apps'
import { useSnapshot } from '@/lib/blocks/snapshots'
import { appDocumentFor } from '@/lib/theorem/apps'
import { describeError } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import type { TheoremArtifact } from './artifact-model'

/** Bumped when the preview renderer changes what it draws; part of the poster key. */
export const APP_PREVIEW_BUILD = 'theorem-app.preview/1'

/** A poster belongs to one revision drawn by one renderer build. */
export const previewKey = (artifact: TheoremArtifact) =>
  `${artifact.documentId ?? artifact.artifactId}@${String(
    artifact.documentPosition ?? artifact.revision,
  )}#${APP_PREVIEW_BUILD}`

/** The saved document's state, when the pinned revision is still the App's current one. */
export function useSeed(artifact: TheoremArtifact) {
  const [seed, setSeed] = useState<{ bytes: Uint8Array | null }>()
  const { documentId, documentPosition } = artifact
  useEffect(() => {
    if (!documentId) return
    let active = true
    void appDocumentFor(documentId)
      .load()
      .then(
        (saved) =>
          String(saved.revision.position) === String(documentPosition)
            ? saved.canonical
            : null,
        // The pinned source still renders when the document cannot be read;
        // only its saved state is missing.
        () => null,
      )
      .then((bytes) => {
        if (active) setSeed({ bytes })
      })
    return () => {
      active = false
    }
  }, [documentId, documentPosition])
  // Without a document there is no saved state to start from.
  return documentId ? seed : NO_SEED
}

const NO_SEED = { bytes: null }

function usePage(html: string) {
  const [page, setPage] = useState<{
    src?: string
    contentDigest?: string
    error?: string
  }>({})
  const urls = useRef<Array<string>>([])
  useEffect(() => {
    let active = true
    void Promise.all([
      hostedAppDocument(html),
      digestBytes(new TextEncoder().encode(html)),
    ]).then(
      ([document, contentDigest]) => {
        if (!active) return
        const url = URL.createObjectURL(
          new Blob([document], { type: 'text/html' }),
        )
        urls.current.push(url)
        while (urls.current.length > 2) {
          const retired = urls.current.shift()
          if (retired) URL.revokeObjectURL(retired)
        }
        setPage({ src: url, contentDigest })
      },
      (failure) => {
        if (active) setPage({ error: describeError(failure, 'document') })
      },
    )
    return () => {
      active = false
    }
  }, [html])
  useEffect(() => {
    return () => {
      for (const url of urls.current) URL.revokeObjectURL(url)
      urls.current = []
    }
  }, [])
  return page
}

/** The pinned revision's frame. `interactive` false makes it a picture the person cannot operate. */
export function PinnedAppFrame({
  artifact,
  interactive,
  onSelection,
  onActivated,
  onStandbyFailed,
  onSwapStatus,
  doubleBuffer,
  className,
}: {
  artifact: TheoremArtifact
  interactive: boolean
  /** What was selected, and the open view it was selected in. */
  onSelection?: (selection: AppSelection, viewId?: string) => void
  onActivated?: (receipt: VisibleActivationReceipt) => void
  onStandbyFailed?: (failure: StandbyFailure) => void
  onSwapStatus?: (status: SwapStatusSnapshot) => void
  doubleBuffer?: boolean
  className?: string
}) {
  const seed = useSeed(artifact)
  const page = usePage(artifact.content)
  const [state, setState] = useState<ReturnType<typeof pinnedAppState>>()
  useEffect(() => {
    if (!seed) return
    const pinned = pinnedAppState(seed.bytes)
    let active = true
    void pinned.ready.then(() => {
      if (active) setState(pinned)
    })
    return () => {
      active = false
      pinned.dispose()
    }
  }, [seed])
  // The App's records as they are now, for reading: a saved revision keeps
  // its source, and an App keeps one set of data across revisions.
  const documentId = artifact.documentId ?? artifact.artifactId
  const declarations = useMemo(
    () => appDeclarations(artifact.content),
    [artifact.content],
  )
  // It reports the window this revision declared, and never compacts.
  const databases = useMemo(
    () =>
      documentAppDatabases(documentId, {
        writable: false,
        historyDays: declarations.dbHistoryDays,
      }),
    [documentId, declarations],
  )
  useEffect(() => () => databases.dispose(), [databases])
  // The handle of the frame shown: a selection belongs to the view it was made in.
  const viewId = useRef<string>(undefined)
  const host = useMemo(
    () =>
      state &&
      page.contentDigest && {
        ...pinnedAppHost(
          artifact.content,
          artifact.documentId ?? artifact.artifactId,
          state.state,
          databases,
          {
            position: Number(artifact.documentPosition ?? artifact.revision ?? 1),
            contentDigest: page.contentDigest,
          },
        ),
        onSelection: (selection: AppSelection) =>
          onSelection?.(selection, viewId.current),
        onSelectionRefused: () => onSelection?.({ text: '' }, viewId.current),
      },
    [
      artifact.content,
      artifact.documentId,
      artifact.artifactId,
      artifact.documentPosition,
      artifact.revision,
      declarations,
      page.contentDigest,
      state,
      databases,
      onSelection,
    ],
  )
  const position = String(artifact.documentPosition ?? artifact.revision)
  const [connection, setConnection] = useState<FrameConnection | null>(null)
  const onConnection = useCallback((conn: FrameConnection) => {
    const unfollow = followTheme(conn)
    setConnection(conn)
    return () => {
      setConnection((prev) => (prev === conn ? null : prev))
      unfollow()
    }
  }, [])
  useEffect(() => {
    if (!interactive || !connection) return
    const view = trackRunningApp(documentId, artifact.title, connection, {
      revision: position,
      pinned: true,
    })
    viewId.current = view.viewId
    return () => {
      if (viewId.current === view.viewId) viewId.current = undefined
      view.untrack()
    }
  }, [interactive, connection, documentId, artifact.title, position])
  const readinessPolicy = useMemo(
    () => detectExplicitReadinessPolicy(artifact.content),
    [artifact.content],
  )
  if (page.error) return <BlockMessage tone="error">{page.error}</BlockMessage>
  if (!page.src || !host)
    return (
      <p role="status" className="p-4 text-sm text-ink-muted">
        Loading App…
      </p>
    )
  const useStandby =
    doubleBuffer ?? (interactive && artifact.content.includes(SOURCE_TYPE))
  return (
    <div inert={!interactive} className={className}>
      <BlockFrame
        src={page.src}
        host={host}
        title={artifact.title}
        snapshotKey={previewKey(artifact)}
        doubleBuffer={useStandby}
        readinessPolicy={readinessPolicy}
        documentId={documentId}
        artifactId={artifact.artifactId}
        candidateRevision={Number(artifact.documentPosition ?? artifact.revision ?? 1)}
        onActivated={onActivated}
        onStandbyFailed={onStandbyFailed}
        onSwapStatus={onSwapStatus}
        // Keep the host look current and register interactive frames with runningApps (`app.control`).
        onConnection={onConnection}
      />
    </div>
  )
}

function useOnScreen<T extends Element>() {
  const ref = useRef<T>(null)
  const [onScreen, setOnScreen] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => setOnScreen(Boolean(entry?.isIntersecting)),
      { rootMargin: '200px 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, onScreen] as const
}

/** The App's own one-line description, for the preview's accessible name. */
function describedBy(html: string): string | undefined {
  const match =
    /<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i.exec(html)
  return match?.[1]?.trim() || undefined
}

/**
 * The current App may draw an inline preview while it is on screen. A saved
 * revision uses its existing poster or description without starting a frame.
 */
export function AppPreview({
  artifact,
  latest,
  children,
}: {
  artifact: TheoremArtifact
  latest: boolean
  children?: ReactNode
}) {
  const [ref, onScreen] = useOnScreen<HTMLDivElement>()
  const poster = useSnapshot(previewKey(artifact))
  if (!artifact.content)
    return (
      <p className="p-4 text-sm text-ink-muted">
        {artifact.fallbackText}. Open it to see the App.
      </p>
    )
  const description = describedBy(artifact.content) ?? artifact.fallbackText
  if (!latest && !poster)
    return (
      <p className="p-4 text-sm text-ink-muted">
        {description || artifact.title}
      </p>
    )
  return (
    <div
      ref={ref}
      role="img"
      aria-label={`${artifact.title}: ${description}`}
      data-slot="app-preview"
      className={cn(
        'relative max-h-112 min-h-32 overflow-hidden',
        '[mask-image:linear-gradient(to_bottom,black_85%,transparent)]',
      )}
    >
      {latest && onScreen ? (
        <PinnedAppFrame artifact={artifact} interactive={false} />
      ) : poster ? (
        <div className="h-112">
          <SnapshotFrame html={poster} title={artifact.title} />
        </div>
      ) : null}
      {children}
    </div>
  )
}
