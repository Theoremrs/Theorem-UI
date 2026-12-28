import { createFileRoute, redirect } from '@tanstack/react-router'

type CanvasSearch = {
  /** An existing programmable graph, opened read-only. */
  program?: string
  /** A media graph open in the editor (see /spaces). */
  mediaGraph?: string
  /** The node id of a saved session graph. */
  view?: string
  /** A session graph not saved yet: `project:<id>` or `tree:<any chat of it>` (lib/theorem/sessions). */
  sessions?: string
}

// Legacy `/canvas` route absorbed into `/spaces` (CW-31): keep session graph deep
// links (`/canvas?view=…`, `/canvas?sessions=…`) resolvable by redirecting into
// Spaces with those parameters preserved. Preserve old program links too.
export const Route = createFileRoute('/_chat/canvas')({
  validateSearch: (search: Record<string, unknown>): CanvasSearch => {
    const out: CanvasSearch = {}
    for (const key of ['view', 'sessions', 'program', 'mediaGraph'] as const) {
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
