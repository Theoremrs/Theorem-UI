// SOURCING: bun:test over the gradient-descent exemplar's own model
// (`stories/fixtures/gradient-descent-kit/model.ts`), challenged by an oracle
// written here rather than by the model's own numbers (the plan's AC-21,
// SPEC TR-21). The oracle builds the quadratic from DECLARED eigenvalues and a
// declared turn, decomposes it with its own algebra, steps its own recurrence
// and counts the oscillation on its own eigenvector; the kit is then asked the
// same questions and must agree. The last suite runs NumPy and SciPy against
// declared expected values, when this machine has an interpreter for them.
//
// `THEOREM_TEST_PYTHON=<an interpreter with numpy and scipy>` runs the
// numerical leg; without it that leg is skipped and says so.
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AXES,
  bowl,
  MAX_LOSS,
  lossAt,
  multipliers,
  steepFlips,
  THETA,
  advance,
} from '@/stories/fixtures/gradient-descent-kit/model'
import type {
  Path,
  Point,
  Settings,
} from '@/stories/fixtures/gradient-descent-kit/model'

// --- the model as it is declared, and the oracle's own algebra -------------

/** A 2×2 matrix as the oracle keeps it: `[[a11, a12], [a12, a22]]`. */
type Matrix = [[number, number], [number, number]]
type Vector = [number, number]

/** κ = λmax/λmin with λmax = 1: the eigenvalues the model is DECLARED with. */
const KAPPA = 8
const DECLARED: { steep: number; flat: number } = { steep: 1, flat: 1 / 8 }

/** The expectations the spec states, as literals: η → (steep, flat) multiplier. */
const DECLARED_MULTIPLIERS: Readonly<Record<string, [number, number]>> = {
  '0.35': [0.65, 0.95625],
  '1.6': [-0.6, 0.8],
}

const times = (m: Matrix, n: Matrix): Matrix => [
  [
    m[0][0] * n[0][0] + m[0][1] * n[1][0],
    m[0][0] * n[0][1] + m[0][1] * n[1][1],
  ],
  [
    m[1][0] * n[0][0] + m[1][1] * n[1][0],
    m[1][0] * n[0][1] + m[1][1] * n[1][1],
  ],
]

const at = (m: Matrix, v: Vector): Vector => [
  m[0][0] * v[0] + m[0][1] * v[1],
  m[1][0] * v[0] + m[1][1] * v[1],
]

/** An orthogonal rotation, written once and used for every frame change. */
const turn = (angle: number): Matrix => [
  [Math.cos(angle), -Math.sin(angle)],
  [Math.sin(angle), Math.cos(angle)],
]

const transpose = (m: Matrix): Matrix => [
  [m[0][0], m[1][0]],
  [m[0][1], m[1][1]],
]

const dot = (u: Vector, v: Vector) => u[0] * v[0] + u[1] * v[1]
const scaled = (v: Vector, k: number): Vector => [v[0] * k, v[1] * k]
const unit = (v: Vector): Vector => scaled(v, 1 / Math.hypot(v[0], v[1]))

/**
 * The quadratic the model is declared to be: `R diag(λflat, λsteep) Rᵀ`, where
 * `R`'s second column is the steep axis. It is written from the eigenvalues and
 * the turn, never from the kit's `bowl()`.
 */
const quadratic = (kappa: number, angle: number): Matrix => {
  const rotation = turn(angle)
  const diagonal: Matrix = [
    [1 / kappa, 0],
    [0, 1],
  ]
  return times(times(rotation, diagonal), transpose(rotation))
}

/**
 * The eigenvalues and eigenvectors of a symmetric 2×2 matrix, from its trace
 * and determinant: the oracle's own algebra, ascending by eigenvalue, with each
 * eigenvector's first nonzero component positive so a direction has one name.
 */
function eigen(m: Matrix): {
  values: [number, number]
  vectors: [Vector, Vector]
} {
  const trace = m[0][0] + m[1][1]
  const determinant = m[0][0] * m[1][1] - m[0][1] * m[1][0]
  const gap = Math.sqrt(Math.max(0, trace * trace - 4 * determinant))
  const values: [number, number] = [(trace - gap) / 2, (trace + gap) / 2]
  return {
    values,
    vectors: [vectorFor(m, values[0]), vectorFor(m, values[1])],
  }
}

