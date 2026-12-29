import { Menu } from '@base-ui/react/menu'
import { useCallback, type ReactNode } from 'react'

import type { ActionDescriptor } from '../controller/types.ts'
import { useActions, useEditorcn, useMenuRun } from './context.tsx'
import { ControlButton } from './control.tsx'

const byGroup = (group: string) => (action: ActionDescriptor) =>
  action.group === group

function MenuItems({
  actions,
  onPick,
}: {
  readonly actions: readonly ActionDescriptor[]
  readonly onPick: (action: ActionDescriptor) => void
}) {
  const { icons } = useEditorcn()
  return actions.map((action) => (
    <Menu.Item
      key={action.id}
      className="ec-menu-item"
      disabled={!action.enabled}
      onClick={() => onPick(action)}
      aria-description={!action.enabled ? action.disabledReason : undefined}
      title={!action.enabled ? action.disabledReason : undefined}
    >
      <span className="ec-menu-icon" aria-hidden="true">
        {action.icon === undefined ? null : icons[action.icon]}
      </span>
      <span className="ec-menu-label">{action.label}</span>
      {action.kind === 'toggle' && action.pressed === 'on' && (
        <span className="ec-menu-check" aria-hidden="true">
          {icons.check}
        </span>
      )}
    </Menu.Item>
  ))
}

/**
 * Block type selector (donor `NodeSelector`).
 *
 * Options are the controller's `block` descriptors, which come from the
 * registry's text-bearing variants for this surface. The trigger names the
 * current type, or says the selection is mixed.
 */
export function BlockTypeMenu({ className }: { readonly className?: string }) {
  const { labels, icons, container } = useEditorcn()
  const { runFromMenu: run, onOpenChange, finalFocus, selection } = useMenuRun()
  const actions = useActions(useCallback(byGroup('block'), []))
  if (actions.length === 0) return null
  const current = actions.filter((action) => action.pressed === 'on')
  const name =
    current.length === 1
      ? current[0]!.label
      : current.length > 1
        ? labels.blockTypeMixed
        : labels.blockType
  const enabled = actions.some((action) => action.enabled)
  return (
    <Menu.Root modal={false} onOpenChange={onOpenChange}>
      <Menu.Trigger
        render={
          <ControlButton
            label={`${labels.blockType}: ${name}`}
            unavailable={!enabled}
            reason={actions[0]?.disabledReason}
            icon={
              current.length === 1 && current[0]!.icon !== undefined
                ? icons[current[0]!.icon]
                : undefined
            }
            className={['ec-select-trigger', className]
              .filter(Boolean)
              .join(' ')}
            aria-haspopup="menu"
          >
            <span className="ec-control-text" aria-hidden="true">
              {name}
            </span>
            {icons['chevron-down']}
          </ControlButton>
        }
      />
      <Menu.Portal container={container ?? undefined}>
        <Menu.Positioner
          className="ec-positioner"
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={8}
        >
          <Menu.Popup
            finalFocus={finalFocus}
            className="ec-popover ec-menu"
            data-editorcn-chrome=""
            aria-label={labels.blockType}
          >
            <MenuItems
              actions={actions}
              onPick={(action) =>
                void run(action, selection.current)
              }
            />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/**
 * Bounded overflow menu for secondary actions of the given groups. It is the
 * last item in a toolbar, so narrow widths keep a fixed number of controls.
 */
export function OverflowMenu({
  groups,
  exclude,
  label,
  trigger,
}: {
  readonly groups: readonly string[]
  /** Omit actions already visible on the toolbar. */
  readonly exclude?: readonly string[]
  readonly label?: string
  readonly trigger?: ReactNode
}) {
  const { labels, icons, container } = useEditorcn()
  const { runFromMenu: run, onOpenChange, finalFocus, selection } = useMenuRun()
  const filter = useCallback(
    (action: ActionDescriptor) =>
      groups.includes(action.group) && action.id !== 'move:to' && !exclude?.includes(action.id),
    [groups, exclude],
  )
  const actions = useActions(filter)
  if (actions.length === 0) return null
  const name = label ?? labels.moreActions
  return (
    <Menu.Root modal={false} onOpenChange={onOpenChange}>
      <Menu.Trigger
        render={
          <ControlButton
            label={name}
            icon={trigger ?? icons.more}
            aria-haspopup="menu"
          />
        }
      />
      <Menu.Portal container={container ?? undefined}>
        <Menu.Positioner
          className="ec-positioner"
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
        >
          <Menu.Popup
            finalFocus={finalFocus}
            className="ec-popover ec-menu"
            data-editorcn-chrome=""
            aria-label={name}
          >
            {groups.map((group, index) => {
              const items = actions.filter((action) => action.group === group)
              if (items.length === 0) return null
              return (
                <Menu.Group key={group}>
                  {index > 0 && (
                    <Menu.Separator className="ec-menu-separator" />
                  )}
                  <MenuItems
                    actions={items}
                    onPick={(action) =>
                      void run(action, selection.current)
                    }
                  />
                </Menu.Group>
              )
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

export { MenuItems }
