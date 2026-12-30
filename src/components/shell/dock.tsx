// SOURCING: dockview-react (docking layout: tabs, splits, floating and edge groups, maximize, serialization, always-rendered panels), the shell's ModeView (assistant-ui Thread in chat mode), FilePanel, NotePanel (the block editor), WorkspaceFilePanel, the inspector's panels (the graph via React.lazy, so cosmos.gl loads only when it opens), the arrangements, the IDE frame (browser-only Theia), Base UI Menu on the theme's glass (the one layout menu: where the terminal opens), zustand stores for artifact view, note view, workspace file view, the inspected file, saved layouts and the drawers
import { useThreadDisplayTitle } from '@/lib/theorem/thread-title'
import { useAuiState } from '@assistant-ui/react'
import { useQuery } from '@tanstack/react-query'
import { Menu } from '@base-ui/react/menu'
import { DockviewDefaultTab, DockviewReact } from 'dockview-react'
import { cn } from '@/lib/utils'
import type {
  DockviewApi,
  DockviewReadyEvent,
  DockviewTheme,
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
  IDockviewPanelProps,
} from 'dockview-react'
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ArtifactPanel } from '@/components/artifacts/artifact-panel'
import { useThreadArtifacts } from '@/components/artifacts/artifact-model'
import {
  artifactOfView,
  useArtifactView,
  viewOf,
} from '@/components/artifacts/artifact-view'
import type { ArtifactViewState } from '@/components/artifacts/artifact-view'
import { readThreadArtifacts } from '@/components/cabinet/catalog'
import { panelView, viewParams } from './artifact-panel-params'
import type { ArtifactPanelParams } from './artifact-panel-params'
import { Icon } from '@/components/icons'
import {
  LinksPanel,
  OutlinePanel,
} from '@/components/inspector/inspector-panels'
import { NotePanel } from '@/components/notes/note-panel'
import { SpacesHeader } from '@/components/canvas/spaces-header'
import { useOnNetworkGround } from './network-ground'
import { ThreadHeader } from '@/components/organize/thread-header'
import { useProjectHomeTitle } from '@/components/projects/project-home'
import { useNoteView } from '@/components/notes/note-view'
import { Button } from '@/components/ui/button'
import {
  WORKSPACE_FILE_COMPONENT,
  WorkspaceFileDockPanel,
  openWorkspaceFilePanel,
} from '@/components/workspace/workspace-file-panel'
import { useNote } from '@/lib/theorem/notes'
import { useFileDock } from '@/lib/theorem/project-files'
import { useWorkspaceFileView } from '@/lib/workspace/open'
import { THREAD, followFront, holdsPanelsMenu } from './arrangements'
import { FilePanel } from './file-panel'
import { hasOwnView, ModeView, modeLabel, useShellMode } from './modes'
import { openBeside } from './open-beside'
import { useShell } from './shell-state'
import { ChromeMenuPopup, menuItem } from './chrome-menu'
import { adaptDock } from './responsive-dock'

import { TerminalIdeSurface } from '@/components/ide/terminal-ide-surface'
import { flyGhost, popIn } from '@/lib/motion'
import { sheetShown } from '@/components/workbench/placement'
import { useWorkbenchPlacement } from '@/components/workbench/use-workbench-placement'

import { DelegationPanel } from '@/components/chat/delegation-panel'
import { XanaduDiscussionPanel } from '@/components/chat/xanadu-discussion-panel'
import { ComparePane } from '@/components/review/compare-pane'
import {
  useDelegationDock,
  useThreadDelegation,
} from '@/lib/theorem/delegations'
import { useReview, useReviewDock } from '@/lib/theorem/reviews'
import { useXanaduDock } from '@/lib/theorem/xanadu-dock'
import type {
  WorkspaceAttentionMode,
  XanaduDiscussionDockRequest,
} from '@/lib/theorem/xanadu-dock'
import { WORKBENCH_LABEL } from '@/components/workbench/label'

const ARTIFACT = 'artifact:'
const NOTE = 'note-panel:'
const artifactPanelId = (viewId: string) => `${ARTIFACT}${viewId}`
const artifactViewIdOf = (panelId: string) =>
  panelId.startsWith(ARTIFACT) ? panelId.slice(ARTIFACT.length) : undefined
const FILE = 'file:'
const filePanelId = (path: string) => `${FILE}${path}`
const isFilePanel = (panelId: string) => panelId.startsWith(FILE)
const DELEGATION = 'delegation:'

const delegationPanelId = (delegationId: string) =>
  `${DELEGATION}${delegationId}`
const isDelegationPanel = (panelId: string) => panelId.startsWith(DELEGATION)
const REVIEW = 'review:'
const reviewPanelId = (reviewId: string) => `${REVIEW}${reviewId}`
const isReviewPanel = (panelId: string) => panelId.startsWith(REVIEW)
const XANADU_DISCUSSION = 'xanadu-discussion:'
const xanaduDiscussionPanelId = (discussionThreadId: string) =>
  `${XANADU_DISCUSSION}${discussionThreadId}`
const xanaduDiscussionThreadIdOf = (panelId: string) =>
  panelId.startsWith(XANADU_DISCUSSION)
    ? panelId.slice(XANADU_DISCUSSION.length)
    : undefined
