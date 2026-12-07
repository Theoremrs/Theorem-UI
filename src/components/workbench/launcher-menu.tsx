// SOURCING: Base UI Menu (@base-ui/react/menu). The workbench's `+` launcher
// menu, as one component: the terminal's drawer and Code's panel groups each
// pass the entries that make sense where they sit, and both open the same
// menu. Selecting an entry runs it and closes the menu at once.
import { Menu } from '@base-ui/react/menu'
import { Fragment } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { Icon } from '@/components/icons'

/** One thing the launcher can open. */
export interface LauncherEntry {
  id: string
  label: string
  icon?: ComponentType<{ className?: string }>
  /** Shown at the right edge: a shortcut, or a state such as "Open". */
  trailing?: ReactNode
  /** Why the entry cannot run here; it shows disabled, marked Unavailable. */
  unavailable?: string
  onSelect: () => void
}

const item =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-term-ink outline-none select-none data-[highlighted]:bg-term-raised data-[highlighted]:text-term-bright data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45'

/** The launcher trigger as the terminal's tab strip draws it. */
export const LAUNCHER_TRIGGER =
  'inline-flex size-5 cursor-pointer items-center justify-center rounded text-xs text-term-muted transition-colors hover:bg-term-raised hover:text-term-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus data-popup-open:bg-term-raised data-popup-open:text-term-ink'

/**
 * The `+` launcher: a trigger and the menu of `groups`, a line between groups.
 * `onOpenChange` lets the host refresh what is available as the menu opens.
 */
export function LauncherMenu({
  groups,
  label = 'Open launcher',
  title = 'Open tool or terminal',
  align = 'end',
  triggerClassName = LAUNCHER_TRIGGER,
  onOpenChange,
}: {
  groups: ReadonlyArray<ReadonlyArray<LauncherEntry>>
  label?: string
  title?: string
  align?: 'start' | 'end'
  triggerClassName?: string
  onOpenChange?: (open: boolean) => void
}) {
  const shown = groups.filter((group) => group.length > 0)
  return (
    <Menu.Root onOpenChange={(open) => onOpenChange?.(open)}>
      <Menu.Trigger
        aria-label={label}
        title={title}
        className={triggerClassName}
      >
        <Icon.Add className="size-3.5" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align={align}
          sideOffset={4}
          className="z-50"
        >
          <Menu.Popup
            finalFocus={false}
            data-slot="workbench-launcher-menu"
            data-terminal-type=""
            className="min-w-52 rounded-lg border border-term-line bg-term p-1 font-mono text-xs text-term-ink shadow-lg outline-none"
          >
            {shown.map((group, index) => (
              <Fragment key={group[0]!.id}>
                {index > 0 && (
                  <Menu.Separator className="my-1 h-px bg-term-line" />
                )}
                {group.map((entry) => (
                  <Menu.Item
                    key={entry.id}
                    className={item}
                    disabled={Boolean(entry.unavailable)}
                    title={entry.unavailable}
                    onClick={entry.onSelect}
                  >
                    {entry.icon && (
                      <entry.icon className="size-3.5 shrink-0 text-term-muted" />
                    )}
                    <span className="min-w-0 flex-1">{entry.label}</span>
                    {entry.unavailable ? (
                      <span className="text-[11px] text-term-muted">
                        Unavailable
                      </span>
                    ) : entry.trailing ? (
                      <span className="text-[11px] text-term-muted">
                        {entry.trailing}
                      </span>
                    ) : null}
                  </Menu.Item>
                ))}
              </Fragment>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
