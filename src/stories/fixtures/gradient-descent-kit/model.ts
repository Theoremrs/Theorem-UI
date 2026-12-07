// SOURCING: the loss model, the start point and the world/screen mapping of
// the supplied `why-gradient-descent-zig-zags.html` (the App the 2026-11-30
// contract's §10 asks be re-presented), kept as it was: a quadratic bowl with
// eigenvalues 1 and 1/κ on axes turned by THETA, the same start, the same step.
//
// Two things the article got wrong are corrected here, because what the opening
// shows depends on them:
//
// - The contraction factor it printed is plain gradient descent's, for zero
//   momentum only. With momentum the recurrence along one eigen-axis is
//   e(t+1) = (1 - ηλ + β)e(t) - βe(t-1), so what shrinks the error is the
//   update matrix's own eigenvalues, which `multipliers` returns instead.
// - Whether the path alternates is not a sign change in world x. It is a sign
//   change in the *errors along an eigenvector*: `steepFlips` projects the path
//   onto the steep axis and counts flips there.

/** A point in the bowl's own coordinates. */
export type Point = [number, number]

/** What a person sets. */
export interface Settings {
  /** κ = λmax/λmin: how stretched the bowl is. */
  kappa: number
  /** η, the learning rate. */
  eta: number
  /** β, momentum. */
  beta: number
}

/** One run's path, losses and where it has reached. */
export interface Path {
  points: Array<Point>
  losses: Array<number>
  /** The momentum buffer, as the run has it now. */
  velocity: Point
  step: number
  done: boolean
}

/** How the bowl is turned. */
export const THETA = -0.5
/** Where the run starts, as the supplied App had it. */
export const START: Point = [-1.7, 1.35]
/** A step count past which a run is only wasting frames. */
export const MAX_STEPS = 600
/** A loss past which the run is gone, not merely wrong. */
export const MAX_LOSS = 1e7
/**
 * World units the picture keeps across its shorter side. A stage may be wider
 * or taller than square; the scale stays one number for both axes, so a circle
 * of the bowl is a circle on any stage (AP-06), and a wider stage shows more of
 * the bowl rather than a stretched one.
 */
export const VIEW = 2.15

/** The bowl: eigenvalues and the matrix that has them, on axes turned by THETA. */
export interface Bowl {
  lSteep: number
  lFlat: number
  a11: number
  a12: number
  a22: number
}

export function bowl(kappa: number): Bowl {
  const lFlat = 1 / Math.max(1e-6, kappa)
  const lSteep = 1
  const c = Math.cos(THETA)
  const s = Math.sin(THETA)
  return {
    lSteep,
    lFlat,
    a11: lFlat * c * c + lSteep * s * s,
    a22: lFlat * s * s + lSteep * c * c,
    a12: (lFlat - lSteep) * s * c,
  }
}

export const lossAt = ([x, y]: Point, b: Bowl): number =>
  0.5 * (b.a11 * x * x + 2 * b.a12 * x * y + b.a22 * y * y)

export const gradAt = ([x, y]: Point, b: Bowl): Point => [
  b.a11 * x + b.a12 * y,
  b.a12 * x + b.a22 * y,
]

/**
 * The bowl's own axes, as unit vectors: the steep one first, as the matrix has
 * them. These are the matrix's eigenvectors, not a rotation of the frame: with
 * `a11 = lFlat c\u00b2 + lSteep s\u00b2`, the steep eigenvector is `(-sin \u03b8,
 * cos \u03b8)` and the flat one `(cos \u03b8, sin \u03b8)`. The reflections of
 * these across the x axis are what an earlier version carried, which put the
 * labels on each other's axes and made `steepFlips` count the flat axis'
 * alternation; `gradient-descent-kit.test.ts` holds the rule.
 */
export const AXES: { steep: Point; flat: Point } = {
  steep: [-Math.sin(THETA), Math.cos(THETA)],
  flat: [Math.cos(THETA), Math.sin(THETA)],
}

/** The error along one eigen-axis. */
export const along = (p: Point, axis: Point) => p[0] * axis[0] + p[1] * axis[1]

