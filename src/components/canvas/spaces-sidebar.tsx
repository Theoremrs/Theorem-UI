// Unified Spaces sidebar matching the consolidated data model:
//   Spaces (durable spatial organization) -> Unified computational canvases
//   + Free canvases (ungrouped canvases living independently at top level)
// Mirrors Chat's Projects → Threads rhythm (`components/organize/organized-panel.tsx`),
// lets users create free canvases or canvases inside any Space, move canvases between
// Spaces and Free, search across all canvases, and manage live GPU compute connectivity.
import { ContextMenu } from '@base-ui/react/context-menu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { FolderInput, Sparkles, Unlink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Icon } from '@/components/icons'
import { NewProjectDialog } from '@/components/organize/new-project-dialog'
import { TREE_TICK } from '@/components/organize/thread-row'
import {
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from '@/components/coss/menu'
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
import { Input } from '@/components/coss/input'
import { FilesystemItem, FilesystemMarks } from '@/components/ui/filesystem-item'
import { useActiveProject } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { ComputeMachinePopover } from '@/components/program/compute-machine-popover'
import { useNewGraph } from '@/components/program/new-graph'
import { ToolError } from '@/components/program/section'
import {
  listSavedCanvases,
  mutateCanvasLifecycle,
  savedCanvasesKey,
  type SavedCanvasSummary,
} from '@/lib/canvas/scoped-views'
import {
  listPrograms,
  listSessionGraphs,
  loadProgram,
  programKeys,
  saveProgram,
  type ProgramSummary,
  type SessionGraphSummary,
} from '@/lib/program/api'
import { useProgramDoc } from '@/lib/program/store'
import { useOrganization } from '@/lib/theorem/organization'
import { scopeParam } from '@/lib/theorem/sessions'
import { spaceIdFor } from '@/lib/theorem/spaces'
import type { Theorem } from '@/lib/theorem/client'
import { cn } from '@/lib/utils'
import { SpaceNotes } from './space-notes'
import { useCanvasView } from './canvas-view'

type SpacesSearch = {
  program?: string
  canvas?: string
  space?: string
  view?: string
  sessions?: string
}

function useSpaceOpen(key: string, fallback: boolean) {
  const open = useShell((s) => s.organizeOpen[key] ?? fallback)
  const set = useShell((s) => s.setOrganizeOpen)
  return [open, (next: boolean) => set(key, next)] as const
}

function programHasActivity(
  program: ProgramSummary,
): 'running' | 'error' | null {
  const l = program.liveness
  if (!l) return null
  if ((l.running ?? 0) > 0 || (l.verifying ?? 0) > 0) return 'running'
  if ((l.failed ?? 0) > 0 || (l.refused ?? 0) > 0) return 'error'
  return null
}

function useMoveCanvasToSpace() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      programId,
      projectId,
    }: {
      programId: string
      projectId: string | undefined
    }) => {
      const spaceId = projectId ? spaceIdFor(projectId) : undefined
      // If this canvas is currently open on screen, update it live so autosave writes it cleanly.
      const openDoc = useProgramDoc.getState()
      if (openDoc.nodeId === programId && openDoc.program) {
        openDoc.setSpaceMembership({ projectId, spaceId })
        const updated = useProgramDoc.getState()
        if (updated.program) {
          await saveProgram(
            updated.program,
            { ...updated.layout, nodes: updated.positions },
            programId,
          )
        }
        return
      }
      const loaded = await loadProgram(programId)
      const metadata = { ...loaded.program.metadata }
      if (projectId) metadata.project_id = projectId
      else delete metadata.project_id
      if (spaceId) metadata.space_id = spaceId
      else delete metadata.space_id
      await saveProgram(
        { ...loaded.program, metadata },
        loaded.layout ?? {},
        programId,
      )
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: programKeys.list() })
    },
  })
}

