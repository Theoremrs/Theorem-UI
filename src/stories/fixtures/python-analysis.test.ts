// SOURCING: bun:test over the scientific-Python artifact's own fixture
// (`python-analysis.ts`) — the analysis it submits, what it is bound to, what it
// refuses to show, and the numbers it must answer. The backend is faked with its
// routes' rules (a job answers by id; `result` carries the value and the outputs
// by reference; `receipt` names the lock); the last suite runs the SAME source on
// a real NumPy/SciPy/Matplotlib interpreter when this machine has one.
//
// `THEOREM_TEST_PYTHON=<an interpreter with numpy, scipy and matplotlib>` runs
// the live leg; without it the pinned Theorem environment is tried, then
// `python3`/`python`.
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { digestOf } from '@theorem/runtime'
import type { RunRef } from '@theorem/runtime'
import type { ModelView } from '@/lib/blocks/sdk/adapters/contract'
import { Science } from '@/lib/blocks/sdk/science'
import type { AnalysisReceipt, JobView } from '@/lib/blocks/sdk/science'
import {
  ANALYSIS_ENVIRONMENT,
  ANALYSIS_OUTPUT,
  ANALYSIS_SETTINGS,
  ANALYSIS_SOURCE,
  DECLARED_EIGENVALUES,
  DECLARED_MULTIPLIERS,
  LOWEST_MULTIPLIERS,
  PythonArtifact,
  analysisOf,
  analysisRequestOf,
  receiptLink,
  receiptOf,
} from './python-analysis'

// --- the run, the object, and a view of the model --------------------------

const RUN: RunRef = {
  schema: 'theorem.artifact-runtime/1',
  id: 'run/gradient-descent',
  source: {
    kind: 'document',
    documentId: 'reference-gradient-descent',
    position: '1',
    contentDigest: 'sha256:reference-gradient-descent',
  },
  engine: {
    kind: 'theorem.example/descent',
    version: '1',
    adapter: { schema: 'theorem.adapters/1', version: '1' },
    observation: { schema: 'theorem.example/descent-state/1', version: '1' },
    capabilities: ['step', 'inspect'],
  },
  domains: ['event'],
  reproducibility: 'deterministic',
}

const OBJECT = 'descent/point'

/** The read side of the iterate, as the artifact sees it. */
function view(
  given: { revision?: string; at?: [number, number] } = {},
): ModelView {
  const revision = given.revision ?? '3'
  const [x, y] = given.at ?? [-1.7, 1.35]
  const instance = {
    schema: 'theorem.artifact-sdk/1' as const,
    id: OBJECT,
    definition: { id: 'theorem.example/descent-point', version: '1' },
    slot: `object/${OBJECT}`,
    revision,
    state: { x, y },
  }
  return {
    revision: '4',
    objects: () => [instance],
    object: (asked) => (asked === OBJECT ? instance : undefined),
    state: (asked) => (asked === OBJECT ? instance.state : undefined),
    definition: () => undefined,
    subscribe: () => () => {},
  }
}

/** The numbers the real source answers for the declared settings. */
const ANSWER = {
  numpy_eigenvalues: [DECLARED_EIGENVALUES[0], DECLARED_EIGENVALUES[1]],
  scipy_eigenvalues: [DECLARED_EIGENVALUES[0], DECLARED_EIGENVALUES[1]],
  multipliers: [
    [...DECLARED_MULTIPLIERS['0.35']],
    [...DECLARED_MULTIPLIERS['1.6']],
  ],
  steep_error: [0.75, 0.4875, 0.316875],
  minimum: [0, 0],
  converged: true,
  iterate: [-1.7, 1.35],
}

// --- the backend's compute routes, as this page reaches them ---------------

/**
 * A compute backend that keeps a job's own record: what was submitted, what it
 * produced, and the environment receipt that pins the packages. Every answer is
 * read from the job, never from what the client last saw.
 */