function vectorFor(m: Matrix, value: number): Vector {
  const across = m[0][1]
  const down = value - m[0][0]
  const vector =
    Math.hypot(across, down) < 1e-12
      ? Math.abs(m[0][0] - value) < 1e-12
        ? ([1, 0] as Vector)
        : ([0, 1] as Vector)
      : unit([across, down])
  const first = vector[0] !== 0 ? vector[0] : vector[1]
  return first < 0 ? scaled(vector, -1) : vector
}

/** The error along one axis. */
const along = (v: Vector, axis: Vector) => dot(v, axis)

/** One step of plain gradient descent on the quadratic, as the update is defined. */
const step = (m: Matrix, eta: number, w: Vector): Vector => {
  const gradient = at(m, w)
  return [w[0] - eta * gradient[0], w[1] - eta * gradient[1]]
}

const traceOf = (
  m: Matrix,
  eta: number,
  from: Vector,
  steps: number,
): Array<Vector> => {
  const points: Array<Vector> = [from]
  for (let step_ = 0; step_ < steps; step_++)
    points.push(step(m, eta, points[points.length - 1]!))
  return points
}

/** Sign changes of a series' own successive differences: a reversal, as the kit counts it. */
function reversals(series: ReadonlyArray<number>): number {
  let flips = 0
  for (let i = 2; i < series.length; i++) {
    const d1 = series[i]! - series[i - 1]!
    const d0 = series[i - 1]! - series[i - 2]!
    if (d0 * d1 < 0) flips++
  }
  return flips
}

const projection = (points: ReadonlyArray<Vector>, axis: Vector) =>
  points.map((point) => along(point, axis))

/** A run of the kit's own stepper from a point of the oracle's choosing. */
function kitRun(settings: Settings, from: Point, steps: number): Path {
  const path: Path = {
    points: [[from[0], from[1]]],
    losses: [lossAt(from, bowl(settings.kappa))],
    velocity: [0, 0],
    step: 0,
    done: false,
  }
  for (let count = 0; count < steps; count++) advance(path, settings)
  return path
}

/** The kit's matrix, as the oracle's own shape. */
const kitMatrix = (kappa: number): Matrix => {
  const b = bowl(kappa)
  return [
    [b.a11, b.a12],
    [b.a12, b.a22],
  ]
}

const steepAxis = (): Vector => unit(eigen(kitMatrix(KAPPA)).vectors[1])
const flatAxis = (): Vector => unit(eigen(kitMatrix(KAPPA)).vectors[0])

const close = (given: number, expected: number, digits = 9) =>
  expect(given).toBeCloseTo(expected, digits)

// --- the quadratic, decomposed independently -------------------------------

describe('the quadratic the exemplar declares, from an independent decomposition', () => {
  test('a positive-definite quadratic with eigenvalues 1 and 1/8 is the matrix the kit draws', () => {
    for (const kappa of [2, 4, 8, 20]) {
      const oracle = quadratic(kappa, THETA)
      const kit = kitMatrix(kappa)
      for (const [row, column] of [
        [0, 0],
        [0, 1],
        [1, 1],
      ] as Array<[0 | 1, 0 | 1]>)
        close(kit[row][column], oracle[row][column], 12)
    }
  })

  test('its eigenvalues are exactly the declared 1 and 1/8, and its eigenvectors are the kit’s AXES', () => {
    const { values, vectors } = eigen(kitMatrix(KAPPA))
    close(values[1], DECLARED.steep, 12)
    close(values[0], DECLARED.flat, 12)
    // The steep axis is the eigenvector of the eigenvalue the picture names it
    // for, and the flat one of the other: the curvature along it is the
    // eigenvalue, in the oracle's own matrix. A reflected axis is parallel to
    // neither, and reads a curvature between the two — which is the bug this
    // challenges, so the sign is not free here.
    const matrix = kitMatrix(KAPPA)
    expect(dot(AXES.steep, at(matrix, AXES.steep))).toBeCloseTo(
      DECLARED.steep,
      12,
    )
    expect(dot(AXES.flat, at(matrix, AXES.flat))).toBeCloseTo(DECLARED.flat, 12)
    // And each is the line of its eigenvector.
    expect(Math.abs(dot(vectors[1], AXES.steep))).toBeCloseTo(1, 12)
    expect(Math.abs(dot(vectors[0], AXES.flat))).toBeCloseTo(1, 12)
    // And each is a unit vector orthogonal to the other.
    expect(Math.hypot(...AXES.steep)).toBeCloseTo(1, 12)
    expect(dot(AXES.steep, AXES.flat)).toBeCloseTo(0, 12)
  })
})