const isXanaduDiscussionPanel = (panelId: string) =>
  panelId.startsWith(XANADU_DISCUSSION)

/** Panels that open beside the conversation and share its side group. */
const isSidePanel = (panelId: string) =>
  Boolean(artifactViewIdOf(panelId)) ||
  isFilePanel(panelId) ||
  isDelegationPanel(panelId) ||
  isXanaduDiscussionPanel(panelId)
/** Colours come from the palette tokens, which already switch per palette and mode. */
const theme: DockviewTheme = {
  name: 'theorem',
  className: 'dockview-theme-theorem',
}

/** Subscribes React to a dockview event; dockview events return a disposable. */
function subscribe(event: (listener: () => void) => { dispose: () => void }) {
  return (onChange: () => void) => {
    const disposable = event(onChange)
    return () => disposable.dispose()
  }
}

const groupToolbarElements = new Map<string, HTMLElement>()
const groupToolbarListeners = new Set<() => void>()

function setGroupToolbarElement(groupId: string, element: HTMLElement | null) {
  if (element) {
    if (groupToolbarElements.get(groupId) === element) return
    groupToolbarElements.set(groupId, element)
  } else {
    if (!groupToolbarElements.has(groupId)) return
    groupToolbarElements.delete(groupId)
  }
  for (const listener of groupToolbarListeners) listener()
}

function usePanelTabToolbarHost(
  api: IDockviewPanelProps['api'],
  containerApi: IDockviewPanelProps['containerApi'],
): HTMLElement | null {
  const activeGroupId = useSyncExternalStore(
    (onChange) => {
      const a = containerApi.onDidActivePanelChange(onChange)
      const b = containerApi.onDidLayoutChange(onChange)
      const c = api.onDidGroupChange(onChange)
      return () => {
        a.dispose()
        b.dispose()
        c.dispose()
      }
    },
    () => (api.group.activePanel?.id === api.id ? api.group.id : undefined),
  )
  return useSyncExternalStore(
    (listener) => {
      groupToolbarListeners.add(listener)
      return () => {
        groupToolbarListeners.delete(listener)
      }
    },
    () =>
      activeGroupId ? (groupToolbarElements.get(activeGroupId) ?? null) : null,
  )
}

