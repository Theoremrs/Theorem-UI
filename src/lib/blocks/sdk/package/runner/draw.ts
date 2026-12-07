// SOURCING: the adapter contract's `ModelView` (a read-only projection of the
// construction) and `Shape` (what a definition looks like), and nothing else.
// This is the runner's renderer: it reads the model and writes SVG, which is
// what a machine with no browser can draw. It is not a second renderer
// authority — it is the same projection rule the renderer adapters use (`at`,
// `radius`, `make`), in the one medium the runner has.
import type { ModelView, Shape } from '../../adapters/contract'
import type { ObjectRef } from '../../types'

/** A place in the scene, in metres: `y` grows up. */
export interface Place {
  x: number
  y: number
}

/** How a scene is drawn when there is no browser to draw it. */
export interface SceneDrawing {
  /** Metres across the drawing's shorter side. */
  view: number
  /** What one definition looks like: where its state puts it, and how big it is. */
  shapes?: Record<string, Shape<string>>
  /** What the drawing is called; the artifact's title unless given. */
  title?: string
  /** The drawing's own size, in pixels. */
  size?: { width: number; height: number }
}

/** What the runner draws a definition as when it declares no shape. */
export const DEFAULT_RADIUS = 0.12

/** The drawing's palette: the runner has no page to read tokens from. */
const INK = '#ece7dd'
const MUTED = '#a39c92'
const BACKGROUND = '#1d1b18'
const LINE = '#3d3832'
const ACCENT = '#dd7a5c'

/** The place a state says it is at, in the shapes the SDK's own scenes use. */
export function placeOf(state: unknown): Place | undefined {
  if (typeof state !== 'object' || state === null) return undefined
  const held = state as { position?: unknown; x?: unknown; y?: unknown }
  const at = (held.position ?? held) as Partial<Place> | undefined
  if (typeof at?.x !== 'number' || typeof at?.y !== 'number') return undefined
  return { x: at.x, y: at.y }
}

const escape = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/**
 * The scene as SVG: every object where its own state puts it, in the shape its
 * definition declares, with what it is beside it. Objects whose state is not a
 * place are listed rather than dropped, so a drawing never silently loses one.
 */
export function drawScene(
  view: ModelView,
  drawing: SceneDrawing,
  title: string,
): string {
  const { width, height } = drawing.size ?? { width: 960, height: 640 }
  const scale = Math.min(width, height) / Math.max(0.001, drawing.view)
  const centre = { x: width / 2, y: height / 2 }
  const objects = view.objects().sort((a, b) => a.id.localeCompare(b.id))
  const drawn: Array<string> = []
  const unplaced: Array<string> = []

  // A metre grid, so a place can be read off the picture.
  const grid: Array<string> = []
  const step = scale
  for (let x = centre.x % step; x < width; x += step)
    grid.push(
      `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${height}" />`,
    )
  for (let y = centre.y % step; y < height; y += step)
    grid.push(
      `<line x1="0" y1="${y.toFixed(1)}" x2="${width}" y2="${y.toFixed(1)}" />`,
    )

  for (const instance of objects) {
    const ref: ObjectRef = { id: instance.id, definition: instance.definition }
    const shape = drawing.shapes?.[instance.definition.id]
    const at = shape ? shape.at(instance.state) : placeOf(instance.state)
    if (!at) {
      unplaced.push(instance.id)
      continue
    }
    const radius = Math.max(3, (shape?.radius ?? DEFAULT_RADIUS) * scale)
    const fill = shape?.make(ref) ?? ACCENT
    const x = centre.x + at.x * scale
    const y = centre.y - at.y * scale
    drawn.push(
      `<g data-object="${escape(instance.id)}">` +
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius.toFixed(1)}" fill="${escape(fill)}" />` +
        `<text x="${(x + radius + 6).toFixed(1)}" y="${(y + 4).toFixed(1)}" fill="${INK}" font-family="ui-monospace, Menlo, monospace" font-size="12">${escape(instance.id)}</text>` +
        `</g>`,
    )
  }

  const footer =
    `${objects.length} object(s), revision ${view.revision}` +
    (unplaced.length > 0 ? ` — not drawn (no place in its state): ${unplaced.join(', ')}` : '')

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escape(title)}">`,
    `<rect width="${width}" height="${height}" fill="${BACKGROUND}" />`,
    `<g stroke="${LINE}" stroke-width="1" opacity="0.4">${grid.join('')}</g>`,
    drawn.join(''),
    `<text x="16" y="26" fill="${INK}" font-family="ui-serif, Georgia, serif" font-size="16">${escape(title)}</text>`,
    `<text x="16" y="${height - 14}" fill="${MUTED}" font-family="ui-monospace, Menlo, monospace" font-size="11">${escape(footer)}</text>`,
    `</svg>`,
  ].join('\n')
}

/** The drawing as a page of its own: what a browser opens when there is one. */
export function pageOf(svg: string, title: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${escape(title)}</title>
<style>html,body{margin:0;height:100%;background:${BACKGROUND};color:${INK};font:14px ui-serif,Georgia,serif}body{display:grid;place-items:center}svg{max-width:100vw;max-height:100vh}</style>
</head><body>${svg}</body></html>
`
}
