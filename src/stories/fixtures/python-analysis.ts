// SOURCING: the numerical model of the gradient-descent exemplar, challenged by
// NumPy's and SciPy's own routines (`numpy.linalg.eigvalsh`,
// `scipy.linalg.eigvalsh`, `scipy.optimize.minimize`) and drawn by Matplotlib,
// over the SDK's own binding (`sdk/science.ts`: an analysis is bound to one
// object, at its revision, under its run; `stillBinds` gates a late or cancelled
// result). What this file adds is the ARTIFACT around that: the source it runs,
// the settings it is asked about, the numbers it must answer, and the rule for
// what a stage may show — a settled result whose model has not moved on, with its
// numbers compared to the values declared for them and its figure held by
// reference.
//
// Nothing here schedules a computation: an analysis runs at a declared boundary
// (the person asks for one), never per frame, and it never writes the model.
import type { ObservationRef, RunRef } from '@theorem/runtime'
import type { AppCompute } from '@/lib/theorem/app-compute'
import type { ModelView } from '@/lib/blocks/sdk/adapters/contract'
import { refuse } from '@/lib/blocks/sdk/refusal'
import { bindingOf, reopenAnalysis, stillBinds } from '@/lib/blocks/sdk/science'
import type {
  AnalysisReceipt,
  AnalysisRequest,
  Science,
  ScienceBinding,
  ScienceState,
  Submission,
} from '@/lib/blocks/sdk/science'
import { MAX_STEPS, START, THETA } from './gradient-descent-kit/model'

/**
 * What the analysis is asked about: the exemplar's own experiment, as the kit
 * declares it. A figure is not evidence on its own — these are the numbers the
 * source has to produce.
 */
export interface AnalysisSettings {
  /** κ = λmax/λmin: how stretched the bowl is. */
  kappa: number
  /** How the bowl is turned, in radians. */
  turn: number
  /** The learning rates compared: one that settles, one that zig-zags. */
  etas: ReadonlyArray<number>
  /** Where the walk starts. */
  start: Readonly<[number, number]>
}

/** The exemplar's experiment: the settings the reference scene is declared with. */
export const ANALYSIS_SETTINGS: AnalysisSettings = {
  kappa: 8,
  turn: THETA,
  etas: [0.35, 1.6],
  start: [START[0], START[1]],
}

/** The environment the analysis is asked to run in; its receipt names the pin. */
export const ANALYSIS_ENVIRONMENT = { id: 'scientific' } as const

/** The output the analysis saves its figure as. */
export const ANALYSIS_OUTPUT = 'figure'

/**
 * The Python the analysis runs, exactly as the computation interface runs it:
 * `theorem.params` is the experiment, `theorem.input('state')` is where the bound
 * object stands, `theorem.save` keeps the figure by reference and
 * `theorem.result` answers the numbers.
 */
export const ANALYSIS_SOURCE = `
import theorem
import numpy as np
import scipy.linalg as la
import scipy.optimize as opt

settings = theorem.params
state = theorem.input('state')
kappa = float(settings['kappa'])
turn = float(settings['turn'])
etas = [float(eta) for eta in settings['etas']]
start = np.array(settings['start'], dtype=float)

# The quadratic from its declared eigenpairs: R's second column is the steep axis.
rotation = np.array([[np.cos(turn), -np.sin(turn)], [np.sin(turn), np.cos(turn)]])
quadratic = rotation @ np.diag([1.0 / kappa, 1.0]) @ rotation.T
steep = rotation[:, 1]
flat = rotation[:, 0]

# NumPy's and SciPy's own decompositions of the same matrix.
values = np.linalg.eigvalsh(quadratic)
scipy_values = la.eigvalsh(quadratic)
# What shrinks an error along each axis under plain gradient descent.
multipliers = [[1.0 - eta, 1.0 - eta / kappa] for eta in etas]

def trace(eta, steps=${MAX_STEPS}):
    """The error along the steep axis, step by step."""
    w = 1.5 * steep
    out = []
    for _ in range(steps):
        out.append(float(w @ steep))
        w = w - eta * (quadratic @ w)
    return out

# SciPy walks the same landscape from the declared start.
minimum = opt.minimize(
    lambda w: 0.5 * float(w @ quadratic @ w), start,
    jac=lambda w: quadratic @ w, method='CG', tol=1e-12,
)

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

figure, axes = plt.subplots(figsize=(12.0, 8.4), dpi=144)
# The picture is wide because the stage is: the bowl's own bounds, on axes that
# keep a circle a circle.
grid_x, grid_y = np.linspace(-3.6, 3.6, 360), np.linspace(-2.5, 2.5, 260)
X, Y = np.meshgrid(grid_x, grid_y)
Z = 0.5 * (quadratic[0, 0] * X * X + 2 * quadratic[0, 1] * X * Y + quadratic[1, 1] * Y * Y)
axes.contourf(X, Y, np.log1p(Z), levels=24, cmap='magma')
for eta, colour in zip(etas, ['#7fd4ff', '#ffd47f']):
    w = start.copy()
    path = []
    for _ in range(60):
        path.append(w.copy())
        w = w - eta * (quadratic @ w)
    path = np.array(path)
    axes.plot(path[:, 0], path[:, 1], color=colour, lw=1.6, label='eta=%g' % eta)
axes.plot(start[0], start[1], 'o', color='white', ms=6)
axes.plot(0.0, 0.0, 'x', color='white', ms=9)
axes.set_aspect('equal')
axes.set_xlim(-3.6, 3.6)
axes.set_ylim(-2.5, 2.5)
axes.legend(loc='upper right', fontsize=9)
axes.set_title('gradient descent on the declared bowl')
saved = theorem.save('${ANALYSIS_OUTPUT}', figure)

theorem.result({
    'numpy_eigenvalues': [float(value) for value in values],
    'scipy_eigenvalues': [float(value) for value in scipy_values],
    'multipliers': [[float(steep), float(flat)] for steep, flat in multipliers],
    'steep_error': trace(etas[0]),
    'minimum': [float(x) for x in minimum.x],
    'converged': bool(minimum.success),
    'iterate': [float(state['x']), float(state['y'])],
    'figure': saved,
})
`

