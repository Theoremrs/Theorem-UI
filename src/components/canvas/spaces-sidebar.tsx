// Unified Spaces sidebar matching the consolidated data model:
//   Spaces (durable spatial organization) -> canvases and legacy boards in each Space
//   + Canvases (free / ungrouped canvases below Spaces)
//   + Session graphs
// Canvas rows come from components/patch/patch-sidebar-rows. Earlier program
// canvases are retired and are not listed.
// Uses `@dnd-kit/core` so canvases can be dragged into any Space or back out
// to Free canvases. Its top is the chat sidebar's: the search row with its two
// icon actions (ThreadSearch, here over canvases), then the context header for
// what is open (the canvas, or the Space). The GPU control is at the sidebar's
// foot (shell/sidebar-foot).
import { ContextMenu } from '@base-ui/react/context-menu'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { FolderPlus, SquarePen } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ThreadSearch,
  matchSearchQuery,
} from '@/components/assistant-ui/elements/thread-search'
import type { SearchableThread } from '@/components/assistant-ui/elements/thread-search'
import { Icon } from '@/components/icons'
import { NewProjectDialog } from '@/components/organize/new-project-dialog'
import { TREE_TICK } from '@/components/organize/thread-row'
import { MenuItem, MenuPopup, MenuSeparator } from '@/components/coss/menu'
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/coss/sidebar'
import {
  FilesystemItem,
  FilesystemMarks,
} from '@/components/ui/filesystem-item'
import { ContextHeader } from '@/components/shell/context-header'
import type { ContextModel } from '@/components/shell/context-header'
import { useActiveProject } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { CanvasContextHeader } from '@/components/patch/canvas-context'
import {
  PatchRow,
  projectOfPatch,
  usePatchActions,
  usePatchList,
} from '@/components/patch/patch-sidebar-rows'
import type { PatchDragPayload } from '@/components/patch/patch-sidebar-rows'
import { useNewCanvas } from '@/components/patch/patch-surface'
import { useOpenCanvas } from '@/lib/patch/open-canvas'
import type { PatchSummary } from '@/lib/patch/types'
import { ToolError } from '@/components/program/section'
import {
  captureSavedCanvasMutation,
  listSavedCanvases,
  mutateCanvasLifecycle,
  savedCanvasesKey,
} from '@/lib/canvas/scoped-views'
import type { SavedCanvasSummary } from '@/lib/canvas/scoped-views'
import { listPrograms, listSessionGraphs, programKeys } from '@/lib/program/api'
import type { SessionGraphSummary } from '@/lib/program/api'
import { useOrganization } from '@/lib/theorem/organization'
import { scopeParam } from '@/lib/theorem/sessions'
import { spaceIdFor } from '@/lib/theorem/spaces'
import type { Theorem } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { SpaceNotes } from './space-notes'
import { useCanvasView } from './canvas-view'

/** A row being dragged: a canvas on the creative engine. */
type DraggedRow = PatchDragPayload

type SpaceDropPayload = {
  projectId: string | undefined
}

const dropHighlight = 'rounded-lg bg-selected/55 outline-1 outline-focus'

function cancelReleaseClick() {
  const cancel = (event: Event) => event.preventDefault()
  window.addEventListener('click', cancel, { capture: true, once: true })
  setTimeout(
    () => window.removeEventListener('click', cancel, { capture: true }),
    50,
  )
}

function useSpaceOpen(key: string, fallback: boolean) {
  const open = useShell((s) => s.organizeOpen[key] ?? fallback)
  const set = useShell((s) => s.setOrganizeOpen)
  return [open, (next: boolean) => set(key, next)] as const
}

