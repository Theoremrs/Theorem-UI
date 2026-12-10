// SOURCING: @dnd-kit/core (the sidebar's drag into Spaces), Base UI context menu and the
// coss sidebar rows the Spaces sidebar already uses, @tanstack/react-query over the
// patch host's list / move / rename / delete. Canvases grouped by Space the way chat
// projects group chats.
import { ContextMenu } from '@base-ui/react/context-menu'
import { useDraggable } from '@dnd-kit/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { FolderInput, Unlink } from 'lucide-react'
import { useState } from 'react'
import { Icon } from '@/components/icons'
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
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from '@/components/coss/sidebar'
import { useShell } from '@/components/shell/shell-state'
import {
  deletePatch,
  listPatches,
  movePatch,
  patchKeys,
  renamePatch,
} from '@/lib/patch/api'
import type { PatchSummary } from '@/lib/patch/types'
import type { Theorem } from '@/lib/theorem/client'
import { spaceIdFor } from '@/lib/theorem/spaces'
import { cn } from '@/lib/utils'

/** Drag payload for a canvas row; the sidebar's drop targets read `projectId`. */
export type PatchDragPayload = {
  kind: 'patch'
  patchId: string
  name: string
  fromProjectId: string | undefined
}

/** The Space a canvas belongs to, among the known Spaces. */
export function projectOfPatch(
  summary: { space_id?: string },
  projectIds: ReadonlySet<string>,
) {
  const space = summary.space_id
  if (!space) return undefined
  const id = space.startsWith('space:project:')
    ? space.slice('space:project:'.length)
    : space
  return projectIds.has(id) ? id : undefined
}

export function usePatchList() {
  return useQuery({
    queryKey: patchKeys.list(),
    queryFn: () => listPatches(),
    retry: false,
  })
}

export function usePatchActions() {
  const client = useQueryClient()
  const navigate = useNavigate()
  const refresh = () =>
    void client.invalidateQueries({ queryKey: patchKeys.list() })
  const move = useMutation({
    mutationFn: ({
      patchId,
      projectId,
    }: {
      patchId: string
      projectId: string | undefined
    }) => movePatch(patchId, projectId ? spaceIdFor(projectId) : null),
    onSuccess: refresh,
  })
  const rename = useMutation({
    mutationFn: ({ patchId, title }: { patchId: string; title: string }) =>
      renamePatch(patchId, title),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: (patchId: string) => deletePatch(patchId),
    onSuccess: (_, patchId) => {
      refresh()
      const open = new URLSearchParams(window.location.search).get('patch')
      if (open === patchId) void navigate({ to: '/spaces', search: {} })
    },
  })
  return {
    move,
    rename,
    remove,
    error: move.error ?? rename.error ?? remove.error,
  }
}

export function PatchRow({
  summary,
  owningProjectId,
  allSpaces,
  active,
  nested,
}: {
  summary: PatchSummary
  owningProjectId: string | undefined
  allSpaces: ReadonlyArray<Theorem.Project>
  active: boolean
  nested?: boolean
}) {
  const { move, rename, remove } = usePatchActions()
  const [renaming, setRenaming] = useState(false)
  const name = summary.title || 'Untitled canvas'
  const [draft, setDraft] = useState(name)
  const search = owningProjectId
    ? { patch: summary.id, space: owningProjectId }
    : { patch: summary.id }
  const payload: PatchDragPayload = {
    kind: 'patch',
    patchId: summary.id,
    name,
    fromProjectId: owningProjectId,
  }
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `patch:${summary.id}`,
    data: payload,
    disabled: renaming,
  })

  const commit = () => {
    setRenaming(false)
    const trimmed = draft.trim()
    if (trimmed && trimmed !== summary.title)
      rename.mutate({ patchId: summary.id, title: trimmed })
    else setDraft(name)
  }

  const inner = renaming ? (
    <input
      type="text"
      autoFocus
      aria-label="Rename canvas"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') {
          setDraft(name)
          setRenaming(false)
        }
      }}
      className="h-6 min-w-0 flex-1 rounded border border-focus bg-raised px-1.5 text-xs text-ink outline-none"
    />
  ) : (
    <>
      <Icon.Canvas className="size-3.5 shrink-0 text-ink-muted" />
      <span className="min-w-0 flex-1 truncate">{name}</span>
    </>
  )
  const link = renaming ? (
    <div className="flex w-full items-center gap-1.5" />
  ) : (
    <Link
      to="/spaces"
      search={search}
      onClick={() => {
        if (owningProjectId) useShell.getState().setProjectId(owningProjectId)
      }}
    />
  )
  const menu = (
    <MenuPopup anchor={undefined} className="min-w-48">
      <MenuItem
        onClick={() => {
          setDraft(name)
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
                onClick={() =>
                  move.mutate({
                    patchId: summary.id,
                    projectId: space.projectId,
                  })
                }
              >
                <Icon.Spaces className="size-3.5" />
                <span className="truncate">{space.title}</span>
              </MenuItem>
            ))}
          </MenuSubPopup>
        </MenuSub>
      )}
      {owningProjectId && (
        <MenuItem
          onClick={() =>
            move.mutate({ patchId: summary.id, projectId: undefined })
          }
        >
          <Unlink className="size-4" />
          Move out of Space
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        className="text-destructive focus:text-destructive"
        onClick={() => remove.mutate(summary.id)}
      >
        <Icon.Delete className="size-4" />
        Delete canvas
      </MenuItem>
    </MenuPopup>
  )

  if (nested)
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
                render={link}
              />
            }
          >
            {inner}
          </ContextMenu.Trigger>
          {menu}
        </ContextMenu.Root>
      </SidebarMenuSubItem>
    )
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
              render={link}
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