/** The eigenvalues the bowl is declared with, ascending: 1/κ and 1. */
export const DECLARED_EIGENVALUES: Readonly<[number, number]> = [1 / 8, 1]

/** The learning rates the experiment compares. */
export type Rate = '0.35' | '1.6'

/** The multiplier each declared learning rate must answer for (steep, flat). */
export const DECLARED_MULTIPLIERS: Readonly<
  Record<Rate, Readonly<[number, number]>>
> = {
  '0.35': [0.65, 0.95625],
  '1.6': [-0.6, 0.8],
}

/**
 * The smallest |multiplier| the experiment has: what the error along the steep
 * axis keeps step after step, and the number a zig-zag is measured by.
 */
export const LOWEST_MULTIPLIERS = 0.65

/** What the analysis answered: every number a stage may show, checked as it is read. */
export interface AnalysisAnswer {
  numpy_eigenvalues: [number, number]
  scipy_eigenvalues: [number, number]
  multipliers: Array<[number, number]>
  /** The error along the steep axis at the first learning rate, step by step. */
  steep_error: Array<number>
  minimum: [number, number]
  converged: boolean
  /** Where the object the result is bound to stood when it was read. */
  iterate: [number, number]
}

/** One quantity, as the analysis computed it and as the experiment declares it. */
export interface ComparisonRow {
  quantity: string
  computed: ReadonlyArray<number>
  declared: ReadonlyArray<number>
  agrees: boolean
}

/** The figure a result holds by reference, as a stage asks for it again. */
export interface FigureRef {
  job: string
  output: string
  mediaType: string
  bytes?: number
  digest?: string
}

/** What a stage may show of one analysis, and why when it may show nothing. */
export interface AnalysisReading {
  state: ScienceState
  shown: boolean
  binding: ScienceBinding
  answer?: AnalysisAnswer
  figure?: FigureRef
  /** Every number against the value declared for it. */
  comparison?: ReadonlyArray<ComparisonRow>
  why?: string
}

/** One analysis, as the artifact asked for it: where it is, and what it was for. */
export interface AnalysisJob {
  submission: Submission
  request: AnalysisRequest
}

/**
 * The request the artifact submits: the iterate bound at the revision it is at
 * (one object, one run, its inputs by digest), the experiment's settings, the
 * environment to run in, and the figure it expects to save.
 */
export async function analysisRequestOf(
  view: ModelView,
  given: { object: string; run: RunRef; at?: ObservationRef },
): Promise<AnalysisRequest> {
  const binding = await bindingOf(view, given)
  return {
    binding,
    source: ANALYSIS_SOURCE,
    params: { ...ANALYSIS_SETTINGS },
    environment: { ...ANALYSIS_ENVIRONMENT },
    outputs: [ANALYSIS_OUTPUT],
    label: 'gradient descent, checked by NumPy and SciPy',
  }
}

