// SOURCING: the organization read and its views (lib/theorem/organization over @tanstack/react-query), the navigation catalog (lib/navigation), coss sidebar menu rows, SessionGlyph, SessionStatus and useUnread (the two-line session row, SPEC-THEOREM-ADAPTIVE-SIDEBAR-1.0 D7). A contribution of its own: it registers here and the compositor knows nothing of it (A07).
import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
} from '@/components/coss/sidebar'
import { useShell } from '@/components/shell/shell-state'
import {
  registerNavModule,
  registerNavProvider,
} from '@/lib/navigation/registry'
import type { NavModuleProps } from '@/lib/navigation/registry'
import {
  lastMoved,
  useOrganization,
  useOrganizedViews,
} from '@/lib/theorem/organization'
import type { ThreadEntry } from '@/lib/theorem/organization'
import { SessionGlyph } from './glyphs'
import { SessionStatus, UnreadMark, useUnread } from './session-status'

const ROW =
  'relative z-[1] flex min-h-(--nav-row-two) w-full min-w-0 items-center gap-(--nav-gap) rounded-(--nav-radius) px-(--nav-row-pad) text-start outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus'

/**
 * The sessions working now or waiting on the person, newest first, across
 * every project: a run in progress, a question, a failure to look at. In the
 * IDE a row opens the session beside Theia; elsewhere it opens the thread.
 */
function ActiveWorkModule({ composition, config }: NavModuleProps) {
  const views = useOrganizedViews()
  const served = useOrganization().data?.served ?? false
  const [all, setAll] = useState(false)
  const limit = Number(config.limit)
  const busy = new Map<string, ThreadEntry>()
  for (const thread of [...views.attention, ...views.running])
    busy.set(thread.threadId, thread)
  const threads = [...busy.values()].sort((a, b) => lastMoved(b) - lastMoved(a))
  if (threads.length === 0) return null
  const shown = all ? threads : threads.slice(0, limit)
  const more = threads.length - shown.length
  const beside = composition === 'ide'
  return (
    <SidebarGroup className="p-0">
      <SidebarGroupLabel className="gap-(--nav-gap) px-2">
        <span className="min-w-0 flex-1 truncate">In progress</span>
        <span data-nav-meta="" className="tabular-nums">
          {threads.length}
        </span>
      </SidebarGroupLabel>
      <SidebarMenu aria-label="In progress">
        {shown.map((thread) => (
          <ActiveRow
            key={thread.threadId}
            thread={thread}
            beside={beside}
            served={served}
          />
        ))}
        {more > 0 && (
          <SidebarMenuItem>
            <button
              type="button"
              data-nav-walk=""
              onClick={() => setAll(true)}
              className="flex min-h-(--nav-row) w-full items-center rounded-(--nav-radius) px-(--nav-row-pad) ps-[calc(var(--nav-row-pad)+var(--nav-icon)+var(--nav-gap))] text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              Show {more} more
            </button>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}

/** One busy session: selected while it is the open one, unread and waiting each said apart. */
function ActiveRow({
  thread,
  beside,
  served,
}: {
  thread: ThreadEntry
  beside: boolean
  served: boolean
}) {
  const isOpen = useShell((s) => s.chatThreadId === thread.threadId)
  const item = useRef<HTMLLIElement>(null)
  const unread = useUnread(thread, served, item)
  const title = thread.title || 'New chat'
  const body = (
    <>
      <SessionGlyph
        threadId={thread.threadId}
        className="size-(--nav-icon) shrink-0 text-ink-muted"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1 text-ink">
          <span
            className={
              unread
                ? 'truncate [font:var(--recipe-nav-selected)]'
                : 'truncate [font:var(--recipe-nav-label)] in-aria-[current=page]:[font:var(--recipe-nav-selected)]'
            }
          >
            {title}
          </span>
          {unread && <UnreadMark />}
        </span>
        <span data-nav-meta="" className="truncate">
          <SessionStatus thread={thread} running={thread.attention.running} />
        </span>
      </span>
    </>
  )
  const marks = {
    'aria-current': isOpen ? ('page' as const) : undefined,
    'data-unread': unread || undefined,
    'data-session': thread.threadId,
    'data-nav-walk': '',
    className: ROW,
  }
  return (
    <SidebarMenuItem ref={item}>
      {beside ? (
        <button
          type="button"
          {...marks}
          onClick={() => useShell.getState().setChatThreadId(thread.threadId)}
        >
          {body}
        </button>
      ) : (
        <Link to="/c/$threadId" params={{ threadId: thread.threadId }} {...marks}>
          {body}
        </Link>
      )}
    </SidebarMenuItem>
  )
}

/** Installs the contribution; returns its removal. */
export function installActiveWork() {
  const removeProvider = registerNavProvider({
    id: 'theorem.activity',
    label: 'Activity',
  })
  const removeModule = registerNavModule({
    id: 'theorem.activity.in-progress',
    label: 'In progress',
    provider: 'theorem.activity',
    role: 'activity',
    scopes: ['chat', 'ide'],
    options: [
      {
        key: 'limit',
        label: 'Show',
        choices: [
          { value: '3', label: '3' },
          { value: '5', label: '5' },
          { value: '10', label: '10' },
        ],
        default: '5',
      },
    ],
    Component: ActiveWorkModule,
  })
  return () => {
    removeModule()
    removeProvider()
  }
}