function LegacyBoardRow({
  canvas,
  projectId,
  active,
  nested,
  onDuplicate,
  onArchive,
}: {
  canvas: SavedCanvasSummary
  projectId: string | undefined
  active: boolean
  nested?: boolean
  onDuplicate: (canvas: SavedCanvasSummary) => void
  onArchive: (canvas: SavedCanvasSummary) => void
}) {
  const linkEl = (
    <Link
      to="/spaces"
      search={
        projectId
          ? { canvas: canvas.id, space: projectId }
          : { canvas: canvas.id }
      }
      onClick={() => {
        if (projectId) useShell.getState().setProjectId(projectId)
        useCanvasView
          .getState()
          .switchTo({ spaceId: canvas.id, title: canvas.title })
      }}
    />
  )

  const content = (
    <>
      <Icon.Canvas className="size-3.5 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate">{canvas.title}</span>
    </>
  )

  const menu = (
    <MenuPopup anchor={undefined} className="min-w-44">
      <MenuItem onClick={() => onDuplicate(canvas)}>
        <Icon.Copy className="size-4" />
        Duplicate
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        className="text-destructive focus:text-destructive"
        onClick={() => onArchive(canvas)}
      >
        <Icon.Delete className="size-4" />
        Archive
      </MenuItem>
    </MenuPopup>
  )

  if (nested) {
    return (
      <SidebarMenuSubItem className={TREE_TICK}>
        <ContextMenu.Root>
          <ContextMenu.Trigger
            render={
              <SidebarMenuSubButton
                data-appearance-recipe="ui.label"
                isActive={active}
                className="w-full translate-x-0 gap-1.5 data-[active=true]:bg-selected"
                render={linkEl}
              />
            }
          >
            {content}
          </ContextMenu.Trigger>
          {menu}
        </ContextMenu.Root>
      </SidebarMenuSubItem>
    )
  }

  return (
    <SidebarMenuItem>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={
            <SidebarMenuButton
              data-appearance-recipe="ui.label"
              isActive={active}
              className="w-full gap-1.5 data-[active=true]:bg-selected"
              render={linkEl}
            />
          }
        >
          {content}
        </ContextMenu.Trigger>
        {menu}
      </ContextMenu.Root>
    </SidebarMenuItem>
  )
}