/** A number the answer must carry, or the answer is not one this stage knows. */
const numbersOf = (
  value: unknown,
  name: string,
  length: number,
): Array<number> => {
  if (!Array.isArray(value) || value.length !== length)
    throw refuse(
      'answer-malformed',
      `The analysis did not answer ${name}, so there is nothing to compare.`,
      { name, value },
    )
  return value.map((each) => {
    const number = typeof each === 'number' ? each : Number.NaN
    if (!Number.isFinite(number))
      throw refuse(
        'answer-malformed',
        `The analysis answered ${name} as ${JSON.stringify(each)}, which is not a number.`,
        { name, value },
      )
    return number
  })
}

/** The analysis's value, read as the numbers it must be — never assumed. */
export function answerOf(value: unknown): AnalysisAnswer {
  const held = value as Record<string, unknown> | undefined
  if (!held || typeof held !== 'object')
    throw refuse('answer-malformed', 'The analysis answered no numbers.')
  const walk = held.steep_error
  if (!Array.isArray(walk) || walk.length < 2)
    throw refuse(
      'answer-malformed',
      'The analysis answered no walk along the steep axis, so the ratio it must keep cannot be checked.',
      { value: walk },
    )
  const pairs = Array.isArray(held.multipliers) ? held.multipliers : []
  if (pairs.length === 0)
    throw refuse(
      'answer-malformed',
      'The analysis answered no multipliers, so there is nothing to compare.',
    )
  return {
    numpy_eigenvalues: numbersOf(
      held.numpy_eigenvalues,
      'NumPy eigenvalues',
      2,
    ) as [number, number],
    scipy_eigenvalues: numbersOf(
      held.scipy_eigenvalues,
      'SciPy eigenvalues',
      2,
    ) as [number, number],
    multipliers: pairs.map(
      (each, index) =>
        numbersOf(each, `multipliers[${index}]`, 2) as [number, number],
    ),
    steep_error: numbersOf(walk, 'the steep-error walk', walk.length),
    minimum: numbersOf(held.minimum, 'the minimum', 2) as [number, number],
    converged: held.converged === true,
    iterate: numbersOf(held.iterate, 'the iterate', 2) as [number, number],
  }
}

/** How near a computed number has to be to the one declared for it. */
const TOLERANCE = 10 ** -9
/** The minimiser is found to the routine's tolerance, not to nine places. */
const MINIMUM_TOLERANCE = 10 ** -5

const agrees = (computed: number, declared: number, tolerance = TOLERANCE) =>
  Math.abs(computed - declared) <= tolerance * Math.max(1, Math.abs(declared))

const row = (
  quantity: string,
  computed: ReadonlyArray<number>,
  declared: ReadonlyArray<number>,
  tolerance = TOLERANCE,
): ComparisonRow => ({
  quantity,
  computed: [...computed],
  declared: [...declared],
  agrees:
    computed.length === declared.length &&
    computed.every((each, index) => agrees(each, declared[index]!, tolerance)),
})

/**
 * Every number the analysis answered, beside the value the experiment declares
 * for it. The ordering is the settings': one row per learning rate.
 */
export function comparisonOf(
  answer: AnalysisAnswer,
  settings: AnalysisSettings = ANALYSIS_SETTINGS,
): Array<ComparisonRow> {
  const rows: Array<ComparisonRow> = [
    row('numpy eigenvalues', answer.numpy_eigenvalues, DECLARED_EIGENVALUES),
    row('scipy eigenvalues', answer.scipy_eigenvalues, DECLARED_EIGENVALUES),
  ]
  for (const [index, eta] of settings.etas.entries()) {
    const declared = DECLARED_MULTIPLIERS[String(eta) as Rate]
    // A rate the analysis answered nothing for is a disagreement, not a crash.
    const computed = answer.multipliers[index] ?? [Number.NaN, Number.NaN]
    rows.push(row(`multipliers at η ${eta}`, computed, declared))
  }
  rows.push(row('minimum', answer.minimum, [0, 0], MINIMUM_TOLERANCE))
  // A zig-zag is a ratio of consecutive steep errors, not a sign in world x.
  const ratio = answer.steep_error[1]! / answer.steep_error[0]!
  rows.push(row('steep-error ratio', [ratio], [LOWEST_MULTIPLIERS], 10 ** -6))
  return rows
}

