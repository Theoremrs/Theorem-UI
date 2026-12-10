// Unified Spaces sidebar matching the consolidated data model:
//   Spaces (durable spatial organization) -> Unified computational canvases
//   + Canvases (free / ungrouped canvases below Spaces)
// Uses `@dnd-kit/core` so canvases can be dragged into any Space or back out
// to Free canvases, a clean Search icon triggering the Command Palette (⌘K),
// and contextual GPU compute connectivity in the footer.
import { ContextMenu } from '@base-ui/react/context-menu'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core'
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
import { FilesystemItem, FilesystemMarks } from '@/components/ui/filesystem-item'
import { useCommandPalette } from '@/components/shell/command-palette'
import { useActiveProject } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { ComputeMachinePopover } from '@/components/program/compute-machine-popover'
import {
  PatchRow,
  projectOfPatch,
  usePatchActions,
  usePatchList,
} from '@/components/patch/patch-sidebar-rows'
import type { PatchDragPayload } from '@/components/patch/patch-sidebar-rows'
import { useNewCanvas } from '@/components/patch/patch-surface'
import type { PatchSummary } from '@/lib/patch/types'
import { ToolError } from '@/components/program/section'
import {
  listSavedCanvases,
  mutateCanvasLifecycle,
  savedCanvasesKey,
  type SavedCanvasSummary,
} from '@/lib/canvas/scoped-views'
import {
  deleteProgram,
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
  patch?: string
  program?: string
  canvas?: string
  space?: string
  view?: string
  sessions?: string
}

type CanvasDragPayload = {
  programId: string
  name: string
  fromProjectId: string | undefined
}

/** A row being dragged: an earlier program canvas, or a canvas on the creative engine. */
type DraggedRow = CanvasDragPayload | PatchDragPayload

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
      const openDoc = useProgramDoc.getState()
      if (openDoc.nodeId === programId && openDoc.program) {
        openDoc.setSpaceMembership({ projectId, spaceId })
        const updated = useProgramDoc.getState()
        if (updated.program) {
          const saved = await saveProgram(
            updated.program,
            { ...updated.layout, nodes: updated.positions },
            programId,
          )
          // Mark the live document saved so ProgramSurface's debounced auto-save
          // does not fire a redundant second write for the same move.
          const current = useProgramDoc.getState()
          if (current.nodeId === programId) {
            current.saved(
              saved.node_id,
              saved.content_id,
              current.definitionRevision,
            )
          }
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

function useRenameCanvas() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      programId,
      name,
    }: {
      programId: string
      name: string
    }) => {
      const trimmed = name.trim()
      if (!trimmed) return
      const openDoc = useProgramDoc.getState()
      if (openDoc.nodeId === programId && openDoc.program) {
        openDoc.setIdentity({ name: trimmed })
        const updated = useProgramDoc.getState()
        if (updated.program) {
          const saved = await saveProgram(
            updated.program,
            { ...updated.layout, nodes: updated.positions },
            programId,
          )
          const current = useProgramDoc.getState()
          if (current.nodeId === programId) {
            current.saved(
              saved.node_id,
              saved.content_id,
              current.definitionRevision,
            )
          }
        }
        return
      }
      const loaded = await loadProgram(programId)
      await saveProgram(
        { ...loaded.program, name: trimmed },
        loaded.layout ?? {},
        programId,
      )
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: programKeys.list() })
      void queryClient.invalidateQueries({
        queryKey: programKeys.load(vars.programId),
      })
    },
  })
}