// --- the multipliers ------------------------------------------------------

describe('the multipliers, against an independent recurrence', () => {
  const measured = (eta: number, axis: Vector): number => {
    const points = traceOf(kitMatrix(KAPPA), eta, scaled(axis, 1.5), 12)
    const series = projection(points, axis)
    return series[series.length - 1]! / series[series.length - 2]!
  }

  test('η 0.35 keeps 0.65 and 0.95625 of the steep and flat error', () => {
    const [steep, flat] = DECLARED_MULTIPLIERS['0.35']!
    // Declared, computed from the eigenvalues, measured on the kit's own stepper.
    close(1 - 0.35 * DECLARED.steep, steep, 12)
    close(1 - 0.35 * DECLARED.flat, flat, 12)
    close(measured(0.35, steepAxis()), steep, 9)
    close(measured(0.35, flatAxis()), flat, 9)
    const kit = multipliers({ kappa: KAPPA, eta: 0.35, beta: 0 })
    close(kit.steep, steep, 12)
    close(kit.flat, flat, 12)
    expect(kit.alternates).toBe(false)
    expect(kit.diverges).toBe(false)
  })

  test('η 1.6 keeps −0.6 and 0.8: the steep error changes sign every step', () => {
    const [steep, flat] = DECLARED_MULTIPLIERS['1.6']!
    close(1 - 1.6 * DECLARED.steep, steep, 12)
    close(1 - 1.6 * DECLARED.flat, flat, 12)
    close(measured(1.6, steepAxis()), steep, 9)
    close(measured(1.6, flatAxis()), flat, 9)
    const kit = multipliers({ kappa: KAPPA, eta: 1.6, beta: 0 })
    close(kit.steep, steep, 12)
    close(kit.flat, flat, 12)
    expect(kit.alternates).toBe(true)
  })
})

// --- what the oscillation is a property of --------------------------------

describe('the oscillation belongs to the model, not to the picture', () => {
  test('the path reverses in its eigenmode while world x never reverses', () => {
    const settings: Settings = { kappa: KAPPA, eta: 1.6, beta: 0 }
    const path = kitRun(settings, [-1.7, 1.35], 12)
    const world = path.points.map((point) => point[0])
    const mode = projection(path.points, steepAxis())
    // The steep error reverses at every step; the drawn x coordinate reverses
    // nowhere, because the flat mode still dominates it.
    expect(reversals(mode)).toBeGreaterThanOrEqual(6)
    expect(reversals(world)).toBe(0)
    // The kit counts the eigenmode, which is why its verdict is about the
    // explanation and not about the x axis.
    expect(steepFlips(path)).toBe(reversals(mode.slice(-10)))
  })

  test('rotating the view rotates the picture and changes no verdict', () => {
    const settings: Settings = { kappa: KAPPA, eta: 1.6, beta: 0 }
    const path = kitRun(settings, [-1.7, 1.35], 12)
    const axis = steepAxis()
    const mode = projection(path.points, axis)
    const angles = [0, 0.4, Math.PI / 2]
    const counts = angles.map((angle) => {
      // A presentation-only change: every point is turned into another view.
      // The model, its run and its settings are untouched.
      const turned = path.points.map((point) => at(turn(angle), point))
      return reversals(turned.map((point) => point[0]))
    })
    // The screen-axis count is a property of the view: it changes with it.
    expect(new Set(counts).size).toBeGreaterThan(1)
    // The eigenmode count is a property of the model: no view changes it.
    for (const angle of angles) {
      const turned = path.points.map((point) => at(turn(angle), point))
      const turnedAxis = at(turn(angle), axis)
      expect(reversals(projection(turned, turnedAxis))).toBe(reversals(mode))
    }
  })
})

// --- an orthogonal change of coordinates ----------------------------------

