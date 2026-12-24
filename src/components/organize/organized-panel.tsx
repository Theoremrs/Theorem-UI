// SOURCING: coss ui sidebar, collapsible, menu and input over Base UI, the shadcn button, @dnd-kit/core (DndContext, useDroppable and DragOverlay: a thread dragged onto a project moves there), @dnd-kit/sortable with @dnd-kit/modifiers and @dnd-kit/utilities (a project dragged to another place in its list, as the rail's destinations are), @tanstack/react-router, the shell's tenant, useGlideHighlight from components/motion, lib/theorem/organization, assistant-ui's thread-search element for search in the header (rows are assistant-ui thread-list items, see thread-row), lib/theorem/sidebar-prefs for pins and composable row layout. Interior hierarchy, borderless search header, 3-band composable pinned/active thread cards, 2-letter project monogram folders, and bottom Settled shelf are adapted from pingdotgg/t3code@3a40544ee3050019bbe0fb4b2be0c5e6321580fd (MIT) for SPEC-THEOREM-UI-SEMANTIC-DESIGN-1.1 §7.1–7.3; thread membership is translated from mikecann/threadbear@78b77e1 (MIT, Mike Cann).
import { ContextMenu } from '@base-ui/react/context-menu'
import { formatDistanceToNowStrict } from 'date-fns'
import { useAuiState } from '@assistant-ui/react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type {
  Active,
  CollisionDetection,
  DragEndEvent,
  DragStartEvent,
  Modifier,
} from '@dnd-kit/core'
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from '@dnd-kit/modifiers'
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import {
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  Monitor,
  Pin as PinIcon,
  Server,
  SquarePen,
} from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { KeyboardEvent } from 'react'
import { ThreadFromFailure } from '@/components/assistant-ui/elements/thread-list.aui'
import {
  ThreadSearch,
  matchSearchQuery,
} from '@/components/assistant-ui/elements/thread-search'
import type { SearchableThread } from '@/components/assistant-ui/elements/thread-search'
import { focusComposer } from '@/components/chat/composer-references'
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@/components/coss/collapsible'
import {
  Menu,
  MenuItem,
  MenuLinkItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/coss/sidebar'
import { PROJECT_INK } from '@/components/agent-sidebar/agent-sidebar'
import { ModelMark } from '@/components/chat/model-mark'
import { Icon } from '@/components/icons'
import { useGlideHighlight } from '@/components/motion'
import { SidebarRowLayoutDialog } from '@/components/settings/sidebar-row-layout-dialog'
import { FilesystemItem, FilesystemMarks } from '@/components/ui/filesystem-item'
import {
  NoProjectMonogram,
  ProjectMonogram,
  ProjectStatusDot,
  resolveProjectAggregateTone,
} from './project-monogram'
import {
  CustomizeSidebar,
  SIDEBAR,
  useSidebarSections,
} from './customize-sidebar'
import { ProjectStateDialog } from './project-state-dialog'
import { SessionTypeDialog } from './session-type-dialog'
import { SharedThreadHoverProvider } from './thread-hover-card'
import {
  TREE_TICK,
  OrganizeTree,
  ThreadRow,
  useRevealOpenThread,
} from './thread-row'
import type { RowDrag } from './thread-row'
import { neighbour } from '@/lib/theorem/row-neighbour'
import { useShellMode } from '@/components/shell/modes'
import { useCreateProject, useTenant } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { ContextHeader } from '@/components/shell/context-header'
import type {
  ContextLink,
  ContextModel,
  ContextState,
} from '@/components/shell/context-header'
import {
  registerComposition,
  registerNavModule,
  registerNavProvider,
} from '@/lib/navigation/registry'
import type { NavModule, NavModuleProps } from '@/lib/navigation/registry'
import { configOf } from '@/lib/navigation/resolve'
import { describeError } from '@/lib/theorem/client'
import { useModelCatalog } from '@/lib/theorem/models'
import {
  lastMoved,
  nestByOrigin,
  primaryProjectId,
  rootOf,
  organizationKey,
  organizationQuery,
  organizedViews,
  useLibrarianControl,
  useMoveThread,
  useOrganization,
  useOrganizedViews,
  useProjectOutputs,
} from '@/lib/theorem/organization'
import { projectHasSessionGraph, scopeParam } from '@/lib/theorem/sessions'
import type {
  OrganizationRead,
  OrganizedViews,
  ProjectEntry,
  ThreadEntry,
} from '@/lib/theorem/organization'
import {
  isPinned,
  livePins,
  useSidebarPrefs,
} from '@/lib/theorem/sidebar-prefs'
import type { Pin } from '@/lib/theorem/sidebar-prefs'
import {
  groupThreads,
  sortProjectGroups,
  sortThreads,
} from '@/lib/theorem/sidebar-groups'
import type {
  SidebarGroupSort,
  SidebarGrouping,
  SidebarThreadSort,
  ThreadGroup,
} from '@/lib/theorem/sidebar-groups'
import {
  deriveProjectIdentity,
  projectIconColorClassName,
} from '@/lib/theorem/thread-row-layout'
import { cn } from '@/lib/utils'

/** What the panel's sections share, so each can stand anywhere in it. */
type PanelData = {
  views: OrganizedViews
  organization: OrganizationRead | undefined
  pending: boolean
  readAtMs: number
  /** The project a new thread would start in; null is none, undefined is not starting one. */
  startingIn: string | null | undefined
  onNewThread: (projectId?: string) => void
  placeProject: (from: number, to: number) => void
  /** Whether project headings carry their icon. */
  icons: boolean
}

const PanelContext = createContext<PanelData>({
  views: organizedViews({ projects: [], threads: [] }),
  organization: undefined,
  pending: false,
  readAtMs: 0,
  startingIn: undefined,
  onNewThread: () => {},
  placeProject: () => {},
  icons: false,
})

const HIGHLIGHTED = '[data-organize-row="primary"]'
const panelMotion =
  'duration-(--duration-glide) ease-glide data-ending-style:duration-(--duration-exit) data-ending-style:ease-exit'

/** Remembers a section being open, per browser, with a default until it is touched. */
function useSectionOpen(key: string, fallback: boolean) {
  const open = useShell((s) => s.organizeOpen[key] ?? fallback)
  const set = useShell((s) => s.setOrganizeOpen)
  return [open, (next: boolean) => set(key, next)] as const
}

/** Default threads a project lists before "Show more". */
const THREADS_SHOWN = 4
/** Chats outside every project list more by default: that is where a chat goes until it is filed. */
const CHATS_SHOWN = 6
/** One list of every thread shows the most of all by default. */
const UNGROUPED_SHOWN = 30
const HOUR_MS = 60 * 60 * 1000

function parseLimitOption(
  value: unknown,
  fallback: number,
): number {
  if (value === 'all') return Infinity
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return fallback
}

/** Where a dragged thread can land: a project, or out of every project (null). */
type DropTarget = { projectId: string | null }

const projectItem = (projectId: string) => `project:${projectId}`

/** The thread a drag carries; a dragged project carries none. */
const threadOf = (active: Active | null) =>
  (active?.data.current as Partial<RowDrag> | undefined)?.thread

/** Whether a place takes what is dragged: a thread that is not already there. */
function takes(active: Active | null, projectId: string | null) {
  const thread = threadOf(active)
  if (!thread) return false
  return projectId === null
    ? thread.memberships.length > 0
    : !thread.memberships.some((m) => m.projectId === projectId)
}

const dropRing =
  'rounded-lg bg-selected/45 outline-1 outline-dashed outline-focus'

const GROUP = 'p-0'
const ROW_LIST =
  'mx-0 translate-x-0 gap-0.5 border-0 px-0 py-0.5 *:before:hidden'

/** A thread lands on what the pointer is over; a project takes the place of the nearest project. */
const collide: CollisionDetection = (args) =>
  threadOf(args.active)
    ? pointerWithin(args)
    : closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter(
          (place) => place.data.current?.sortable,
        ),
      })

/** A project moves up and down its list only; a thread goes where the pointer does. */
const keepProjectsInList: Modifier = (args) =>
  threadOf(args.active)
    ? args.transform
    : restrictToParentElement({
        ...args,
        transform: restrictToVerticalAxis(args),
      })