function backend(
  given: {
    lock?: string
    result?: unknown
    job?: (view: JobView) => JobView
  } = {},
) {
  const jobs = new Map<string, JobView>()
  const calls: Array<Record<string, unknown>> = []
  const lock =
    given.lock ??
    'sha256:1016677e06a19fec389b7bfc7d5d5a7f4fffb1354d484712ac77eb4e54ed3730'
  let started = 0

  const finish = (id: string, state = 'succeeded') => {
    const held = jobs.get(id)
    if (!held) return
    jobs.set(id, {
      ...held,
      state,
      ...(state === 'succeeded' && {
        result: given.result ?? ANSWER,
        outputs: [
          {
            name: ANALYSIS_OUTPUT,
            bytes: 4,
            media_type: 'image/png',
            digest: 'sha256:figure',
            url: `/api/compute/v1/jobs/${id}/outputs/${ANALYSIS_OUTPUT}`,
            ref: { job: id, output: ANALYSIS_OUTPUT },
          },
        ],
      }),
    })
  }

  const call = async (body: Record<string, unknown>) => {
    calls.push(body)
    const action = String(body.action)
    if (action === 'submit') {
      const id = `cj_${++started}`
      jobs.set(id, { id, state: 'running' })
      return { id, state: 'running' }
    }
    const id = String(body.job)
    const held = jobs.get(id)
    if (!held) throw new Error(`no job ${id}`)
    if (action === 'status' || action === 'result')
      return given.job ? given.job(held) : held
    if (action === 'cancel') return { ...held, state: 'cancelled' }
    if (action === 'receipt')
      return {
        job: id,
        environment: {
          id: 'scientific',
          python_version: '3.13.12',
          lock_digest: lock,
        },
        source_digest: 'sha256:source',
        inputs: [],
      }
    throw new Error(`the fake backend has no ${action}`)
  }

  const output = async (job: string, name: string) => {
    const held = jobs.get(job)
    if (!held?.outputs?.some((each) => each.name === name))
      throw new Error(`job ${job} has no output ${name}`)
    return {
      bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      mediaType: 'image/png',
    }
  }

  return {
    compute: { call, output },
    jobs,
    calls,
    finish,
    settle: (id: string) => finish(id),
  }
}

// --- what the artifact asks ------------------------------------------------

describe('the analysis the artifact submits', () => {
  test('the request is bound to the iterate, at its revision, under its run', async () => {
    const request = await analysisRequestOf(view({ revision: '7' }), {
      object: OBJECT,
      run: RUN,
    })
    expect(request.binding.object.id).toBe(OBJECT)
    expect(request.binding.revision).toBe('7')
    expect(request.binding.run.id).toBe(RUN.id)
    // The inputs are the object's own state, hashed: what the numbers are for.
    expect(request.binding.inputs).toEqual([
      { name: 'state', value: { x: -1.7, y: 1.35 } },
    ])
    expect(request.binding.digest).toBe(
      await digestOf({
        object: request.binding.object,
        inputs: request.binding.inputs,
      }),
    )
    // The experiment's settings are the run's, not the page's guesses.
    expect(request.params).toEqual({ ...ANALYSIS_SETTINGS })
    expect(request.environment).toEqual(ANALYSIS_ENVIRONMENT)
    expect(request.outputs).toEqual([ANALYSIS_OUTPUT])
    expect(request.source).toContain('numpy')
    expect(request.source).toContain('scipy')
    expect(request.source).toContain('matplotlib')
  })

  test('an object the model does not hold is refused, not analysed', async () => {
    await expect(
      analysisRequestOf(view({}), { object: 'descent/gone', run: RUN }),
    ).rejects.toThrow(/descent\/gone/)
  })
})

// --- what the artifact shows ----------------------------------------------

/** The receipt the backend would leave, as the artifact reads it. */
async function receipt(
  over: Partial<AnalysisReceipt> = {},
  revision = '3',
): Promise<AnalysisReceipt> {
  const request = await analysisRequestOf(view({ revision }), {
    object: OBJECT,
    run: RUN,
  })
  return {
    schema: 'theorem.science/1',
    target: 'compute',
    job: 'cj_1',
    state: 'succeeded',
    binding: request.binding,
    environment: {
      id: 'scientific',
      lock: 'sha256:1016677e06a19fec389b7bfc7d5d5a7f4fffb1354d484712ac77eb4e54ed3730',
      python: '3.13.12',
    },
    limits: {
      durability: 'job',
      cancellation: 'the job ends cancelled',
      interruption: 'the job is read by id',
      cadence: 'boundary',
    },
    result: ANSWER,
    outputs: [
      {
        job: 'cj_1',
        output: ANALYSIS_OUTPUT,
        mediaType: 'image/png',
        bytes: 4,
        digest: 'sha256:figure',
      },
    ],
    recipe: { source: ANALYSIS_SOURCE, environment: ANALYSIS_ENVIRONMENT },
    ...over,
  }
}