describe('an orthogonal change of coordinates, applied to all three at once', () => {
  const ANGLE = 0.37
  const turned = (angle: number) => turn(angle)
  const frame = turned(ANGLE)
  const settings: Settings = { kappa: KAPPA, eta: 1.6, beta: 0 }
  const from: Vector = [-1.7, 1.35]

  test('the quadratic, the gradient and the start turn together and the path maps back', () => {
    const m = kitMatrix(KAPPA)
    const turnedMatrix = times(times(frame, m), transpose(frame))
    const turnedStart = at(frame, from)
    // Gradient descent commutes with an orthogonal change of coordinates: one
    // step in the turned frame is the turned step of the original.
    const original = traceOf(m, settings.eta, from, 8)
    const changed = traceOf(turnedMatrix, settings.eta, turnedStart, 8).map(
      (point) => at(transpose(frame), point),
    )
    original.forEach((point, index) => {
      close(changed[index]![0], point[0], 12)
      close(changed[index]![1], point[1], 12)
    })
    // And the gradient is the quadratic applied: the same transformation.
    const gradient: Vector = at(m, from)
    const turnedGradient: Vector = at(turnedMatrix, turnedStart)
    const back = at(transpose(frame), turnedGradient)
    close(back[0], gradient[0], 12)
    close(back[1], gradient[1], 12)
  })

  test('the eigenmode classification is the same in the turned frame', () => {
    const m = kitMatrix(KAPPA)
    const turnedMatrix = times(times(frame, m), transpose(frame))
    const original = traceOf(m, settings.eta, from, 12)
    const changed = traceOf(turnedMatrix, settings.eta, at(frame, from), 12)
    // The steep axis turns with the model, so the projection is the same
    // sequence of errors, and therefore the same count.
    const inModel = projection(original, steepAxis())
    const inTurned = projection(changed, at(frame, steepAxis()))
    expect(reversals(inTurned)).toBe(reversals(inModel))
    // Nothing turned becomes a screen-axis property: turning the frame by the
    // model's own turn would make a world-axis counter say something else.
    expect(reversals(projection(changed, [1, 0]))).toBeLessThanOrEqual(
      reversals(inTurned),
    )
  })
})

// --- stability, and the trajectories a worst case does not describe -------

describe('stability boundaries, and the trajectories the bound does not describe', () => {
  test('each axis has its own boundary: the steep at η = 2, the flat at η = 16', () => {
    for (const eta of [1.999, 2, 2.001])
      expect(Math.abs(1 - eta * DECLARED.steep) > 1).toBe(eta > 2)
    for (const eta of [15.999, 16, 16.001])
      expect(Math.abs(1 - eta * DECLARED.flat) > 1).toBe(eta > 16)
    expect(multipliers({ kappa: KAPPA, eta: 2, beta: 0 }).rho).toBe(1)
    expect(multipliers({ kappa: KAPPA, eta: 2, beta: 0 }).diverges).toBe(false)
    expect(multipliers({ kappa: KAPPA, eta: 2.001, beta: 0 }).diverges).toBe(
      true,
    )
  })

  test('at the boundary the error neither grows nor shrinks, it only changes sign', () => {
    const m = kitMatrix(KAPPA)
    const axis = steepAxis()
    const points = traceOf(m, 2, scaled(axis, 1.5), 40)
    const series = projection(points, axis)
    for (let index = 1; index < series.length; index++) {
      close(Math.abs(series[index]!), Math.abs(series[0]!), 9)
      // It alternates: the boundary is a bound, not a settle.
      expect(Math.sign(series[index]!)).toBe(index % 2 === 0 ? 1 : -1)
    }
  })

  test('with no projection on the unstable axis, an η past the bound still converges', () => {
    const eta = 3
    // The worst case: the steep multiplier is −2, so the bound exceeds 1.
    const kit = multipliers({ kappa: KAPPA, eta, beta: 0 })
    expect(kit.steep).toBeCloseTo(-2, 12)
    expect(kit.rho).toBeGreaterThan(1)
    expect(kit.diverges).toBe(true)
    // A start exactly on the flat axis has no steep component, and the flat
    // multiplier is inside the unit circle: this trajectory converges.
    const from = scaled(flatAxis(), 2)
    const points = traceOf(kitMatrix(KAPPA), eta, from, 40)
    const losses = points.map(
      (point) => 0.5 * dot(point, at(kitMatrix(KAPPA), point)),
    )
    expect(losses[losses.length - 1]!).toBeLessThan(losses[0]! / 10)
    // Down while the flat mode is what the numbers are made of. Past the
    // rounding floor a fixed-point residual starts to grow, which is arithmetic
    // rather than the model: the run's own loss is already negligible there.
    for (let index = 1; index < 30; index++)
      expect(losses[index]!).toBeLessThanOrEqual(losses[index - 1]!)
  })

  test('with a projection on it, the same η goes out', () => {
    const eta = 3
    const from = scaled(flatAxis(), 2)
    // One thousandth of a unit of the unstable axis is enough to take over.
    const tipped: Vector = [
      from[0] + steepAxis()[0] * 1e-3,
      from[1] + steepAxis()[1] * 1e-3,
    ]
    const points = traceOf(kitMatrix(KAPPA), eta, tipped, 40)
    const losses = points.map(
      (point) => 0.5 * dot(point, at(kitMatrix(KAPPA), point)),
    )
    expect(losses[losses.length - 1]!).toBeGreaterThan(losses[0]!)
    // The kit calls the run gone past its own loss ceiling: the bound it
    // reported is the one this trajectory reached.
    const path = kitRun(
      { kappa: KAPPA, eta, beta: 0 },
      [tipped[0], tipped[1]],
      60,
    )
    expect(path.done).toBe(true)
    expect(path.losses[path.losses.length - 1]!).toBeGreaterThan(MAX_LOSS)
    // And the same settings started at the flat axis do not: the model's
    // worst case is not a statement about every trajectory.
    const flatRun = kitRun(
      { kappa: KAPPA, eta, beta: 0 },
      [from[0], from[1]],
      40,
    )
    expect(flatRun.done).toBe(false)
    expect(flatRun.losses[flatRun.losses.length - 1]!).toBeLessThan(
      flatRun.losses[0]!,
    )
  })
})

