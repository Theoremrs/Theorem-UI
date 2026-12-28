// SOURCING: the registry's own `rendererBinding` on a block declaration (the
// same string the native roster serves in `BlockDescriptor.rendererBinding`)
// and the app's installed renderers. This is the join key, not a block kind: a
// projection whose target another owner reads is drawn by the renderer
// registered for that binding, so adding one is a declaration plus a
// contribution rather than a branch in the tool.
//
// The map is immutable and injected (`nativeToolsFor`), never a mutable global
// registry: the app's set is one frozen value, a component test mounts its own,
// and no module load installs anything.
//
// The one entry is loaded when a placement is first drawn, not when a note
// mounts: what an artifact is drawn by (its renderer table, the notebook, OpenUI
// and Markdown renderers, Mermaid, the App's document view) is an order of
// magnitude larger than the note engine, and a note that holds no artifact pays
// none of it. This is the same rule `notes/kinds/embed-block` follows for the
// media and PDF panels.
import { Suspense, createContext, createElement, lazy, useContext } from 'react'
import type { ComponentType } from 'react'
import type { ProjectionReference } from './projection'

export const MAX_CANVAS_EMBED_DEPTH = 4

export const CanvasEmbedDepthContext = createContext<{
  readonly depth: number
  readonly ancestors: readonly string[]
}>({
  depth: 0,
  ancestors: [],
})

/**
 * What an installed projection renderer is given.
 *
 * The reference the block's own source field holds: a renderer is handed what
 * the block says about its target and nothing read on its behalf. Reading the
 * target is the renderer's owner's business, so a projection whose target has a
 * different owner (an artifact's document owner) reads it through that owner and
 * never through the projection route.
 */
export type ProjectionRendererProps = {
  /** The reference the block's declared source field holds, as the block stores it. */
  readonly reference: ProjectionReference
}

export type ProjectionRenderer = ComponentType<ProjectionRendererProps>

const ArtifactProjection = lazy(async () => ({
  default: (await import('./artifact-projection')).ArtifactProjection,
}))

/**
 * The artifact placement, with its owner's module loaded on first draw.
 *
 * The boundary is here rather than in the tool so every surface that installs
 * this table gets the same behaviour, and a fallback stands where the placement
 * will be for the one frame the chunk takes.
 */
function ArtifactPlacement(props: ProjectionRendererProps) {
  return createElement(
    Suspense,
    {
      fallback: createElement(
        'span',
        {
          className:
            'note-artifact note-artifact--loading text-xs text-ink-muted',
        },
        'Opening…',
      ),
    },
    createElement(ArtifactProjection, props),
  )
}

function CanvasPlacement({ reference }: ProjectionRendererProps) {
  const { depth, ancestors } = useContext(CanvasEmbedDepthContext)
  const targetId = reference.id || 'canvas'
  const isCycle = ancestors.includes(targetId)
  const depthExceeded = depth >= MAX_CANVAS_EMBED_DEPTH
  if (isCycle || depthExceeded) {
    return createElement(
      'div',
      {
        className:
          'rounded-md border border-dashed border-separator bg-surface px-3 py-2 text-xs text-ink-muted',
        'data-projection-kind': 'canvas',
        'data-recursion-guarded': 'true',
      },
      isCycle
        ? `Nested canvas cycle prevented for ${targetId}`
        : `Canvas nesting depth limit (${MAX_CANVAS_EMBED_DEPTH}) reached for ${targetId}`,
    )
  }
  return createElement(
    CanvasEmbedDepthContext.Provider,
    { value: { depth: depth + 1, ancestors: [...ancestors, targetId] } },
    createElement(
      'div',
      {
        className:
          'rounded-md border border-separator bg-raised px-3 py-2 text-xs text-ink',
        'data-projection-kind': 'canvas',
        'data-canvas-id': targetId,
        'data-embed-depth': String(depth + 1),
      },
      createElement('div', { className: 'font-medium' }, `Embedded canvas: ${targetId}`),
      createElement(
        'div',
        { className: 'mt-0.5 text-[11px] text-ink-muted' },
        reference.pinnedRevision
          ? `Pinned revision ${reference.pinnedRevision}`
          : 'Live canvas reference',
      ),
    ),
  )
}

function ThreadPlacement({ reference }: ProjectionRendererProps) {
  return createElement(
    'div',
    {
      className:
        'rounded-md border border-separator bg-raised px-3 py-2 text-xs text-ink',
      'data-projection-kind': 'thread',
      'data-thread-id': reference.id,
    },
    createElement('div', { className: 'font-medium' }, `Thread: ${reference.id}`),
    createElement(
      'div',
      { className: 'mt-0.5 text-[11px] text-ink-muted' },
      'Canonical conversation thread projection',
    ),
  )
}

function MetricPlacement({ reference }: ProjectionRendererProps) {
  return createElement(
    'div',
    {
      className:
        'rounded-md border border-separator bg-raised px-3 py-2 text-xs text-ink',
      'data-projection-kind': 'metric',
      'data-metric-id': reference.id,
    },
    createElement('div', { className: 'font-medium' }, `Metric: ${reference.id}`),
    createElement(
      'div',
      { className: 'mt-0.5 text-[11px] text-ink-muted' },
      reference.pinnedRevision
        ? `Pinned metric snapshot (${reference.pinnedRevision})`
        : 'Live canonical metric projection',
    ),
  )
}

function RecordTablePlacement({ reference }: ProjectionRendererProps) {
  return createElement(
    'div',
    {
      className:
        'rounded-md border border-separator bg-raised px-3 py-2 text-xs text-ink',
      'data-projection-kind': 'record-table',
      'data-collection-id': reference.id,
    },
    createElement('div', { className: 'font-medium' }, `Record table: ${reference.id}`),
    createElement(
      'div',
      { className: 'mt-0.5 text-[11px] text-ink-muted' },
      'Canonical graph query / collection projection',
    ),
  )
}

/**
 * The renderers this build installs, by the declaration's `rendererBinding`.
 *
 * A transclusion has no entry and keeps the route's own drawing.
 */
export const PROJECTION_RENDERERS: Readonly<
  Record<string, ProjectionRenderer>
> = Object.freeze({
  'theorem.block.artifact': ArtifactPlacement,
  'theorem.block.canvas': CanvasPlacement,
  'theorem.block.thread': ThreadPlacement,
  'theorem.block.metric': MetricPlacement,
  'theorem.block.record-table': RecordTablePlacement,
})

/** The renderer installed for a declaration's binding, when this build has one. */
export function projectionRendererFor(
  renderers: Readonly<Record<string, ProjectionRenderer>>,
  binding: string,
): ProjectionRenderer | undefined {
  return Object.hasOwn(renderers, binding) ? renderers[binding] : undefined
}