function cancelReleaseClick() {
  const cancel = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener('click', cancel, { capture: true, once: true })
  setTimeout(
    () => window.removeEventListener('click', cancel, { capture: true }),
    50,
  )
}

function useStartingIn() {
  const { threadId } = useParams({ strict: false })
  const mode = useShellMode()
  const projectId = useShell((s) => s.projectId)
  return mode === 'chat' && threadId === undefined ? projectId : undefined
}

function StartingRow() {
  return (
    <SidebarMenuSubItem className={TREE_TICK}>
      <SidebarMenuSubButton
        data-organize-row="primary"
        data-appearance-recipe="ui.label"
        aria-current
        className="bg-selected/80 ring-separator/60 relative z-[1] w-full translate-x-0 gap-2 ps-8 pe-2.5 py-1.5 font-normal ring-1 ring-inset"
        render={<button type="button" onClick={() => void focusComposer()} />}
      >
        <SquarePen aria-hidden="true" className="text-ochre-ink size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-start font-medium">
          New thread
        </span>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
}

/** The rows of a list, forks and continuations nested under their source. */
function ThreadRows({
  threads,
  place,
  listKey,
  variant = 'folder',
  first = THREADS_SHOWN,
}: {
  threads: readonly ThreadEntry[]
  place: string
  /** Stable key for persisting "Show more" expansion; defaults to `place`. */
  listKey?: string
  variant?: 'card' | 'folder'
  /** How many show before "Show more". */
  first?: number
}) {
  const { roots, children } = useMemo(() => nestByOrigin(threads), [threads])
  const { threadId: openThreadId } = useParams({ strict: false })
  const expandKey = `rows:${listKey ?? place}`
  const showAll = useSidebarPrefs((s) => s.expandedLists[expandKey] ?? false)
  const setExpandedList = useSidebarPrefs((s) => s.setExpandedList)
  const openRoot = openThreadId && rootOf(threads, openThreadId)
  const shown =
    showAll || !Number.isFinite(first)
      ? roots
      : roots.filter(
          (thread, index) => index < first || thread.threadId === openRoot,
        )
  const hidden = roots.length - shown.length
  return (
    <>
      {shown.map((thread) => (
        <ThreadRow
          key={thread.threadId}
          thread={thread}
          place={place}
          variant={variant}
          childThreads={children.get(thread.threadId)}
          childrenOf={children}
        />
      ))}
      {hidden > 0 && (
        <SidebarMenuSubItem className={TREE_TICK}>
          <SidebarMenuSubButton
            data-appearance-recipe="ui.label"
            className="text-ink-muted hover:text-ink w-full translate-x-0 ps-8 pe-2.5"
            render={
              <button
                type="button"
                onClick={() => setExpandedList(expandKey, true)}
              />
            }
          >
            Show {hidden} more
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      )}
    </>
  )
}

/** A project's name in its own hue, with its icon where the person shows them. */
function ProjectName({ name }: { name: string }) {
  const { icons } = useContext(PanelContext)
  return (
    <>
      {icons && <ProjectMonogram name={name} />}
      <span
        className={cn(
          'flex min-w-0 flex-1',
          projectIconColorClassName(deriveProjectIdentity(name).color),
        )}
      >
        <span className={cn('truncate font-semibold', PROJECT_INK)}>
          {name}
        </span>
      </span>
    </>
  )
}

function ProjectNode({
  project,
  threads,
  starting,
  onNewThread,
  onMove,
  served,
  first = THREADS_SHOWN,
}: {
  project: ProjectEntry
  threads: readonly ThreadEntry[]
  starting: boolean
  onNewThread: (projectId: string) => void
  onMove: { up?: () => void; down?: () => void }
  served: boolean
  first?: number
}) {
  const [stored, setOpen] = useSectionOpen(
    `project:${project.projectId}`,
    false,
  )
  const open = stored || starting
  const [editingState, setEditingState] = useState(false)
  const pin: Pin = { kind: 'project', id: project.projectId }
  const pinned = useSidebarPrefs((s) => isPinned(s.pins, pin))
  const togglePin = useSidebarPrefs((s) => s.togglePin)
  const { projectId: openProjectId } = useParams({ strict: false })
  const current = openProjectId === project.projectId
  const { data: hasGraph } = useQuery({
    ...organizationQuery(),
    select: (read) => projectHasSessionGraph(read, project.projectId),
  })
  const {
    setNodeRef,
    listeners,
    transform,
    transition,
    isDragging,
    isOver,
    active,
  } = useSortable({
    id: projectItem(project.projectId),
    data: { projectId: project.projectId } satisfies DropTarget,
  })
  const accepting = isOver && takes(active, project.projectId)
  const subtree = `project-tree-${project.projectId}`
  const aggregateTone = useMemo(
    () => resolveProjectAggregateTone(threads, project.outputCount),
    [threads, project.outputCount],
  )

  const projectMenuItems = (
    <>
      <MenuItem onClick={() => onNewThread(project.projectId)}>
        <Icon.NewChat className="size-4" />
        New thread here
      </MenuItem>
      <MenuItem onClick={() => togglePin(pin)}>
        {pinned ? (
          <Icon.Unpin className="size-4" />
        ) : (
          <Icon.Pin className="size-4" />
        )}
        {pinned ? 'Unpin' : 'Pin'}
      </MenuItem>
      {served && (
        <MenuItem onClick={() => setEditingState(true)}>
          <Icon.Notes className="size-4" />
          Where it stands
        </MenuItem>
      )}
      {hasGraph && (
        <MenuLinkItem
          render={
            <Link
              to="/spaces"
              search={{
                sessions: scopeParam({
                  kind: 'project',
                  projectId: project.projectId,
                }),
              }}
            />
          }
        >
          <Icon.Graph className="size-4" />
          Open graph
        </MenuLinkItem>
      )}
      <MenuSeparator />
      <MenuItem disabled={!onMove.up} onClick={onMove.up}>
        <Icon.ArrowUp className="size-4" />
        Move up
      </MenuItem>
      <MenuItem disabled={!onMove.down} onClick={onMove.down}>
        <Icon.ArrowDown className="size-4" />
        Move down
      </MenuItem>
    </>
  )

  return (
    <SidebarMenuItem
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'group/project',
        accepting && dropRing,
        isDragging &&
          'z-10 rounded-lg bg-raised shadow-md ring-1 ring-separator',
      )}
    >
      <FilesystemItem
        open={open}
        row={
          <div
            data-slot="project-row"
            data-organize-row={current ? 'primary' : undefined}
            className={cn(
              'flex w-full min-w-0 items-center gap-0.5 rounded-md pe-1 hover:bg-hover/65',
              current && 'bg-selected/85 ring-separator/60 ring-1 ring-inset',
            )}
          >
            <ContextMenu.Root>
              <ContextMenu.Trigger
                render={
                  <SidebarMenuButton
                    {...listeners}
                    data-appearance-recipe="ui.section"
                    aria-current={current ? 'page' : undefined}
                    onKeyDown={(event) => {
                      if (event.altKey && event.key === 'ArrowUp' && onMove.up) {
                        event.preventDefault()
                        onMove.up()
                      } else if (
                        event.altKey &&
                        event.key === 'ArrowDown' &&
                        onMove.down
                      ) {
                        event.preventDefault()
                        onMove.down()
                      }
                    }}
                    className="relative z-[1] min-h-(--appearance-navigation-min,2.25rem) min-w-0 flex-1 gap-2 px-2 hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                    render={
                      <Link
                        draggable={false}
                        to="/projects/$projectId"
                        params={{ projectId: project.projectId }}
                        onClick={() =>
                          useShell.getState().setProjectId(project.projectId)
                        }
                      />
                    }
                  />
                }
              >
                <ProjectName name={project.title} />
              </ContextMenu.Trigger>
              <MenuPopup anchor={undefined} className="min-w-48">
                {projectMenuItems}
              </MenuPopup>
            </ContextMenu.Root>

            <ProjectStateDialog
              project={project}
              open={editingState}
              onOpenChange={setEditingState}
            />

            <ProjectStatusDot tone={aggregateTone} />

            {/* Trailing slot: shows truthful collapsed thread count at rest, swapping cleanly for + / More on hover/focus */}
            <span className="relative z-[2] flex shrink-0 items-center">
              {!open && threads.length > 0 && (
                <span
                  data-slot="project-collapsed-count"
                  data-appearance-recipe="metadata"
                  aria-label={`${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}`}
                  className="text-ink-muted shrink-0 px-1.5 tabular-nums group-focus-within/project:hidden group-hover/project:hidden"
                >
                  {threads.length}
                </span>
              )}
              <span className="hidden shrink-0 items-center gap-0.5 group-focus-within/project:flex group-hover/project:flex pointer-coarse:flex">
                <Menu>
                  <MenuTrigger
                    aria-label={`More options for ${project.title}`}
                    className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus data-popup-open:bg-selected flex size-6 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
                  >
                    <Icon.More className="size-3.5" />
                  </MenuTrigger>
                  <MenuPopup side="right" align="start" className="min-w-48">
                    {projectMenuItems}
                  </MenuPopup>
                </Menu>
                <button
                  type="button"
                  aria-label={`New thread in ${project.title}`}
                  title={`New thread in ${project.title}`}
                  className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus flex size-6 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
                  onClick={() => onNewThread(project.projectId)}
                >
                  <Icon.Add className="size-3.5" />
                </button>
              </span>
            </span>

            <button
              type="button"
              aria-expanded={open}
              aria-controls={subtree}
              aria-label={`${open ? 'Hide' : 'Show'} sessions in ${project.title}`}
              onClick={() => setOpen(!open)}
              className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus relative z-[2] flex size-6 shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
            >
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-3.5 transition-transform duration-(--duration-snap) ease-snap',
                  !open && '-rotate-90',
                )}
              />
            </button>
          </div>
        }
      >
        <SidebarMenuSub
          id={subtree}
          className="mx-0 translate-x-0 gap-0.5 border-0 px-0 py-0.5 *:before:hidden"
        >
          <ThreadRows
            threads={threads}
            place={project.projectId}
            variant="folder"
            first={first}
          />
          {project.outputCount > 0 && <ProjectOutputs project={project} />}
          {threads.length === 0 && project.outputCount === 0 && (
            <li className="ps-8 pe-2.5 py-1 text-xs text-ink-muted">
              No sessions yet. Drag one here, or start a new thread.
            </li>
          )}
        </SidebarMenuSub>
      </FilesystemItem>
    </SidebarMenuItem>
  )
}

