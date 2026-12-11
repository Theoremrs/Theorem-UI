// SOURCING: Base UI Toolbar (one tab stop, arrow keys between the tools; already the
// notes panel's), coss ui popover (the Librarian opens from its button), the organization
// read (the Librarian's status), the workbench placement hook (the workspace toggle, moved
// here from the rail), the shell state (the files, moved here from the rail), the owner's
// Streamline marks of 2026-12-10. The arrangement follows the owner's reference of the
// same day: small tools in a row along the sidebar's foot, with room at the end for one
// more that belongs to the mode.
import { Toolbar } from '@base-ui/react/toolbar'
import { Link, useMatchRoute } from '@tanstack/react-router'
import { useState } from 'react'
import type { ReactNode } from 'react'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Icon } from '@/components/icons'
import {
  LibrarianPanel,
  librarianHasNews,
  librarianLine,
} from '@/components/organize/librarian-panel'
import { WORKBENCH_LABEL } from '@/components/workbench/label'
import { useWorkbenchPlacement } from '@/components/workbench/use-workbench-placement'
import { useOrganization } from '@/lib/theorem/organization'
import { cn } from '@/lib/utils'
import { useShell } from './shell-state'

/**
 * The line a stroked mark is drawn with here, in its 24-unit box. The painted marks
 * beside it are Streamline's, whose line is 2px in a 48px box (measured), a
 * twenty-fourth of the mark: this is the same line, so the row is one weight.
 */
export const MARK_LINE = 1

/**
 * One tool: a square a pointer can hit, with a mark that rests grey and takes its colour
 * when the tool is on (styles.css, .rail-mark).
 */
const tool =
  'relative flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus aria-pressed:bg-selected aria-pressed:text-ink aria-[current=page]:bg-selected aria-[current=page]:text-ink data-popup-open:bg-hover data-popup-open:text-ink pointer-coarse:size-11'

/** The Librarian behind its button: marked while it has news, opened to read it. */
function LibrarianTool() {
  const { data } = useOrganization()
  const [open, setOpen] = useState(false)
  const librarian = data?.served ? data.librarian : undefined
  const news = librarian !== undefined && librarianHasNews(librarian)
  const says = librarian ? librarianLine(librarian) : undefined
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Toolbar.Button
            aria-label={
              news && says ? `Librarian: ${says}` : 'Librarian'
            }
            title={says ? `Librarian · ${says}` : 'Librarian'}
            data-active={open || news || undefined}
            data-news={news || undefined}
            className={tool}
          />
        }
      >
        <Icon.Library
          className={cn(
            'size-4',
            librarian?.state === 'working' &&
              'animate-pulse motion-reduce:animate-none',
          )}
        />
        {news && (
          <span
            aria-hidden="true"
            className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-primary ring-2 ring-(--surface-sheet,transparent)"
          />
        )}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" className="w-80">
        {librarian ? (
          <LibrarianPanel librarian={librarian} />
        ) : (
          <section aria-label="Librarian" className="text-sm">
            <h2 className="font-medium">Librarian</h2>
            <p className="pt-1 text-xs leading-relaxed text-ink-muted">
              {data
                ? 'This Theorem does not run the Librarian, so threads stay where you put them.'
                : 'Reading what the Librarian has done…'}
            </p>
          </section>
        )}
      </PopoverPopup>
    </Popover>
  )
}

/**
 * The tools along the sidebar's foot, the same under every mode: Settings, the Librarian,
 * the files and the workspace. `end` is the mode's own tool, set at the far end.
 */
export function SidebarFoot({ end }: { end?: ReactNode }) {
  const filesShown = useShell((s) => s.filesShown)
  const { requestedPlacement, toggle } = useWorkbenchPlacement()
  const workbenchOpen = requestedPlacement !== undefined
  const inSettings = Boolean(useMatchRoute()({ to: '/settings', fuzzy: true }))
  return (
    <div
      data-slot="sidebar-foot"
      className="flex shrink-0 items-center gap-1 border-t border-separator/70 px-1.5 py-1"
    >
      <Toolbar.Root
        aria-label="Sidebar tools"
        className="flex min-w-0 items-center gap-0.5"
      >
        <Toolbar.Link
          render={<Link to="/settings" />}
          aria-label="Settings"
          title="Settings"
          aria-current={inSettings ? 'page' : undefined}
          className={tool}
        >
          <Icon.SettingsWheel className="size-4" />
        </Toolbar.Link>
        <LibrarianTool />
        <Toolbar.Button
          aria-label="Files"
          title={filesShown ? 'Hide the files' : 'Show the files'}
          aria-pressed={filesShown}
          onClick={() => useShell.getState().setFilesShown(!filesShown)}
          className={tool}
        >
          <Icon.FolderSearch className="size-4" />
        </Toolbar.Button>
        <Toolbar.Button
          aria-label={WORKBENCH_LABEL}
          title={
            workbenchOpen
              ? `Close the ${WORKBENCH_LABEL.toLowerCase()}`
              : `Open the ${WORKBENCH_LABEL.toLowerCase()}`
          }
          aria-pressed={workbenchOpen}
          onClick={() => toggle()}
          className={tool}
        >
          <Icon.Terminal className="size-4" strokeWidth={MARK_LINE} />
        </Toolbar.Button>
      </Toolbar.Root>
      {end && (
        <div className="ms-auto flex min-w-0 items-center justify-end">
          {end}
        </div>
      )}
    </div>
  )
}