/** The figure a receipt holds, by reference: the one named output, or a PNG. */
export function figureOf(receipt: AnalysisReceipt): FigureRef | undefined {
  const named = receipt.outputs.find(
    (output) => output.output === ANALYSIS_OUTPUT,
  )
  const found =
    named ?? receipt.outputs.find((output) => output.mediaType === 'image/png')
  return found
    ? {
        job: found.job,
        output: found.output,
        mediaType: found.mediaType ?? 'image/png',
        ...(found.bytes !== undefined && { bytes: found.bytes }),
        ...(found.digest && { digest: found.digest }),
      }
    : undefined
}

/**
 * What a stage may show of a receipt. A result is shown only when it settled,
 * its binding still names what the model shows, and it answered numbers this
 * artifact knows; anything else keeps its record and says why it is not drawn.
 */
export function analysisOf(
  receipt: AnalysisReceipt,
  view: ModelView,
): AnalysisReading {
  const base: AnalysisReading = {
    state: receipt.state,
    shown: false,
    binding: receipt.binding,
  }
  if (receipt.state !== 'succeeded')
    return {
      ...base,
      why: receipt.error
        ? `${receipt.job} ${receipt.state}: ${receipt.error.message}`
        : `${receipt.job} is ${receipt.state}, so it produced no result.`,
    }
  if (!stillBinds(receipt.binding, view)) {
    const now = view.object(receipt.binding.object.id)
    return {
      ...base,
      why: `${receipt.job} was computed about ${receipt.binding.object.id} at revision ${receipt.binding.revision}; the model is at revision ${now?.revision ?? 'no object'} now, so its numbers are about what the model was.`,
    }
  }
  let answer: AnalysisAnswer
  try {
    answer = answerOf(receipt.result)
  } catch (error) {
    return {
      ...base,
      why: error instanceof Error ? error.message : String(error),
    }
  }
  const figure = figureOf(receipt)
  if (!figure)
    return {
      ...base,
      answer,
      why: `${receipt.job} saved no figure, so nothing is drawn: its numbers are below.`,
    }
  return {
    ...base,
    shown: true,
    answer,
    figure,
    comparison: comparisonOf(answer),
  }
}

/** What a target's states mean once they stop changing. */
const TERMINAL: ReadonlyArray<ScienceState> = [
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
]

/** The query parameter a reopened result travels in. */
export const RECEIPT_PARAM = 'receipt'

/**
 * A settled result as a link: the receipt, base64url, naming the job, what it was
 * computed about and the environment it ran in. A page that opens it reads the
 * job by id and its outputs by reference — nothing of the page that made it is
 * consulted, and nothing is recomputed.
 *
 * The source does not travel: what the job ran is the job's own record, and a
 * page that opens the link needs no copy of it to show what it answered.
 */
export function receiptLink(receipt: AnalysisReceipt): string {
  const carried: AnalysisReceipt = {
    ...receipt,
    recipe: { ...receipt.recipe, source: '' },
  }
  const bytes = new TextEncoder().encode(JSON.stringify(carried))
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * The receipt a page was opened with, when it was opened with one. Its source is
 * empty on purpose: the link carries references, not code.
 */
export function receiptOf(search: string): AnalysisReceipt | undefined {
  const encoded = new URLSearchParams(search).get(RECEIPT_PARAM)
  if (!encoded) return undefined
  try {
    const text = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))
    const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0))
    const receipt = JSON.parse(
      new TextDecoder().decode(bytes),
    ) as AnalysisReceipt
    return receipt.job ? receipt : undefined
  } catch {
    return undefined
  }
}

export interface PythonArtifactOptions {
  /** How often to ask a job where it is, in milliseconds. */
  intervalMs?: number
  /** How long a submission may take before it is refused as still running. */
  settleMs?: number
  /**
   * What happens between two looks at a job. A page needs nothing here; a test
   * settles its fake job between them, so the loop is exercised as it runs.
   */
  hold?: () => Promise<void>
  /**
   * Theorem's computations, for reopening a receipt this page did not make: the
   * SDK's own `reopenAnalysis` reads the job by id and its outputs by reference.
   */
  compute?: AppCompute
}

/**
 * The artifact's own handle on analyses: it submits them about the state it read,
 * waits for the target to settle, keeps every record it was given (a late or
 * cancelled one under its own run), and reads a figure back by reference. It
 * writes no model state: a caller applies a reading through
 * `Construction.dispatch`, guarded by the binding.
 */
export class PythonArtifact {
  private readonly science: Science
  private readonly intervalMs: number
  private readonly settleMs: number
  private readonly hold?: () => Promise<void>
  private readonly compute?: AppCompute
  private readonly kept = new Map<string, AnalysisReceipt>()