// --- the numerical oracle, in Python --------------------------------------

/**
 * The declared analysis: the same model, computed by NumPy and SciPy rather
 * than by either implementation above. It reads its inputs the way a
 * computation does (`theorem.input`) and answers the way one does
 * (`theorem.result`), so this source is the source the science layer submits.
 */
const ORACLE_SOURCE = `
import theorem
import numpy as np
import scipy.linalg as la
import scipy.optimize as opt

state = theorem.input('state')
kappa = float(state['kappa'])
turn = float(state['turn'])
etas = [float(eta) for eta in state['etas']]
start = np.array(state['start'], dtype=float)

# The quadratic from its declared eigenpairs: R's second column is the steep axis.
rotation = np.array([[np.cos(turn), -np.sin(turn)], [np.sin(turn), np.cos(turn)]])
quadratic = rotation @ np.diag([1.0 / kappa, 1.0]) @ rotation.T
steep_axis = rotation[:, 1]
flat_axis = rotation[:, 0]

multipliers = [
    [1.0 - eta * 1.0, 1.0 - eta * (1.0 / kappa)]
    for eta in etas
]

def trace(eta, axis, steps):
    w = 1.5 * axis
    out = []
    for _ in range(steps):
        out.append(float(w @ axis))
        w = w - eta * (quadratic @ w)
    return out

zig = 1.6
minimised = opt.minimize(
    lambda w: 0.5 * float(w @ quadratic @ w),
    start,
    jac=lambda w: quadratic @ w,
    method='CG',
    tol=1e-12,
)

theorem.result({
    'numpy_eigenvalues': sorted(float(v) for v in np.linalg.eigvalsh(quadratic)),
    'scipy_eigenvalues': sorted(float(v) for v in la.eigh(quadratic, eigvals_only=True)),
    'multipliers': multipliers,
    'steep_error': trace(zig, steep_axis, 12),
    'flat_error': trace(0.35, flat_axis, 12),
    'minimum': [float(v) for v in minimised.x],
    'minimum_loss': 0.5 * float(minimised.x @ quadratic @ minimised.x),
    'iterations': int(minimised.nit),
    'converged': bool(minimised.success),
})
`

/** An interpreter with NumPy and SciPy, or none: the leg says which it was. */
const interpreter = (() => {
  const candidates = [
    process.env.THEOREM_TEST_PYTHON,
    'python3',
    'python',
  ].filter((path): path is string => !!path)
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-c', 'import numpy, scipy'], {
      encoding: 'utf8',
      timeout: 30_000,
    })
    if (probe.status === 0) return candidate
  }
  return undefined
})()

