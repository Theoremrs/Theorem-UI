// Unified Spaces sidebar: Spaces group Canvases the exact way Chat's Projects
// group Threads (`components/organize/organized-panel.tsx`). Users create a new
// canvas inside any Space directly from the sidebar, search across all canvases,
// create new Spaces, and see live GPU compute connectivity.
import { ContextMenu } from '@base-ui/react/context-menu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { Icon } from '@/components/icons'
import { NewProjectDialog } from '@/components/organize/new-project-dialog'
import { TREE_TICK } from '@/components/organize/thread-row'
import {
  MenuItem,
  MenuPopup,
  MenuSeparator,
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
  createSavedCanvas,
  listSavedCanvases,
  mutateCanvasLifecycle,
  savedCanvasesKey,
  type SavedCanvasSummary,
} from '@/lib/canvas/scoped-views'
import {
  listPrograms,
  listSessionGraphs,
  programKeys,
  type ProgramSummary,
  type SessionGraphSummary,
} from '@/lib/program/api'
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

function programHasActivity(program: ProgramSummary): 'running' | 'error' | null {
  const l = program.liveness
  if (!l) return null
  if ((l.running ?? 0) > 0 || (l.verifying ?? 0) > 0) return 'running'
  if ((l.failed ?? 0) > 0 || (l.refused ?? 0) > 0) return 'error'
  return null
}

