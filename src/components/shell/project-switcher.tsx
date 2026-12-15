// SOURCING: Base UI Menu (the project menu), the shell's project and tenant hooks over @tanstack/react-query, NewProjectDialog. Moved out of sidebar.tsx so navigation compositions can place it as a header title.
import { Menu } from '@base-ui/react/menu'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { NewProjectDialog } from '@/components/organize/new-project-dialog'
import { Button } from '@/components/ui/button'
import { ChromeMenuPopup, menuItem } from './chrome-menu'
import { useActiveProject, useTenant } from './projects'
import { useShell } from './shell-state'

/**
 * The project menu. Threads belong to a project, so switching starts a new
 * chat in the new one: in chat at /, and with `stay` beside the page it is on.
 */
export function ProjectSwitcher({ stay = false }: { stay?: boolean }) {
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
              className="h-12 w-full justify-start gap-2 rounded-(--nav-radius) px-2 text-start font-normal hover:bg-hover data-popup-open:bg-hover"
            />
          }
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate [font:var(--recipe-nav-title)]">
              {project?.title ?? 'Project'}
            </span>
            <span data-nav-meta="" className="truncate text-ink-faint-sheet!">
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