const OUTPUT_MARK = {
  app: Icon.Apps,
  artifact: Icon.Artifact,
  upload: Icon.Attachment,
  review: Icon.Approval,
} as const

function ProjectOutputs({ project }: { project: ProjectEntry }) {
  const [open, setOpen] = useSectionOpen(`outputs:${project.projectId}`, false)
  const outputs = useProjectOutputs(open ? project.projectId : undefined)
  const list = `project-outputs-${project.projectId}`
  return (
    <SidebarMenuSubItem className={TREE_TICK}>
      <FilesystemItem
        open={open}
        row={
          <SidebarMenuSubButton
            data-appearance-recipe="ui.label"
            aria-expanded={open}
            aria-controls={list}
            className="w-full translate-x-0 gap-1.5 ps-8 pe-2.5 hover:bg-hover"
            render={<button type="button" onClick={() => setOpen(!open)} />}
          >
            <FilesystemMarks
              folder
              open={open}
              chevron={false}
              icon={
                open ? (
                  <FolderOpen
                    aria-hidden="true"
                    className="size-3.5 shrink-0 fill-folder-agent/35 text-folder-agent"
                  />
                ) : (
                  <Folder
                    aria-hidden="true"
                    className="size-3.5 shrink-0 fill-folder-agent text-folder-agent"
                  />
                )
              }
            />
            <span className="min-w-0 flex-1 truncate text-start">Outputs</span>
            <span
              data-appearance-recipe="metadata"
              className="text-ink-muted tabular-nums"
            >
              {project.outputCount}
            </span>
          </SidebarMenuSubButton>
        }
      >
        <SidebarMenuSub
          id={list}
          className="mx-0 translate-x-0 gap-px border-0 px-0 *:before:hidden"
        >
          {outputs.isPending && (
            <li className="ps-11 pe-2.5 py-1 text-xs text-ink-muted">
              Reading…
            </li>
          )}
          {outputs.error && (
            <li role="alert" className="ps-11 pe-2.5 py-1 text-xs text-error-ink">
              {describeError(outputs.error)}
            </li>
          )}
          {outputs.data?.items.map((output) => {
            const Mark = OUTPUT_MARK[output.kind]
            return (
              <SidebarMenuSubItem key={output.outputId} className={TREE_TICK}>
                <SidebarMenuSubButton
                  data-appearance-recipe="ui.label"
                  title={`${output.title}, from its session`}
                  className="w-full translate-x-0 ps-11 pe-2.5 hover:bg-hover"
                  render={
                    <Link
                      to="/c/$threadId"
                      params={{ threadId: output.threadId }}
                    />
                  }
                >
                  <Mark aria-hidden className="text-ink-muted" />
                  <span className="min-w-0 flex-1 truncate">{output.title}</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )
          })}
        </SidebarMenuSub>
      </FilesystemItem>
    </SidebarMenuSubItem>
  )
}

function PinOrderItems({ index, count }: { index: number; count: number }) {
  const movePin = useSidebarPrefs((s) => s.movePin)
  return (
    <>
      <MenuItem
        disabled={index === 0}
        onClick={() => movePin(index, index - 1)}
      >
        <Icon.ArrowUp className="size-4" />
        Move up in Pinned
      </MenuItem>
      <MenuItem
        disabled={index === count - 1}
        onClick={() => movePin(index, index + 1)}
      >
        <Icon.ArrowDown className="size-4" />
        Move down in Pinned
      </MenuItem>
      <MenuSeparator />
    </>
  )
}

/**
 * Pinned items rendered in T3's composable card grammar instead of skeuomorphic
 * 3-across folder/document tiles: pinned threads render as full 3-band composable
 * cards (`variant="card"`), and pinned projects render as compact monogram rows.
 */
function PinnedGroup({
  projects,
  byId,
}: {
  projects: readonly ProjectEntry[]
  byId: ReadonlyMap<string, ThreadEntry>
}) {
  const pins = useSidebarPrefs((s) => s.pins)
  const togglePin = useSidebarPrefs((s) => s.togglePin)
  const { projectId: openProjectId } = useParams({ strict: false })

  type PinnedEntry =
    | { kind: 'project'; pin: Pin; project: ProjectEntry; index: number }
    | { kind: 'thread'; pin: Pin; thread: ThreadEntry; index: number }

  const entries = pins.flatMap<PinnedEntry>((pin, index) => {
    if (pin.kind === 'project') {
      const project = projects.find((p) => p.projectId === pin.id)
      return project ? [{ kind: 'project', pin, project, index }] : []
    }
    const thread = byId.get(pin.id)
    return thread ? [{ kind: 'thread', pin, thread, index }] : []
  })

  if (entries.length === 0) return null

  return (
    <SidebarGroup data-slot="pinned-group" className={GROUP}>
      <SidebarMenuSub className="mx-0 translate-x-0 gap-1 border-l-0 px-0 *:before:hidden">
        {entries.map((entry) => {
          if (entry.kind === 'thread') {
            return (
              <ThreadRow
                key={`thread:${entry.thread.threadId}`}
                thread={entry.thread}
                place="pinned"
                variant="card"
                pinOrder={{ index: entry.index, count: pins.length }}
              />
            )
          }
          const current = openProjectId === entry.project.projectId
          return (
            <SidebarMenuSubItem
              key={`project:${entry.project.projectId}`}
              className={TREE_TICK}
            >
              <ContextMenu.Root>
                <ContextMenu.Trigger
                  data-pinned-tile="project"
                  aria-current={current ? 'page' : undefined}
                  render={
                    <SidebarMenuSubButton
                      data-appearance-recipe="ui.section"
                      className="min-h-(--appearance-navigation-min,2.25rem) w-full translate-x-0 gap-2 px-2 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
                      render={
                        <Link
                          to="/projects/$projectId"
                          params={{ projectId: entry.project.projectId }}
                          onClick={() =>
                            useShell
                              .getState()
                              .setProjectId(entry.project.projectId)
                          }
                        />
                      }
                    />
                  }
                >
                  <ProjectName name={entry.project.title} />
                  <PinIcon
                    aria-hidden="true"
                    className="text-ink-faint size-3 shrink-0 rotate-12"
                  />
                </ContextMenu.Trigger>
                <MenuPopup anchor={undefined} className="min-w-48">
                  <PinOrderItems index={entry.index} count={pins.length} />
                  <MenuItem onClick={() => togglePin(entry.pin)}>
                    <Icon.Unpin className="size-4" />
                    Unpin
                  </MenuItem>
                </MenuPopup>
              </ContextMenu.Root>
            </SidebarMenuSubItem>
          )
        })}
      </SidebarMenuSub>
    </SidebarGroup>
  )
}