function SpaceGroupRow({
  project,
  allSpaces,
  isDefaultSpace,
  patches,
  activePatchId,
  spatialCanvases,
  activeCanvasId,
  onNewCanvas,
  onDuplicateBoard,
  onArchiveBoard,
  creatingCanvas,
  dragging,
}: {
  project: Theorem.Project
  allSpaces: readonly Theorem.Project[]
  isDefaultSpace: boolean
  patches: readonly PatchSummary[]
  activePatchId: string | undefined
  spatialCanvases: readonly SavedCanvasSummary[]
  activeCanvasId: string | undefined
  onNewCanvas: (projectId: string) => void
  onDuplicateBoard: (canvas: SavedCanvasSummary) => void
  onArchiveBoard: (canvas: SavedCanvasSummary) => void
  creatingCanvas: boolean
  dragging: DraggedRow | undefined
}) {
  const navigate = useNavigate()
  const rootSpaceId = spaceIdFor(project.projectId)
  const hasActiveChild =
    patches.some((p) => p.id === activePatchId) ||
    spatialCanvases.some((c) => c.id === activeCanvasId) ||
    activeCanvasId === rootSpaceId

  const [storedOpen, setOpen] = useSpaceOpen(
    `space-tree:${project.projectId}`,
    isDefaultSpace || patches.length > 0,
  )
  const open = storedOpen || hasActiveChild
  const subtree = `space-tree-${project.projectId}`
  const totalCount = patches.length + spatialCanvases.length

  const { setNodeRef, isOver } = useDroppable({
    id: `space-drop:${project.projectId}`,
    data: { projectId: project.projectId } satisfies SpaceDropPayload,
  })
  const canAccept = Boolean(
    dragging && dragging.fromProjectId !== project.projectId,
  )

  return (
    <SidebarMenuItem
      ref={setNodeRef}
      className={cn('group/space', isOver && canAccept && dropHighlight)}
    >
      <FilesystemItem
        open={open}
        row={
          <>
            <ContextMenu.Root>
              <ContextMenu.Trigger
                render={
                  <SidebarMenuButton
                    data-appearance-recipe="ui.label"
                    className="relative z-[1] ps-8 pe-8 hover:bg-hover"
                    render={
                      <button
                        type="button"
                        onClick={() => {
                          useShell.getState().setProjectId(project.projectId)
                          setOpen(!open)
                        }}
                      />
                    }
                  />
                }
              >
                <span className="min-w-0 flex-1 truncate text-start font-medium">
                  {project.title}
                </span>
                {totalCount > 0 && (
                  <span className="shrink-0 text-[11px] text-ink-faint tabular-nums group-hover/space:opacity-0">
                    {totalCount}
                  </span>
                )}
              </ContextMenu.Trigger>
              <MenuPopup anchor={undefined} className="min-w-48">
                <MenuItem onClick={() => onNewCanvas(project.projectId)}>
                  <Icon.AddNode className="size-4" />
                  New canvas in Space
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  onClick={() => {
                    useShell.getState().setProjectId(project.projectId)
                    useCanvasView.getState().backTo(-1)
                    void navigate({
                      to: '/spaces',
                      search: { canvas: rootSpaceId, space: project.projectId },
                    })
                  }}
                >
                  <Icon.Canvas className="size-4" />
                  Open legacy board
                </MenuItem>
                <MenuItem
                  onClick={() =>
                    void navigate({
                      to: '/spaces',
                      search: {
                        sessions: scopeParam({
                          kind: 'project',
                          projectId: project.projectId,
                        }),
                        space: project.projectId,
                      },
                    })
                  }
                >
                  <Icon.Graph className="size-4" />
                  Open session graph
                </MenuItem>
              </MenuPopup>
            </ContextMenu.Root>

            <button
              type="button"
              aria-expanded={open}
              aria-controls={subtree}
              aria-label={`${open ? 'Hide' : 'Show'} canvases in ${project.title}`}
              onClick={() => setOpen(!open)}
              className="absolute start-1.5 top-1 z-[2] flex size-6 items-center justify-center rounded-md outline-none hover:bg-selected focus-visible:outline-2 focus-visible:outline-focus"
            >
              <FilesystemMarks folder open={open} chevron={false} />
            </button>

            <SidebarMenuAction
              aria-label={`New canvas in ${project.title}`}
              title={`New canvas in ${project.title}`}
              disabled={creatingCanvas}
              className="top-0.5 text-ink-muted transition-opacity hover:bg-selected hover:text-ink focus-visible:opacity-100 group-hover/space:opacity-100 md:opacity-0 pointer-coarse:opacity-100"
              onClick={() => onNewCanvas(project.projectId)}
            >
              <Icon.Add className="size-3.5" />
            </SidebarMenuAction>
          </>
        }
      >
        <SidebarMenuSub
          id={subtree}
          className="ms-4 me-0 gap-px border-l-0 pe-0"
        >
          {patches.map((summary) => (
            <PatchRow
              key={summary.id}
              summary={summary}
              owningProjectId={project.projectId}
              allSpaces={allSpaces}
              active={activePatchId === summary.id}
              nested
            />
          ))}

          {spatialCanvases.map((canvas) => (
            <LegacyBoardRow
              key={canvas.id}
              canvas={canvas}
              projectId={project.projectId}
              active={activeCanvasId === canvas.id}
              nested
              onDuplicate={onDuplicateBoard}
              onArchive={onArchiveBoard}
            />
          ))}

          {totalCount === 0 && (
            <SidebarMenuSubItem className={TREE_TICK}>
              <SidebarMenuSubButton
                data-appearance-recipe="ui.label"
                className="w-full translate-x-0 gap-1.5 text-ink-muted hover:text-ink"
                render={
                  <button
                    type="button"
                    disabled={creatingCanvas}
                    onClick={() => onNewCanvas(project.projectId)}
                  />
                }
              >
                <Icon.Add className="size-3.5 shrink-0" />
                <span>Add canvas</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          )}
        </SidebarMenuSub>
      </FilesystemItem>
    </SidebarMenuItem>
  )
}