describe('what the artifact shows, and what it refuses to', () => {
  test('a settled result that still binds shows its numbers and its figure', async () => {
    const reading = analysisOf(await receipt(), view({ revision: '3' }))
    expect(reading.why).toBeUndefined()
    expect(reading.shown).toBe(true)
    expect(reading.answer?.numpy_eigenvalues).toEqual([
      ...ANSWER.numpy_eigenvalues,
    ] as [number, number])
    expect(reading.figure).toMatchObject({
      job: 'cj_1',
      output: ANALYSIS_OUTPUT,
      mediaType: 'image/png',
    })
    // Every number is compared with the value declared for it, not merely
    // carried: a different answer is a finding, not a picture.
    expect(reading.comparison?.every((row) => row.agrees)).toBe(true)
    expect(reading.comparison?.map((row) => row.quantity)).toContain(
      'numpy eigenvalues',
    )
  })

  test('a result whose model moved on is retained, and shown as bound elsewhere', async () => {
    const held = await receipt()
    const reading = analysisOf(held, view({ revision: '9' }))
    expect(reading.shown).toBe(false)
    expect(reading.state).toBe('succeeded')
    expect(reading.why).toContain('9')
    // Nothing was thrown away: the receipt still says what it was for.
    expect(reading.binding.revision).toBe('3')
    expect(held.binding.revision).toBe('3')
  })

  test('a cancelled job shows nothing, and keeps its own record', async () => {
    const reading = analysisOf(
      await receipt({ state: 'cancelled', result: undefined }),
      view({}),
    )
    expect(reading.shown).toBe(false)
    expect(reading.state).toBe('cancelled')
    expect(reading.answer).toBeUndefined()
    expect(reading.figure).toBeUndefined()
  })

  test('a failed analysis reports the error it raised rather than a value', async () => {
    const reading = analysisOf(
      await receipt({
        state: 'failed',
        result: undefined,
        error: { code: 'python_error', message: 'ValueError: no' },
      }),
      view({}),
    )
    expect(reading.shown).toBe(false)
    expect(reading.why).toContain('ValueError')
  })

  test('a result that answers neither numbers nor a figure is refused, not drawn', async () => {
    const reading = analysisOf(
      await receipt({ result: { unexpected: true } }),
      view({}),
    )
    expect(reading.shown).toBe(false)
    expect(reading.why).toBeTruthy()
  })
})

// --- the artifact driving the interface -----------------------------------

describe('the artifact runs on the computation interface', () => {
  test('it submits, settles, and reads its figure back by reference', async () => {
    const fake = backend()
    const artifact = new PythonArtifact(
      new Science({ compute: fake.compute }),
      {
        intervalMs: 0,
        settleMs: 2_000,
        hold: async () => {
          fake.settle('cj_1')
        },
      },
    )
    const reading = await artifact.analyse(view({}), {
      object: OBJECT,
      run: RUN,
    })
    expect(reading.shown).toBe(true)
    expect(reading.state).toBe('succeeded')
    // The route itself: a job started once, asked where it is until it settled,
    // then read by id — the interface's own actions, nothing invented here.
    const actions = fake.calls.map((call) => String(call.action))
    expect(actions[0]).toBe('submit')
    expect(actions).toContain('result')
    expect(actions.at(-1)).toBe('receipt')
    expect(
      fake.calls.every((call) =>
        ['submit', 'status', 'result', 'receipt'].includes(String(call.action)),
      ),
    ).toBe(true)
    // The submission named the environment and the output the artifact expects.
    const submitted = fake.calls[0]!.request as Record<string, unknown>
    expect(submitted.environment).toEqual(ANALYSIS_ENVIRONMENT)
    expect(submitted.outputs).toEqual([ANALYSIS_OUTPUT])
    const picture = await artifact.picture(reading)
    expect(picture.mediaType).toBe('image/png')
    expect([...picture.bytes.slice(0, 4)]).toEqual([137, 80, 78, 71])
  })

  test('a result that arrives after the model moved on is kept, and not shown', async () => {
    const fake = backend()
    const artifact = new PythonArtifact(
      new Science({ compute: fake.compute }),
      {
        intervalMs: 0,
        settleMs: 2_000,
        hold: async () => {
          fake.settle('cj_1')
        },
      },
    )
    const before = view({ revision: '3' })
    const submission = await artifact.submit(before, {
      object: OBJECT,
      run: RUN,
    })
    // The person drags the iterate while the analysis is out.
    const after = view({ revision: '4', at: [0.2, -0.1] })
    const reading = await artifact.settle(submission, after)
    expect(reading.shown).toBe(false)
    expect(reading.why).toContain('4')
    expect(artifact.retained().map((held) => held.binding.revision)).toEqual([
      '3',
    ])
  })

  test('a job that never settles is refused rather than shown as running forever', async () => {
    const fake = backend()
    const artifact = new PythonArtifact(
      new Science({ compute: fake.compute }),
      {
        intervalMs: 0,
        settleMs: 60,
      },
    )
    await expect(
      artifact.analyse(view({}), { object: OBJECT, run: RUN }),
    ).rejects.toThrow(/still running/)
  })
})

