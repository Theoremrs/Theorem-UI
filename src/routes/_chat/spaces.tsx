import { createFileRoute } from '@tanstack/react-router'

export type SpacesSearch = {
  /** The id of a canvas (a patch on the creative engine) open in Spaces. */
  patch?: string
  /** The space id of an independent saved spatial canvas open in Spaces. */
  canvas?: string
  /** The grouping Space (project id) focused in the Spaces sidebar. */
  space?: string
  /** An existing programmable graph, opened read-only. */
  program?: string
  /** A media graph open in the editor: a saved program's node id, or `new` for the starter chooser. */
  mediaGraph?: string
  /** The node id of a saved session graph. */
  view?: string
  /** A session graph not saved yet: `project:<id>` or `tree:<any chat of it>` (lib/theorem/sessions). */
  sessions?: string
}

// Spaces absorbs Canvas: the _chat layout renders the unified Spaces workbench
// and keeps the last conversation mounted with its shared bottom composer.
export const Route = createFileRoute('/_chat/spaces')({
  validateSearch: (search: Record<string, unknown>): SpacesSearch => {
    const out: SpacesSearch = {}
    for (const key of [
      'patch',
      'canvas',
      'space',
      'view',
      'sessions',
      'program',
      'mediaGraph',
    ] as const) {
      const value = search[key]
      if (typeof value === 'string' && value) out[key] = value
    }
    return out
  },
  component: () => null,
})