function FreeCanvasesSection({
  freePatches,
  activePatchId,
  freeBoards,
  allSpaces,
  activeCanvasId,
  onDuplicateBoard,
  onArchiveBoard,
  dragging,
}: {
  freePatches: readonly PatchSummary[]
  activePatchId: string | undefined
  freeBoards: readonly SavedCanvasSummary[]
  allSpaces: readonly Theorem.Project[]
  activeCanvasId: string | undefined
  onDuplicateBoard: (canvas: SavedCanvasSummary) => void
  onArchiveBoard: (canvas: SavedCanvasSummary) => void
  dragging: DraggedRow | undefined
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: 'free-canvases-drop',
    data: { projectId: undefined } satisfies SpaceDropPayload,
  })
  const canAccept = Boolean(dragging && dragging.fromProjectId !== undefined)
  const hasItems = freePatches.length > 0 || freeBoards.length > 0
  if (!hasItems && !canAccept) return null

  return (
    <SidebarGroup
      ref={setNodeRef}
      className={cn('p-0 pt-2', isOver && canAccept && dropHighlight)}
    >
      <SidebarGroupLabel data-appearance-recipe="ui.section" className="px-2">
        Canvases
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-px">
          {freePatches.map((summary) => (
            <PatchRow
              key={summary.id}
              summary={summary}
              owningProjectId={undefined}
              allSpaces={allSpaces}
              active={activePatchId === summary.id}
            />
          ))}
          {freeBoards.map((canvas) => (
            <LegacyBoardRow
              key={canvas.id}
              canvas={canvas}
              projectId={undefined}
              active={activeCanvasId === canvas.id}
              onDuplicate={onDuplicateBoard}
              onArchive={onArchiveBoard}
            />
          ))}
          {!hasItems && canAccept && (
            <li className="px-2 py-2 text-xs text-ink-muted">
              Drop here to make canvas free
            </li>
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

/** Media graphs open in the editor (?mediaGraph=); a ?program= link still opens read-only. */
function SavedProgramsGroup() {
  const search = useSearch({ strict: false })
  const graphs = useQuery({
    queryKey: programKeys.list(),
    queryFn: listPrograms,
  })
  return (
    <SidebarGroup className="p-0 pt-2">
      <SidebarGroupLabel data-appearance-recipe="ui.section" className="px-2">
        Saved graphs
      </SidebarGroupLabel>
      <SidebarGroupAction
        aria-label="New media graph"
        title="New media graph"
        className="top-3 right-1"
        render={
          <Link
            to="/spaces"
            search={{
              mediaGraph: 'new',
              ...(search.space ? { space: search.space } : {}),
            }}
          />
        }
      >
        <Icon.Add className="size-3.5" />
      </SidebarGroupAction>
      <SidebarGroupContent>
        <ToolError error={graphs.error} />
        <SidebarMenu>
          {graphs.data?.map((graph) => (
            <SidebarMenuItem key={graph.node_id}>
              <SidebarMenuButton
                className="data-[active=true]:bg-selected"
                isActive={
                  search.mediaGraph === graph.node_id ||
                  search.program === graph.node_id
                }
                render={
                  <Link to="/spaces" search={{ program: graph.node_id }} />
                }
              >
                <span className="truncate">{graph.name}</span>
              </SidebarMenuButton>
              <SidebarMenuAction
                aria-label={`Edit ${graph.name}`}
                title="Edit graph"
                render={
                  <Link to="/spaces" search={{ mediaGraph: graph.node_id }} />
                }
              >
                <Icon.Edit className="size-3.5" />
              </SidebarMenuAction>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function SessionGraphsGroup() {
  const search = useSearch({ strict: false })
  const graphs = useQuery({
    queryKey: programKeys.sessionGraphs(),
    queryFn: listSessionGraphs,
  })
  const { data: organization } = useOrganization()
  const describe = (graph: SessionGraphSummary) => {
    if (graph.scope.kind === 'project') {
      const title = organization?.projects.find(
        (p) => p.projectId === graph.scope.id,
      )?.title
      return title ? `Space · ${title}` : 'Space graph'
    }
    const title = organization?.threads.find(
      (t) => t.threadId === graph.scope.id,
    )?.title
    return title ? `Tree · ${title}` : 'Session tree'
  }
  if (!graphs.error && !graphs.data?.length) return null
  return (
    <SidebarGroup className="p-0 pt-2">
      <SidebarGroupLabel data-appearance-recipe="ui.section" className="px-2">
        Session graphs
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <ToolError error={graphs.error} />
        <SidebarMenu>
          {graphs.data?.map((graph) => (
            <SidebarMenuItem key={graph.node_id}>
              <SidebarMenuButton
                size="lg"
                className="data-[active=true]:bg-selected"
                isActive={search.view === graph.node_id}
                render={<Link to="/spaces" search={{ view: graph.node_id }} />}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm">{graph.name}</span>
                  <span className="block truncate text-xs font-normal text-ink-faint-sheet">
                    {describe(graph)}
                  </span>
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

const CANVASES = { one: 'canvas', many: 'canvases' }

export function SpacesSidebar() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const search = useSearch({ strict: false })
  const {
    projects: rawProjects,
    project: activeProject,
    isPending: loadingProjects,
  } = useActiveProject()
  const { data: organization } = useOrganization()
  // Exclude system Chats inbox from Spaces so users only see real Spaces.
  const spaces = useMemo(() => {
    const inboxIds = new Set(
      (organization?.projects ?? [])
        .filter((p) => p.isInbox)
        .map((p) => p.projectId),
    )
    return rawProjects.filter(
      (p) =>
        !inboxIds.has(p.projectId) && !(p as { isInbox?: boolean }).isInbox,
    )
  }, [rawProjects, organization?.projects])
  const [creatingSpace, setCreatingSpace] = useState(false)
  const [dragging, setDragging] = useState<DraggedRow>()
  const [query, setQuery] = useState('')
  const [activeHit, setActiveHit] = useState('')
  const searching = query.trim() !== ''
  const openCanvas = useOpenCanvas((state) => state.store)
  const canvasTools = useOpenCanvas((state) => state.tools)

  const savedCanvasesQuery = useQuery({
    queryKey: savedCanvasesKey(false),
    queryFn: () => listSavedCanvases({ includeArchived: false }),
    retry: false,
  })

  const patchesQuery = usePatchList()
  const patchActions = usePatchActions()
  const newCanvas = useNewCanvas()

  const mounted = useRef(false)
  const duplicateSequence = useRef(0)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  type SavedBoardIntent = {
    canvas: SavedCanvasSummary
    authority: ReturnType<typeof captureSavedCanvasMutation>
  }

  const duplicateBoard = useMutation({
    mutationFn: ({ canvas, authority }: SavedBoardIntent & { sequence: number }) =>
      mutateCanvasLifecycle({
        spaceId: canvas.id,
        action: 'duplicate',
        revision: canvas.revision,
        authority,
        body: {
          title: `${canvas.title} (Copy)`,
          mode: 'shared_references',
        },
      }),
    onSuccess: async (created, { authority, sequence }) => {
      const scope = await authority
      if (!mounted.current || !scope?.isCurrent()) return
      void queryClient.invalidateQueries({ queryKey: savedCanvasesKey(false) })
      if (sequence !== duplicateSequence.current) return
      useCanvasView
        .getState()
        .switchTo({ spaceId: created.id, title: created.title })
      void navigate({
        to: '/spaces',
        search: { canvas: created.id },
      })
    },
  })

  const archiveBoard = useMutation({
    mutationFn: ({ canvas, authority }: SavedBoardIntent) =>
      mutateCanvasLifecycle({
        spaceId: canvas.id,
        action: 'archive',
        revision: canvas.revision,
        authority,
      }),
    onSuccess: async (_, { authority }) => {
      const scope = await authority
      if (mounted.current && scope?.isCurrent()) {
        void queryClient.invalidateQueries({ queryKey: savedCanvasesKey(false) })
      }
    },
  })

  const duplicateSavedBoard = (canvas: SavedCanvasSummary) =>
    duplicateBoard.mutate({
      canvas,
      authority: captureSavedCanvasMutation(),
      sequence: ++duplicateSequence.current,
    })
  const archiveSavedBoard = (canvas: SavedCanvasSummary) =>
    archiveBoard.mutate({ canvas, authority: captureSavedCanvasMutation() })

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )

  const defaultSpaceId =
    spaces.find((p) => p.projectId === activeProject?.projectId)?.projectId ??
    spaces[0]?.projectId

  const grouped = useMemo(() => {
    const spaceIds = new Set(spaces.map((p) => p.projectId))
    const freeBoards: SavedCanvasSummary[] = []
    const boardsBySpace = new Map<string, SavedCanvasSummary[]>()

    for (const s of spaces) {
      boardsBySpace.set(s.projectId, [])
    }

    for (const canvas of savedCanvasesQuery.data ?? []) {
      if (canvas.role === 'project') continue
      let targetSpaceId =
        canvas.projectId && spaceIds.has(canvas.projectId)
          ? canvas.projectId
          : undefined
      if (!targetSpaceId && canvas.parent?.startsWith('space:project:')) {
        const extracted = canvas.parent.slice('space:project:'.length)
        if (spaceIds.has(extracted)) targetSpaceId = extracted
      }
      if (targetSpaceId) {
        boardsBySpace.get(targetSpaceId)?.push(canvas)
      } else {
        freeBoards.push(canvas)
      }
    }

    const freePatches: PatchSummary[] = []
    const patchesBySpace = new Map<string, PatchSummary[]>()
    for (const summary of patchesQuery.data ?? []) {
      const owner = projectOfPatch(summary, spaceIds)
      if (owner) {
        const list = patchesBySpace.get(owner) ?? []
        list.push(summary)
        patchesBySpace.set(owner, list)
      } else {
        freePatches.push(summary)
      }
    }

    return {
      freePatches,
      patchesBySpace,
      freeBoards,
      boardsBySpace,
    }
  }, [spaces, savedCanvasesQuery.data, patchesQuery.data])

  const handleNewFreeCanvas = () => {
    newCanvas.mutate({})
  }

  const handleNewSpaceCanvas = (projectId: string) => {
    useShell.getState().setProjectId(projectId)
    useShell.getState().setOrganizeOpen(`space-tree:${projectId}`, true)
    newCanvas.mutate({ projectId })
  }

  const handleDragStart = ({ active }: DragStartEvent) => {
    const payload = active.data.current as DraggedRow | undefined
    if (payload) setDragging(payload)
  }

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(undefined)
    cancelReleaseClick()
    if (!over) return
    const payload = active.data.current as DraggedRow | undefined
    const target = over.data.current as SpaceDropPayload | undefined
    if (!payload || !target) return
    if (payload.fromProjectId === target.projectId) return
    if (target.projectId) {
      useShell
        .getState()
        .setOrganizeOpen(`space-tree:${target.projectId}`, true)
    }
    patchActions.move.mutate({
      patchId: payload.patchId,
      projectId: target.projectId,
    })
  }

  const handleDragCancel = () => {
    setDragging(undefined)
    cancelReleaseClick()
  }

  const viewingLegacyBoard = Boolean(search.canvas)

  // Every canvas, newest first, for the search row.
  const spaceTitles = useMemo(
    () => new Map(spaces.map((space) => [space.projectId, space.title])),
    [spaces],
  )
  const spaceIds = useMemo(() => new Set(spaceTitles.keys()), [spaceTitles])
  const hits = useMemo(
    () =>
      [...(patchesQuery.data ?? [])]
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map((summary): SearchableThread => {
          const owner = projectOfPatch(summary, spaceIds)
          return {
            id: summary.id,
            title: summary.title || 'Untitled canvas',
            group: (owner && spaceTitles.get(owner)) || 'No Space',
            preview: '',
          }
        }),
    [patchesQuery.data, spaceIds, spaceTitles],
  )
  const matches = hits.filter((hit) => matchSearchQuery(hit, query))
  const activeId = matches.some((hit) => hit.id === activeHit)
    ? activeHit
    : (matches[0]?.id ?? '')
  const openHit = (patchId: string) => {
    const summary = patchesQuery.data?.find((found) => found.id === patchId)
    const owner = summary ? projectOfPatch(summary, spaceIds) : undefined
    if (owner) useShell.getState().setProjectId(owner)
    setQuery('')
    void navigate({
      to: '/spaces',
      search: { patch: patchId, ...(owner ? { space: owner } : {}) },
    })
  }

  // What the header shows when no canvas is open: the Space, or a board in it.
  const openSummary = patchesQuery.data?.find(
    (found) => found.id === search.patch,
  )
  const openOwner = openSummary
    ? projectOfPatch(openSummary, spaceIds)
    : undefined
  const shownSpace = spaces.find(
    (space) => space.projectId === (search.space ?? activeProject?.projectId),
  )
  const board = search.canvas
    ? savedCanvasesQuery.data?.find((found) => found.id === search.canvas)
    : undefined
  const iconAction =
    'text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-focus flex size-7 shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-2 disabled:opacity-50 pointer-coarse:size-11'
  const placeModel: ContextModel = board
    ? {
        kind: 'Board',
        title: board.title,
        untitled: 'Untitled board',
        mark: <Icon.Canvas className="size-[18px] text-ink-muted" />,
        facts: shownSpace
          ? [{ label: 'Space', value: shownSpace.title }]
          : undefined,
      }
    : {
        kind: shownSpace ? 'Space' : 'Spaces',
        title: shownSpace?.title ?? 'All canvases',
        mark: <Icon.Canvas className="size-[18px] text-ink-muted" />,
        facts: [
          {
            label: 'Canvases',
            value: shownSpace
              ? (grouped.patchesBySpace.get(shownSpace.projectId)?.length ?? 0)
              : grouped.freePatches.length,
          },
          {
            label: 'Boards',
            value: shownSpace
              ? (grouped.boardsBySpace.get(shownSpace.projectId)?.length ?? 0)
              : grouped.freeBoards.length,
          },
          { label: 'Spaces', value: spaces.length },
        ],
        actions: [
          {
            label: newCanvas.isPending ? 'Creating…' : 'New canvas',
            primary: true,
            disabled: newCanvas.isPending,
            title: shownSpace
              ? `Start a canvas in ${shownSpace.title}`
              : 'Start a canvas',
            onAct: () =>
              shownSpace
                ? handleNewSpaceCanvas(shownSpace.projectId)
                : handleNewFreeCanvas(),
          },
        ],
      }

  return (
    <div data-slot="spaces-sidebar" className="flex h-full min-h-0 flex-col">
      {/* The chat sidebar's top: search with two icon actions beside it. */}
      <div
        className={cn(
          'flex shrink-0 flex-col px-1.5 pt-2 pb-1',
          searching && 'min-h-0 flex-1',
        )}
      >
        <ThreadSearch
          threads={hits}
          query={query}
          onQueryChange={setQuery}
          activeId={activeId}
          onActiveChange={setActiveHit}
          onSelect={openHit}
          placeholder="Search"
          noun={CANVASES}
          listWhenEmpty={false}
          data-sidebar-search=""
          adjacentAction={
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                aria-label="New space"
                title="New space"
                onClick={() => setCreatingSpace(true)}
                className={iconAction}
              >
                <FolderPlus aria-hidden="true" className="size-4" />
              </button>
              <button
                type="button"
                data-slot="sidebar-new-canvas"
                aria-label="New canvas"
                title="New canvas"
                disabled={newCanvas.isPending}
                onClick={handleNewFreeCanvas}
                className={iconAction}
              >
                <SquarePen aria-hidden="true" className="size-4" />
              </button>
            </div>
          }
          className={cn(
            'max-w-none gap-1 rounded-none border-0 bg-transparent p-0 dark:bg-transparent',
            searching && 'min-h-0 flex-1',
          )}
          fieldClassName="min-h-8 rounded-md border-0 bg-transparent px-2 py-0 ring-0 hover:bg-hover/60 has-focus-visible:bg-raised/70 has-focus-visible:ring-1 has-focus-visible:ring-separator dark:bg-transparent pointer-coarse:min-h-11"
          listClassName="min-h-0 flex-1 overflow-y-auto pt-1"
        />
      </div>

      {/* What is open: the canvas while one is, otherwise the Space. It reads the
          canvas, not what is selected on it. */}
      <div hidden={searching} className="shrink-0 pt-0.5">
        {openCanvas ? (
          <CanvasContextHeader
            store={openCanvas}
            tools={canvasTools}
            space={
              openOwner
                ? {
                    projectId: openOwner,
                    title: spaceTitles.get(openOwner) ?? 'Space',
                  }
                : undefined
            }
          />
        ) : (
          <ContextHeader model={placeModel} />
        )}
      </div>

      <SidebarContent
        hidden={searching}
        role="navigation"
        aria-label="Spaces and canvases"
        className="min-h-0 flex-1 gap-0 overflow-y-auto px-1.5 pb-3 [overscroll-behavior:contain] [scrollbar-gutter:stable]"
      >
        <ToolError
          error={
            patchesQuery.error ??
            patchActions.error ??
            newCanvas.error ??
            duplicateBoard.error ??
            archiveBoard.error
          }
        />

        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div className="flex flex-1 flex-col pt-1.5">
            {/* 1. Spaces FIRST (durable spatial organization) */}
            <SidebarGroup className="p-0">
              <SidebarGroupLabel
                data-appearance-recipe="ui.section"
                className="px-2"
              >
                Spaces
              </SidebarGroupLabel>
              <SidebarGroupAction
                aria-label="New space"
                title="New space"
                className="top-1 right-1"
                onClick={() => setCreatingSpace(true)}
              >
                <Icon.Add className="size-3.5" />
              </SidebarGroupAction>
              <SidebarGroupContent>
                <SidebarMenu className="gap-px">
                  {(loadingProjects || patchesQuery.isPending) &&
                    spaces.length === 0 && (
                      <>
                        <SidebarMenuSkeleton />
                        <SidebarMenuSkeleton />
                      </>
                    )}
                  {spaces.map((space) => (
                    <SpaceGroupRow
                      key={space.projectId}
                      project={space}
                      allSpaces={spaces}
                      isDefaultSpace={space.projectId === defaultSpaceId}
                      patches={
                        grouped.patchesBySpace.get(space.projectId) ?? []
                      }
                      activePatchId={search.patch}
                      spatialCanvases={
                        grouped.boardsBySpace.get(space.projectId) ?? []
                      }
                      activeCanvasId={search.canvas}
                      onNewCanvas={handleNewSpaceCanvas}
                      onDuplicateBoard={duplicateSavedBoard}
                      onArchiveBoard={archiveSavedBoard}
                      creatingCanvas={newCanvas.isPending}
                      dragging={dragging}
                    />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            {/* 2. Free / ungrouped Canvases BELOW Spaces */}
            <FreeCanvasesSection
              freePatches={grouped.freePatches}
              activePatchId={search.patch}
              freeBoards={grouped.freeBoards}
              allSpaces={spaces}
              activeCanvasId={search.canvas}
              onDuplicateBoard={duplicateSavedBoard}
              onArchiveBoard={archiveSavedBoard}
              dragging={dragging}
            />

            <SessionGraphsGroup />
            <SavedProgramsGroup />
          </div>

          <DragOverlay dropAnimation={null}>
            {dragging && (
              <div className="flex items-center gap-1.5 rounded-lg border border-separator bg-raised/95 px-2.5 py-1.5 text-xs font-medium text-ink shadow-md backdrop-blur-md">
                <Icon.Graph className="size-3.5 text-ink-muted" />
                <span className="max-w-44 truncate">{dragging.name}</span>
              </div>
            )}
          </DragOverlay>
        </DndContext>

        {viewingLegacyBoard && activeProject && (
          <details className="mt-2 px-1 pb-2">
            <summary className="cursor-pointer rounded-md px-1 py-1 text-xs font-medium text-ink-muted select-none hover:bg-hover hover:text-ink">
              Items on this board
            </summary>
            <div className="pt-1">
              <SpaceNotes
                key={activeProject.projectId}
                projectId={activeProject.projectId}
                title={activeProject.title}
              />
            </div>
          </details>
        )}
      </SidebarContent>

      <NewProjectDialog
        kind="space"
        open={creatingSpace}
        onOpenChange={setCreatingSpace}
        onCreated={(projectId) => {
          useShell.getState().setProjectId(projectId)
          handleNewSpaceCanvas(projectId)
        }}
      />
    </div>
  )
}
