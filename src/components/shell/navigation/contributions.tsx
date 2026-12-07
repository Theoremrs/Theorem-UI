// SOURCING: the navigation catalog (lib/navigation/registry) and the panels each application already had: Chat's organized tree and the Workbench's sessions (components/organize), the Index, Notes and Pages panels, Spaces' canvas notes, Canvas's graph list, the shell's Explorer and the workspace folders. Each application contributes its provider, modules and default composition here; the compositor draws them all the same way.
import { Suspense, lazy } from 'react'
import type { ReactNode } from 'react'
import { SpaceNotes } from '@/components/canvas/space-notes'
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
} from '@/components/coss/sidebar'
import { IndexPanel } from '@/components/index/index-panel'
import { NotesPanel } from '@/components/notes/notes-panel'
import { installActiveWork } from '@/components/organize/active-work'
import { organize } from '@/components/organize/organized-panel'
import { workbench } from '@/components/organize/sessions-panel'
import { PagesPanel } from '@/components/pages/pages-panel'
import { FoldersSection } from '@/components/workspace/folders'
import {
  registerComposition,
  registerNavModule,
  registerNavProvider,
} from '@/lib/navigation/registry'
import type { NavModule, NavModuleProps } from '@/lib/navigation/registry'
import { Explorer } from '../explorer'
import { ProjectSwitcher } from '../project-switcher'
import { useActiveProject } from '../projects'

// Canvas's graph list loads with the canvas, not with every panel that imports this file.
const ProgramsPanel = lazy(() =>
  import('@/components/program/programs-panel').then((module) => ({
    default: module.ProgramsPanel,
  })),
)