  constructor(science: Science, options: PythonArtifactOptions = {}) {
    this.science = science
    this.intervalMs = options.intervalMs ?? 400
    this.settleMs = options.settleMs ?? 120_000
    this.hold = options.hold
    this.compute = options.compute
  }

  /** Submits one analysis about the state as it is now, and answers its handle. */
  async submit(
    view: ModelView,
    given: { object: string; run: RunRef; at?: ObservationRef },
  ): Promise<AnalysisJob> {
    const request = await analysisRequestOf(view, given)
    const submission = await this.science.submit(request, 'compute')
    return { submission, request }
  }

  /**
   * Waits for a submission to settle, then reads it: the receipt is kept under
   * its own job whether or not the model still shows what it was computed about.
   */
  async settle(job: AnalysisJob, view: ModelView): Promise<AnalysisReading> {
    const deadline = Date.now() + this.settleMs
    for (;;) {
      const state = await this.science.state(job.submission)
      if (TERMINAL.includes(state)) break
      if (Date.now() >= deadline)
        throw refuse(
          'analysis-running',
          `${job.submission.job} is still running after ${this.settleMs} ms; it keeps running on its target and is read again by id.`,
          { job: job.submission.job, state },
        )
      if (this.hold) await this.hold()
      if (this.intervalMs > 0)
        await new Promise((settle) => setTimeout(settle, this.intervalMs))
    }
    const receipt = await this.science.receipt(job.submission)
    this.kept.set(receipt.job, receipt)
    return analysisOf(receipt, view)
  }

  /** Submits and settles in one act: what a boundary asks for. */
  async analyse(
    view: ModelView,
    given: { object: string; run: RunRef; at?: ObservationRef },
  ): Promise<AnalysisReading> {
    return this.settle(await this.submit(view, given), view)
  }

  /** The figure a reading holds, as its bytes: the job's own output, by name. */
  async picture(reading: AnalysisReading): Promise<{
    bytes: Uint8Array
    mediaType: string
  }> {
    if (!reading.figure)
      throw refuse(
        'output-unknown',
        'This reading holds no figure, so there is none to read back.',
      )
    return this.science.output(
      {
        target: 'compute',
        job: reading.figure.job,
        binding: reading.binding,
      },
      reading.figure.output,
    )
  }

  /**
   * Opens a receipt this page did not make — the one a link carries. The job is
   * read by id, its outputs by reference, and the environment it names must be
   * the lock the numbers came from; nothing is re-run, and nothing of the page
   * that made it is consulted.
   */
  async reopen(
    receipt: AnalysisReceipt,
    view: ModelView,
  ): Promise<{
    reading: AnalysisReading
    figure?: { bytes: Uint8Array; mediaType: string }
  }> {
    const compute = this.compute
    if (!compute)
      throw refuse(
        'reopen-unavailable',
        'This page reaches no computation interface, so a result kept there cannot be opened.',
        { job: receipt.job },
      )
    const reopened = await reopenAnalysis(receipt, compute)
    const live: AnalysisReceipt = {
      ...receipt,
      state: 'succeeded',
      ...(reopened.result !== undefined && { result: reopened.result }),
    }
    const reading = analysisOf(live, view)
    const named = reading.figure?.output
    const found = reopened.outputs.find((output) => output.name === named)
    this.kept.set(live.job, live)
    return {
      reading,
      ...(found && {
        figure: { bytes: found.bytes, mediaType: found.mediaType },
      }),
    }
  }

  /** Stops the analysis in flight, and answers what it left. */
  async cancel(job: AnalysisJob): Promise<AnalysisReceipt> {
    const receipt = await this.science.cancel(job.submission)
    this.kept.set(receipt.job, receipt)
    return receipt
  }

  /** Every receipt this artifact was given, latest last. */
  retained(): ReadonlyArray<AnalysisReceipt> {
    return [...this.kept.values()]
  }
}

/**
 * The environment a result names, as the artifact prints it: the id the request
 * asked for, the interpreter, and the lock the receipt pinned.
 */
export const environmentLine = (receipt: AnalysisReceipt): string =>
  [
    receipt.environment.id,
    receipt.environment.python,
    receipt.environment.lock
      ? `lock ${receipt.environment.lock.replace('sha256:', '').slice(0, 12)}`
      : 'no lock pinned',
  ]
    .filter(Boolean)
    .join(' · ')

/** What a result was computed about, as a stage names it. */
export const bindingLine = (binding: ScienceBinding): string =>
  `${binding.object.id} @ revision ${binding.revision} · ${binding.run.id} · inputs ${binding.digest.replace('sha256:', '').slice(0, 12)}`
