// SOURCING: bun:test over the gradient-descent exemplar's own model and
// drawing (the App the 2026-11-30 contract re-presents). What it holds is the
// geometry the picture claims: the axes are the loss matrix's eigenvectors, a
// drawn contour is a set of one loss, and the alternation the verdict counts is
// counted on the steep axis.
//
// The first of these was wrong in the delivered version: `AXES` held the
// reflections of the eigenvectors across the x axis (curvature along the
// "steep" one was 0.7446, not 1), so the two axis labels sat on each other's
// lines and `steepFlips` counted the flat axis' alternation. The contours
// themselves were right — the canvas' y-down rotation cancels the model's
// y-up one — and the contour test is here to keep them that way: it samples the
// loss along the very ellipses `drawContours` hands the canvas, not along a
// second copy of the geometry.
import { describe, expect, test } from 'bun:test'
import { contourOf, drawContours } from './gradient-descent-kit/draw'
import {
  advance,
  AXES,
  bowl,
  classify,
  lossAt,
  mapper,
  multipliers,
  PRESETS,
  start,
  steepFlips,
} from './gradient-descent-kit/model'
import type { Path, Point, Settings } from './gradient-descent-kit/model'

const preset = (name: string): Settings => {
  const found = PRESETS.find((each) => each.name === name)
  if (!found) throw new Error(`no preset ${name}`)
  return found.settings
}

/** A run of `steps` steps of one preset. */
const run = (settings: Settings, steps: number): Path => {
  const path = start(settings.kappa)
  for (let step = 0; step < steps; step++) advance(path, settings)
  return path
}

/** The matrix's action on a vector. */
const apply = (kappa: number, v: Point): Point => {
  const b = bowl(kappa)
  return [b.a11 * v[0] + b.a12 * v[1], b.a12 * v[0] + b.a22 * v[1]]
}

/** One ellipse a canvas was asked to draw, in its own arguments. */
type Ellipse = [number, number, number, number, number]

/** A canvas that draws nothing and remembers every ellipse it was given. */
function recording(): {
  context: CanvasRenderingContext2D
  ellipses: Array<Ellipse>
} {
  const ellipses: Array<Ellipse> = []
  const context = {
    lineWidth: 0,
    strokeStyle: '',
    globalAlpha: 1,
    beginPath: () => {},
    stroke: () => {},
    ellipse: (x: number, y: number, rx: number, ry: number, rotation: number) =>
      void ellipses.push([x, y, rx, ry, rotation]),
  }
  return {
    context: context as unknown as CanvasRenderingContext2D,
    ellipses,
  }
}

/** Where a drawn ellipse puts a point at parameter `t`, in the bowl's coordinates. */
const onEllipse = (
  ellipse: Ellipse,
  width: number,
  height: number,
  t: number,
): Point => {
  const [cx, cy, rx, ry, rotation] = ellipse
  const localX = rx * Math.cos(t)
  const localY = ry * Math.sin(t)
  return mapper(width, height).toWorld([
    cx + localX * Math.cos(rotation) - localY * Math.sin(rotation),
    cy + localX * Math.sin(rotation) + localY * Math.cos(rotation),
  ])
}

describe('the bowl’s axes (TR-20: the picture says what it means)', () => {
  test('each axis is the eigenvector of the eigenvalue it is named for', () => {
    for (const kappa of [4, 8, 20]) {
      const steep = apply(kappa, AXES.steep)
      const flat = apply(kappa, AXES.flat)
      // A·v = λv, to the precision the picture is drawn at.
      expect(steep[0]).toBeCloseTo(AXES.steep[0] * 1, 9)
      expect(steep[1]).toBeCloseTo(AXES.steep[1] * 1, 9)
      expect(flat[0]).toBeCloseTo(AXES.flat[0] * (1 / kappa), 9)
      expect(flat[1]).toBeCloseTo(AXES.flat[1] * (1 / kappa), 9)
    }
  })

  test('the two axes are a unit orthonormal pair', () => {
    expect(Math.hypot(...AXES.steep)).toBeCloseTo(1, 12)
    expect(Math.hypot(...AXES.flat)).toBeCloseTo(1, 12)
    expect(
      AXES.steep[0] * AXES.flat[0] + AXES.steep[1] * AXES.flat[1],
    ).toBeCloseTo(0, 12)
  })
})

describe('a drawn contour is a set of one loss', () => {
  test('the loss is constant all the way round every contour the stage draws', () => {
    const settings = preset('zigzag')
    const matrix = bowl(settings.kappa)
    const levels = [0.02, 0.2, 2, 12]
    const width = 900
    const height = 700
    const canvas = recording()
    // The very call `drawSurface` makes: what it draws is what is sampled.
    drawContours(canvas.context, levels, matrix, mapper(width, height), '#000')
    expect(canvas.ellipses).toHaveLength(levels.length)
    canvas.ellipses.forEach((ellipse, index) => {
      const level = levels[index]!
      for (let step = 0; step < 16; step++) {
        const at = onEllipse(ellipse, width, height, (step / 16) * Math.PI * 2)
        // The contour is drawn to a pixel: a stage 700 px across a bowl of a
        // few units resolves about 0.5% of a level.
        expect(lossAt(at, matrix) / level).toBeCloseTo(1, 2)
      }
    })
  })

  test('the contour’s semi-axes follow the eigenvalues, not each other', () => {
    const settings = preset('zigzag')
    const m = mapper(900, 700)
    const contour = contourOf(1, bowl(settings.kappa), m)
    // The steep axis shrinks fastest, so it is the short semi-axis.
    expect(contour.steep).toBeLessThan(contour.flat)
    expect(contour.flat / contour.steep).toBeCloseTo(
      Math.sqrt(settings.kappa),
      9,
    )
  })
})

describe('the verdict counts the alternation where it happens', () => {
  test('the zig-zag preset alternates on the steep axis, the slow one does not', () => {
    const zigzag = preset('zigzag')
    const slow = preset('slow')
    // η 1.6 against a steep curvature of 1: the steep error is multiplied by
    // -0.6 each step, so the path changes side almost every step.
    expect(multipliers(zigzag).alternates).toBe(true)
    expect(steepFlips(run(zigzag, 12))).toBeGreaterThanOrEqual(6)

    expect(multipliers(slow).alternates).toBe(false)
    expect(steepFlips(run(slow, 12))).toBe(0)
  })

  test('the verdict names the zig-zag from the run it is given', () => {
    expect(classify(run(preset('zigzag'), 12), preset('zigzag')).label).toBe(
      'zig-zagging across the valley',
    )
    expect(classify(run(preset('slow'), 12), preset('slow')).label).not.toBe(
      'zig-zagging across the valley',
    )
  })
})
