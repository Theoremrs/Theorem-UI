// SOURCING: assistant-ui's canvas-split element (vendored in assistant-ui/elements): the document beside the thread, its header (title, version, saved or editing, close) and its body's writing caret; ui/button (ghost icon buttons) for the version steps and Expand; bodies render through the registry (artifact-renderers' ArtifactView), except a live interactive newest, whose runtime belongs to its answer (artifact-referrer)
import { useAuiState } from '@assistant-ui/react'
import { Menu } from '@base-ui/react/menu'
import { appearancePair } from '@/lib/appearance-policy'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChromeMenuPopup, menuItem } from '@/components/shell/chrome-menu'
import {
  CanvasSplitBody,
  CanvasSplitDocument,
  CanvasSplitHeader,
} from '@/components/assistant-ui/elements/canvas-split'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { TextDiff } from '@/components/ui/text-diff'
import { flyGhost, takeLaunch } from '@/lib/motion'
import { FramePresentation, PRESENTATION_ROOM } from '@/lib/blocks/presentation'
import { cn } from '@/lib/utils'
import { messageIdOf, useThreadArtifacts } from './artifact-model'
import type { TheoremArtifact } from './artifact-model'
import { ArtifactActions } from './artifact-actions'
import {
  fileNameOf,
  fillsPanel,
  isLive,
  representationOf,
  revisionComparisonSource,
} from './artifact-registry'
import { ArtifactView } from './artifact-renderers'
import { ArtifactReferrer } from './artifact-referrer'
import { OpenLatestContext } from './app-history'
import {
  isHostedRenderer,
  RuntimeSurfaceContext,
  RuntimeVersionsContext,
  useRuntimeHostPresent,
} from './artifact-runtime-host'
import {
  ArtifactElsewhere,
  shownRevision,
  useArtifactView,
  viewOf,
} from './artifact-view'
import { isDraftLifecycle } from './artifact-runtime-revisions'
import { thingProps } from '@/lib/face/things'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import type { WorkspaceAttentionMode } from '@/lib/theorem/xanadu-dock'
import { useXanaduInstrumentLinks } from '@/lib/theorem/xanadu-instruments'

const ATTENTION_MODES: ReadonlyArray<{
  mode: WorkspaceAttentionMode
  label: string
}> = [
  { mode: 'conversation_led', label: 'Chat' },
  { mode: 'balanced', label: 'Split' },
  { mode: 'instrument_led', label: 'Instrument' },
  { mode: 'compare', label: 'Compare' },
]

export { download } from './artifact-actions'

export function ArtifactKindIcon({
  kind,
  className,
}: {
  kind: string
  className?: string
}) {
  const Glyph =
    kind === 'code'
      ? Icon.Code
      : kind === 'diagram' || kind === 'graph'
        ? Icon.Diagram
        : Icon.Article
  return <Glyph className={className} />
}
/**
 * Canvas for one artifact, the document half of a canvas split: header
 * actions, revision switcher, rendered body. The dock is the split itself,
 * so the conversation keeps its reading width beside it.
 */