/**
 * Unfiled sessions (`No project`), wearing T3's dashed-square monogram and
 * accepting dropped threads to remove them from their projects.
 */
function ChatsGroup({
  threads,
  starting,
  onNewChat,
  first = CHATS_SHOWN,
}: {
  threads: readonly ThreadEntry[]
  starting: boolean
  onNewChat: () => void
  first?: number
}) {
  const { icons } = useContext(PanelContext)
  const [open, setOpen] = useSectionOpen('unsorted-group', true)
  const { setNodeRef, isOver, active } = useDroppable({
    id: 'unsorted',
    data: { projectId: null } satisfies DropTarget,
  })
  const accepting = isOver && takes(active, null)
  const expanded = open || starting

  return (
    <SidebarGroup
      ref={setNodeRef}
      className={cn(GROUP, 'flex-1', accepting && dropRing)}
    >
      <Collapsible open={expanded} onOpenChange={setOpen}>
        <div className="group/noproject flex w-full min-w-0 items-center gap-0.5 rounded-md pe-1 hover:bg-hover/65">
          <CollapsibleTrigger
            aria-label={expanded ? 'Hide unfiled sessions' : 'Show unfiled sessions'}
            className="focus-visible:outline-focus flex min-h-(--appearance-navigation-min,2.25rem) min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-start outline-none focus-visible:outline-2"
          >
            {icons && <NoProjectMonogram />}
            <span
              data-appearance-recipe="ui.section"
              className="text-ink-muted min-w-0 flex-1 truncate"
            >
              No project
            </span>
            {!expanded && threads.length > 0 && (
              <span
                data-appearance-recipe="metadata"
                className="text-ink-muted shrink-0 px-1 tabular-nums"
              >
                {threads.length}
              </span>
            )}
          </CollapsibleTrigger>
          <button
            type="button"
            aria-label="New chat"
            title="New chat"
            onClick={onNewChat}
            className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus flex size-6 shrink-0 items-center justify-center rounded-md opacity-0 outline-none group-focus-within/noproject:opacity-100 group-hover/noproject:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 pointer-coarse:size-11 pointer-coarse:opacity-100"
          >
            <Icon.Add className="size-3.5" />
          </button>
          <button
            type="button"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => setOpen(!expanded)}
            className="text-ink-muted flex size-6 shrink-0 items-center justify-center rounded-md"
          >
            <ChevronDown
              className={cn(
                'size-3.5 transition-transform duration-(--duration-snap) ease-snap',
                !expanded && '-rotate-90',
              )}
            />
          </button>
        </div>
        <CollapsiblePanel className={panelMotion}>
          <SidebarMenuSub className="mx-0 translate-x-0 gap-0.5 border-0 px-0 py-0.5 *:before:hidden">
            {starting && <StartingRow />}
            <ThreadRows
              threads={threads}
              place="unsorted"
              variant="card"
              first={first}
            />
          </SidebarMenuSub>
        </CollapsiblePanel>
      </Collapsible>
    </SidebarGroup>
  )
}

/**
 * Quiet T3-style bottom Settled shelf (`Settled   N >`) collecting older idle
 * sessions without active runs or pending attention for quick recall.
 */
function SettledGroup({
  threads,
  readAtMs,
  afterHours = 24,
  limit = 10,
}: {
  readonly threads: readonly ThreadEntry[]
  readonly readAtMs: number
  readonly afterHours?: number
  readonly limit?: number
}) {
  const [open, setOpen] = useSectionOpen('settled-shelf', false)
  const settledAgeMs = afterHours * HOUR_MS
  const settledThreads = useMemo(
    () =>
      readAtMs <= 0
        ? []
        : threads
            .filter(
              (thread) =>
                !thread.attention.running &&
                thread.attention.reasons.length === 0 &&
                readAtMs - lastMoved(thread) >= settledAgeMs,
            )
            .sort((a, b) => lastMoved(b) - lastMoved(a)),
    [threads, readAtMs, settledAgeMs],
  )

  if (settledThreads.length === 0) return null

  const visible = Number.isFinite(limit)
    ? settledThreads.slice(0, limit)
    : settledThreads

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div
        data-slot="settled-group"
        className="border-separator/45 mt-2 border-t pt-1.5"
      >
        <CollapsibleTrigger className="text-ink-muted hover:bg-hover/65 hover:text-ink focus-visible:outline-focus flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-start outline-none focus-visible:outline-2">
          <span
            data-appearance-recipe="ui.label"
            className="min-w-0 flex-1 truncate"
          >
            Settled
          </span>
          <span
            data-appearance-recipe="metadata"
            className="text-ink-muted shrink-0 tabular-nums"
          >
            {settledThreads.length}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-3.5 shrink-0 transition-transform duration-(--duration-snap) ease-snap',
              !open && '-rotate-90',
            )}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel className={panelMotion}>
          <SidebarMenuSub className="mx-0 mt-1 translate-x-0 gap-0.5 border-l-0 px-0 *:before:hidden">
            {visible.map((thread) => (
              <ThreadRow
                key={`settled:${thread.threadId}`}
                thread={thread}
                place="settled"
                variant="card"
                settled
              />
            ))}
          </SidebarMenuSub>
        </CollapsiblePanel>
      </div>
    </Collapsible>
  )
}