/** The picture's one scale, and the way between world units and CSS pixels. */
export interface Mapper {
  /** CSS pixels per world unit: the same on both axes. */
  scale: number
  /** The minimum's place on the stage. */
  centre: Point
  toScreen: (p: Point) => Point
  toWorld: (p: Point) => Point
}

/** The uniform world-to-screen mapping, both ways, for a stage of any shape. */
export function mapper(width: number, height: number): Mapper {
  const room = Math.min(width, height)
  const scale = Math.max(1, (room - 24) / (2 * VIEW))
  const centre: Point = [width / 2, height / 2]
  return {
    scale,
    centre,
    toScreen: ([x, y]) => [centre[0] + x * scale, centre[1] - y * scale],
    toWorld: ([px, py]) => [(px - centre[0]) / scale, (centre[1] - py) / scale],
  }
}

/** What one update does to the error along each axis. */
export interface Multipliers {
  /**
   * The factor each axis' error keeps per step: 1 - ηλ, signed, without
   * momentum; the update matrix's dominant root (a magnitude) with it.
   */
  steep: number
  flat: number
  /** The worse of the two: how much of the error survives a step. */
  rho: number
  /** Whether the steep axis' error changes sign as it shrinks. */
  alternates: boolean
  /** Whether a step grows the error: the run is going out. */
  diverges: boolean
  /** Whether these are plain gradient descent's multipliers or the matrix's. */
  momentum: boolean
}

/** The dominant root of r² - b·r + c, and whether the roots are a turn. */
function roots(
  b: number,
  c: number,
): { dominant: number; oscillates: boolean } {
  const disc = b * b - 4 * c
  if (disc >= 0) {
    const r1 = (b + Math.sqrt(disc)) / 2
    const r2 = (b - Math.sqrt(disc)) / 2
    return {
      dominant: Math.max(Math.abs(r1), Math.abs(r2)),
      oscillates: r1 < 0 || r2 < 0,
    }
  }
  return { dominant: Math.sqrt(Math.abs(c)), oscillates: true }
}

export function multipliers({ kappa, eta, beta }: Settings): Multipliers {
  const b = bowl(kappa)
  if (beta <= 0) {
    const steep = 1 - eta * b.lSteep
    const flat = 1 - eta * b.lFlat
    const rho = Math.max(Math.abs(steep), Math.abs(flat))
    return {
      steep,
      flat,
      rho,
      alternates: steep < 0,
      diverges: rho > 1,
      momentum: false,
    }
  }
  // e(t+1) = (1 - ηλ + β)e(t) - βe(t-1): the matrix [[b, -β], [1, 0]].
  const steep = roots(1 - eta * b.lSteep + beta, beta)
  const flat = roots(1 - eta * b.lFlat + beta, beta)
  const rho = Math.max(steep.dominant, flat.dominant)
  return {
    steep: steep.dominant,
    flat: flat.dominant,
    rho,
    alternates: steep.oscillates,
    diverges: rho > 1,
    momentum: true,
  }
}

/** A run at its start. */
export function start(kappa: number): Path {
  return {
    points: [[...START] as Point],
    losses: [lossAt(START, bowl(kappa))],
    velocity: [0, 0],
    step: 0,
    done: false,
  }
}

/** The point a run has reached, and its loss. */
export const here = (path: Path): Point =>
  path.points[path.points.length - 1] ?? START

/**
 * One step, in place: the path keeps its identity across a parameter change so
 * an App repaints rather than restarts. Exhaustion or divergence ends the run.
 */
export function advance(path: Path, settings: Settings): void {
  if (path.done || path.step >= MAX_STEPS) {
    path.done = true
    return
  }
  const b = bowl(settings.kappa)
  const last = here(path)
  const g = gradAt(last, b)
  // v ← βv + ∇L; w ← w − ηv. Without momentum the buffer is the gradient.
  path.velocity =
    settings.beta > 0
      ? [
          settings.beta * path.velocity[0] + g[0],
          settings.beta * path.velocity[1] + g[1],
        ]
      : g
  const next: Point = [
    last[0] - settings.eta * path.velocity[0],
    last[1] - settings.eta * path.velocity[1],
  ]
  const loss = lossAt(next, b)
  path.points.push(next)
  path.losses.push(loss)
  path.step += 1
  if (!Number.isFinite(loss) || loss > MAX_LOSS) path.done = true
}