/** The main panel: the conversation, or the mode's view in the Index, Pages, Spaces and the canvas. Theia covers the dock in IDE mode. */
function ThreadPanel({ api, containerApi }: IDockviewPanelProps) {
  const threadTitle = useThreadDisplayTitle()
  const title = useProjectHomeTitle() ?? threadTitle
  const mode = useShellMode()
  useEffect(
    () =>
      api.setTitle(hasOwnView(mode) ? modeLabel(mode) : title || 'New chat'),
    [api, mode, title],
  )
  // Chat's breadcrumb stands in for the tab while the conversation is
  // alone in its group, and Notes' panes draw their own pills; a tab dropped
  // beside it, or stacked behind it in a narrow dock, brings the tab bar back.
  const inChat = mode === 'chat'
  const inSpaces = mode === 'spaces'
  // The node canvas has no row above it: its ground runs to the sheet's top edge,
  // and the panel controls stand on it in the corner.
  const onNetworkGround = useOnNetworkGround()
  // An Index view names itself in its own header, so the tab would say it twice.
  const inIndex = mode === 'index'
  const ownTop = inChat || inIndex || mode === 'notes' || inSpaces
  const alone = useSyncExternalStore(
    subscribe(containerApi.onDidLayoutChange),
    () => api.group.panels.length === 1,
  )
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- dockview's header takes this as a setter, and has no method for it.
    api.group.header.hidden = ownTop && alone
  }, [api, ownTop, alone])
  const actions = alone ? (
    <GroupLayoutActions group={api.group} containerApi={containerApi} />
  ) : undefined
  return (
    <div
      data-appearance-part="main"
      data-appearance-width-role="main"
      className="flex h-full min-w-0 flex-col"
    >
      {inChat && <ThreadHeader actions={actions} />}
      {inSpaces && !onNetworkGround && <SpacesHeader actions={actions} />}
      <div
        className="relative min-h-0 flex-1"
        data-floating-controls={inIndex && actions ? '' : undefined}
      >
        <ModeView docked actions={mode === 'notes' ? actions : undefined} />
        {(onNetworkGround || inIndex) && actions && (
          <div
            data-slot="canvas-panel-controls"
            className={cn(
              'absolute end-[calc(var(--canvas-inset-end,0px)+0.5rem)] z-30 h-9',
              // On one line with an Index view's header, which is h-11.
              inIndex ? 'top-1' : 'top-2.5',
            )}
          >
            {actions}
          </div>
        )}
      </div>
    </div>
  )
}
function ArtifactDockPanel({
  api,
  containerApi,
  params,
}: IDockviewPanelProps<ArtifactPanelParams>) {
  const { artifactId, threadId: origin } = params
  const viewId = artifactViewIdOf(api.id) ?? artifactId
  const onScreen = useArtifactView((s) => s.threadId)
  // An artifact kept open from another chat reads its revisions from that chat (AR-03).
  const elsewhere = origin !== undefined && origin !== onScreen
  const here = useThreadArtifacts().get(artifactId)
  // One read per originating conversation, shared by every panel kept from it; each panel takes
  // its own artifact's revisions from that snapshot.
  const remote = useQuery({
    queryKey: ['theorem', 'thread-artifacts', origin],
    queryFn: () => readThreadArtifacts(origin ?? ''),
    enabled: elsewhere,
    // Its own chat is not on screen to stream new revisions here, so following reads again.
    refetchInterval: elsewhere ? 15_000 : false,
    select: (artifacts) => artifacts.get(artifactId),
  })
  const versions = elsewhere ? remote.data : here
  const title = versions?.at(-1)?.title
  // A panel opened before its chat had an id learns it once the chat on screen shows it holds
  // the artifact, so it is never labelled with a conversation it did not come from.
  const found = Boolean(here?.length)
  useEffect(() => {
    if (origin !== undefined || !onScreen || !found) return
    api.updateParameters({ ...params, threadId: onScreen })
    useArtifactView.setState((s) => {
      const view = s.views[viewId]
      return view && view.threadId === undefined
        ? {
            views: {
              ...s.views,
              [viewId]: { ...view, threadId: onScreen },
            },
          }
        : {}
    })
  }, [api, params, origin, onScreen, found, viewId])
  useEffect(() => {
    if (title) api.setTitle(title)
  }, [api, title])
  const expanded = useSyncExternalStore(
    subscribe(containerApi.onDidMaximizedGroupChange),
    () => api.isMaximized(),
  )
  const tabToolbarHost = usePanelTabToolbarHost(api, containerApi)
  const threadLoading = useAuiState((s) => s.thread.isLoading)
  const loading = elsewhere ? remote.isPending : threadLoading

  if (!versions?.length)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-artifact px-6 text-center text-sm text-ink-muted">
        {loading ? (
          <p>Loading artifact…</p>
        ) : (
          <>
            <p>
              {elsewhere
                ? remote.isError
                  ? 'The conversation this artifact came from could not be read.'
                  : 'This artifact is no longer in the conversation it came from.'
                : 'This artifact is not part of this conversation.'}
            </p>
            <Button variant="ghost" size="sm" onClick={() => api.close()}>
              Close
            </Button>
          </>
        )}
      </div>
    )

  return (
    <ArtifactPanel
      artifactId={artifactId}
      viewId={viewId}
      versions={elsewhere ? versions : undefined}
      threadId={elsewhere ? origin : undefined}
      keepable
      inTabBar
      tabToolbarHost={tabToolbarHost}
      onOpenBeside={() => useArtifactView.getState().openBeside(viewId)}
      onClose={() => api.close()}
      expanded={expanded}
      onExpandedChange={(next) => (next ? api.maximize() : api.exitMaximized())}
    />
  )
}

function FileDockPanel({
  api,
  params,
}: IDockviewPanelProps<{ projectId: string; path: string }>) {
  useEffect(() => {
    api.setTitle(params.path.split('/').at(-1) || params.path)
  }, [api, params.path])
  return <FilePanel projectId={params.projectId} path={params.path} />
}
/** A focused note. Notes belong to the project, so they stay across conversations. */
function NoteDockPanel({
  api,
  params,
}: IDockviewPanelProps<{ documentId: string }>) {
  const title = useNote(params.documentId).data?.title
  useEffect(() => {
    if (title) api.setTitle(title)
  }, [api, title])
  return <NotePanel documentId={params.documentId} />
}

function DelegationDockPanel({
  api,
  params,
}: IDockviewPanelProps<{ delegationId: string }>) {
  const roleLabel = useThreadDelegation(params.delegationId)?.roleLabel
  useEffect(() => {
    if (roleLabel) api.setTitle(roleLabel)
  }, [api, roleLabel])
  return <DelegationPanel delegationId={params.delegationId} />
}

function XanaduDiscussionDockPanel({
  api,
  containerApi,
  params,
}: IDockviewPanelProps<{
  discussionThreadId: string
  parentThreadId?: string
  projectId: string
  title?: string
  seedBlockId?: string
}>) {
  useEffect(() => {
    if (params.title) api.setTitle(params.title)
  }, [api, params.title])
  const tabToolbarHost = usePanelTabToolbarHost(api, containerApi)
  return (
    <XanaduDiscussionPanel
      discussionThreadId={params.discussionThreadId}
      parentThreadId={params.parentThreadId}
      projectId={params.projectId}
      title={params.title}
      seedBlockId={params.seedBlockId}
      inTabBar
      tabToolbarHost={tabToolbarHost}
      onClose={() => api.close()}
    />
  )
}

/**
 * Compare draws its own header: a way to fill the workspace with every option
 * side by side, and a way out of the window and back. Wherever the
 * conversation is not beside it, it carries the conversation's composer.
 */
