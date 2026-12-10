import { createFileRoute } from '@tanstack/react-router'

export type WorkbenchRepresentation = 'graph' | 'split' | 'output'

export type SpacesSearch = {
  /** The id of a canvas (a patch on the creative engine) open in Spaces. */
  patch?: string
  /** The node id of a programmable canvas / computational graph open in Spaces. */
  program?: string
  /** The space id of an independent saved spatial canvas open in Spaces. */
  canvas?: string
  /** The grouping Space (project id) focused in the Spaces sidebar. */
  space?: string
  /** The node id of a saved session graph. */
  view?: string
  /** A session graph not saved yet: `project:<id>` or `tree:<any chat of it>` (lib/theorem/sessions). */
  sessions?: string
  /** Active representation for computational canvases: Graph, Split, or Output. */
  mode?: WorkbenchRepresentation
}

// Spaces absorbs Canvas: the _chat layout renders the unified Spaces workbench
// and keeps the last conversation mounted with its shared bottom composer.
export const Route = createFileRoute('/_chat/spaces')({
  validateSearch: (search: Record<string, unknown>): SpacesSearch => {
    const out: SpacesSearch = {}
    for (const key of ['patch', 'program', 'canvas', 'space', 'view', 'sessions'] as const) {
      const value = search[key]
      if (typeof value === 'string' && value) out[key] = value
    }
    if (
      search.mode === 'graph' ||
      search.mode === 'split' ||
      search.mode === 'output'
    ) {
      out.mode = search.mode
    }
    return out
  },
  component: () => null,
})