function CanvasProgramRow({
  program,
  owningProjectId,
  allSpaces,
  active,
  nested,
  onMove,
}: {
  program: ProgramSummary
  owningProjectId: string | undefined
  allSpaces: readonly Theorem.Project[]
  active: boolean
  nested?: boolean
  onMove: (programId: string, projectId: string | undefined) => void
}) {
  const navigate = useNavigate()
  const activity = programHasActivity(program)
  const linkSearch = owningProjectId
    ? { program: program.node_id, space: owningProjectId }
    : { program: program.node_id }

  const triggerInner = (
    <>
      <Icon.Graph className="size-3.5 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate">
        {program.name || 'Untitled canvas'}
      </span>
      {activity && (
        <span
          aria-label={activity === 'running' ? 'Running' : 'Error'}
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            activity === 'running'
              ? 'bg-primary animate-pulse'
              : 'bg-destructive',
          )}
        />
      )}
    </>
  )

  const linkEl = (
    <Link
      to="/spaces"
      search={linkSearch}
      onClick={() => {
        if (owningProjectId) useShell.getState().setProjectId(owningProjectId)
      }}
    />
  )

  const menu = (
    <MenuPopup anchor={undefined} className="min-w-48">
      <MenuItem
        onClick={() =>
          void navigate({
            to: '/spaces',
            search: { ...linkSearch, mode: 'split' },
          })
        }
      >
        <Icon.Compare className="size-4" />
        Open in split view
      </MenuItem>
      <MenuItem
        onClick={() =>
          void navigate({
            to: '/spaces',
            search: { ...linkSearch, mode: 'output' },
          })
        }
      >
        <Sparkles className="size-4" />
        Open output view
      </MenuItem>
      <MenuSeparator />
      {allSpaces.length > 0 && (
        <MenuSub>
          <MenuSubTrigger>
            <FolderInput className="size-4" />
            Move to Space
          </MenuSubTrigger>
          <MenuSubPopup className="min-w-44">
            {allSpaces.map((space) => (
              <MenuItem
                key={space.projectId}
                disabled={space.projectId === owningProjectId}
                onClick={() => onMove(program.node_id, space.projectId)}
              >
                <Icon.Spaces className="size-3.5" />
                <span className="truncate">{space.title}</span>
              </MenuItem>
            ))}
          </MenuSubPopup>
        </MenuSub>
      )}
      {owningProjectId && (
        <MenuItem onClick={() => onMove(program.node_id, undefined)}>
          <Unlink className="size-4" />
          Move to Free canvases
        </MenuItem>
      )}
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
            {triggerInner}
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
          {triggerInner}
        </ContextMenu.Trigger>
        {menu}
      </ContextMenu.Root>
    </SidebarMenuItem>
  )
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
        useCanvasView.getState().switchTo({
          spaceId: canvas.id,
          title: canvas.title,
        })
      }}
    />
  )

  const inner = (
    <>
      <Icon.Canvas className="size-3.5 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate">{canvas.title}</span>
    </>
  )

  const menu = (
    <MenuPopup anchor={undefined} className="min-w-44">
      <MenuItem onClick={() => onDuplicate(canvas)}>
        <Icon.Fork className="size-4" />
        Duplicate canvas
      </MenuItem>
      <MenuItem onClick={() => onArchive(canvas)}>
        <Icon.Delete className="size-4" />
        Archive canvas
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
            {inner}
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
          {inner}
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
  programs,
  spatialCanvases,
  activeProgramId,
  activeCanvasId,
  onNewCanvas,
  onMoveCanvas,
  onDuplicateBoard,
  onArchiveBoard,
  creatingCanvas,
}: {
  project: Theorem.Project
  allSpaces: readonly Theorem.Project[]
  isDefaultSpace: boolean
  programs: readonly ProgramSummary[]
  spatialCanvases: readonly SavedCanvasSummary[]
  activeProgramId: string | undefined
  activeCanvasId: string | undefined
  onNewCanvas: (projectId: string) => void
  onMoveCanvas: (programId: string, projectId: string | undefined) => void
  onDuplicateBoard: (canvas: SavedCanvasSummary) => void
  onArchiveBoard: (canvas: SavedCanvasSummary) => void
  creatingCanvas: boolean
}) {
  const navigate = useNavigate()
  const rootSpaceId = spaceIdFor(project.projectId)
  const hasActiveChild =
    programs.some((p) => p.node_id === activeProgramId) ||
    spatialCanvases.some((c) => c.id === activeCanvasId) ||
    activeCanvasId === rootSpaceId

  const [storedOpen, setOpen] = useSpaceOpen(
    `space:${project.projectId}`,
    isDefaultSpace || hasActiveChild || programs.length > 0,
  )
  const open = storedOpen || hasActiveChild
  const subtree = `space-tree-${project.projectId}`
  const totalCount = programs.length + spatialCanvases.length

  return (
    <SidebarMenuItem className="group/space">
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
                  Open legacy Space board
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
          {programs.map((program) => (
            <CanvasProgramRow
              key={program.node_id}
              program={program}
              owningProjectId={project.projectId}
              allSpaces={allSpaces}
              active={activeProgramId === program.node_id}
              nested
              onMove={onMoveCanvas}
            />
          ))}

          {spatialCanvases.map((canvas) => (
            <LegacyBoardRow
              key={canvas.id}
              canvas={canvas}
              projectId={project.projectId}
              active={!activeProgramId && activeCanvasId === canvas.id}
              nested
              onDuplicate={onDuplicateBoard}
              onArchive={onArchiveBoard}
            />
          ))}

          {totalCount === 0 && (
            <SidebarMenuSubItem className="px-2 py-1 text-xs text-ink-faint">
              No canvases yet
            </SidebarMenuSubItem>
          )}
        </SidebarMenuSub>
      </FilesystemItem>
    </SidebarMenuItem>
  )
}