function SpaceGroupRow({
  project,
  isDefaultSpace,
  programs,
  spatialCanvases,
  activeProgramId,
  activeCanvasId,
  activeSpaceId,
  onNewCanvas,
  onNewSpatialBoard,
  creatingCanvas,
}: {
  project: Theorem.Project
  isDefaultSpace: boolean
  programs: readonly ProgramSummary[]
  spatialCanvases: readonly SavedCanvasSummary[]
  activeProgramId: string | undefined
  activeCanvasId: string | undefined
  activeSpaceId: string | undefined
  onNewCanvas: (projectId: string) => void
  onNewSpatialBoard: (projectId: string) => void
  creatingCanvas: boolean
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const rootSpaceId = spaceIdFor(project.projectId)
  const hasActiveChild =
    programs.some((p) => p.node_id === activeProgramId) ||
    spatialCanvases.some((c) => c.id === activeCanvasId) ||
    activeCanvasId === rootSpaceId ||
    (!activeProgramId && !activeCanvasId && activeSpaceId === project.projectId)

  const [storedOpen, setOpen] = useSpaceOpen(
    `space:${project.projectId}`,
    isDefaultSpace || hasActiveChild,
  )
  const open = storedOpen || hasActiveChild
  const subtree = `space-tree-${project.projectId}`

  const duplicateCanvas = useMutation({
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
      useCanvasView.getState().switchTo({ spaceId: created.id, title: created.title })
      void navigate({
        to: '/spaces',
        search: { canvas: created.id, space: project.projectId },
      })
    },
  })

  const archiveCanvas = useMutation({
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
                    aria-current={
                      !activeProgramId &&
                      (!activeCanvasId || activeCanvasId === rootSpaceId) &&
                      activeSpaceId === project.projectId
                        ? 'page'
                        : undefined
                    }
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
                  New canvas here
                </MenuItem>
                <MenuItem onClick={() => onNewSpatialBoard(project.projectId)}>
                  <Icon.Canvas className="size-4" />
                  New spatial board
                </MenuItem>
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
                  <Icon.Spaces className="size-4" />
                  Open Space board
                </MenuItem>
                <MenuSeparator />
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
          {/* Space's primary spatial board */}
          <SidebarMenuSubItem className={TREE_TICK}>
            <SidebarMenuSubButton
              data-appearance-recipe="ui.label"
              isActive={
                !activeProgramId &&
                (activeCanvasId === rootSpaceId ||
                  (!activeCanvasId && activeSpaceId === project.projectId))
              }
              className="w-full translate-x-0 gap-1.5 data-[active=true]:bg-selected"
              render={
                <Link
                  to="/spaces"
                  search={{ canvas: rootSpaceId, space: project.projectId }}
                  onClick={() => {
                    useShell.getState().setProjectId(project.projectId)
                    useCanvasView.getState().backTo(-1)
                  }}
                />
              }
            >
              <Icon.Canvas className="size-3.5 shrink-0 text-ink-muted" />
              <span className="min-w-0 flex-1 truncate">Spatial board</span>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>

          {/* Computational & programmable canvases grouped into this Space */}
          {programs.map((program) => {
            const activity = programHasActivity(program)
            const active = activeProgramId === program.node_id
            return (
              <SidebarMenuSubItem key={program.node_id} className={TREE_TICK}>
                <ContextMenu.Root>
                  <ContextMenu.Trigger
                    render={
                      <SidebarMenuSubButton
                        data-appearance-recipe="ui.label"
                        isActive={active}
                        className="w-full translate-x-0 gap-1.5 data-[active=true]:bg-selected"
                        render={
                          <Link
                            to="/spaces"
                            search={{
                              program: program.node_id,
                              space: project.projectId,
                            }}
                            onClick={() =>
                              useShell.getState().setProjectId(project.projectId)
                            }
                          />
                        }
                      />
                    }
                  >
                    <Icon.Graph className="size-3.5 shrink-0 text-ink-muted" />
                    <span className="min-w-0 flex-1 truncate">
                      {program.name || 'Untitled canvas'}
                    </span>
                    {activity && (
                      <span
                        aria-label={
                          activity === 'running' ? 'Running' : 'Error'
                        }
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          activity === 'running'
                            ? 'bg-primary animate-pulse'
                            : 'bg-destructive',
                        )}
                      />
                    )}
                  </ContextMenu.Trigger>
                  <MenuPopup anchor={undefined} className="min-w-44">
                    <MenuItem
                      onClick={() =>
                        void navigate({
                          to: '/spaces',
                          search: {
                            program: program.node_id,
                            space: project.projectId,
                            mode: 'split',
                          },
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
                          search: {
                            program: program.node_id,
                            space: project.projectId,
                            mode: 'output',
                          },
                        })
                      }
                    >
                      <Icon.Artifact className="size-4" />
                      Open output view
                    </MenuItem>
                  </MenuPopup>
                </ContextMenu.Root>
              </SidebarMenuSubItem>
            )
          })}

          {/* Independent saved spatial canvases inside this Space */}
          {spatialCanvases.map((canvas) => {
            const active = !activeProgramId && activeCanvasId === canvas.id
            return (
              <SidebarMenuSubItem key={canvas.id} className={TREE_TICK}>
                <ContextMenu.Root>
                  <ContextMenu.Trigger
                    render={
                      <SidebarMenuSubButton
                        data-appearance-recipe="ui.label"
                        isActive={active}
                        className="w-full translate-x-0 gap-1.5 data-[active=true]:bg-selected"
                        render={
                          <Link
                            to="/spaces"
                            search={{
                              canvas: canvas.id,
                              space: project.projectId,
                            }}
                            onClick={() => {
                              useShell.getState().setProjectId(project.projectId)
                              useCanvasView.getState().switchTo({
                                spaceId: canvas.id,
                                title: canvas.title,
                              })
                            }}
                          />
                        }
                      />
                    }
                  >
                    <Icon.Spaces className="size-3.5 shrink-0 text-ink-muted" />
                    <span className="min-w-0 flex-1 truncate">
                      {canvas.title}
                    </span>
                  </ContextMenu.Trigger>
                  <MenuPopup anchor={undefined} className="min-w-44">
                    <MenuItem onClick={() => duplicateCanvas.mutate(canvas)}>
                      <Icon.Fork className="size-4" />
                      Duplicate canvas
                    </MenuItem>
                    <MenuItem onClick={() => archiveCanvas.mutate(canvas)}>
                      <Icon.Delete className="size-4" />
                      Archive canvas
                    </MenuItem>
                  </MenuPopup>
                </ContextMenu.Root>
              </SidebarMenuSubItem>
            )
          })}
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
  const { projects, project: activeProject, isPending: loadingProjects } =
    useActiveProject()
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
  const newSpatialBoard = useMutation({
    mutationFn: async (projectId: string) => {
      const created = await createSavedCanvas({
        title: 'Untitled board',
        parent: spaceIdFor(projectId),
      })
      return { created, projectId }
    },
    onSuccess: ({ created, projectId }) => {
      void queryClient.invalidateQueries({ queryKey: savedCanvasesKey(false) })
      useShell.getState().setProjectId(projectId)
      useCanvasView.getState().switchTo({
        spaceId: created.id,
        title: created.title,
      })
      void navigate({
        to: '/spaces',
        search: { canvas: created.id, space: projectId },
      })
    },
  })

  const needle = query.trim().toLowerCase()
  const defaultProjectId = activeProject?.projectId ?? projects[0]?.projectId

  // Group canvases under their owning Space (project), mirroring Chat's Projects → Threads model.
  const grouped = useMemo(() => {
    const projectIds = new Set(projects.map((p) => p.projectId))
    const programsByProject = new Map<string, ProgramSummary[]>()
    const canvasesByProject = new Map<string, SavedCanvasSummary[]>()

    for (const p of projects) {
      programsByProject.set(p.projectId, [])
      canvasesByProject.set(p.projectId, [])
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
      targetProjectId ??= defaultProjectId
      if (targetProjectId) {
        programsByProject.get(targetProjectId)?.push(prog)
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
      targetProjectId ??= defaultProjectId
      if (targetProjectId) {
        canvasesByProject.get(targetProjectId)?.push(canvas)
      }
    }

    return { programsByProject, canvasesByProject }
  }, [
    projects,
    programsQuery.data,
    savedCanvasesQuery.data,
    needle,
    defaultProjectId,
  ])

  const handleNewCanvas = (projectId?: string) => {
    const targetProject = projectId ?? activeProject?.projectId
    if (targetProject) useShell.getState().setProjectId(targetProject)
    newGraph.mutate({
      projectId: targetProject,
      spaceId: targetProject ? spaceIdFor(targetProject) : undefined,
    })
  }

  const viewingSpatialBoard = !search.program && !search.view && !search.sessions

  return (
    <div
      data-slot="spaces-sidebar"
      className="flex h-full min-h-0 flex-col"
    >
      {/* Top search + New canvas action (mirrors Chat's OrganizedPanel rhythm) */}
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
          onClick={() => handleNewCanvas(activeProject?.projectId)}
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
            <ToolError
              error={
                programsQuery.error ??
                newGraph.error ??
                newSpatialBoard.error
              }
            />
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
                  isDefaultSpace={proj.projectId === defaultProjectId}
                  programs={grouped.programsByProject.get(proj.projectId) ?? []}
                  spatialCanvases={
                    grouped.canvasesByProject.get(proj.projectId) ?? []
                  }
                  activeProgramId={search.program}
                  activeCanvasId={search.canvas}
                  activeSpaceId={search.space ?? activeProject?.projectId}
                  onNewCanvas={(pid) => handleNewCanvas(pid)}
                  onNewSpatialBoard={(pid) => newSpatialBoard.mutate(pid)}
                  creatingCanvas={newGraph.isPending}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SessionGraphsGroup />

        {/* Secondary canvas outline stays accessible on demand without crowding the Spaces list */}
        {viewingSpatialBoard && activeProject && (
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
          void navigate({
            to: '/spaces',
            search: { space: projectId },
          })
        }}
      />
    </div>
  )
}