function SidebarSearch({
  views,
  organization,
  query,
  onQueryChange,
  onNewThread,
  onNewProject,
  onCustomizeRows,
}: {
  views: ReturnType<typeof useOrganizedViews>
  organization: OrganizationRead | undefined
  query: string
  onQueryChange: (query: string) => void
  onNewThread: () => void
  onNewProject: () => void
  onCustomizeRows: () => void
}) {
  const navigate = useNavigate()
  const tenant = useTenant()
  const control = useLibrarianControl()
  const librarian = organization?.served ? organization.librarian : undefined
  const pins = useSidebarPrefs((s) => s.pins)
  const [activeId, setActiveId] = useState('')
  const threads = useMemo(() => {
    const titles = new Map(
      views.projects.map(({ project }) => [project.projectId, project.title]),
    )
    const listed = new Map<string, ThreadEntry>()
    for (const project of views.projects)
      for (const thread of project.threads) listed.set(thread.threadId, thread)
    for (const thread of views.unsorted) listed.set(thread.threadId, thread)
    return [...listed.values()]
      .sort((a, b) => lastMoved(b) - lastMoved(a))
      .map(
        (thread): SearchableThread => ({
          id: thread.threadId,
          title: thread.title || 'New chat',
          group: titles.get(primaryProjectId(thread)) ?? 'No project',
          preview: thread.summary?.text ?? '',
          pinned: isPinned(pins, { kind: 'thread', id: thread.threadId }),
        }),
      )
  }, [views, pins])

  const matches = threads.filter((thread) => matchSearchQuery(thread, query))
  const active = matches.some((thread) => thread.id === activeId)
    ? activeId
    : (matches.find((thread) => thread.pinned) ?? matches[0])?.id ?? ''
  const open = (threadId: string) => {
    const thread = views.byId.get(threadId)
    if (thread) useShell.getState().setProjectId(primaryProjectId(thread))
    onQueryChange('')
    void navigate({ to: '/c/$threadId', params: { threadId } })
  }

  return (
    <ThreadSearch
      threads={threads}
      query={query}
      onQueryChange={onQueryChange}
      activeId={active}
      onActiveChange={setActiveId}
      onSelect={open}
      placeholder="Search"
      listWhenEmpty={false}
      data-sidebar-search=""
      adjacentAction={
        <div className="flex shrink-0 items-center gap-0.5">
          <Menu>
            <MenuTrigger
              aria-label="Workspace and sidebar options"
              title={tenant ? `Theorem · ${tenant}` : 'Workspace options'}
              className="text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-focus data-popup-open:bg-hover flex size-7 shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
            >
              <FolderPlus aria-hidden="true" className="size-4" />
            </MenuTrigger>
            <MenuPopup align="end" className="min-w-52">
              {tenant && (
                <>
                  <div className="text-ink-muted truncate px-2 py-1 text-xs">
                    Theorem · {tenant}
                  </div>
                  <MenuSeparator />
                </>
              )}
              <MenuItem onClick={onNewProject}>
                <Icon.Folder className="size-4" />
                New project
              </MenuItem>
              {librarian && (
                <MenuItem
                  onClick={() => control.mutate({ paused: !librarian.paused })}
                >
                  <Icon.Librarian className="size-4" />
                  {librarian.paused
                    ? 'Resume the Librarian'
                    : 'Pause the Librarian'}
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuLinkItem render={<Link to="/settings/appearance" />}>
                <Icon.Settings className="size-4" />
                Appearance settings
              </MenuLinkItem>
            </MenuPopup>
          </Menu>
          <CustomizeSidebar onArrangeRows={onCustomizeRows} />
          <button
            type="button"
            data-slot="sidebar-new-thread"
            data-cdf-role="primary-action"
            aria-label="New thread"
            title="New thread"
            onClick={onNewThread}
            className="text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-focus flex size-7 shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
          >
            <SquarePen aria-hidden="true" className="size-4" />
          </button>
        </div>
      }
      className={cn(
        'max-w-none gap-1 rounded-none border-0 bg-transparent p-0 dark:bg-transparent',
        query.trim() !== '' && 'min-h-0 flex-1',
      )}
      fieldClassName="min-h-8 rounded-md border-0 bg-transparent px-2 py-0 ring-0 hover:bg-hover/60 has-focus-visible:bg-raised/70 has-focus-visible:ring-1 has-focus-visible:ring-separator dark:bg-transparent pointer-coarse:min-h-11"
      listClassName="min-h-0 flex-1 overflow-y-auto pt-1"
    />
  )
}

/**
 * What chat has open, for the header under the search: the thread, or with none
 * open the project a new one would start in.
 */
function ChatContextHeader({
  views,
  projects,
  onNewThread,
}: {
  views: ReturnType<typeof useOrganizedViews>
  projects: readonly ProjectEntry[]
  onNewThread: (projectId?: string) => void
}) {
  const { threadId } = useParams({ strict: false })
  const activeProjectId = useShell((s) => s.projectId)
  const running = useAuiState((s) => s.thread.isRunning)
  const thread = threadId ? views.byId.get(threadId) : undefined
  const pin: Pin | undefined = thread
    ? { kind: 'thread', id: thread.threadId }
    : undefined
  const pinned = useSidebarPrefs((s) =>
    pin ? isPinned(s.pins, pin) : false,
  )
  const togglePin = useSidebarPrefs((s) => s.togglePin)
  const projectOf = (projectId: string | undefined) =>
    projects.find((entry) => entry.projectId === projectId)

  if (thread && pin) {
    const project = projectOf(primaryProjectId(thread))
    const state: ContextState | undefined =
      running || thread.attention.running
        ? { label: 'Working', tone: 'live' }
        : thread.attention.reasons.length > 0
          ? { label: 'Needs you', tone: 'warn' }
          : thread.later
            ? { label: 'Later', tone: 'quiet' }
            : undefined
    const moved = lastMoved(thread)
    const model: ContextModel = {
      kind: 'Thread',
      title: thread.title,
      untitled: 'New chat',
      mark: <Icon.Thread className="size-[18px]" />,
      state,
      note: thread.summary?.text,
      links: [
        ...(project && !project.isInbox
          ? [
              {
                label: 'Project',
                Mark: Icon.Folder,
                value: project.title,
              } satisfies ContextLink,
            ]
          : []),
        ...(moved > 0
          ? [
              {
                label: 'Last message',
                Mark: Icon.History,
                value: `${formatDistanceToNowStrict(moved)} ago`,
              } satisfies ContextLink,
            ]
          : []),
      ],
      actions: [
        {
          label: pinned ? 'Unpin' : 'Pin',
          title: pinned
            ? 'Take this thread out of Pinned'
            : 'Keep this thread at the top of the sidebar',
          onAct: () => togglePin(pin),
        },
        {
          label: 'New thread',
          primary: true,
          title: project
            ? `Start a thread in ${project.title}`
            : 'Start a thread',
          onAct: () => onNewThread(project?.projectId),
        },
      ],
    }
    return <ContextHeader model={model} />
  }

  const project =
    projectOf(activeProjectId) ?? projects.find((entry) => entry.isInbox)
  if (!project) return null
  // Counted from the threads the list below shows, so the two never disagree.
  const filed = views.projects.find(
    (entry) => entry.project.projectId === project.projectId,
  )
  const model: ContextModel = {
    kind: filed ? 'Project' : 'Chats',
    title: filed ? project.title : 'All threads',
    mark: <Icon.Folder className="size-[18px]" />,
    note: filed ? project.state?.text : undefined,
    facts: filed
      ? [
          { label: 'Threads', value: filed.threads.length },
          { label: 'Outputs', value: project.outputCount },
        ]
      : [
          { label: 'Threads', value: views.byId.size },
          { label: 'Projects', value: views.projects.length },
          { label: 'Need you', value: views.attention.length },
        ],
    actions: [
      {
        label: 'New thread',
        primary: true,
        title: filed ? `Start a thread in ${project.title}` : 'Start a thread',
        onAct: () => onNewThread(project.projectId),
      },
    ],
  }
  return <ContextHeader model={model} />
}

function useFreshAfterRuns(known: (threadId: string) => boolean) {
  const client = useQueryClient()
  const { threadId } = useParams({ strict: false })
  const running = useAuiState((s) => s.thread.isRunning)
  const missing = threadId !== undefined && !known(threadId)
  useEffect(() => {
    void client.invalidateQueries({ queryKey: organizationKey })
  }, [client, running, missing])
}

function OpenSection() {
  const { views, organization, onNewThread } = useContext(PanelContext)
  return (
    <div className="-mx-1.5 shrink-0">
      <ChatContextHeader
        views={views}
        projects={organization?.projects ?? []}
        onNewThread={onNewThread}
      />
    </div>
  )
}

function PinnedSection() {
  const { views, organization } = useContext(PanelContext)
  return (
    <PinnedGroup projects={organization?.projects ?? []} byId={views.byId} />
  )
}

function SettledSection({ config }: NavModuleProps) {
  const { organization, readAtMs } = useContext(PanelContext)
  const afterHours = parseLimitOption(config.afterHours, 24)
  const limit = parseLimitOption(config.limit, 10)
  return (
    <SettledGroup
      threads={organization?.threads ?? []}
      readAtMs={readAtMs}
      afterHours={afterHours}
      limit={limit}
    />
  )
}

function ThreadsSection({ config }: NavModuleProps) {
  const { pending, startingIn } = useContext(PanelContext)
  const by = (config.group as SidebarGrouping | undefined) ?? 'project'
  const threadSort =
    (config.sort as SidebarThreadSort | undefined) ?? 'default'
  const groupSort =
    (config.groupSort as SidebarGroupSort | undefined) ?? 'default'
  const showUnrecorded = config.unrecorded !== 'hidden'
  const limitOption = config.limit
  const projectLimit = parseLimitOption(limitOption, THREADS_SHOWN)
  const chatsLimit =
    limitOption === undefined || limitOption === '4'
      ? CHATS_SHOWN
      : projectLimit
  const ungroupedLimit =
    limitOption === undefined || limitOption === '4'
      ? UNGROUPED_SHOWN
      : projectLimit

  return (
    <>
      {pending && (
        <SidebarMenu className="gap-0.5">
          {Array.from({ length: 4 }, (_, index) => (
            <SidebarMenuSkeleton key={index} />
          ))}
        </SidebarMenu>
      )}
      {/* Listed by project, a new thread shows under the one it will be in. */}
      {by !== 'project' && startingIn !== undefined && (
        <SidebarMenuSub className={ROW_LIST}>
          <StartingRow />
        </SidebarMenuSub>
      )}
      {by === 'project' ? (
        <ByProject
          threadSort={threadSort}
          groupSort={groupSort}
          projectLimit={projectLimit}
          chatsLimit={chatsLimit}
        />
      ) : by === 'none' ? (
        <Ungrouped threadSort={threadSort} limit={ungroupedLimit} />
      ) : (
        <Grouped
          by={by}
          threadSort={threadSort}
          groupSort={groupSort}
          showUnrecorded={showUnrecorded}
          projectLimit={projectLimit}
        />
      )}
    </>
  )
}

/** The person's projects in their own order (or chosen group sort), then the threads in none. */
function ByProject({
  threadSort,
  groupSort,
  projectLimit,
  chatsLimit,
}: {
  threadSort: SidebarThreadSort
  groupSort: SidebarGroupSort
  projectLimit: number
  chatsLimit: number
}) {
  const { views, organization, startingIn, onNewThread, placeProject } =
    useContext(PanelContext)
  const orderedProjects = useMemo(
    () =>
      sortProjectGroups(views.projects, groupSort).map((entry) => ({
        ...entry,
        threads: sortThreads(entry.threads, threadSort),
      })),
    [views.projects, groupSort, threadSort],
  )
  const sortedUnsorted = useMemo(
    () => sortThreads(views.unsorted, threadSort),
    [views.unsorted, threadSort],
  )
  const count = orderedProjects.length
  const manualOrder = groupSort === 'default'
  return (
    <>
      <SidebarGroup className={GROUP}>
        <SidebarMenu className="gap-0.5">
          <SortableContext
            items={orderedProjects.map(({ project }) =>
              projectItem(project.projectId),
            )}
            strategy={verticalListSortingStrategy}
          >
            {orderedProjects.map(({ project, threads }, index) => (
              <ProjectNode
                key={project.projectId}
                project={project}
                threads={threads}
                starting={startingIn === project.projectId}
                served={organization?.served ?? false}
                onNewThread={onNewThread}
                first={projectLimit}
                onMove={{
                  up:
                    manualOrder && index > 0
                      ? () => placeProject(index, index - 1)
                      : undefined,
                  down:
                    manualOrder && index < count - 1
                      ? () => placeProject(index, index + 1)
                      : undefined,
                }}
              />
            ))}
          </SortableContext>
        </SidebarMenu>
      </SidebarGroup>
      <ChatsGroup
        threads={sortedUnsorted}
        starting={startingIn === null}
        onNewChat={() => onNewThread()}
        first={chatsLimit}
      />
    </>
  )
}

/** Every thread in one list, ordered by the chosen sort (newest activity by default). */
function Ungrouped({
  threadSort,
  limit,
}: {
  threadSort: SidebarThreadSort
  limit: number
}) {
  const { views } = useContext(PanelContext)
  const effectiveSort = threadSort === 'default' ? 'recent' : threadSort
  const threads = useMemo(
    () => sortThreads([...views.byId.values()], effectiveSort),
    [views, effectiveSort],
  )
  return (
    <SidebarMenuSub className={ROW_LIST}>
      <ThreadRows
        threads={threads}
        place="all"
        variant="card"
        first={limit}
      />
    </SidebarMenuSub>
  )
}

/** The projects under the machine, or the provider, their threads last ran on. */
function Grouped({
  by,
  threadSort,
  groupSort,
  showUnrecorded,
  projectLimit,
}: {
  by: 'machine' | 'provider'
  threadSort: SidebarThreadSort
  groupSort: SidebarGroupSort
  showUnrecorded: boolean
  projectLimit: number
}) {
  const { views } = useContext(PanelContext)
  const machineLabels = useSidebarPrefs((s) => s.machineLabels)
  const { data: modelCatalog } = useModelCatalog()
  const groups = useMemo(
    () =>
      groupThreads(
        by,
        { projects: views.projects, unfiled: views.unsorted },
        {
          groupSort,
          threadSort,
          showUnrecorded,
          machineLabels,
          catalog: modelCatalog,
        },
      ),
    [by, views, groupSort, threadSort, showUnrecorded, machineLabels, modelCatalog],
  )
  return groups.map((group) => (
    <GroupSection key={group.key} group={group} projectLimit={projectLimit} />
  ))
}

function GroupSection({
  group,
  projectLimit,
}: {
  group: ThreadGroup
  projectLimit: number
}) {
  const [open, setOpen] = useSectionOpen(`group:${group.key}`, true)
  const Machine = group.machine?.kind === 'local' ? Monitor : Server
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="thread-group"
      className="border-separator [[data-slot=thread-group]+&]:mt-2 [[data-slot=thread-group]+&]:border-t [[data-slot=thread-group]+&]:pt-0.5"
    >
      <h3>
        <CollapsibleTrigger className="group/heading hover:bg-hover focus-visible:outline-focus flex min-h-8 w-full items-center gap-2 rounded-lg ps-1.5 pe-2 text-start text-sm font-semibold outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 pointer-coarse:min-h-11">
          {group.machine && (
            <Machine
              aria-hidden="true"
              strokeWidth={1.75}
              className="text-ink-faint size-4 shrink-0 p-px"
            />
          )}
          {group.vendor && (
            <ModelMark
              vendor={group.vendor}
              className="text-ink-muted size-3.5"
            />
          )}
          <span className="min-w-0 flex-1 truncate">{group.label}</span>
          {!open && (
            <span className="text-ink-muted text-xs font-normal tabular-nums">
              {group.count}
            </span>
          )}
          <ChevronDown
            aria-hidden="true"
            className="text-ink-muted size-3.5 shrink-0 -rotate-90 transition-transform duration-(--duration-snap) ease-snap group-data-panel-open/heading:rotate-0"
          />
        </CollapsibleTrigger>
      </h3>
      <CollapsiblePanel className={panelMotion}>
        {group.projects.map(({ project, threads }) => (
          <GroupedProject
            key={project.projectId}
            id={`${group.key}:${project.projectId}`}
            project={project}
            threads={threads}
            first={projectLimit}
          />
        ))}
        {group.unfiled.length > 0 && (
          <GroupedUnfiled
            id={`${group.key}:unsorted`}
            showHeading={group.projects.length > 0}
            threads={group.unfiled}
            first={projectLimit}
          />
        )}
      </CollapsiblePanel>
    </Collapsible>
  )
}

/** One project's threads within a Machine/Provider group: collapsible, with actions and drop support. */
function GroupedProject({
  id,
  project,
  threads,
  first,
}: {
  id: string
  project: ProjectEntry
  threads: readonly ThreadEntry[]
  first: number
}) {
  const { organization, onNewThread } = useContext(PanelContext)
  const [open, setOpen] = useSectionOpen(`grouped-project:${id}`, true)
  const [editingState, setEditingState] = useState(false)
  const pin: Pin = { kind: 'project', id: project.projectId }
  const pinned = useSidebarPrefs((s) => isPinned(s.pins, pin))
  const togglePin = useSidebarPrefs((s) => s.togglePin)
  const { projectId: openProjectId } = useParams({ strict: false })
  const current = openProjectId === project.projectId
  const served = organization?.served ?? false
  const { data: hasGraph } = useQuery({
    ...organizationQuery(),
    select: (read) => projectHasSessionGraph(read, project.projectId),
  })
  const aggregateTone = useMemo(
    () => resolveProjectAggregateTone(threads, project.outputCount),
    [threads, project.outputCount],
  )
  const { setNodeRef, isOver, active } = useDroppable({
    id: `grouped:${id}`,
    data: { projectId: project.projectId } satisfies DropTarget,
  })
  const subtree = `grouped-project-tree-${id}`

  const projectMenuItems = (
    <>
      <MenuItem onClick={() => onNewThread(project.projectId)}>
        <Icon.NewChat className="size-4" />
        New thread here
      </MenuItem>
      <MenuItem onClick={() => togglePin(pin)}>
        {pinned ? (
          <Icon.Unpin className="size-4" />
        ) : (
          <Icon.Pin className="size-4" />
        )}
        {pinned ? 'Unpin' : 'Pin'}
      </MenuItem>
      {served && (
        <MenuItem onClick={() => setEditingState(true)}>
          <Icon.Notes className="size-4" />
          Where it stands
        </MenuItem>
      )}
      {hasGraph && (
        <MenuLinkItem
          render={
            <Link
              to="/spaces"
              search={{
                sessions: scopeParam({
                  kind: 'project',
                  projectId: project.projectId,
                }),
              }}
            />
          }
        >
          <Icon.Graph className="size-4" />
          Open graph
        </MenuLinkItem>
      )}
    </>
  )

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'group/project',
        isOver && takes(active, project.projectId) && dropRing,
      )}
    >
      <FilesystemItem
        open={open}
        row={
          <div
            data-slot="project-row"
            data-organize-row={current ? 'primary' : undefined}
            className={cn(
              'flex w-full min-w-0 items-center gap-0.5 rounded-md pe-1 hover:bg-hover/65',
              current && 'bg-selected/85 ring-separator/60 ring-1 ring-inset',
            )}
          >
            <ContextMenu.Root>
              <ContextMenu.Trigger
                render={
                  <SidebarMenuButton
                    className="min-h-7.5 min-w-0 flex-1 gap-2 px-2.5 hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
                    render={
                      <Link
                        to="/projects/$projectId"
                        params={{ projectId: project.projectId }}
                        onClick={() =>
                          useShell.getState().setProjectId(project.projectId)
                        }
                      />
                    }
                  />
                }
              >
                <ProjectName name={project.title} />
              </ContextMenu.Trigger>
              <MenuPopup anchor={undefined} className="min-w-48">
                {projectMenuItems}
              </MenuPopup>
            </ContextMenu.Root>

            <ProjectStateDialog
              project={project}
              open={editingState}
              onOpenChange={setEditingState}
            />

            <ProjectStatusDot tone={aggregateTone} />

            <span className="relative z-[2] flex shrink-0 items-center">
              {!open && threads.length > 0 && (
                <span
                  data-slot="project-collapsed-count"
                  data-appearance-recipe="metadata"
                  aria-label={`${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}`}
                  className="text-ink-muted shrink-0 px-1.5 tabular-nums group-focus-within/project:hidden group-hover/project:hidden"
                >
                  {threads.length}
                </span>
              )}
              <span className="hidden shrink-0 items-center gap-0.5 group-focus-within/project:flex group-hover/project:flex pointer-coarse:flex">
                <Menu>
                  <MenuTrigger
                    aria-label={`More options for ${project.title}`}
                    className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus data-popup-open:bg-selected flex size-6 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
                  >
                    <Icon.More className="size-3.5" />
                  </MenuTrigger>
                  <MenuPopup side="right" align="start" className="min-w-48">
                    {projectMenuItems}
                  </MenuPopup>
                </Menu>
                <button
                  type="button"
                  aria-label={`New thread in ${project.title}`}
                  title={`New thread in ${project.title}`}
                  className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus flex size-6 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
                  onClick={() => onNewThread(project.projectId)}
                >
                  <Icon.Add className="size-3.5" />
                </button>
              </span>
            </span>

            <button
              type="button"
              aria-expanded={open}
              aria-controls={subtree}
              aria-label={`${open ? 'Hide' : 'Show'} sessions in ${project.title}`}
              onClick={() => setOpen(!open)}
              className="text-ink-muted hover:bg-selected hover:text-ink focus-visible:outline-focus relative z-[2] flex size-6 shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
            >
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  'size-3.5 transition-transform duration-(--duration-snap) ease-snap',
                  !open && '-rotate-90',
                )}
              />
            </button>
          </div>
        }
      >
        <SidebarMenuSub id={subtree} className={ROW_LIST}>
          <ThreadRows
            threads={threads}
            place={project.projectId}
            listKey={id}
            variant="folder"
            first={first}
          />
        </SidebarMenuSub>
      </FilesystemItem>
    </div>
  )
}

