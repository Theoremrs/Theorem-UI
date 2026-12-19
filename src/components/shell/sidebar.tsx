// SOURCING: the organized thread tree and the IDE's sessions panel (components/organize), the shell's Explorer (headless-tree), Base UI Menu (project switcher), @tanstack/react-query via the shell's project and tenant hooks, FoldersSection (@headless-tree/react, desktop only), SpaceNotes (the canvas's note list), the Index panel, the Notes panel
import { Menu } from '@base-ui/react/menu'
import { useNavigate } from '@tanstack/react-router'
import { Suspense, lazy, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons'
import { NewProjectDialog } from '@/components/organize/new-project-dialog'
import { OrganizedPanel } from '@/components/organize/organized-panel'
import { SessionsPanel } from '@/components/organize/sessions-panel'
import { CodeStatusBar } from '@/components/code/code-status-bar'
import { Button } from '@/components/ui/button'
import { FoldersSection } from '@/components/workspace/folders'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarProvider,
} from '@/components/coss/sidebar'
import { filesUnderPanel, hasOwnView, useShellMode } from './modes'
import { useActiveProject, useTenant } from './projects'
import { useShell } from './shell-state'
import { ChromeMenuPopup, menuItem } from './chrome-menu'

import { Explorer } from './explorer'

// Non-chat mode panels load with their mode, not on initial chat startup.
const SpaceNotes = lazy(() =>
  import('@/components/canvas/space-notes').then((module) => ({
    default: module.SpaceNotes,
  })),
)
const IndexPanel = lazy(() =>
  import('@/components/index/index-panel').then((module) => ({
    default: module.IndexPanel,
  })),
)
const PagesPanel = lazy(() =>
  import('@/components/pages/pages-panel').then((module) => ({
    default: module.PagesPanel,
  })),
)
const NotesPanel = lazy(() =>
  import('@/components/notes/notes-panel').then((module) => ({
    default: module.NotesPanel,
  })),
)
// Canvas's graph list loads with the canvas, not with every panel that imports this file.
const ProgramsPanel = lazy(() =>
  import('@/components/program/programs-panel').then((module) => ({
    default: module.ProgramsPanel,
  })),
)

/**
 * The project menu. Threads belong to a project, so switching starts a new
 * chat in the new one: in chat at /, and with `stay` beside the page it is on.
 */
