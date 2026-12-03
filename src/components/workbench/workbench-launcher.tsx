// SOURCING: Base UI Menu (@base-ui/react/menu) for a temporary compact launcher
// anchored beside the workbench's single open-work tab row. Selecting an item
// runs the workbench core's native action (`handle.act`) and closes the menu at
// once — never leaving a resting "Add tool" tab or adding a second tab strip.
import { Menu } from '@base-ui/react/menu'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { useShell } from '@/components/shell/shell-state'
import { cn } from '@/lib/utils'

export interface WorkbenchLauncherHost {
  act: (action: string, panel?: string) => string
  agent_catalog?: () => string
}

type CatalogEntry = {
  action: string
  availability?: { type: 'available' } | { type: 'unavailable'; reason?: string }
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

const launcherItem =
  'flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-term-ink outline-none select-none data-[highlighted]:bg-term-raised data-[highlighted]:text-term-bright data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45'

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

  const reasonFor = (action: string) => unavailable.get(action)

  const renderTrailing = (action: string, shortcut?: string) => {
    const reason = reasonFor(action)
    if (reason) {
      return <span className="text-[11px] text-term-muted">Unavailable</span>
    }
    if (shortcut) {
      return <span className="text-[11px] text-term-muted">{shortcut}</span>
    }
    return null
  }

  return (
    <div
      data-slot="workbench-launcher"
      data-terminal-type=""
      className={cn(
        'pointer-events-auto absolute top-0 z-20 flex h-[var(--wb-cell-h,22px)] items-center gap-0.5 bg-term/95 px-1 text-term-muted',
        immersive ? 'right-[76px]' : 'right-1',
      )}
    >
      <Menu.Root
        onOpenChange={(open) => {
          if (open) setUnavailable(readUnavailable(host))
        }}
      >
        <Menu.Trigger
          aria-label="Open launcher"
          title="Open tool or terminal"
          className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-xs text-term-muted transition-colors hover:bg-term-raised hover:text-term-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus data-popup-open:bg-term-raised data-popup-open:text-term-ink"
        >
          <Icon.Add className="size-3.5" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner
            side="bottom"
            align="end"
            sideOffset={4}
            className="z-50"
          >
            <Menu.Popup
              finalFocus={false}
              data-slot="workbench-launcher-menu"
              data-terminal-type=""
              className="min-w-52 rounded-lg border border-term-line bg-term p-1 font-mono text-xs text-term-ink shadow-lg outline-none"
            >
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('shell.open'))}
                title={reasonFor('shell.open')}
                onClick={() => run('shell.open')}
              >
                <Icon.Terminal className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">Terminal</span>
                {renderTrailing('shell.open', '⌥⌘S')}
              </Menu.Item>
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('shell.new'))}
                title={reasonFor('shell.new')}
                onClick={() => run('shell.new')}
              >
                <Icon.Add className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">New terminal</span>
                {renderTrailing('shell.new')}
              </Menu.Item>
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('ide.open'))}
                title={reasonFor('ide.open')}
                onClick={() => run('ide.open')}
              >
                <Icon.Ide className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">IDE</span>
                {renderTrailing('ide.open', '⌥⌘E')}
              </Menu.Item>
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('cabinet.open'))}
                title={reasonFor('cabinet.open')}
                onClick={() => run('cabinet.open')}
              >
                <Icon.Apps className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">Gallery</span>
                {renderTrailing('cabinet.open')}
              </Menu.Item>
              {immersive ? (
                <Menu.Item
                  className={launcherItem}
                  disabled={Boolean(reasonFor('theo.focus'))}
                  title={reasonFor('theo.focus')}
                  onClick={() => run('theo.focus')}
                >
                  <Icon.Chat className="size-3.5 shrink-0 text-term-muted" />
                  <span className="min-w-0 flex-1">Theo</span>
                  {renderTrailing('theo.focus')}
                </Menu.Item>
              ) : null}
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('changes.open'))}
                title={reasonFor('changes.open')}
                onClick={() => run('changes.open')}
              >
                <Icon.Fork className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">Changes</span>
                {renderTrailing('changes.open', '⌥⌘G')}
              </Menu.Item>
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('side-chat.choose'))}
                title={reasonFor('side-chat.choose')}
                onClick={() => run('side-chat.choose')}
              >
                <Icon.Conversation className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">Side chat</span>
                {renderTrailing('side-chat.choose', '⌥⌘L')}
              </Menu.Item>
              <Menu.Separator className="my-1 h-px bg-term-line" />
              <Menu.Item
                className={launcherItem}
                disabled={Boolean(reasonFor('shell.choose'))}
                title={reasonFor('shell.choose')}
                onClick={() => run('shell.choose')}
              >
                <Icon.Settings className="size-3.5 shrink-0 text-term-muted" />
                <span className="min-w-0 flex-1">
                  Change profile / Attach session
                </span>
                {renderTrailing('shell.choose')}
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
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