function GroupedUnfiled({
  id,
  showHeading,
  threads,
  first,
}: {
  id: string
  showHeading: boolean
  threads: readonly ThreadEntry[]
  first: number
}) {
  const { setNodeRef, isOver, active } = useDroppable({
    id: `grouped:${id}`,
    data: { projectId: null } satisfies DropTarget,
  })
  return (
    <div
      ref={setNodeRef}
      className={cn(isOver && takes(active, null) && dropRing)}
    >
      {showHeading && (
        <p className="text-ink-muted flex min-h-7.5 items-center px-2.5 text-sm font-medium">
          No project
        </p>
      )}
      <SidebarMenuSub className={ROW_LIST}>
        <ThreadRows
          threads={threads}
          place="unsorted"
          listKey={id}
          variant="card"
          first={first}
        />
      </SidebarMenuSub>
    </div>
  )
}

const THREADS_MODULE = 'theorem.organize.threads'

const section = (
  id: string,
  label: string,
  Component: NavModule['Component'],
  extra: Partial<NavModule> = {},
) =>
  registerNavModule({
    id,
    label,
    provider: 'theorem.organize',
    role: 'objects',
    scopes: [SIDEBAR],
    Component,
    ...extra,
  })

registerNavProvider({ id: 'theorem.organize', label: 'Chat' })
section('theorem.organize.open', 'What is open', OpenSection, {
  role: 'activity',
})
section('theorem.organize.pinned', 'Pinned', PinnedSection)
section(THREADS_MODULE, 'Threads', ThreadsSection, {
  options: [
    {
      key: 'group',
      label: 'Group by',
      choices: [
        { value: 'project', label: 'Project' },
        { value: 'machine', label: 'Machine' },
        { value: 'provider', label: 'Provider' },
        { value: 'none', label: 'Nothing' },
      ],
      default: 'project',
    },
    {
      key: 'sort',
      label: 'Sort threads by',
      choices: [
        { value: 'default', label: 'Project default' },
        { value: 'recent', label: 'Recent' },
        { value: 'created', label: 'Created' },
        { value: 'title', label: 'A–Z' },
      ],
      default: 'default',
    },
    {
      key: 'groupSort',
      label: 'Sort groups by',
      choices: [
        { value: 'default', label: 'Default' },
        { value: 'recent', label: 'Recent' },
        { value: 'title', label: 'A–Z' },
        { value: 'count', label: 'Count' },
      ],
      default: 'default',
    },
    {
      key: 'unrecorded',
      label: 'Unrecorded groups',
      choices: [
        { value: 'shown', label: 'Shown' },
        { value: 'hidden', label: 'Hidden' },
      ],
      default: 'shown',
    },
    {
      key: 'limit',
      label: 'Show per group',
      choices: [
        { value: '4', label: '4' },
        { value: '8', label: '8' },
        { value: '15', label: '15' },
        { value: 'all', label: 'All' },
      ],
      default: '4',
    },
    {
      key: 'icons',
      label: 'Icons beside project names',
      choices: [
        { value: 'hidden', label: 'Hidden' },
        { value: 'shown', label: 'Shown' },
      ],
      default: 'hidden',
    },
  ],
})
section('theorem.organize.settled', 'Settled', SettledSection, {
  role: 'history',
  options: [
    {
      key: 'afterHours',
      label: 'Settle after',
      choices: [
        { value: '12', label: '12h' },
        { value: '24', label: '24h' },
        { value: '72', label: '3d' },
        { value: '168', label: '7d' },
      ],
      default: '24',
    },
    {
      key: 'limit',
      label: 'Show up to',
      choices: [
        { value: '10', label: '10' },
        { value: '25', label: '25' },
        { value: 'all', label: 'All' },
      ],
      default: '10',
    },
  ],
})
registerComposition({
  id: SIDEBAR,
  label: 'Chat',
  modules: [
    { id: 'open', module: 'theorem.organize.open', label: 'What is open' },
    { id: 'pinned', module: 'theorem.organize.pinned', label: 'Pinned' },
    { id: 'threads', module: THREADS_MODULE, label: 'Threads' },
    { id: 'settled', module: 'theorem.organize.settled', label: 'Settled' },
  ],
})

