// SOURCING: coss ui menu over Base UI Menu (opened without a trigger at a virtual anchor, the pointer or the caret; MenuGroupLabel per group; MenuSub for an action that draws its own items; finalFocus back to where the menu was opened), the shared request and registry (./context-actions), the default actions (./defaults), useOpenObject for Open, and the Notes actions installed app-wide (Export as Markdown; Share, Publish and the Publish tool; the Query block, which the editor's block shelf lists once it is registered)
import { Fragment } from 'react'
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from '@/components/coss/menu'
import { useOpenObject } from '@/components/objects/object-actions'
import {
  actionsFor,
  GROUP_LABEL,
  useContextActions,
  useContextMenu,
} from './context-actions'
import type { ContextAction, ContextActionEnv } from './context-actions'
import { installDefaultContextActions } from './defaults'
import { installExportContextAction } from '@/components/notes/io/export-actions'
import { installPublishing } from '@/components/notes/publish/install'
import { registerQueryBlock } from '@/components/notes/queries/query-block'

installDefaultContextActions()
installExportContextAction()
installPublishing()
registerQueryBlock()

/**
 * The one context menu, mounted once in the shell. A surface opens it with
 * contextMenuHandlers; the installed actions that apply fill it.
 */
export function ContextActionsMenu() {
  const request = useContextMenu((s) => s.request)
  const close = useContextMenu((s) => s.close)
  const actions = useContextActions((s) => s.actions)
  const openObject = useOpenObject()
  // Kept past close: focus goes back where the menu was opened, Escape or
  // not; a composer an action opens takes it from there.
  const restore = useContextMenu((s) => s.restore)
  const groups = request ? actionsFor(actions, request.target) : []
  const env: ContextActionEnv | undefined = request && {
    target: request.target,
    anchor: request.anchor,
    openObject,
  }

  const run = (action: ContextAction) => {
    if (!env || !action.run) return
    close()
    // After the menu has gone, so a popover an action opens is not dismissed with it.
    requestAnimationFrame(() => void action.run!(env))
  }

  const anchor = request?.anchor
  return (
    <Menu
      open={!!request && groups.length > 0}
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <MenuPopup
        aria-label="Context actions"
        data-context-actions=""
        side="bottom"
        align="start"
        sideOffset={4}
        anchor={
          anchor && {
            getBoundingClientRect: () =>
              DOMRect.fromRect({
                x: anchor.x,
                y: anchor.y,
                width: 0,
                height: 0,
              }),
          }
        }
        finalFocus={() => {
          // An action that opened its own popup (a composer, a note) keeps
          // focus there; otherwise it goes back where the menu was opened.
          const active = document.activeElement
          if (
            active instanceof HTMLElement &&
            active !== document.body &&
            !active.closest('[data-context-actions]')
          )
            return false
          return restore
        }}
        className="min-w-52"
      >
        {env &&
          groups.map(({ group, actions: offered }, index) => (
            <Fragment key={group}>
              {index > 0 && <MenuSeparator />}
              <MenuGroup>
                <MenuGroupLabel>{GROUP_LABEL[group]}</MenuGroupLabel>
                {offered.map((action) => {
                  const Mark = action.icon
                  const label = (
                    <>
                      {Mark && <Mark className="size-4" />}
                      {action.label}
                    </>
                  )
                  if (action.submenu) {
                    const Items = action.submenu
                    return (
                      <MenuSub key={action.id}>
                        <MenuSubTrigger data-action={action.id}>
                          {label}
                        </MenuSubTrigger>
                        <MenuSubPopup>
                          <Items env={env} close={close} />
                        </MenuSubPopup>
                      </MenuSub>
                    )
                  }
                  return (
                    <MenuItem
                      key={action.id}
                      data-action={action.id}
                      onClick={() => run(action)}
                    >
                      {label}
                    </MenuItem>
                  )
                })}
              </MenuGroup>
            </Fragment>
          ))}
      </MenuPopup>
    </Menu>
  )
}
