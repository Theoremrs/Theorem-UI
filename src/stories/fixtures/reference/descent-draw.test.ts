// SOURCING: bun:test over the reference scene's drawing (TR-20/TR-22): the
// picture writes an anchor per thing a note can be about, and those anchors are
// the SEMANTIC places — the minimum, where the run started, where it stands, the
// two axes the loss matrix has — not pixels chosen by hand. A note that follows
// an anchor therefore follows the model.
import { describe, expect, test } from 'bun:test'
import { anchorStore } from '@/lib/blocks/annotate'
import type { StageSize } from '@/lib/blocks/ui'
import { bowl } from '../gradient-descent-kit/model'
import { DESCENT_START, descentAxes } from './descent-scene'
import { descentMapper, drawDescent } from './descent-draw'
import type { DescentTokens } from './descent-draw'

const SIZE: StageSize = { width: 900, height: 700, dpr: 1, visible: true }

const TOKENS: DescentTokens = {
  background: '#1d1b18',
  surface: '#262320',
  ink: '#ece7dd',
  muted: '#a39c92',
  accent: '#dd7a5c',
  line: '#3d3832',
  mono: 'monospace',
}

/** A canvas that draws nothing and answers what a drawing needs. */
const stub = () =>
  ({
    clearRect: () => {},
    fillRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    ellipse: () => {},
    fill: () => {},
    stroke: () => {},
    save: () => {},
    restore: () => {},
    setLineDash: () => {},
    fillText: () => {},
    measureText: () => ({ width: 10 }),
    globalAlpha: 1,
    lineWidth: 1,
    lineJoin: 'round',
    lineCap: 'round',
    fillStyle: '',
    strokeStyle: '',
    font: '',
  }) as unknown as CanvasRenderingContext2D

const centreOf = (box: {
  x: number
  y: number
  width: number
  height: number
}) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
})

describe('the landscape’s anchors are its semantic places', () => {
  const anchors = anchorStore()
  const mapper = descentMapper(SIZE.width, SIZE.height)
  const points: Array<[number, number]> = [
    [...DESCENT_START],
    [0.4, -0.2],
    [0.1, 0.06],
  ]
  drawDescent(
    stub(),
    SIZE,
    {
      kappa: 8,
      points,
      losses: [1, 2, 3],
      selection: null,
      tokens: TOKENS,
    },
    anchors,
  )

  test('the minimum, the start and the iterate are drawn where the model puts them', () => {
    const minimum = centreOf(anchors.get('minimum')!.box)
    const [cx, cy] = mapper.toScreen([0, 0])
    expect(minimum.x).toBeCloseTo(cx, 6)
    expect(minimum.y).toBeCloseTo(cy, 6)

    const start = centreOf(anchors.get('start')!.box)
    const [sx, sy] = mapper.toScreen(points[0]!)
    expect(start.x).toBeCloseTo(sx, 6)
    expect(start.y).toBeCloseTo(sy, 6)

    const current = centreOf(anchors.get('current')!.box)
    const [px, py] = mapper.toScreen(points.at(-1)!)
    expect(current.x).toBeCloseTo(px, 6)
    expect(current.y).toBeCloseTo(py, 6)
    // The step in hand is the same place as the iterate: one object, two notes.
    expect(centreOf(anchors.get('step')!.box).x).toBeCloseTo(px, 6)
  })

  test('each axis note sits along the eigenvector it names', () => {
    const axes = descentAxes(bowl(8))
    const [cx, cy] = mapper.toScreen([0, 0])
    for (const [anchor, axis] of [
      ['steep', axes.steep],
      ['flat', axes.flat],
    ] as const) {
      const at = centreOf(anchors.get(anchor)!.box)
      const dx = at.x - cx
      const dy = at.y - cy
      const length = Math.hypot(dx, dy)
      expect(length).toBeGreaterThan(0)
      // Screen space: the model's y grows up, the page's grows down.
      const screen: [number, number] = [axis[0], -axis[1]]
      expect(dx / length).toBeCloseTo(screen[0], 6)
      expect(dy / length).toBeCloseTo(screen[1], 6)
    }
  })

  test('every anchor a note points at is on the stage and visible', () => {
    for (const id of ['minimum', 'start', 'current', 'steep', 'flat', 'step'])
      expect(anchors.get(id)?.visible).toBe(true)
  })
})