export function OrganizedPanel() {
  const { data, error, isPending, dataUpdatedAt } = useOrganization()
  const navigate = useNavigate()
  const create = useCreateProject()
  const views = useOrganizedViews()
  const [query, setQuery] = useState('')
  const [customizingRows, setCustomizingRows] = useState(false)
  const searching = query.trim() !== ''
  useRevealOpenThread(views)
  useFreshAfterRuns((threadId) => views.byId.has(threadId))

  const inbox = data?.projects.find((project) => project.isInbox)
  const startingIn = useStartingIn()
  const startingUnsorted =
    startingIn !== undefined &&
    (startingIn === inbox?.projectId ||
      !views.projects.some((p) => p.project.projectId === startingIn))

  const newThread = (projectId = inbox?.projectId) => {
    const shell = useShell.getState()
    if (projectId) {
      shell.setProjectId(projectId)
      if (projectId !== inbox?.projectId)
        shell.setOrganizeOpen(`project:${projectId}`, true)
    }
    void navigate({ to: '/' }).then(() =>
      requestAnimationFrame(() => void focusComposer()),
    )
  }

  const { threadId: openThreadId } = useParams({ strict: false })
  const listRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  useGlideHighlight(listRef, pillRef, HIGHLIGHTED, 'data-organize-row')

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if ((event.target as HTMLElement).closest('input, [role="menu"]')) return
    const items = [
      ...(listRef.current?.querySelectorAll<HTMLElement>(
        'a[href^="/c/"], a[href^="/projects/"], [data-slot="thread-group"] h3 button',
      ) ?? []),
    ]
    if (!items.length) return
    const focused = (event.target as HTMLElement).closest<HTMLElement>(
      'a[href^="/c/"], a[href^="/projects/"], [data-slot="thread-group"] h3 button',
    )
    const openHref = openThreadId ? `/c/${openThreadId}` : undefined
    const at = focused
      ? items.indexOf(focused)
      : items.findIndex((el) => el.getAttribute('href') === openHref)
    const rows = items.map((_, index) => String(index))
    const next = neighbour(
      rows,
      at < 0 ? undefined : String(at),
      event.key === 'ArrowDown' ? 1 : -1,
    )
    if (next === undefined) return
    event.preventDefault()
    items[Number(next)]?.focus()
  }

  const prunePins = useSidebarPrefs((s) => s.prunePins)
  useEffect(() => {
    const exists = data && livePins(data)
    if (exists) prunePins(exists)
  }, [data, prunePins])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )
  const mover = useMoveThread()
  const [dragging, setDragging] = useState<RowDrag>()
  const [sorting, setSorting] = useState(false)
  const projectIds = views.projects.map(({ project }) => project.projectId)
  const projectItems = projectIds.map(projectItem)
  const setProjectOrder = useShell((s) => s.setProjectOrder)

  const createProject = () => {
    if (create.isPending) return
    create.mutate('New project', {
      onSuccess: ({ record }) => {
        setProjectOrder([record.projectId, ...projectIds])
        void navigate({
          to: '/projects/$projectId',
          params: { projectId: record.projectId },
          search: { naming: true },
        })
      },
    })
  }
  const [reorderStatus, setReorderStatus] = useState('')
  const placeProject = (from: number, to: number) => {
    if (from < 0 || to < 0 || from === to || to >= projectIds.length) return
    const movedTitle = views.projects[from]?.project.title ?? 'Project'
    setProjectOrder(arrayMove(projectIds, from, to))
    setReorderStatus(
      `Moved ${movedTitle} to position ${to + 1} of ${projectIds.length}`,
    )
  }
  const onDragStart = ({ active }: DragStartEvent) => {
    if (threadOf(active)) setDragging(active.data.current as RowDrag)
    else setSorting(true)
  }
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(undefined)
    setSorting(false)
    cancelReleaseClick()
    if (!over) return
    const drag = active.data.current as Partial<RowDrag>
    if (!drag.thread || drag.from === undefined) {
      placeProject(
        projectItems.indexOf(String(active.id)),
        projectItems.indexOf(String(over.id)),
      )
      return
    }
    const target = over.data.current as Partial<DropTarget> | undefined
    if (!target || !('projectId' in target)) return
    const projectId = target.projectId ?? null
    mover.move(drag.thread, drag.from, projectId)
    if (projectId)
      useShell.getState().setOrganizeOpen(`project:${projectId}`, true)
  }
  const onDragCancel = () => {
    setDragging(undefined)
    setSorting(false)
    cancelReleaseClick()
  }

  const tree = useMemo(
    () => ({
      projects: data?.projects ?? [],
      views,
      served: data?.served ?? false,
      readAtMs: dataUpdatedAt,
      draggingAny: sorting || Boolean(dragging),
      onCustomizeRows: () => setCustomizingRows(true),
    }),
    [data, views, dataUpdatedAt, sorting, dragging],
  )

  const failure = error ?? mover.error ?? create.error
  const density = useSidebarPrefs((s) => s.density)
  const letterSpacing = useSidebarPrefs((s) => s.letterSpacing)
  const { instances: sections } = useSidebarSections()
  const list = sections.find((placed) => placed.module === THREADS_MODULE)
  const panel: PanelData = {
    views,
    organization: data,
    pending: isPending,
    readAtMs: dataUpdatedAt,
    startingIn: startingUnsorted ? null : startingIn,
    onNewThread: newThread,
    placeProject,
    icons: list ? configOf(list.definition, list).icons === 'shown' : false,
  }

  return (
    <div
      data-organize-panel
      data-sidebar-density={density}
      data-sidebar-tracking={letterSpacing}
      className="flex h-full flex-col"
    >
      <p role="status" className="sr-only">
        {reorderStatus}
      </p>
      <div
        className={cn(
          'flex shrink-0 flex-col px-1.5 pt-2 pb-1',
          searching && 'min-h-0 flex-1',
        )}
      >
        <SidebarSearch
          views={views}
          organization={data}
          query={query}
          onQueryChange={setQuery}
          onNewThread={() => newThread()}
          onNewProject={createProject}
          onCustomizeRows={() => setCustomizingRows(true)}
        />
      </div>
      <SharedThreadHoverProvider>
        {(dismissOnScroll) => (
          <SidebarContent
            hidden={searching}
            role="navigation"
            aria-label="Threads"
            onScrollCapture={dismissOnScroll}
            className="relative gap-0 px-1.5 pb-3"
          >
        <div
          ref={pillRef}
          aria-hidden
          style={{ opacity: 0 }}
          className={cn(
            'pointer-events-none absolute rounded-md bg-selected',
            sorting && 'invisible',
          )}
        />
        <PanelContext.Provider value={panel}>
        <OrganizeTree.Provider value={tree}>
          <DndContext
            sensors={sensors}
            collisionDetection={collide}
            modifiers={[keepProjectsInList]}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onDragCancel={onDragCancel}
          >
            <div
              ref={listRef}
              onKeyDown={onKeyDown}
              data-appearance-spacing-role="group-controls"
              className="flex flex-1 flex-col pt-1"
            >
              {failure && (
                <p role="alert" className="px-2 py-1 text-xs text-error-ink">
                  {describeError(failure)}
                </p>
              )}
              {sections.map((placed) => {
                const { definition } = placed
                if (!definition || placed.hidden) return null
                const { Component } = definition
                return (
                  <Component
                    key={placed.id}
                    instance={placed}
                    composition={SIDEBAR}
                    config={configOf(definition, placed)}
                    placement="body"
                  />
                )
              })}
            </div>
            <DragOverlay dropAnimation={null}>
              {dragging && (
                <div className="flex h-8 max-w-56 items-center gap-2 rounded-lg bg-raised px-2.5 text-sm font-medium shadow-md ring-1 ring-separator">
                  <span className="min-w-0 truncate">
                    {dragging.thread.title || 'New chat'}
                  </span>
                </div>
              )}
            </DragOverlay>
          </DndContext>
        </OrganizeTree.Provider>
        </PanelContext.Provider>
          </SidebarContent>
        )}
      </SharedThreadHoverProvider>
      <ThreadFromFailure />
      <SessionTypeDialog />
      <SidebarRowLayoutDialog
        open={customizingRows}
        onOpenChange={setCustomizingRows}
      />
    </div>
  )
}