// --- a result a page did not make ------------------------------------------

describe('a result another page made is opened by reference', () => {
  const open = async () => {
    const fake = backend()
    const artifact = new PythonArtifact(
      new Science({ compute: fake.compute }),
      {
        intervalMs: 0,
        settleMs: 2_000,
        hold: async () => fake.settle('cj_1'),
        compute: fake.compute,
      },
    )
    await artifact.analyse(view({}), { object: OBJECT, run: RUN })
    return { fake, artifact, held: artifact.retained().at(-1)! }
  }

  test('its link carries the receipt, and a fresh page reads the job by id', async () => {
    const { fake, held } = await open()
    const link = receiptLink(held)
    const carried = receiptOf(`?${'receipt'}=${link}`)
    expect(carried?.job).toBe(held.job)
    expect(carried?.binding.revision).toBe(held.binding.revision)
    // A page that did not make it: its own artifact, the same interface.
    const other = new PythonArtifact(new Science({ compute: fake.compute }), {
      compute: fake.compute,
    })
    const reopened = await other.reopen(carried!, view({}))
    expect(reopened.reading.shown).toBe(true)
    expect(reopened.reading.answer?.numpy_eigenvalues).toEqual([
      ...ANSWER.numpy_eigenvalues,
    ] as [number, number])
    expect(reopened.figure?.mediaType).toBe('image/png')
    // Read, not re-run: the job was submitted once, by the page that made it.
    expect(fake.calls.filter((call) => call.action === 'submit')).toHaveLength(
      1,
    )
  })

  test('a receipt whose environment moved is refused instead of drawn', async () => {
    const { fake, held } = await open()
    // The host now pins other packages: the same environment id is not the same
    // numbers.
    const moved = backend({ lock: 'sha256:another-host' })
    const page = new PythonArtifact(new Science({ compute: moved.compute }), {
      compute: moved.compute,
    })
    // The job lives where it was made; the page's own interface answers for it.
    await expect(
      page.reopen(
        { ...held, environment: { ...held.environment, lock: 'sha256:stale' } },
        view({}),
      ),
    ).rejects.toThrow()
    expect(fake.calls.length).toBeGreaterThan(0)
  })

  test('a page with no interface refuses to pretend it opened one', async () => {
    const { held } = await open()
    const page = new PythonArtifact(new Science({}), {})
    await expect(page.reopen(held, view({}))).rejects.toThrow(
      /computation interface/,
    )
  })
})

// --- the same source, run by a real interpreter ----------------------------

/**
 * The runner's own `theorem` module, so the committed source runs unedited: the
 * job's inputs and params are files, `save` writes the figure where the job's
 * outputs would be, and `result` prints the value.
 */
const THEOREM_SHIM = `
import json, os

_dir = os.environ['THEOREM_TEST_JOB']

class _Params(dict):
    pass

params = _Params(json.load(open(os.path.join(_dir, 'params.json'))))

def input(name):
    return json.load(open(os.path.join(_dir, 'inputs.json')))[name]

def save(name, value, format=None):
    path = os.path.join(_dir, name + '.' + (format or 'png'))
    value.savefig(path, format=format or 'png', dpi=144)
    return {'$output': name}

def result(value):
    print(json.dumps(value, sort_keys=True, default=float))
`