/** A panel kept whole as one module: it fills the height the composition gives it. */
function Whole({ children }: { children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col">{children}</div>
}

function SpaceNotesModule() {
  const { project } = useActiveProject()
  return (
    <SidebarContent role="navigation" aria-label="Notes on the canvas">
      <SidebarGroup className="p-0">
        <SidebarGroupLabel className="px-2">Notes</SidebarGroupLabel>
        <SidebarGroupContent>
          {project && (
            <SpaceNotes
              key={project.projectId}
              projectId={project.projectId}
              title={project.title}
            />
          )}
        </SidebarGroupContent>
      </SidebarGroup>
    </SidebarContent>
  )
}

function FoldersModule({ config }: NavModuleProps) {
  return <FoldersSection fill={config.fill === 'fill'} />
}

function WorkbenchTitle() {
  return <ProjectSwitcher stay />
}

let installed = false

/** Registers every application's navigation once; a later call does nothing. */
export function installNavigation() {
  if (installed) return
  installed = true

  registerNavProvider({
    id: 'theorem.organize',
    label: 'Chat',
    Scope: organize.Scope,
  })
  registerNavProvider({
    id: 'theorem.sessions',
    label: 'Workbench',
    Scope: workbench.Scope,
  })
  registerNavProvider({ id: 'theorem.views', label: 'Views' })
  registerNavProvider({ id: 'theorem.workspace', label: 'Workspace' })

  const chat = (
    id: string,
    label: string,
    Component: NavModule['Component'],
    extra: Partial<NavModule> = {},
  ) =>
    registerNavModule({
      id: `theorem.organize.${id}`,
      label,
      provider: 'theorem.organize',
      role: 'objects',
      scopes: ['chat'],
      Component,
      ...extra,
    })
  chat('new-thread', 'New thread', organize.NewThread, {
    role: 'create',
    placements: ['header'],
  })
  chat('pinned', 'Pinned', organize.Pinned, {
    options: [
      {
        key: 'presentation',
        label: 'Show as',
        choices: [
          { value: 'rows', label: 'Rows' },
          { value: 'tiles', label: 'Tiles' },
        ],
        default: 'rows',
      },
    ],
  })
  chat('projects', 'Projects', organize.Projects, {
    options: [
      {
        key: 'limit',
        label: 'Show',
        choices: [
          { value: '5', label: '5' },
          { value: '10', label: '10' },
          { value: 'all', label: 'All' },
        ],
        default: 'all',
      },
    ],
  })
  chat('recent', 'Recent', organize.Recent, {
    role: 'history',
    grow: true,
    options: [
      {
        key: 'limit',
        label: 'Show',
        choices: [
          { value: '3', label: '3' },
          { value: '8', label: '8' },
          { value: 'all', label: 'All' },
        ],
        default: '8',
      },
    ],
  })
  chat('librarian', 'Librarian', organize.Librarian, {
    role: 'activity',
    placement: 'footer',
  })

  registerNavModule({
    id: 'theorem.sessions.destinations',
    label: 'Destinations',
    provider: 'theorem.sessions',
    role: 'destinations',
    scopes: ['ide'],
    Component: workbench.Destinations,
  })
  registerNavModule({
    id: 'theorem.sessions.sessions',
    label: 'Sessions',
    provider: 'theorem.sessions',
    role: 'objects',
    scopes: ['ide'],
    grow: true,
    options: [
      {
        key: 'files',
        label: 'Files',
        choices: [
          { value: 'shown', label: 'Under sessions' },
          { value: 'hidden', label: 'Hidden' },
        ],
        default: 'shown',
      },
      {
        key: 'grouping',
        label: 'Group',
        choices: [
          { value: 'sections', label: 'Sections' },
          { value: 'recent', label: 'Most recent' },
        ],
        default: 'sections',
      },
    ],
    Component: workbench.Sessions,
  })

  const view = (id: string, label: string, scope: string, Component: NavModule['Component']) =>
    registerNavModule({
      id: `theorem.views.${id}`,
      label,
      provider: 'theorem.views',
      role: 'view',
      scopes: [scope],
      grow: true,
      Component,
    })
  view('index', 'Index', 'index', () => (
    <Whole>
      <IndexPanel />
    </Whole>
  ))
  view('notes', 'Notes', 'notes', () => (
    <Whole>
      <NotesPanel switcher={<ProjectSwitcher stay />} />
    </Whole>
  ))
  view('pages', 'Pages', 'pages', () => (
    <Whole>
      <PagesPanel />
    </Whole>
  ))
  view('graphs', 'Graphs', 'canvas', () => (
    <Whole>
      <Suspense>
        <ProgramsPanel />
      </Suspense>
    </Whole>
  ))
  view('space-notes', 'Canvas notes', 'spaces', SpaceNotesModule)

  registerNavModule({
    id: 'theorem.workspace.explorer',
    label: 'Project files',
    provider: 'theorem.workspace',
    role: 'objects',
    scopes: ['files'],
    Component: Explorer,
  })
  registerNavModule({
    id: 'theorem.workspace.folders',
    label: 'Folders',
    provider: 'theorem.workspace',
    role: 'objects',
    scopes: ['files', 'index', 'pages', 'spaces', 'canvas'],
    Component: FoldersModule,
  })

  const folders = { id: 'folders', module: 'theorem.workspace.folders', label: 'Folders' }
  registerComposition({
    id: 'chat',
    label: 'Chat',
    Title: organize.Title,
    search: { label: 'Search threads', Component: organize.Search },
    providers: ['theorem.organize'],
    keepMounted: true,
    modules: [
      { id: 'new-thread', module: 'theorem.organize.new-thread', label: 'New thread' },
      { id: 'pinned', module: 'theorem.organize.pinned', label: 'Pinned' },
      { id: 'projects', module: 'theorem.organize.projects', label: 'Projects' },
      { id: 'recent', module: 'theorem.organize.recent', label: 'Recent' },
      { id: 'librarian', module: 'theorem.organize.librarian', label: 'Librarian' },
    ],
  })
  registerComposition({
    id: 'ide',
    label: 'Workbench',
    Title: WorkbenchTitle,
    Actions: workbench.Actions,
    providers: ['theorem.sessions'],
    modules: [
      { id: 'destinations', module: 'theorem.sessions.destinations', label: 'Destinations' },
      { id: 'sessions', module: 'theorem.sessions.sessions', label: 'Sessions' },
    ],
  })
  registerComposition({
    id: 'index',
    label: 'Index',
    ownHeader: true,
    modules: [{ id: 'index', module: 'theorem.views.index', label: 'Index' }, folders],
  })
  registerComposition({
    id: 'notes',
    label: 'Notes',
    ownHeader: true,
    modules: [{ id: 'notes', module: 'theorem.views.notes', label: 'Notes' }],
  })
  registerComposition({
    id: 'pages',
    label: 'Pages',
    ownHeader: true,
    modules: [{ id: 'pages', module: 'theorem.views.pages', label: 'Pages' }, folders],
  })
  registerComposition({
    id: 'spaces',
    label: 'Spaces',
    Title: ProjectSwitcher,
    modules: [
      { id: 'space-notes', module: 'theorem.views.space-notes', label: 'Canvas notes' },
      folders,
    ],
  })
  registerComposition({
    id: 'canvas',
    label: 'Canvas',
    modules: [{ id: 'graphs', module: 'theorem.views.graphs', label: 'Graphs' }, folders],
  })
  registerComposition({
    id: 'files',
    label: 'Files',
    modules: [
      { id: 'explorer', module: 'theorem.workspace.explorer', label: 'Project files' },
      { ...folders, config: { fill: 'fill' } },
    ],
  })

  // A contribution of its own, placed by the person from the customize menu.
  installActiveWork()
}
