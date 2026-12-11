import { createFileRoute, redirect } from '@tanstack/react-router'

type CanvasSearch = {
  /** The node id of the standing program open on the canvas. */
  program?: string
  /** The node id of a saved session graph. */
  view?: string
  /** A session graph not saved yet: `project:<id>` or `tree:<any chat of it>` (lib/theorem/sessions). */
  sessions?: string
}

// Legacy `/canvas` route absorbed into `/spaces` (CW-31): keep deep links
// (`/canvas?program=…`, `/canvas?view=…`, `/canvas?sessions=…`) resolvable
// by redirecting cleanly into Spaces with all search parameters preserved.
export const Route = createFileRoute('/_chat/canvas')({
  validateSearch: (search: Record<string, unknown>): CanvasSearch => {
    const out: CanvasSearch = {}
    for (const key of ['program', 'view', 'sessions'] as const) {
      const value = search[key]
      if (typeof value === 'string' && value) out[key] = value
    }
    return out
  },
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/spaces',
      search,
      replace: true,
    })
  },
  component: () => null,
})