/** An interpreter that has what the source imports, or none on this machine. */
const interpreter = (() => {
  const candidates = [
    process.env.THEOREM_TEST_PYTHON,
    join(homedir(), '.theorem/python/envs/scientific/.venv/bin/python'),
    'python3',
    'python',
  ].filter((path): path is string => !!path)
  for (const candidate of candidates) {
    const probe = spawnSync(
      candidate,
      ['-c', 'import numpy, scipy, matplotlib'],
      { encoding: 'utf8', timeout: 60_000 },
    )
    if (probe.status === 0) return candidate
  }
  return undefined
})()

interface LiveAnswer {
  numpy_eigenvalues: [number, number]
  scipy_eigenvalues: [number, number]
  multipliers: Array<[number, number]>
  steep_error: Array<number>
  minimum: [number, number]
  converged: boolean
  iterate: [number, number]
}

/** Runs the committed source as a job would, and answers what it produced. */
function runLive(): { answer: LiveAnswer; figure: string; directory: string } {
  const directory = mkdtempSync(join(tmpdir(), 'theorem-python-artifact-'))
  writeFileSync(join(directory, 'theorem.py'), THEOREM_SHIM)
  writeFileSync(
    join(directory, 'params.json'),
    JSON.stringify(ANALYSIS_SETTINGS),
  )
  writeFileSync(
    join(directory, 'inputs.json'),
    JSON.stringify({ state: { x: -1.7, y: 1.35 } }),
  )
  writeFileSync(join(directory, 'analysis.py'), ANALYSIS_SOURCE)
  const run = spawnSync(interpreter!, ['analysis.py'], {
    cwd: directory,
    encoding: 'utf8',
    timeout: 180_000,
    env: {
      ...process.env,
      PYTHONPATH: directory,
      THEOREM_TEST_JOB: directory,
      MPLBACKEND: 'Agg',
    },
  })
  if (run.status !== 0)
    throw new Error(`the interpreter failed: ${run.stderr || run.stdout}`)
  return {
    answer: JSON.parse(run.stdout) as LiveAnswer,
    figure: join(directory, `${ANALYSIS_OUTPUT}.png`),
    directory,
  }
}

const live = Boolean(interpreter)

/** A declared value, to the places the analysis can be expected to keep them. */
const close = (actual: number, expected: number, places = 9) =>
  expect(Math.abs(actual - expected)).toBeLessThan(10 ** -places)

describe('the analysis source, run by NumPy, SciPy and Matplotlib', () => {
  test.skipIf(!live)(
    `it answers the declared eigenvalues, multipliers and minimum (${interpreter ?? 'no interpreter'})`,
    () => {
      const { answer, figure, directory } = runLive()
      close(answer.numpy_eigenvalues[0], DECLARED_EIGENVALUES[0])
      close(answer.numpy_eigenvalues[1], DECLARED_EIGENVALUES[1])
      close(answer.scipy_eigenvalues[0], DECLARED_EIGENVALUES[0])
      close(answer.scipy_eigenvalues[1], DECLARED_EIGENVALUES[1])
      for (const [index, eta] of ANALYSIS_SETTINGS.etas.entries()) {
        const [steep, flat] =
          DECLARED_MULTIPLIERS[String(eta) as '0.35' | '1.6']
        close(answer.multipliers[index]![0], steep)
        close(answer.multipliers[index]![1], flat)
      }
      // The error along the steep axis keeps its lowest multiplier: the zig-zag.
      const ratio = answer.steep_error[1]! / answer.steep_error[0]!
      close(ratio, LOWEST_MULTIPLIERS, 9)
      close(answer.minimum[0], 0, 8)
      close(answer.minimum[1], 0, 8)
      expect(answer.converged).toBe(true)
      // The figure is a real PNG, big enough to be the page.
      const bytes = readFileSync(figure)
      expect([...bytes.slice(0, 4)]).toEqual([137, 80, 78, 71])
      expect(statSync(figure).size).toBeGreaterThan(10_000)
      expect(directory).toBeTruthy()
    },
    180_000,
  )
})