function ReviewDockPanel({
  api,
  containerApi,
  params,
}: IDockviewPanelProps<{ reviewId: string }>) {
  const { reviewId } = params
  const count = useReview(reviewId).data?.options.length
  useEffect(() => {
    if (count) api.setTitle(`Compare ${count}`)
  }, [api, count])
  const location = useSyncExternalStore(
    subscribe(api.onDidLocationChange),
    () => api.location.type,
  )
  const expanded = useSyncExternalStore(
    subscribe(containerApi.onDidMaximizedGroupChange),
    () => api.isMaximized(),
  )
  // A dock too narrow for both opens Compare as a tab over the conversation.
  const overThread = useSyncExternalStore(
    subscribe(containerApi.onDidLayoutChange),
    () => api.group.panels.some((panel) => panel.id === THREAD),
  )
  // A tab opened quietly behind the conversation answers nothing until shown.
  const visible = useSyncExternalStore(
    subscribe(api.onDidVisibilityChange),
    () => api.isVisible,
  )
  const close = () => {
    const panel = containerApi.getPanel(api.id)
    if (panel) containerApi.removePanel(panel)
  }
  const detach = async () => {
    const panel = containerApi.getPanel(api.id)
    if (!panel) return
    if (location !== 'grid') {
      const thread = containerApi.getPanel(THREAD)
      if (thread) panel.api.moveTo({ group: thread.group, position: 'right' })
      return
    }
    // A blocked popup still lets the pane float clear of the conversation.
    const opened = await containerApi.addPopoutGroup(panel.group)
    if (!opened)
      containerApi.addFloatingGroup(panel, { width: 520, height: 720 })
  }
  return (
    <ComparePane
      reviewId={reviewId}
      onClose={close}
      onDetach={() => void detach()}
      detached={location !== 'grid'}
      expanded={expanded}
      onExpandedChange={(next) => (next ? api.maximize() : api.exitMaximized())}
      standalone={visible && (expanded || overThread || location !== 'grid')}
    />
  )
}

const GraphPanel = lazy(() =>
  import('@/components/inspector/graph-panel').then((module) => ({
    default: module.GraphPanel,
  })),
)

/** The inspector's panels draw on the surface the files beside them do. */
const inspector = (Panel: React.ComponentType) =>
  function InspectorPanel() {
    return (
      <div className="relative h-full bg-artifact">
        <Suspense>
          <Panel />
        </Suspense>
      </div>
    )
  }

/** The id the outputs side panel had; only old saved layouts still name it. */
const RETIRED_OUTPUTS_PANEL = 'outputs'

const components = {
  thread: ThreadPanel,
  outline: inspector(OutlinePanel),
  links: inspector(LinksPanel),
  graph: inspector(GraphPanel),
  // Legacy saved layouts naming the old IDE or Code dock panel restore cleanly and are removed below.
  ide: () => <TerminalIdeSurface />,
  code: () => <TerminalIdeSurface />,
  artifact: ArtifactDockPanel,
  note: NoteDockPanel,
  [WORKSPACE_FILE_COMPONENT]: WorkspaceFileDockPanel,
  file: FileDockPanel,
  delegation: DelegationDockPanel,
  review: ReviewDockPanel,
  'xanadu-discussion': XanaduDiscussionDockPanel,
  // The outputs were a side panel until 2026-11-14; a layout saved then still
  // names it, so it restores and is removed (restoreLayout).
  [RETIRED_OUTPUTS_PANEL]: () => null,
}

const tabComponents = {
  /** The thread is always present, so its tab has no close button. */
  fixed: (props: IDockviewPanelHeaderProps) => (
    <DockviewDefaultTab {...props} hideClose />
  ),
}

/** The dock's one layout menu: where the terminal opens. */
function GroupLayoutActions({
  group,
  containerApi,
}: Pick<IDockviewHeaderActionsProps, 'group' | 'containerApi'>) {
  const holds = useSyncExternalStore(
    subscribe(containerApi.onDidMaximizedGroupChange),
    () => holdsPanelsMenu(group),
  )
  return holds ? <PanelsMenu /> : null
}

/** The dock's tab-line actions: the active panel's compact toolbar alongside the layout menu where the terminal opens. */
function GroupActions({
  group,
  containerApi,
}: Pick<IDockviewHeaderActionsProps, 'group' | 'containerApi'>) {
  const bindToolbarSlot = useCallback(
    (element: HTMLDivElement | null) => {
      setGroupToolbarElement(group.id, element)
    },
    [group.id],
  )
  return (
    <div className="flex h-full min-w-0 items-center gap-1 pe-1">
      <div
        ref={bindToolbarSlot}
        data-slot="dock-tab-toolbar-slot"
        className="flex h-full min-w-0 items-center gap-1"
      />
      <GroupLayoutActions group={group} containerApi={containerApi} />
    </div>
  )
}

