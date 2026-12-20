// SOURCING: the shared launcher menu (./launcher-menu, Base UI Menu) for a temporary compact launcher
// anchored beside the workbench's single open-work tab row. Selecting an item
// runs the workbench core's native action (`handle.act`) and closes the menu at
// once — never leaving a resting "Add tool" tab or adding a second tab strip.
import { useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '@/components/icons'
import { useShell } from '@/components/shell/shell-state'
import { cn } from '@/lib/utils'
import { LauncherMenu } from './launcher-menu'
import type { LauncherEntry } from './launcher-menu'

export interface WorkbenchLauncherHost {
  act: (action: string, panel?: string) => string
  agent_catalog?: () => string
  /** Keeps the tabs of the strip under these buttons clear of them. */
  set_corner?: (px: number) => void
}

type CatalogEntry = {
  action: string
  availability?:
    { type: 'available' } | { type: 'unavailable'; reason?: string }
}

function readUnavailable(host: WorkbenchLauncherHost): Map<string, string> {
  const unavailable = new Map<string, string>()
  if (!host.agent_catalog) return unavailable
  try {
    const entries = JSON.parse(host.agent_catalog()) as CatalogEntry[]
    for (const entry of entries) {
      if (entry.availability?.type === 'unavailable') {
        unavailable.set(
          entry.action,
          entry.availability.reason || 'Unavailable on this host.',
        )
      }
    }
  } catch {
    // Ignore malformed catalog JSON; actions still fall back to core refusal notices.
  }
  return unavailable
}

/**
 * Compact `+` launcher and expand/return control aligned on the right end of
 * the workbench's single tab strip (row 0), adding zero extra tab rows.
 */
export function WorkbenchLauncher({
  host,
  immersive,
  focusInput,
}: {
  host: WorkbenchLauncherHost
  immersive: boolean
  focusInput: () => void
}) {
  const [unavailable, setUnavailable] = useState<Map<string, string>>(
    () => new Map(),
  )

  const buttons = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = buttons.current
    const within = box?.offsetParent
    if (!box || !within || !host.set_corner) return
    host.set_corner(
      within.getBoundingClientRect().right - box.getBoundingClientRect().left,
    )
    return () => host.set_corner?.(0)
  }, [host, immersive])

  const run = (action: string) => {
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active.closest('[data-workbench-cabinet]')
    ) {
      active.blur()
    }
    host.act(action)
    queueMicrotask(focusInput)
    requestAnimationFrame(focusInput)
  }

  const toggleExpand = () => {
    const shell = useShell.getState()
    shell.setWorkbench(immersive ? shell.lastCompanion : 'full')
    queueMicrotask(focusInput)
  }

  const tool = (
    action: string,
    label: string,
    icon: LauncherEntry['icon'],
    shortcut?: string,
  ): LauncherEntry => ({
    id: action,
    label,
    icon,
    trailing: shortcut,
    unavailable: unavailable.get(action),
    onSelect: () => run(action),
  })

  return (
    <div
      ref={buttons}
      data-slot="workbench-launcher"
      data-terminal-type=""
      className={cn(
        'pointer-events-auto absolute top-0 z-20 flex h-[var(--wb-cell-h,22px)] items-center gap-0.5 bg-term/95 px-1 text-term-muted',
        immersive ? 'right-[76px]' : 'right-1',
      )}
    >
      <LauncherMenu
        onOpenChange={(open) => {
          if (open) setUnavailable(readUnavailable(host))
        }}
        groups={[
          [
            tool('shell.open', 'Terminal', Icon.Terminal, '⌥⌘S'),
            tool('shell.new', 'New terminal', Icon.Add),
            tool('ide.open', 'IDE', Icon.Ide, '⌥⌘E'),
            tool('cabinet.open', 'Gallery', Icon.Apps),
            ...(immersive ? [tool('theo.focus', 'Theo', Icon.Chat)] : []),
            tool('changes.open', 'Changes', Icon.Fork, '⌥⌘G'),
            tool('side-chat.choose', 'Side chat', Icon.Conversation, '⌥⌘L'),
          ],
          [
            tool(
              'shell.choose',
              'Change profile / Attach session',
              Icon.Settings,
            ),
          ],
        ]}
      />
      <button
        type="button"
        aria-label={immersive ? 'Return to drawer' : 'Expand workspace'}
        title={immersive ? 'Return to drawer' : 'Expand workspace'}
        onClick={toggleExpand}
        className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-xs text-term-muted transition-colors hover:bg-term-raised hover:text-term-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
      >
        {immersive ? (
          <Icon.Panels className="size-3.5" />
        ) : (
          <Icon.Expand className="size-3.5" />
        )}
      </button>
    </div>
  )
}