function SessionGraphsGroup() {
  const search = useSearch({ strict: false }) as SpacesSearch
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
    <SidebarGroup>
      <SidebarGroupLabel>Session graphs</SidebarGroupLabel>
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

export function SpacesSidebar() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const search = useSearch({ strict: false }) as SpacesSearch
  const {
    projects,
    project: activeProject,
    isPending: loadingProjects,
  } = useActiveProject()
  const [query, setQuery] = useState('')
  const [creatingSpace, setCreatingSpace] = useState(false)

  const programsQuery = useQuery({
    queryKey: programKeys.list(),
    queryFn: listPrograms,
  })
  const savedCanvasesQuery = useQuery({
    queryKey: savedCanvasesKey(false),
    queryFn: () => listSavedCanvases({ includeArchived: false }),
    retry: false,
  })

  const newGraph = useNewGraph()
  const moveCanvas = useMoveCanvasToSpace()

  const duplicateBoard = useMutation({
    mutationFn: (canvas: SavedCanvasSummary) =>
      mutateCanvasLifecycle({
        spaceId: canvas.id,
        action: 'duplicate',
        revision: canvas.revision,
        body: {
          title: `${canvas.title} (Copy)`,
          mode: 'shared_references',
        },
      }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: savedCanvasesKey(false) })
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
    mutationFn: (canvas: SavedCanvasSummary) =>
      mutateCanvasLifecycle({
        spaceId: canvas.id,
        action: 'archive',
        revision: canvas.revision,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: savedCanvasesKey(false) })
    },
  })

  const needle = query.trim().toLowerCase()
  const defaultProjectId = activeProject?.projectId ?? projects[0]?.projectId

  // Separate Free (ungrouped) canvases from Space-grouped canvases so canvases
  // can belong to a Space OR live freely at top level.
  const grouped = useMemo(() => {
    const projectIds = new Set(projects.map((p) => p.projectId))
    const freePrograms: ProgramSummary[] = []
    const freeBoards: SavedCanvasSummary[] = []
    const programsByProject = new Map<string, ProgramSummary[]>()
    const boardsByProject = new Map<string, SavedCanvasSummary[]>()

    for (const p of projects) {
      programsByProject.set(p.projectId, [])
      boardsByProject.set(p.projectId, [])
    }

    for (const prog of programsQuery.data ?? []) {
      if (
        needle &&
        !prog.name.toLowerCase().includes(needle) &&
        !prog.intent.toLowerCase().includes(needle)
      ) {
        continue
      }
      let targetProjectId =
        prog.project_id && projectIds.has(prog.project_id)
          ? prog.project_id
          : undefined
      if (!targetProjectId && prog.space_id?.startsWith('space:project:')) {
        const extracted = prog.space_id.slice('space:project:'.length)
        if (projectIds.has(extracted)) targetProjectId = extracted
      }
      if (targetProjectId) {
        programsByProject.get(targetProjectId)?.push(prog)
      } else {
        freePrograms.push(prog)
      }
    }

    for (const canvas of savedCanvasesQuery.data ?? []) {
      if (canvas.role === 'project') continue
      if (needle && !canvas.title.toLowerCase().includes(needle)) continue
      let targetProjectId =
        canvas.projectId && projectIds.has(canvas.projectId)
          ? canvas.projectId
          : undefined
      if (!targetProjectId && canvas.parent?.startsWith('space:project:')) {
        const extracted = canvas.parent.slice('space:project:'.length)
        if (projectIds.has(extracted)) targetProjectId = extracted
      }
      if (targetProjectId) {
        boardsByProject.get(targetProjectId)?.push(canvas)
      } else {
        freeBoards.push(canvas)
      }
    }

    return { freePrograms, freeBoards, programsByProject, boardsByProject }
  }, [projects, programsQuery.data, savedCanvasesQuery.data, needle])

  const handleNewFreeCanvas = () => {
    newGraph.mutate({})
  }

  const handleNewSpaceCanvas = (projectId: string) => {
    useShell.getState().setProjectId(projectId)
    newGraph.mutate({
      projectId,
      spaceId: spaceIdFor(projectId),
    })
  }

  const viewingLegacyBoard = Boolean(search.canvas && !search.program)

  return (
    <div data-slot="spaces-sidebar" className="flex h-full min-h-0 flex-col">
      {/* Top search + New canvas (creates a free unified canvas by default) */}
      <div className="flex shrink-0 flex-col gap-1.5 px-2 pt-2 pb-1">
        <div className="relative">
          <Icon.Search
            aria-hidden="true"
            className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint"
          />
          <Input
            size="sm"
            aria-label="Search canvases"
            placeholder="Search canvases…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="[&_input]:ps-7 [&_input]:text-xs"
          />
        </div>
        <button
          type="button"
          disabled={newGraph.isPending}
          onClick={handleNewFreeCanvas}
          className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-sm font-medium text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-50"
        >
          <Icon.AddNode aria-hidden="true" className="size-4 text-ink-muted" />
          <span>{newGraph.isPending ? 'Creating canvas…' : 'New canvas'}</span>
        </button>
      </div>

      <SidebarContent
        role="navigation"
        aria-label="Spaces and canvases"
        className="min-h-0 flex-1 overflow-y-auto px-1 [overscroll-behavior:contain] [scrollbar-gutter:stable]"
      >
        <ToolError
          error={
            programsQuery.error ??
            newGraph.error ??
            moveCanvas.error ??
            duplicateBoard.error ??
            archiveBoard.error
          }
        />

        {/* Free / ungrouped canvases at top level */}
        {(grouped.freePrograms.length > 0 || grouped.freeBoards.length > 0) && (
          <SidebarGroup className="p-0 pb-1">
            <SidebarGroupLabel className="px-2">Canvases</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {grouped.freePrograms.map((program) => (
                  <CanvasProgramRow
                    key={program.node_id}
                    program={program}
                    owningProjectId={undefined}
                    allSpaces={projects}
                    active={search.program === program.node_id}
                    onMove={(programId, projectId) =>
                      moveCanvas.mutate({ programId, projectId })
                    }
                  />
                ))}
                {grouped.freeBoards.map((canvas) => (
                  <LegacyBoardRow
                    key={canvas.id}
                    canvas={canvas}
                    projectId={undefined}
                    active={!search.program && search.canvas === canvas.id}
                    onDuplicate={(c) => duplicateBoard.mutate(c)}
                    onArchive={(c) => archiveBoard.mutate(c)}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {/* Spaces grouping canvases */}
        <SidebarGroup className="p-0">
          <SidebarGroupLabel className="px-2">Spaces</SidebarGroupLabel>
          <SidebarGroupAction
            aria-label="New space"
            title="New space"
            onClick={() => setCreatingSpace(true)}
          >
            <Icon.Add className="size-3.5" />
          </SidebarGroupAction>
          <SidebarGroupContent>
            <SidebarMenu>
              {(loadingProjects || programsQuery.isPending) &&
                projects.length === 0 && (
                  <>
                    <SidebarMenuSkeleton />
                    <SidebarMenuSkeleton />
                    <SidebarMenuSkeleton />
                  </>
                )}
              {projects.map((proj) => (
                <SpaceGroupRow
                  key={proj.projectId}
                  project={proj}
                  allSpaces={projects}
                  isDefaultSpace={proj.projectId === defaultProjectId}
                  programs={grouped.programsByProject.get(proj.projectId) ?? []}
                  spatialCanvases={
                    grouped.boardsByProject.get(proj.projectId) ?? []
                  }
                  activeProgramId={search.program}
                  activeCanvasId={search.canvas}
                  onNewCanvas={handleNewSpaceCanvas}
                  onMoveCanvas={(programId, projectId) =>
                    moveCanvas.mutate({ programId, projectId })
                  }
                  onDuplicateBoard={(c) => duplicateBoard.mutate(c)}
                  onArchiveBoard={(c) => archiveBoard.mutate(c)}
                  creatingCanvas={newGraph.isPending}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SessionGraphsGroup />

        {viewingLegacyBoard && activeProject && (
          <details className="mt-2 px-2 pb-2">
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

      {/* GPU compute connectivity pinned cleanly in sidebar footer */}
      <div className="shrink-0 border-t border-separator/70 p-2">
        <ComputeMachinePopover variant="sidebar" />
      </div>

      <NewProjectDialog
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
