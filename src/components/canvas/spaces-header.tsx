// Inline top breadcrumb header for Spaces, matching Chat's ThreadHeader rhythm:
//   Spaces / <Space dropdown | Free canvas> / <Editable canvas title>
// Renders GPU machine popover contextually only when the open canvas contains GPU operators.
import { useIsMutating } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useState } from 'react'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbSeparator,
} from '@/components/coss/breadcrumb'
import { Input } from '@/components/coss/input'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { Icon } from '@/components/icons'
import { ComputeMachinePopover } from '@/components/program/compute-machine-popover'
import { useProjects } from '@/components/shell/projects'
import { useShell } from '@/components/shell/shell-state'
import { programKeys } from '@/lib/program/api'
import { useProgramDoc } from '@/lib/program/store'
import { useOrganization } from '@/lib/theorem/organization'
import { spaceIdFor } from '@/lib/theorem/spaces'

export function SpacesHeader({ actions }: { actions?: ReactNode }) {
  const navigate = useNavigate()
  const program = useProgramDoc((doc) => doc.program)
  const setIdentity = useProgramDoc((doc) => doc.setIdentity)
  const setSpaceMembership = useProgramDoc((doc) => doc.setSpaceMembership)
  const projects = useProjects()
  const { data: organization } = useOrganization()
  const saving = useIsMutating({ mutationKey: [...programKeys.all, 'save'] }) > 0

  const [draftName, setDraftName] = useState(program?.name ?? '')
  const [seenName, setSeenName] = useState(program?.name ?? '')
  if (program && seenName !== program.name) {
    setSeenName(program.name)
    setDraftName(program.name)
  }

  const inboxIds = new Set(
    (organization?.projects ?? [])
      .filter((p) => p.isInbox)
      .map((p) => p.projectId),
  )
  const availableSpaces = (projects.data ?? []).filter(
    (p) => !inboxIds.has(p.projectId) && !(p as { isInbox?: boolean }).isInbox,
  )
  const projectId =
    typeof program?.metadata.project_id === 'string'
      ? program.metadata.project_id
      : undefined
  const spaceTitle = availableSpaces.find((p) => p.projectId === projectId)?.title
  const hasSpatialGpuNodes = Boolean(
    program?.nodes.some((n) => n.block_id.startsWith('theorem.spatial.')),
  )
  const sidebarCollapsed = useShell((s) => Boolean(s.panelCollapsed.spaces))

  const assignSpace = (nextProjectId: string | undefined) => {
    setSpaceMembership({
      projectId: nextProjectId,
      spaceId: nextProjectId ? spaceIdFor(nextProjectId) : undefined,
    })
    if (nextProjectId) {
      useShell.getState().setProjectId(nextProjectId)
    }
    void navigate({
      to: '/spaces',
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        space: nextProjectId,
      }),
      replace: true,
    })
  }

  return (
    <header
      data-slot="spaces-breadcrumb-header"
      className="appearance-thread-header flex shrink-0 items-center gap-1 ps-2.5 pe-2 tracking-[-0.005em]"
    >
      <Breadcrumb aria-label="Spaces location" className="min-w-0">
        <BreadcrumbList className="flex-nowrap gap-1 text-[0.8125rem] leading-4 text-ink-muted sm:gap-1">
          <BreadcrumbItem className="shrink-0">
            <button
              type="button"
              onClick={() => void navigate({ to: '/spaces', search: {} })}
              className="rounded px-1 py-0.5 text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              Spaces
            </button>
          </BreadcrumbItem>

          {program && (
            <>
              <BreadcrumbSeparator className="text-ink-faint">/</BreadcrumbSeparator>
              <BreadcrumbItem className="max-w-44 shrink-0">
                <Menu>
                  <MenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label="Assign canvas to a Space"
                        title="Move canvas to a Space or keep it free"
                        className="inline-flex max-w-40 items-center gap-1 rounded px-1 py-0.5 text-[0.8125rem] text-ink-muted transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
                      />
                    }
                  >
                    <span className="truncate">{spaceTitle ?? 'Free'}</span>
                    <Icon.ChevronDown
                      aria-hidden="true"
                      className="size-3 shrink-0 opacity-70"
                    />
                  </MenuTrigger>
                  <MenuPopup
                    side="bottom"
                    align="start"
                    sideOffset={6}
                    className="min-w-44"
                  >
                    <MenuItem
                      disabled={!projectId}
                      onClick={() => assignSpace(undefined)}
                    >
                      <Icon.Canvas className="size-3.5" />
                      Free canvas
                    </MenuItem>
                    {availableSpaces.length > 0 && <MenuSeparator />}
                    {availableSpaces.map((space) => (
                      <MenuItem
                        key={space.projectId}
                        disabled={space.projectId === projectId}
                        onClick={() => assignSpace(space.projectId)}
                      >
                        <Icon.Spaces className="size-3.5" />
                        <span className="truncate">{space.title}</span>
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
              </BreadcrumbItem>

              <BreadcrumbSeparator className="text-ink-faint">/</BreadcrumbSeparator>
              <BreadcrumbItem className="min-w-0">
                <Input
                  unstyled
                  aria-label="Canvas title"
                  value={draftName}
                  onChange={(event) => setDraftName(event.target.value)}
                  onBlur={() => {
                    const trimmed = draftName.trim()
                    if (trimmed && trimmed !== program.name) {
                      setIdentity({ name: trimmed })
                    } else {
                      setDraftName(program.name)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                    if (event.key === 'Escape') {
                      setDraftName(program.name)
                      event.currentTarget.blur()
                    }
                  }}
                  className="min-w-24 max-w-64 [&_input]:h-6 [&_input]:rounded [&_input]:px-1 [&_input]:text-[0.8125rem] [&_input]:font-medium [&_input]:text-ink [&_input]:focus-visible:outline-2 [&_input]:focus-visible:outline-focus"
                />
              </BreadcrumbItem>
            </>
          )}
        </BreadcrumbList>
      </Breadcrumb>

      {saving && (
        <span className="shrink-0 text-[11px] text-ink-faint">Saving…</span>
      )}

      <div className="ms-auto flex shrink-0 items-center gap-1.5">
        {hasSpatialGpuNodes && sidebarCollapsed && (
          <ComputeMachinePopover variant="pill" highlightWhenEmpty />
        )}
        {actions}
      </div>
    </header>
  )
}