/** What the run is doing, said from its own eigen-coordinates. */
export interface Verdict {
  label: string
  tone: 'faint' | 'muted' | 'warning' | 'success' | 'error'
  /** Sign changes of the steep-axis error over the last steps. */
  flips: number
}

/**
 * Sign changes of the error along the steep axis over the last ten steps: the
 * alternation the title is about, measured where it happens rather than in
 * world x. A run that has just started has too few points to say.
 */
export function steepFlips(path: Path, recent = 10): number {
  const points = path.points.slice(-recent).map((p) => along(p, AXES.steep))
  let flips = 0
  for (let i = 2; i < points.length; i++) {
    const d1 = points[i]! - points[i - 1]!
    const d0 = points[i - 1]! - points[i - 2]!
    if (d0 * d1 < 0) flips++
  }
  return flips
}

export function classify(path: Path, settings: Settings): Verdict {
  const n = path.losses.length
  const last = path.losses[n - 1] ?? 0
  const flips = steepFlips(path)
  const from = Math.max(0, n - 8)
  const steps = Math.max(1, n - 1 - from)
  const perStep = Math.pow(
    last / Math.max(path.losses[from] ?? 1, 1e-18),
    1 / steps,
  )
  if (!Number.isFinite(last) || last > MAX_LOSS)
    return { label: 'diverged', tone: 'error', flips }
  if (n < 6) return { label: 'starting', tone: 'faint', flips }
  if (perStep > 1.001) return { label: 'diverging', tone: 'error', flips }
  if (flips >= 3 && multipliers(settings).alternates)
    return { label: 'zig-zagging across the valley', tone: 'warning', flips }
  if (perStep > 0.985)
    return { label: 'crawling along the valley', tone: 'warning', flips }
  if (perStep > 0.9) return { label: 'settling', tone: 'muted', flips }
  return { label: 'converging', tone: 'success', flips }
}

/** A run the dock offers as a button, and what it is for. */
export interface Preset {
  name: string
  label: string
  about: string
  settings: Settings
}

/**
 * The opening preset zig-zags by construction: with eigenvalues 1 and 1/8 and
 * η = 1.6 the steep error is multiplied by 1 - 1.6 = -0.6 each step (it changes
 * sign every step) while the flat one keeps 0.8. The supplied default, η = 0.35,
 * multiplies them by 0.65 and 0.956: both positive, so it never alternates, and
 * it is kept as the slower comparison.
 */
export const PRESETS: ReadonlyArray<Preset> = [
  {
    name: 'zigzag',
    label: 'Zig-zag',
    about:
      'η 1.6: the steep error flips sign every step (-0.6) while the flat one keeps 0.8.',
    settings: { kappa: 8, eta: 1.6, beta: 0 },
  },
  {
    name: 'slow',
    label: 'Slower',
    about:
      'η 0.35: multipliers 0.65 and 0.956, both positive — it creeps, it does not zig-zag.',
    settings: { kappa: 8, eta: 0.35, beta: 0 },
  },
  {
    name: 'momentum',
    label: 'Momentum',
    about:
      'β 0.6 at η 1.5: averaged steps damp the alternation, and the factor shown is the update matrix\u2019s own.',
    settings: { kappa: 8, eta: 1.5, beta: 0.6 },
  },
]

/** The preset a setting set is, if it is exactly one. */
export function presetOf(settings: Settings): Preset | undefined {
  return PRESETS.find(
    (preset) =>
      preset.settings.kappa === settings.kappa &&
      preset.settings.eta === settings.eta &&
      preset.settings.beta === settings.beta,
  )
}

/** A loss for a person to read. */
export function formatLoss(value: number): string {
  if (!Number.isFinite(value)) return '∞'
  if (value === 0) return '0'
  if (value < 1e-4) return value.toExponential(2)
  if (value < 1e3) return value.toPrecision(3)
  return value.toExponential(2)
}