function useDeleteCanvas() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: async (programId: string) => {
      await deleteProgram(programId)
      return programId
    },
    onSuccess: (programId) => {
      void queryClient.invalidateQueries({ queryKey: programKeys.list() })
      queryClient.removeQueries({ queryKey: programKeys.load(programId) })
      if (useProgramDoc.getState().nodeId === programId) {
        useProgramDoc.getState().close()
        void navigate({ to: '/spaces', search: {} })
      }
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
  onRename,
  onDelete,
}: {
  program: ProgramSummary
  owningProjectId: string | undefined
  allSpaces: readonly Theorem.Project[]
  active: boolean
  nested?: boolean
  onMove: (programId: string, projectId: string | undefined) => void
  onRename: (programId: string, name: string) => void
  onDelete: (programId: string) => void
}) {
  const navigate = useNavigate()
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState(program.name || '')
  const activity = programHasActivity(program)
  const linkSearch = owningProjectId
    ? { program: program.node_id, space: owningProjectId }
    : { program: program.node_id }

  const dragData: CanvasDragPayload = {
    programId: program.node_id,
    name: program.name || 'Untitled canvas',
    fromProjectId: owningProjectId,
  }
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `canvas:${program.node_id}`,
    data: dragData,
    disabled: renaming,
  })

  const commitRename = () => {
    const trimmed = renameDraft.trim()
    setRenaming(false)
    if (trimmed && trimmed !== program.name) {
      onRename(program.node_id, trimmed)
    } else {
      setRenameDraft(program.name || '')
    }
  }

  const triggerInner = renaming ? (
    <input
      type="text"
      autoFocus
      aria-label="Rename canvas"
      value={renameDraft}
      onChange={(event) => setRenameDraft(event.target.value)}
      onBlur={commitRename}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          commitRename()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          setRenameDraft(program.name || '')
          setRenaming(false)
        }
      }}
      className="h-6 min-w-0 flex-1 rounded border border-focus bg-raised px-1.5 text-xs text-ink outline-none"
    />
  ) : (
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

  const linkEl = renaming ? (
    <div className="flex w-full items-center gap-1.5" />
  ) : (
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
      <MenuItem
        onClick={() => {
          setRenameDraft(program.name || 'Untitled canvas')
          setRenaming(true)
        }}
      >
        <Icon.Edit className="size-4" />
        Rename
      </MenuItem>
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
      <MenuSeparator />
      <MenuItem
        className="text-destructive focus:text-destructive"
        onClick={() => onDelete(program.node_id)}
      >
        <Icon.Delete className="size-4" />
        Delete canvas
      </MenuItem>
    </MenuPopup>
  )

  if (nested) {
    return (
      <SidebarMenuSubItem
        ref={setNodeRef}
        className={cn(TREE_TICK, isDragging && 'opacity-40')}
        {...listeners}
        {...attributes}
      >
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
    <SidebarMenuItem
      ref={setNodeRef}
      className={cn(isDragging && 'opacity-40')}
      {...listeners}
      {...attributes}
    >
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
  programs,
  spatialCanvases,
  activeProgramId,
  activeCanvasId,
  onNewCanvas,
  onMoveCanvas,
  onRenameCanvas,
  onDeleteCanvas,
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
  programs: readonly ProgramSummary[]
  spatialCanvases: readonly SavedCanvasSummary[]
  activeProgramId: string | undefined
  activeCanvasId: string | undefined
  onNewCanvas: (projectId: string) => void
  onMoveCanvas: (programId: string, projectId: string | undefined) => void
  onRenameCanvas: (programId: string, name: string) => void
  onDeleteCanvas: (programId: string) => void
  onDuplicateBoard: (canvas: SavedCanvasSummary) => void
  onArchiveBoard: (canvas: SavedCanvasSummary) => void
  creatingCanvas: boolean
  dragging: DraggedRow | undefined
}) {
  const navigate = useNavigate()
  const rootSpaceId = spaceIdFor(project.projectId)
  const hasActiveChild =
    patches.some((p) => p.id === activePatchId) ||
    programs.some((p) => p.node_id === activeProgramId) ||
    spatialCanvases.some((c) => c.id === activeCanvasId) ||
    activeCanvasId === rootSpaceId

  const [storedOpen, setOpen] = useSpaceOpen(
    `space-tree:${project.projectId}`,
    isDefaultSpace || programs.length > 0 || patches.length > 0,
  )
  const open = storedOpen || hasActiveChild
  const subtree = `space-tree-${project.projectId}`
  const totalCount = patches.length + programs.length + spatialCanvases.length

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

          {programs.map((program) => (
            <CanvasProgramRow
              key={program.node_id}
              program={program}
              owningProjectId={project.projectId}
              allSpaces={allSpaces}
              active={activeProgramId === program.node_id}
              nested
              onMove={onMoveCanvas}
              onRename={onRenameCanvas}
              onDelete={onDeleteCanvas}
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
  freePrograms,
  freeBoards,
  allSpaces,
  activeProgramId,
  activeCanvasId,
  onMoveCanvas,
  onRenameCanvas,
  onDeleteCanvas,
  onDuplicateBoard,
  onArchiveBoard,
  dragging,
}: {
  freePatches: readonly PatchSummary[]
  activePatchId: string | undefined
  freePrograms: readonly ProgramSummary[]
  freeBoards: readonly SavedCanvasSummary[]
  allSpaces: readonly Theorem.Project[]
  activeProgramId: string | undefined
  activeCanvasId: string | undefined
  onMoveCanvas: (programId: string, projectId: string | undefined) => void
  onRenameCanvas: (programId: string, name: string) => void
  onDeleteCanvas: (programId: string) => void
  onDuplicateBoard: (canvas: SavedCanvasSummary) => void
  onArchiveBoard: (canvas: SavedCanvasSummary) => void
  dragging: DraggedRow | undefined
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: 'free-canvases-drop',
    data: { projectId: undefined } satisfies SpaceDropPayload,
  })
  const canAccept = Boolean(dragging && dragging.fromProjectId !== undefined)
  const hasItems =
    freePatches.length > 0 || freePrograms.length > 0 || freeBoards.length > 0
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
          {freePrograms.map((program) => (
            <CanvasProgramRow
              key={program.node_id}
              program={program}
              owningProjectId={undefined}
              allSpaces={allSpaces}
              active={activeProgramId === program.node_id}
              onMove={onMoveCanvas}
              onRename={onRenameCanvas}
              onDelete={onDeleteCanvas}
            />
          ))}
          {freeBoards.map((canvas) => (
            <LegacyBoardRow
              key={canvas.id}
              canvas={canvas}
              projectId={undefined}
              active={!activeProgramId && activeCanvasId === canvas.id}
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

export function SpacesSidebar() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const search = useSearch({ strict: false }) as SpacesSearch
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
      (p) => !inboxIds.has(p.projectId) && !(p as { isInbox?: boolean }).isInbox,
    )
  }, [rawProjects, organization?.projects])
  const [creatingSpace, setCreatingSpace] = useState(false)
  const [dragging, setDragging] = useState<DraggedRow>()

  const programsQuery = useQuery({
    queryKey: programKeys.list(),
    queryFn: listPrograms,
  })
  const savedCanvasesQuery = useQuery({
    queryKey: savedCanvasesKey(false),
    queryFn: () => listSavedCanvases({ includeArchived: false }),
    retry: false,
  })

  const patchesQuery = usePatchList()
  const patchActions = usePatchActions()
  const newCanvas = useNewCanvas()
  const moveCanvas = useMoveCanvasToSpace()
  const renameCanvas = useRenameCanvas()
  const deleteCanvas = useDeleteCanvas()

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

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )

  const defaultSpaceId =
    spaces.find((p) => p.projectId === activeProject?.projectId)?.projectId ??
    spaces[0]?.projectId

  const grouped = useMemo(() => {
    const spaceIds = new Set(spaces.map((p) => p.projectId))
    const freePrograms: ProgramSummary[] = []
    const freeBoards: SavedCanvasSummary[] = []
    const programsBySpace = new Map<string, ProgramSummary[]>()
    const boardsBySpace = new Map<string, SavedCanvasSummary[]>()

    for (const s of spaces) {
      programsBySpace.set(s.projectId, [])
      boardsBySpace.set(s.projectId, [])
    }

    for (const prog of programsQuery.data ?? []) {
      let targetSpaceId =
        prog.project_id && spaceIds.has(prog.project_id)
          ? prog.project_id
          : undefined
      if (!targetSpaceId && prog.space_id?.startsWith('space:project:')) {
        const extracted = prog.space_id.slice('space:project:'.length)
        if (spaceIds.has(extracted)) targetSpaceId = extracted
      }
      if (targetSpaceId) {
        programsBySpace.get(targetSpaceId)?.push(prog)
      } else {
        freePrograms.push(prog)
      }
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
      freePrograms,
      freeBoards,
      programsBySpace,
      boardsBySpace,
    }
  }, [spaces, programsQuery.data, savedCanvasesQuery.data, patchesQuery.data])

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
      useShell.getState().setOrganizeOpen(`space-tree:${target.projectId}`, true)
    }
    if ('kind' in payload) {
      patchActions.move.mutate({
        patchId: payload.patchId,
        projectId: target.projectId,
      })
      return
    }
    if (!payload.programId) return
    moveCanvas.mutate({
      programId: payload.programId,
      projectId: target.projectId,
    })
  }

  const handleDragCancel = () => {
    setDragging(undefined)
    cancelReleaseClick()
  }

  const viewingLegacyBoard = Boolean(search.canvas && !search.program)

  return (
    <div data-slot="spaces-sidebar" className="flex h-full min-h-0 flex-col">
      {/* Clean top bar aligned with Chat's WorkspaceHeader + un-encapsulated Search icon (⌘K) */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-3 pb-1.5">
        <span className="truncate text-[1.0625rem] leading-tight font-semibold text-ink">
          Spaces
        </span>
        <button
          type="button"
          aria-label="Search (⌘K)"
          title="Search (⌘K)"
          onClick={() => useCommandPalette.getState().setOpen(true)}
          className="inline-flex size-7 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon.Search aria-hidden="true" className="size-4" />
        </button>
      </div>

      {/* Primary New canvas action (matching Chat's New thread button) */}
      <SidebarMenu className="shrink-0 px-2 pb-1">
        <SidebarMenuItem>
          <SidebarMenuButton
            data-appearance-recipe="ui.label"
            disabled={newCanvas.isPending}
            className="text-ink-muted hover:bg-hover hover:text-ink"
            onClick={handleNewFreeCanvas}
          >
            <Icon.AddNode aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {newCanvas.isPending ? 'Creating canvas…' : 'New canvas'}
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>

      <SidebarContent
        role="navigation"
        aria-label="Spaces and canvases"
        className="min-h-0 flex-1 gap-0 overflow-y-auto px-2 pb-3 [overscroll-behavior:contain] [scrollbar-gutter:stable]"
      >
        <ToolError
          error={
            patchesQuery.error ??
            patchActions.error ??
            programsQuery.error ??
            newCanvas.error ??
            moveCanvas.error ??
            renameCanvas.error ??
            deleteCanvas.error ??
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
                  {(loadingProjects || programsQuery.isPending) &&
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
                      programs={
                        grouped.programsBySpace.get(space.projectId) ?? []
                      }
                      spatialCanvases={
                        grouped.boardsBySpace.get(space.projectId) ?? []
                      }
                      activeProgramId={search.program}
                      activeCanvasId={search.canvas}
                      onNewCanvas={handleNewSpaceCanvas}
                      onMoveCanvas={(programId, projectId) =>
                        moveCanvas.mutate({ programId, projectId })
                      }
                      onRenameCanvas={(programId, name) =>
                        renameCanvas.mutate({ programId, name })
                      }
                      onDeleteCanvas={(programId) =>
                        deleteCanvas.mutate(programId)
                      }
                      onDuplicateBoard={(c) => duplicateBoard.mutate(c)}
                      onArchiveBoard={(c) => archiveBoard.mutate(c)}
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
              freePrograms={grouped.freePrograms}
              freeBoards={grouped.freeBoards}
              allSpaces={spaces}
              activeProgramId={search.program}
              activeCanvasId={search.canvas}
              onMoveCanvas={(programId, projectId) =>
                moveCanvas.mutate({ programId, projectId })
              }
              onRenameCanvas={(programId, name) =>
                renameCanvas.mutate({ programId, name })
              }
              onDeleteCanvas={(programId) => deleteCanvas.mutate(programId)}
              onDuplicateBoard={(c) => duplicateBoard.mutate(c)}
              onArchiveBoard={(c) => archiveBoard.mutate(c)}
              dragging={dragging}
            />

            <SessionGraphsGroup />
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

      {/* GPU compute connectivity pinned cleanly in sidebar footer */}
      <div className="shrink-0 border-t border-separator/70 p-2">
        <ComputeMachinePopover variant="sidebar" />
      </div>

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