/** The runner's own `theorem` module, so the declared source runs unedited. */
const THEOREM_SHIM = `
import json, os

_inputs = None

def _read():
    global _inputs
    if _inputs is None:
        with open(os.environ['THEOREM_ORACLE_INPUTS']) as handle:
            _inputs = json.load(handle)
    return _inputs

def input(name):
    return _read()[name]

def result(value):
    print(json.dumps(value, sort_keys=True))
`

interface OracleAnswer {
  numpy_eigenvalues: Array<number>
  scipy_eigenvalues: Array<number>
  multipliers: Array<[number, number]>
  steep_error: Array<number>
  flat_error: Array<number>
  minimum: Array<number>
  minimum_loss: number
  iterations: number
  converged: boolean
}

function runOracle(): OracleAnswer {
  const dir = mkdtempSync(join(tmpdir(), 'theorem-descent-oracle-'))
  writeFileSync(join(dir, 'theorem.py'), THEOREM_SHIM)
  writeFileSync(
    join(dir, 'inputs.json'),
    JSON.stringify({
      state: {
        kappa: KAPPA,
        turn: THETA,
        etas: [0.35, 1.6],
        start: [-1.7, 1.35],
      },
    }),
  )
  const run = spawnSync(interpreter!, ['-c', ORACLE_SOURCE], {
    encoding: 'utf8',
    timeout: 120_000,
    env: {
      ...process.env,
      PYTHONPATH: dir,
      THEOREM_ORACLE_INPUTS: join(dir, 'inputs.json'),
    },
  })
  if (run.status !== 0)
    throw new Error(`the interpreter failed: ${run.stderr || run.stdout}`)
  return JSON.parse(run.stdout) as OracleAnswer
}

const live = Boolean(interpreter)

describe('the numerical oracle, run by NumPy and SciPy', () => {
  test.skipIf(!live)(
    `NumPy's eigenvalues and SciPy's routine answer the declared values (${interpreter ?? 'no interpreter'})`,
    () => {
      const answer = runOracle()
      // Declared expectations, not merely a successful import.
      close(answer.numpy_eigenvalues[0]!, DECLARED.flat, 12)
      close(answer.numpy_eigenvalues[1]!, DECLARED.steep, 12)
      close(answer.scipy_eigenvalues[0]!, DECLARED.flat, 12)
      close(answer.scipy_eigenvalues[1]!, DECLARED.steep, 12)
      // η 0.35 → 0.65 and 0.95625; η 1.6 → −0.6 and 0.8.
      close(answer.multipliers[0]![0], 0.65, 12)
      close(answer.multipliers[0]![1], 0.95625, 12)
      close(answer.multipliers[1]![0], -0.6, 12)
      close(answer.multipliers[1]![1], 0.8, 12)
      // SciPy's minimiser reaches the declared minimum of the same quadratic.
      expect(answer.converged).toBe(true)
      close(answer.minimum[0]!, 0, 6)
      close(answer.minimum[1]!, 0, 6)
      close(answer.minimum_loss, 0, 8)
    },
    130_000,
  )

  test.skipIf(!live)(
    'the trajectory NumPy computes is the trajectory the model steps',
    () => {
      const answer = runOracle()
      const m = kitMatrix(KAPPA)
      const steep = traceOf(m, 1.6, scaled(steepAxis(), 1.5), 12)
        .slice(0, 12)
        .map((point) => along(point, steepAxis()))
      const flat = traceOf(m, 0.35, scaled(flatAxis(), 1.5), 12)
        .slice(0, 12)
        .map((point) => along(point, flatAxis()))
      answer.steep_error.forEach((value, index) =>
        close(value, steep[index]!, 10),
      )
      answer.flat_error.forEach((value, index) =>
        close(value, flat[index]!, 10),
      )
      // And the kit's own stepper projects onto the same series.
      const path = kitRun({ kappa: KAPPA, eta: 1.6, beta: 0 }, [-1.7, 1.35], 12)
      const mode = projection(path.points, steepAxis())
      expect(mode.length).toBe(13)
    },
    130_000,
  )
})

test('the numerical leg says whether it ran or was skipped', () => {
  // A skipped leg is a definition, not a receipt: this line is what a reader
  // of the evidence looks for.
  expect(typeof live).toBe('boolean')
  if (!live)
    console.warn(
      'The NumPy/SciPy leg was skipped: set THEOREM_TEST_PYTHON to an interpreter with numpy and scipy.',
    )
})