export function ArtifactPanel({
  artifactId,
  viewId = artifactId,
  versions: given,
  threadId,
  onClose,
  expanded,
  onExpandedChange,
  keepable,
  onOpenBeside,
  inTabBar = false,
  tabToolbarHost = null,
  className,
}: {
  artifactId: string
  /** Focused panel instance, which can share this artifact with other panels. */
  viewId?: string
  /** Revisions read from another conversation; the conversation on screen is read otherwise. */
  versions?: readonly TheoremArtifact[]
  /** The conversation those revisions came from, when it is not the one on screen. */
  threadId?: string
  onClose: () => void
  /** Omitted where the canvas cannot expand, as on phones where it is already full screen. */
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  /** Offers to keep the panel open across chats; only the dock can. */
  keepable?: boolean
  onOpenBeside?: () => void
  /** When hosted inside a Dockview tab group, renders zero inner headers and portals the toolbar onto the tab line. */
  inTabBar?: boolean
  tabToolbarHost?: HTMLElement | null
  className?: string
}) {
  const artifacts = useThreadArtifacts()
  const hostPresent = useRuntimeHostPresent()
  const view = useArtifactView((s) => viewOf(s.views, viewId))
  const revision = shownRevision(view)
  const select = useArtifactView((s) => s.select)
  const keep = useArtifactView((s) => s.keep)
  const onScreenThreadId = useArtifactView((s) => s.threadId)
  const [comparison, setComparison] = useState<{
    artifactId: string
    base: string
    target: string
  }>()
  const sectionRef = useRef<HTMLDivElement>(null)
  const newestRevision = (given ?? artifacts.get(artifactId))?.at(-1)?.revision
  const versions = given ?? artifacts.get(artifactId) ?? []
  const index =
    revision === undefined
      ? versions.length - 1
      : versions.findIndex((entry) => entry.revision === revision)
  const newest = versions.at(-1)
  const artifact = index >= 0 ? versions[index] : undefined
  const linkedBlockId = useXanaduInstrumentLinks((s) => {
    const docId = artifact?.documentId ?? artifactId
    const targetThreadId = threadId ?? onScreenThreadId
    if (targetThreadId) {
      const exact = s.links[`${targetThreadId}::${docId}`]
      if (exact?.blockId) return exact.blockId
    }
    return Object.values(s.links).find(
      (entry) =>
        (entry.appDocumentId === docId || entry.artifactId === artifactId) &&
        Boolean(entry.blockId),
    )?.blockId
  })
  // The turn is still writing the newest revision while the reply that
  // carries it runs; only the last reply can be running.
  const writing = useAuiState((s) => {
    if (threadId) return false
    const last = s.thread.messages.at(-1)
    return (
      last?.status?.type === 'running' &&
      newestRevision !== undefined &&
      messageIdOf([last], { artifactId, revision: newestRevision }) !==
        undefined
    )
  })

  // Opened from a chat card, the canvas grows out of that card. The frame
  // after mount is when the dock or the phone overlay has its final size.
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const origin = takeLaunch(`artifact:${artifactId}`)
      if (origin && sectionRef.current)
        flyGhost(origin, sectionRef.current, {
          className: 'rounded-artifact border border-separator bg-artifact',
        })
    })
    return () => cancelAnimationFrame(frame)
  }, [artifactId])

  if (revision !== undefined && index < 0) {
    return (
      <section
        aria-label="Artifact revision"
        data-cdf-surface="artifacts-and-inspectors"
        data-surface-role="artifact"
        className={cn(
          'flex h-full flex-col items-center justify-center gap-3 bg-artifact px-6 text-center text-sm text-ink-muted',
          className,
        )}
      >
        <p role="status">This revision is unavailable.</p>
        <div className="flex flex-wrap justify-center gap-2">
          {versions.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => select(viewId, undefined)}
            >
              Show current revision
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </section>
    )
  }

  if (!artifact || !newest) return null
  const showingCurrent = view.follow
  const editing = writing && showingCurrent
  // A live interactive artifact has one runtime. With the runtime host
  // mounted, this panel is one more view of it and attaches (AR-08, AR-09);
  // without it, the runtime is the answer's, and the panel refers to that one
  // instead of mounting a second (PR #128 P1).
  // Whether this view fills is the host's answer, not the session's: a notebook
  // has no live session and is still one frame the host draws (D7). Read as a
  // session, a hosted notebook's panel gave its slot no height, so the host had
  // nowhere to lay the frame and hid it.
  const liveNewest = isLive(newest, 'interactive')
  const hostedNewest =
    hostPresent &&
    isHostedRenderer(representationOf(newest, 'interactive').renderer)
  const fills =
    fillsPanel(artifact, 'interactive') || (showingCurrent && hostedNewest)
  const show = (nextRevision: string | undefined) => {
    setComparison(undefined)
    select(viewId, nextRevision)
  }
  const stepTo = (position: number) => {
    const entry = versions[position]
    return entry && !isDraftLifecycle(entry.lifecycle)
      ? () => show(entry.revision)
      : undefined
  }
  const activeComparison =
    comparison?.artifactId === artifactId ? comparison : undefined
  const comparisonBase = activeComparison?.base ?? artifact.revision
  const sources = versions.flatMap((entry, position) => {
    const read = revisionComparisonSource(entry)
    return read ? [{ entry, read, position }] : []
  })
  const baseline = sources.find(({ entry }) => entry.revision === comparisonBase)
  const choices = sources.filter(({ entry }) => entry.revision !== comparisonBase)
  const comparisonTarget = activeComparison?.target
  const target = choices.find(({ entry }) => entry.revision === comparisonTarget)
  const other = choices.at(-1)
  const canCompare = activeComparison || (baseline && other)
  const viewingCommitted = !isDraftLifecycle(artifact.lifecycle)
  const ordered =
    baseline && target
      ? baseline.position < target.position
        ? [baseline, target] as const
        : [target, baseline] as const
      : undefined

  const toggleComparison = canCompare
    ? () =>
        setComparison(
          activeComparison || !other
            ? undefined
            : {
                artifactId,
                base: comparisonBase,
                target: other.entry.revision,
              },
        )
    : undefined

  return (
    <CanvasSplitDocument
      ref={sectionRef}
      role="region"
      data-cdf-surface="artifacts-and-inspectors"
      data-appearance-part="artifact"
      data-appearance-radius-role="artifact"
      data-surface-role="artifact"
      {...appearancePair('primary', 'artifact')}
      aria-label={`Artifact: ${artifact.title}`}
      data-artifact-panel-view={viewId}
      data-xanadu-instrument-for={linkedBlockId}
      // The whole of what the conversation's card shows an excerpt of: Theo
      // points here while it is open.
      {...thingProps('artifact', artifactId, {
        label: artifact.title,
        whole: true,
      })}
      className={cn('h-full bg-artifact', className)}
    >
      {inTabBar ? (
        tabToolbarHost &&
        createPortal(
          <ArtifactTabToolbar
            artifact={artifact}
            viewId={viewId}
            following={showingCurrent}
            viewingCommitted={viewingCommitted}
            index={index}
            versionCount={versions.length}
            previous={stepTo(index - 1)}
            next={stepTo(index + 1)}
            onPinCurrent={() => show(artifact.revision)}
            onFollowCurrent={() => show(undefined)}
            activeComparison={Boolean(activeComparison)}
            onToggleComparison={toggleComparison}
            onOpenBeside={onOpenBeside}
            kept={keepable ? view.keep : undefined}
            onKeptChange={(next) => keep(viewId, next)}
            saved={!editing}
            expanded={expanded}
            onExpandedChange={onExpandedChange}
          />,
          tabToolbarHost,
        )
      ) : (
        <ArtifactPanelHeader
          artifact={artifact}
          viewId={viewId}
          following={showingCurrent}
          viewingCommitted={viewingCommitted}
          index={index}
          versionCount={versions.length}
          previous={stepTo(index - 1)}
          next={stepTo(index + 1)}
          onPinCurrent={() => show(artifact.revision)}
          onFollowCurrent={() => show(undefined)}
          activeComparison={Boolean(activeComparison)}
          onToggleComparison={toggleComparison}
          onOpenBeside={onOpenBeside}
          kept={keepable ? view.keep : undefined}
          onKeptChange={(next) => keep(viewId, next)}
          saved={!editing}
          expanded={expanded}
          onExpandedChange={onExpandedChange}
          onClose={onClose}
        />
      )}

      <div
        {...{ [PRESENTATION_ROOM]: '' }}
        className={cn(
          'min-h-0 flex-1',
          fills && !activeComparison ? 'flex flex-col' : 'overflow-y-auto',
        )}
      >
        {activeComparison && (
          <section
            aria-label="Revision comparison"
            className="mx-auto flex w-full max-w-(--appearance-expanded-measure) flex-col gap-3 px-6 py-6"
          >
            {baseline && target && ordered ? (
              <>
                <label className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                  Compare version {baseline.position + 1} with
                  <select
                    className="rounded-md border border-separator bg-raised px-2 py-1 text-ink"
                    value={target.entry.revision}
                    onChange={(event) =>
                      setComparison({
                        ...activeComparison,
                        target: event.currentTarget.value,
                      })
                    }
                  >
                    {choices.map(({ entry, position }) => (
                      <option key={entry.revision} value={entry.revision}>
                        Version {position + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <TextDiff
                  before={ordered[0].read()}
                  after={ordered[1].read()}
                  name={fileNameOf(baseline.entry, false)}
                />
              </>
            ) : (
              <p role="status" className="text-sm text-ink-muted">
                A revision in this comparison is unavailable.
              </p>
            )}
          </section>
        )}
        <ArtifactElsewhere.Provider value={threadId}>
          <FramePresentation value="panel">
            <CanvasSplitBody
              writing={editing && !fills && !activeComparison}
              className={cn(
                'min-h-0 overflow-visible',
                activeComparison && 'hidden',
                !activeComparison && fills
                  ? 'min-h-0 flex-1 gap-0 p-0'
                  : 'mx-auto w-full max-w-(--appearance-expanded-measure) px-6 py-6',
              )}
            >
              {/* The newest slot stays mounted while an older revision is shown,
                so the look back costs nothing on the way back. A passive body
                keeps its unsaved edit; a live interactive one is already kept
                by its answer, so this slot only refers there. */}
              <div
                hidden={!showingCurrent}
                className={cn(
                  !showingCurrent && 'hidden',
                  fills && showingCurrent && 'min-h-0 flex-1',
                  hostedNewest && showingCurrent && 'flex flex-col',
                )}
              >
                {hostedNewest ? (
                  <RuntimeSurfaceContext value="docked">
                    <RuntimeVersionsContext value={versions}>
                      <ArtifactView
                        artifact={newest}
                        distance="interactive"
                        latest
                      />
                    </RuntimeVersionsContext>
                  </RuntimeSurfaceContext>
                ) : liveNewest ? (
                  <ArtifactReferrer artifact={newest} threadId={threadId} />
                ) : (
                  <ArtifactView artifact={newest} distance="interactive" latest />
                )}
              </div>
              {!showingCurrent && (
                <div className={cn(fills && 'min-h-0 flex-1')}>
                  <OpenLatestContext value={() => show(undefined)}>
                    <ArtifactView
                      key={artifact.revision}
                      artifact={artifact}
                      distance="interactive"
                      latest={false}
                    />
                  </OpenLatestContext>
                </div>
              )}
            </CanvasSplitBody>
          </FramePresentation>
        </ArtifactElsewhere.Provider>
      </div>
    </CanvasSplitDocument>
  )
}
function AttentionModeInline({ viewId }: { viewId: string }) {
  const attentionMode = useXanaduDock((s) => s.attentionMode)
  const setAttentionMode = useXanaduDock((s) => s.setAttentionMode)
  return (
    <div
      data-slot="workspace-attention-mode"
      role="group"
      aria-label="Workspace attention mode"
      className="inline-flex items-center gap-0.5 text-[0.6875rem]"
    >
      {ATTENTION_MODES.map(({ mode, label }) => (
        <button
          key={mode}
          type="button"
          data-attention-mode={mode}
          aria-pressed={attentionMode === mode}
          onClick={() => setAttentionMode(mode, viewId)}
          className={cn(
            'rounded px-1.5 py-0.5 transition-colors',
            attentionMode === mode
              ? 'bg-selected font-medium text-ink'
              : 'text-ink-muted hover:bg-surface-hover hover:text-ink',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function ArtifactTabToolbar({
  artifact,
  viewId,
  following,
  viewingCommitted,
  index,
  versionCount,
  previous,
  next,
  onPinCurrent,
  onFollowCurrent,
  activeComparison,
  onToggleComparison,
  onOpenBeside,
  kept,
  onKeptChange,
  saved,
  expanded,
  onExpandedChange,
}: {
  artifact: TheoremArtifact
  viewId: string
  following: boolean
  viewingCommitted: boolean
  index: number
  versionCount: number
  previous?: () => void
  next?: () => void
  onPinCurrent: () => void
  onFollowCurrent: () => void
  activeComparison: boolean
  onToggleComparison?: () => void
  onOpenBeside?: () => void
  kept?: boolean
  onKeptChange: (kept: boolean) => void
  saved: boolean
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
}) {
  const hasRevisionMenu =
    (following && viewingCommitted) ||
    !following ||
    Boolean(onToggleComparison) ||
    Boolean(onOpenBeside)
  const revisionMenuItems = hasRevisionMenu ? (
    <>
      {following && viewingCommitted && (
        <Menu.Item className={menuItem} onClick={onPinCurrent}>
          View this revision
        </Menu.Item>
      )}
      {!following && (
        <Menu.Item className={menuItem} onClick={onFollowCurrent}>
          Follow current work
        </Menu.Item>
      )}
      {onToggleComparison && (
        <Menu.Item className={menuItem} onClick={onToggleComparison}>
          {activeComparison ? 'Close comparison' : 'Compare revisions'}
        </Menu.Item>
      )}
      {onOpenBeside && (
        <Menu.Item className={menuItem} onClick={onOpenBeside}>
          Open beside
        </Menu.Item>
      )}
    </>
  ) : undefined
  return (
    <div
      data-slot="artifact-tab-toolbar"
      className="flex h-full items-center gap-1 text-xs"
    >
      <div className="flex items-center gap-0.5 pe-0.5 font-mono text-[11px] tabular-nums text-ink-muted">
        {versionCount > 1 && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous version"
            className="size-6 p-1"
            disabled={!previous}
            onClick={previous}
          >
            <Icon.Previous className="size-3" />
          </Button>
        )}
        <span>
          v{index + 1}
          {versionCount > 1 ? `/${versionCount}` : ''}
        </span>
        {versionCount > 1 && (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next version"
            className="size-6 p-1"
            disabled={!next}
            onClick={next}
          >
            <Icon.Next className="size-3" />
          </Button>
        )}
        {saved ? (
          <span
            className="inline-flex items-center ps-0.5 text-emerald-500"
            title="Saved"
          >
            <Icon.Check className="size-3" />
            <span className="sr-only">saved</span>
          </span>
        ) : (
          <span className="ps-0.5 text-ink-muted">editing</span>
        )}
      </div>

      {!following && (
        <Button size="xs" variant="ghost" onClick={onFollowCurrent}>
          Follow current work
        </Button>
      )}
      {activeComparison && onToggleComparison && (
        <Button size="xs" variant="ghost" onClick={onToggleComparison}>
          Close comparison
        </Button>
      )}

      {kept !== undefined && <AttentionModeInline viewId={viewId} />}

      <ArtifactActions
        key={artifact.revision}
        artifact={artifact}
        latest={following}
        copy
        compact
        collapseSecondary
        extraMenuItems={revisionMenuItems}
      />

      {kept !== undefined && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Keep open in other chats"
          title="Keep open in other chats"
          className={cn('size-7 p-1', kept && 'bg-selected')}
          aria-pressed={kept}
          onClick={() => onKeptChange(!kept)}
        >
          <Icon.Pin className="size-3.5" />
        </Button>
      )}
      {onExpandedChange && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={expanded ? 'Restore layout' : 'Expand'}
          title={expanded ? 'Restore layout' : 'Expand'}
          className={cn('size-7 p-1', expanded && 'bg-selected')}
          aria-pressed={expanded}
          onClick={() => onExpandedChange(!expanded)}
        >
          <Icon.Expand className="size-3.5" />
        </Button>
      )}
    </div>
  )
}

function ArtifactPanelHeader({
  artifact,
  viewId,
  following,
  viewingCommitted,
  index,
  versionCount,
  previous,
  next,
  onPinCurrent,
  onFollowCurrent,
  activeComparison,
  onToggleComparison,
  onOpenBeside,
  kept,
  onKeptChange,
  saved,
  expanded,
  onExpandedChange,
  onClose,
}: {
  artifact: TheoremArtifact
  viewId: string
  following: boolean
  viewingCommitted: boolean
  index: number
  versionCount: number
  previous?: () => void
  next?: () => void
  onPinCurrent: () => void
  onFollowCurrent: () => void
  activeComparison: boolean
  onToggleComparison?: () => void
  onOpenBeside?: () => void
  /** Undefined where the panel cannot be kept across chats. */
  kept?: boolean
  onKeptChange: (kept: boolean) => void
  saved: boolean
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  onClose: () => void
}) {
  return (
    <CanvasSplitHeader
      title={artifact.title}
      version={index + 1}
      versions={versionCount}
      saved={saved}
      icon={
        <ArtifactKindIcon
          kind={artifact.kind}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      }
      onClose={onClose}
    >
      {following ? (
        viewingCommitted && (
          <Button size="xs" variant="ghost" onClick={onPinCurrent}>
            View this revision
          </Button>
        )
      ) : (
        <Button size="xs" variant="ghost" onClick={onFollowCurrent}>
          Follow current work
        </Button>
      )}
      {onToggleComparison && (
        <Button
          size="xs"
          variant="ghost"
          aria-pressed={activeComparison}
          onClick={onToggleComparison}
        >
          {activeComparison ? 'Close comparison' : 'Compare revisions'}
        </Button>
      )}
      {onOpenBeside && (
        <Button size="xs" variant="ghost" onClick={onOpenBeside}>
          Open beside
        </Button>
      )}
      {kept !== undefined && <AttentionModeInline viewId={viewId} />}
      {versionCount > 1 && (
        <div className="flex items-center">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous version"
            className="size-7 p-1.5"
            disabled={!previous}
            onClick={previous}
          >
            <Icon.Previous className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next version"
            className="size-7 p-1.5"
            disabled={!next}
            onClick={next}
          >
            <Icon.Next className="size-3.5" />
          </Button>
        </div>
      )}

      <ArtifactActions
        key={artifact.revision}
        artifact={artifact}
        latest={following}
        copy
      />
      {kept !== undefined && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Keep open in other chats"
          title="Keep open in other chats"
          className={cn('size-8 p-1.5', kept && 'bg-selected')}
          aria-pressed={kept}
          onClick={() => onKeptChange(!kept)}
        >
          <Icon.Pin className="size-4" />
        </Button>
      )}
      {onExpandedChange && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={expanded ? 'Restore layout' : 'Expand'}
          className={cn('size-8 p-1.5', expanded && 'bg-selected')}
          aria-pressed={expanded}
          onClick={() => onExpandedChange(!expanded)}
        >
          <Icon.Expand className="size-4" />
        </Button>
      )}
    </CanvasSplitHeader>
  )
}
