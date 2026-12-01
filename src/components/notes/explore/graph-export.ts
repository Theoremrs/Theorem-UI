// SOURCING: hand-rolled, because no installed package exports a graph as an image: html-to-image, dom-to-image and the like are not dependencies (node_modules is shared, so none can be added from a lane), React Flow's own export example needs html-to-image, and cosmos.gl draws to WebGL, which cannot be read back. The graph's positions and edges are plain data, so they are drawn on a 2D canvas (the one platform API for this) and saved through toBlob and an anchor.
export type GraphScene = {
  nodes: Array<{
    x: number
    y: number
    label: string
    /** A CSS colour, or a `var(--token)` the page defines. */
    color: string
    radius: number
  }>
  /** Indices into `nodes`. */
  links: Array<[number, number]>
  /** A CSS colour or `var(--token)`. */
  background: string
  /** The label and link colour. */
  ink: string
}

const PADDING = 48
const SCALE = 2

/** A colour or `var(--token)` as the page resolves it, readable by a canvas. */
export function resolveColour(host: Element, value: string) {
  const probe = document.createElement('span')
  probe.style.color = value
  host.append(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  return resolved || value
}

/** The size the image needs for `scene`, and where its origin sits in it. */
export function sceneBounds(scene: GraphScene) {
  const xs = scene.nodes.map((n) => n.x)
  const ys = scene.nodes.map((n) => n.y)
  const left = Math.min(...xs, 0) - PADDING
  const top = Math.min(...ys, 0) - PADDING
  return {
    left,
    top,
    width: Math.max(Math.max(...xs, 0) - left + PADDING, 1),
    height: Math.max(Math.max(...ys, 0) - top + PADDING, 1),
  }
}

/** Draws `scene` onto `ctx`: links, then nodes with their names beneath. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: GraphScene,
  bounds = sceneBounds(scene),
) {
  ctx.fillStyle = scene.background
  ctx.fillRect(0, 0, bounds.width * SCALE, bounds.height * SCALE)
  ctx.save()
  ctx.scale(SCALE, SCALE)
  ctx.translate(-bounds.left, -bounds.top)
  ctx.strokeStyle = scene.ink
  ctx.globalAlpha = 0.45
  ctx.lineWidth = 1
  for (const [a, b] of scene.links) {
    const from = scene.nodes[a]
    const to = scene.nodes[b]
    if (!from || !to) continue
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.font = '11px sans-serif'
  for (const node of scene.nodes) {
    ctx.fillStyle = node.color
    ctx.beginPath()
    ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = scene.ink
    ctx.fillText(node.label, node.x, node.y + node.radius + 13)
  }
  ctx.restore()
}

/** Saves `scene` as `<name>.png`. */
export function exportGraphPng(scene: GraphScene, name: string) {
  const bounds = sceneBounds(scene)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(bounds.width * SCALE)
  canvas.height = Math.ceil(bounds.height * SCALE)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  drawScene(ctx, scene, bounds)
  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${name}.png`
    link.click()
    URL.revokeObjectURL(url)
  }, 'image/png')
}