function PanelsMenu() {
  return (
    <div className="flex h-full items-center pe-1">
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Layout"
              className="min-h-(--appearance-control-min) min-w-(--appearance-control-min) p-1.5"
            />
          }
        >
          <Icon.Panels className="size-4" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={6} className="z-50">
            <ChromeMenuPopup className="min-w-52">
              <Menu.Item
                className={menuItem}
                onClick={() => useShell.getState().setWorkbench('side')}
              >
                <Icon.Terminal className="size-4 text-ink-muted" />
                {`${WORKBENCH_LABEL} on the right`}
              </Menu.Item>
              <Menu.Item
                className={menuItem}
                onClick={() => useShell.getState().setWorkbench('bottom')}
              >
                <Icon.Terminal className="size-4 text-ink-muted" />
                {`${WORKBENCH_LABEL} at the bottom`}
                <span className="ms-auto ps-4 font-mono text-xs text-ink-faint">
                  ctrl+`
                </span>
              </Menu.Item>
              <Menu.Item
                className={menuItem}
                onClick={() => useShell.getState().setWorkbench('full')}
              >
                <Icon.Terminal className="size-4 text-ink-muted" />
                {`${WORKBENCH_LABEL} full screen`}
              </Menu.Item>
            </ChromeMenuPopup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  )
}

/** Below this the conversation's column is not laid out. */
const THREAD_MIN_WIDTH = 0

function buildDefaultLayout(api: DockviewApi) {
  api.addPanel({
    id: THREAD,
    component: 'thread',
    tabComponent: 'fixed',
    title: 'New chat',
    minimumWidth: THREAD_MIN_WIDTH,
  })
}

/** Restores a saved layout, or reports that it is unusable. */
function restoreLayout(
  api: DockviewApi,
  dock: Parameters<DockviewApi['fromJSON']>[0],
) {
  try {
    api.fromJSON(dock)
  } catch {
    api.clear()
    return false
  }
  // Code mode renders its own page over the sheet, so a legacy dock panel would mount a duplicate Workbench.
  const ide = api.getPanel('ide')
  if (ide) api.removePanel(ide)
  const code = api.getPanel('code')
  if (code) api.removePanel(code)
  const outputs = api.getPanel(RETIRED_OUTPUTS_PANEL)
  if (outputs) api.removePanel(outputs)
  if (api.getPanel(THREAD)) return true
  api.clear()
  return false
}

/**
 * New artifacts and files join the existing side tabs, else open beside the
 * conversation.
 */
function openSide(
  api: DockviewApi,
  options: {
    id: string
    component: string
    params: Record<string, string>
    title: string
  },
) {
  const existing = api.getPanel(options.id)
  if (existing) {
    existing.api.setActive()
    return
  }
  const sized = { ...options, minimumWidth: 400 }
  const sibling = api.panels.find((panel) => isSidePanel(panel.id))
  if (sibling) {
    api.addPanel({ ...sized, position: { referenceGroup: sibling.group } })
    return
  }
  openBeside(api, sized, THREAD, 0.55)
}
function openArtifact(api: DockviewApi, viewId: string, beside?: string) {
  const { views } = useArtifactView.getState()
  const view = viewOf(views, viewId)
  const artifactId = artifactOfView(views, viewId)
  const { threadId, keep } = view
  const { follow, revision } = viewParams(view)
  const options = {
    id: artifactPanelId(viewId),
    component: 'artifact',
    params: {
      artifactId,
      ...(threadId && { threadId }),
      ...(keep && { keep: 'true' }),
      ...(follow && { follow }),
      ...(revision !== undefined && { revision }),
    },
    title: 'Artifact',
  }
  const sibling = beside && api.getPanel(artifactPanelId(beside))
  if (!sibling || api.getPanel(options.id)) {
    openSide(api, options)
    return
  }
  api.addPanel({
    ...options,
    minimumWidth: 400,
    initialWidth: Math.round(api.width * 0.35),
    position: {
      direction: 'right',
      ...(sibling.api.location.type === 'grid' && {
        referencePanel: sibling.id,
      }),
    },
  })
}

/** Rewrites one artifact panel's recorded view; the layout saves with it. */
function updateArtifactParams(
  api: DockviewApi,
  viewId: string,
  change: (params: ArtifactPanelParams) => ArtifactPanelParams,
) {
  const panel = api.getPanel(artifactPanelId(viewId))
  if (!panel) return
  const current = panel.params as ArtifactPanelParams
  const { keep, threadId, follow, revision, ...rest } = change(current)
  if (
    keep === current.keep &&
    threadId === current.threadId &&
    follow === current.follow &&
    revision === current.revision
  )
    return
  // Dockview merges parameters, so an absent key is written as undefined to remove it.
  panel.api.updateParameters({ ...rest, threadId, keep, follow, revision })
}

function openDelegation(api: DockviewApi, delegationId: string, title: string) {
  openSide(api, {
    id: delegationPanelId(delegationId),
    component: 'delegation',
    params: { delegationId },
    title,
  })
}

function applyAttentionMode(
  api: DockviewApi,
  mode: WorkspaceAttentionMode,
  activeViewId?: string,
  refresh?: () => void,
) {
  refresh?.()
  const thread = api.getPanel(THREAD)
  if (!thread) return
  const artifactPanels = api.panels.filter((panel) =>
    Boolean(artifactViewIdOf(panel.id)),
  )
  const targetPanel =
    (activeViewId ? api.getPanel(artifactPanelId(activeViewId)) : undefined) ??
    artifactPanels[0] ??
    api.panels.find((panel) => isSidePanel(panel.id))

  if (mode === 'compare') {
    if (api.hasMaximizedGroup()) {
      api.exitMaximizedGroup()
    }
    const distinctGroups = new Set(artifactPanels.map((p) => p.group.id))
    if (distinctGroups.size < 2 && targetPanel) {
      const viewId = artifactViewIdOf(targetPanel.id)
      if (viewId) {
        useArtifactView.getState().openBeside(viewId)
      }
    }
    refresh?.()
    return
  }

  if (!targetPanel || targetPanel.group === thread.group || api.width <= 0) {
    return
  }
  if (api.hasMaximizedGroup()) {
    api.exitMaximizedGroup()
  }
  const sideRatio =
    mode === 'instrument_led'
      ? 0.72
      : mode === 'conversation_led'
        ? 0.38
        : 0.5
  const sideWidth = Math.round(api.width * sideRatio)
  targetPanel.group.api.setSize({ width: sideWidth })
  api.layout(api.width, api.height, true)
  refresh?.()
}

function openXanaduDiscussion(
  api: DockviewApi,
  projectId: string,
  request: XanaduDiscussionDockRequest,
) {
  const id = xanaduDiscussionPanelId(request.discussionThreadId)
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
    return
  }
  const options = {
    id,
    component: 'xanadu-discussion',
    params: {
      discussionThreadId: request.discussionThreadId,
      projectId: request.projectId ?? projectId,
      ...(request.parentThreadId && { parentThreadId: request.parentThreadId }),
      ...(request.title && { title: request.title }),
      ...(request.seedBlockId && { seedBlockId: request.seedBlockId }),
    },
    title: request.title || 'Side discussion',
    minimumWidth: 400,
  }
  const sibling = api.panels.find((panel) => isSidePanel(panel.id))
  if (sibling) {
    api.addPanel({ ...options, position: { referenceGroup: sibling.group } })
    return
  }
  openBeside(api, options, THREAD, 0.48)
}
/** Compare's column opens this wide, or at 40% of a dock too narrow for that. */
const COMPARE_WIDTH = 380
/** The conversation keeps this much beside Compare, which otherwise opens over it. */
const CONVERSATION_WIDTH = 480

/**
 * Compare opens in a column of its own, with its own header in place of the
 * tab, and a quiet open leaves the keyboard in the conversation. The column
 * has a set width, so a wide window gives the room to the conversation; a
 * dock with no room for both opens Compare over the conversation as a tab.
 */
function openReviewPanel(
  api: DockviewApi,
  reviewId: string,
  quiet: boolean | undefined,
) {
  const id = reviewPanelId(reviewId)
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
    return
  }
  openBeside(
    api,
    {
      id,
      component: 'review',
      params: { reviewId },
      title: 'Compare',
      minimumWidth: 340,
    },
    THREAD,
    Math.min(0.4, COMPARE_WIDTH / api.width),
    CONVERSATION_WIDTH - THREAD_MIN_WIDTH,
  )
  const panel = api.getPanel(id)
  if (panel && panel.group.panels.length === 1) panel.group.header.hidden = true
  if (quiet) api.getPanel(THREAD)?.api.setActive()
  // Dockview can keep an always-rendered panel at its old width when a column
  // opens mid-frame, until the next layout. Lay out once the frame has settled.
  requestAnimationFrame(() => api.layout(api.width, api.height, true))
}

/** Files belong to the project, so they stay open across conversations. */
function openFile(api: DockviewApi, projectId: string, path: string) {
  openSide(api, {
    id: filePanelId(path),
    component: 'file',
    params: { projectId, path },
    title: path.split('/').at(-1) || path,
  })
}

/**
 * Maximize and restore move groups on springs: a group that changes size
 * grows or shrinks there as a ghost of its surface, and groups that come back
 * into view pop in. dockview brackets the change, so the rects before it are
 * still on screen when the first event fires.
 */
function springMaximize(dock: DockviewApi) {
  let before = new Map<string, DOMRect>()
  return [
    dock.onWillMutateLayout(({ kind }) => {
      if (kind !== 'maximize') return
      before = new Map(
        dock.groups.map((group) => [
          group.id,
          group.element.getBoundingClientRect(),
        ]),
      )
    }),
    dock.onDidMutateLayout(({ kind }) => {
      if (kind !== 'maximize') return
      const was = before
      requestAnimationFrame(() => {
        for (const group of dock.groups) {
          const from = was.get(group.id)
          const to = group.element.getBoundingClientRect()
          if (!from || to.width === 0 || to.height === 0) continue
          if (from.width === 0 || from.height === 0) {
            popIn(group.element, { from: 0.97, ease: 'settle' })
            continue
          }
          if (from.width === to.width && from.height === to.height) continue
          // Every panel beside the conversation draws on the artifact surface.
          const side = group.panels.some((panel) => panel.id !== THREAD)
          flyGhost(from, group.element, {
            className: side ? 'bg-artifact' : 'bg-background',
            ease: 'settle',
          })
        }
      })
    }),
  ]
}
/** Notes join the open note tabs, else open beside the conversation. */
function openNote(api: DockviewApi, documentId: string) {
  const id = `${NOTE}${documentId}`
  const existing = api.getPanel(id)
  if (existing) {
    existing.api.setActive()
    return
  }
  const options = {
    id,
    component: 'note',
    params: { documentId },
    title: 'Note',
    minimumWidth: 360,
  }
  const sibling = api.panels.find((panel) => panel.id.startsWith(NOTE))
  if (sibling) {
    api.addPanel({ ...options, position: { referenceGroup: sibling.group } })
    return
  }
  openBeside(api, options, THREAD, 0.4)
}
/**
 * Desktop dock: the conversation and each open artifact, note and file as dock panels. Panels render always, so moving or hiding one
 * keeps its React state, scroll position and focus target. The layout is saved
 * per project; artifact panels belong to the conversation they came from.
 */
export function DockShell({
  projectId,
  threadId,
}: {
  projectId: string
  /** Routed conversation; undefined for a new chat that has not been saved yet. */
  threadId: string | undefined
}) {
  const [dock, setDock] = useState<DockviewApi>()
  const host = useRef<HTMLDivElement>(null)
  const adaptation = useRef<ReturnType<typeof adaptDock> | null>(null)
  useEffect(() => {
    if (!dock || !host.current) return
    const adapter = adaptDock(dock, host.current, {
      getAttentionMode: () => useXanaduDock.getState().attentionMode,
    })
    adaptation.current = adapter
    return () => {
      adapter.dispose()
      adaptation.current = null
    }
  }, [dock])
  /** Conversation the layout's artifact panels belong to. */
  const layoutThread = useRef<string | undefined>(undefined)
  // A full-screen workbench covers this dock: a review asked for there (its
  // Artifacts panel, its conversation's review card) brings the sheet back
  // beside it so the review can be seen and used.
  const { requestedPlacement } = useWorkbenchPlacement()
  const showSheet = useEffectEvent(() => {
    const shell = useShell.getState()
    const moved = sheetShown(requestedPlacement, shell.lastCompanion)
    if (moved) shell.setWorkbench(moved)
  })

  const onReady = ({ api }: DockviewReadyEvent) => {
    // Restored panels compare their own chat with this one from their first render.
    useArtifactView.setState({ threadId })
    const saved = useShell.getState().layouts[projectId]
    if (saved && restoreLayout(api, saved.dock))
      layoutThread.current = saved.threadId
    else buildDefaultLayout(api)
    setDock(api)
  }

  // Connects the artifact store to this dock and saves every layout change.
  useEffect(() => {
    if (!dock) return
    const save = () => {
      const layout = adaptation.current
        ? adaptation.current.layoutForSave()
        : dock.toJSON()
      if (layout)
        useShell.getState().saveLayout(projectId, {
          threadId: layoutThread.current,
          dock: layout,
        })
    }
    const active = dock.activePanel && artifactViewIdOf(dock.activePanel.id)
    if (active) useArtifactView.getState().focused(active)
    // A restored layout brings each artifact panel's own record of where it came from.
    const restored: Record<string, ArtifactViewState> = {}
    const restoredDiscussions: Record<string, XanaduDiscussionDockRequest> = {}
    for (const panel of dock.panels) {
      const viewId = artifactViewIdOf(panel.id)
      if (viewId)
        restored[viewId] = panelView(panel.params as ArtifactPanelParams, viewId)
      const discussionId = xanaduDiscussionThreadIdOf(panel.id)
      if (discussionId) {
        const p = panel.params as {
          discussionThreadId?: string
          parentThreadId?: string
          projectId?: string
          title?: string
          seedBlockId?: string
        }
        restoredDiscussions[discussionId] = {
          discussionThreadId: p.discussionThreadId ?? discussionId,
          parentThreadId: p.parentThreadId,
          projectId: p.projectId ?? projectId,
          title: p.title,
          seedBlockId: p.seedBlockId,
        }
      }
    }
    // The layout is the record of this dock's views: views left in memory from another project or
    // an earlier mount do not shadow it.
    useArtifactView.setState({ views: restored })
    useXanaduDock.setState({ openDiscussions: restoredDiscussions })
    // Following and the chosen revision are saved on each panel, so a reload restores them.
    const unsubscribe = useArtifactView.subscribe((state, previous) => {
      if (state.views === previous.views) return
      for (const [viewId, view] of Object.entries(state.views)) {
        const before = previous.views[viewId]
        if (before?.follow === view.follow && before.revision === view.revision)
          continue
        updateArtifactParams(dock, viewId, (params) => ({
          ...params,
          ...viewParams(view),
        }))
      }
    })
    useArtifactView.setState({
      dock: {
        kept: (viewId, keep) =>
          updateArtifactParams(dock, viewId, (params) => ({
            ...params,
            keep: keep ? 'true' : undefined,
          })),
        open: (viewId, beside) => openArtifact(dock, viewId, beside),
        expand: (viewId) => {
          openArtifact(dock, viewId)
          dock.getPanel(artifactPanelId(viewId))?.api.maximize()
        },
        close: (viewId) => {
          const panel = dock.getPanel(artifactPanelId(viewId))
          if (panel) dock.removePanel(panel)
          else useArtifactView.getState().closed(viewId)
        },
      },
    })
    useNoteView.setState({
      dock: { open: (documentId) => openNote(dock, documentId) },
    })
    useWorkspaceFileView.setState({
      dock: {
        open: (file, replacing) =>
          openWorkspaceFilePanel(dock, file, THREAD, replacing),
      },
    })
    useFileDock.setState({ open: (path) => openFile(dock, projectId, path) })
    useDelegationDock.setState({
      open: (delegationId, title) => openDelegation(dock, delegationId, title),
    })
    useXanaduDock.setState({
      dock: {
        openDiscussionBeside: (request) =>
          openXanaduDiscussion(dock, projectId, request),
        closeDiscussion: (discussionThreadId) => {
          const panel = dock.getPanel(
            xanaduDiscussionPanelId(discussionThreadId),
          )
          if (panel) dock.removePanel(panel)
        },
        setAttentionMode: (mode, activeViewId) =>
          applyAttentionMode(
            dock,
            mode,
            activeViewId,
            () => adaptation.current?.refresh(),
          ),
      },
    })
    useReviewDock.setState({
      open: (reviewId, options) => {
        // A quiet open is the dock noticing a new review, not someone asking.
        if (!options?.quiet) showSheet()
        openReviewPanel(dock, reviewId, options?.quiet)
      },
      close: (reviewId) => {
        const panel = dock.getPanel(reviewPanelId(reviewId))
        if (panel) dock.removePanel(panel)
      },
    })
    const listeners = [
      dock.onDidActivePanelChange(({ panel }) => {
        const viewId = panel && artifactViewIdOf(panel.id)
        if (viewId) useArtifactView.getState().focused(viewId)
      }),
      dock.onDidRemovePanel((panel) => {
        const viewId = artifactViewIdOf(panel.id)
        if (viewId) useArtifactView.getState().closed(viewId)
        const discussionId = xanaduDiscussionThreadIdOf(panel.id)
        if (discussionId) useXanaduDock.getState().recordClosed(discussionId)
      }),
      dock.onDidLayoutChange(save),
      { dispose: followFront(dock) },
      ...springMaximize(dock),
    ]
    return () => {
      unsubscribe()
      for (const listener of listeners) listener.dispose()
      useArtifactView.setState({ dock: undefined })
      useNoteView.setState({ dock: undefined })
      useWorkspaceFileView.setState({ dock: undefined })
      useFileDock.setState({ open: undefined })
      useDelegationDock.setState({ open: undefined })
      useXanaduDock.setState({ dock: undefined })
      useReviewDock.setState({ open: undefined, close: undefined })
    }
  }, [dock, projectId])

  // A different conversation starts without the previous one's artifacts and delegations, but an
  // artifact the person kept open stays, still reading from its own conversation (AR-07). A new
  // chat gaining its first id is the same conversation, so it keeps them all.
  useEffect(() => {
    if (!dock) return
    if (layoutThread.current === threadId) {
      useArtifactView.setState({ threadId })
      return
    }
    const previous = layoutThread.current
    layoutThread.current = threadId
    if (previous !== undefined) {
      const { views } = useArtifactView.getState()
      for (const panel of dock.panels) {
        const viewId = artifactViewIdOf(panel.id)
        if (
          viewId
            ? !viewOf(views, viewId).keep
            : isDelegationPanel(panel.id) || isReviewPanel(panel.id)
        )
          dock.removePanel(panel)
      }
      useArtifactView.getState().changedChat(threadId)
    } else {
      // The same chat gaining its id, or a first chat: panels learn their id from what they show.
      useArtifactView.setState({ threadId })
    }
    const layout = adaptation.current
      ? adaptation.current.layoutForSave()
      : dock.toJSON()
    if (layout)
      useShell.getState().saveLayout(projectId, {
        threadId,
        dock: layout,
      })
  }, [dock, threadId, projectId])

  // Keep always-rendered Dockview panels synchronized when a sibling column
  // (such as `CustomizeInspectorHost` or a docked cabinet) resizes `host` without a window resize.
  useEffect(() => {
    const el = host.current
    if (!dock || !el || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const syncLayout = () => {
      frame = 0
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        const dv = el.querySelector<HTMLElement>('.dv-dockview')
        if (dv) {
          dv.style.width = `${el.clientWidth}px`
          dv.style.height = `${el.clientHeight}px`
        }
        dock.layout(el.clientWidth, el.clientHeight, true)
        document.dispatchEvent(new Event('theorem-appearance-reflow'))
      }
    }
    const ro = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(syncLayout)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [dock])

  return (
    <div
      ref={host}
      data-appearance-part="dock"
      className="h-full min-w-0 overflow-hidden"
    >
      <DockviewReact
        className="h-full w-full"
        theme={theme}
        components={components}
        tabComponents={tabComponents}
        rightHeaderActionsComponent={GroupActions}
        defaultRenderer="always"
        floatingGroupBounds="boundedWithinViewport"
        getTabContextMenuItems={({ panel, api }) => {
          // The built-in float opens at 300px, narrower than these panels' minimums.
          const float = {
            label: 'Float',
            action: () =>
              api.addFloatingGroup(panel, { width: 480, height: 560 }),
          }
          return panel.id === THREAD
            ? ['maximize', float]
            : ['maximize', float, 'separator', 'close']
        }}
        onReady={onReady}
      />
    </div>
  )
}