function ProjectSwitcher({ stay = false }: { stay?: boolean }) {
  const { projects, project } = useActiveProject()
  const tenant = useTenant()
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const open = (projectId: string) => {
    const shell = useShell.getState()
    shell.setProjectId(projectId)
    if (stay) shell.setChatThreadId(undefined)
    else void navigate({ to: '/' })
  }
  const switchTo = (projectId: string) => {
    if (projectId !== project?.projectId) open(projectId)
  }

  return (
    <>
      <Menu.Root>
        <Menu.Trigger
          render={
            <Button
              variant="ghost"
              className="h-10 w-full justify-start gap-2 rounded-lg px-2 text-start font-normal hover:bg-hover data-popup-open:bg-hover"
            />
          }
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm leading-tight font-medium">
              {project?.title ?? 'Project'}
            </span>
            <span className="truncate text-xs leading-tight text-ink-faint-sheet">
              {tenant ?? 'Theorem'}
            </span>
          </span>
          <Icon.UpDown className="size-3.5 shrink-0 text-ink-faint" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            side="bottom"
            align="start"
            sideOffset={4}
            className="z-50"
          >
            <ChromeMenuPopup
              data-appearance-part="popover"
              data-appearance-recipe="ui.label"
              className="w-(--anchor-width) min-w-52"
            >
              <Menu.Group>
                <Menu.GroupLabel
                  data-appearance-recipe="ui.section"
                  className="px-2 pt-1 pb-1.5 text-xs text-ink-faint"
                >
                  Projects
                </Menu.GroupLabel>
                <Menu.RadioGroup
                  value={project?.projectId}
                  onValueChange={(value) => switchTo(String(value))}
                >
                  {projects.map((p) => (
                    <Menu.RadioItem
                      key={p.projectId}
                      value={p.projectId}
                      closeOnClick
                      className={`${menuItem} data-checked:font-medium`}
                    >
                      <span className="min-w-0 flex-1 truncate">{p.title}</span>
                      <Menu.RadioItemIndicator>
                        <Icon.Check className="size-3.5" />
                      </Menu.RadioItemIndicator>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.Group>
              <Menu.Separator className="my-1 h-px bg-separator" />
              <Menu.Item className={menuItem} onClick={() => setCreating(true)}>
                <Icon.Add className="size-4" />
                New project
              </Menu.Item>
            </ChromeMenuPopup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <NewProjectDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={open}
      />
    </>
  )
}

/** Spaces' panel: the project, then the notes on its canvas. */
function SpacesPanel() {
  const { project } = useActiveProject()
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 shrink-0 items-center px-1.5">
        <ProjectSwitcher />
      </div>
      <SidebarContent role="navigation" aria-label="Notes on the canvas">
        <SidebarGroup>
          <SidebarGroupLabel>Notes</SidebarGroupLabel>
          <SidebarGroupContent>
            {project && (
              <Suspense fallback={null}>
                <SpaceNotes
                  key={project.projectId}
                  projectId={project.projectId}
                  title={project.title}
                />
              </Suspense>
            )}
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </div>
  )
}

/**
 * The navigator beside the rail: the active mode's list above the files. The
 * IDE has its sessions, and Theia its own explorer, so the folders show there
 * only when the rail's Files control reveals them. Chat's panel stays mounted
 * behind the IDE, Index, Notes, Pages, Spaces, Canvas and the revealed files,
 * so its search, scroll and open branches survive a switch. The rail's Files
 * control reveals the files over the mode's list.
 */
/** Composition slots share the existing project/thread/runtime context. */
export function ContextPanel({
  sections,
  footer,
}: { sections?: ReactNode; footer?: ReactNode } = {}) {
  const mode = useShellMode()
  const filesShown = useShell((s) => s.filesShown)
  const threads = !hasOwnView(mode) && mode !== 'code'
  return (
    <SidebarProvider
      data-appearance-recipe="ui.label"
      className="appearance-navigation on-sheet h-full min-h-0"
    >
      <Sidebar collapsible="none" className="w-full bg-transparent">
        <div hidden={filesShown || !threads} className="min-h-0 flex-1">
          <OrganizedPanel />
        </div>
        {mode === 'code' && (
          <div hidden={filesShown} className="min-h-0 flex-1">
            <SessionsPanel switcher={<ProjectSwitcher stay />} />
          </div>
        )}
        {mode === 'index' && (
          <div hidden={filesShown} className="min-h-0 flex-1">
            <Suspense fallback={null}>
              <IndexPanel />
            </Suspense>
          </div>
        )}
        {mode === 'spaces' && (
          <div hidden={filesShown} className="min-h-0 flex-1">
            <SpacesPanel />
          </div>
        )}
        {mode === 'notes' && (
          <div hidden={filesShown} className="min-h-0 flex-1">
            <Suspense fallback={null}>
              <NotesPanel switcher={<ProjectSwitcher stay />} />
            </Suspense>
          </div>
        )}
        {mode === 'pages' && (
          <div hidden={filesShown} className="min-h-0 flex-1">
            <Suspense fallback={null}>
              <PagesPanel />
            </Suspense>
          </div>
        )}
        {mode === 'canvas' && (
          <div hidden={filesShown} className="min-h-0 flex-1">
            <Suspense>
              <ProgramsPanel />
            </Suspense>
          </div>
        )}
        {/* The rail's Files control shows the project's own files above the workspace folders. */}
        {filesShown && <Explorer />}
        {(filesShown || filesUnderPanel(mode)) && (
          <FoldersSection fill={filesShown} />
        )}
        {sections}
        {/* Code's branch, changes and Follow, as the sidebar's own toolbar. */}
        {mode === 'code' && <CodeStatusBar />}
        {footer}
      </Sidebar>
    </SidebarProvider>
  )
}
